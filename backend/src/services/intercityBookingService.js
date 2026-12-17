const crypto = require('crypto');
const mongoose = require('mongoose');
const RideRequest = require('../models/RideRequest');
const VehicleTrip = require('../models/VehicleTrip');
const Payment = require('../models/Payment');
const { emitIntercitySeatUpdate } = require('./intercitySeatService');

async function confirmPaidBooking(rideRequestId) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const booking = await RideRequest.findById(rideRequestId).session(session);
      if (!booking) throw new Error('Booking not found');
      if (booking.bookingStatus === 'confirmed' || booking.bookingStatus === 'checked_in') {
        result = { booking, alreadyConfirmed: true };
        return;
      }
      if (booking.paymentStatus !== 'completed') {
        result = { booking, pending: true };
        return;
      }

      const now = new Date();
      const trip = await VehicleTrip.findById(booking.vehicleTrip).session(session);
      const validHold = booking.bookingStatus === 'reserved'
        && booking.holdExpiresAt
        && booking.holdExpiresAt > now
        && trip
        && ['scheduled', 'boarding'].includes(trip.status)
        && booking.selectedSeats.every(seatId => trip.seats.some(seat => (
          seat.seatId === seatId
          && seat.status === 'reserved'
          && String(seat.rideRequest) === String(booking._id)
          && seat.holdExpiresAt
          && seat.holdExpiresAt > now
        )));

      if (!validHold) {
        booking.bookingStatus = 'expired';
        booking.status = 'expired';
        booking.paymentStatus = 'refund_pending';
        booking.refundStatus = 'pending';
        booking.refundAmount = booking.estimatedFare;
        booking.refundReason = 'Payment completed after the seat hold expired';
        booking.refundRequestSource = 'system';
        booking.refundRequestedAt = new Date();
        await booking.save({ session });
        result = { booking, holdExpired: true };
        return;
      }

      const bookingCode = `DIRS-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const qrCode = bookingCode;
      for (const passengerTicket of booking.passengerTickets || []) {
        if (!passengerTicket.ticketToken) {
          passengerTicket.ticketToken = crypto.randomBytes(32).toString('hex');
        }
      }
      booking.bookingStatus = 'confirmed';
      booking.status = 'accepted';
      booking.bookingCode = bookingCode;
      booking.qrCode = qrCode;
      booking.paidAt = new Date();
      booking.holdExpiresAt = null;
      await booking.save({ session });

      const seatConditions = booking.selectedSeats.map(seatId => ({
        seats: { $elemMatch: { seatId, status: 'reserved', rideRequest: booking._id } }
      }));
      const updatedTrip = await VehicleTrip.findOneAndUpdate(
        { _id: trip._id, $and: seatConditions },
        {
          $set: {
            'seats.$[seat].status': 'booked',
            'seats.$[seat].bookingCode': bookingCode,
            'seats.$[seat].qrCode': qrCode,
            'seats.$[seat].bookedAt': new Date(),
            'seats.$[seat].holdExpiresAt': null,
            escrowStatus: 'held'
          },
          $inc: { totalCollected: booking.estimatedFare, escrowAmount: booking.estimatedFare }
        },
        {
          new: true,
          session,
          arrayFilters: [{ 'seat.seatId': { $in: booking.selectedSeats }, 'seat.rideRequest': booking._id, 'seat.status': 'reserved' }]
        }
      );
      if (!updatedTrip) throw new Error('Reserved seats changed while confirming the booking');
      result = { booking, trip: updatedTrip };
    });
  } finally {
    await session.endSession();
  }
  if (result?.trip) emitIntercitySeatUpdate(result.trip);
  return result;
}

async function refundExpiredIntercityPayment(booking) {
  const payment = await Payment.findOne({ rideRequest: booking._id, status: 'completed' });
  if (!payment) return null;
  return payment;
}

module.exports = { confirmPaidBooking, refundExpiredIntercityPayment };
