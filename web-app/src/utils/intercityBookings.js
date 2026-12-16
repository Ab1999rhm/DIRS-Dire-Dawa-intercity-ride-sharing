export const isExpiredUnpaidIntercityBooking = (booking, now = Date.now()) => {
  const departureTimeMs = booking?.vehicleTrip?.departureTime
    ? new Date(booking.vehicleTrip.departureTime).getTime()
    : null;
  const pastDepartureReserved = booking?.bookingStatus === 'reserved'
    && departureTimeMs !== null
    && departureTimeMs <= now;
  const holdExpired = booking?.bookingStatus === 'expired'
    || (booking?.bookingStatus === 'reserved'
      && booking?.holdExpiresAt
      && new Date(booking.holdExpiresAt).getTime() <= now)
    || pastDepartureReserved;
  return Boolean(holdExpired && ['unpaid', 'failed', 'pending', 'processing'].includes(booking?.paymentStatus));
};

export const collapseExpiredUnpaidIntercityBookings = (bookings = [], now = Date.now()) => {
  const visibleBookings = [];
  const expiredByTrip = new Map();

  bookings.forEach((booking) => {
    if (!isExpiredUnpaidIntercityBooking(booking, now)) {
      visibleBookings.push({ booking, bookings: [booking], groupedCount: 1 });
      return;
    }

    const tripId = booking.trip?._id || booking.vehicleTrip?._id || booking.vehicleTrip;
    const key = tripId ? `trip:${tripId}` : `booking:${booking._id}`;
    const existing = expiredByTrip.get(key);
    if (existing) {
      existing.groupedCount += 1;
      existing.bookings.push(booking);
      if (new Date(booking.createdAt).getTime() > new Date(existing.booking.createdAt).getTime()) {
        existing.booking = booking;
      }
      return;
    }

    const entry = { booking, bookings: [booking], groupedCount: 1 };
    expiredByTrip.set(key, entry);
    visibleBookings.push(entry);
  });

  return visibleBookings;
};
