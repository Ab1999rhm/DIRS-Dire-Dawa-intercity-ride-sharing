process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret';
const request = require('supertest');
const mongoose = require('mongoose');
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
});

describe('Health Check', () => {
  it('should return health status', async () => {
    const res = await request(app)
      .get('/api/health');

    expect(res.statusCode).toEqual(200);
    expect(res.body.status).toEqual('OK');
  });
});
