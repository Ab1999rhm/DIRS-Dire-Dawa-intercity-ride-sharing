const { createNotification } = require('./notificationService');

const notifyIntercityPaymentReceived = async ({ passengerId, driverId, tripId, bookingCode, amount }) => {
  const data = { tripId, bookingCode, amount };
  const notifications = [];

  if (passengerId) {
    notifications.push(createNotification(
      passengerId,
      'intercity_payment_received',
      'Payment successful',
      `Your payment of ${amount} ETB is complete. Booking code: ${bookingCode}.`,
      data
    ));
  }
  if (driverId) {
    notifications.push(createNotification(
      driverId,
      'intercity_payment_received',
      'Passenger payment received',
      `A passenger paid ${amount} ETB for booking ${bookingCode}.`,
      data
    ));
  }

  await Promise.all(notifications);
};

module.exports = { notifyIntercityPaymentReceived };
