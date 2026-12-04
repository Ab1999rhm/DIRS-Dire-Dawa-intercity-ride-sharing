process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret';
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { app } = require('../src/server');
const User = require('../src/models/User');

let token;
let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const user = await User.create({
    firstName: 'Security',
    lastName: 'Test',
    phoneNumber: '+251999999999',
    password: 'password123',
    role: 'passenger',
    isVerified: true
  });

  const res = await request(app)
    .post('/api/auth/login')
    .send({
      phoneNumber: '+251999999999',
      password: 'password123'
    });

  token = res.body.accessToken;
}, 30000);

afterAll(async () => {
  await User.deleteMany({});
  await mongoose.connection.close();
  if (mongod) await mongod.stop();
}, 30000);

describe('Security Tests', () => {
  describe('Authentication Validation', () => {
    it('should reject request without token', async () => {
      const res = await request(app)
        .get('/api/auth/me');

      expect(res.statusCode).toEqual(401);
    });

    it('should reject invalid token', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid_token');

      expect(res.statusCode).toEqual(401);
    });

    it('should reject expired token', async () => {
      const expiredToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjEyMzQ1Njc4OTAiLCJpYXQiOjE2MDAwMDAwMDAsImV4cCI6MTYwMDAwMDAwMH0.abc123';
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      expect(res.statusCode).toEqual(401);
    });
  });

  describe('Input Validation', () => {
    it('should reject invalid phone number format', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'Test',
          lastName: 'User',
          phoneNumber: 'invalid',
          password: 'password123',
          role: 'passenger'
        });

      expect([400, 401]).toContain(res.statusCode);
    });

    it('should reject short password', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'Test',
          lastName: 'User',
          phoneNumber: '+251988888888',
          password: '123',
          role: 'passenger'
        });

      expect([400, 401]).toContain(res.statusCode);
    });
  });

  describe('NoSQL Injection', () => {
    it('should prevent NoSQL injection in login', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          phoneNumber: { '$ne': '' },
          password: { '$ne': '' }
        });

      expect([400, 401]).toContain(res.statusCode);
    });

    it('should prevent NoSQL injection in search', async () => {
      const res = await request(app)
        .get('/api/admin/users?search={"$ne":""}')
        .set('Authorization', `Bearer ${token}`);

      expect(res.statusCode).not.toEqual(500);
    });
  });

  describe('XSS Prevention', () => {
    it('should sanitize script tags in input', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: '<script>alert("xss")</script>',
          lastName: 'User',
          phoneNumber: '+251977777777',
          password: 'password123',
          role: 'passenger'
        });

      if (res.statusCode === 201) {
        expect(res.body.user.firstName).not.toContain('<script>');
      }
    });
  });

  describe('Rate Limiting', () => {
    it('should enforce rate limiting on auth endpoints', async () => {
      const requests = [];
      for (let i = 0; i < 25; i++) {
        requests.push(
          request(app)
            .post('/api/auth/login')
            .send({
              phoneNumber: '+251911111111',
              password: 'wrongpassword'
            })
        );
      }

      const responses = await Promise.all(requests);
      const rateLimited = responses.some(res => res.statusCode === 429);
      expect(rateLimited).toBe(true);
    });
  });

  describe('Authorization', () => {
    it('should prevent passenger from accessing admin routes', async () => {
      const res = await request(app)
        .get('/api/admin/dashboard')
        .set('Authorization', `Bearer ${token}`);

      expect(res.statusCode).toEqual(403);
    });

    it('should prevent passenger from viewing another user profile', async () => {
      const otherId = new mongoose.Types.ObjectId();
      const res = await request(app)
        .get(`/api/users/${otherId}`)
        .set('Authorization', `Bearer ${token}`);

      expect(res.statusCode).toEqual(403);
    });

    it('should reject simulated telebirr wallet top-up by default', async () => {
      const res = await request(app)
        .post('/api/payments/wallet/topup')
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: 500, method: 'telebirr' });

      expect(res.statusCode).toEqual(400);
    });

    it('should return 400 on malformed JSON coordinates in available rides', async () => {
      const { generateTokens } = require('../src/services/tokenService');
      const driverUser = await User.create({
        firstName: 'Driver',
        lastName: 'Test',
        phoneNumber: '+251966666666',
        password: 'password123',
        role: 'driver',
        isVerified: true
      });
      const { accessToken: driverToken } = generateTokens(driverUser._id);

      const res = await request(app)
        .get('/api/rides/available?pickup=badjson&dropoff=badjson')
        .set('Authorization', `Bearer ${driverToken}`);

      expect(res.statusCode).toEqual(400);
    });
  });
});
