const RideRequest = require('../models/RideRequest');
const VehicleTrip = require('../models/VehicleTrip');
const logger = require('../config/logger');
const socketManager = require('../sockets/socketManager');

function emitIntercitySeatUpdate(trip) {
  if (!trip || !socketManager.isInitialized()) return;

  const now = new Date();
  const seats = trip.seats.map(seat => {
    const position = seat.row && seat.column
      ? { row: seat.row, column: seat.column }
      : {};
    return {
      seatId: seat.seatId,
      ...position,
      status: seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now
        ? 'available'
        : seat.status
    };
  });
  socketManager.getIO().to('passengers').emit('intercity_seats_updated', {
    tripId: String(trip._id),
    status: trip.status,
    seats,
    availableSeats: seats.filter(seat => seat.status === 'available').length
  });
}

async function releaseExpiredHolds(tripId) {
  const trip = await VehicleTrip.findById(tripId);
  if (!trip) return null;

  const now = new Date();
  const expiredIds = trip.seats
    .filter(seat => seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now)
    .map(seat => seat.seatId);

  if (expiredIds.length) {
    const expiredRideRequests = trip.seats
      .filter(seat => expiredIds.includes(seat.seatId) && seat.rideRequest)
      .map(seat => seat.rideRequest);
    if (expiredRideRequests.length) {
      await RideRequest.updateMany(
        {
          _id: { $in: expiredRideRequests },
          bookingStatus: 'reserved'
        },
        { $set: { bookingStatus: 'expired', status: 'expired', holdExpiresAt: null } }
      );
      await RideRequest.updateMany(
        {
          _id: { $in: expiredRideRequests },
          bookingStatus: 'expired',
          paymentStatus: { $in: ['pending', 'processing'] }
        },
        { $set: { paymentStatus: 'failed' } }
      );
    }
    await VehicleTrip.updateOne(
      { _id: tripId },
      {
        $set: {
          'seats.$[seat].status': 'available',
          'seats.$[seat].passenger': null,
          'seats.$[seat].rideRequest': null,
          'seats.$[seat].holdExpiresAt': null
        }
      },
      { arrayFilters: [{ 'seat.seatId': { $in: expiredIds }, 'seat.status': 'reserved', 'seat.holdExpiresAt': { $lte: now } }] }
    );
    const updatedTrip = await VehicleTrip.findById(tripId);
    emitIntercitySeatUpdate(updatedTrip);
    return updatedTrip;
  }

  return trip;
}

async function expireIntercitySeatHolds() {
  const now = new Date();
  const trips = await VehicleTrip.find({
    rideType: 'intercity',
    seats: { $elemMatch: { status: 'reserved', holdExpiresAt: { $lte: now, $ne: null } } }
  }).select('_id');

  for (const trip of trips) {
    await releaseExpiredHolds(trip._id);
  }

  await RideRequest.updateMany(
    {
      rideType: 'intercity',
      bookingStatus: 'reserved',
      paymentStatus: { $ne: 'completed' },
      holdExpiresAt: { $lte: now, $ne: null }
    },
    { $set: { bookingStatus: 'expired', status: 'expired', holdExpiresAt: null } }
  );
  await RideRequest.updateMany(
    {
      rideType: 'intercity',
      bookingStatus: 'expired',
      paymentStatus: { $in: ['pending', 'processing'] }
    },
    { $set: { paymentStatus: 'failed' } }
  );
}

function startIntercitySeatHoldService() {
  let sweepInProgress = false;
  const runSweep = async () => {
    if (sweepInProgress) return;
    sweepInProgress = true;
    try {
      await expireIntercitySeatHolds();
    } catch (error) {
      logger.error('Intercity seat hold expiry failed', { error: error.message });
    } finally {
      sweepInProgress = false;
    }
  };
  runSweep();
  return setInterval(runSweep, 15000);
}

module.exports = {
  emitIntercitySeatUpdate,
  releaseExpiredHolds,
  expireIntercitySeatHolds,
  startIntercitySeatHoldService
};
