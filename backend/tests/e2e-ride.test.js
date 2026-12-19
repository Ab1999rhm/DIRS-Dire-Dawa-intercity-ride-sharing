process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret';
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { app, server } = require('../src/server');
const { initializeSocket } = require('../src/sockets/socketManager');
const { generateTokens } = require('../src/services/tokenService');
const User = require('../src/models/User');
const Driver = require('../src/models/Driver');
const Vehicle = require('../src/models/Vehicle');
const Incident = require('../src/models/Incident');
const Notification = require('../src/models/Notification');
const Payment = require('../src/models/Payment');
const SOSAlert = require('../src/models/SOSAlert');
const Place = require('../src/models/Place');
const RideRequest = require('../src/models/RideRequest');
const VehicleTrip = require('../src/models/VehicleTrip');
const Trip = require('../src/models/Trip');

jest.setTimeout(30000);
let mongod;
let io;
let passengerUser;
let otherPassengerUser;
let driverUser;
let adminUser;
let passengerToken;
let otherPassengerToken;
let driverToken;
let adminToken;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.init();
  io = initializeSocket(server);

  passengerUser = await User.create({
    firstName: 'Abebe',
    lastName: 'Passenger',
    phoneNumber: '+251911000001',
    email: 'abebe@example.com',
    password: 'password123',
    role: 'passenger',
    isVerified: true,
    walletBalance: 1000
  });

  otherPassengerUser = await User.create({
    firstName: 'Other',
    lastName: 'Passenger',
    phoneNumber: '+251911000002',
    email: 'other@example.com',
    password: 'password123',
    role: 'passenger',
    isVerified: true,
    walletBalance: 1000
  });

  driverUser = await User.create({
    firstName: 'Dawit',
    lastName: 'Driver',
    phoneNumber: '+251922000001',
    email: 'dawit@example.com',
    password: 'password123',
    role: 'driver',
    isVerified: true,
    isOnline: true,
    serviceType: 'both',
    currentLocation: {
      type: 'Point',
      coordinates: [41.8508, 9.6009],
      updatedAt: new Date()
    }
  });

  adminUser = await User.create({
    firstName: 'Admin',
    lastName: 'DIRS',
    phoneNumber: '+251911000003',
    email: 'admin@example.com',
    password: 'password123',
    role: 'admin',
    isVerified: true
  });

  const driver = await Driver.create({
    user: driverUser._id,
    licenseNumber: 'DL-E2E-001',
    licenseExpiry: new Date('2028-12-31'),
    licensePhoto: 'https://example.com/license.jpg',
    nationalId: 'NID-E2E-001',
    nationalIdPhoto: 'https://example.com/nid.jpg',
    verificationStatus: 'approved',
    isOnline: true,
    isAvailable: true
  });

  await Vehicle.create({
    driver: driver._id,
    vehicleType: 'car',
    make: 'Toyota',
    model: 'Vitz',
    year: 2020,
    color: 'Silver',
    plateNumber: 'DIR-E2E-101',
    registrationExpiry: new Date('2028-12-31'),
    capacity: 4,
    isActive: true
  });

  passengerToken = generateTokens(passengerUser._id).accessToken;
  otherPassengerToken = generateTokens(otherPassengerUser._id).accessToken;
  driverToken = generateTokens(driverUser._id).accessToken;
  adminToken = generateTokens(adminUser._id).accessToken;
}, 30000);

afterAll(async () => {
  if (io) {
    await new Promise((resolve) => io.close(resolve));
  }
  await mongoose.connection.close();
  if (mongod) await mongod.stop();
}, 30000);

describe('Admin safety endpoints', () => {
  it('records an admin response for an SOS alert through the safety route', async () => {
    const alert = await SOSAlert.create({
      user: passengerUser._id,
      location: {
        type: 'Point',
        coordinates: [38.76, 9.01],
        address: 'Test location'
      }
    });

    const response = await request(app)
      .put(`/api/admin/safety/sos/${alert._id}/respond`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'called_user', notes: 'Contacted passenger' });

    expect(response.statusCode).toBe(200);
    expect(response.body.alert.status).toBe('responded');
    expect(response.body.alert.adminActions[0].action).toBe('called_user');
    expect(response.body.alert.adminActions[0].notes).toBe('Contacted passenger');

    const notification = await Notification.findOne({
      recipient: passengerUser._id,
      type: 'sos_response'
    });
    expect(notification).toBeTruthy();
    expect(notification.data.alertId.toString()).toBe(alert._id.toString());
    expect(notification.data.status).toBe('responded');
  });

  it('saves a resolution notification for the SOS requester', async () => {
    const alert = await SOSAlert.create({
      user: passengerUser._id,
      location: {
        type: 'Point',
        coordinates: [38.76, 9.01],
        address: 'Test location'
      }
    });

    const response = await request(app)
      .put(`/api/admin/safety/sos/${alert._id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Resolved after phone confirmation', isFalseAlarm: false });

    expect(response.statusCode).toBe(200);
    expect(response.body.alert.status).toBe('resolved');

    const notification = await Notification.findOne({
      recipient: passengerUser._id,
      type: 'sos_resolved'
    });
    expect(notification).toBeTruthy();
    expect(notification.data.status).toBe('resolved');
    expect(notification.message).toContain('Resolved after phone confirmation');
  });

  it('lists recent incidents with only the reporter populated', async () => {
    await Incident.create({
      reportedBy: passengerUser._id,
      category: 'other',
      severity: 'medium',
      description: 'Test safety incident'
    });

    const response = await request(app)
      .get('/api/admin/safety/incidents')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.incidents).toHaveLength(1);
    expect(response.body.incidents[0].reportedBy.firstName).toBe('Abebe');
  });
});

describe('Admin place deletion protection', () => {
  it('reports and blocks deletion when a passenger booking references the place', async () => {
    const place = await Place.create({
      name: 'Booked Test Place',
      type: 'intra_city',
      key: 'booked-test-place',
      label: 'Booked Test Place',
      coordinates: { lat: 9.6009, lon: 41.8508 },
      createdBy: adminUser._id
    });

    await RideRequest.create({
      passenger: passengerUser._id,
      rideType: 'intra_city',
      pickupLocation: {
        address: 'Booked Test Place',
        coordinates: { type: 'Point', coordinates: [41.8508, 9.6009] },
        placeId: place.key
      },
      dropoffLocation: {
        address: 'Other location',
        coordinates: { type: 'Point', coordinates: [41.86, 9.61] }
      },
      estimatedFare: 100
    });

    const listResponse = await request(app)
      .get('/api/admin/config/places')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listResponse.statusCode).toBe(200);
    const listedPlace = listResponse.body.places.find(item => item._id === place._id.toString());
    expect(listedPlace.bookingCount).toBe(1);

    const deleteResponse = await request(app)
      .delete(`/api/admin/config/places/${place._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteResponse.statusCode).toBe(409);
    expect(deleteResponse.body.bookingCount).toBe(1);

    await RideRequest.deleteMany({ 'pickupLocation.placeId': place.key });
    const allowedDeleteResponse = await request(app)
      .delete(`/api/admin/config/places/${place._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowedDeleteResponse.statusCode).toBe(200);

    const publicPlacesResponse = await request(app)
      .get('/api/rides/places')
      .query({ type: 'intra_city' });
    expect(publicPlacesResponse.statusCode).toBe(200);
    expect(publicPlacesResponse.body.places.some(item => item._id === place._id.toString())).toBe(false);
  });
});

describe('Passenger saved places', () => {
  it('updates favorite locations through the dedicated route without synthetic IDs', async () => {
    const response = await request(app)
      .put('/api/users/favorite-locations')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        favoriteLocations: [{
          _id: '1234567890',
          name: 'Office',
          address: 'Dire Dawa University',
          type: 'work',
          location: {
            type: 'Point',
            coordinates: [41.8508, 9.6009]
          }
        }]
      });

    expect(response.statusCode).toBe(200);
    expect(response.body.favoriteLocations).toHaveLength(1);
    expect(response.body.favoriteLocations[0].name).toBe('Office');
    expect(response.body.favoriteLocations[0].location.coordinates).toEqual([41.8508, 9.6009]);
  });
});

describe('Passenger profile change approval', () => {
  it('stores a Fayda-verified change for admin review and applies it only after approval', async () => {
    const submit = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${otherPassengerToken}`)
      .send({
        firstName: 'Reviewed',
        lastName: 'Passenger',
        email: 'reviewed@example.com',
        faydaId: '1234567890123456'
      });

    expect(submit.statusCode).toBe(200);
    expect(submit.body.user.firstName).toBe('Other');
    expect(submit.body.user.pendingProfileUpdate.status).toBe('pending');
    expect(submit.body.user.pendingProfileUpdate.nationalId).toBe('1234567890123456');

    const approve = await request(app)
      .put(`/api/admin/users/${otherPassengerUser._id}/profile-review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve' });

    expect(approve.statusCode).toBe(200);
    expect(approve.body.user.firstName).toBe('Reviewed');
    expect(approve.body.user.email).toBe('reviewed@example.com');
    expect(approve.body.user.nationalId).toBe('1234567890123456');
    expect(approve.body.user.pendingProfileUpdate.status).toBe('approved');
  });
});

describe('Passenger history', () => {
  it('includes intercity bookings only when history explicitly requests them', async () => {
    const vehicleTrip = await VehicleTrip.create({
      vehicle: new mongoose.Types.ObjectId(),
      driver: new mongoose.Types.ObjectId(),
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 20,
      farePerSeat: 300,
      seats: [{ seatId: '1A', status: 'available' }]
    });

    const booking = await RideRequest.create({
      passenger: otherPassengerUser._id,
      rideType: 'intercity',
      pickupLocation: {
        address: 'Dire Dawa',
        coordinates: { type: 'Point', coordinates: [41.8508, 9.6009] }
      },
      dropoffLocation: {
        address: 'Harar',
        coordinates: { type: 'Point', coordinates: [42.1189, 9.3099] }
      },
      estimatedFare: 300,
      vehicleTrip: vehicleTrip._id,
      bookingStatus: 'confirmed',
      paymentStatus: 'completed'
    });

    await Trip.create({
      rideRequest: booking._id,
      passenger: otherPassengerUser._id,
      driver: new mongoose.Types.ObjectId(),
      vehicle: new mongoose.Types.ObjectId(),
      rideType: 'intercity',
      status: 'completed',
      pickupLocation: {
        address: 'Dire Dawa',
        coordinates: [41.8508, 9.6009]
      },
      dropoffLocation: {
        address: 'Harar',
        coordinates: [42.1189, 9.3099]
      }
    });

    const history = await request(app)
      .get('/api/rides/passenger/trips')
      .query({ includeIntercity: 'true' })
      .set('Authorization', `Bearer ${otherPassengerToken}`);

    expect(history.statusCode).toBe(200);
    expect(history.body.intercityBookings.some(item => String(item._id) === String(booking._id))).toBe(true);
    expect(history.body.trips.some(item => String(item.rideRequest) === String(booking._id))).toBe(false);

    const home = await request(app)
      .get('/api/rides/passenger/trips')
      .set('Authorization', `Bearer ${otherPassengerToken}`);
    expect(home.body.intercityBookings).toEqual([]);
  });
});

describe('Admin system configuration endpoints', () => {
  it('creates a Polygon service zone and saves pricing for it', async () => {
    const zoneResponse = await request(app)
      .post('/api/admin/config/zones')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'E2E pricing zone',
        zoneType: 'city',
        boundaries: {
          type: 'Polygon',
          coordinates: [[[42.09, 9.58], [42.12, 9.58], [42.12, 9.61], [42.09, 9.61], [42.09, 9.58]]]
        },
        centerPoint: { type: 'Point', coordinates: [42.105, 9.595] }
      });

    expect(zoneResponse.statusCode).toBe(200);
    expect(zoneResponse.body.zone.boundaries.coordinates).toHaveLength(1);
    expect(zoneResponse.body.zone.boundaries.coordinates[0][0]).toEqual([42.09, 9.58]);

    const createResponse = await request(app)
      .post('/api/admin/config/pricing')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        zoneId: zoneResponse.body.zone._id,
        rideType: 'intra_city',
        vehicleType: 'car',
        baseFare: 60,
        perKmRate: 16,
        perMinuteRate: 3,
        minimumFare: 55
      });

    expect(createResponse.statusCode).toBe(200);
    expect(createResponse.body.config.zoneId.toString()).toBe(zoneResponse.body.zone._id);

    const updateResponse = await request(app)
      .put(`/api/admin/config/pricing/${createResponse.body.config._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ baseFare: 75 });

    expect(updateResponse.statusCode).toBe(200);
    expect(updateResponse.body.config.baseFare).toBe(75);

    const {
      calculateFare,
      getPricingContext,
      selectPricingConfig
    } = require('../src/services/pricingService');
    const context = await getPricingContext([9.595, 42.105]);
    const activeConfig = selectPricingConfig(context.configs, 'intra_city', 'car');
    expect(context.zoneId.toString()).toBe(zoneResponse.body.zone._id);
    expect(activeConfig.baseFare).toBe(75);
    expect(calculateFare('intra_city', 2, 10, 1, activeConfig).totalFare).toBe(137);

    const AuditLog = require('../src/models/AuditLog');
    expect(await AuditLog.countDocuments({
      entityType: 'pricing',
      entityId: createResponse.body.config._id,
      action: 'update'
    })).toBe(1);

    const missingResponse = await request(app)
      .put('/api/admin/config/pricing/64b000000000000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ baseFare: 80 });
    expect(missingResponse.statusCode).toBe(404);
  });

  it('reads and updates localization settings with a numeric version', async () => {
    const initialResponse = await request(app)
      .get('/api/admin/config/localization')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(initialResponse.statusCode).toBe(200);
    expect(initialResponse.body.config).toBeNull();

    const createResponse = await request(app)
      .put('/api/admin/config/localization')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ languages: [{ code: 'en', name: 'English' }] });
    expect(createResponse.statusCode).toBe(200);
    expect(createResponse.body.config.version).toBe(1);

    const updateResponse = await request(app)
      .put('/api/admin/config/localization')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ languages: [{ code: 'en', name: 'English', nativeName: 'English' }] });
    expect(updateResponse.statusCode).toBe(200);
    expect(updateResponse.body.config.version).toBe(2);

    const getResponse = await request(app)
      .get('/api/admin/config/localization')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getResponse.statusCode).toBe(200);
    expect(getResponse.body.config.languages[0].name).toBe('English');
  });

  it('lets admins control tax rates used by passenger payment quotes', async () => {
    const updateTaxes = (taxes) => request(app)
      .put('/api/admin/config/platform')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ taxes });

    const enabledResponse = await updateTaxes({
      vatEnabled: true,
      vatRate: 5,
      serviceTaxEnabled: true,
      serviceTaxRate: 2
    });
    expect(enabledResponse.statusCode).toBe(200);
    expect(enabledResponse.body.settings.taxes.vatEnabled).toBe(true);

    const { calculateTripPaymentBreakdown, getPlatformTaxSettings } = require('../src/services/pricingService');
    const taxSettings = await getPlatformTaxSettings();
    expect(calculateTripPaymentBreakdown(100, 'wallet', taxSettings).totalAmount).toBe(107);
    expect(calculateTripPaymentBreakdown(100, 'chapa', taxSettings).totalAmount).toBe(111.5);

    const invalidResponse = await updateTaxes({
      vatEnabled: true,
      vatRate: 101
    });
    expect(invalidResponse.statusCode).toBe(400);

    const disabledResponse = await updateTaxes({
      vatEnabled: false,
      vatRate: 0,
      serviceTaxEnabled: false,
      serviceTaxRate: 0
    });
    expect(disabledResponse.statusCode).toBe(200);
  });
});

describe('Admin content delivery', () => {
  it('delivers active announcements, in-app content, promotions, and persisted push notifications', async () => {
    const announcementResponse = await request(app)
      .post('/api/admin/content/announcements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Driver-only announcement',
        message: 'A driver notice',
        targetAudience: 'drivers'
      });
    expect(announcementResponse.statusCode).toBe(200);

    const passengerAnnouncements = await request(app)
      .get('/api/users/content/announcements/active')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(passengerAnnouncements.statusCode).toBe(200);
    expect(passengerAnnouncements.body.announcements.some(item => item.title === 'Driver-only announcement')).toBe(false);

    const driverAnnouncements = await request(app)
      .get('/api/users/content/announcements/active')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(driverAnnouncements.body.announcements.some(item => item.title === 'Driver-only announcement')).toBe(true);
    const dismissAnnouncement = await request(app)
      .post(`/api/users/content/announcements/${announcementResponse.body.announcement._id}/dismiss`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(dismissAnnouncement.statusCode).toBe(200);
    const dismissedAnnouncements = await request(app)
      .get('/api/users/content/announcements/active')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(dismissedAnnouncements.body.announcements.some(item => item.title === 'Driver-only announcement')).toBe(false);

    const inAppResponse = await request(app)
      .post('/api/admin/content/in-app')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'modal',
        title: 'Dashboard banner',
        description: 'Visible on home',
        displayLocation: 'all',
        targetAudience: 'all',
        style: {
          backgroundColor: '#fefefe',
          textColor: '#123456',
          accentColor: '#abcdef',
          textAlign: 'center'
        }
      });
    expect(inAppResponse.statusCode).toBe(200);

    const passengerInApp = await request(app)
      .get('/api/users/content/in-app/active?displayLocation=home')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(passengerInApp.body.content.some(item => item.title === 'Dashboard banner')).toBe(true);
    expect(passengerInApp.body.content.find(item => item.title === 'Dashboard banner').style).toMatchObject({
      backgroundColor: '#fefefe',
      textColor: '#123456',
      accentColor: '#abcdef',
      textAlign: 'center'
    });
    const dismissInApp = await request(app)
      .post(`/api/users/content/in-app/${inAppResponse.body.content._id}/dismiss`)
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(dismissInApp.statusCode).toBe(200);
    const dismissedInApp = await request(app)
      .get('/api/users/content/in-app/active?displayLocation=home')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(dismissedInApp.body.content.some(item => item.title === 'Dashboard banner')).toBe(false);

    const promoResponse = await request(app)
      .post('/api/admin/content/promo-codes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'E2EDASH',
        title: 'Dashboard offer',
        discountType: 'percentage',
        discountValue: 10,
        validUntil: new Date(Date.now() + 86400000).toISOString(),
        targetAudience: 'all'
      });
    expect(promoResponse.statusCode).toBe(200);

    const passengerPromotions = await request(app)
      .get('/api/users/content/promotions/active')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(passengerPromotions.body.promoCodes.some(item => item.code === 'E2EDASH')).toBe(true);
    const dismissPromotion = await request(app)
      .post(`/api/users/content/promotions/${promoResponse.body.promoCode._id}/dismiss`)
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(dismissPromotion.statusCode).toBe(200);
    const dismissedPromotions = await request(app)
      .get('/api/users/content/promotions/active')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(dismissedPromotions.body.promoCodes.some(item => item.code === 'E2EDASH')).toBe(false);

    const pushResponse = await request(app)
      .post('/api/admin/content/push-notifications')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Service update',
        message: 'A push message',
        targetAudience: 'passengers',
        style: {
          backgroundColor: '#fefefe',
          textColor: '#123456',
          accentColor: '#abcdef',
          textAlign: 'right'
        }
      });
    expect(pushResponse.statusCode).toBe(200);
    const savedPush = await Notification.findOne({
      recipient: passengerUser._id,
      type: 'broadcast',
      title: 'Service update'
    });
    expect(savedPush).not.toBeNull();
    expect(savedPush.title).toBe('Service update');
    expect(savedPush.data.campaignId.toString()).toBe(pushResponse.body.notification._id);
    expect(savedPush.data.style).toMatchObject({ accentColor: '#abcdef', textAlign: 'right' });
    const unreadNotifications = await request(app)
      .get('/api/notifications?unreadOnly=true')
      .set('Authorization', `Bearer ${passengerToken}`);
    const deliveredPush = unreadNotifications.body.notifications.find(item => String(item._id) === String(savedPush._id));
    expect(deliveredPush).toBeDefined();
    const readPush = await request(app)
      .put(`/api/notifications/${savedPush._id}/read`)
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(readPush.statusCode).toBe(200);
  });

  it('exports report data as CSV instead of JSON-shaped text', async () => {
    const response = await request(app)
      .get('/api/admin/reports/export?type=users&format=csv')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.text).toContain('"firstName"');
    expect(response.text).not.toMatch(/^\s*\[/);
  });

  it('records manual passenger refunds in wallet transactions', async () => {
    const previousBalance = otherPassengerUser.walletBalance;
    const response = await request(app)
      .post(`/api/admin/passengers/${otherPassengerUser._id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 25, reason: 'E2E manual adjustment' });

    expect(response.statusCode).toBe(200);
    expect(response.body.balance).toBe(previousBalance + 25);
    const transaction = await Payment.findById(response.body.transactionId);
    expect(transaction).toMatchObject({
      type: 'credit',
      amount: 25,
      method: 'wallet',
      status: 'completed'
    });
    expect(transaction.paymentGatewayResponse.source).toBe('admin_refund');
  });

  it('credits passenger funds as a numeric wallet transaction with an audit reason', async () => {
    const previousBalance = (await User.findById(otherPassengerUser._id)).walletBalance;
    const response = await request(app)
      .post(`/api/admin/passengers/${otherPassengerUser._id}/add-funds`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: '20.50', reason: 'E2E wallet adjustment' });

    expect(response.statusCode).toBe(200);
    expect(response.body.walletBalance).toBeCloseTo(previousBalance + 20.5);
    const transaction = await Payment.findById(response.body.transactionId);
    expect(transaction).toMatchObject({
      type: 'credit',
      amount: 20.5,
      method: 'wallet',
      status: 'completed'
    });
    expect(transaction.paymentGatewayResponse).toMatchObject({
      source: 'admin_wallet_credit',
      reason: 'E2E wallet adjustment'
    });
  });
});

describe('End-to-End Ride Lifecycle', () => {
  let rideRequestId;
  let tripId;

  it('estimates fare and road geometry', async () => {
    const res = await request(app)
      .post('/api/rides/estimate')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        pickup: { coordinates: [9.6009, 41.8508] },
        dropoff: { coordinates: [9.5950, 41.8600] },
        vehicleType: 'intra_city',
        paymentMethod: 'chapa'
      });

    expect(res.statusCode).toEqual(200);
    expect(res.body.estimatedFare).toBeGreaterThan(0);
    expect(Array.isArray(res.body.geometry)).toBe(true);
    expect(res.body.paymentQuote.fareAmount).toBe(res.body.estimatedFare);
    expect(res.body.paymentQuote.totalAmount).toBeGreaterThan(res.body.paymentQuote.fareAmount);
    expect(res.body.vehicleFares.car.totalFare).toBe(res.body.estimatedFare);
    const estimatedFare = res.body.estimatedFare;

    const twoPassengerEstimate = await request(app)
      .post('/api/rides/estimate')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        pickup: { coordinates: [9.6009, 41.8508] },
        dropoff: { coordinates: [9.5950, 41.8600] },
        rideType: 'intra_city',
        vehicleCategory: 'car',
        passengersCount: 2,
        paymentMethod: 'chapa'
      });

    expect(twoPassengerEstimate.statusCode).toBe(200);
    expect(twoPassengerEstimate.body.estimatedFare).toBeCloseTo(estimatedFare * 2, 2);
    expect(twoPassengerEstimate.body.paymentQuote.fareAmount).toBeCloseTo(estimatedFare * 2, 2);
  });

  it('completes full ride -> atomic accept -> IDOR checks -> trip -> wallet payment -> rating', async () => {
    // 1. Passenger creates ride request
    const createRes = await request(app)
      .post('/api/rides')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        rideType: 'intra_city',
        pickupLocation: { address: 'Dire Dawa Center', coordinates: [9.6009, 41.8508] },
        dropoffLocation: { address: 'Sabian', coordinates: [9.5950, 41.8600] },
        passengersCount: 2,
        paymentMethod: 'wallet'
      });

    expect(createRes.statusCode).toEqual(201);
    rideRequestId = createRes.body.rideRequest._id;
    const rideFare = createRes.body.rideRequest.estimatedFare;
    expect(createRes.body.rideRequest.passengersCount).toBe(2);
    expect(rideFare).toBeGreaterThan(0);
    expect(createRes.body.rideRequest.fareBreakdown.totalFare).toBeCloseTo(rideFare, 2);

    const driverProfile = await Driver.findOne({ user: driverUser._id });
    const selectDriverRes = await request(app)
      .post(`/api/rides/${rideRequestId}/select-driver`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ driverId: driverProfile._id });
    expect(selectDriverRes.statusCode).toEqual(200);

    // 2. Driver accepts ride request atomically
    const acceptRes = await request(app)
      .post(`/api/rides/${rideRequestId}/accept`)
      .set('Authorization', `Bearer ${driverToken}`);

    expect(acceptRes.statusCode).toEqual(200);
    tripId = acceptRes.body.trip._id;
    expect(acceptRes.body.trip.fare.totalFare).toBeCloseTo(createRes.body.rideRequest.estimatedFare, 2);

    // Duplicate accept must fail
    const duplicateAccept = await request(app)
      .post(`/api/rides/${rideRequestId}/accept`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(duplicateAccept.statusCode).toEqual(400);

    // 3. Unrelated passenger cannot view or pay for the trip (IDOR)
    const idorView = await request(app)
      .get(`/api/rides/trip/${tripId}`)
      .set('Authorization', `Bearer ${otherPassengerToken}`);
    expect(idorView.statusCode).toEqual(403);

    const idorPay = await request(app)
      .post(`/api/payments/trip/${tripId}`)
      .set('Authorization', `Bearer ${otherPassengerToken}`)
      .send({ method: 'wallet' });
    expect(idorPay.statusCode).toEqual(403);

    // 4. Driver confirms arrival, starts, and completes trip
    const arrivalRes = await request(app)
      .post(`/api/rides/trip/${tripId}/arrival`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(arrivalRes.statusCode).toEqual(200);

    const startRes = await request(app)
      .post(`/api/rides/trip/${tripId}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(startRes.statusCode).toEqual(200);

    const cancelStartedTrip = await request(app)
      .post(`/api/rides/trip/${tripId}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'Too late to cancel' });
    expect(cancelStartedTrip.statusCode).toEqual(409);

    const cancelStartedRequest = await request(app)
      .post(`/api/rides/${rideRequestId}/cancel`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ cancellationReason: 'Too late to cancel' });
    expect(cancelStartedRequest.statusCode).toEqual(409);
    const startedTrip = await require('../src/models/Trip').findById(tripId);
    expect(startedTrip.status).toEqual('in_progress');

    const completeRes = await request(app)
      .post(`/api/rides/trip/${tripId}/complete`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(completeRes.statusCode).toEqual(200);
    const completedByAdminAgain = await request(app)
      .put(`/api/admin/trips/${tripId}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Duplicate completion attempt' });
    expect(completedByAdminAgain.statusCode).toBe(409);

    // 5. Passenger pays via wallet + idempotent retry does not double-charge
    const concurrentPayments = await Promise.all([
      request(app)
        .post(`/api/payments/trip/${tripId}`)
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({ method: 'wallet' }),
      request(app)
        .post(`/api/payments/trip/${tripId}`)
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({ method: 'wallet' })
    ]);
    expect(concurrentPayments.every(res => [200, 409].includes(res.statusCode))).toBe(true);
    expect(concurrentPayments.some(res => res.statusCode === 200)).toBe(true);
    const payRes = concurrentPayments.find(res => res.statusCode === 200);
    expect(payRes.body.payment.status).toEqual('completed');
    const paidTrip = await require('../src/models/Trip').findById(tripId);
    expect(paidTrip.fare.totalFare).toBeCloseTo(rideFare, 2);

    const updatedPassenger = await User.findById(passengerUser._id);
    const balanceAfterPay = updatedPassenger.walletBalance;
    expect(balanceAfterPay).toBeLessThan(1000);
    expect(balanceAfterPay).toBeCloseTo(1000 - payRes.body.payment.amount);
    const Payment = require('../src/models/Payment');
    expect(await Payment.countDocuments({ trip: tripId, type: 'trip_payment' })).toBe(1);

    const repeatPayRes = await request(app)
      .post(`/api/payments/trip/${tripId}`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ method: 'wallet' });
    expect(repeatPayRes.statusCode).toEqual(200);

    const passengerAfterRepeat = await User.findById(passengerUser._id);
    expect(passengerAfterRepeat.walletBalance).toEqual(balanceAfterPay);

    // 6. Passenger rates the trip
    const rateRes = await request(app)
      .post(`/api/ratings/trip/${tripId}`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ rating: 5, comment: 'Smooth ride' });
    expect([200, 201]).toContain(rateRes.statusCode);

    const Rating = require('../src/models/Rating');
    const savedPassengerRating = await Rating.findOne({ trip: tripId, rater: passengerUser._id });
    expect(savedPassengerRating.ratee.toString()).toBe(driverUser._id.toString());
    expect(savedPassengerRating.comment).toBe('Smooth ride');
    const updatedDriverUser = await User.findById(driverUser._id);
    expect(updatedDriverUser.averageRating).toBe(5);

    const tripDetailsRes = await request(app)
      .get(`/api/rides/trip/${tripId}`)
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(tripDetailsRes.statusCode).toBe(200);
    expect(tripDetailsRes.body.trip.passengerRating.rating).toBe(5);
    expect(tripDetailsRes.body.trip.passengerRating.comment).toBe('Smooth ride');

    const driverRatingsRes = await request(app)
      .get('/api/ratings/driver')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(driverRatingsRes.statusCode).toBe(200);
    expect(driverRatingsRes.body.ratings).toHaveLength(1);
    expect(driverRatingsRes.body.ratings[0].comment).toBe('Smooth ride');

    const driverRateRes = await request(app)
      .post(`/api/ratings/trip/${tripId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ rating: 4, comment: 'Respectful passenger' });
    expect([200, 201]).toContain(driverRateRes.statusCode);
    const savedDriverRating = await Rating.findOne({ trip: tripId, rater: driverUser._id });
    expect(savedDriverRating.ratee.toString()).toBe(passengerUser._id.toString());

    const adminDriversRes = await request(app)
      .get('/api/admin/drivers?limit=100')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDriversRes.statusCode).toBe(200);
    const driverSummary = adminDriversRes.body.drivers.find(
      driver => String(driver._id) === String(driverProfile._id)
    );
    expect(driverSummary.rating).toBe(5);
    expect(driverSummary.totalRatings).toBe(1);
    expect(driverSummary.recentReviews[0].comment).toBe('Smooth ride');

    const adminTripDetail = await request(app)
      .get(`/api/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminTripDetail.statusCode).toBe(200);
    expect(adminTripDetail.body.trip.vehicle.vehicleType).toBe('car');
    expect(adminTripDetail.body.trip.driverAverageRating).toBe(5);
    const adminTrips = await request(app)
      .get(`/api/admin/trips?limit=100`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminTrips.statusCode).toBe(200);
    const ratedTrip = adminTrips.body.trips.find(trip => String(trip._id) === String(tripId));
    expect(ratedTrip.driverAverageRating).toBe(5);

    const invalidRefund = await request(app)
      .post(`/api/admin/trips/${tripId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: -1, reason: 'Invalid amount' });
    expect(invalidRefund.statusCode).toBe(400);

    const payment = await Payment.findOne({ trip: tripId, type: 'trip_payment' });
    const missingRefundReason = await request(app)
      .post(`/api/rides/trip/${tripId}/refund-request`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: '   ' });
    expect(missingRefundReason.statusCode).toBe(400);

    const refundRequest = await request(app)
      .post(`/api/rides/trip/${tripId}/refund-request`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'The completed ride fare was incorrect' });
    expect(refundRequest.statusCode).toBe(201);
    expect(refundRequest.body.refundStatus).toBe('pending');
    const adminPendingTrips = await request(app)
      .get('/api/admin/trips?limit=100')
      .set('Authorization', `Bearer ${adminToken}`);
    const pendingTrip = adminPendingTrips.body.trips.find(trip => String(trip._id) === String(tripId));
    expect(pendingTrip.refundStatus).toBe('pending');
    expect(pendingTrip.refundReason).toBe('The completed ride fare was incorrect');

    const rejectRequest = await request(app)
      .post(`/api/admin/trips/${tripId}/refund/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Please provide more information' });
    expect(rejectRequest.statusCode).toBe(200);
    expect(rejectRequest.body.refundStatus).toBe('rejected');

    const resubmittedRefundRequest = await request(app)
      .post(`/api/rides/trip/${tripId}/refund-request`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'The fare was charged twice; please review it again' });
    expect(resubmittedRefundRequest.statusCode).toBe(201);

    const refundResponse = await request(app)
      .post(`/api/admin/trips/${tripId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: payment.amount });
    expect(refundResponse.statusCode).toBe(200);
    expect(refundResponse.body.walletBalance).toBeCloseTo(1000);
    const refundedPayment = await Payment.findById(payment._id);
    expect(refundedPayment.status).toBe('refunded');
    expect(refundedPayment.refundedAmount).toBe(payment.amount);
    expect(refundedPayment.refunds).toHaveLength(1);

    const duplicateRefund = await request(app)
      .post(`/api/admin/trips/${tripId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 1, reason: 'Duplicate refund' });
    expect(duplicateRefund.statusCode).toBe(409);
  });

  it('records a cash payment only after the passenger confirms payment', async () => {
    const Trip = require('../src/models/Trip');
    const driverProfile = await Driver.findOne({ user: driverUser._id });
    const vehicle = await Vehicle.findOne({ driver: driverProfile._id });
    const cashTrip = await Trip.create({
      rideRequest: new mongoose.Types.ObjectId(),
      passenger: otherPassengerUser._id,
      driver: driverProfile._id,
      vehicle: vehicle._id,
      status: 'completed',
      paymentMethod: 'cash',
      fare: { totalFare: 125, currency: 'ETB' }
    });

    const paymentResponse = await request(app)
      .post(`/api/payments/trip/${cashTrip._id}`)
      .set('Authorization', `Bearer ${otherPassengerToken}`)
      .send({ method: 'cash' });

    expect(paymentResponse.statusCode).toBe(200);
    expect(paymentResponse.body.payment.status).toBe('completed');
    const paidTrip = await Trip.findById(cashTrip._id);
    expect(paidTrip.payment.toString()).toBe(paymentResponse.body.payment._id);
  });

  it('uses persisted trip fields in admin performance analytics', async () => {
    const Trip = require('../src/models/Trip');
    const driver = await Driver.findOne({ user: driverUser._id });
    const vehicle = await Vehicle.findOne({ driver: driver._id });
    const createdAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const endTime = new Date(createdAt.getTime() + 60 * 60 * 1000);
    const startTime = new Date(endTime.getTime() - 30 * 60 * 1000);
    await Trip.create({
      rideRequest: rideRequestId,
      passenger: passengerUser._id,
      driver: driver._id,
      vehicle: vehicle._id,
      status: 'completed',
      startTime,
      endTime,
      actualDuration: 30,
      actualDistance: 12,
      createdAt,
      fare: { totalFare: 300, currency: 'ETB' }
    });
    const range = {
      startDate: new Date(createdAt.getTime() - 1000).toISOString(),
      endDate: new Date(createdAt.getTime() + 1000).toISOString()
    };

    const [performanceResponse, durationResponse, distanceResponse] = await Promise.all([
      request(app)
        .get('/api/admin/analytics/drivers/performance')
        .query(range)
        .set('Authorization', `Bearer ${adminToken}`),
      request(app)
        .get('/api/admin/analytics/trips/avg-duration')
        .query(range)
        .set('Authorization', `Bearer ${adminToken}`),
      request(app)
        .get('/api/admin/analytics/trips/avg-distance')
        .query(range)
        .set('Authorization', `Bearer ${adminToken}`)
    ]);

    expect(performanceResponse.statusCode).toBe(200);
    expect(performanceResponse.body.performanceData).toHaveLength(1);
    expect(durationResponse.statusCode).toBe(200);
    expect(durationResponse.body.avgDuration).toBe(30);
    expect(distanceResponse.statusCode).toBe(200);
    expect(distanceResponse.body.avgDistance).toBe(12);
  });

  it('uses saved trip and payment records for analytics and selected report dates', async () => {
    const Trip = require('../src/models/Trip');
    const Payment = require('../src/models/Payment');
    const driver = await Driver.findOne({ user: driverUser._id });
    const vehicle = await Vehicle.findOne({ driver: driver._id });
    const createdAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const trips = await Promise.all([
      Trip.create({
        rideRequest: rideRequestId,
        passenger: passengerUser._id,
        driver: driver._id,
        vehicle: vehicle._id,
        status: 'completed',
        createdAt,
        fare: { totalFare: 200, surgeMultiplier: 2 }
      }),
      Trip.create({
        rideRequest: rideRequestId,
        passenger: passengerUser._id,
        driver: driver._id,
        vehicle: vehicle._id,
        status: 'completed',
        createdAt,
        fare: { totalFare: 100, surgeMultiplier: 1 }
      })
    ]);

    const payments = await Promise.all(trips.map((trip, index) => Payment.create({
      trip: trip._id,
      passenger: passengerUser._id,
      driver: driver._id,
      amount: index === 0 ? 200 : 100,
      method: 'cash',
      status: 'completed',
      createdAt
    })));
    await Promise.all(trips.map((trip, index) => Trip.updateOne({ _id: trip._id }, { payment: payments[index]._id })));
    await Promise.all([
      Payment.create({
        passenger: passengerUser._id,
        amount: 50,
        method: 'cash',
        status: 'pending',
        type: 'trip_payment',
        createdAt
      }),
      Payment.create({
        passenger: passengerUser._id,
        amount: 500,
        method: 'wallet',
        status: 'completed',
        type: 'top_up',
        createdAt
      })
    ]);

    const range = {
      startDate: new Date(createdAt.getTime() - 1000).toISOString(),
      endDate: new Date(createdAt.getTime() + 1000).toISOString()
    };
    const auth = { Authorization: `Bearer ${adminToken}` };
    const [revenueResponse, surgeResponse, dailyResponse, weeklyResponse, activityResponse] = await Promise.all([
      request(app).get('/api/admin/analytics/revenue/trends').query(range).set(auth),
      request(app).get('/api/admin/analytics/revenue/surge-impact').query(range).set(auth),
      request(app).get('/api/admin/reports/daily').query(range).set(auth),
      request(app).get('/api/admin/reports/weekly').query(range).set(auth),
      request(app).get('/api/admin/analytics/users/activity').query(range).set(auth)
    ]);

    expect(revenueResponse.statusCode).toBe(200);
    expect(revenueResponse.body.totalRevenue).toBe(300);
    expect(surgeResponse.statusCode).toBe(200);
    expect(surgeResponse.body.surge.count).toBe(1);
    expect(surgeResponse.body.normal.count).toBe(1);
    expect(surgeResponse.body.surgeImpact).toBe('100.00');
    expect(dailyResponse.body.summary).toMatchObject({ totalTrips: 2, completedTrips: 2, totalRevenue: 300 });
    expect(weeklyResponse.body.summary).toMatchObject({ totalTrips: 2, completedTrips: 2, totalRevenue: 300 });
    expect(activityResponse.body.activeUsers).toBe(1);
  });

  it('credits the driver wallet for an explicitly enabled local Chapa demo and excludes pending payments from earnings history', async () => {
    const Trip = require('../src/models/Trip');
    const Payment = require('../src/models/Payment');
    const driver = await Driver.findOne({ user: driverUser._id });
    const vehicle = await Vehicle.findOne({ driver: driver._id });
    const demoTrip = await Trip.create({
      rideRequest: rideRequestId,
      passenger: passengerUser._id,
      driver: driver._id,
      vehicle: vehicle._id,
      status: 'completed',
      paymentMethod: 'chapa',
      fare: { totalFare: 1000, currency: 'ETB' }
    });
    const previousBalance = driver.availableBalance;
    const previousTotalEarnings = driver.totalEarnings;
    const previousSimulationFlag = process.env.ALLOW_SIMULATED_PAYMENTS;
    process.env.ALLOW_SIMULATED_PAYMENTS = 'true';

    try {
      const paymentResponse = await request(app)
        .post(`/api/payments/trip/${demoTrip._id}`)
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({ method: 'chapa' });

      expect(paymentResponse.statusCode).toBe(200);
      expect(paymentResponse.body.simulated).toBe(true);
      expect(paymentResponse.body.payment.status).toBe('completed');
      expect(paymentResponse.body.payment.amount).toBe(1027);
      expect(paymentResponse.body.payment.driverEarnings).toBe(850);

      const updatedDriver = await Driver.findById(driver._id);
      expect(updatedDriver.availableBalance).toBe(previousBalance + 850);
      expect(updatedDriver.totalEarnings).toBe(previousTotalEarnings + 850);

      const pendingPayment = await Payment.create({
        type: 'trip_payment',
        trip: demoTrip._id,
        passenger: passengerUser._id,
        driver: driver._id,
        amount: 1027,
        method: 'chapa',
        status: 'pending',
        driverEarnings: 850
      });
      const historyResponse = await request(app)
        .get('/api/payments/earnings/history')
        .set('Authorization', `Bearer ${driverToken}`);

      expect(historyResponse.statusCode).toBe(200);
      expect(historyResponse.body.payments.some(payment => payment._id === paymentResponse.body.payment._id)).toBe(true);
      expect(historyResponse.body.payments.some(payment => payment._id === pendingPayment._id.toString())).toBe(false);
    } finally {
      if (previousSimulationFlag === undefined) {
        delete process.env.ALLOW_SIMULATED_PAYMENTS;
      } else {
        process.env.ALLOW_SIMULATED_PAYMENTS = previousSimulationFlag;
      }
    }
  });

  it('completes intercity shared-ride pooling with multiple passengers and seats', async () => {
    const VehicleTrip = require('../src/models/VehicleTrip');
    const Trip = require('../src/models/Trip');

    await User.updateMany(
      { _id: { $in: [passengerUser._id, otherPassengerUser._id] } },
      { $set: { walletBalance: 10000 } }
    );

    const minibusDriverUser = await User.create({
      firstName: 'Yonas',
      lastName: 'Minibus',
      phoneNumber: '+251922000099',
      email: 'yonas.minibus@example.com',
      password: 'password123',
      role: 'driver',
      isVerified: true,
      isOnline: true,
      serviceType: 'intercity',
      intendedDestination: { city: 'harar', updatedAt: new Date() },
      currentLocation: { type: 'Point', coordinates: [41.8508, 9.6009], updatedAt: new Date() }
    });

    const minibusDriver = await Driver.create({
      user: minibusDriverUser._id,
      licenseNumber: 'DL-BUS-001',
      licenseExpiry: new Date('2028-12-31'),
      licensePhoto: 'https://example.com/bus-license.jpg',
      nationalId: 'NID-BUS-001',
      nationalIdPhoto: 'https://example.com/bus-nid.jpg',
      verificationStatus: 'approved',
      isOnline: true,
      isAvailable: true
    });

    await Vehicle.create({
      driver: minibusDriver._id,
      vehicleType: 'minibus',
      make: 'Toyota',
      model: 'HiAce',
      year: 2021,
      color: 'White',
      plateNumber: 'DIR-BUS-16',
      registrationExpiry: new Date('2028-12-31'),
      capacity: 16,
      isActive: true
    });

    const minibusDriverToken = generateTokens(minibusDriverUser._id).accessToken;

    // 1. Passenger 1 requests intercity minibus (1 seat)
    const p1Req = await request(app)
      .post('/api/rides')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        rideType: 'intercity',
        vehicleType: 'minibus',
        pickupLocation: { address: 'Dire Dawa Terminal', coordinates: [9.6009, 41.8508] },
        dropoffLocation: { address: 'Harar Gate', coordinates: [9.3138, 42.1182] },
        estimatedFare: 1200,
        selectedSeats: ['1A'],
        paymentMethod: 'wallet'
      });
    expect(p1Req.statusCode).toEqual(201);

    // 2. Passenger selects the matching driver, who accepts and creates a 16-seat VehicleTrip
    const minibusDriverProfile = await Driver.findOne({ user: minibusDriverUser._id });
    const selectMinibusDriver = await request(app)
      .post(`/api/rides/${p1Req.body.rideRequest._id}/select-driver`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ driverId: minibusDriverProfile._id });
    expect(selectMinibusDriver.statusCode).toEqual(200);

    const acceptRes = await request(app)
      .post(`/api/rides/${p1Req.body.rideRequest._id}/accept`)
      .set('Authorization', `Bearer ${minibusDriverToken}`);
    expect(acceptRes.statusCode).toEqual(200);
    const RideRequest = require('../src/models/RideRequest');
    const trip1Id = acceptRes.body.trip._id;
    const p1Rr = await RideRequest.findById(p1Req.body.rideRequest._id);
    const vt = await VehicleTrip.findById(p1Rr.vehicleTrip);
    expect(vt).toBeDefined();
    expect(vt.seats.length).toEqual(16);

    // 3. Passenger 2 joins same VehicleTrip with 2 seats ('1B', '1D')
    const p2Req = await request(app)
      .post('/api/rides')
      .set('Authorization', `Bearer ${otherPassengerToken}`)
      .send({
        rideType: 'intercity',
        vehicleType: 'minibus',
        pickupLocation: { address: 'Dire Dawa Terminal', coordinates: [9.6009, 41.8508] },
        dropoffLocation: { address: 'Harar Gate', coordinates: [9.3138, 42.1182] },
        estimatedFare: 2400,
        selectedSeats: ['1B', '1D'],
        paymentMethod: 'wallet'
      });
    expect(p2Req.statusCode).toEqual(200);
    const trip2Id = p2Req.body.trip._id;
    expect(p2Req.body.trip.driver.toString()).toEqual(minibusDriver._id.toString());
    expect(p2Req.body.trip.fare.totalFare).toBeGreaterThan(acceptRes.body.trip.fare.totalFare * 1.5);

    const vtAfterJoin = await VehicleTrip.findById(vt._id);
    expect(vtAfterJoin.passengers.length).toEqual(2);

    // 4. Driver starts Trip 1 -> both pooled trips become in_progress
    const startRes = await request(app)
      .post(`/api/rides/trip/${trip1Id}/start`)
      .set('Authorization', `Bearer ${minibusDriverToken}`);
    expect(startRes.statusCode).toEqual(200);

    const trip2Started = await Trip.findById(trip2Id);
    expect(trip2Started.status).toEqual('in_progress');

    // 5. Driver completes Trip 1 -> VehicleTrip and both passenger Trips complete & driver becomes available
    const completeRes = await request(app)
      .post(`/api/rides/trip/${trip1Id}/complete`)
      .set('Authorization', `Bearer ${minibusDriverToken}`);
    expect(completeRes.statusCode).toEqual(200);

    const [vtCompleted, trip2Completed, updatedMinibusDriver] = await Promise.all([
      VehicleTrip.findById(vt._id),
      Trip.findById(trip2Id),
      Driver.findById(minibusDriver._id)
    ]);
    expect(vtCompleted.status).toEqual('completed');
    expect(trip2Completed.status).toEqual('completed');
    expect(updatedMinibusDriver.isAvailable).toBe(true);

    // 6. Both passengers pay via wallet
    const pay1 = await request(app)
      .post(`/api/payments/trip/${trip1Id}`)
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ method: 'wallet' });
    expect(pay1.statusCode).toEqual(200);

    const pay2 = await request(app)
      .post(`/api/payments/trip/${trip2Id}`)
      .set('Authorization', `Bearer ${otherPassengerToken}`)
      .send({ method: 'wallet' });
    expect(pay2.statusCode).toEqual(200);
  });
});

describe('Passenger-selected driver workflow', () => {
  it('lists driver details, removes availability-hour filtering, and only lets the selected driver accept', async () => {
    const selectionPassenger = await User.create({
      firstName: 'Selam',
      lastName: 'Passenger',
      phoneNumber: '+251911000019',
      email: 'selam.selection@example.com',
      password: 'password123',
      role: 'passenger',
      isVerified: true
    });
    const selectionPassengerToken = generateTokens(selectionPassenger._id).accessToken;

    const createOnlineDriver = async (suffix, firstName, coordinates = [41.8508, 9.6009]) => {
      const user = await User.create({
        firstName,
        lastName: 'Selection',
        phoneNumber: `+251922000${suffix}`,
        email: `${firstName.toLowerCase()}.selection@example.com`,
        password: 'password123',
        role: 'driver',
        isVerified: true,
        isOnline: true,
        serviceType: 'both',
        averageRating: 4.8,
        totalRatings: 12,
        lastSeen: new Date(),
        currentLocation: {
          type: 'Point',
          coordinates,
          updatedAt: new Date()
        }
      });
      const driver = await Driver.create({
        user: user._id,
        licenseNumber: `DL-SELECT-${suffix}`,
        licenseExpiry: new Date('2028-12-31'),
        licensePhoto: 'https://example.com/license.jpg',
        nationalId: `NID-SELECT-${suffix}`,
        nationalIdPhoto: 'https://example.com/nid.jpg',
        verificationStatus: 'approved',
        backgroundCheckStatus: 'cleared',
        safetyTrainingCompleted: true,
        completedTrips: 23,
        isOnline: true,
        isAvailable: true,
        settings: { availabilityStart: '00:00', availabilityEnd: '00:01' }
      });
      await Vehicle.create({
        driver: driver._id,
        vehicleType: 'car',
        make: 'Toyota',
        model: 'Vitz',
        year: 2022,
        color: 'Blue',
        plateNumber: `DIR-SELECT-${suffix}`,
        capacity: 4,
        isActive: true
      });
      return { user, driver, token: generateTokens(user._id).accessToken };
    };

    const selected = await createOnlineDriver('019', 'Mimi');
    const other = await createOnlineDriver('020', 'Hana');
    const farther = await createOnlineDriver('021', 'Sara', [42.1508, 9.6009]);
    const Rating = require('../src/models/Rating');
    await Rating.create([
      {
        trip: new mongoose.Types.ObjectId(),
        rater: selectionPassenger._id,
        ratee: selected.user._id,
        rating: 4,
        comment: 'Friendly driver',
        createdAt: new Date('2026-01-01T00:00:00.000Z')
      },
      {
        trip: new mongoose.Types.ObjectId(),
        rater: selectionPassenger._id,
        ratee: selected.user._id,
        rating: 5,
        comment: 'Latest passenger review',
        createdAt: new Date('2026-02-01T00:00:00.000Z')
      },
      {
        trip: new mongoose.Types.ObjectId(),
        rater: selectionPassenger._id,
        ratee: selected.driver._id,
        rating: 3,
        comment: 'Legacy driver profile review',
        createdAt: new Date('2026-01-15T00:00:00.000Z')
      }
    ]);

    const adminDriversResponse = await request(app)
      .get('/api/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDriversResponse.statusCode).toBe(200);
    const selectedAdminDriver = adminDriversResponse.body.drivers.find(
      driver => String(driver._id) === String(selected.driver._id)
    );
    expect(selectedAdminDriver.user.lastSeen).toBeDefined();
    expect(selectedAdminDriver.createdAt).toBeDefined();

    const createResponse = await request(app)
      .post('/api/rides')
      .set('Authorization', `Bearer ${selectionPassengerToken}`)
      .send({
        rideType: 'intra_city',
        vehicleType: 'car',
        pickupLocation: { address: 'Dire Dawa Center', coordinates: [9.6009, 41.8508] },
        dropoffLocation: { address: 'Sabian', coordinates: [9.5950, 41.8600] },
        estimatedFare: 150,
        paymentMethod: 'cash'
      });

    expect(createResponse.statusCode).toBe(201);
    expect(createResponse.body.rideRequest.driverSelectionPending).toBe(true);
    expect(createResponse.body.availableDrivers.map(driver => String(driver.driverId))).toEqual(
      expect.arrayContaining([
        String(selected.driver._id),
        String(other.driver._id),
        String(farther.driver._id)
      ])
    );
    const selectedSummary = createResponse.body.availableDrivers.find(
      driver => String(driver.driverId) === String(selected.driver._id)
    );
    expect(selectedSummary).toMatchObject({
      rating: 4,
      ratingCount: 3,
      recentReview: {
        rating: 5,
        comment: 'Latest passenger review'
      },
      completedTrips: 23,
      safety: {
        verified: true,
        backgroundCheckStatus: 'cleared',
        safetyTrainingCompleted: true
      },
      vehicle: { make: 'Toyota', model: 'Vitz', plateNumber: 'DIR-SELECT-019' }
    });

    const rideRequestId = createResponse.body.rideRequest._id;
    const unavailableRequestList = await request(app)
      .get('/api/rides/available')
      .set('Authorization', `Bearer ${other.token}`);
    expect(unavailableRequestList.statusCode).toBe(200);
    expect(unavailableRequestList.body.rides.some(ride => ride._id === rideRequestId)).toBe(false);

    const unauthorizedRequestView = await request(app)
      .get(`/api/rides/${rideRequestId}`)
      .set('Authorization', `Bearer ${other.token}`);
    expect(unauthorizedRequestView.statusCode).toBe(403);

    const selectResponse = await request(app)
      .post(`/api/rides/${rideRequestId}/select-driver`)
      .set('Authorization', `Bearer ${selectionPassengerToken}`)
      .send({ driverId: selected.driver._id });

    expect(selectResponse.statusCode).toBe(200);
    const RideRequest = require('../src/models/RideRequest');
    const assignedRequest = await RideRequest.findById(rideRequestId);
    expect(assignedRequest.selectedDriver.toString()).toBe(String(selected.driver._id));

    const wrongDriverAccept = await request(app)
      .post(`/api/rides/${rideRequestId}/accept`)
      .set('Authorization', `Bearer ${other.token}`);
    expect(wrongDriverAccept.statusCode).toBe(403);

    const reassignResponse = await request(app)
      .post(`/api/rides/${rideRequestId}/select-driver`)
      .set('Authorization', `Bearer ${selectionPassengerToken}`)
      .send({ driverId: other.driver._id });
    expect(reassignResponse.statusCode).toBe(200);
    const reassignedRequest = await RideRequest.findById(rideRequestId);
    expect(reassignedRequest.selectedDriver.toString()).toBe(String(other.driver._id));

    const selectedDriverAccept = await request(app)
      .post(`/api/rides/${rideRequestId}/accept`)
      .set('Authorization', `Bearer ${selected.token}`);
    expect(selectedDriverAccept.statusCode).toBe(403);

    const reassignedDriverAccept = await request(app)
      .post(`/api/rides/${rideRequestId}/accept`)
      .set('Authorization', `Bearer ${other.token}`);
    expect(reassignedDriverAccept.statusCode).toBe(200);
  });

  it('cancels a pending booking idempotently when a cancellation is retried', async () => {
    const cancellationPassenger = await User.create({
      firstName: 'Liya',
      lastName: 'Passenger',
      phoneNumber: '+251911000022',
      email: 'liya.cancel@example.com',
      password: 'password123',
      role: 'passenger',
      isVerified: true
    });
    const token = generateTokens(cancellationPassenger._id).accessToken;

    const createResponse = await request(app)
      .post('/api/rides')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rideType: 'intra_city',
        vehicleType: 'car',
        pickupLocation: { address: 'Dire Dawa Center', coordinates: [9.6009, 41.8508] },
        dropoffLocation: { address: 'Sabian', coordinates: [9.5950, 41.8600] },
        estimatedFare: 150,
        paymentMethod: 'cash'
      });
    expect(createResponse.statusCode).toBe(201);
    const rideRequestId = createResponse.body.rideRequest._id;

    const firstCancel = await request(app)
      .post(`/api/rides/${rideRequestId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cancellationReason: 'Passenger changed plans' });
    const retryCancel = await request(app)
      .post(`/api/rides/${rideRequestId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cancellationReason: 'Passenger changed plans' });

    expect(firstCancel.statusCode).toBe(200);
    expect(retryCancel.statusCode).toBe(200);
    expect(retryCancel.body.message).toBe('Ride already cancelled');
  });
});

describe('Admin driver safety checks', () => {
  it('lets admins record audited background-check and training results only', async () => {
    const driver = await Driver.findOne({ user: driverUser._id });

    const updateResponse = await request(app)
      .put(`/api/admin/safety/drivers/${driver._id}/checks`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        backgroundCheckStatus: 'cleared',
        safetyTrainingCompleted: true
      });

    expect(updateResponse.statusCode).toBe(200);
    expect(updateResponse.body.driver.backgroundCheckStatus).toBe('cleared');
    expect(updateResponse.body.driver.backgroundCheckDate).toBeTruthy();
    expect(updateResponse.body.driver.backgroundCheckReviewedAt).toBeTruthy();
    expect(updateResponse.body.driver.backgroundCheckReviewedBy.firstName).toBe('Admin');
    expect(updateResponse.body.driver.safetyTrainingCompleted).toBe(true);
    expect(updateResponse.body.driver.safetyTrainingDate).toBeTruthy();
    expect(updateResponse.body.driver.safetyTrainingReviewedAt).toBeTruthy();
    expect(updateResponse.body.driver.safetyTrainingVerifiedBy.firstName).toBe('Admin');

    const driversResponse = await request(app)
      .get('/api/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`);
    const listedDriver = driversResponse.body.drivers.find(
      item => String(item._id) === String(driver._id)
    );
    expect(listedDriver.backgroundCheckReviewedBy.firstName).toBe('Admin');
    expect(listedDriver.safetyTrainingVerifiedBy.firstName).toBe('Admin');

    const forbiddenUpdate = await request(app)
      .put(`/api/admin/safety/drivers/${driver._id}/checks`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ backgroundCheckStatus: 'failed' });
    expect(forbiddenUpdate.statusCode).toBe(403);

    const invalidUpdate = await request(app)
      .put(`/api/admin/safety/drivers/${driver._id}/checks`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ backgroundCheckStatus: 'self_approved' });
    expect(invalidUpdate.statusCode).toBe(400);
  });
});

describe('Intercity seat reservations', () => {
  it('keeps an accepted local ride busy when the driver goes offline or back online', async () => {
    const RideRequest = require('../src/models/RideRequest');
    const driverProfile = await Driver.findOne({ user: driverUser._id });
    const rideRequest = await RideRequest.create({
      passenger: passengerUser._id,
      driver: driverProfile._id,
      rideType: 'intra_city',
      pickupLocation: { address: 'Dire Dawa', coordinates: { type: 'Point', coordinates: [41.85, 9.60] } },
      dropoffLocation: { address: 'Harar', coordinates: { type: 'Point', coordinates: [42.13, 9.31] } },
      estimatedFare: 100,
      status: 'accepted'
    });
    await Driver.updateOne(
      { _id: driverProfile._id },
      { $set: { isOnline: true, isAvailable: false, currentTrip: rideRequest._id } }
    );

    try {
      const offlineResponse = await request(app)
        .put('/api/auth/driver/status')
        .set('Authorization', `Bearer ${driverToken}`)
        .send({ isOnline: false });
      expect(offlineResponse.statusCode).toBe(200);
      let updatedDriver = await Driver.findById(driverProfile._id);
      expect(String(updatedDriver.currentTrip)).toBe(String(rideRequest._id));
      expect(updatedDriver.isAvailable).toBe(false);
      expect(updatedDriver.isOnline).toBe(false);

      const onlineResponse = await request(app)
        .put('/api/auth/driver/status')
        .set('Authorization', `Bearer ${driverToken}`)
        .send({ isOnline: true });
      expect(onlineResponse.statusCode).toBe(200);
      updatedDriver = await Driver.findById(driverProfile._id);
      expect(String(updatedDriver.currentTrip)).toBe(String(rideRequest._id));
      expect(updatedDriver.isAvailable).toBe(false);
      expect(updatedDriver.isOnline).toBe(true);
    } finally {
      await Driver.updateOne(
        { _id: driverProfile._id },
        { $set: { isOnline: true, isAvailable: true, currentTrip: null } }
      );
      await RideRequest.deleteOne({ _id: rideRequest._id });
    }
  });

  it('serializes competing schedule changes for the same driver', async () => {
    const { withDriverScheduleLocks } = require('../src/services/intercityDriverScheduleService');
    let activeOperations = 0;
    let maxConcurrentOperations = 0;
    const runScheduleChange = () => withDriverScheduleLocks([driverUser._id], async () => {
      activeOperations += 1;
      maxConcurrentOperations = Math.max(maxConcurrentOperations, activeOperations);
      await new Promise(resolve => setTimeout(resolve, 80));
      activeOperations -= 1;
    });

    await Promise.all([runScheduleChange(), runScheduleChange()]);

    expect(maxConcurrentOperations).toBe(1);
    const driver = await Driver.findOne({ user: driverUser._id })
      .select('+scheduleLockToken +scheduleLockExpiresAt');
    expect(driver.scheduleLockToken).toBeFalsy();
    expect(driver.scheduleLockExpiresAt).toBeFalsy();
  });

  it('atomically holds every requested seat and keeps active bookings out of the TTL expiry index', async () => {
    const VehicleTrip = require('../src/models/VehicleTrip');
    const RideRequest = require('../src/models/RideRequest');
    const driverProfile = await Driver.findOne({ user: driverUser._id });
    const vehicle = await Vehicle.create({
      driver: driverProfile._id,
      vehicleType: 'bus',
      make: 'Test',
      model: 'Intercity',
      year: 2024,
      color: 'White',
      plateNumber: 'DIR-E2E-INT-001',
      capacity: 4,
      serviceType: 'intercity'
    });
    const trip = await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      capacity: 4,
      farePerSeat: 800,
      holdDurationMinutes: 60,
      seats: ['1A', '1B', '1C', '1D'].map(seatId => ({ seatId, status: 'available' }))
    });

    const reserve = (token, seatIds) => {
      const isPrimaryPassenger = token === passengerToken;
      return request(app)
        .post(`/api/rides/intercity/trips/${trip._id}/reserve`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          seatIds,
          passengers: [{
            fullName: isPrimaryPassenger ? 'Abebe Passenger' : 'Other Passenger',
            nationalId: isPrimaryPassenger ? '1111111111111111' : '2222222222222222',
            isBooker: true,
            seatNumbers: [seatIds[0], ...seatIds.slice(1)]
          }]
        });
    };
    const [first, second] = await Promise.all([
      reserve(passengerToken, ['1A', '1B']),
      reserve(otherPassengerToken, ['1B', '1C'])
    ]);

    expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409]);
    const updatedTrip = await VehicleTrip.findById(trip._id);
    const reservedSeats = updatedTrip.seats.filter(seat => seat.status === 'reserved');
    const successfulResponse = first.statusCode === 201 ? first : second;
    expect(reservedSeats.map(seat => seat.seatId).sort()).toEqual(
      successfulResponse.body.booking.seatNumbers.sort()
    );

    const booking = await RideRequest.findById(successfulResponse.body.booking.rideRequestId);
    expect(booking.bookingStatus).toBe('reserved');
    expect(booking.expiresAt).toBeNull();

    const Rating = require('../src/models/Rating');
    await Rating.create({
      trip: new mongoose.Types.ObjectId(),
      rater: passengerUser._id,
      ratee: driverUser._id,
      rating: 4.5
    });
    const [driverRating] = await Rating.aggregate([
      { $match: { ratee: driverUser._id } },
      { $group: { _id: '$ratee', averageRating: { $avg: '$rating' } } }
    ]);

    const [adminBookings, adminTrips] = await Promise.all([
      request(app)
        .get('/api/admin/intercity/bookings')
        .set('Authorization', `Bearer ${adminToken}`),
      request(app)
        .get('/api/rides/intercity/trips?status=all')
        .set('Authorization', `Bearer ${adminToken}`)
    ]);
    expect(adminBookings.statusCode).toBe(200);
    const adminBooking = adminBookings.body.bookings.find(item => String(item._id) === String(booking._id));
    expect(adminBooking).toBeTruthy();
    expect(adminBooking.driverAverageRating).toBe(Number(driverRating.averageRating.toFixed(1)));
    expect(adminTrips.statusCode).toBe(200);
    expect(adminTrips.body.trips.some(item => String(item._id) === String(trip._id))).toBe(true);
  });
});

describe('Intercity chat access', () => {
  it('allows assigned drivers and booked passengers to read and send VehicleTrip chat messages', async () => {
    const vehicleTrip = await VehicleTrip.create({
      vehicle: new mongoose.Types.ObjectId(),
      driver: driverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() + 60 * 60 * 1000),
      capacity: 4,
      seats: [{ seatId: '1A', status: 'booked', passenger: otherPassengerUser._id }]
    });
    await RideRequest.create({
      passenger: otherPassengerUser._id,
      rideType: 'intercity',
      pickupLocation: {
        address: 'Dire Dawa',
        coordinates: { type: 'Point', coordinates: [41.8508, 9.6009] }
      },
      dropoffLocation: {
        address: 'Harar',
        coordinates: { type: 'Point', coordinates: [42.1189, 9.3099] }
      },
      estimatedFare: 300,
      vehicleTrip: vehicleTrip._id,
      bookingStatus: 'confirmed',
      paymentStatus: 'completed'
    });

    const driverMessages = await request(app)
      .get(`/api/chat/${vehicleTrip._id}/messages`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(driverMessages.statusCode).toBe(200);

    const driverRead = await request(app)
      .post(`/api/chat/${vehicleTrip._id}/read`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(driverRead.statusCode).toBe(200);

    const send = await request(app)
      .post(`/api/chat/${vehicleTrip._id}/messages`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ text: 'Please arrive at the terminal.' });
    expect(send.statusCode).toBe(201);

    const passengerMessages = await request(app)
      .get(`/api/chat/${vehicleTrip._id}/messages`)
      .set('Authorization', `Bearer ${otherPassengerToken}`);
    expect(passengerMessages.statusCode).toBe(200);
    expect(passengerMessages.body.messages.map(message => message.text)).toContain('Please arrive at the terminal.');

    const passengerRead = await request(app)
      .post(`/api/chat/${vehicleTrip._id}/read`)
      .set('Authorization', `Bearer ${otherPassengerToken}`);
    expect(passengerRead.statusCode).toBe(200);

    const unauthorized = await request(app)
      .get(`/api/chat/${vehicleTrip._id}/messages`)
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(unauthorized.statusCode).toBe(403);
  });
});

describe('Overdue intercity trips', () => {
  it('rejects starting a boarding trip after departure plus configured grace', async () => {
    const overdueDriverUser = await User.create({
      firstName: 'Overdue',
      lastName: 'Driver',
      phoneNumber: '+251922000088',
      email: 'overdue.driver@example.com',
      password: 'password123',
      role: 'driver',
      isVerified: true
    });
    const overdueDriver = await Driver.create({
      user: overdueDriverUser._id,
      licenseNumber: 'DL-OVERDUE-001',
      licenseExpiry: new Date('2028-12-31'),
      licensePhoto: 'https://example.com/license.jpg',
      nationalId: 'NID-OVERDUE-001',
      nationalIdPhoto: 'https://example.com/nid.jpg',
      verificationStatus: 'approved',
      isAvailable: true
    });
    const overdueVehicle = await Vehicle.create({
      driver: overdueDriver._id,
      vehicleType: 'bus',
      serviceType: 'intercity',
      make: 'Test',
      model: 'Coach',
      year: 2024,
      color: 'White',
      plateNumber: 'OVERDUE-VEHICLE-001',
      capacity: 4,
      registrationExpiry: new Date('2030-12-31'),
      insuranceExpiry: new Date('2030-12-31'),
      registrationPhoto: 'https://example.com/registration.jpg',
      insurancePhoto: 'https://example.com/insurance.jpg',
      vehiclePhoto: 'https://example.com/vehicle.jpg',
      status: 'active',
      isActive: true
    });
    const overdueToken = generateTokens(overdueDriverUser._id).accessToken;
    const trip = await VehicleTrip.create({
      vehicle: overdueVehicle._id,
      driver: overdueDriverUser._id,
      rideType: 'intercity',
      vehicleType: 'bus',
      departureCity: 'Dire Dawa',
      destinationCity: 'Harar',
      departureTime: new Date(Date.now() - 36 * 60 * 60 * 1000),
      status: 'boarding',
      capacity: 4,
      seats: [{ seatId: '1A', status: 'booked' }]
    });

    const response = await request(app)
      .post(`/api/rides/intercity/trips/${trip._id}/start`)
      .set('Authorization', `Bearer ${overdueToken}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toMatch(/departure grace period \(30 minutes\)/i);
    expect((await VehicleTrip.findById(trip._id)).status).toBe('boarding');
  });
});
