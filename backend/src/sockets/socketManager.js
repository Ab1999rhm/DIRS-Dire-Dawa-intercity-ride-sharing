const socketIo = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Trip = require('../models/Trip');
const {
  getDistanceTrackingUpdate,
  distanceToRouteMeters,
  ROUTE_DEVIATION_METERS,
  ROUTE_RECOVERY_METERS,
  ROUTE_DEVIATION_CONFIRMATIONS
} = require('../services/routeTrackingService');
const ChatMessage = require('../models/ChatMessage');
const SuspiciousActivity = require('../models/SuspiciousActivity');
const logger = require('../config/logger');

let io;
const DRIVER_DISCONNECT_GRACE_MS = 30000;

const initializeSocket = (server) => {
  io = socketIo(server, {
    cors: {
      // Auth is enforced via JWT in the handshake middleware below, so
      // sockets can accept any origin.
      origin: true,
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error('Authentication error'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id);

      if (!user) {
        return next(new Error('User not found'));
      }

      socket.userId = user._id.toString();
      socket.userRole = user.role;
      next();
    } catch (error) {
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.userId}`, { role: socket.userRole });

    socket.join(`user_${socket.userId}`);

    if (socket.userRole === 'driver') {
      socket.join('drivers');
    } else if (socket.userRole === 'passenger') {
      socket.join('passengers');
      socket.emit('join_passengers', { userId: socket.userId });
    } else if (socket.userRole === 'admin') {
      socket.join('admins');
    }

    socket.on('join_trip', async (tripId) => {
      try {
        if (!tripId) return;
        if (socket.userRole === 'admin') {
          socket.join(`trip_${tripId}`);
          return;
        }
        const trip = await Trip.findById(tripId).populate('driver', 'user').lean();
        if (!trip) return;
        const isParticipant =
          trip.passenger?.toString() === socket.userId ||
          trip.driver?.user?.toString() === socket.userId;
        if (isParticipant) {
          socket.join(`trip_${tripId}`);
        } else {
          socket.emit('error', { message: 'Unauthorized to join trip room' });
        }
      } catch (err) {
        logger.error('join_trip error', { error: err.message, tripId });
      }
    });

    socket.on('leave_trip', (tripId) => {
      socket.leave(`trip_${tripId}`);
    });

    // Unified chat router: passenger web sends `send_chat`, passenger app sends
    // `send_chat_message`, driver app sends `trip_message`. All route by tripId to the
    // ACTUAL driver and passenger of that trip (never a default/other driver).
    const routeChatMessage = async (data, acknowledge) => {
      const reply = typeof acknowledge === 'function' ? acknowledge : () => {};
      try {
        const tripId = data?.tripId;
        const text = String(data?.message || data?.text || '').trim();
        if (!tripId || !text) {
          reply({ error: 'Trip and message are required' });
          return;
        }

        const trip = await Trip.findById(tripId).populate('driver', 'user').lean();
        if (!trip) {
          reply({ error: 'Trip not found' });
          return;
        }

        const passengerUserId = trip.passenger?.toString();
        const driverUserId = trip.driver?.user?.toString();
        if (![passengerUserId, driverUserId].includes(String(socket.userId))) {
          reply({ error: 'Not authorized for this trip chat' });
          return;
        }

        const savedMessage = await ChatMessage.create({
          trip: trip._id,
          sender: socket.userId,
          senderRole: socket.userRole,
          text
        });
        const msg = {
          id: savedMessage._id.toString(),
          tripId: String(tripId),
          senderId: String(socket.userId),
          senderRole: socket.userRole,
          text: savedMessage.text,
          timestamp: savedMessage.createdAt.toISOString()
        };

        if (driverUserId) io.to(`user_${driverUserId}`).emit('trip_message', msg);
        if (passengerUserId) io.to(`user_${passengerUserId}`).emit('chat_message', msg);
        reply({ message: msg });

        logger.info('Chat message routed', {
          tripId,
          from: socket.userId,
          role: socket.userRole,
          toDriver: driverUserId,
          toPassenger: passengerUserId
        });
      } catch (error) {
        logger.error('Chat routing error', { error: error.message });
        reply({ error: 'Unable to send message. Please try again.' });
      }
    };

    socket.on('send_chat', routeChatMessage);
    socket.on('send_chat_message', routeChatMessage);
    socket.on('trip_message', routeChatMessage);

    socket.on('driver_location_update', async (data) => {
      try {
        const { tripId, coordinates, speed, heading, accuracy } = data;
        if (
          socket.userRole !== 'driver' ||
          !Array.isArray(coordinates) ||
          coordinates.length < 2 ||
          !Number.isFinite(coordinates[0]) ||
          !Number.isFinite(coordinates[1]) ||
          Math.abs(coordinates[0]) > 180 ||
          Math.abs(coordinates[1]) > 90
        ) {
          return;
        }
        // Driver frontend sends [longitude, latitude] from Geolocation API — already correct for MongoDB

        await User.findByIdAndUpdate(socket.userId, {
          currentLocation: {
            type: 'Point',
            coordinates: coordinates,
            accuracy: Number.isFinite(accuracy) ? accuracy : null,
            updatedAt: new Date()
          }
        });

        // Speed monitoring alert (exceeds 80 km/h)
        if (speed && speed > 80) {
          io.to('admins').emit('speed_alert', {
            driverId: socket.userId,
            speed,
            coordinates,
            timestamp: new Date()
          });
          const existingSpeed = await SuspiciousActivity.findOne({
            driver: socket.userId,
            type: 'speed_violation',
            status: { $in: ['detected', 'investigating'] },
            detectedAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) }
          });
          if (!existingSpeed) {
            await SuspiciousActivity.create({
              user: socket.userId,
              driver: socket.userId,
              type: 'speed_violation',
              severity: speed > 120 ? 'high' : 'medium',
              description: `Recorded speed: ${speed} km/h (limit: 80 km/h)`,
              location: { type: 'Point', coordinates },
              status: 'detected',
              recordedSpeed: speed,
              speedLimit: 80
            });
          }
        }

        // Geofencing check (Dire Dawa service area bounds)
        const [lon, lat] = coordinates;
        const direDawaBounds = { minLat: 9.55, maxLat: 9.66, minLon: 41.80, maxLon: 41.92 };
        if (lat < direDawaBounds.minLat || lat > direDawaBounds.maxLat || 
            lon < direDawaBounds.minLon || lon > direDawaBounds.maxLon) {
          io.to('admins').emit('geofence_alert', {
            driverId: socket.userId,
            coordinates,
            message: 'Driver left service area',
            timestamp: new Date()
          });
          const existingJump = await SuspiciousActivity.findOne({
            driver: socket.userId,
            type: 'location_jump',
            status: { $in: ['detected', 'investigating'] },
            detectedAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) }
          });
          if (!existingJump) {
            await SuspiciousActivity.create({
              user: socket.userId,
              driver: socket.userId,
              type: 'location_jump',
              severity: 'high',
              description: 'Driver location outside service area bounds',
              location: { type: 'Point', coordinates },
              status: 'detected'
            });
          }
        }

        if (tripId && socket.userRole === 'driver') {
          const trip = await Trip.findById(tripId).populate('driver', 'user').select('_id driver status').lean();
          const isActiveTrip = trip && ['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status);
          if (!isActiveTrip || trip.driver?.user?.toString() !== socket.userId) return;

          const activeTrips = await Trip.find({
            driver: trip.driver._id,
            status: { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] }
          })
            .select('_id passenger status startTime actualDistance actualRoute lastTrackedLocation routeDeviationCount routeDeviationActive')
            .populate('rideRequest', 'route vehicleTrip')
            .lean();
          const inProgressTrips = activeTrips.filter(activeTrip => activeTrip.status === 'in_progress');
          const canCheckRouteDeviation = inProgressTrips.length > 0 && inProgressTrips.every((activeTrip) => (
            activeTrip.rideRequest?.route?.source === 'osrm' &&
            Array.isArray(activeTrip.rideRequest.route.geometry) &&
            activeTrip.rideRequest.route.geometry.length >= 2
          ));
          const plannedRouteGeometries = canCheckRouteDeviation
            ? inProgressTrips.map(activeTrip => activeTrip.rideRequest.route.geometry)
            : [];
          const timestamp = new Date();
          for (const activeTrip of activeTrips) {
            const activeTripId = activeTrip._id.toString();
            let actualDistance = activeTrip.actualDistance || 0;
            if (activeTrip.status === 'in_progress') {
              const previousAccurateRoutePoint = [...(activeTrip.actualRoute || [])]
                .reverse()
                .find(point => !Number.isFinite(point.accuracy) || point.accuracy <= 80);
              const previousPoint = activeTrip.lastTrackedLocation || previousAccurateRoutePoint;
              const trackingUpdate = getDistanceTrackingUpdate(previousPoint, coordinates, accuracy, timestamp);
              const distanceDelta = trackingUpdate.distanceDeltaKm;
              const initializeTrackedLocation = !activeTrip.lastTrackedLocation && Boolean(previousPoint);
              const canUseFixForDeviation = Number.isFinite(accuracy) && accuracy <= 80;
              actualDistance += distanceDelta;
              await Trip.updateOne(
                { _id: activeTrip._id, status: 'in_progress' },
                {
                  $push: {
                    actualRoute: {
                      $each: [{
                        coordinates,
                        timestamp,
                        speed: Number.isFinite(speed) ? speed : 0,
                        accuracy: Number.isFinite(accuracy) ? accuracy : null
                      }],
                      $slice: -500
                    }
                  },
                  ...(distanceDelta > 0 ? { $inc: { actualDistance: distanceDelta } } : {}),
                  $set: {
                    updatedAt: timestamp,
                    ...(initializeTrackedLocation || trackingUpdate.shouldUpdateTrackedLocation
                      ? { lastTrackedLocation: initializeTrackedLocation && !trackingUpdate.shouldUpdateTrackedLocation
                        ? previousPoint
                        : trackingUpdate.nextTrackedLocation }
                      : {})
                  }
                }
              );

              const plannedRoute = activeTrip.rideRequest?.route;
              if (
                canCheckRouteDeviation &&
                canUseFixForDeviation &&
                plannedRoute?.source === 'osrm'
              ) {
                const distanceFromRoute = Math.min(...plannedRouteGeometries.map(routeGeometry => (
                  distanceToRouteMeters([coordinates[1], coordinates[0]], routeGeometry)
                )));
                let deviationUpdate = null;

                if (
                  Number.isFinite(distanceFromRoute) &&
                  distanceFromRoute >= ROUTE_DEVIATION_METERS &&
                  !activeTrip.routeDeviationActive
                ) {
                  if ((activeTrip.routeDeviationCount || 0) >= ROUTE_DEVIATION_CONFIRMATIONS - 1) {
                    deviationUpdate = await Trip.findOneAndUpdate(
                      {
                        _id: activeTrip._id,
                        status: 'in_progress',
                        routeDeviationActive: { $ne: true },
                        routeDeviationCount: { $gte: 2 }
                      },
                      {
                        $set: {
                          routeDeviationActive: true,
                          routeDeviationUpdatedAt: timestamp
                        }
                      },
                      { new: true }
                    ).select('_id');
                  } else {
                    await Trip.updateOne(
                      { _id: activeTrip._id, status: 'in_progress', routeDeviationActive: { $ne: true } },
                      { $inc: { routeDeviationCount: 1 } }
                    );
                  }
                } else if (Number.isFinite(distanceFromRoute) && distanceFromRoute <= ROUTE_RECOVERY_METERS) {
                  if (activeTrip.routeDeviationActive) {
                    deviationUpdate = await Trip.findOneAndUpdate(
                      { _id: activeTrip._id, status: 'in_progress', routeDeviationActive: true },
                      {
                        $set: {
                          routeDeviationActive: false,
                          routeDeviationCount: 0,
                          routeDeviationUpdatedAt: timestamp
                        }
                      },
                      { new: true }
                    ).select('_id');
                  } else if (activeTrip.routeDeviationCount) {
                    await Trip.updateOne(
                      { _id: activeTrip._id, status: 'in_progress', routeDeviationActive: { $ne: true } },
                      { $set: { routeDeviationCount: 0 } }
                    );
                  }
                }

                if (deviationUpdate) {
                  const deviationStatus = distanceFromRoute >= ROUTE_DEVIATION_METERS ? 'off_route' : 'back_on_route';
                  const deviationEvent = {
                    tripId: activeTripId,
                    status: deviationStatus,
                    distanceMeters: Math.round(distanceFromRoute),
                    timestamp
                  };
                  io.to(`user_${activeTrip.passenger}`).emit('trip_route_deviation', deviationEvent);
                  io.to(`user_${trip.driver.user}`).emit('trip_route_deviation', deviationEvent);
                  activeTrip.routeDeviationActive = deviationStatus === 'off_route';
                }
              }
            }
            io.to(`trip_${activeTripId}`).emit('driver_location', {
              driverId: socket.userId,
              tripId: activeTripId,
              coordinates,
              speed,
              heading,
              accuracy: Number.isFinite(accuracy) ? accuracy : null,
              actualDistance,
              routeDeviationActive: Boolean(activeTrip.routeDeviationActive),
              startTime: activeTrip.startTime,
              timestamp
            });
          }
          // Also emit to admins for live tracking
          io.to('admins').emit('driver_location_update', {
            driverId: socket.userId,
            tripId: trip._id.toString(),
            coordinates,
            speed,
            heading,
            timestamp: new Date()
          });
        }
      } catch (error) {
        logger.error('Location update error', { error: error.message, socketId: socket.id });
      }
    });

    socket.on('ride_request', (data) => {
      if (socket.userRole !== 'passenger') {
        return socket.emit('error', { message: 'Unauthorized' });
      }
    });

    socket.on('ride_accepted', (data) => {
      if (socket.userRole !== 'driver' && socket.userRole !== 'admin') {
        return socket.emit('error', { message: 'Unauthorized' });
      }
      if (data?.passengerId) {
        io.to(`user_${data.passengerId}`).emit('ride_accepted', data);
      }
    });

    socket.on('ride_cancelled', (data) => {
      if (!data) return;
      const isParticipant =
        socket.userRole === 'admin' ||
        socket.userId === String(data.driverId) ||
        socket.userId === String(data.passengerId);
      if (!isParticipant) {
        return socket.emit('error', { message: 'Unauthorized' });
      }
      if (data.driverId) {
        io.to(`user_${data.driverId}`).emit('ride_cancelled', data);
      }
      if (data.passengerId) {
        io.to(`user_${data.passengerId}`).emit('ride_cancelled', data);
      }
    });

    socket.on('trip_status_update', async (data) => {
      try {
        if (!data?.tripId) return;
        if (socket.userRole !== 'driver' && socket.userRole !== 'admin') {
          return socket.emit('error', { message: 'Unauthorized' });
        }
        if (socket.userRole !== 'admin') {
          const trip = await Trip.findById(data.tripId).populate('driver', 'user').lean();
          if (!trip || trip.driver?.user?.toString() !== socket.userId) {
            return socket.emit('error', { message: 'Unauthorized' });
          }
        }
        io.to(`trip_${data.tripId}`).emit('trip_status', data);
      } catch (err) {
        logger.error('trip_status_update error', { error: err.message });
      }
    });

    socket.on('sos_alert', (data) => {
      io.to('admins').emit('sos_alert', {
        ...(data || {}),
        senderId: socket.userId,
        senderRole: socket.userRole
      });
    });

    socket.on('admin_broadcast', (data) => {
      if (socket.userRole !== 'admin') {
        return socket.emit('error', { message: 'Unauthorized' });
      }
      io.to(data.target).emit('broadcast', data);
    });

    socket.on('typing', (data) => {
      io.to(`trip_${data.tripId}`).emit('user_typing', {
        userId: socket.userId,
        isTyping: data.isTyping
      });
    });

    socket.on('disconnect', () => {
      logger.info(`Socket disconnected: ${socket.userId}`);
      const disconnectedUserId = socket.userId;
      const disconnectedRole = socket.userRole;

      setTimeout(async () => {
        try {
          const connectedSockets = await io.in(`user_${disconnectedUserId}`).fetchSockets();
          if (connectedSockets.length > 0) return;

          await User.findByIdAndUpdate(disconnectedUserId, { isOnline: false });
          if (disconnectedRole !== 'driver') return;

          const driver = await Driver.findOne({ user: disconnectedUserId });
          const activeTrip = driver?.currentTrip
            ? await Trip.findOne({
                _id: driver.currentTrip,
                status: { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] }
              })
            : null;
          const update = { isOnline: false, isAvailable: false };
          if (!activeTrip) update.currentTrip = null;
          await Driver.updateOne({ user: disconnectedUserId }, update);
        } catch (error) {
          logger.error('Disconnect update error', { error: error.message, socketId: socket.id });
        }
      }, DRIVER_DISCONNECT_GRACE_MS);
    });
  });

  return io;
};

const getIO = () => {
  if (!io) {
    throw new Error('Socket.io not initialized');
  }
  return io;
};

const isInitialized = () => Boolean(io);

module.exports = { initializeSocket, getIO, isInitialized };
