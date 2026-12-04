const ACTIVE_TRIP_STATUSES = ['driver_arriving', 'driver_arrived', 'in_progress'];

export const getRideCancellationRequest = (ride) => {
  if (!ride?._id) return null;

  const isTrip = Boolean(ride.rideRequestId) || ACTIVE_TRIP_STATUSES.includes(ride.status);
  if (isTrip) {
    return {
      url: `/rides/trip/${ride._id}/cancel`,
      data: { reason: 'Cancelled by passenger', cancelledBy: 'passenger' }
    };
  }

  return {
    url: `/rides/${ride._id}/cancel`,
    data: { cancellationReason: 'Cancelled by passenger' }
  };
};
