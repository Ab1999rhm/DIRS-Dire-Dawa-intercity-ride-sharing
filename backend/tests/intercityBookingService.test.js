const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { app } = require('../src/server');
const { generateTokens } = require('../src/services/tokenService');
const User = require('../src/models/User');
const Driver = require('../src/models/Driver');
const Vehicle = require('../src/models/Vehicle');
const VehicleCategory = require('../src/models/VehicleCategory');
const PricingConfig = require('../src/models/PricingConfig');
const ServiceZone = require('../src/models/ServiceZone');
const RideRequest = require('../src/models/RideRequest');
const VehicleTrip = require('../src/models/VehicleTrip');
const Payment = require('../src/models/Payment');
const PlatformSettings = require('../src/models/PlatformSettings');
const Notification = require('../src/models/Notification');
const Rating = require('../src/models/Rating');
const { confirmPaidBooking } = require('../src/services/intercityBookingService');
const { expireIntercitySeatHolds } = require('../src/services/intercitySeatService');
const { sendIntercityTripReminders } = require('../src/services/intercityReminderService');
const socketManager = require('../src/sockets/socketManager');
const { cityAliasRegex } = require('../src/controllers/rides/intercityController');

describe('Intercity city label aliases', () => {
  test('matches Adama labels with country and Nazret suffix variants', () => {
    expect(cityAliasRegex('Adama').test('Adama, Ethiopia')).toBe(true);
    expect(cityAliasRegex('Adama, Ethiopia').test('Adama')).toBe(true);
    expect(cityAliasRegex('Adama (Nazret)').test('Adama, Ethiopia')).toBe(true);
  });
});

process.env.JWT_SECRET = process.env.JWT_SECRET || 'intercity_test_secret';
const originalSimulatedPayments = process.env.ALLOW_SIMULATED_PAYMENTS;
jest.setTimeout(60000);

let replSet;

beforeAll(async () => {
  process.env.ALLOW_SIMULATED_PAYMENTS = 'true';
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
  if (originalSimulatedPayments === undefined) delete process.env.ALLOW_SIMULATED_PAYMENTS;
  else process.env.ALLOW_SIMULATED_PAYMENTS = originalSimulatedPayments;
});

beforeEach(async () => {
  await RideRequest.deleteMany({});
  await VehicleTrip.deleteMany({});
  await Payment.deleteMany({});
  await Rating.deleteMany({});
  await Vehicle.deleteMany({});
  await VehicleCategory.deleteMany({});
  await PlatformSettings.deleteMany({});
  await PricingConfig.deleteMany({});
  await ServiceZone.deleteMany({});
  await Driver.deleteMany({});
  await User.deleteMany({});
  await Notification.deleteMany({});
});

async function createReservedBooking({
  holdExpiresAt = new Date(Date.now() + 60_000),
  passengerId = new mongoose.Types.ObjectId()
} = {}) {
  const tripId = new mongoose.Types.ObjectId();
  const bookingId = new mongoose.Types.ObjectId();
  const seatId = '1A';

  await VehicleTrip.create({
    _id: tripId,
    vehicle: new mongoose.Types.ObjectId(),
    driver: new mongoose.Types.ObjectId(),
    rideType: 'intercity',
    vehicleType: 'bus',
    destinationCity: 'Harar',
    departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
    capacity: 1,
    farePerSeat: 800,
    seats: [{
      seatId,
      status: 'reserved',
      passenger: passengerId,
      rideRequest: bookingId,
      holdExpiresAt
    }]
  });

  await RideRequest.create({
    _id: bookingId,
    passenger: passengerId,
    rideType: 'intercity',
    pickupLocation: {
      address: 'Dire Dawa',
      coordinates: { type: 'Point', coordinates: [41.85, 9.6] }
    },
    dropoffLocation: {
      address: 'Harar',
      coordinates: { type: 'Point', coordinates: [42.13, 9.31] }
    },
    estimatedFare: 800,
    selectedSeats: [seatId],
    vehicleTrip: tripId,
    bookingStatus: 'reserved',
    paymentStatus: 'completed',
    holdExpiresAt,
    expiresAt: null
  });

  return { bookingId, tripId, passengerId };
}

describe('intercity booking settlement', () => {
  it('allows admins to register a physical vehicle for an enabled intra-city category', async () => {
    const admin = await User.create({
      firstName: 'Fleet',
      lastName: 'Admin',
      phoneNumber: '+251900000362',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    await VehicleCategory.create({
      name: 'test_intra',
      displayName: 'Test Intra Vehicle',
      capacity: { passengers: 4, luggage: 2 },
      serviceType: 'intra_city',
      createdBy: admin._id
    });

    const response = await request(app)
      .post('/api/vehicles/admin')
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`)
      .send({
        vehicleType: 'test_intra',
        serviceType: 'intra_city',
        make: 'Toyota',
        model: 'Vitz',
        year: 2022,
        color: 'White',
        plateNumber: 'INTRA-TEST-1',
        capacity: 4
      });

    expect(response.statusCode).toBe(201);
    expect(response.body.vehicle.serviceType).toBe('intra_city');
  });

  it('lets a driver register and update multiple vehicles owned by their account', async () => {
    const user = await User.create({
      firstName: 'Multi',
      lastName: 'Vehicle',
      phoneNumber: '+251900000366',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true,
      serviceType: 'both'
    });
    const driver = await Driver.create({
      user: user._id,
      licenseNumber: 'MULTI-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'MULTI-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const token = generateTokens(user._id).accessToken;
    const vehicleDetails = {
      vehicleType: 'car',
      serviceType: 'both',
      make: 'Toyota',
      model: 'Corolla',
      year: 2022,
      color: 'White',
      capacity: 4
    };

    const incompatibleVehicle = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ...vehicleDetails,
        vehicleType: 'bus',
        serviceType: 'intra_city',
        plateNumber: 'MULTI-VEHICLE-INVALID'
      });
    expect(incompatibleVehicle.statusCode).toBe(400);

    const firstVehicle = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...vehicleDetails, plateNumber: 'MULTI-VEHICLE-1' });
    const secondVehicle = await request(app)
      .post('/api/vehicles')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...vehicleDetails, model: 'Vitz', plateNumber: 'MULTI-VEHICLE-2' });

    expect(firstVehicle.statusCode).toBe(201);
    expect(secondVehicle.statusCode).toBe(201);
    expect(firstVehicle.body.vehicle.driver).toBe(String(driver._id));
    expect(secondVehicle.body.vehicle.driver).toBe(String(driver._id));

    const listResponse = await request(app)
      .get('/api/vehicles/my')
      .set('Authorization', `Bearer ${token}`);
    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.body.vehicles).toHaveLength(2);
    expect(listResponse.body.vehicle).toBeNull();
    expect(listResponse.body.vehicles.every((item) => !item.isActive)).toBe(true);

    const updateResponse = await request(app)
      .put(`/api/vehicles/my/${secondVehicle.body.vehicle._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...vehicleDetails, model: 'Updated Vitz', plateNumber: 'MULTI-VEHICLE-2' });

    expect(updateResponse.statusCode).toBe(200);
    expect(updateResponse.body.vehicle.model).toBe('Updated Vitz');
    expect(await Vehicle.countDocuments({ driver: driver._id })).toBe(2);
  });

  it('lets admins edit and delete fleet vehicles that have no trip history', async () => {
    const admin = await User.create({
      firstName: 'Fleet',
      lastName: 'Editor',
      phoneNumber: '+251900000364',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    await VehicleCategory.create({
      name: 'fleet_test',
      displayName: 'Fleet Test',
      capacity: { passengers: 6, luggage: 2 },
      serviceType: 'both',
      createdBy: admin._id
    });
    const vehicle = await Vehicle.create({
      vehicleType: 'fleet_test',
      serviceType: 'intra_city',
      make: 'Toyota',
      model: 'Old model',
      year: 2022,
      color: 'White',
      plateNumber: 'FLEET-EDIT-1',
      capacity: 4,
      status: 'inactive',
      isActive: false
    });
    const token = generateTokens(admin._id).accessToken;

    const editResponse = await request(app)
      .put(`/api/vehicles/admin/${vehicle._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        model: 'Updated model',
        plateNumber: 'FLEET-EDIT-2',
        capacity: 5,
        seatLayout: [
          { seatId: 'Front-L', row: 1, column: 1 },
          { seatId: 'Front-R', row: 1, column: 3 },
          { seatId: 'Back-1', row: 2, column: 1 },
          { seatId: 'Back-2', row: 2, column: 2 },
          { seatId: 'Back-3', row: 2, column: 3 }
        ]
      });

    expect(editResponse.statusCode).toBe(200);
    expect(editResponse.body.vehicle).toMatchObject({
      model: 'Updated model',
      plateNumber: 'FLEET-EDIT-2',
      capacity: 5,
      seatLayout: [
        { seatId: 'Front-L', row: 1, column: 1 },
        { seatId: 'Front-R', row: 1, column: 3 },
        { seatId: 'Back-1', row: 2, column: 1 },
        { seatId: 'Back-2', row: 2, column: 2 },
        { seatId: 'Back-3', row: 2, column: 3 }
      ]
    });

    const invalidLayoutResponse = await request(app)
      .put(`/api/vehicles/admin/${vehicle._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        seatLayout: [
          { seatId: 'Duplicate', row: 1, column: 1 },
          { seatId: 'duplicate', row: 1, column: 2 },
          { seatId: 'Back-1', row: 2, column: 1 },
          { seatId: 'Back-2', row: 2, column: 2 },
          { seatId: 'Back-3', row: 2, column: 3 }
        ]
      });
    expect(invalidLayoutResponse.statusCode).toBe(400);
    expect(invalidLayoutResponse.body.error).toMatch(/codes must be unique/i);

    const resizeResponse = await request(app)
      .put(`/api/vehicles/admin/${vehicle._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ capacity: 4 });
    expect(resizeResponse.statusCode).toBe(200);
    expect(resizeResponse.body.vehicle.capacity).toBe(4);
    expect(resizeResponse.body.vehicle.seatLayout).toEqual([]);

    const deleteResponse = await request(app)
      .delete(`/api/vehicles/admin/${vehicle._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(deleteResponse.statusCode).toBe(200);
    expect(await Vehicle.findById(vehicle._id)).toBeNull();
  });

  it('protects fleet vehicles referenced by intercity trip history from permanent deletion', async () => {
    const admin = await User.create({
      firstName: 'Fleet',
      lastName: 'History',
      phoneNumber: '+251900000365',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const vehicle = await Vehicle.create({
      vehicleType: 'bus',
      serviceType: 'intercity',
      make: 'Toyota',
      model: 'Coaster',
      year: 2022,
      color: 'White',
      plateNumber: 'FLEET-HISTORY-1',
      capacity: 30
    });
    await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: new mongoose.Types.ObjectId(),
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const response = await request(app)
      .delete(`/api/vehicles/admin/${vehicle._id}`)
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toMatch(/trip or booking history/i);
    expect(await Vehicle.findById(vehicle._id)).not.toBeNull();
  });

  it('exposes built-in intercity categories through the shared category endpoint', async () => {
    const response = await request(app).get('/api/vehicles/categories');
    const vipBus = response.body.categories.find(category => category.name === 'vip_bus');

    expect(response.statusCode).toBe(200);
    expect(vipBus).toMatchObject({
      displayName: 'VIP Bus',
      serviceType: 'intercity',
      capacity: { passengers: 24 }
    });
  });

  it('uses the saved intercity category tariff for scheduled ticket and seat reservation prices', async () => {
    const admin = await User.create({
      firstName: 'Fare',
      lastName: 'Admin',
      phoneNumber: '+251900000364',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const driverUser = await User.create({
      firstName: 'Fare',
      lastName: 'Driver',
      phoneNumber: '+251900000365',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    const passenger = await User.create({
      firstName: 'Fare',
      lastName: 'Passenger',
      phoneNumber: '+251900000366',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const driver = await Driver.create({
      user: driverUser._id,
      licenseNumber: 'FARE-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'FARE-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const vehicle = await Vehicle.create({
      driver: driver._id,
      vehicleType: 'vip_bus',
      make: 'Test',
      model: 'VIP Coach',
      year: 2024,
      color: 'White',
      plateNumber: 'FARE-TEST-1',
      capacity: 24,
      serviceType: 'intercity'
    });
    const zone = await ServiceZone.create({
      name: 'Dire Dawa Intercity Fare Zone',
      zoneType: 'intercity',
      boundaries: {
        type: 'Polygon',
        coordinates: [[
          [41.7, 9.5],
          [42.0, 9.5],
          [42.0, 9.8],
          [41.7, 9.8],
          [41.7, 9.5]
        ]]
      },
      centerPoint: { type: 'Point', coordinates: [41.85, 9.6] },
      createdBy: admin._id
    });
    const tariff = await PricingConfig.create({
      zoneId: zone._id,
      vehicleType: 'vip_bus',
      rideType: 'intercity',
      baseFare: 200,
      perKmRate: 2,
      perMinuteRate: 1,
      minimumFare: 50,
      createdBy: admin._id
    });
    const departureTime = new Date(Date.now() + 4 * 60 * 60 * 1000);
    const estimatedArrivalTime = new Date(departureTime.getTime() + 90 * 60 * 1000);

    const scheduleResponse = await request(app)
      .post('/api/rides/intercity/trips')
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`)
      .send({
        vehicle: vehicle._id,
        driver: driverUser._id,
        departureCity: 'Dire Dawa',
        destinationCity: 'Harar',
        departureTime: departureTime.toISOString(),
        estimatedArrivalTime: estimatedArrivalTime.toISOString(),
        fareOverrideEnabled: false
      });

    expect(scheduleResponse.statusCode).toBe(201);
    const trip = scheduleResponse.body.trip;
    expect(trip.seats.slice(0, 4).map(seat => seat.seatId)).toEqual(['1A', '1B', '1C', '1D']);
    expect(trip.seats.slice(0, 4).map(seat => seat.column)).toEqual([1, 2, 4, 5]);
    expect(trip.farePricing.pricingConfig).toBe(String(tariff._id));
    expect(trip.farePricing.source).toBe('tariff');
    expect(trip.farePerSeat).toBe(trip.farePricing.fareBreakdown.totalFare);
    expect(trip.farePerSeat).toBeGreaterThan(200);

    const reservationResponse = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/reserve`)
      .set('Authorization', `Bearer ${generateTokens(passenger._id).accessToken}`)
      .send({
        seatIds: ['1A'],
        passengers: [{
          fullName: 'Fare Passenger',
          nationalId: '1234567890123456',
          isBooker: true,
          seatNumbers: ['1A']
        }]
      });

    expect(reservationResponse.statusCode).toBe(201);
    expect(reservationResponse.body.booking.amount).toBe(trip.farePerSeat);
  });

  it('updates scheduled trip vehicle, driver, capacity, and fare', async () => {
    const admin = await User.create({
      firstName: 'Schedule',
      lastName: 'Admin',
      phoneNumber: '+251900000367',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const drivers = await Promise.all([
      User.create({ firstName: 'First', lastName: 'Driver', phoneNumber: '+251900000368', password: 'driver_test_password', role: 'driver', isVerified: true }),
      User.create({ firstName: 'Second', lastName: 'Driver', phoneNumber: '+251900000369', password: 'driver_test_password', role: 'driver', isVerified: true })
    ]);
    const driverProfiles = await Promise.all(drivers.map((user, index) => Driver.create({
      user: user._id,
      licenseNumber: `SCHEDULE-DL-00${index + 1}`,
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: `SCHEDULE-NID-00${index + 1}`,
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    })));
    const vehicles = await Promise.all([
      Vehicle.create({ driver: driverProfiles[0]._id, vehicleType: 'vip_bus', make: 'Test', model: 'Coach A', year: 2024, color: 'White', plateNumber: 'SCHEDULE-1', capacity: 24, serviceType: 'intercity' }),
      Vehicle.create({
        driver: driverProfiles[1]._id,
        vehicleType: 'minibus',
        make: 'Test',
        model: 'Coach B',
        year: 2024,
        color: 'Blue',
        plateNumber: 'SCHEDULE-2',
        capacity: 16,
        serviceType: 'intercity',
        seatLayout: Array.from({ length: 16 }, (_, index) => {
          const row = Math.floor(index / 3) + 1;
          const position = index % 3;
          return {
            seatId: `B${row}${String.fromCharCode(65 + position)}`,
            row,
            column: position < 2 ? position + 1 : 4
          };
        })
      }),
      Vehicle.create({ driver: driverProfiles[0]._id, vehicleType: 'vip_bus', make: 'Test', model: 'Coach C', year: 2024, color: 'Red', plateNumber: 'SCHEDULE-3', capacity: 24, serviceType: 'intercity' })
    ]);
    const token = generateTokens(admin._id).accessToken;
    const departureTime = new Date(Date.now() + 6 * 60 * 60 * 1000);
    const mismatchedDriverResponse = await request(app)
      .post('/api/rides/intercity/trips')
      .set('Authorization', `Bearer ${token}`)
      .send({
        vehicle: vehicles[0]._id,
        driver: drivers[1]._id,
        destinationCity: 'Harar',
        departureTime: departureTime.toISOString(),
        fareOverrideEnabled: true,
        farePerSeat: 500
      });

    expect(mismatchedDriverResponse.statusCode).toBe(400);

    const createResponse = await request(app)
      .post('/api/rides/intercity/trips')
      .set('Authorization', `Bearer ${token}`)
      .send({
        vehicle: vehicles[0]._id,
        driver: drivers[0]._id,
        destinationCity: 'Harar',
        departureTime: departureTime.toISOString(),
        fareOverrideEnabled: true,
        farePerSeat: 500
      });

    expect(createResponse.statusCode).toBe(201);
    const trip = createResponse.body.trip;
    const tripDurationMinutes = trip.farePricing.durationMinutes || 120;
    const overlappingDeparture = new Date(
      departureTime.getTime() + Math.max(1, Math.floor(tripDurationMinutes / 2)) * 60 * 1000
    );
    const overlappingTripResponse = await request(app)
      .post('/api/rides/intercity/trips')
      .set('Authorization', `Bearer ${token}`)
      .send({
        vehicle: vehicles[2]._id,
        driver: drivers[0]._id,
        destinationCity: 'Jijiga',
        departureTime: overlappingDeparture.toISOString(),
        estimatedArrivalTime: new Date(
          overlappingDeparture.getTime() + tripDurationMinutes * 60 * 1000
        ).toISOString(),
        fareOverrideEnabled: true,
        farePerSeat: 500
      });

    expect(overlappingTripResponse.statusCode).toBe(409);

    const updateResponse = await request(app)
      .put(`/api/rides/intercity/trips/${trip._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        vehicle: vehicles[1]._id,
        driver: drivers[1]._id,
        destinationCity: 'Jijiga',
        departureTime: new Date(departureTime.getTime() + 60 * 60 * 1000).toISOString(),
        fareOverrideEnabled: true,
        farePerSeat: 650
      });

    expect(updateResponse.statusCode).toBe(200);
    expect(String(updateResponse.body.trip.vehicle)).toBe(String(vehicles[1]._id));
    expect(String(updateResponse.body.trip.driver)).toBe(String(drivers[1]._id));
    expect(updateResponse.body.trip.capacity).toBe(16);
    expect(updateResponse.body.trip.seats).toHaveLength(16);
    expect(updateResponse.body.trip.seats[0]).toMatchObject({ seatId: 'B1A', row: 1, column: 1 });
    expect(updateResponse.body.trip.seats[2]).toMatchObject({ seatId: 'B1C', row: 1, column: 4 });
    expect(updateResponse.body.trip.farePerSeat).toBe(650);
    expect(updateResponse.body.trip.destinationCity).toBe('Jijiga');
  });

  it('prevents an intracity ride from overlapping a drivers scheduled intercity trip', async () => {
    const passenger = await User.create({
      firstName: 'Overlap',
      lastName: 'Passenger',
      phoneNumber: '+251900000372',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const driverUser = await User.create({
      firstName: 'Overlap',
      lastName: 'Driver',
      phoneNumber: '+251900000373',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    const driver = await Driver.create({
      user: driverUser._id,
      licenseNumber: 'OVERLAP-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'OVERLAP-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved',
      isAvailable: true
    });
    const vehicle = await Vehicle.create({
      driver: driver._id,
      vehicleType: 'car',
      make: 'Test',
      model: 'Sedan',
      year: 2024,
      color: 'White',
      plateNumber: 'OVERLAP-1',
      capacity: 4,
      isActive: true
    });
    await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 20 * 60 * 1000),
      estimatedArrivalTime: new Date(Date.now() + 3 * 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      status: 'scheduled'
    });
    const rideRequest = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intra_city',
      pickupLocation: {
        address: 'Dire Dawa Center',
        coordinates: { type: 'Point', coordinates: [41.85, 9.6] }
      },
      dropoffLocation: {
        address: 'Sabian',
        coordinates: { type: 'Point', coordinates: [41.86, 9.59] }
      },
      route: { distance: 5000, duration: 60 * 60 },
      estimatedFare: 200,
      status: 'pending'
    });

    const response = await request(app)
      .post(`/api/rides/${rideRequest._id}/accept`)
      .set('Authorization', `Bearer ${generateTokens(driverUser._id).accessToken}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toMatch(/intercity trip scheduled/i);
    const unchangedDriver = await Driver.findById(driver._id);
    expect(unchangedDriver.currentTrip).toBeNull();
  });

  it('sets the driver account service type from the submitted onboarding vehicle', async () => {
    const user = await User.create({
      firstName: 'Onboarding',
      lastName: 'Driver',
      phoneNumber: '+251900000370',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true,
      serviceType: 'intra_city'
    });
    await Driver.create({
      user: user._id,
      licenseNumber: 'ONBOARDING-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'pending',
      nationalId: 'PENDING',
      nationalIdPhoto: 'pending'
    });

    const response = await request(app)
      .post('/api/auth/driver-onboarding')
      .set('Authorization', `Bearer ${generateTokens(user._id).accessToken}`)
      .send({
        licensePhotoUrl: 'https://example.com/license.jpg',
        nationalIdPhotoUrl: 'https://example.com/id.jpg',
        licenseNumber: 'ONBOARDING-DL-001',
        licenseExpiry: '2030-12-31',
        nationalId: '1234567890123456',
        librePhotoUrl: 'https://example.com/libre.jpg',
        commercialInsurancePhotoUrl: 'https://example.com/commercial-insurance.jpg',
        policeClearancePhotoUrl: 'https://example.com/police.jpg',
        vehiclePhotoUrl: 'https://example.com/vehicle.jpg',
        registrationPhotoUrl: 'https://example.com/registration.jpg',
        vehicleInsurancePhotoUrl: 'https://example.com/vehicle-insurance.jpg',
        vehicleType: 'minibus',
        make: 'Test',
        model: 'Minibus',
        year: 2024,
        color: 'White',
        plateNumber: 'ONBOARDING-1',
        capacity: 16,
        serviceType: 'intercity'
      });

    expect(response.statusCode).toBe(200);
    expect((await User.findById(user._id)).serviceType).toBe('intercity');
    expect(response.body.vehicle.serviceType).toBe('intercity');
  });

  it('rejects a physical vehicle service type that its category does not support', async () => {
    const admin = await User.create({
      firstName: 'Fleet',
      lastName: 'Admin',
      phoneNumber: '+251900000363',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    await VehicleCategory.create({
      name: 'test_intra',
      displayName: 'Test Intra Vehicle',
      capacity: { passengers: 4, luggage: 2 },
      serviceType: 'intra_city',
      createdBy: admin._id
    });

    const response = await request(app)
      .post('/api/vehicles/admin')
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`)
      .send({
        vehicleType: 'test_intra',
        serviceType: 'intercity',
        make: 'Toyota',
        model: 'Vitz',
        year: 2022,
        color: 'White',
        plateNumber: 'INTRA-TEST-2',
        capacity: 4
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toMatch(/not enabled for intercity/i);
  });

  it('allows admins to delete a future scheduled trip with no seat or booking history', async () => {
    const admin = await User.create({
      firstName: 'Delete',
      lastName: 'Admin',
      phoneNumber: '+251900000360',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const trip = await VehicleTrip.create({
      vehicle: new mongoose.Types.ObjectId(),
      driver: new mongoose.Types.ObjectId(),
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const response = await request(app)
      .delete(`/api/admin/intercity/trips/${trip._id}`)
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.tripId).toBe(String(trip._id));
    expect(await VehicleTrip.findById(trip._id)).toBeNull();
  });

  it('refuses to delete a scheduled trip that has a passenger booking', async () => {
    const admin = await User.create({
      firstName: 'Protected',
      lastName: 'Admin',
      phoneNumber: '+251900000361',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const { tripId } = await createReservedBooking();

    const response = await request(app)
      .delete(`/api/admin/intercity/trips/${tripId}`)
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toMatch(/cannot be deleted/i);
    expect(await VehicleTrip.findById(tripId)).not.toBeNull();
  });

  it('returns driver photos, rating summaries, and recent written reviews in search results', async () => {
    const passenger = await User.create({
      firstName: 'Search',
      lastName: 'Passenger',
      phoneNumber: '+251900000350',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const reviewer = await User.create({
      firstName: 'Review',
      lastName: 'Passenger',
      phoneNumber: '+251900000351',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const driver = await User.create({
      firstName: 'Search',
      lastName: 'Driver',
      phoneNumber: '+251900000352',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true,
      profilePhoto: 'https://example.com/driver.jpg'
    });
    const driverProfile = await Driver.create({
      user: driver._id,
      licenseNumber: 'SEARCH-DRIVER-001',
      licenseExpiry: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'SEARCH-NATIONAL-001',
      nationalIdPhoto: 'https://example.com/national-id.jpg',
      verificationStatus: 'approved'
    });
    const vehicle = await Vehicle.create({
      driver: driverProfile._id,
      vehicleType: 'bus',
      serviceType: 'intercity',
      make: 'Test',
      model: 'Coach',
      year: 2022,
      color: 'white',
      plateNumber: 'SEARCH-001',
      capacity: 2
    });
    const travelDate = new Date(Date.now() + 36 * 60 * 60 * 1000)
      .toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
    const departureTime = new Date(`${travelDate}T01:48:00+03:00`);
    await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: driver._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime,
      capacity: 2,
      farePerSeat: 800,
      seats: [{ seatId: '1A', status: 'available' }, { seatId: '1B', status: 'available' }]
    });
    const unavailableVehicles = await Vehicle.create([
      {
        driver: driverProfile._id,
        vehicleType: 'bus',
        serviceType: 'intercity',
        make: 'Test',
        model: 'Inactive',
        year: 2022,
        color: 'black',
        plateNumber: 'SEARCH-002',
        capacity: 1,
        isActive: false,
        status: 'inactive'
      },
      {
        driver: driverProfile._id,
        vehicleType: 'bus',
        serviceType: 'intercity',
        make: 'Test',
        model: 'Full',
        year: 2022,
        color: 'black',
        plateNumber: 'SEARCH-003',
        capacity: 1
      }
    ]);
    await VehicleTrip.create([
      {
        vehicle: unavailableVehicles[0]._id,
        driver: driver._id,
        rideType: 'intercity',
        vehicleType: 'bus',
        departureCity: 'Dire Dawa',
        destinationCity: 'Harar',
        departureTime,
        capacity: 1,
        farePerSeat: 800,
        seats: [{ seatId: '1A', status: 'available' }]
      },
      {
        vehicle: unavailableVehicles[1]._id,
        driver: driver._id,
        rideType: 'intercity',
        vehicleType: 'bus',
        departureCity: 'Dire Dawa',
        destinationCity: 'Harar',
        departureTime,
        capacity: 1,
        farePerSeat: 800,
        seats: [{ seatId: '1A', status: 'booked' }]
      }
    ]);
    await Rating.create([
      {
        trip: new mongoose.Types.ObjectId(),
        rater: passenger._id,
        ratee: driver._id,
        rating: 5,
        comment: 'Very professional driver.'
      },
      {
        trip: new mongoose.Types.ObjectId(),
        rater: reviewer._id,
        ratee: driver._id,
        rating: 4,
        comment: 'Comfortable and safe trip.'
      }
    ]);

    const response = await request(app)
      .get(`/api/rides/intercity/trips?departureCity=Dire%20Dawa&destinationCity=Harar&date=${travelDate}`)
      .set('Authorization', `Bearer ${generateTokens(passenger._id).accessToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.trips).toHaveLength(1);
    expect(response.body.trips[0].vehicle.plateNumber).toBe('SEARCH-001');
    expect(response.body.trips[0].driver).toMatchObject({
      firstName: 'Search',
      profilePhoto: 'https://example.com/driver.jpg',
      averageRating: 4.5,
      totalRatings: 2
    });
    expect(response.body.trips[0].driver.recentReviews).toHaveLength(2);
    expect(response.body.trips[0].driver.recentReviews.map(review => review.comment)).toEqual(
      expect.arrayContaining(['Very professional driver.', 'Comfortable and safe trip.'])
    );
    expect(response.body.trips[0].driver.recentReviews[0]).not.toHaveProperty('rater');
  });

  it('broadcasts seat holds and paid confirmations to connected passenger clients', async () => {
    const passenger = await User.create({
      firstName: 'Live',
      lastName: 'Passenger',
      phoneNumber: '+251900000353',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const driverUser = await User.create({
      firstName: 'Live',
      lastName: 'Driver',
      phoneNumber: '+251900000354',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    await Driver.create({
      user: driverUser._id,
      licenseNumber: 'LIVE-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'LIVE-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const trip = await VehicleTrip.create({
      vehicle: new mongoose.Types.ObjectId(),
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const emit = jest.fn();
    const to = jest.fn(() => ({ emit }));
    jest.spyOn(socketManager, 'isInitialized').mockReturnValue(true);
    jest.spyOn(socketManager, 'getIO').mockReturnValue({ to });
    try {
      const passengerToken = generateTokens(passenger._id).accessToken;
      const reservation = await request(app)
        .post(`/api/rides/intercity/trips/${trip._id}/reserve`)
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({
          seatIds: ['1A'],
          passengers: [{
            fullName: 'Live Passenger',
            nationalId: '1234567890123456',
            isBooker: true,
            seatNumbers: ['1A']
          }]
        });
      expect(reservation.statusCode).toBe(201);
      expect(emit).toHaveBeenLastCalledWith('intercity_seats_updated', expect.objectContaining({
        tripId: String(trip._id),
        availableSeats: 0,
        seats: [{ seatId: '1A', status: 'reserved' }]
      }));

      const payment = await request(app)
        .post(`/api/rides/intercity/bookings/${reservation.body.booking.rideRequestId}/confirm`)
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({ method: 'chapa' });
      expect(payment.statusCode).toBe(200);
      expect(emit).toHaveBeenCalledWith('intercity_seats_updated', expect.objectContaining({
        tripId: String(trip._id),
        availableSeats: 0,
        seats: [{ seatId: '1A', status: 'booked' }]
      }));
      expect(to).toHaveBeenCalledWith('passengers');
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('releases expired holds and broadcasts the newly available seat', async () => {
    const { bookingId, tripId } = await createReservedBooking();
    const expiredAt = new Date(Date.now() - 1000);
    await RideRequest.updateOne({ _id: bookingId }, { $set: { holdExpiresAt: expiredAt } });
    await VehicleTrip.updateOne(
      { _id: tripId },
      { $set: { 'seats.$[seat].holdExpiresAt': expiredAt } },
      { arrayFilters: [{ 'seat.seatId': '1A' }] }
    );
    const emit = jest.fn();
    const to = jest.fn(() => ({ emit }));
    jest.spyOn(socketManager, 'isInitialized').mockReturnValue(true);
    jest.spyOn(socketManager, 'getIO').mockReturnValue({ to });
    try {
      await expireIntercitySeatHolds();

      const [trip, booking] = await Promise.all([
        VehicleTrip.findById(tripId),
        RideRequest.findById(bookingId)
      ]);
      expect(trip.seats[0].status).toBe('available');
      expect(booking.bookingStatus).toBe('expired');
      expect(emit).toHaveBeenCalledWith('intercity_seats_updated', expect.objectContaining({
        tripId: String(tripId),
        availableSeats: 1,
        seats: [{ seatId: '1A', status: 'available' }]
      }));
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('returns released seats and trip details for an expired unpaid booking', async () => {
    const passenger = await User.create({
      firstName: 'Expired',
      lastName: 'Passenger',
      phoneNumber: '+251900000368',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const { bookingId } = await createReservedBooking({
      holdExpiresAt: new Date(Date.now() - 60_000),
      passengerId: passenger._id
    });
    await RideRequest.updateOne({ _id: bookingId }, { $set: { paymentStatus: 'unpaid' } });
    await expireIntercitySeatHolds();

    const response = await request(app)
      .get('/api/rides/intercity/bookings')
      .set('Authorization', `Bearer ${generateTokens(passenger._id).accessToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.bookings[0]).toMatchObject({
      bookingStatus: 'expired',
      paymentStatus: 'unpaid',
      trip: {
        capacity: 1,
        status: 'scheduled',
        seats: [{ seatId: '1A', status: 'available' }]
      }
    });
  });

  it('hides expired booking history for its passenger while preserving the booking record', async () => {
    const passenger = await User.create({
      firstName: 'History',
      lastName: 'Passenger',
      phoneNumber: '+251900000369',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    const { bookingId } = await createReservedBooking({
      holdExpiresAt: new Date(Date.now() - 60_000),
      passengerId: passenger._id
    });
    await RideRequest.updateOne(
      { _id: bookingId },
      { $set: { bookingStatus: 'expired', paymentStatus: 'unpaid' } }
    );
    const token = generateTokens(passenger._id).accessToken;

    const hideResponse = await request(app)
      .post('/api/rides/intercity/bookings/history/hide')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookingIds: [bookingId.toString()] });
    expect(hideResponse.statusCode).toBe(200);
    expect(hideResponse.body.hiddenCount).toBe(1);
    expect((await RideRequest.findById(bookingId)).passengerHistoryHiddenAt).toBeInstanceOf(Date);

    const listResponse = await request(app)
      .get('/api/rides/intercity/bookings')
      .set('Authorization', `Bearer ${token}`);
    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.body.bookings).toHaveLength(0);
    expect(await RideRequest.exists({ _id: bookingId })).toBeTruthy();
  });

  it('returns only unfinished VehicleTrips for the driver Pending filter', async () => {
    const driverUser = await User.create({
      firstName: 'Pending',
      lastName: 'Driver',
      phoneNumber: '+251900000370',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    await Driver.create({
      user: driverUser._id,
      licenseNumber: 'PENDING-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'PENDING-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const vehicleId = new mongoose.Types.ObjectId();
    const statuses = ['scheduled', 'boarding', 'in_progress', 'completed', 'cancelled'];
    const vehicleTrips = await Promise.all(statuses.map(status => VehicleTrip.create({
      vehicle: vehicleId,
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 300,
      status,
      seats: []
    })));
    const response = await request(app)
      .get('/api/rides/driver/trips?status=pending')
      .set('Authorization', `Bearer ${generateTokens(driverUser._id).accessToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.vehicleTrips.map(trip => trip.status).sort()).toEqual(['boarding', 'in_progress', 'scheduled']);
    expect(response.body.vehicleTrips.map(trip => String(trip._id)).sort()).toEqual(
      vehicleTrips.filter(trip => ['scheduled', 'boarding', 'in_progress'].includes(trip.status))
        .map(trip => String(trip._id)).sort()
    );
  });

  it('confirms a paid booking once and issues a scannable ticket', async () => {
    const { bookingId, tripId } = await createReservedBooking();

    const first = await confirmPaidBooking(bookingId);
    const second = await confirmPaidBooking(bookingId);
    const trip = await VehicleTrip.findById(tripId);
    const seat = trip.seats[0];

    expect(first.booking.bookingStatus).toBe('confirmed');
    expect(first.booking.bookingCode).toMatch(/^DIRS-[A-F0-9]+$/);
    expect(first.booking.qrCode).toBe(first.booking.bookingCode);
    expect(second.alreadyConfirmed).toBe(true);
    expect(trip.totalCollected).toBe(800);
    expect(trip.escrowAmount).toBe(800);
    expect(seat.status).toBe('booked');
    expect(seat.bookingCode).toBe(first.booking.bookingCode);
  });

  it('marks a late payment for refund instead of confirming an expired seat hold', async () => {
    const { bookingId, tripId } = await createReservedBooking({
      holdExpiresAt: new Date(Date.now() - 60_000)
    });

    const result = await confirmPaidBooking(bookingId);
    const booking = await RideRequest.findById(bookingId);
    const trip = await VehicleTrip.findById(tripId);

    expect(result.holdExpired).toBe(true);
    expect(booking.bookingStatus).toBe('expired');
    expect(booking.paymentStatus).toBe('refund_pending');
    expect(booking.refundStatus).toBe('pending');
    expect(booking.refundAmount).toBe(800);
    expect(trip.totalCollected).toBe(0);
    expect(trip.escrowAmount).toBe(0);
  });

  it('creates one in-app notification for an upcoming intercity trip', async () => {
    const { bookingId, passengerId } = await createReservedBooking();
    await User.create({
      _id: passengerId,
      firstName: 'Reminder',
      lastName: 'Passenger',
      phoneNumber: '+251900000301',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true
    });
    await RideRequest.updateOne({ _id: bookingId }, { $set: { bookingStatus: 'confirmed' } });

    await sendIntercityTripReminders();
    await sendIntercityTripReminders();

    const notifications = await Notification.find({
      recipient: passengerId,
      type: 'intercity_trip_reminder'
    });
    const booking = await RideRequest.findById(bookingId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].channel).toBe('in_app');
    expect(booking.reminder24hSentAt).toBeTruthy();
  });

  it('records a partial cancellation refund and retained amount in trip accounting', async () => {
    const { bookingId, passengerId, tripId } = await createReservedBooking();
    const passenger = await User.create({
      _id: passengerId,
      firstName: 'Partial',
      lastName: 'Refund',
      phoneNumber: '+251900000302',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true,
      walletBalance: 0
    });
    const admin = await User.create({
      firstName: 'Report',
      lastName: 'Admin',
      phoneNumber: '+251900000303',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const trip = await VehicleTrip.findById(tripId);
    trip.departureTime = new Date(Date.now() + 12 * 60 * 60 * 1000);
    trip.totalCollected = 800;
    trip.escrowAmount = 800;
    trip.escrowStatus = 'held';
    trip.seats[0].status = 'booked';
    trip.seats[0].holdExpiresAt = null;
    await trip.save();
    const payment = await Payment.create({
      type: 'trip_payment',
      vehicleTrip: tripId,
      rideRequest: bookingId,
      passenger: passengerId,
      amount: 800,
      fareAmount: 800,
      method: 'wallet',
      status: 'completed',
      paidAt: new Date(),
      transactionId: 'WALLET-PARTIAL-1'
    });
    await RideRequest.updateOne(
      { _id: bookingId },
      { $set: { bookingStatus: 'confirmed', paymentStatus: 'completed', paymentId: payment._id } }
    );
    const passengerToken = generateTokens(passenger._id).accessToken;
    const cancellation = await request(app)
      .post(`/api/rides/intercity/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'Departure time changed unexpectedly' });

    expect(cancellation.statusCode).toBe(200);
    expect(cancellation.body.refundAmount).toBe(720);
    expect(cancellation.body.refundStatus).toBe('pending');
    expect((await User.findById(passengerId)).walletBalance).toBe(0);
    expect((await VehicleTrip.findById(tripId)).escrowAmount).toBe(800);

    const adminRefund = await request(app)
      .post(`/api/admin/intercity/bookings/${bookingId}/refund`)
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`)
      .send({});
    expect(adminRefund.statusCode).toBe(200);
    expect(adminRefund.body.amount).toBe(720);

    const [savedPassenger, savedTrip, savedPayment] = await Promise.all([
      User.findById(passengerId),
      VehicleTrip.findById(tripId),
      Payment.findById(payment._id)
    ]);
    expect(savedPassenger.walletBalance).toBe(720);
    expect(savedTrip.totalCollected).toBe(80);
    expect(savedTrip.escrowAmount).toBe(0);
    expect(savedTrip.platformCommission).toBe(80);
    expect(savedTrip.escrowStatus).toBe('released');
    expect(savedPayment.refundedAmount).toBe(720);

    const report = await request(app)
      .get('/api/admin/intercity/report')
      .set('Authorization', `Bearer ${generateTokens(admin._id).accessToken}`);
    expect(report.statusCode).toBe(200);
    expect(report.body.collectedAmount).toBe(80);
    expect(report.body.platformCommission).toBe(80);
  });

  it('credits a pending Chapa refund to the DIRS wallet and settles trip accounting', async () => {
    const { bookingId, passengerId, tripId } = await createReservedBooking();
    const passenger = await User.create({
      _id: passengerId,
      firstName: 'Chapa',
      lastName: 'Refund',
      phoneNumber: '+251900000304',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true,
      walletBalance: 0
    });
    const admin = await User.create({
      firstName: 'Refund',
      lastName: 'Admin',
      phoneNumber: '+251900000305',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const trip = await VehicleTrip.findById(tripId);
    trip.departureTime = new Date(Date.now() + 12 * 60 * 60 * 1000);
    trip.totalCollected = 800;
    trip.escrowAmount = 800;
    trip.escrowStatus = 'held';
    trip.seats[0].status = 'booked';
    trip.seats[0].holdExpiresAt = null;
    await trip.save();
    const payment = await Payment.create({
      type: 'trip_payment',
      vehicleTrip: tripId,
      rideRequest: bookingId,
      passenger: passengerId,
      amount: 800,
      fareAmount: 800,
      method: 'chapa',
      status: 'completed',
      paidAt: new Date(),
      transactionId: 'CHAPA-PARTIAL-1'
    });
    await RideRequest.updateOne(
      { _id: bookingId },
      { $set: { bookingStatus: 'confirmed', paymentStatus: 'completed', paymentId: payment._id } }
    );
    const passengerToken = generateTokens(passenger._id).accessToken;
    const adminToken = generateTokens(admin._id).accessToken;
    const cancellation = await request(app)
      .post(`/api/rides/intercity/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'Passenger cannot travel on the scheduled date' });
    expect(cancellation.statusCode).toBe(200);
    expect(cancellation.body.refundStatus).toBe('pending');
    expect((await VehicleTrip.findById(tripId)).escrowAmount).toBe(800);

    const adminNotification = await Notification.findOne({
      recipient: admin._id,
      type: 'refund_pending'
    });
    expect(adminNotification).toBeTruthy();
    expect(adminNotification.data.rideRequestId.toString()).toBe(bookingId.toString());

    const refund = await request(app)
      .post(`/api/admin/intercity/bookings/${bookingId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(refund.statusCode).toBe(200);
    expect(refund.body.method).toBe('wallet');
    expect(refund.body.amount).toBe(720);

    const [savedPassenger, savedTrip, savedPayment, savedBooking] = await Promise.all([
      User.findById(passengerId),
      VehicleTrip.findById(tripId),
      Payment.findById(payment._id),
      RideRequest.findById(bookingId)
    ]);
    expect(savedPassenger.walletBalance).toBe(720);
    expect(savedTrip.totalCollected).toBe(80);
    expect(savedTrip.escrowAmount).toBe(0);
    expect(savedTrip.platformCommission).toBe(80);
    expect(savedPayment.refundedAmount).toBe(720);
    expect(savedPayment.refunds[0].reason).toBe('Passenger cannot travel on the scheduled date');
    expect(savedBooking.refundStatus).toBe('processed');
  });

  it('issues one private QR ticket per traveler and checks in only that traveler’s assigned seats', async () => {
    const passenger = await User.create({
      firstName: 'Group',
      lastName: 'Booker',
      phoneNumber: '+251900000111',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true,
      walletBalance: 3000
    });
    const driverUser = await User.create({
      firstName: 'Group',
      lastName: 'Driver',
      phoneNumber: '+251900000112',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    await Driver.create({
      user: driverUser._id,
      licenseNumber: 'GROUP-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'GROUP-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const trip = await VehicleTrip.create({
      vehicle: new mongoose.Types.ObjectId(),
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 10 * 60 * 1000),
      capacity: 3,
      farePerSeat: 800,
      seats: ['1A', '1B', '1C'].map(seatId => ({ seatId, status: 'available' }))
    });
    const passengerToken = generateTokens(passenger._id).accessToken;
    const driverToken = generateTokens(driverUser._id).accessToken;
    const passengerManifest = [
      {
        fullName: 'Group Booker',
        nationalId: '1111111111111111',
        isBooker: true,
        seatNumbers: ['1A', '1B']
      },
      {
        fullName: 'Second Traveler',
        nationalId: '2222222222222222',
        isBooker: false,
        seatNumbers: ['1C']
      }
    ];

    const invalidReservation = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/reserve`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ seatIds: ['1A', '1B', '1C'] });
    expect(invalidReservation.statusCode).toBe(400);

    const reservation = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/reserve`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ seatIds: ['1A', '1B', '1C'], passengers: passengerManifest });
    expect(reservation.statusCode).toBe(201);
    const payment = await request(app)
      .post(`/api/rides/intercity/bookings/${reservation.body.booking.rideRequestId}/confirm`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ method: 'wallet' });
    expect(payment.statusCode).toBe(200);
    expect(payment.body.tickets).toHaveLength(2);
    expect(payment.body.tickets.map(ticket => ticket.ticketToken)).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.stringMatching(/^[a-f0-9]{64}$/)
    ]);
    expect(new Set(payment.body.tickets.map(ticket => ticket.ticketToken)).size).toBe(2);
    expect(payment.body.tickets[0].seatNumbers).toEqual(['1A', '1B']);
    expect(payment.body.tickets[1].seatNumbers).toEqual(['1C']);

    const sharedTicket = await request(app)
      .get(`/api/rides/intercity/tickets/${payment.body.tickets[0].ticketToken}`);
    expect(sharedTicket.statusCode).toBe(200);
    expect(sharedTicket.body.ticket).toMatchObject({
      passengerName: 'Group Booker',
      seatNumbers: ['1A', '1B']
    });
    expect(sharedTicket.body.ticket).not.toHaveProperty('nationalId');
    expect(sharedTicket.body.ticket).not.toHaveProperty('ticketToken');

    const groupCodeScan = await request(app)
      .post('/api/rides/intercity/verify-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ bookingCode: payment.body.ticket.bookingId, tripId: trip._id.toString() });
    expect(groupCodeScan.statusCode).toBe(409);
    expect(groupCodeScan.body.error).toMatch(/individual passenger ticket/i);

    const preview = await request(app)
      .post('/api/rides/intercity/verify-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: payment.body.tickets[0].ticketToken, tripId: trip._id.toString() });
    expect(preview.statusCode).toBe(200);
    expect(preview.body.checkedIn).toBe(false);
    expect(preview.body.ticket).toMatchObject({
      passengerName: 'Group Booker',
      nationalId: '1111111111111111',
      seatNumbers: ['1A', '1B']
    });
    let updatedTrip = await VehicleTrip.findById(trip._id);
    expect(updatedTrip.seats.map(seat => seat.status)).toEqual(['booked', 'booked', 'booked']);

    const firstCheckIn = await request(app)
      .post('/api/rides/intercity/check-in-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: payment.body.tickets[0].ticketToken });
    expect(firstCheckIn.statusCode).toBe(200);
    let updatedBooking = await RideRequest.findById(reservation.body.booking.rideRequestId);
    expect(updatedBooking.bookingStatus).toBe('confirmed');
    expect(updatedBooking.passengerTickets[0].checkedInAt).toBeTruthy();
    expect(updatedBooking.passengerTickets[1].checkedInAt).toBeNull();
    updatedTrip = await VehicleTrip.findById(trip._id);
    expect(updatedTrip.seats.map(seat => seat.status)).toEqual(['occupied', 'occupied', 'booked']);
    const cancelAfterPartialCheckIn = await request(app)
      .post(`/api/rides/intercity/bookings/${reservation.body.booking.rideRequestId}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'Requesting cancellation' });
    expect(cancelAfterPartialCheckIn.statusCode).toBe(409);
    expect(cancelAfterPartialCheckIn.body.error).toMatch(/after any passenger has checked in/i);

    const secondCheckIn = await request(app)
      .post('/api/rides/intercity/check-in-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: payment.body.tickets[1].ticketToken });
    expect(secondCheckIn.statusCode).toBe(200);
    updatedBooking = await RideRequest.findById(reservation.body.booking.rideRequestId);
    expect(updatedBooking.bookingStatus).toBe('checked_in');
    updatedTrip = await VehicleTrip.findById(trip._id);
    expect(updatedTrip.seats.map(seat => seat.status)).toEqual(['occupied', 'occupied', 'occupied']);
  });

  it.each(['wallet', 'chapa'])('completes %s payment, QR check-in, trip completion, and driver settlement end to end', async (method) => {
    const passenger = await User.create({
      firstName: 'Intercity',
      lastName: 'Passenger',
      phoneNumber: '+251900000101',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true,
      walletBalance: 1000
    });
    const driverUser = await User.create({
      firstName: 'Intercity',
      lastName: 'Driver',
      phoneNumber: '+251900000102',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    const driverProfile = await Driver.create({
      user: driverUser._id,
      licenseNumber: 'INT-DL-001',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'INT-NID-001',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const vehicle = await Vehicle.create({
      driver: driverProfile._id,
      vehicleType: 'bus',
      make: 'Test',
      model: 'Coach',
      year: 2024,
      color: 'White',
      plateNumber: 'INT-TEST-001',
      capacity: 1,
      serviceType: 'intercity'
    });
    const trip = await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 10 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      seats: [{
        seatId: '1A',
        status: 'reserved',
        passenger: passenger._id,
        holdExpiresAt: new Date(Date.now() + 60 * 60 * 1000)
      }]
    });
    const booking = await RideRequest.create({
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: {
        address: 'Dire Dawa',
        coordinates: { type: 'Point', coordinates: [41.85, 9.6] }
      },
      dropoffLocation: {
        address: 'Harar',
        coordinates: { type: 'Point', coordinates: [42.13, 9.31] }
      },
      estimatedFare: 800,
      selectedSeats: ['1A'],
      passengersCount: 1,
      passengerTickets: [{
        fullName: 'Intercity Passenger',
        nationalId: '1234567890123456',
        isBooker: true,
        seatNumbers: ['1A']
      }],
      vehicleTrip: trip._id,
      vehicle: vehicle._id,
      vehicleType: 'bus',
      bookingStatus: 'reserved',
      paymentStatus: 'unpaid',
      holdExpiresAt: trip.seats[0].holdExpiresAt,
      expiresAt: null
    });
    trip.seats[0].rideRequest = booking._id;
    await trip.save();

    const passengerToken = generateTokens(passenger._id).accessToken;
    const driverToken = generateTokens(driverUser._id).accessToken;
    const paymentResponse = await request(app)
      .post(`/api/rides/intercity/bookings/${booking._id}/confirm`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ method });
    expect(paymentResponse.statusCode).toBe(200);
    expect(paymentResponse.body.ticket.bookingId).toBeTruthy();
    expect(paymentResponse.body.tickets).toHaveLength(1);
    expect(paymentResponse.body.tickets[0].ticketToken).toMatch(/^[a-f0-9]{64}$/);
    expect(paymentResponse.body.tickets[0].nationalId).toBe('1234567890123456');
    expect(paymentResponse.body.simulated).toBe(method === 'chapa' ? true : undefined);
    const paymentNotifications = await Notification.find({ type: 'intercity_payment_received' });
    expect(paymentNotifications.map(notification => String(notification.recipient)).sort()).toEqual(
      [String(passenger._id), String(driverUser._id)].sort()
    );

    const beforeBoardingStart = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(beforeBoardingStart.statusCode).toBe(409);
    expect(beforeBoardingStart.body.error).toMatch(/scan and check in/i);

    const wrongTripCheckIn = await request(app)
      .post('/api/rides/intercity/verify-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        code: paymentResponse.body.tickets[0].ticketToken,
        tripId: new mongoose.Types.ObjectId().toString()
      });
    expect(wrongTripCheckIn.statusCode).toBe(409);
    expect(wrongTripCheckIn.body.error).toMatch(/different trip/i);

    const previewResponse = await request(app)
      .post('/api/rides/intercity/verify-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ code: paymentResponse.body.tickets[0].ticketToken, tripId: trip._id.toString() });
    expect(previewResponse.statusCode).toBe(200);
    expect(previewResponse.body.checkedIn).toBe(false);
    expect(previewResponse.body.ticket).toMatchObject({
      passengerName: 'Intercity Passenger',
      nationalId: '1234567890123456',
      seatNumbers: ['1A']
    });

    const checkInResponse = await request(app)
      .post('/api/rides/intercity/check-in-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: paymentResponse.body.tickets[0].ticketToken, tripId: trip._id.toString() });
    expect(checkInResponse.statusCode).toBe(200);
    expect(checkInResponse.body.checkedIn).toBe(true);

    await VehicleTrip.updateOne(
      { _id: trip._id },
      { $set: { departureTime: new Date(Date.now() + 60 * 60 * 1000) } }
    );
    const tooEarlyStart = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(tooEarlyStart.statusCode).toBe(409);
    expect(tooEarlyStart.body.error).toMatch(/30 minutes before/i);
    const admin = await User.create({
      firstName: 'Config',
      lastName: 'Admin',
      phoneNumber: '+251900000103',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const adminToken = generateTokens(admin._id).accessToken;
    const savedSettings = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intercity: { tripStartWindowMinutes: 60 } });
    expect(savedSettings.statusCode).toBe(200);
    expect(savedSettings.body.settings.intercity.tripStartWindowMinutes).toBe(60);
    const invalidSettings = await request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ intercity: { tripStartWindowMinutes: 181 } });
    expect(invalidSettings.statusCode).toBe(400);
    await VehicleTrip.updateOne(
      { _id: trip._id },
      { $set: { departureTime: new Date(Date.now() + 70 * 60 * 1000) } }
    );
    const outsideConfiguredWindow = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(outsideConfiguredWindow.statusCode).toBe(409);
    expect(outsideConfiguredWindow.body.error).toMatch(/60 minutes before/i);
    await VehicleTrip.updateOne(
      { _id: trip._id },
      { $set: { departureTime: new Date(Date.now() - 31 * 60 * 1000) } }
    );
    const pastDepartureGrace = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(pastDepartureGrace.statusCode).toBe(409);
    expect(pastDepartureGrace.body.error).toMatch(/departure grace period/i);
    await VehicleTrip.updateOne(
      { _id: trip._id },
      { $set: { departureTime: new Date(Date.now() + 45 * 60 * 1000) } }
    );

    const duplicateCheckIn = await request(app)
      .post('/api/rides/intercity/check-in-ticket')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ ticketToken: paymentResponse.body.tickets[0].ticketToken });
    expect(duplicateCheckIn.statusCode).toBe(409);

    const startResponse = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(startResponse.statusCode).toBe(200);

    const completeResponse = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/complete`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(completeResponse.statusCode).toBe(200);
    expect(completeResponse.body.driverAmount).toBe(680);
    expect(completeResponse.body.commissionAmount).toBe(120);
    expect(completeResponse.body.payoutStatus).toBe('paid');

    const [savedPassenger, savedDriver, savedTrip, savedPayment] = await Promise.all([
      User.findById(passenger._id),
      Driver.findById(driverProfile._id),
      VehicleTrip.findById(trip._id),
      Payment.findOne({ rideRequest: booking._id })
    ]);
    expect(savedPassenger.walletBalance).toBe(method === 'wallet' ? 200 : 1000);
    expect(savedDriver.availableBalance).toBe(680);
    expect(savedTrip.status).toBe('completed');
    expect(savedTrip.escrowStatus).toBe('released');
    expect(savedTrip.platformCommission).toBe(120);
    expect(savedPayment.driver).toEqual(driverProfile._id);
    expect(savedPayment.platformCommission).toBe(120);
    expect(savedPayment.driverEarnings).toBe(680);

    const earningsResponse = await request(app)
      .get('/api/payments/earnings')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(earningsResponse.statusCode).toBe(200);
    expect(earningsResponse.body.totalEarnings).toBe(680);
    expect(earningsResponse.body.availableBalance).toBe(680);
    const earningsHistory = await request(app)
      .get('/api/payments/earnings/history')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(earningsHistory.statusCode).toBe(200);
    expect(earningsHistory.body.payments[0].vehicleTrip.destinationCity).toBe('Harar');
  });

  it('cancels a scheduled trip, refunds paid passengers to DIRS wallets, and reports occupancy and revenue', async () => {
    const passenger = await User.create({
      firstName: 'Refund',
      lastName: 'Passenger',
      phoneNumber: '+251900000201',
      password: 'passenger_test_password',
      role: 'passenger',
      isVerified: true,
      walletBalance: 0
    });
    const admin = await User.create({
      firstName: 'Test',
      lastName: 'Admin',
      phoneNumber: '+251900000202',
      password: 'admin_test_password',
      role: 'admin',
      isVerified: true
    });
    const driverUser = await User.create({
      firstName: 'Refund',
      lastName: 'Driver',
      phoneNumber: '+251900000203',
      password: 'driver_test_password',
      role: 'driver',
      isVerified: true
    });
    const driver = await Driver.create({
      user: driverUser._id,
      licenseNumber: 'INT-DL-002',
      licenseExpiry: new Date('2030-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'INT-NID-002',
      nationalIdPhoto: 'https://example.com/id.jpg',
      verificationStatus: 'approved'
    });
    const vehicle = await Vehicle.create({
      driver: driver._id,
      vehicleType: 'bus',
      make: 'Test',
      model: 'Coach',
      year: 2024,
      color: 'White',
      plateNumber: 'INT-TEST-002',
      capacity: 1,
      serviceType: 'intercity'
    });
    const bookingId = new mongoose.Types.ObjectId();
    const trip = await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 1,
      farePerSeat: 800,
      totalCollected: 800,
      escrowAmount: 800,
      escrowStatus: 'held',
      passengers: [bookingId],
      seats: [{
        seatId: '1A',
        status: 'booked',
        passenger: passenger._id,
        rideRequest: bookingId,
        bookingCode: 'DIRS-REFUND-1'
      }]
    });
    const payment = await Payment.create({
      type: 'trip_payment',
      vehicleTrip: trip._id,
      rideRequest: bookingId,
      passenger: passenger._id,
      driver: driver._id,
      amount: 800,
      fareAmount: 800,
      method: 'chapa',
      status: 'completed',
      paidAt: new Date(),
      transactionId: 'CHAPA-REFUND-1'
    });
    await RideRequest.create({
      _id: bookingId,
      passenger: passenger._id,
      rideType: 'intercity',
      pickupLocation: {
        address: 'Dire Dawa',
        coordinates: { type: 'Point', coordinates: [41.85, 9.6] }
      },
      dropoffLocation: {
        address: 'Harar',
        coordinates: { type: 'Point', coordinates: [42.13, 9.31] }
      },
      estimatedFare: 800,
      selectedSeats: ['1A'],
      vehicleTrip: trip._id,
      vehicle: vehicle._id,
      vehicleType: 'bus',
      bookingStatus: 'confirmed',
      paymentStatus: 'completed',
      paymentId: payment._id,
      bookingCode: 'DIRS-REFUND-1',
      qrCode: '{"bookingCode":"DIRS-REFUND-1"}',
      expiresAt: null
    });
    const adminToken = generateTokens(admin._id).accessToken;
    const cancellation = await request(app)
      .post(`/api/admin/intercity/trips/${trip._id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Vehicle issue' });

    expect(cancellation.statusCode).toBe(200);
    expect(cancellation.body.refundedAmount).toBe(800);
    const [savedPassenger, savedPayment, savedBooking, savedTrip, notification] = await Promise.all([
      User.findById(passenger._id),
      Payment.findById(payment._id),
      RideRequest.findById(bookingId),
      VehicleTrip.findById(trip._id),
      Notification.findOne({ recipient: passenger._id, type: 'trip_cancelled' })
    ]);
    expect(savedPassenger.walletBalance).toBe(800);
    expect(savedPayment.status).toBe('refunded');
    expect(savedPayment.refundedAmount).toBe(800);
    expect(savedPayment.refunds[0].method).toBe('wallet');
    expect(savedBooking.bookingStatus).toBe('cancelled');
    expect(savedBooking.paymentStatus).toBe('refunded');
    expect(savedTrip.status).toBe('cancelled');
    expect(savedTrip.totalCollected).toBe(0);
    expect(savedTrip.escrowAmount).toBe(0);
    expect(savedTrip.seats[0].status).toBe('available');
    expect(notification).toBeTruthy();

    const duplicateCancellation = await request(app)
      .post(`/api/admin/intercity/trips/${trip._id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Retry' });
    expect(duplicateCancellation.statusCode).toBe(200);
    expect((await User.findById(passenger._id)).walletBalance).toBe(800);

    const report = await request(app)
      .get('/api/admin/intercity/report')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(report.statusCode).toBe(200);
    expect(report.body.cancelledTrips).toBe(1);
    expect(report.body.collectedAmount).toBe(0);
    expect(report.body.occupancyRate).toBe(0);
  });
});
