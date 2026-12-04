process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret';
const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const smsService = require('../src/services/smsService');

let capturedOtp;
jest.spyOn(smsService, 'sendEmailOTP').mockImplementation(async (_email, otp) => {
  capturedOtp = otp;
  return { success: true };
});

const { app } = require('../src/server');
const User = require('../src/models/User');

jest.setTimeout(30000);
let token;
let userId;
let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}, 30000);

afterAll(async () => {
  jest.restoreAllMocks();
  await User.deleteMany({});
  await mongoose.connection.close();
  if (mongod) await mongod.stop();
}, 30000);

describe('Auth Endpoints', () => {
  it('should register a new user', async () => {
    await request(app)
      .post('/api/auth/send-email-otp')
      .send({ email: 'testuser@example.com' })
      .expect(200);

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        firstName: 'Test',
        lastName: 'User',
        phoneNumber: '+251911234567',
        email: 'testuser@example.com',
        otp: capturedOtp,
        password: 'password123',
        role: 'passenger',
        nationalId: '1234567890123456'
      });

    expect(res.statusCode).toEqual(201);
    expect(res.body).toHaveProperty('accessToken');
    expect(res.body.user.firstName).toEqual('Test');

    token = res.body.accessToken;
    userId = res.body.user._id;
  });

  it('should not register with existing phone', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        firstName: 'Test2',
        lastName: 'User2',
        phoneNumber: '+251911234567',
        email: 'testuser2@example.com',
        otp: '123456',
        password: 'password123',
        role: 'passenger',
        nationalId: '1234567890123456'
      });

    expect(res.statusCode).toEqual(400);
  });

  it('should reject FAN numbers that are not exactly 16 digits', async () => {
    for (const nationalId of ['', '123456789012345', '123456789012345A']) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'Test',
          lastName: 'User',
          phoneNumber: '+251911234568',
          password: 'password123',
          role: 'passenger',
          nationalId
        });

      expect(res.statusCode).toEqual(400);
    }
  });

  it('should login user', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        phoneNumber: '+251911234567',
        password: 'password123'
      });

    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('accessToken');
  });

  it('should get current user', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.statusCode).toEqual(200);
    expect(res.body.user.phoneNumber).toEqual('+251911234567');
  });

  it('should fail without token', async () => {
    const res = await request(app)
      .get('/api/auth/me');

    expect(res.statusCode).toEqual(401);
  });

  it('requires and saves all driver and vehicle onboarding documents', async () => {
    const email = 'driver-onboarding@example.com';
    await request(app)
      .post('/api/auth/send-email-otp')
      .send({ email })
      .expect(200);

    const registration = await request(app)
      .post('/api/auth/register')
      .send({
        firstName: 'Onboarding',
        lastName: 'Driver',
        phoneNumber: '+251911234569',
        email,
        otp: capturedOtp,
        password: 'password123',
        role: 'driver',
        nationalId: '9876543210987654'
      })
      .expect(201);
    const admin = await User.create({
      firstName: 'Test',
      lastName: 'Admin',
      phoneNumber: '+251911234570',
      email: 'onboarding-admin@example.com',
      password: 'password123',
      role: 'admin',
      isVerified: true,
      nationalId: '1111222233334444'
    });
    const adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET);

    const onboardingUrl = '/api/auth/driver-onboarding';
    await request(app)
      .post(onboardingUrl)
      .set('Authorization', `Bearer ${registration.body.accessToken}`)
      .send({})
      .expect(400);

    await request(app)
      .post(`/api/admin/drivers/${registration.body.driverProfile._id}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'approve' })
      .expect(400);

    const onboarding = {
      licensePhotoUrl: 'https://example.com/license.jpg',
      nationalIdPhotoUrl: 'https://example.com/fayda.jpg',
      licenseNumber: 'DD-ONBOARD-001',
      licenseExpiry: '2030-12-31',
      nationalId: '9876543210987654',
      librePhotoUrl: 'https://example.com/libre.jpg',
      commercialInsurancePhotoUrl: 'https://example.com/commercial-insurance.jpg',
      policeClearancePhotoUrl: 'https://example.com/police-clearance.jpg',
      vehiclePhotoUrl: 'https://example.com/vehicle.jpg',
      registrationPhotoUrl: 'https://example.com/registration.jpg',
      vehicleInsurancePhotoUrl: 'https://example.com/vehicle-insurance.jpg',
      vehicleType: 'car',
      make: 'Toyota',
      model: 'Corolla',
      year: new Date().getFullYear(),
      color: 'White',
      plateNumber: 'DD-ONBOARD-001',
      capacity: 4,
      serviceType: 'both'
    };

    await request(app)
      .post(onboardingUrl)
      .set('Authorization', `Bearer ${registration.body.accessToken}`)
      .send(onboarding)
      .expect(200);

    const savedDocuments = await request(app)
      .get('/api/auth/documents')
      .set('Authorization', `Bearer ${registration.body.accessToken}`)
      .expect(200);

    expect(savedDocuments.body.driver.librePhoto).toBe(onboarding.librePhotoUrl);
    expect(savedDocuments.body.driver.insurancePhoto).toBe(onboarding.commercialInsurancePhotoUrl);
    expect(savedDocuments.body.driver.policeClearancePhoto).toBe(onboarding.policeClearancePhotoUrl);
    expect(savedDocuments.body.vehicle.vehicleType).toBe(onboarding.vehicleType);
    expect(savedDocuments.body.vehicle.vehiclePhoto).toBe(onboarding.vehiclePhotoUrl);
    expect(savedDocuments.body.vehicle.registrationPhoto).toBe(onboarding.registrationPhotoUrl);
    expect(savedDocuments.body.vehicle.insurancePhoto).toBe(onboarding.vehicleInsurancePhotoUrl);

    const adminDriverList = await request(app)
      .get('/api/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const reviewedDriver = adminDriverList.body.drivers.find(
      driver => driver._id === registration.body.driverProfile._id
    );
    expect(reviewedDriver.documents.librePhoto.data).toBe(onboarding.librePhotoUrl);
    expect(reviewedDriver.documents.insurancePhoto.data).toBe(onboarding.commercialInsurancePhotoUrl);
    expect(reviewedDriver.documents.policeClearancePhoto.data).toBe(onboarding.policeClearancePhotoUrl);
    expect(reviewedDriver.vehicle.vehiclePhoto).toBe(onboarding.vehiclePhotoUrl);
    expect(reviewedDriver.vehicle.insurancePhoto).toBe(onboarding.vehicleInsurancePhotoUrl);
  });
});

describe('Health Check', () => {
  it('should return health status', async () => {
    const res = await request(app)
      .get('/api/health');

    expect(res.statusCode).toEqual(200);
    expect(res.body.status).toEqual('OK');
  });
});
