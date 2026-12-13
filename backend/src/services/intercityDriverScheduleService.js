const VehicleTrip = require('../models/VehicleTrip');

const ACTIVE_INTERCITY_STATUSES = ['scheduled', 'boarding', 'in_progress'];
const UNKNOWN_TRIP_DURATION_MINUTES = 24 * 60;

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
  startTime,
  endTime,
  excludeTripId
}) => {
  const query = {
    driver: driverUserId,
    rideType: 'intercity',
    status: { $in: ACTIVE_INTERCITY_STATUSES },
    departureTime: { $lt: endTime }
  };
  if (excludeTripId) query._id = { $ne: excludeTripId };

  const trips = await VehicleTrip.find(query)
    .select('_id departureTime estimatedArrivalTime farePricing status');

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

module.exports = {
  findIntercityScheduleConflict,
  getProposedTripEndTime
};
