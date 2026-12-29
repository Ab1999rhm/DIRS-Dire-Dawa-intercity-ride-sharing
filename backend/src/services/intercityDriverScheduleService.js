const crypto = require('crypto');
const Driver = require('../models/Driver');
const VehicleTrip = require('../models/VehicleTrip');

const ACTIVE_INTERCITY_STATUSES = ['scheduled', 'boarding', 'in_progress'];
const UNKNOWN_TRIP_DURATION_MINUTES = 24 * 60;
const SCHEDULE_LOCK_LEASE_MS = 2 * 60 * 1000;
const SCHEDULE_LOCK_ATTEMPTS = 20;
const SCHEDULE_LOCK_RETRY_MS = 50;

const acquireDriverScheduleLock = async (userId) => {
  const token = crypto.randomBytes(16).toString('hex');
  for (let attempt = 0; attempt < SCHEDULE_LOCK_ATTEMPTS; attempt += 1) {
    const now = new Date();
    const driver = await Driver.findOneAndUpdate(
      {
        user: userId,
        $or: [
          { scheduleLockExpiresAt: null },
          { scheduleLockExpiresAt: { $exists: false } },
          { scheduleLockExpiresAt: { $lte: now } }
        ]
      },
      {
        $set: {
          scheduleLockToken: token,
          scheduleLockExpiresAt: new Date(now.getTime() + SCHEDULE_LOCK_LEASE_MS)
        }
      },
      { new: true }
    ).select('_id');
    if (driver) return { userId, token };
    if (attempt < SCHEDULE_LOCK_ATTEMPTS - 1) {
      await new Promise(resolve => setTimeout(resolve, SCHEDULE_LOCK_RETRY_MS));
    }
  }
  throw Object.assign(new Error('Driver schedule is being updated. Try again shortly.'), { statusCode: 409 });
};

const withDriverScheduleLocks = async (userIds, operation) => {
  const orderedUserIds = [...new Set(userIds.filter(Boolean).map(String))].sort();
  const locks = [];
  try {
    for (const userId of orderedUserIds) {
      locks.push(await acquireDriverScheduleLock(userId));
    }
    return await operation();
  } finally {
    await Promise.all(locks.map(({ userId, token }) => Driver.updateOne(
      { user: userId, scheduleLockToken: token },
      { $unset: { scheduleLockToken: 1, scheduleLockExpiresAt: 1 } }
    )));
  }
};

const getTripEndTime = (trip) => {
  const departureTime = new Date(trip.departureTime);
  const estimatedArrivalTime = trip.estimatedArrivalTime
    ? new Date(trip.estimatedArrivalTime)
    : null;
  if (estimatedArrivalTime && estimatedArrivalTime > departureTime) {
    return estimatedArrivalTime;
  }

  const durationMinutes = Number(trip.farePricing?.durationMinutes);
  return new Date(departureTime.getTime() + (
    Number.isFinite(durationMinutes) && durationMinutes > 0
      ? durationMinutes
      : UNKNOWN_TRIP_DURATION_MINUTES
  ) * 60_000);
};

const findIntercityScheduleConflict = async ({
  driverUserId,
  vehicleId,
  startTime,
  endTime,
  excludeTripId
}) => {
  const identityMatches = [];
  if (driverUserId) identityMatches.push({ driver: driverUserId });
  if (vehicleId) identityMatches.push({ vehicle: vehicleId });
  if (!identityMatches.length) return null;

  const query = {
    rideType: 'intercity',
    status: { $in: ACTIVE_INTERCITY_STATUSES },
    departureTime: { $lt: endTime },
    ...(identityMatches.length === 1 ? identityMatches[0] : { $or: identityMatches })
  };
  if (excludeTripId) query._id = { $ne: excludeTripId };

  const trips = await VehicleTrip.find(query)
    .select('_id driver vehicle departureCity destinationCity departureTime estimatedArrivalTime farePricing status');

  return trips.find((trip) => {
    if (trip.status === 'in_progress') return true;
    const tripStartTime = new Date(trip.departureTime);
    return tripStartTime < endTime && getTripEndTime(trip) > startTime;
  }) || null;
};

const getProposedTripEndTime = ({ departureTime, estimatedArrivalTime, durationMinutes }) => {
  if (estimatedArrivalTime) return new Date(estimatedArrivalTime);
  const duration = Number(durationMinutes);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return new Date(new Date(departureTime).getTime() + duration * 60_000);
};

const formatScheduleConflictDetails = (conflict) => {
  if (!conflict) return '';
  const route = [conflict.departureCity, conflict.destinationCity].filter(Boolean).join(' → ');
  const when = conflict.departureTime
    ? new Date(conflict.departureTime).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
    : '';
  const parts = [route, when, conflict.status ? `status: ${conflict.status}` : ''].filter(Boolean);
  return parts.length ? ` (${parts.join(' · ')})` : '';
};

module.exports = {
  findIntercityScheduleConflict,
  formatScheduleConflictDetails,
  getProposedTripEndTime,
  withDriverScheduleLocks
};
