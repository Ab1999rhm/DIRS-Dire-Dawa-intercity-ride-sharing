const axios = require('axios');
const mongoose = require('mongoose');
const VehicleTrip = require('../models/VehicleTrip');
const RideRequest = require('../models/RideRequest');
const Payment = require('../models/Payment');
const User = require('../models/User');
const Driver = require('../models/Driver');
const logger = require('../config/logger');
const { createNotification } = require('./notificationService');
const { emitIntercitySeatUpdate } = require('./intercitySeatService');

/**
 * Cancels an unstarted scheduled/boarding intercity VehicleTrip, refunds all
 * paid bookings back to passenger DIRS wallets, releases seats, and notifies
 * affected passengers and the assigned driver.
 */
async function cancelIntercityVehicleTrip({
  tripId,
  reason = 'Trip cancelled by administrator',
  cancelledBy = 'admin',
  actorUserId = null,
  markDriverNoShow = false
}) {
  if (!mongoose.isValidObjectId(tripId)) {
    throw Object.assign(new Error('Invalid trip ID'), { statusCode: 400 });
  }

  const trimmedReason = typeof reason === 'string' && reason.trim()
    ? reason.trim()
    : 'Trip cancelled by administrator';

  const trip = await VehicleTrip.findById(tripId);
  if (!trip) {
    throw Object.assign(new Error('Trip not found'), { statusCode: 404 });
  }
  if (trip.status === 'cancelled') {
    return { status: 'cancelled', alreadyCancelled: true, refundedAmount: 0, trip };
  }
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    throw Object.assign(new Error('Only trips that have not departed can be cancelled'), { statusCode: 409 });
  }

  const activeBookings = await RideRequest.find({
    vehicleTrip: trip._id,
    bookingStatus: { $in: ['reserved', 'confirmed', 'checked_in'] }
  }).select('_id paymentStatus');

  if (activeBookings.some(booking => booking.paymentStatus === 'processing')) {
    throw Object.assign(
      new Error('A passenger payment is still processing. Retry trip cancellation shortly.'),
      { statusCode: 409 }
    );
  }

  const activePayments = activeBookings.length
    ? await Payment.find({ rideRequest: { $in: activeBookings.map(booking => booking._id) } })
    : [];

  for (const payment of activePayments) {
    if (payment.status === 'processing') {
      throw Object.assign(
        new Error('A passenger payment is still processing. Retry trip cancellation shortly.'),
        { statusCode: 409 }
      );
    }
    if (payment.status === 'pending') {
      if (!process.env.CHAPA_SECRET_KEY) {
        if (cancelledBy === 'admin') {
          throw Object.assign(new Error('Chapa is not configured to cancel an active checkout'), { statusCode: 503 });
        }
        continue;
      }
      try {
        await axios.put(
          `https://api.chapa.co/v1/transaction/cancel/${encodeURIComponent(payment.transactionId)}`,
          {},
          { headers: { Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}` } }
        );
      } catch (error) {
        logger.error('Failed to cancel intercity Chapa checkout', { paymentId: payment._id, message: error.message });
        if (cancelledBy === 'admin') {
          throw Object.assign(new Error('Unable to cancel an active passenger checkout'), { statusCode: 502 });
        }
      }
    }
  }

  const session = await mongoose.startSession();
  let result;
  const notifications = [];
  const cancelledAt = new Date();

  try {
    await session.withTransaction(async () => {
      notifications.length = 0;
      const currentTrip = await VehicleTrip.findById(trip._id).session(session);
      if (!currentTrip || !['scheduled', 'boarding'].includes(currentTrip.status)) {
        throw Object.assign(
          new Error('Trip status changed and it can no longer be safely cancelled'),
          { statusCode: 409 }
        );
      }

      const bookings = await RideRequest.find({
        vehicleTrip: currentTrip._id,
        bookingStatus: { $in: ['reserved', 'confirmed', 'checked_in'] }
      }).session(session);

      let totalRefunded = 0;
      let totalCollectedToReverse = 0;
      let escrowToRelease = 0;

      for (const booking of bookings) {
        if (booking.paymentStatus === 'processing') {
          throw Object.assign(
            new Error('A passenger payment is still processing. Retry trip cancellation shortly.'),
            { statusCode: 409 }
          );
        }
        const payment = await Payment.findOne({ rideRequest: booking._id }).session(session);
        if (payment?.status === 'processing') {
          throw Object.assign(
            new Error('A passenger payment is still processing. Retry trip cancellation shortly.'),
            { statusCode: 409 }
          );
        }

        let refundAmount = 0;
        if (payment?.status === 'completed') {
          refundAmount = Math.max(0, Number(payment.amount || 0) - Number(payment.refundedAmount || 0));
          if (refundAmount > 0) {
            const refundEntryId = new mongoose.Types.ObjectId();
            const updatedPayment = await Payment.findOneAndUpdate(
              { _id: payment._id, status: 'completed', refundedAmount: Number(payment.refundedAmount || 0) },
              {
                $inc: { refundedAmount: refundAmount },
                $push: {
                  refunds: {
                    _id: refundEntryId,
                    amount: refundAmount,
                    reason: trimmedReason,
                    processedBy: actorUserId || booking.passenger,
                    createdAt: cancelledAt,
                    method: 'wallet'
                  }
                },
                $set: { status: 'refunded', refundReason: trimmedReason, refundedAt: cancelledAt }
              },
              { new: true, session }
            );
            if (!updatedPayment) {
              throw Object.assign(new Error('Payment changed during trip cancellation'), { statusCode: 409 });
            }
            await User.updateOne(
              { _id: booking.passenger },
              { $inc: { walletBalance: refundAmount } },
              { session }
            );
            totalRefunded += refundAmount;
            totalCollectedToReverse += refundAmount;
            escrowToRelease += refundAmount;
          }
        } else if (payment?.status === 'pending') {
          payment.status = 'failed';
          await payment.save({ session });
        }

        booking.bookingStatus = 'cancelled';
        booking.status = 'cancelled';
        booking.paymentStatus = ['completed', 'refunded'].includes(payment?.status)
          ? 'refunded'
          : payment?.status === 'failed' ? 'failed' : booking.paymentStatus;
        booking.refundAmount = refundAmount;
        booking.refundStatus = refundAmount > 0 || ['completed', 'refunded'].includes(payment?.status)
          ? 'processed'
          : 'none';
        booking.cancellationReason = trimmedReason;
        booking.cancelledBy = cancelledBy;
        booking.cancelledAt = cancelledAt;
        await booking.save({ session });
        notifications.push({ passengerId: booking.passenger, bookingId: booking._id, refundAmount });
      }

      for (const seat of currentTrip.seats) {
        if (['reserved', 'booked', 'occupied'].includes(seat.status)) {
          seat.status = 'available';
          seat.passenger = null;
          seat.rideRequest = null;
          seat.holdExpiresAt = null;
          seat.bookingCode = null;
          seat.qrCode = null;
          seat.bookedAt = null;
          seat.checkedInAt = null;
        }
      }

      currentTrip.passengers = [];
      currentTrip.totalCollected = Math.max(0, Number(currentTrip.totalCollected || 0) - totalCollectedToReverse);
      currentTrip.escrowAmount = Math.max(0, Number(currentTrip.escrowAmount || 0) - escrowToRelease);
      currentTrip.escrowStatus = currentTrip.escrowAmount > 0 ? 'held' : 'refunded';
      currentTrip.status = 'cancelled';
      currentTrip.payoutStatus = 'not_due';
      currentTrip.driverPayoutAmount = 0;
      currentTrip.cancellationReason = trimmedReason;
      currentTrip.cancelledBy = cancelledBy;
      currentTrip.cancelledAt = cancelledAt;
      await currentTrip.save({ session });

      if (markDriverNoShow && currentTrip.driver) {
        await Driver.updateOne(
          { user: currentTrip.driver },
          { $inc: { noShows: 1, cancelledTrips: 1 } },
          { session }
        );
      }

      result = {
        status: 'cancelled',
        refundedAmount: Math.round(totalRefunded * 100) / 100,
        trip: currentTrip
      };
    });
  } finally {
    await session.endSession();
  }

  await Promise.all(notifications.map(({ passengerId, bookingId, refundAmount }) => createNotification(
    passengerId,
    'trip_cancelled',
    'Intercity trip cancelled',
    refundAmount > 0
      ? `Your trip was cancelled (${trimmedReason}). ${refundAmount.toFixed(2)} ETB has been credited to your DIRS wallet.`
      : `Your intercity trip was cancelled (${trimmedReason}).`,
    { tripId: trip._id, bookingId, refundAmount },
    'in_app'
  )));

  if (trip.driver) {
    await createNotification(
      trip.driver,
      markDriverNoShow ? 'no_show' : 'trip_cancelled',
      markDriverNoShow ? 'Intercity Trip Cancelled (No-Show)' : 'Intercity trip cancelled',
      `Your assigned trip to ${trip.destinationCity} was cancelled. Reason: ${trimmedReason}`,
      { tripId: trip._id, reason: trimmedReason },
      'in_app'
    );
  }

  emitIntercitySeatUpdate(result.trip);
  return result;
}

module.exports = { cancelIntercityVehicleTrip };
