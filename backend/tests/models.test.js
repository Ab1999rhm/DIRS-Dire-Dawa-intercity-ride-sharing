const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../src/models/User');
const Driver = require('../src/models/Driver');
const Vehicle = require('../src/models/Vehicle');
const VehicleAssignment = require('../src/models/VehicleAssignment');
const RideRequest = require('../src/models/RideRequest');
const Trip = require('../src/models/Trip');
const Payment = require('../src/models/Payment');
const Rating = require('../src/models/Rating');
const Notification = require('../src/models/Notification');
const SOSAlert = require('../src/models/SOSAlert');

let mongod;

describe('Database Models', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
  }, 30000);

  afterAll(async () => {
    await mongoose.connection.close();
    if (mongod) await mongod.stop();
  }, 30000);

  describe('User Model', () => {
    it('should create a new user', async () => {
      const user = new User({
        firstName: 'John',
        lastName: 'Doe',
        phoneNumber: '+251911111111',
        password: 'password123',
        role: 'passenger'
      });

      const savedUser = await user.save();
      expect(savedUser._id).toBeDefined();
      expect(savedUser.firstName).toEqual('John');
      expect(savedUser.phoneNumber).toEqual('+251911111111');
    });

    it('should hash password', async () => {
      const user = await User.findOne({ phoneNumber: '+251911111111' }).select('+password');
      expect(user.password).not.toEqual('password123');
    });

    it('should compare password', async () => {
      const user = await User.findOne({ phoneNumber: '+251911111111' }).select('+password');
      const isMatch = await user.comparePassword('password123');
      expect(isMatch).toBe(true);
    });

    it('should not save without required fields', async () => {
      const user = new User({});
      await expect(user.save()).rejects.toThrow();
    });
  });

  describe('Vehicle Model', () => {
    let driverId;

    beforeAll(async () => {
      const driver = await Driver.create({
        user: new mongoose.Types.ObjectId(),
        licenseNumber: 'DL123456',
        licenseExpiry: new Date('2025-12-31'),
        licensePhoto: 'https://example.com/license.jpg',
        nationalId: 'ID123456',
        nationalIdPhoto: 'https://example.com/id.jpg'
      });
      driverId = driver._id;
    });

    it('should create a vehicle', async () => {
      const vehicle = new Vehicle({
        driver: driverId,
        vehicleType: 'car',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        color: 'White',
        plateNumber: 'A123456',
        registrationExpiry: new Date('2025-12-31'),
        capacity: 4
      });

      const savedVehicle = await vehicle.save();
      expect(savedVehicle._id).toBeDefined();
      expect(savedVehicle.make).toEqual('Toyota');
    });

    it('requires owner verification for third-party vehicles and skips it for self-owned vehicles', () => {
      const thirdPartyVehicle = new Vehicle({
        ownershipType: 'third_party_owned',
        vehicleType: 'car',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        color: 'White',
        plateNumber: 'TP-OWNER-1',
        capacity: 4
      });
      const selfOwnedVehicle = new Vehicle({
        ownershipType: 'self_owned',
        vehicleType: 'car',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        color: 'White',
        plateNumber: 'SELF-OWNER-1',
        capacity: 4
      });

      expect(thirdPartyVehicle.ownerVerificationStatus).toBe('pending');
      expect(selfOwnedVehicle.ownerVerificationStatus).toBe('not_required');
    });

    it('stores vehicle assignment review and history states', async () => {
      const assignment = new VehicleAssignment({
        vehicle: new mongoose.Types.ObjectId(),
        driver: driverId,
        previousDriver: new mongoose.Types.ObjectId(),
        ownershipType: 'third_party_owned',
        status: 'pending_owner_review'
      });

      await expect(assignment.validate()).resolves.toBeUndefined();
      expect(assignment.status).toBe('pending_owner_review');
    });

    it('allows only one pending assignment request per vehicle', async () => {
      await VehicleAssignment.init();
      const vehicleId = new mongoose.Types.ObjectId();
      const assignment = {
        vehicle: vehicleId,
        pendingVehicle: vehicleId,
        driver: driverId,
        ownershipType: 'self_owned',
        status: 'pending_admin_review'
      };

      await VehicleAssignment.create(assignment);
      await expect(VehicleAssignment.create(assignment)).rejects.toMatchObject({ code: 11000 });
    });
  });

  describe('RideRequest Model', () => {
    it('should create a ride request', async () => {
      const rideRequest = new RideRequest({
        passenger: new mongoose.Types.ObjectId(),
        rideType: 'intra_city',
        pickupLocation: {
          address: 'Test Pickup',
          coordinates: {
            type: 'Point',
            coordinates: [41.85, 9.58]
          }
        },
        dropoffLocation: {
          address: 'Test Dropoff',
          coordinates: {
            type: 'Point',
            coordinates: [41.86, 9.59]
          }
        },
        route: {
          distance: 5000,
          duration: 600
        },
        estimatedFare: 125,
        paymentMethod: 'chapa'
      });

      const savedRideRequest = await rideRequest.save();
      expect(savedRideRequest._id).toBeDefined();
      expect(savedRideRequest.status).toEqual('pending');
      expect(savedRideRequest.paymentMethod).toEqual('chapa');
    });
  });

  describe('Trip Model', () => {
    it('should retain the payment method selected for the ride request', async () => {
      const trip = await Trip.create({
        rideRequest: new mongoose.Types.ObjectId(),
        passenger: new mongoose.Types.ObjectId(),
        driver: new mongoose.Types.ObjectId(),
        vehicle: new mongoose.Types.ObjectId(),
        status: 'completed',
        paymentMethod: 'chapa'
      });

      expect(trip.paymentMethod).toEqual('chapa');
    });
  });

  describe('Payment Model', () => {
    it('should generate receipt number', async () => {
      const payment = new Payment({
        trip: new mongoose.Types.ObjectId(),
        passenger: new mongoose.Types.ObjectId(),
        driver: new mongoose.Types.ObjectId(),
        amount: 150,
        method: 'cash',
        status: 'completed'
      });

      const savedPayment = await payment.save();
      expect(savedPayment.receiptNumber).toBeDefined();
      expect(savedPayment.receiptNumber).toMatch(/^DIRS-/);
    });
  });
});
