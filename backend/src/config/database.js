const mongoose = require('mongoose');
const dns = require('dns');
const logger = require('./logger');

let mongod;

function srvToDirect(uri) {
  const match = uri.match(/^mongodb\+srv:\/\/([^:]+):([^@]+)@([^/]+)(\/.*)?$/);
  if (!match) return null;
  const [, user, pass, host, rest] = match;
  const basePath = (rest || '').split('?')[0] || '/dirs_diredawa';
  return new Promise((resolve, reject) => {
    dns.resolveSrv(`_mongodb._tcp.${host}`, (err, records) => {
      if (err) return reject(err);
      const hosts = records.map(r => `${r.name}:${r.port}`).join(',');
      resolve(`mongodb://${user}:${pass}@${hosts}${basePath}?retryWrites=true&w=majority&authSource=admin&tls=true`);
    });
  });
}

const connectDB = async () => {
  try {
    const uri = process.env.MONGODB_URI;
    
    if (!uri) {
      logger.error('MONGODB_URI is not set');
      process.exit(1);
    }

    logger.info('Connecting to MongoDB...');
    logger.info(`URI starts with: ${uri.substring(0, 20)}...`);

    if (uri === 'memory') {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('MONGODB_URI=memory is only allowed outside production');
      }

      const { MongoMemoryServer } = require('mongodb-memory-server');
      mongod = await MongoMemoryServer.create();
      const memUri = mongod.getUri();
      await mongoose.connect(memUri);
      logger.info(`MongoDB Memory Server Connected: ${memUri}`);

      if (process.env.NODE_ENV !== 'test') {
        const User = require('../models/User');
        const Driver = require('../models/Driver');
        const Vehicle = require('../models/Vehicle');
        await User.init();
        const existingCount = await User.countDocuments();
        if (existingCount === 0) {
          const now = new Date();
          const adminUser = await User.create({
            firstName: 'Admin', lastName: 'DIRS', phoneNumber: '+251933333333',
            email: 'admin@dirs.com', password: 'password123', role: 'admin', isVerified: true
          });
          await User.create({
            firstName: 'Sara', lastName: 'Ahmed', phoneNumber: '+251911111111',
            email: 'sara@email.com', password: 'password123', role: 'passenger', isVerified: true, walletBalance: 2000
          });
          const carDriverUser = await User.create({
            firstName: 'Ahmed', lastName: 'Hassan', phoneNumber: '+251922222222',
            email: 'ahmed@email.com', password: 'password123', role: 'driver', isVerified: true,
            isOnline: true, serviceType: 'both',
            currentLocation: { type: 'Point', coordinates: [41.8530, 9.6050], updatedAt: now }
          });
          const carDriver = await Driver.create({
            user: carDriverUser._id, licenseNumber: 'DIR-2024-001',
            licenseExpiry: new Date('2028-12-31'), licensePhoto: 'https://example.com/license1.jpg',
            nationalId: 'ID-123456', nationalIdPhoto: 'https://example.com/id1.jpg',
            verificationStatus: 'approved', isOnline: true, isAvailable: true
          });
          await Vehicle.create({
            driver: carDriver._id, vehicleType: 'car', make: 'Toyota', model: 'Vitz',
            year: 2020, color: 'Silver', plateNumber: 'DIR-3-A1234',
            registrationExpiry: new Date('2028-12-31'), capacity: 4, isActive: true
          });
          const busDriverUser = await User.create({
            firstName: 'Hana', lastName: 'Mekonnen', phoneNumber: '+251988888888',
            email: 'hana@email.com', password: 'password123', role: 'driver', isVerified: true,
            isOnline: true, serviceType: 'intercity',
            currentLocation: { type: 'Point', coordinates: [41.8508, 9.6009], updatedAt: now }
          });
          const busDriver = await Driver.create({
            user: busDriverUser._id, licenseNumber: 'DIR-2024-002',
            licenseExpiry: new Date('2028-12-31'), licensePhoto: 'https://example.com/license2.jpg',
            nationalId: 'ID-654321', nationalIdPhoto: 'https://example.com/id2.jpg',
            verificationStatus: 'approved', isOnline: true, isAvailable: true
          });
          await Vehicle.create({
            driver: busDriver._id, vehicleType: 'minibus', make: 'Toyota', model: 'HiAce',
            year: 2021, color: 'White', plateNumber: 'DIR-3-B5678',
            registrationExpiry: new Date('2028-12-31'), capacity: 16, isActive: true
          });
          logger.info(`In-memory dev DB seeded (Admin: ${adminUser.phoneNumber}, Passenger: +251911111111, Drivers: +251922222222, +251988888888 / password123)`);
        }
      }
    } else {
      const isAtlas = uri.includes('mongodb.net') || uri.includes('mongodb+srv');
      const options = {
        serverSelectionTimeoutMS: 30000,
        socketTimeoutMS: 45000,
        ...(isAtlas ? { tls: true } : {}),
      };

      try {
        await mongoose.connect(uri, options);
        logger.info(`MongoDB Connected: ${mongoose.connection.host}`);
      } catch (firstError) {
        logger.warn(`First connection attempt failed: ${firstError.message}`);
        if (uri.startsWith('mongodb+srv')) {
          logger.info('Attempting DNS SRV resolution to direct connection...');
          try {
            const directUri = await srvToDirect(uri);
            if (directUri) {
              logger.info('Resolved to direct connection, retrying...');
              await mongoose.connect(directUri, options);
              logger.info(`MongoDB Connected via direct: ${mongoose.connection.host}`);
            } else {
              throw firstError;
            }
          } catch (srvError) {
            logger.error(`SRV resolution also failed: ${srvError.message}`);
            throw firstError;
          }
        } else {
          throw firstError;
        }
      }
    }
  } catch (error) {
    logger.error(`Database connection error: ${error.message}`);
    logger.error(`Error name: ${error.name}`);
    if (error.stack) logger.error(`Stack: ${error.stack}`);
    process.exit(1);
  }
};

const disconnectDB = async () => {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
};

mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB disconnected');
});

mongoose.connection.on('error', (err) => {
  logger.error(`MongoDB error: ${err.message}`);
});

module.exports = { connectDB, disconnectDB };
