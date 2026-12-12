const RideRequest = require('../models/RideRequest');
const logger = require('../config/logger');
const { createNotification } = require('./notificationService');

async function sendIntercityTripReminders() {
  const now = new Date();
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
  logger.info('Intercity trip reminders processed');
}

function startIntercityReminderService() {
  sendIntercityTripReminders().catch(error => logger.error('Intercity reminder startup failed', { error: error.message }));
  return setInterval(() => {
    sendIntercityTripReminders().catch(error => logger.error('Intercity reminder failed', { error: error.message }));
  }, 15 * 60 * 1000);
}

module.exports = { startIntercityReminderService, sendIntercityTripReminders };
