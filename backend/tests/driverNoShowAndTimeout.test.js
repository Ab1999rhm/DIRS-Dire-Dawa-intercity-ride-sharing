process.env.JWT_SECRET = process.env.JWT_SECRET || 'driver_noshow_test_secret';

const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { app } = require('../src/server');
const { generateTokens } = require('../src/services/tokenService');
const User = require('../src/models/User');
const Driver = require('../src/models/Driver');
const Vehicle = require('../src/models/Vehicle');
const VehicleCategory = require('../src/models/VehicleCategory');
const RideRequest = require('../src/models/RideRequest');
const Trip = require('../src/models/Trip');
const VehicleTrip = require('../src/models/VehicleTrip');
const Payment = require('../src/models/Payment');
const PlatformSettings = require('../src/models/PlatformSettings');
const Notification = require('../src/models/Notification');
const { processRideWatchdogs } = require('../src/services/rideWatchdogService');
const { sendIntercityTripReminders } = require('../src/services/intercityReminderService');

jest.setTimeout(60000);

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([
    RideRequest.deleteMany({}),
    Trip.deleteMany({}),
    VehicleTrip.deleteMany({}),
    Payment.deleteMany({}),
    Vehicle.deleteMany({}),
    VehicleCategory.deleteMany({}),
    PlatformSettings.deleteMany({}),
    Driver.deleteMany({}),
    User.deleteMany({}),
    Notification.deleteMany({})
  ]);
});

async function seedDriver({ phoneNumber, licenseNumber, plateNumber, serviceType = 'intra_city', vehicleType = 'car' }) {
  const user = await User.create({
    firstName: 'Test',
    lastName: `Driver-${licenseNumber}`,
    phoneNumber,
    password: 'driver_password',
    role: 'driver',
    isVerified: true,
    isOnline: true,
    currentLocation: { type: 'Point', coordinates: [41.85, 9.6], updatedAt: new Date() }
  });
  const driver = await Driver.create({
    user: user._id,
    licenseNumber,
    licenseExpiry: new Date('2030-12-31'),
    licensePhoto: 'https://example.com/license.jpg',
    nationalId: `NID-${licenseNumber}`,
    nationalIdPhoto: 'https://example.com/nid.jpg',
    verificationStatus: 'approved',
    isAvailable: true,
    isOnline: true
  });
  const vehicle = await Vehicle.create({
    driver: driver._id,
    vehicleType,
    serviceType,
    make: 'Toyota',
    model: 'Corolla',
    year: 2022,
    color: 'White',
    plateNumber,
    capacity: vehicleType === 'bus' ? 12 : 4
  });
  return { user, driver, vehicle };
}

async function seedPassenger(phoneNumber = '+251911000001') {
  return User.create({
    firstName: 'Test',
    lastName: 'Passenger',
    phoneNumber,
    password: 'passenger_password',
    role: 'passenger',
    isVerified: true,
    walletBalance: 2000
  });
}

async function seedAdmin(phoneNumber = '+251911000099') {
  return User.create({
    firstName: 'Admin',
    lastName: 'User',
    phoneNumber,
    password: 'admin_password',
    role: 'admin',
    isVerified: true
  });
}

describe('Driver no-show, late arrival, and timeout handling', () => {
  it('expires unanswered intracity driver selection after driverAcceptTimeoutSeconds', async () => {
    const passenger = await seedPassenger();
    const { user: driverUser, driver } = await seedDriver({
      phoneNumber: '+251911000010',
      licenseNumber: 'DL-TMO-1',
      plateNumber: 'PLT-TMO-1'
    });
    const admin = await seedAdmin();

    await PlatformSettings.create({
      isActive: true,
      updatedBy: admin._id,
      intraCity: { driverAcceptTimeoutSeconds: 30, driverArrivalGraceMinutes: 10, autoCancelDriverNoShowMinutes: 20 }
    });

    const rideRequest = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Kezira', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Sabian', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 150,
      driverSelectionPending: true,
      selectedDriver: driver._id,
      driverSelectedAt: new Date(Date.now() - 45 * 1000)
    });

    await processRideWatchdogs();

    const updated = await RideRequest.findById(rideRequest._id);
    expect(updated.selectedDriver).toBeNull();
    expect(updated.driverSelectedAt).toBeNull();
    expect(updated.status).toBe('pending');

    const driverNotif = await Notification.findOne({ recipient: driverUser._id, type: 'ride_cancelled' });
    expect(driverNotif).toBeTruthy();
  });

  it('sends late warning after arrival grace and auto-cancels intracity driver no-show', async () => {
    const passenger = await seedPassenger();
    const admin = await seedAdmin();
    const { user: driverUser, driver, vehicle } = await seedDriver({
      phoneNumber: '+251911000011',
      licenseNumber: 'DL-NS-1',
      plateNumber: 'PLT-NS-1'
    });

    await PlatformSettings.create({
      isActive: true,
      updatedBy: admin._id,
      intraCity: { driverAcceptTimeoutSeconds: 30, driverArrivalGraceMinutes: 5, autoCancelDriverNoShowMinutes: 15 }
    });

    const rideRequest = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Kezira', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Sabian', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 150,
      status: 'accepted',
      driver: driver._id,
      vehicle: vehicle._id,
      expiresAt: null
    });

    await Driver.findByIdAndUpdate(driver._id, { isAvailable: false, currentTrip: rideRequest._id });

    // 1. Past arrival grace (ETA + 6 min), before auto-cancel (15 min) -> late warning only
    const trip = await Trip.create({
      rideRequest: rideRequest._id,
      passenger: passenger._id,
      driver: driver._id,
      vehicle: vehicle._id,
      status: 'driver_arriving',
      acceptedAt: new Date(Date.now() - 12 * 60_000),
      estimatedArrivalAt: new Date(Date.now() - 6 * 60_000)
    });

    await processRideWatchdogs();

    let savedTrip = await Trip.findById(trip._id);
    expect(savedTrip.status).toBe('driver_arriving');
    expect(savedTrip.lateWarningSentAt).toBeTruthy();
    expect(await Notification.findOne({ recipient: driverUser._id, type: 'driver_late_warning' })).toBeTruthy();
    expect(await Notification.findOne({ recipient: passenger._id, type: 'driver_delayed' })).toBeTruthy();
    expect(await Notification.findOne({ recipient: admin._id, type: 'trip_delay_alert' })).toBeTruthy();

    // 2. Past auto-cancel threshold (acceptedAt > 15 min ago) -> auto-cancelled & driver penalized/freed
    await Trip.updateOne({ _id: trip._id }, { $set: { acceptedAt: new Date(Date.now() - 16 * 60_000) } });
    await processRideWatchdogs();

    savedTrip = await Trip.findById(trip._id);
    const savedRR = await RideRequest.findById(rideRequest._id);
    const savedDriver = await Driver.findById(driver._id);
    expect(savedTrip.status).toBe('cancelled');
    expect(savedTrip.noShow).toBe(true);
    expect(savedTrip.noShowParty).toBe('driver');
    expect(savedTrip.cancelledBy).toBe('system');
    expect(savedRR.status).toBe('cancelled');
    expect(savedDriver.noShows).toBe(1);
    expect(savedDriver.cancelledTrips).toBe(1);
    expect(savedDriver.isAvailable).toBe(true);
    expect(savedDriver.currentTrip).toBeNull();
  });

  it('keeps scheduled intracity RideRequest from expiring in 5m and clears expiresAt on accept', async () => {
    const passenger = await seedPassenger();
    const { user: driverUser, driver } = await seedDriver({
      phoneNumber: '+251911000012',
      licenseNumber: 'DL-SCH-1',
      plateNumber: 'PLT-SCH-1'
    });

    const scheduled = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Kezira', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Sabian', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 150,
      isScheduled: true,
      scheduledTime: new Date(Date.now() + 3 * 60 * 60 * 1000)
    });
    expect(scheduled.expiresAt).toBeNull();

    const immediate = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Kezira', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Sabian', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 150
    });
    expect(immediate.expiresAt).toBeTruthy();

    const driverToken = generateTokens(driverUser._id).accessToken;
    const acceptRes = await request(app)
      .post(`/api/rides/${immediate._id}/accept`)
      .set('Authorization', `Bearer ${driverToken}`);

    expect(acceptRes.statusCode).toBe(200);
    const acceptedRR = await RideRequest.findById(immediate._id);
    const createdTrip = await Trip.findById(acceptRes.body.trip._id);
    expect(acceptedRR.expiresAt).toBeNull();
    expect(createdTrip.acceptedAt).toBeTruthy();
    expect(createdTrip.estimatedArrivalAt).toBeTruthy();
    expect(await Driver.findById(driver._id)).toMatchObject({ isAvailable: false });
  });

  it('lets admin cancel, reassign, and mark no-show on driver_arriving trips while freeing drivers', async () => {
    const passenger = await seedPassenger();
    const admin = await seedAdmin();
    const adminToken = generateTokens(admin._id).accessToken;
    const d1 = await seedDriver({ phoneNumber: '+251911000013', licenseNumber: 'DL-ADM-1', plateNumber: 'PLT-ADM-1' });
    const d2 = await seedDriver({ phoneNumber: '+251911000014', licenseNumber: 'DL-ADM-2', plateNumber: 'PLT-ADM-2' });

    const rr = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'A', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'B', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 100,
      status: 'accepted',
      driver: d1.driver._id,
      vehicle: d1.vehicle._id,
      expiresAt: null
    });
    await Driver.findByIdAndUpdate(d1.driver._id, { isAvailable: false, currentTrip: rr._id });

    const trip = await Trip.create({
      rideRequest: rr._id,
      passenger: passenger._id,
      driver: d1.driver._id,
      vehicle: d1.vehicle._id,
      status: 'driver_arriving'
    });

    // Reassign driver from d1 to d2
    const reassignRes = await request(app)
      .put(`/api/admin/trips/${trip._id}/reassign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ newDriverId: d2.driver._id });
    expect(reassignRes.statusCode).toBe(200);
    expect(String((await Trip.findById(trip._id)).driver)).toBe(String(d2.driver._id));
    expect(await Driver.findById(d1.driver._id)).toMatchObject({ isAvailable: true, currentTrip: null });
    expect(await Driver.findById(d2.driver._id)).toMatchObject({ isAvailable: false });

    // Mark d2 as no-show -> cancels trip, frees d2, increments noShows
    const noShowRes = await request(app)
      .put(`/api/admin/trips/${trip._id}/no-show`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ party: 'driver', reason: 'Driver never showed up' });
    expect(noShowRes.statusCode).toBe(200);
    const savedTrip = await Trip.findById(trip._id);
    const savedD2 = await Driver.findById(d2.driver._id);
    expect(savedTrip.status).toBe('cancelled');
    expect(savedTrip.noShow).toBe(true);
    expect(savedTrip.noShowParty).toBe('driver');
    expect(savedD2.noShows).toBe(1);
    expect(savedD2.isAvailable).toBe(true);
    expect(savedD2.currentTrip).toBeNull();
  });

  it('alerts admin on overdue intercity trip, lets passenger cancel penalty-free after grace, and lets admin cancel or reassign post-departure', async () => {
    const passenger = await seedPassenger('+251911000020');
    const admin = await seedAdmin('+251911000098');
    const d1 = await seedDriver({
      phoneNumber: '+251911000021',
      licenseNumber: 'DL-IC-1',
      plateNumber: 'PLT-IC-1',
      serviceType: 'intercity',
      vehicleType: 'bus'
    });
    const d2 = await seedDriver({
      phoneNumber: '+251911000022',
      licenseNumber: 'DL-IC-2',
      plateNumber: 'PLT-IC-2',
      serviceType: 'intercity',
      vehicleType: 'bus'
    });

    await PlatformSettings.create({
      isActive: true,
      updatedBy: admin._id,
      intercity: {
        tripStartWindowMinutes: 30,
        driverCheckInAlertMinutesBefore: 15,
        departureGraceMinutes: 30,
        autoCancelOverdueMinutes: 0
      }
    });

    const passengerToken = generateTokens(passenger._id).accessToken;
    const adminToken = generateTokens(admin._id).accessToken;

    // Trip that passed departure by 10 minutes (still inside 30-min grace window)
    const booking1Id = new mongoose.Types.ObjectId();
    const trip1 = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() - 10 * 60_000),
      estimatedArrivalTime: new Date(Date.now() + 90 * 60_000),
      capacity: 12,
      farePerSeat: 500,
      totalCollected: 500,
      escrowAmount: 500,
      escrowStatus: 'held',
      status: 'scheduled',
      passengers: [booking1Id],
      seats: [{ seatId: '1A', status: 'booked', passenger: passenger._id, rideRequest: booking1Id, bookingCode: 'DIRS-OVD-1' }]
    });
    const payment1 = await Payment.create({
      type: 'trip_payment',
      vehicleTrip: trip1._id,
      rideRequest: booking1Id,
      passenger: passenger._id,
      driver: d1.driver._id,
      amount: 500,
      fareAmount: 500,
      method: 'wallet',
      status: 'completed',
      paidAt: new Date(),
      transactionId: 'WAL-OVD-1'
    });
    await RideRequest.create({
      _id: booking1Id,
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
      estimatedFare: 500,
      selectedSeats: ['1A'],
      vehicleTrip: trip1._id,
      vehicle: d1.vehicle._id,
      vehicleType: 'bus',
      bookingStatus: 'confirmed',
      paymentStatus: 'completed',
      paymentId: payment1._id,
      bookingCode: 'DIRS-OVD-1',
      expiresAt: null
    });

    // Reminder sweep flags overdue and alerts admin
    await sendIntercityTripReminders();
    const updatedTrip1 = await VehicleTrip.findById(trip1._id);
    expect(updatedTrip1.delayStatus).toBe('overdue');
    expect(updatedTrip1.overdueAlertSentAt).toBeTruthy();
    expect(await Notification.findOne({ recipient: admin._id, type: 'intercity_driver_overdue' })).toBeTruthy();

    // Passenger cannot cancel yet inside the 30-min grace window
    const cancelDuringGrace = await request(app)
      .post(`/api/rides/intercity/bookings/${booking1Id}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'I need to cancel my booking' });
    expect(cancelDuringGrace.statusCode).toBe(409);

    // Admin can reassign the overdue scheduled trip to d2
    const reassignRes = await request(app)
      .put(`/api/admin/intercity/trips/${trip1._id}/reassign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: d2.driver._id, markPreviousNoShow: true, reason: 'Driver 1 late' });
    expect(reassignRes.statusCode).toBe(200);
    expect(String((await VehicleTrip.findById(trip1._id)).driver)).toBe(String(d2.user._id));
    expect((await Driver.findById(d1.driver._id)).noShows).toBe(1);
    expect(await Notification.findOne({ recipient: passenger._id, type: 'driver_reassigned' })).toBeTruthy();

    // Move departure past 30-min grace window (45 min ago) -> passenger requests a full refund
    await VehicleTrip.updateOne({ _id: trip1._id }, { $set: { departureTime: new Date(Date.now() - 45 * 60_000) } });
    const cancelAfterGrace = await request(app)
      .post(`/api/rides/intercity/bookings/${booking1Id}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'The driver did not depart after the grace period' });
    expect(cancelAfterGrace.statusCode).toBe(200);
    expect(cancelAfterGrace.body.refundPercent).toBe(100);
    expect(cancelAfterGrace.body.refundAmount).toBe(500);
    expect(cancelAfterGrace.body.refundStatus).toBe('pending');
    expect((await User.findById(passenger._id)).walletBalance).toBe(2000);
    const pendingLateRefund = await request(app)
      .post(`/api/admin/intercity/bookings/${booking1Id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(pendingLateRefund.statusCode).toBe(200);
    expect((await User.findById(passenger._id)).walletBalance).toBe(2500);

    // Admin can also cancel an overdue post-departure trip with Chapa booking and auto-refund to wallet
    const booking2Id = new mongoose.Types.ObjectId();
    const trip2 = await VehicleTrip.create({
      vehicle: d2.vehicle._id,
      driver: d2.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Jijiga',
      departureTime: new Date(Date.now() - 50 * 60_000),
      capacity: 12,
      farePerSeat: 700,
      totalCollected: 700,
      escrowAmount: 700,
      escrowStatus: 'held',
      status: 'boarding',
      passengers: [booking2Id],
      seats: [{ seatId: '1A', status: 'occupied', passenger: passenger._id, rideRequest: booking2Id, bookingCode: 'DIRS-OVD-2' }]
    });
    await Payment.create({
      type: 'trip_payment',
      vehicleTrip: trip2._id,
      rideRequest: booking2Id,
      passenger: passenger._id,
      driver: d2.driver._id,
      amount: 700,
      fareAmount: 700,
      method: 'chapa',
      status: 'completed',
      paidAt: new Date(),
      transactionId: 'CHAPA-OVD-2'
    });
    await RideRequest.create({
      _id: booking2Id,
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Jijiga', coordinates: { type: 'Point', coordinates: [42.8, 9.35] } },
      estimatedFare: 700,
      selectedSeats: ['1A'],
      vehicleTrip: trip2._id,
      vehicle: d2.vehicle._id,
      vehicleType: 'bus',
      bookingStatus: 'checked_in',
      paymentStatus: 'completed',
      bookingCode: 'DIRS-OVD-2',
      expiresAt: null
    });

    const adminCancelOverdue = await request(app)
      .post(`/api/admin/intercity/trips/${trip2._id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Driver abandoned trip', markDriverNoShow: true });
    expect(adminCancelOverdue.statusCode).toBe(200);
    expect(adminCancelOverdue.body.refundedAmount).toBe(700);
    expect((await User.findById(passenger._id)).walletBalance).toBe(3200);
    expect((await Driver.findById(d2.driver._id)).noShows).toBe(1);
    expect((await VehicleTrip.findById(trip2._id)).status).toBe('cancelled');
  });

  it('validates and persists intraCity and intercity timeout settings via PlatformSettings API', async () => {
    const admin = await seedAdmin('+251911000097');
    const adminToken = generateTokens(admin._id).accessToken;

    const invalid = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intraCity: { driverAcceptTimeoutSeconds: 5 } });
    expect(invalid.statusCode).toBe(400);

    const valid = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        intercity: {
          tripStartWindowMinutes: 30,
          driverCheckInAlertMinutesBefore: 20,
          departureGraceMinutes: 45,
          autoCancelOverdueMinutes: 90
        },
        intraCity: {
          driverAcceptTimeoutSeconds: 45,
          driverArrivalGraceMinutes: 12,
          autoCancelDriverNoShowMinutes: 25
        }
      });
    expect(valid.statusCode).toBe(200);
    expect(valid.body.settings.intercity.departureGraceMinutes).toBe(45);
    expect(valid.body.settings.intraCity.driverAcceptTimeoutSeconds).toBe(45);
  });

  it('allows deleting past empty scheduled trips, hides past trips from shared-trips, and auto-cancels only unboarded overdue scheduled trips', async () => {
    const admin = await seedAdmin('+251911000096');
    const passenger = await seedPassenger('+251911000030');
    const d1 = await seedDriver({
      phoneNumber: '+251911000031',
      licenseNumber: 'DL-PAST-1',
      plateNumber: 'PLT-PAST-1',
      serviceType: 'intercity',
      vehicleType: 'bus'
    });
    const adminToken = generateTokens(admin._id).accessToken;
    const passengerToken = generateTokens(passenger._id).accessToken;

    // 1. Past empty scheduled trip can be deleted by admin and is hidden from /api/rides/shared-trips
    const pastEmpty = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Adama',
      departureTime: new Date(Date.now() - 24 * 60 * 60_000),
      capacity: 12,
      farePerSeat: 500,
      status: 'scheduled',
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const sharedList = await request(app)
      .get('/api/rides/shared-trips')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(sharedList.statusCode).toBe(200);
    expect(sharedList.body.sharedTrips).toHaveLength(0);

    const delRes = await request(app)
      .delete(`/api/admin/intercity/trips/${pastEmpty._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.statusCode).toBe(200);
    expect(await VehicleTrip.findById(pastEmpty._id)).toBeNull();

    // 2. Auto-cancel overdue (default 120 min): scheduled unboarded trip gets auto-cancelled,
    // while boarding trip (checked-in passenger) stays in boarding for admin review
    const unboardedOverdue = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() - 150 * 60_000),
      capacity: 12,
      farePerSeat: 300,
      status: 'scheduled',
      seats: [{ seatId: '1A', status: 'available' }]
    });
    const boardingBookingId = new mongoose.Types.ObjectId();
    const boardedOverdue = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() - 150 * 60_000),
      capacity: 12,
      farePerSeat: 300,
      status: 'boarding',
      passengers: [boardingBookingId],
      seats: [{ seatId: '1A', status: 'occupied', passenger: passenger._id, rideRequest: boardingBookingId }]
    });

    await sendIntercityTripReminders();

    expect((await VehicleTrip.findById(unboardedOverdue._id)).status).toBe('cancelled');
    expect((await VehicleTrip.findById(boardedOverdue._id)).status).toBe('boarding');
    expect((await VehicleTrip.findById(boardedOverdue._id)).delayStatus).toBe('overdue');
    expect((await Driver.findById(d1.driver._id)).noShows).toBe(1);
  });

  it('collapses duplicate expired unpaid intercity holds in passenger history, paginates without duplicating, and excludes unpaid holds from totalSpent', async () => {
    const passenger = await seedPassenger('+251911000040');
    const d1 = await seedDriver({
      phoneNumber: '+251911000041',
      licenseNumber: 'DL-HIST-1',
      plateNumber: 'PLT-HIST-1',
      serviceType: 'intercity',
      vehicleType: 'bus'
    });
    const passengerToken = generateTokens(passenger._id).accessToken;

    const vTrip = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60_000),
      capacity: 12,
      farePerSeat: 300,
      status: 'scheduled',
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const baseTime = Date.now() - 10 * 60_000;
    // 3 expired unpaid holds on the same trip
    for (let i = 0; i < 3; i++) {
      await RideRequest.create({
        passenger: passenger._id,
        rideType: 'intercity',
        pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
        dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
        estimatedFare: 300 * (i + 1),
        selectedSeats: ['1A'],
        vehicleTrip: vTrip._id,
        bookingStatus: 'expired',
        paymentStatus: 'unpaid',
        expiresAt: null,
        createdAt: new Date(baseTime + i * 1000)
      });
    }

    // 1 paid confirmed booking (300 ETB)
    await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
      estimatedFare: 300,
      selectedSeats: ['1B'],
      vehicleTrip: vTrip._id,
      bookingStatus: 'confirmed',
      paymentStatus: 'completed',
      expiresAt: null,
      createdAt: new Date(baseTime + 5000)
    });

    // 1 completed intra-city trip (50 ETB)
    const rrIntra = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'A', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'B', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 50,
      status: 'completed',
      expiresAt: null,
      createdAt: new Date(baseTime - 60_000)
    });
    await Trip.create({
      rideRequest: rrIntra._id,
      passenger: passenger._id,
      driver: d1.driver._id,
      vehicle: d1.vehicle._id,
      status: 'completed',
      rideType: 'intra_city',
      fare: { totalFare: 50 },
      createdAt: new Date(baseTime - 60_000)
    });

    const page1 = await request(app)
      .get('/api/rides/passenger/trips')
      .query({ includeIntercity: 'true', page: 1, limit: 2 })
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(page1.statusCode).toBe(200);
    // Total collapsed items = 1 collapsed expired + 1 confirmed + 1 intra completed = 3 (not 5)
    expect(page1.body.total).toBe(3);
    expect(page1.body.pages).toBe(2);
    expect(page1.body.summary.totalTrips).toBe(3);
    expect(page1.body.summary.totalSpent).toBe(350);
    expect(page1.body.intercityBookings).toHaveLength(2);
    const collapsedItem = page1.body.intercityBookings.find(b => b.bookingStatus === 'expired');
    expect(collapsedItem.groupedAttemptsCount).toBe(3);

    // Page 2 must only return the 3rd item (the completed intra-city trip) and NOT duplicate intercityBookings
    const page2 = await request(app)
      .get('/api/rides/passenger/trips')
      .query({ includeIntercity: 'true', page: 2, limit: 2 })
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(page2.statusCode).toBe(200);
    expect(page2.body.intercityBookings).toHaveLength(0);
    expect(page2.body.trips).toHaveLength(1);
    expect(page2.body.trips[0].status).toBe('completed');
  });

  it('enforces admin-configured boardingWindowAfterMinutes, returns dynamic windows to passenger/driver, and completes RideRequests on payout', async () => {
    const admin = await seedAdmin('+251911000095');
    const passenger = await seedPassenger('+251911000050');
    const latePassenger = await seedPassenger('+251911000051');
    const d1 = await seedDriver({
      phoneNumber: '+251911000052',
      licenseNumber: 'DL-BW-1',
      plateNumber: 'PLT-BW-1',
      serviceType: 'intercity',
      vehicleType: 'bus'
    });
    const adminToken = generateTokens(admin._id).accessToken;
    const passengerToken = generateTokens(passenger._id).accessToken;
    const driverToken = generateTokens(d1.user._id).accessToken;

    // Admin configures a short 15-minute post-departure boarding window and 45-minute start/grace windows
    const settingsRes = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        intercity: {
          tripStartWindowMinutes: 45,
          boardingWindowAfterMinutes: 15,
          departureGraceMinutes: 45,
          autoCancelOverdueMinutes: 120
        }
      });
    expect(settingsRes.statusCode).toBe(200);
    expect(settingsRes.body.settings.intercity.boardingWindowAfterMinutes).toBe(15);

    const invalidBoarding = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intercity: { boardingWindowAfterMinutes: 800 } });
    expect(invalidBoarding.statusCode).toBe(400);

    // Trip departed 20 minutes ago (past the 15-min boarding window)
    const expiredToken = 'a'.repeat(64);
    const onTimeToken = 'b'.repeat(64);
    const vTrip = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() - 20 * 60_000),
      capacity: 12,
      farePerSeat: 300,
      totalCollected: 600,
      escrowAmount: 600,
      escrowStatus: 'held',
      status: 'boarding',
      delayStatus: 'overdue',
      seats: [
        { seatId: '1A', status: 'occupied', passenger: passenger._id, checkedInAt: new Date() },
        { seatId: '1B', status: 'booked', passenger: latePassenger._id }
      ]
    });
    const rrBoarded = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
      estimatedFare: 300,
      selectedSeats: ['1A'],
      passengerTickets: [{ fullName: 'OnTime', nationalId: '1234567890123456', seatNumbers: ['1A'], ticketToken: onTimeToken, checkedInAt: new Date() }],
      vehicleTrip: vTrip._id,
      bookingStatus: 'checked_in',
      paymentStatus: 'completed',
      bookingCode: 'DIRS-BW-1',
      expiresAt: null
    });
    const rrLate = await RideRequest.create({
      passenger: latePassenger._id,
      rideType: 'intercity',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
      estimatedFare: 300,
      selectedSeats: ['1B'],
      passengerTickets: [{ fullName: 'Late', nationalId: '1234567890123457', seatNumbers: ['1B'], ticketToken: expiredToken }],
      vehicleTrip: vTrip._id,
      bookingStatus: 'confirmed',
      paymentStatus: 'completed',
      bookingCode: 'DIRS-BW-2',
      expiresAt: null
    });
    await VehicleTrip.updateOne({ _id: vTrip._id }, {
      $set: {
        passengers: [rrBoarded._id, rrLate._id],
        'seats.0.rideRequest': rrBoarded._id,
        'seats.1.rideRequest': rrLate._id
      }
    });
    await Payment.create([
      { type: 'trip_payment', vehicleTrip: vTrip._id, rideRequest: rrBoarded._id, passenger: passenger._id, driver: d1.driver._id, amount: 300, fareAmount: 300, method: 'wallet', status: 'completed', paidAt: new Date(), transactionId: 'TX-BW-1' },
      { type: 'trip_payment', vehicleTrip: vTrip._id, rideRequest: rrLate._id, passenger: latePassenger._id, driver: d1.driver._id, amount: 300, fareAmount: 300, method: 'wallet', status: 'completed', paidAt: new Date(), transactionId: 'TX-BW-2' }
    ]);

    // Check-in fails because 20 min > configured 15 min boardingWindowAfterMinutes
    const lateScanRes = await request(app)
      .post('/api/rides/intercity/check-in-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: expiredToken, tripId: vTrip._id.toString() });
    expect(lateScanRes.statusCode).toBe(410);
    expect(lateScanRes.body.error).toMatch(/boarding window has expired/i);

    // Passenger listMyBookings and Driver getDriverTrips return configured windows
    const myBookingsRes = await request(app)
      .get('/api/rides/intercity/bookings')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(myBookingsRes.statusCode).toBe(200);
    expect(myBookingsRes.body.departureGraceMinutes).toBe(45);
    expect(myBookingsRes.body.bookings[0].departureGraceMinutes).toBe(45);

    const driverTripsRes = await request(app)
      .get('/api/rides/driver/trips')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(driverTripsRes.statusCode).toBe(200);
    expect(driverTripsRes.body.tripStartWindowMinutes).toBe(45);

    // Keep the start/payout portion valid across midnight; the overdue ticket checks above use the original departure time.
    await VehicleTrip.updateOne(
      { _id: vTrip._id },
      { $set: { departureTime: new Date(Date.now() + 10 * 60_000) } }
    );

    // Start clears delayStatus, complete marks RideRequests completed and pays driver for both paid seats
    const startRes = await request(app)
      .post(`/api/rides/intercity/trips/${vTrip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(startRes.statusCode).toBe(200);
    expect(startRes.body.trip.delayStatus).toBe('on_time');

    const completeRes = await request(app)
      .post(`/api/rides/intercity/trips/${vTrip._id}/complete`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.body.grossAmount).toBe(600);
    expect((await RideRequest.findById(rrBoarded._id)).status).toBe('completed');
    expect((await RideRequest.findById(rrLate._id)).status).toBe('completed');
  });

  it('expires stale pending payments, overdue unaccepted scheduled intra-city requests, empty overdue boarding trips, and filters passenger/trips by search and date', async () => {
    const passenger = await seedPassenger('+251911000060');
    const d1 = await seedDriver({
      phoneNumber: '+251911000061',
      licenseNumber: 'DL-STALE-1',
      plateNumber: 'ET-STALE-1'
    });
    const passengerToken = generateTokens(passenger._id, 'passenger').accessToken;

    // 1. Completed intra-city trip with a 45-min-old stale pending Chapa payment
    const rrPaidRetry = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Sabian Square', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Harar Gate', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 120,
      status: 'completed',
      paymentMethod: 'chapa',
      expiresAt: null
    });
    const staleTrip = await Trip.create({
      rideRequest: rrPaidRetry._id,
      passenger: passenger._id,
      driver: d1.driver._id,
      vehicle: d1.vehicle._id,
      status: 'completed',
      rideType: 'intra_city',
      paymentMethod: 'chapa',
      pickupLocation: { address: 'Sabian Square', coordinates: [41.85, 9.6] },
      dropoffLocation: { address: 'Harar Gate', coordinates: [41.86, 9.61] },
      fare: { totalFare: 120 },
      createdAt: new Date('2026-12-10T10:00:00.000Z')
    });
    const stalePayment = await Payment.create({
      type: 'trip_payment',
      trip: staleTrip._id,
      passenger: passenger._id,
      driver: d1.driver._id,
      amount: 120,
      fareAmount: 120,
      method: 'chapa',
      status: 'pending',
      transactionId: 'CHAPA-STALE-1',
      receiptNumber: 'RCP-STALE-1',
      createdAt: new Date(Date.now() - 45 * 60_000)
    });

    // 2. Overdue unaccepted scheduled intra-city RideRequest
    const overdueScheduledReq = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      isScheduled: true,
      scheduledTime: new Date(Date.now() - 45 * 60_000),
      pickupLocation: { address: 'Kezira', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'University', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 90,
      status: 'pending',
      expiresAt: null
    });

    // 3. Overdue boarding intercity trip with 0 occupied (checked-in) seats
    const emptyBoardingTrip = await VehicleTrip.create({
      vehicle: d1.vehicle._id,
      driver: d1.user._id,
      rideType: 'intercity',
      vehicleType: 'vip_bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Adama',
      departureTime: new Date(Date.now() - 180 * 60_000),
      status: 'boarding',
      capacity: 10,
      farePerSeat: 500,
      seats: [{ seatId: '1A', row: 1, col: 1, status: 'booked' }]
    });

    await processRideWatchdogs(new Date());
    await sendIntercityTripReminders(new Date());

    const refreshedPayment = await Payment.findById(stalePayment._id);
    expect(refreshedPayment.status).toBe('failed');
    expect((await RideRequest.findById(overdueScheduledReq._id)).status).toBe('expired');
    expect((await VehicleTrip.findById(emptyBoardingTrip._id)).status).toBe('cancelled');

    // Passenger can now retry/switch payment method (e.g. cash) instead of getting 409 forever
    const retryRes = await request(app)
      .post(`/api/payments/trip/${staleTrip._id}`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ method: 'cash' });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.body.payment.status).toBe('completed');
    expect(retryRes.body.payment.method).toBe('cash');

    // 4. Server-side search and date filtering on /api/rides/passenger/trips
    const rrOther = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Airport', coordinates: { type: 'Point', coordinates: [41.85, 9.6] } },
      dropoffLocation: { address: 'Melka Jebdu', coordinates: { type: 'Point', coordinates: [41.86, 9.61] } },
      estimatedFare: 80,
      status: 'completed',
      expiresAt: null
    });
    await Trip.create({
      rideRequest: rrOther._id,
      passenger: passenger._id,
      driver: d1.driver._id,
      vehicle: d1.vehicle._id,
      status: 'completed',
      rideType: 'intra_city',
      pickupLocation: { address: 'Airport', coordinates: [41.85, 9.6] },
      dropoffLocation: { address: 'Melka Jebdu', coordinates: [41.86, 9.61] },
      fare: { totalFare: 80 },
      createdAt: new Date('2026-12-14T10:00:00.000Z')
    });

    const filteredRes = await request(app)
      .get('/api/rides/passenger/trips')
      .query({ includeIntercity: 'true', search: 'Harar Gate', fromDate: '2026-12-09', toDate: '2026-12-11', tzOffset: '0' })
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(filteredRes.statusCode).toBe(200);
    expect(filteredRes.body.total).toBe(1);
    expect(filteredRes.body.trips).toHaveLength(1);
    expect(filteredRes.body.trips[0]._id).toBe(staleTrip._id.toString());
  });

  it('requires Fayda ID + admin approval for driver profile changes and notifies/requires approval when driver adds a new car', async () => {
    const admin = await seedAdmin('+251911000070');
    const d1 = await seedDriver({
      phoneNumber: '+251911000071',
      licenseNumber: 'DL-FAYDA-1',
      plateNumber: 'ET-FAYDA-1'
    });
    const adminToken = generateTokens(admin._id, 'admin').accessToken;
    const driverToken = generateTokens(d1.user._id, 'driver').accessToken;

    // Seed car category for vehicle registration
    await VehicleCategory.create({
      name: 'car',
      displayName: 'Car',
      serviceType: 'both',
      isActive: true,
      capacity: { passengers: 4 },
      createdBy: admin._id
    });

    // 1. Driver profile change without 16-digit Fayda ID must fail with 400
    const badProfileRes = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ firstName: 'Updated', lastName: 'Driver', email: 'upd@dirs.et', faydaId: '123' });
    expect(badProfileRes.statusCode).toBe(400);

    // 2. Driver profile change with valid 16-digit Fayda ID queues pendingProfileUpdate & notifies admin
    const submitProfileRes = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ firstName: 'Updated', lastName: 'Driver', email: 'upd@dirs.et', faydaId: '1234567890123456' });
    expect(submitProfileRes.statusCode).toBe(200);
    expect(submitProfileRes.body.user.firstName).toBe('Test');
    expect(submitProfileRes.body.user.pendingProfileUpdate.status).toBe('pending');
    expect(submitProfileRes.body.user.pendingProfileUpdate.nationalId).toBe('1234567890123456');

    const adminProfileNotif = await Notification.findOne({ recipient: admin._id, type: 'profile_change_review' });
    expect(adminProfileNotif).toBeTruthy();

    // Admin approves driver's profile change
    const approveProfileRes = await request(app)
      .put(`/api/admin/users/${d1.user._id}/profile-review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve' });
    expect(approveProfileRes.statusCode).toBe(200);
    expect(approveProfileRes.body.user.firstName).toBe('Updated');
    expect(approveProfileRes.body.user.pendingProfileUpdate.status).toBe('approved');

    // 3. Driver registers a new car -> starts inactive, notifies admin, then admin approves it
    const addCarRes = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleType: 'car',
        serviceType: 'intra_city',
        make: 'Hyundai',
        model: 'Atos',
        year: 2021,
        color: 'Silver',
        plateNumber: 'ET-NEW-777',
        capacity: 4,
        registrationExpiry: '2030-12-31',
        insuranceExpiry: '2030-12-31',
        registrationPhotoUrl: 'https://example.com/new-car-registration.jpg',
        vehiclePhotoUrl: 'https://example.com/new-car.jpg',
        insurancePhotoUrl: 'https://example.com/new-car-insurance.jpg'
      });
    expect(addCarRes.statusCode).toBe(201);
    expect(addCarRes.body.vehicle.status).toBe('inactive');
    expect(addCarRes.body.vehicle.isActive).toBe(false);

    const adminVehicleNotif = await Notification.findOne({ recipient: admin._id, type: 'vehicle_approval_pending' });
    expect(adminVehicleNotif).toBeTruthy();
    expect(adminVehicleNotif.message).toContain('ET-NEW-777');

    // Admin approves the new vehicle
    const approveVehicleRes = await request(app)
      .put(`/api/vehicles/admin/${addCarRes.body.vehicle._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active', isActive: true });
    expect(approveVehicleRes.statusCode).toBe(200);
    expect(approveVehicleRes.body.vehicle.status).toBe('active');
    expect(approveVehicleRes.body.vehicle.isActive).toBe(true);

    const driverVehicleNotif = await Notification.findOne({ recipient: d1.user._id, type: 'vehicle_approved' });
    expect(driverVehicleNotif).toBeTruthy();
  });

  it('requires owner Fayda ID, phone, Libre, and authorization letter for third-party owned vehicles before admin approval', async () => {
    const admin = await seedAdmin('+251911000080');
    const d1 = await seedDriver({
      phoneNumber: '+251911000081',
      licenseNumber: 'DL-OWNER-1',
      plateNumber: 'ET-OWN-1'
    });
    const adminToken = generateTokens(admin._id, 'admin').accessToken;
    const driverToken = generateTokens(d1.user._id, 'driver').accessToken;

    await VehicleCategory.create({
      name: 'car',
      displayName: 'Car',
      serviceType: 'both',
      isActive: true,
      capacity: { passengers: 4 },
      createdBy: admin._id
    });

    // Reject third-party vehicle missing valid owner Fayda ID
    const badRes = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleType: 'car',
        serviceType: 'intra_city',
        make: 'Toyota',
        model: 'Yaris',
        year: 2022,
        color: 'Blue',
        plateNumber: 'ET-3RD-999',
        capacity: 4,
        ownershipType: 'third_party_owned',
        ownerFullName: 'Kebede Tesfaye',
        ownerPhoneNumber: '+251911223344',
        ownerNationalId: '1234'
      });
    expect(badRes.statusCode).toBe(400);

    // Register third-party owned vehicle with owner Fayda ID
    const createRes = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleType: 'car',
        serviceType: 'intra_city',
        make: 'Toyota',
        model: 'Yaris',
        year: 2022,
        color: 'Blue',
        plateNumber: 'ET-3RD-999',
        capacity: 4,
        ownershipType: 'third_party_owned',
        ownerFullName: 'Kebede Tesfaye',
        ownerPhoneNumber: '+251911223344',
        ownerNationalId: '9876543210987654',
        insuranceExpiry: '2030-12-31',
        vehiclePhotoUrl: 'https://example.com/third-party-car.jpg',
        insurancePhotoUrl: 'https://example.com/third-party-insurance.jpg'
      });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.body.vehicle.ownershipType).toBe('third_party_owned');
    expect(createRes.body.vehicle.ownerNationalId).toBe('9876543210987654');

    const vehicleId = createRes.body.vehicle._id;

    // Admin cannot activate third-party vehicle without Libre + authorization letter
    const blockedApprove = await request(app)
      .put(`/api/vehicles/admin/${vehicleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active', isActive: true });
    expect(blockedApprove.statusCode).toBe(400);

    // Driver uploads Libre and Owner Authorization Letter
    const docRes = await request(app)
      .post(`/api/auth/vehicle-documents/${vehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        registrationPhotoUrl: 'https://example.com/libre.jpg',
        registrationExpiry: '2030-12-31',
        ownerNationalIdPhotoUrl: 'https://example.com/owner-id.jpg',
        authorizationLetterPhotoUrl: 'https://example.com/auth-letter.jpg'
      });
    expect(docRes.statusCode).toBe(200);
    expect(docRes.body.vehicle.authorizationLetterPhoto).toBe('https://example.com/auth-letter.jpg');

    const verifyOwnerRes = await request(app)
      .put(`/api/vehicles/admin/${vehicleId}/owner-verification`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'verify' });
    expect(verifyOwnerRes.statusCode).toBe(200);

    // Admin can now approve/activate the vehicle
    const approveRes = await request(app)
      .put(`/api/vehicles/admin/${vehicleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active', isActive: true });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.body.vehicle.isActive).toBe(true);

    // Unmodified driver user does NOT show fake pendingProfileUpdate
    const driversListRes = await request(app)
      .get('/api/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(driversListRes.statusCode).toBe(200);
    const fetchedDriver = driversListRes.body.drivers.find((d) => String(d.user?._id) === String(d1.user._id));
    expect(fetchedDriver?.user?.pendingProfileUpdate?.status).not.toBe('pending');

    // Editing an existing active vehicle (d1.vehicle) to third_party_owned sets it inactive & notifies admin
    const editRes = await request(app)
      .put(`/api/vehicles/my/${d1.vehicle._id}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleType: 'car',
        serviceType: 'intra_city',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        color: 'White',
        plateNumber: 'ET-OWN-1',
        capacity: 4,
        ownershipType: 'third_party_owned',
        ownerFullName: 'Abebe Bikila',
        ownerPhoneNumber: '+251911334455',
        ownerNationalId: '1122334455667788'
      });
    expect(editRes.statusCode).toBe(200);
    expect(editRes.body.vehicle.status).toBe('inactive');
    expect(editRes.body.vehicle.isActive).toBe(false);

    const editPendingNotif = await Notification.findOne({
      recipient: admin._id,
      type: 'vehicle_approval_pending',
      'data.vehicleId': d1.vehicle._id
    });
    expect(editPendingNotif).toBeTruthy();
  });
});
