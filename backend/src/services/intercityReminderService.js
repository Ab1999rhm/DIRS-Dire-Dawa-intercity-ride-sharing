const RideRequest = require('../models/RideRequest');
const VehicleTrip = require('../models/VehicleTrip');
const User = require('../models/User');
const PlatformSettings = require('../models/PlatformSettings');
const logger = require('../config/logger');
const socketManager = require('../sockets/socketManager');
const { createNotification } = require('./notificationService');
const { cancelIntercityVehicleTrip } = require('./intercityCancellationService');

async function getIntercityReminderSettings() {
  const settings = await PlatformSettings.findOne({ isActive: true })
    .select('intercity')
    .lean();
  const intercity = settings?.intercity || {};
  return {
    driverCheckInAlertMinutesBefore: Number.isFinite(Number(intercity.driverCheckInAlertMinutesBefore))
      ? Number(intercity.driverCheckInAlertMinutesBefore)
      : 15,
    departureGraceMinutes: Number.isFinite(Number(intercity.departureGraceMinutes))
      ? Number(intercity.departureGraceMinutes)
      : 30,
    autoCancelOverdueMinutes: Number.isFinite(Number(intercity.autoCancelOverdueMinutes))
      ? Number(intercity.autoCancelOverdueMinutes)
      : 120
  };
}

async function processDriverAndOverdueIntercityTrips(now) {
  const {
    driverCheckInAlertMinutesBefore,
    departureGraceMinutes,
    autoCancelOverdueMinutes
  } = await getIntercityReminderSettings();

  const activeTrips = await VehicleTrip.find({
    rideType: 'intercity',
    status: { $in: ['scheduled', 'boarding', 'in_progress'] },
    departureTime: { $ne: null }
  });

  let cachedAdmins = null;
  const getAdmins = async () => {
    if (!cachedAdmins) {
      cachedAdmins = await User.find({ role: 'admin' }).select('_id').lean();
    }
    return cachedAdmins;
  };

  for (const trip of activeTrips) {
    const departureMs = new Date(trip.departureTime).getTime();
    const expectedEndMs = trip.estimatedArrivalTime
      ? Math.max(departureMs, new Date(trip.estimatedArrivalTime).getTime())
      : departureMs;
    const minutesUntilDeparture = (departureMs - now.getTime()) / 60000;
    const hasOccupiedSeats = Array.isArray(trip.seats)
      && trip.seats.some(seat => seat.status === 'occupied');
    let tripDirty = false;

    if (trip.driver && trip.status !== 'in_progress' && minutesUntilDeparture > 0) {
      if (minutesUntilDeparture <= 120 && minutesUntilDeparture > 30 && !trip.driverReminder2hSentAt) {
        const sent = await createNotification(
          trip.driver,
          'intercity_driver_reminder',
          'Upcoming intercity departure',
          `Your scheduled trip to ${trip.destinationCity} departs in less than 2 hours.`,
          { tripId: trip._id, reminder: '2h' },
          'in_app'
        );
        if (sent) {
          trip.driverReminder2hSentAt = now;
          tripDirty = true;
        }
      }
      if (minutesUntilDeparture <= 30 && !trip.driverReminder30mSentAt) {
        const sent = await createNotification(
          trip.driver,
          'intercity_driver_reminder',
          'Intercity departure soon',
          `Your trip to ${trip.destinationCity} departs within 30 minutes. Arrive at the terminal and check in passengers.`,
          { tripId: trip._id, reminder: '30m' },
          'in_app'
        );
        if (sent) {
          trip.driverReminder30mSentAt = now;
          tripDirty = true;
        }
      }
    }

    const checkInAlertTimeMs = departureMs - driverCheckInAlertMinutesBefore * 60_000;
    const graceCutoffMs = departureMs + departureGraceMinutes * 60_000;
    const isPastDeparture = now.getTime() > departureMs;
    const isPastGrace = now.getTime() >= graceCutoffMs;

    if (trip.status === 'scheduled' && now.getTime() >= checkInAlertTimeMs) {
      const nextDelayStatus = isPastDeparture ? 'overdue' : 'delayed';
      if (trip.delayStatus !== nextDelayStatus) {
        trip.delayStatus = nextDelayStatus;
        tripDirty = true;
      }

      if (!trip.overdueAlertSentAt) {
        const admins = await getAdmins();
        const alertTitle = isPastDeparture ? 'Intercity trip overdue' : 'Intercity driver not checked in';
        const alertBody = isPastDeparture
          ? `Trip ${trip.departureCity} -> ${trip.destinationCity} has passed its scheduled departure without boarding.`
          : `Trip ${trip.departureCity} -> ${trip.destinationCity} departs in under ${driverCheckInAlertMinutesBefore} minutes and boarding has not started.`;
        await Promise.all(admins.map(admin => createNotification(
          admin._id,
          'intercity_driver_overdue',
          alertTitle,
          alertBody,
          { tripId: trip._id, status: trip.status, delayStatus: nextDelayStatus },
          'in_app'
        )));
        if (socketManager.isInitialized()) {
          socketManager.getIO().to('admins').emit('intercity_trip_alert', {
            tripId: String(trip._id),
            delayStatus: nextDelayStatus,
            message: alertBody
          });
        }
        trip.overdueAlertSentAt = now;
        tripDirty = true;
      }
    } else if (trip.status !== 'in_progress' && isPastGrace && trip.delayStatus !== 'overdue') {
      trip.delayStatus = 'overdue';
      tripDirty = true;
    }

    const overdueCloseCutoffMs = expectedEndMs + autoCancelOverdueMinutes * 60_000;
    if (
      ['boarding', 'in_progress'].includes(trip.status)
      && autoCancelOverdueMinutes > 0
      && now.getTime() >= overdueCloseCutoffMs
    ) {
      if (trip.status === 'boarding' && !hasOccupiedSeats) {
        await cancelIntercityVehicleTrip({
          tripId: trip._id,
          reason: `Trip automatically cancelled: no passengers boarded within ${autoCancelOverdueMinutes} minutes of scheduled departure`,
          cancelledBy: 'system',
          markDriverNoShow: true
        });
        continue;
      }

      if (trip.delayStatus !== 'overdue') {
        trip.delayStatus = 'overdue';
        tripDirty = true;
      }
      if (!trip.overdueAlertSentAt) {
        const admins = await getAdmins();
        const alertBody = `Trip ${trip.departureCity} -> ${trip.destinationCity} is still ${trip.status} past expected completion. Complete & settle or cancel from Intercity Operations.`;
        await Promise.all(admins.map(admin => createNotification(
          admin._id,
          'intercity_driver_overdue',
          'Overdue intercity trip needs settlement',
          alertBody,
          { tripId: trip._id, status: trip.status, delayStatus: 'overdue' },
          'in_app'
        )));
        if (socketManager.isInitialized()) {
          socketManager.getIO().to('admins').emit('intercity_trip_alert', {
            tripId: String(trip._id),
            delayStatus: 'overdue',
            message: alertBody
          });
        }
        trip.overdueAlertSentAt = now;
        tripDirty = true;
      }
    }

    if (tripDirty) {
      await trip.save();
    }

    if (
      trip.status === 'scheduled'
      && autoCancelOverdueMinutes > 0
      && now.getTime() >= departureMs + autoCancelOverdueMinutes * 60_000
    ) {
      await cancelIntercityVehicleTrip({
        tripId: trip._id,
        reason: `Trip automatically cancelled: driver did not start boarding within ${autoCancelOverdueMinutes} minutes of scheduled departure`,
        cancelledBy: 'system',
        markDriverNoShow: true
      });
    }
  }
}

async function sendIntercityTripReminders(now = new Date()) {
  const bookings = await RideRequest.find({
    rideType: 'intercity',
    bookingStatus: 'confirmed',
    vehicleTrip: { $ne: null }
  }).populate('vehicleTrip');

  for (const booking of bookings) {
    const trip = booking.vehicleTrip;
    if (!trip?.departureTime) continue;
    const minutesUntilDeparture = (new Date(trip.departureTime).getTime() - now.getTime()) / 60000;
    if (minutesUntilDeparture <= 0) continue;

    if (minutesUntilDeparture <= 24 * 60 && minutesUntilDeparture > 60 && !booking.reminder24hSentAt) {
      const notification = await createNotification(
        booking.passenger,
        'intercity_trip_reminder',
        'Upcoming intercity trip',
        `Your trip to ${trip.destinationCity} departs in less than 24 hours.`,
        { tripId: trip._id, rideRequestId: booking._id, reminder: '24h' },
        'in_app'
      );
      if (notification) {
        booking.reminder24hSentAt = now;
        await booking.save();
      }
    }

    if (minutesUntilDeparture <= 60 && !booking.reminder1hSentAt) {
      const notification = await createNotification(
        booking.passenger,
        'intercity_trip_reminder',
        'Intercity trip reminder',
        `Your trip to ${trip.destinationCity} departs within one hour.`,
        { tripId: trip._id, rideRequestId: booking._id, reminder: '1h' },
        'in_app'
      );
      if (notification) {
        booking.reminder1hSentAt = now;
        await booking.save();
      }
    }
  }

  await processDriverAndOverdueIntercityTrips(now);
  logger.info('Intercity trip reminders processed');
}

function startIntercityReminderService() {
  sendIntercityTripReminders().catch(error => logger.error('Intercity reminder startup failed', { error: error.message }));
  return setInterval(() => {
    sendIntercityTripReminders().catch(error => logger.error('Intercity reminder failed', { error: error.message }));
  }, 5 * 60 * 1000);
}

module.exports = { startIntercityReminderService, sendIntercityTripReminders };
