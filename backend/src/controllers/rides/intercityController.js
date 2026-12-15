const crypto = require('crypto');
const Vehicle = require('../../models/Vehicle');
const VehicleTrip = require('../../models/VehicleTrip');
const RideRequest = require('../../models/RideRequest');
const Payment = require('../../models/Payment');
const PlatformSettings = require('../../models/PlatformSettings');
const Driver = require('../../models/Driver');
const User = require('../../models/User');
const axios = require('axios');
const mongoose = require('mongoose');
const { asyncHandler } = require('../../middleware/errorHandler');
const logger = require('../../config/logger');
const { confirmPaidBooking } = require('../../services/intercityBookingService');
const { emitIntercitySeatUpdate, releaseExpiredHolds } = require('../../services/intercitySeatService');
const { calculateScheduledIntercityFare } = require('../../services/scheduledIntercityPricingService');
const { getPlatformCommissionRate } = require('../../services/pricingService');
const { createNotification } = require('../../services/notificationService');
const { notifyIntercityPaymentReceived } = require('../../services/intercityPaymentNotificationService');
const Rating = require('../../models/Rating');
const { getVehicleCategory, supportsRideType } = require('../../services/vehicleCategoryService');
const {
  findIntercityScheduleConflict,
  getProposedTripEndTime
} = require('../../services/intercityDriverScheduleService');

function makeSeatLayout(capacity) {
  const seats = [];
  const seatsPerRow = 4;
  let seatNumber = 1;
  for (let row = 1; seatNumber <= capacity; row++) {
    for (let col = 1; col <= seatsPerRow && seatNumber <= capacity; col++) {
      if (col === 3) continue;
      seats.push({ seatId: `${row}${String.fromCharCode(64 + col)}`, status: 'available' });
      seatNumber++;
    }
  }
  return seats;
}

function ticketPayloads(booking, trip, passenger) {
  if (!booking?.bookingCode || !trip) return null;
  const accountName = `${passenger?.firstName || ''} ${passenger?.lastName || ''}`.trim();
  const records = booking.passengerTickets?.length
    ? booking.passengerTickets
    : [{
      fullName: accountName,
      seatNumbers: booking.selectedSeats,
      ticketToken: booking.qrCode,
      checkedInAt: booking.checkedInAt
    }];
  return records.map(ticket => ({
    ticketId: ticket._id ? String(ticket._id) : String(booking._id),
    ticketToken: ticket.ticketToken || booking.qrCode,
    bookingId: booking.bookingCode,
    qrCode: ticket.ticketToken || booking.qrCode,
    passengerName: ticket.fullName || accountName,
    nationalId: ticket.nationalId || null,
    tripId: trip._id,
    from: trip.departureCity,
    to: trip.destinationCity,
    departureTerminal: trip.departureTerminal,
    destinationTerminal: trip.destinationTerminal,
    departureTime: trip.departureTime,
    estimatedArrivalTime: trip.estimatedArrivalTime,
    seatNumbers: ticket.seatNumbers?.length ? ticket.seatNumbers : booking.selectedSeats,
    checkedInAt: ticket.checkedInAt || null,
    status: ticket.checkedInAt ? 'checked_in' : booking.bookingStatus
  }));
}

function getEthiopianDateRange(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  const [year, month, day] = date.split('-').map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year
    || calendarDate.getUTCMonth() !== month - 1
    || calendarDate.getUTCDate() !== day
  ) return null;

  const start = new Date(`${date}T00:00:00.000+03:00`);
  return {
    start,
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000)
  };
}

const getEligibleIntercityVehicle = async (vehicleId) => {
  if (!mongoose.isValidObjectId(vehicleId)) {
    throw Object.assign(new Error('Select a valid registered vehicle'), { statusCode: 400 });
  }
  const vehicle = await Vehicle.findById(vehicleId);
  if (!vehicle || !vehicle.isActive || vehicle.status === 'inactive') {
    throw Object.assign(new Error('Active vehicle not found'), { statusCode: 400 });
  }
  const category = await getVehicleCategory(vehicle.vehicleType);
  if (!supportsRideType(category, 'intercity')) {
    throw Object.assign(new Error('The selected vehicle category is not enabled for intercity trips'), { statusCode: 400 });
  }
  return { vehicle, category };
};

const quoteIntercityTrip = async (req, res) => {
  const { vehicle, ...tripDetails } = req.body;
  const { vehicle: vehicleDoc } = await getEligibleIntercityVehicle(vehicle);
  const quote = await calculateScheduledIntercityFare({
    ...tripDetails,
    vehicleType: vehicleDoc.vehicleType
  });
  res.json({
    ...quote,
    pricingConfigured: Boolean(quote.farePricing.pricingConfig)
  });
};

exports.createScheduledTrip = asyncHandler(async (req, res) => {
  const {
    vehicle, driver, departureCity = 'Dire Dawa', destinationCity,
    departureTerminal, destinationTerminal, departureDate, departureTime,
    estimatedArrivalTime, farePerSeat, fareOverrideEnabled = false, baggagePolicy,
    holdDurationMinutes = 60
  } = req.body;

  if (!destinationCity) {
    return res.status(400).json({ error: 'Destination city is required' });
  }
  const { vehicle: vehicleDoc, category } = await getEligibleIntercityVehicle(vehicle);
  const departure = departureTime ? new Date(departureTime) : new Date(departureDate);
  if (!departureDate && !departureTime || Number.isNaN(departure.getTime())) {
    return res.status(400).json({ error: 'Valid departure date/time is required' });
  }
  if (departure <= new Date()) {
    return res.status(400).json({ error: 'Departure date/time must be in the future' });
  }
  if (estimatedArrivalTime) {
    const arrival = new Date(estimatedArrivalTime);
    if (Number.isNaN(arrival.getTime()) || arrival <= departure) {
      return res.status(400).json({ error: 'Estimated arrival must be after departure' });
    }
  }
  if (vehicleDoc.capacity > Number(category.capacity.passengers)) {
    return res.status(400).json({ error: `Vehicle capacity cannot exceed ${category.capacity.passengers} seats for this category` });
  }
  const fare = await calculateScheduledIntercityFare({
    departureCity,
    destinationCity,
    departureTime: departure,
    estimatedArrivalTime,
    vehicleType: vehicleDoc.vehicleType,
    fareOverrideEnabled,
    farePerSeat
  });

  let tripDriver = driver || null;
  if (!tripDriver && vehicleDoc.driver) {
    const vehicleDriver = await Driver.findById(vehicleDoc.driver).select('user');
    tripDriver = vehicleDriver?.user || null;
  }
  if (!tripDriver) {
    return res.status(400).json({ error: 'A registered and approved driver must be assigned to the trip' });
  }
  const approvedDriver = await Driver.findOne({
    user: tripDriver,
    verificationStatus: 'approved',
    isSuspended: { $ne: true },
    isBanned: { $ne: true }
  });
  if (!approvedDriver) {
    return res.status(400).json({ error: 'Only approved drivers can operate trips' });
  }
  if (vehicleDoc.driver && String(vehicleDoc.driver) !== String(approvedDriver._id)) {
    return res.status(400).json({ error: 'The selected driver must be assigned to the selected vehicle' });
  }
  if (approvedDriver.currentTrip) {
    return res.status(409).json({ error: 'The selected driver is currently assigned to an active ride' });
  }
  const proposedEndTime = getProposedTripEndTime({
    departureTime: departure,
    estimatedArrivalTime,
    durationMinutes: fare.farePricing?.durationMinutes
  });
  if (!proposedEndTime) {
    return res.status(400).json({ error: 'An estimated arrival time is required when the route duration is unavailable' });
  }
  const scheduleConflict = await findIntercityScheduleConflict({
    driverUserId: tripDriver,
    startTime: departure,
    endTime: proposedEndTime
  });
  if (scheduleConflict) {
    return res.status(409).json({ error: 'The selected driver is already assigned to an overlapping trip' });
  }
  if (!vehicleDoc.driver) {
    vehicleDoc.driver = approvedDriver._id;
    await vehicleDoc.save();
  }

  const trip = await VehicleTrip.create({
    vehicle: vehicleDoc._id,
    driver: tripDriver,
    rideType: 'intercity',
    vehicleType: vehicleDoc.vehicleType,
    departureCity,
    destinationCity,
    departureTerminal,
    destinationTerminal,
    departureDate: departure,
    departureTime: departure,
    estimatedArrivalTime: estimatedArrivalTime ? new Date(estimatedArrivalTime) : null,
    farePerSeat: fare.farePerSeat,
    farePricing: fare.farePricing,
    baggagePolicy,
    holdDurationMinutes: Math.min(120, Math.max(1, Number(holdDurationMinutes) || 60)),
    capacity: vehicleDoc.capacity,
    seats: makeSeatLayout(vehicleDoc.capacity),
    status: 'scheduled'
  });
  res.status(201).json({ trip });
});

exports.quoteScheduledTripFare = asyncHandler(quoteIntercityTrip);

exports.listScheduledTrips = asyncHandler(async (req, res) => {
  const { departureCity, destinationCity, date, status } = req.query;
  const query = {
    rideType: 'intercity',
    status: { $in: ['scheduled', 'boarding'] },
    departureTime: { $gt: new Date() }
  };
  if (departureCity) query.departureCity = departureCity;
  if (destinationCity) query.destinationCity = destinationCity;
  if (status === 'all' && req.user.role === 'admin') {
    query.status = { $in: ['scheduled', 'boarding', 'in_progress', 'completed', 'cancelled'] };
    delete query.departureTime;
  } else if (status && req.user.role === 'admin') {
    query.status = status;
    delete query.departureTime;
  }
  if (date) {
    const dateRange = getEthiopianDateRange(date);
    if (!dateRange) return res.status(400).json({ error: 'Travel date must use YYYY-MM-DD format' });
    const start = req.user.role === 'admin'
      ? dateRange.start
      : new Date(Math.max(dateRange.start.getTime(), Date.now()));
    query.departureTime = { $gte: start, $lt: dateRange.end };
  }
  const trips = await VehicleTrip.find(query)
    .populate('vehicle', 'plateNumber make model year color capacity vehicleType photos vehiclePhoto isActive status')
    .populate('driver', 'firstName lastName profilePhoto averageRating totalRatings')
    .sort({ departureTime: 1 });
  let visibleTrips = trips;
  if (req.user.role !== 'admin') {
    const currentTime = new Date();
    const activeTrips = trips.filter(trip => {
      const vehicle = trip.vehicle;
      const availableSeats = trip.seats.filter(seat => (
        seat.status === 'available'
        || (seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= currentTime)
      )).length;
      return vehicle
        && vehicle.isActive !== false
        && vehicle.status !== 'inactive'
        && trip.driver
        && availableSeats > 0;
    });
    const driverUserIds = [...new Set(activeTrips.map(trip => String(trip.driver._id)))];
    const approvedDrivers = driverUserIds.length
      ? await Driver.find({
        user: { $in: driverUserIds },
        verificationStatus: 'approved',
        isSuspended: { $ne: true },
        isBanned: { $ne: true }
      }).select('user').lean()
      : [];
    const approvedDriverIds = new Set(approvedDrivers.map(driver => String(driver.user)));
    visibleTrips = activeTrips.filter(trip => approvedDriverIds.has(String(trip.driver._id)));
  }
  const driverIds = [...new Set(visibleTrips.map(trip => trip.driver?._id).filter(Boolean).map(String))];
  const [driverRatingStats, driverReviews] = driverIds.length
    ? await Promise.all([
      Rating.aggregate([
        { $match: { ratee: { $in: driverIds.map(id => new mongoose.Types.ObjectId(id)) } } },
        { $group: { _id: '$ratee', averageRating: { $avg: '$rating' }, totalRatings: { $sum: 1 } } }
      ]),
      Rating.aggregate([
        {
          $match: {
            ratee: { $in: driverIds.map(id => new mongoose.Types.ObjectId(id)) },
            comment: { $type: 'string', $regex: /\S/ }
          }
        },
        {
          $group: {
            _id: '$ratee',
            reviews: {
              $topN: {
                output: { rating: '$rating', comment: '$comment', createdAt: '$createdAt' },
                sortBy: { createdAt: -1 },
                n: 3
              }
            }
          }
        }
      ])
    ])
    : [[], []];
  const ratingsByDriver = new Map(driverRatingStats.map(stats => [String(stats._id), stats]));
  const reviewsByDriver = new Map(driverReviews.map(({ _id, reviews }) => [String(_id), reviews]));
  res.json({
    trips: visibleTrips.map(trip => {
      const doc = trip.toObject();
      const driverKey = String(doc.driver?._id);
      const ratingStats = ratingsByDriver.get(driverKey);
      if (doc.driver) {
        doc.driver.averageRating = ratingStats
          ? Math.round(ratingStats.averageRating * 10) / 10
          : Number(doc.driver.averageRating) || 0;
        doc.driver.totalRatings = ratingStats?.totalRatings || Number(doc.driver.totalRatings) || 0;
        doc.driver.recentReviews = reviewsByDriver.get(driverKey) || [];
      }
      const now = new Date();
      const availableSeats = doc.seats.filter(seat => (
        seat.status === 'available'
        || (seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now)
      )).length;
      return {
        ...doc,
        availableSeats,
        seats: doc.seats.map(seat => ({
          seatId: seat.seatId,
          status: seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now
            ? 'available'
            : seat.status
        }))
      };
    })
  });
});

exports.listMyBookings = asyncHandler(async (req, res) => {
  const bookings = await RideRequest.find({
    passenger: req.user._id,
    rideType: 'intercity',
    vehicleTrip: { $ne: null },
    passengerHistoryHiddenAt: null
  })
    .populate('vehicleTrip', 'departureCity destinationCity departureTerminal destinationTerminal departureTime estimatedArrivalTime vehicleType farePerSeat status capacity seats holdDurationMinutes')
    .populate('passenger', 'firstName lastName nationalId')
    .sort({ createdAt: -1 })
    .limit(100);
  const now = new Date();
  res.json({
    bookings: bookings.map(booking => {
      const trip = booking.vehicleTrip?.toObject();
      if (trip) {
        trip.seats = trip.seats.map(seat => ({
          seatId: seat.seatId,
          status: seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now
            ? 'available'
            : seat.status
        }));
      }
      return {
        _id: booking._id,
        bookingStatus: booking.bookingStatus,
        paymentStatus: booking.paymentStatus,
        refundStatus: booking.refundStatus,
        refundAmount: booking.refundAmount,
        bookingCode: booking.bookingCode,
        qrCode: booking.qrCode,
        selectedSeats: booking.selectedSeats,
        passengerTickets: (booking.passengerTickets || []).map(ticket => ({
          _id: ticket._id,
          fullName: ticket.fullName,
          nationalId: ticket.nationalId,
          seatNumbers: ticket.seatNumbers,
          isBooker: ticket.isBooker,
          ticketToken: ticket.ticketToken,
          checkedInAt: ticket.checkedInAt
        })),
        estimatedFare: booking.estimatedFare,
        passenger: booking.passenger,
        holdExpiresAt: booking.holdExpiresAt,
        trip,
        createdAt: booking.createdAt
      };
    })
  });
});

exports.hideMyBookingHistory = asyncHandler(async (req, res) => {
  const bookingIds = Array.isArray(req.body.bookingIds)
    ? [...new Set(req.body.bookingIds.map(id => String(id)))]
    : [];
  if (!bookingIds.length || bookingIds.length > 100 || bookingIds.some(id => !mongoose.isValidObjectId(id))) {
    return res.status(400).json({ error: 'Provide between 1 and 100 valid booking IDs' });
  }

  const bookings = await RideRequest.find({
    _id: { $in: bookingIds },
    passenger: req.user._id,
    rideType: 'intercity',
    vehicleTrip: { $ne: null },
    passengerHistoryHiddenAt: null
  }).populate('vehicleTrip', 'status');

  if (bookings.length !== bookingIds.length) {
    return res.status(404).json({ error: 'One or more bookings were not found' });
  }

  const canHide = bookings.every(booking => (
    booking.refundStatus !== 'pending'
    && (
      ['expired', 'cancelled', 'refunded'].includes(booking.bookingStatus)
      || ['completed', 'cancelled'].includes(booking.vehicleTrip?.status)
    )
  ));
  if (!canHide) {
    return res.status(409).json({ error: 'Only completed, cancelled, or expired bookings can be hidden' });
  }

  const result = await RideRequest.updateMany(
    { _id: { $in: bookingIds }, passenger: req.user._id, passengerHistoryHiddenAt: null },
    { $set: { passengerHistoryHiddenAt: new Date() } }
  );
  res.json({ hiddenCount: result.modifiedCount ?? result.nModified ?? 0 });
});

exports.listAdminBookings = asyncHandler(async (req, res) => {
  const bookings = await RideRequest.find({
    rideType: 'intercity',
    vehicleTrip: { $ne: null }
  })
    .select('-passengerTickets.nationalId -passengerTickets.ticketToken')
    .populate('passenger', 'firstName lastName phoneNumber')
    .populate('vehicleTrip', 'departureCity destinationCity departureTime status')
    .populate('paymentId', 'status method amount refundedAmount')
    .sort({ createdAt: -1 })
    .limit(500);
  res.json({ bookings });
});

exports.updateScheduledTrip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) return res.status(400).json({ error: 'Invalid trip ID' });
  const trip = await VehicleTrip.findById(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    return res.status(409).json({ error: 'Only scheduled or boarding trips can be updated' });
  }
  if (trip.seats.some(seat => ['reserved', 'booked', 'occupied'].includes(seat.status))) {
    return res.status(409).json({ error: 'Trips with reserved or confirmed passengers cannot be rescheduled' });
  }
  const { vehicle: vehicleDoc, category } = await getEligibleIntercityVehicle(req.body.vehicle || trip.vehicle);
  if (vehicleDoc.capacity > Number(category.capacity.passengers)) {
    return res.status(400).json({ error: `Vehicle capacity cannot exceed ${category.capacity.passengers} seats for this category` });
  }
  let tripDriver = req.body.driver || null;
  if (!tripDriver && vehicleDoc.driver) {
    const vehicleDriver = await Driver.findById(vehicleDoc.driver).select('user');
    tripDriver = vehicleDriver?.user || null;
  }
  if (!tripDriver || !mongoose.isValidObjectId(tripDriver)) {
    return res.status(400).json({ error: 'A registered and approved driver must be assigned to the trip' });
  }
  const approvedDriver = await Driver.findOne({
    user: tripDriver,
    verificationStatus: 'approved',
    isSuspended: { $ne: true },
    isBanned: { $ne: true }
  });
  if (!approvedDriver) {
    return res.status(400).json({ error: 'Only approved drivers can operate trips' });
  }
  if (vehicleDoc.driver && String(vehicleDoc.driver) !== String(approvedDriver._id)) {
    return res.status(400).json({ error: 'The selected driver must be assigned to the selected vehicle' });
  }
  if (approvedDriver.currentTrip) {
    return res.status(409).json({ error: 'The selected driver is currently assigned to an active ride' });
  }
  const editableFields = [
    'departureCity',
    'destinationCity',
    'departureTerminal',
    'destinationTerminal',
    'departureTime',
    'estimatedArrivalTime',
    'baggagePolicy',
    'holdDurationMinutes'
  ];
  for (const field of editableFields) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) trip[field] = req.body[field];
  }
  if (!String(trip.departureCity || '').trim() || !String(trip.destinationCity || '').trim()) {
    return res.status(400).json({ error: 'Departure and destination cities are required' });
  }
  trip.holdDurationMinutes = Math.min(120, Math.max(1, Number(trip.holdDurationMinutes) || 60));
  const updatedDeparture = new Date(trip.departureTime);
  if (Number.isNaN(updatedDeparture.getTime()) || updatedDeparture <= new Date()) {
    return res.status(400).json({ error: 'Departure time must be in the future' });
  }
  if (trip.estimatedArrivalTime) {
    const updatedArrival = new Date(trip.estimatedArrivalTime);
    if (Number.isNaN(updatedArrival.getTime()) || updatedArrival <= updatedDeparture) {
      return res.status(400).json({ error: 'Estimated arrival must be after departure' });
    }
  }
  const fareOverrideEnabled = Object.prototype.hasOwnProperty.call(req.body, 'fareOverrideEnabled')
    ? req.body.fareOverrideEnabled === true || req.body.fareOverrideEnabled === 'true'
    : trip.farePricing?.source !== 'tariff';
  const fare = await calculateScheduledIntercityFare({
    departureCity: trip.departureCity,
    destinationCity: trip.destinationCity,
    departureTime: trip.departureTime,
    estimatedArrivalTime: trip.estimatedArrivalTime,
    vehicleType: vehicleDoc.vehicleType,
    fareOverrideEnabled,
    farePerSeat: req.body.farePerSeat ?? trip.farePerSeat
  });
  const proposedEndTime = getProposedTripEndTime({
    departureTime: trip.departureTime,
    estimatedArrivalTime: trip.estimatedArrivalTime,
    durationMinutes: fare.farePricing?.durationMinutes
  });
  if (!proposedEndTime) {
    return res.status(400).json({ error: 'An estimated arrival time is required when the route duration is unavailable' });
  }
  const scheduleConflict = await findIntercityScheduleConflict({
    driverUserId: tripDriver,
    startTime: trip.departureTime,
    endTime: proposedEndTime,
    excludeTripId: trip._id
  });
  if (scheduleConflict) {
    return res.status(409).json({ error: 'The selected driver is already assigned to an overlapping trip' });
  }
  if (!vehicleDoc.driver) {
    vehicleDoc.driver = approvedDriver._id;
    await vehicleDoc.save();
  }
  trip.vehicle = vehicleDoc._id;
  trip.driver = tripDriver;
  trip.vehicleType = vehicleDoc.vehicleType;
  if (trip.capacity !== vehicleDoc.capacity) {
    trip.seats = makeSeatLayout(vehicleDoc.capacity);
  }
  trip.capacity = vehicleDoc.capacity;
  trip.farePerSeat = fare.farePerSeat;
  trip.farePricing = fare.farePricing;
  await trip.save();
  res.json({ trip });
});

exports.deleteScheduledTrip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) {
    return res.status(400).json({ error: 'Invalid trip ID' });
  }

  const session = await mongoose.startSession();
  let deletedTrip;
  try {
    await session.withTransaction(async () => {
      const trip = await VehicleTrip.findOne({
        _id: req.params.tripId,
        rideType: 'intercity'
      }).session(session);
      if (!trip) throw Object.assign(new Error('Intercity trip not found'), { statusCode: 404 });
      if (trip.status !== 'scheduled' || trip.departureTime <= new Date()) {
        throw Object.assign(new Error('Only future scheduled trips can be deleted'), { statusCode: 409 });
      }

      const hasUnavailableSeats = trip.seats.some(seat => seat.status !== 'available');
      if (hasUnavailableSeats || trip.passengers.length) {
        throw Object.assign(new Error('Trips with reserved, booked, or occupied seats cannot be deleted; cancel the trip instead'), { statusCode: 409 });
      }

      const bookingExists = await RideRequest.exists({ vehicleTrip: trip._id }).session(session);
      const paymentExists = await Payment.exists({ vehicleTrip: trip._id }).session(session);
      if (bookingExists || paymentExists) {
        throw Object.assign(new Error('Trips with booking or payment history cannot be deleted; cancel the trip instead'), { statusCode: 409 });
      }

      deletedTrip = await VehicleTrip.findOneAndDelete({
        _id: trip._id,
        rideType: 'intercity',
        status: 'scheduled',
        departureTime: { $gt: new Date() },
        passengers: { $size: 0 },
        seats: { $not: { $elemMatch: { status: { $ne: 'available' } } } }
      }).session(session);
      if (!deletedTrip) {
        throw Object.assign(new Error('Trip changed while deleting. Refresh the schedule and try again.'), { statusCode: 409 });
      }
    });
  } finally {
    await session.endSession();
  }

  res.json({ message: 'Intercity trip deleted', tripId: deletedTrip._id });
});

exports.reserveSeats = asyncHandler(async (req, res) => {
  const { seatIds, passengers } = req.body;
  if (!Array.isArray(seatIds) || !seatIds.length) {
    return res.status(400).json({ error: 'Select at least one seat' });
  }
  if (new Set(seatIds).size !== seatIds.length) {
    return res.status(400).json({ error: 'Each selected seat must be unique' });
  }
  if (!mongoose.isValidObjectId(req.params.tripId)) {
    return res.status(400).json({ error: 'Invalid trip ID' });
  }
  let trip = await releaseExpiredHolds(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    return res.status(409).json({ error: 'This trip is not available for booking' });
  }

  const holdExpiresAt = new Date(Date.now() + trip.holdDurationMinutes * 60 * 1000);
  const seatSet = new Set(trip.seats.map(seat => seat.seatId));
  if (seatIds.some(seatId => !seatSet.has(seatId))) {
    return res.status(400).json({ error: 'One or more selected seats do not exist on this vehicle' });
  }
  if (!Array.isArray(passengers) || passengers.length < 1 || passengers.length > seatIds.length) {
    return res.status(400).json({ error: 'Enter the details for each passenger traveling' });
  }
  const passengerTickets = [];
  for (const passenger of passengers) {
    const fullName = typeof passenger?.fullName === 'string' ? passenger.fullName.trim() : '';
    const nationalId = typeof passenger?.nationalId === 'string' ? passenger.nationalId.trim() : '';
    const assignedSeats = Array.isArray(passenger?.seatNumbers)
      ? passenger.seatNumbers.map(seatId => String(seatId))
      : [];
    if (!fullName || fullName.length > 100 || !/^\d{16}$/.test(nationalId)) {
      return res.status(400).json({ error: 'Each passenger needs a name and a 16-digit National ID' });
    }
    if (!assignedSeats.length || assignedSeats.some(seatId => !seatIds.includes(seatId))) {
      return res.status(400).json({ error: 'Assign every selected seat to a passenger' });
    }
    passengerTickets.push({
      fullName,
      nationalId,
      seatNumbers: assignedSeats,
      isBooker: passenger.isBooker === true
    });
  }
  const allAssignedSeats = passengerTickets.flatMap(passenger => passenger.seatNumbers);
  if (
    allAssignedSeats.length !== seatIds.length
    || new Set(allAssignedSeats).size !== allAssignedSeats.length
    || seatIds.some(seatId => !allAssignedSeats.includes(seatId))
    || passengerTickets.filter(passenger => passenger.isBooker).length > 1
  ) {
    return res.status(400).json({ error: 'Assign each selected seat to exactly one passenger' });
  }
  const rideRequest = await RideRequest.create({
    passenger: req.user._id,
    rideType: 'intercity',
    pickupLocation: {
      address: trip.departureCity,
      coordinates: { type: 'Point', coordinates: [41.8508, 9.6009] }
    },
    dropoffLocation: {
      address: trip.destinationCity,
      coordinates: { type: 'Point', coordinates: [0, 0] }
    },
    estimatedFare: trip.farePerSeat * seatIds.length,
    passengersCount: passengerTickets.length,
    selectedSeats: seatIds,
    passengerTickets,
    vehicleTrip: trip._id,
    vehicle: trip.vehicle,
    vehicleType: trip.vehicleType,
    bookingStatus: 'reserved',
    holdExpiresAt,
    expiresAt: null
  });

  const allSeatsAvailable = seatIds.map(seatId => ({
    seats: { $elemMatch: { seatId, status: 'available' } }
  }));
  const updatedTrip = await VehicleTrip.findOneAndUpdate(
    {
      _id: trip._id,
      status: { $in: ['scheduled', 'boarding'] },
      $and: allSeatsAvailable
    },
    {
      $set: {
        'seats.$[seat].status': 'reserved',
        'seats.$[seat].passenger': req.user._id,
        'seats.$[seat].rideRequest': rideRequest._id,
        'seats.$[seat].holdExpiresAt': holdExpiresAt
      },
      $addToSet: { passengers: rideRequest._id }
    },
    {
      new: true,
      arrayFilters: [{ 'seat.seatId': { $in: seatIds }, 'seat.status': 'available' }]
    }
  );
  if (!updatedTrip) {
    await RideRequest.findByIdAndUpdate(rideRequest._id, { bookingStatus: 'expired', status: 'expired' });
    return res.status(409).json({ error: 'One or more selected seats are no longer available' });
  }
  emitIntercitySeatUpdate(updatedTrip);
  res.status(201).json({
    booking: {
      rideRequestId: rideRequest._id,
      vehicleTripId: trip._id,
      seatNumbers: seatIds,
      holdExpiresAt,
      amount: trip.farePerSeat * seatIds.length,
      status: 'reserved'
    }
  });
});

exports.confirmBooking = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.rideRequestId)) {
    return res.status(400).json({ error: 'Invalid booking ID' });
  }
  let rideRequest = await RideRequest.findOne({ _id: req.params.rideRequestId, passenger: req.user._id });
  if (!rideRequest) return res.status(404).json({ error: 'Booking not found' });
  if (['confirmed', 'checked_in'].includes(rideRequest.bookingStatus)) {
    const tickets = ticketPayloads(rideRequest, await VehicleTrip.findById(rideRequest.vehicleTrip), req.user) || [];
    return res.json({ ticket: tickets[0] || null, tickets });
  }
  if (rideRequest.holdExpiresAt && rideRequest.holdExpiresAt <= new Date()) {
    return res.status(410).json({ error: 'Seat hold has expired' });
  }
  const trip = await releaseExpiredHolds(rideRequest.vehicleTrip);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });

  const method = String(req.body.method || 'chapa').toLowerCase();
  if (!['chapa', 'wallet'].includes(method)) {
    return res.status(400).json({ error: 'Unsupported payment method' });
  }
  const assignedDriver = await Driver.findOne({ user: trip.driver }).select('_id');
  if (!assignedDriver) return res.status(409).json({ error: 'Assigned driver profile was not found' });

  const existingPayment = await Payment.findOne({ rideRequest: rideRequest._id });
  if (existingPayment?.status === 'completed') {
    rideRequest.paymentStatus = 'completed';
    await rideRequest.save();
    const settled = await confirmPaidBooking(rideRequest._id);
    if (settled?.holdExpired) {
      return res.status(409).json({ error: 'Payment completed after the seat hold expired; refund review is required', refundStatus: 'pending' });
    }
    const tickets = ticketPayloads(settled.booking, trip, req.user) || [];
    return res.json({ ticket: tickets[0] || null, tickets });
  }

  const paymentInitializationIsRecent = existingPayment?.createdAt
    && existingPayment.createdAt > new Date(Date.now() - 5 * 60 * 1000);
  if (existingPayment?.status === 'pending'
    || (existingPayment?.status === 'processing' && paymentInitializationIsRecent)) {
    const checkoutUrl = existingPayment.paymentGatewayResponse?.checkoutUrl;
    return res.status(202).json({
      paymentId: existingPayment._id,
      checkoutUrl: checkoutUrl || null,
      status: existingPayment.status,
      message: checkoutUrl ? 'Payment is waiting for completion' : 'Payment initialization is already in progress',
      holdExpiresAt: rideRequest.holdExpiresAt
    });
  }

  const now = new Date();
  const claimed = await RideRequest.findOneAndUpdate(
    {
      _id: rideRequest._id,
      passenger: req.user._id,
      bookingStatus: 'reserved',
      holdExpiresAt: { $gt: now },
      $or: [
        { paymentStatus: { $in: ['unpaid', 'failed'] } },
        { paymentStatus: 'processing', paymentProcessingAt: { $lt: new Date(now.getTime() - 5 * 60 * 1000) } }
      ]
    },
    { $set: { paymentStatus: 'processing', paymentProcessingAt: now } },
    { new: true }
  );
  if (!claimed) {
    rideRequest = await RideRequest.findById(rideRequest._id);
    if (rideRequest?.paymentStatus === 'pending') {
      const payment = await Payment.findOne({ rideRequest: rideRequest._id });
      return res.status(202).json({ paymentId: payment?._id, checkoutUrl: payment?.paymentGatewayResponse?.checkoutUrl || null, status: 'pending', holdExpiresAt: rideRequest.holdExpiresAt });
    }
    return res.status(409).json({ error: 'Booking payment is already being processed or the seat hold expired' });
  }

  let payment = existingPayment;
  const transactionId = `DIRS-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  if (payment) {
    payment.set({
      method,
      driver: assignedDriver._id,
      amount: rideRequest.estimatedFare,
      fareAmount: rideRequest.estimatedFare,
      status: 'processing',
      transactionId,
      paymentGatewayResponse: null,
      paidAt: null
    });
    await payment.save();
  } else {
    try {
      payment = await Payment.create({
        type: 'trip_payment',
        vehicleTrip: trip._id,
        rideRequest: rideRequest._id,
        passenger: req.user._id,
        driver: assignedDriver._id,
        amount: rideRequest.estimatedFare,
        fareAmount: rideRequest.estimatedFare,
        currency: 'ETB',
        method,
        status: 'processing',
        transactionId
      });
    } catch (error) {
      await RideRequest.updateOne({ _id: rideRequest._id, paymentStatus: 'processing' }, { $set: { paymentStatus: 'failed' } });
      if (error.code === 11000) return res.status(409).json({ error: 'A payment attempt already exists for this booking' });
      throw error;
    }
  }

  rideRequest.paymentId = payment._id;
  await rideRequest.save();

  if (method === 'wallet') {
    const debit = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $gte: rideRequest.estimatedFare } },
      { $inc: { walletBalance: -rideRequest.estimatedFare } },
      { new: true }
    );
    if (!debit) {
      payment.status = 'failed';
      await payment.save();
      rideRequest.paymentStatus = 'failed';
      await rideRequest.save();
      return res.status(400).json({ error: 'Insufficient wallet balance' });
    }
    payment.status = 'completed';
    payment.paidAt = new Date();
    await payment.save();
    rideRequest.paymentStatus = 'completed';
    rideRequest.paymentProcessingAt = null;
    await rideRequest.save();
    const settled = await confirmPaidBooking(rideRequest._id);
    if (settled?.holdExpired) {
      await User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: rideRequest.estimatedFare } });
      payment.status = 'refunded';
      payment.refundedAmount = rideRequest.estimatedFare;
      payment.refundedAt = new Date();
      await payment.save();
      return res.status(409).json({ error: 'Seat hold expired during payment; wallet payment was reversed' });
    }
    await notifyIntercityPaymentReceived({
      passengerId: rideRequest.passenger,
      driverId: trip.driver,
      tripId: trip._id,
      bookingCode: settled.booking.bookingCode,
      amount: rideRequest.estimatedFare
    });
    const tickets = ticketPayloads(settled.booking, trip, req.user) || [];
    return res.json({ ticket: tickets[0] || null, tickets });
  }

  if (method === 'chapa'
    && process.env.ALLOW_SIMULATED_PAYMENTS === 'true'
    && process.env.NODE_ENV !== 'production') {
    payment.status = 'completed';
    payment.paidAt = new Date();
    payment.paymentGatewayResponse = {
      simulated: true,
      paymentMethod: 'chapa',
      completedAt: new Date().toISOString()
    };
    await payment.save();
    rideRequest.paymentStatus = 'completed';
    rideRequest.paymentProcessingAt = null;
    await rideRequest.save();
    const settled = await confirmPaidBooking(rideRequest._id);
    if (settled?.holdExpired) {
      return res.status(409).json({
        error: 'Payment completed after the seat hold expired; refund review is required',
        refundStatus: 'pending',
        simulated: true
      });
    }
    await notifyIntercityPaymentReceived({
      passengerId: rideRequest.passenger,
      driverId: trip.driver,
      tripId: trip._id,
      bookingCode: settled.booking.bookingCode,
      amount: rideRequest.estimatedFare
    });
    const tickets = ticketPayloads(settled.booking, trip, req.user) || [];
    return res.json({
      ticket: tickets[0] || null,
      tickets,
      simulated: true
    });
  }

  if (!process.env.CHAPA_SECRET_KEY || !req.user.email) {
    payment.status = 'failed';
    payment.paymentGatewayResponse = { error: !process.env.CHAPA_SECRET_KEY ? 'Chapa is not configured' : 'Passenger email is required for Chapa checkout' };
    await payment.save();
    rideRequest.paymentStatus = 'failed';
    rideRequest.paymentProcessingAt = null;
    await rideRequest.save();
    return res.status(503).json({ error: payment.paymentGatewayResponse.error });
  }

  try {
    const backendBase = (process.env.BACKEND_URL || 'https://dirs-dire-dawa-intercity-ride-sharing.onrender.com').replace(/\/$/, '');
    const frontendBase = (process.env.FRONTEND_URL || 'https://dirs-dire-dawa-intercity-ride-shari-psi.vercel.app').replace(/\/$/, '');
    const response = await axios.post(
      'https://api.chapa.co/v1/transaction/initialize',
      {
        amount: rideRequest.estimatedFare.toString(),
        currency: 'ETB',
        email: req.user.email,
        first_name: req.user.firstName,
        last_name: req.user.lastName,
        phone_number: req.user.phoneNumber,
        tx_ref: transactionId,
        callback_url: `${backendBase}/api/payments/chapa/callback`,
        return_url: `${frontendBase}/passenger/intercity?booking=${rideRequest._id}`
      },
      { headers: { Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}`, 'Content-Type': 'application/json' } }
    );
    const checkoutUrl = response.data?.data?.checkout_url;
    if (!checkoutUrl) throw new Error('Chapa did not return a checkout URL');
    payment.status = 'pending';
    payment.paymentGatewayResponse = { checkoutUrl, paymentMethod: method };
    await payment.save();
    rideRequest.paymentStatus = 'pending';
    rideRequest.paymentProcessingAt = null;
    await rideRequest.save();
    res.status(202).json({
      paymentId: payment._id,
      checkoutUrl,
      bookingStatus: 'reserved',
      status: 'pending',
      holdExpiresAt: rideRequest.holdExpiresAt
    });
  } catch (error) {
    payment.status = 'failed';
    payment.paymentGatewayResponse = { error: error.response?.data?.message || error.message };
    await payment.save();
    rideRequest.paymentStatus = 'failed';
    rideRequest.paymentProcessingAt = null;
    await rideRequest.save();
    logger.error('Intercity Chapa payment initialization failed', { rideRequestId: rideRequest._id, message: error.message });
    res.status(502).json({ error: 'Unable to initialize Chapa checkout' });
  }
});

function extractTicketCode(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (!value || value.length > 2000) return null;
  if (value.startsWith('{')) {
    try {
      const payload = JSON.parse(value);
      return payload.ticketToken || payload.bookingCode || payload.code || null;
    } catch (error) {
      return null;
    }
  }
  try {
    const url = new URL(value);
    const ticketRoute = url.pathname.match(/\/ticket\/intercity\/([^/]+)\/?$/);
    if (ticketRoute) return ticketRoute[1];
  } catch (error) {
    // Raw ticket codes are also accepted.
  }
  return value;
}

async function loadIntercityTicketContext(req) {
  const rawCode = req.body.ticketToken || req.body.bookingCode || req.body.code || req.body.qrCode;
  const code = extractTicketCode(rawCode);
  if (typeof code !== 'string' || !code.trim()) {
    throw Object.assign(new Error('A valid passenger ticket code or QR payload is required'), { statusCode: 400 });
  }

  let booking = await RideRequest.findOne({ 'passengerTickets.ticketToken': code })
    .populate('passenger', 'firstName lastName nationalId');
  let passengerTicket = booking?.passengerTickets.find(ticket => ticket.ticketToken === code);
  const isLegacyTicket = !booking;
  if (!booking) {
    booking = await RideRequest.findOne({
      $or: [{ bookingCode: code }, { qrCode: code }]
    }).populate('passenger', 'firstName lastName nationalId');
    if (booking?.passengerTickets?.length) {
      throw Object.assign(new Error('Scan the individual passenger ticket, not the group booking code'), { statusCode: 409 });
    }
  }

  if (!booking || !['confirmed', 'checked_in'].includes(booking.bookingStatus) || booking.paymentStatus !== 'completed') {
    throw Object.assign(new Error('Invalid, unpaid, or expired ticket'), { statusCode: 404 });
  }
  const trip = await VehicleTrip.findById(booking.vehicleTrip);
  if (!trip) throw Object.assign(new Error('Trip not found'), { statusCode: 404 });
  if (req.body.tripId && String(req.body.tripId) !== String(trip._id)) {
    throw Object.assign(new Error('This ticket belongs to a different trip'), { statusCode: 409 });
  }
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    throw Object.assign(new Error('Ticket is no longer available for boarding'), { statusCode: 410 });
  }
  if (req.user.role === 'driver' && String(trip.driver) !== String(req.user._id)) {
    throw Object.assign(new Error('You are not assigned to this trip'), { statusCode: 403 });
  }
  const driverProfile = req.user.role === 'driver'
    ? await Driver.findOne({ user: req.user._id, verificationStatus: 'approved', isSuspended: { $ne: true }, isBanned: { $ne: true } })
    : null;
  if (req.user.role === 'driver' && !driverProfile) {
    throw Object.assign(new Error('Only approved active drivers can check in passengers'), { statusCode: 403 });
  }
  if (new Date(trip.departureTime).getTime() + 2 * 60 * 60 * 1000 < Date.now()) {
    throw Object.assign(new Error('Ticket boarding window has expired'), { statusCode: 410 });
  }

  const seatNumbers = passengerTicket?.seatNumbers?.length
    ? passengerTicket.seatNumbers
    : booking.selectedSeats;
  return {
    booking,
    trip,
    passengerTicket,
    isLegacyTicket,
    seatNumbers,
    checkedInAt: passengerTicket?.checkedInAt || (isLegacyTicket ? booking.checkedInAt : null)
  };
}

function ticketScanPayload(context) {
  const { booking, trip, passengerTicket, seatNumbers, checkedInAt } = context;
  return {
    bookingCode: booking.bookingCode,
    passengerName: passengerTicket?.fullName
      || `${booking.passenger?.firstName || ''} ${booking.passenger?.lastName || ''}`.trim(),
    nationalId: passengerTicket?.nationalId || booking.passenger?.nationalId || null,
    tripId: trip._id,
    from: trip.departureCity,
    to: trip.destinationCity,
    departureTime: trip.departureTime,
    seatNumbers,
    checkedInAt
  };
}

exports.getSharedPassengerTicket = asyncHandler(async (req, res) => {
  const token = String(req.params.ticketToken || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(404).json({ error: 'Passenger ticket not found' });
  }
  const booking = await RideRequest.findOne({
    'passengerTickets.ticketToken': token,
    bookingStatus: { $in: ['confirmed', 'checked_in'] },
    paymentStatus: 'completed'
  }).select('bookingCode bookingStatus vehicleTrip passengerTickets.fullName passengerTickets.seatNumbers passengerTickets.ticketToken passengerTickets.checkedInAt');
  const passengerTicket = booking?.passengerTickets.find(ticket => ticket.ticketToken === token);
  const trip = booking ? await VehicleTrip.findById(booking.vehicleTrip)
    .select('departureCity destinationCity departureTerminal destinationTerminal departureTime estimatedArrivalTime status') : null;
  if (!booking || !passengerTicket || !trip || ['cancelled', 'completed'].includes(trip.status)) {
    return res.status(404).json({ error: 'Passenger ticket not found or no longer active' });
  }
  res.json({
    ticket: {
      bookingId: booking.bookingCode,
      passengerName: passengerTicket.fullName,
      seatNumbers: passengerTicket.seatNumbers,
      from: trip.departureCity,
      to: trip.destinationCity,
      departureTerminal: trip.departureTerminal,
      destinationTerminal: trip.destinationTerminal,
      departureTime: trip.departureTime,
      estimatedArrivalTime: trip.estimatedArrivalTime,
      status: passengerTicket.checkedInAt ? 'checked_in' : booking.bookingStatus
    }
  });
});

exports.verifyTicket = asyncHandler(async (req, res) => {
  const context = await loadIntercityTicketContext(req);
  const ticket = ticketScanPayload(context);
  res.json({
    valid: true,
    checkedIn: Boolean(context.checkedInAt),
    ticket
  });
});

exports.checkInTicket = asyncHandler(async (req, res) => {
  const context = await loadIntercityTicketContext(req);
  if (context.checkedInAt) {
    return res.status(409).json({ error: 'This passenger ticket has already been checked in' });
  }

  const session = await mongoose.startSession();
  let checkedInAt;
  try {
    await session.withTransaction(async () => {
      checkedInAt = new Date();
      const booking = await RideRequest.findById(context.booking._id).session(session);
      const trip = await VehicleTrip.findById(context.trip._id).session(session);
      if (!booking || booking.paymentStatus !== 'completed'
        || !['confirmed', 'checked_in'].includes(booking.bookingStatus)
        || !trip || !['scheduled', 'boarding'].includes(trip.status)) {
        throw Object.assign(new Error('Booking or trip changed before check-in'), { statusCode: 409 });
      }

      let seatNumbers = booking.selectedSeats;
      if (context.isLegacyTicket) {
        if (booking.checkedInAt) throw Object.assign(new Error('This ticket has already been checked in'), { statusCode: 409 });
        booking.checkedInAt = checkedInAt;
        booking.bookingStatus = 'checked_in';
      } else {
        const passengerTicket = booking.passengerTickets.id(context.passengerTicket._id);
        if (!passengerTicket || passengerTicket.checkedInAt) {
          throw Object.assign(new Error('This passenger ticket has already been checked in'), { statusCode: 409 });
        }
        seatNumbers = passengerTicket.seatNumbers;
        passengerTicket.checkedInAt = checkedInAt;
        if (booking.passengerTickets.every(ticket => ticket.checkedInAt)) {
          booking.checkedInAt = checkedInAt;
          booking.bookingStatus = 'checked_in';
        }
      }
      await booking.save({ session });

      const seatConditions = seatNumbers.map(seatId => ({
        seats: { $elemMatch: { seatId, rideRequest: booking._id, status: 'booked' } }
      }));
      const updatedTrip = await VehicleTrip.findOneAndUpdate(
        { _id: trip._id, status: { $in: ['scheduled', 'boarding'] }, $and: seatConditions },
        {
          $set: {
            'seats.$[seat].status': 'occupied',
            'seats.$[seat].checkedInAt': checkedInAt,
            status: 'boarding'
          }
        },
        {
          new: true,
          session,
          arrayFilters: [{ 'seat.seatId': { $in: seatNumbers }, 'seat.rideRequest': booking._id, 'seat.status': 'booked' }]
        }
      );
      if (!updatedTrip) throw Object.assign(new Error('Reserved ticket seats are not available for check-in'), { statusCode: 409 });
    });
  } finally {
    await session.endSession();
  }

  emitIntercitySeatUpdate(await VehicleTrip.findById(context.trip._id));
  res.json({
    valid: true,
    checkedIn: true,
    ticket: { ...ticketScanPayload(context), checkedInAt }
  });
});

exports.cancelBooking = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.rideRequestId)) {
    return res.status(400).json({ error: 'Invalid booking ID' });
  }
  const rideRequest = await RideRequest.findOne({ _id: req.params.rideRequestId, passenger: req.user._id });
  if (!rideRequest) return res.status(404).json({ error: 'Booking not found' });
  if (!['reserved', 'confirmed'].includes(rideRequest.bookingStatus)) {
    return res.status(409).json({ error: 'Only active reserved or confirmed bookings can be cancelled' });
  }
  if (rideRequest.passengerTickets?.some(ticket => ticket.checkedInAt)) {
    return res.status(409).json({ error: 'A group booking cannot be cancelled after any passenger has checked in' });
  }
  const trip = await VehicleTrip.findById(rideRequest.vehicleTrip);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (new Date(trip.departureTime) <= new Date()) {
    return res.status(409).json({ error: 'Cancellation is not allowed after departure' });
  }
  let refundPercent = 0;
  const settings = await PlatformSettings.findOne({ isActive: true }).lean();
  const refundPolicy = settings?.refundPolicy;
  const payment = await Payment.findOne({
    rideRequest: rideRequest._id,
    status: { $in: ['completed', 'pending', 'processing'] }
  });
  if (payment?.status === 'processing') {
    return res.status(409).json({ error: 'Payment is still processing. Try cancellation again shortly.' });
  }
  if (payment?.status === 'pending') {
    if (!process.env.CHAPA_SECRET_KEY) {
      return res.status(503).json({ error: 'Chapa is not configured to cancel this checkout' });
    }
    try {
      await axios.put(
        `https://api.chapa.co/v1/transaction/cancel/${encodeURIComponent(payment.transactionId)}`,
        {},
        { headers: { Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}` } }
      );
    } catch (error) {
      logger.error('Failed to cancel pending Chapa checkout', { paymentId: payment._id, message: error.message });
      return res.status(502).json({ error: 'Unable to cancel the active payment checkout' });
    }
  }
  const paymentCompleted = payment?.status === 'completed';
  if (paymentCompleted && refundPolicy?.enabled !== false) {
    const hoursRemaining = (new Date(trip.departureTime).getTime() - Date.now()) / 3600000;
    refundPercent = hoursRemaining > 24
      ? Number(refundPolicy?.over24HoursPercent ?? 100)
      : Number(refundPolicy?.within24HoursPercent ?? 90);
  }
  const alreadyRefunded = Number(payment?.refundedAmount || 0);
  const remainingPaid = Math.max(0, Number(payment?.amount || 0) - alreadyRefunded);
  const refundAmount = Math.round(Math.min(remainingPaid, remainingPaid * refundPercent / 100) * 100) / 100;

  const session = await mongoose.startSession();
  let cancelledBooking;
  try {
    await session.withTransaction(async () => {
      cancelledBooking = await RideRequest.findOneAndUpdate(
        { _id: rideRequest._id, bookingStatus: { $in: ['reserved', 'confirmed'] }, checkedInAt: null },
        {
          $set: {
            bookingStatus: 'cancelled',
            status: 'cancelled',
            refundAmount,
            refundStatus: refundAmount > 0 ? 'pending' : 'processed',
            paymentStatus: payment?.status === 'pending'
              ? 'failed'
              : refundAmount > 0 ? 'refund_pending' : rideRequest.paymentStatus,
            cancelledBy: 'passenger',
            cancelledAt: new Date()
          }
        },
        { new: true, session }
      );
      if (!cancelledBooking) throw Object.assign(new Error('Booking changed or is already checked in'), { statusCode: 409 });
      const seatConditions = rideRequest.selectedSeats.map(seatId => ({
        seats: { $elemMatch: { seatId, rideRequest: rideRequest._id, status: { $in: ['reserved', 'booked'] } } }
      }));
      await VehicleTrip.updateOne(
        { _id: trip._id, $and: seatConditions },
        {
          $set: {
            'seats.$[seat].status': 'available',
            'seats.$[seat].passenger': null,
            'seats.$[seat].rideRequest': null,
            'seats.$[seat].holdExpiresAt': null,
            'seats.$[seat].bookingCode': null,
            'seats.$[seat].qrCode': null,
            'seats.$[seat].bookedAt': null,
            'seats.$[seat].checkedInAt': null
          },
          $pull: { passengers: rideRequest._id }
        },
        { session, arrayFilters: [{ 'seat.seatId': { $in: rideRequest.selectedSeats }, 'seat.rideRequest': rideRequest._id, 'seat.status': { $in: ['reserved', 'booked'] } }] }
      );
      if (paymentCompleted && refundAmount > 0 && payment.method === 'wallet') {
        await User.updateOne({ _id: req.user._id }, { $inc: { walletBalance: refundAmount } }, { session });
        const refundEntryId = new mongoose.Types.ObjectId();
        await Payment.updateOne(
          { _id: payment._id, status: 'completed', refundedAmount: alreadyRefunded },
          {
            $inc: { refundedAmount: refundAmount },
            $push: {
              refunds: {
                _id: refundEntryId,
                amount: refundAmount,
                reason: req.body.reason || 'Passenger cancellation',
                processedBy: req.user._id,
                createdAt: new Date(),
                method: 'wallet'
              }
            },
            $set: { refundReason: req.body.reason || 'Passenger cancellation', refundedAt: new Date(), status: refundAmount >= remainingPaid ? 'refunded' : 'completed' }
          },
          { session }
        );
        cancelledBooking.refundStatus = 'processed';
        cancelledBooking.paymentStatus = 'refunded';
        await cancelledBooking.save({ session });
      } else if (paymentCompleted && refundAmount > 0) {
        await Payment.updateOne(
          { _id: payment._id, status: 'completed' },
          { $set: { refundReason: req.body.reason || 'Passenger cancellation' } },
          { session }
        );
      }
      if (payment?.status === 'pending') {
        await Payment.updateOne({ _id: payment._id, status: 'pending' }, { $set: { status: 'failed' } }, { session });
      }
      if (paymentCompleted && (payment.method === 'wallet' || refundAmount === 0)) {
        const refundCreditedNow = payment.method === 'wallet' ? refundAmount : 0;
        const retainedAmount = Math.max(0, remainingPaid - refundCreditedNow);
        const escrowRelease = Math.min(remainingPaid, Number(trip.escrowAmount || 0));
        const remainingEscrow = Math.max(0, Number(trip.escrowAmount || 0) - escrowRelease);
        await VehicleTrip.updateOne(
          { _id: trip._id },
          {
            $inc: {
              totalCollected: -refundCreditedNow,
              escrowAmount: -Math.min(remainingPaid, Number(trip.escrowAmount || 0)),
              platformCommission: retainedAmount
            },
            $set: {
              escrowStatus: remainingEscrow > 0
                ? 'held'
                : refundCreditedNow >= remainingPaid && remainingPaid > 0 ? 'refunded' : 'released'
            }
          },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }
  emitIntercitySeatUpdate(await VehicleTrip.findById(trip._id));
  if (cancelledBooking.refundStatus === 'pending') {
    const admins = await User.find({ role: 'admin' }).select('_id');
    await Promise.all(admins.map(admin => createNotification(
      admin._id,
      'refund_pending',
      'Intercity refund pending',
      `A paid intercity booking was cancelled. Refund of ${refundAmount.toFixed(2)} ETB requires admin processing.`,
      {
        rideRequestId: cancelledBooking._id,
        vehicleTripId: trip._id,
        passengerId: req.user._id,
        refundAmount
      }
    )));
  }
  res.json({ bookingStatus: 'cancelled', refundAmount, refundPercent, refundStatus: cancelledBooking.refundStatus });
});

exports.startScheduledTrip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) return res.status(400).json({ error: 'Invalid trip ID' });
  const trip = await VehicleTrip.findById(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (req.user.role === 'driver' && String(trip.driver) !== String(req.user._id)) {
    return res.status(403).json({ error: 'You are not assigned to this trip' });
  }
  const assignedDriver = await Driver.findOne({ user: trip.driver }).select('currentTrip');
  if (assignedDriver?.currentTrip) {
    return res.status(409).json({ error: 'Finish the active ride before starting this scheduled trip' });
  }
  if (req.user.role === 'driver') {
    const driver = await Driver.findOne({ user: req.user._id, verificationStatus: 'approved', isSuspended: { $ne: true }, isBanned: { $ne: true } });
    if (!driver) return res.status(403).json({ error: 'Only approved active drivers can start trips' });
  }
  if (trip.status !== 'boarding') {
    return res.status(409).json({
      error: trip.status === 'scheduled'
        ? 'Scan and check in a passenger ticket before starting this trip'
        : `Trip cannot start while its status is ${trip.status}`
    });
  }
  const settings = await PlatformSettings.findOne({ isActive: true })
    .select('intercity.tripStartWindowMinutes')
    .lean();
  const configuredWindow = settings?.intercity?.tripStartWindowMinutes;
  const tripStartWindowMinutes = Number.isInteger(configuredWindow)
    && configuredWindow >= 0
    && configuredWindow <= 180
    ? configuredWindow
    : 30;
  const startCutoff = new Date(Date.now() + tripStartWindowMinutes * 60 * 1000);
  if (trip.departureTime > startCutoff) {
    const timingMessage = tripStartWindowMinutes === 0
      ? 'at or after its scheduled departure'
      : `${tripStartWindowMinutes} minutes before its scheduled departure`;
    return res.status(409).json({ error: `Trip can start ${timingMessage}` });
  }
  const updated = await VehicleTrip.findOneAndUpdate(
    { _id: trip._id, status: 'boarding', departureTime: { $lte: startCutoff } },
    { $set: { status: 'in_progress' } },
    { new: true }
  );
  if (!updated) return res.status(409).json({ error: 'Trip status changed. Refresh the trip and try again.' });
  emitIntercitySeatUpdate(updated);
  res.json({ trip: updated });
});

exports.completeTripAndPayout = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) return res.status(400).json({ error: 'Invalid trip ID' });
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const trip = await VehicleTrip.findById(req.params.tripId).session(session);
      if (!trip) throw Object.assign(new Error('Trip not found'), { statusCode: 404 });
      if (req.user.role === 'driver' && String(trip.driver) !== String(req.user._id)) {
        throw Object.assign(new Error('You are not assigned to this trip'), { statusCode: 403 });
      }
      if (trip.status !== 'in_progress') {
        throw Object.assign(new Error(`Trip must be in progress to complete; current status is ${trip.status}`), { statusCode: 409 });
      }
      const driver = await Driver.findOne({ user: trip.driver }).session(session);
      if (!driver) throw Object.assign(new Error('Assigned driver profile was not found'), { statusCode: 409 });
      const checkedInRequestIds = [...new Set(
        trip.seats.filter(seat => seat.status === 'occupied' && seat.rideRequest).map(seat => String(seat.rideRequest))
      )];
      const paidBookings = await RideRequest.find({
        vehicleTrip: trip._id,
        bookingStatus: { $in: ['confirmed', 'checked_in'] },
        paymentStatus: 'completed'
      }).select('_id').session(session);
      const paidRequestIds = paidBookings.map(booking => booking._id);
      const paidRequests = paidRequestIds.length
        ? await Payment.find({ rideRequest: { $in: paidRequestIds }, status: 'completed' }).session(session)
        : [];
      const commissionPercent = (await getPlatformCommissionRate(session)) * 100;
      let payoutBase = 0;
      let commissionAmount = 0;
      let driverAmount = 0;
      for (const payment of paidRequests) {
        const amount = Number(payment.amount || 0);
        const paymentCommission = Math.round(amount * commissionPercent) / 100;
        const paymentDriverAmount = Math.round((amount - paymentCommission) * 100) / 100;
        payment.driver = driver._id;
        payment.platformCommission = paymentCommission;
        payment.driverEarnings = paymentDriverAmount;
        await payment.save({ session });
        payoutBase += amount;
        commissionAmount += paymentCommission;
        driverAmount += paymentDriverAmount;
      }
      payoutBase = Math.round(payoutBase * 100) / 100;
      commissionAmount = Math.round(commissionAmount * 100) / 100;
      driverAmount = Math.round(driverAmount * 100) / 100;
      const updatedTrip = await VehicleTrip.findOneAndUpdate(
        { _id: trip._id, status: 'in_progress' },
        {
          $set: {
            status: 'completed',
            escrowStatus: Number(trip.escrowAmount || 0) > payoutBase ? 'held' : 'released',
            payoutStatus: driverAmount > 0 ? 'paid' : 'not_due',
            driverPayoutAmount: driverAmount,
            payoutSettledAt: driverAmount > 0 ? new Date() : null
          },
          $inc: { platformCommission: commissionAmount }
        },
        { new: true, session }
      );
      if (!updatedTrip) throw Object.assign(new Error('Trip status changed while completing'), { statusCode: 409 });
      driver.totalEarnings = Number(driver.totalEarnings || 0) + driverAmount;
      driver.availableBalance = Number(driver.availableBalance || 0) + driverAmount;
      driver.commissionPaid = Number(driver.commissionPaid || 0) + commissionAmount;
      driver.netEarnings = Number(driver.netEarnings || 0) + driverAmount;
      driver.completedTrips = Number(driver.completedTrips || 0) + 1;
      await driver.save({ session });
      result = {
        tripId: trip._id,
        driverUserId: driver.user,
        rideRequestIds: paidRequests.map(payment => payment.rideRequest),
        status: 'completed',
        boardedSeats: checkedInRequestIds.length,
        grossAmount: payoutBase,
        commissionAmount,
        driverAmount,
        payoutStatus: updatedTrip.payoutStatus
      };
    });
  } finally {
    await session.endSession();
  }
  try {
    const io = require('../../sockets/socketManager').getIO();
    if (io && result.driverUserId) io.to(`user_${result.driverUserId}`).emit('driver_earnings_updated');
  } catch (error) {
    logger.warn('Unable to broadcast intercity driver earnings update', { error: error.message });
  }
  await createNotification(
    result.driverUserId,
    'payment_received',
    'Intercity earnings credited',
    `${result.driverAmount.toFixed(2)} ETB has been credited to your DIRS wallet.`,
    { tripId: result.tripId, amount: result.driverAmount, commission: result.commissionAmount },
    'in_app'
  );
  const completedBookings = result.rideRequestIds.length
    ? await RideRequest.find({ _id: { $in: result.rideRequestIds } }).select('passenger')
    : [];
  await Promise.all(completedBookings.map(booking => createNotification(
    booking.passenger,
    'trip_completed',
    'Intercity trip completed',
    'Your intercity trip has been completed.',
    { tripId: result.tripId },
    'in_app'
  )));
  emitIntercitySeatUpdate(await VehicleTrip.findById(result.tripId));
  res.json(result);
});

exports.cancelScheduledTrip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) return res.status(400).json({ error: 'Invalid trip ID' });
  const reason = typeof req.body.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Trip cancelled by administrator';
  const trip = await VehicleTrip.findById(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (trip.status === 'cancelled') return res.json({ status: 'cancelled', alreadyCancelled: true, refundedAmount: 0 });
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    return res.status(409).json({ error: 'Only pre-departure trips can be cancelled' });
  }
  if (new Date(trip.departureTime) <= new Date()) {
    return res.status(409).json({ error: 'A trip cannot be cancelled after its departure time' });
  }
  if (trip.seats.some(seat => seat.status === 'occupied')) {
    return res.status(409).json({ error: 'A trip with passengers already checked in cannot be cancelled' });
  }

  const activeBookings = await RideRequest.find({
    vehicleTrip: trip._id,
    bookingStatus: { $in: ['reserved', 'confirmed'] }
  }).select('_id paymentStatus');
  if (activeBookings.some(booking => booking.paymentStatus === 'processing')) {
    return res.status(409).json({ error: 'A passenger payment is still processing. Retry trip cancellation shortly.' });
  }
  const activePayments = activeBookings.length
    ? await Payment.find({ rideRequest: { $in: activeBookings.map(booking => booking._id) } })
    : [];
  for (const payment of activePayments) {
    if (payment.status === 'processing') {
      return res.status(409).json({ error: 'A passenger payment is still processing. Retry trip cancellation shortly.' });
    }
    if (payment.status === 'pending') {
      if (!process.env.CHAPA_SECRET_KEY) {
        return res.status(503).json({ error: 'Chapa is not configured to cancel an active checkout' });
      }
      try {
        await axios.put(
          `https://api.chapa.co/v1/transaction/cancel/${encodeURIComponent(payment.transactionId)}`,
          {},
          { headers: { Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}` } }
        );
      } catch (error) {
        logger.error('Failed to cancel intercity Chapa checkout', { paymentId: payment._id, message: error.message });
        return res.status(502).json({ error: 'Unable to cancel an active passenger checkout' });
      }
    }
  }

  const session = await mongoose.startSession();
  let result;
  const notifications = [];
  try {
    await session.withTransaction(async () => {
      notifications.length = 0;
      const currentTrip = await VehicleTrip.findById(trip._id).session(session);
      if (!currentTrip || !['scheduled', 'boarding'].includes(currentTrip.status)
        || currentTrip.departureTime <= new Date()
        || currentTrip.seats.some(seat => seat.status === 'occupied')) {
        throw Object.assign(new Error('Trip status changed and it can no longer be safely cancelled'), { statusCode: 409 });
      }
      const bookings = await RideRequest.find({
        vehicleTrip: currentTrip._id,
        bookingStatus: { $in: ['reserved', 'confirmed'] }
      }).session(session);
      let totalRefunded = 0;
      let totalCollectedToReverse = 0;
      let escrowToRelease = 0;

      for (const booking of bookings) {
        if (booking.paymentStatus === 'processing') {
          throw Object.assign(new Error('A passenger payment is still processing. Retry trip cancellation shortly.'), { statusCode: 409 });
        }
        const payment = await Payment.findOne({ rideRequest: booking._id }).session(session);
        if (payment?.status === 'processing') {
          throw Object.assign(new Error('A passenger payment is still processing. Retry trip cancellation shortly.'), { statusCode: 409 });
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
                    reason,
                    processedBy: req.user._id,
                    createdAt: new Date(),
                    method: 'wallet'
                  }
                },
                $set: { status: 'refunded', refundReason: reason, refundedAt: new Date() }
              },
              { new: true, session }
            );
            if (!updatedPayment) throw Object.assign(new Error('Payment changed during trip cancellation'), { statusCode: 409 });
            await User.updateOne({ _id: booking.passenger }, { $inc: { walletBalance: refundAmount } }, { session });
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
        booking.refundStatus = refundAmount > 0 || ['completed', 'refunded'].includes(payment?.status) ? 'processed' : 'none';
        booking.cancellationReason = reason;
        booking.cancelledBy = 'admin';
        booking.cancelledAt = new Date();
        await booking.save({ session });
        notifications.push({ passengerId: booking.passenger, bookingId: booking._id, refundAmount });
      }

      for (const seat of currentTrip.seats) {
        if (['reserved', 'booked'].includes(seat.status)) {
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
      await currentTrip.save({ session });
      result = { status: 'cancelled', refundedAmount: Math.round(totalRefunded * 100) / 100, trip: currentTrip };
    });
  } finally {
    await session.endSession();
  }

  await Promise.all(notifications.map(({ passengerId, bookingId, refundAmount }) => createNotification(
    passengerId,
    'trip_cancelled',
    'Intercity trip cancelled',
    refundAmount > 0
      ? `Your trip was cancelled. ${refundAmount.toFixed(2)} ETB has been credited to your DIRS wallet.`
      : 'Your intercity trip was cancelled by the administrator.',
    { tripId: trip._id, bookingId, refundAmount },
    'in_app'
  )));
  await createNotification(
    trip.driver,
    'trip_cancelled',
    'Intercity trip cancelled',
    `Your assigned trip to ${trip.destinationCity} was cancelled by the administrator.`,
    { tripId: trip._id, reason },
    'in_app'
  );
  emitIntercitySeatUpdate(result.trip);
  res.json(result);
});

exports.getIntercityReport = asyncHandler(async (req, res) => {
  const [summary = {}] = await VehicleTrip.aggregate([
    { $match: { rideType: 'intercity' } },
    {
      $project: {
        status: 1,
        totalCollected: 1,
        platformCommission: 1,
        driverPayoutAmount: 1,
        payoutStatus: 1,
        capacity: 1,
        occupiedSeats: {
          $size: {
            $filter: {
              input: { $ifNull: ['$seats', []] },
              as: 'seat',
              cond: { $in: ['$$seat.status', ['booked', 'occupied']] }
            }
          }
        }
      }
    },
    {
      $group: {
        _id: null,
        totalTrips: { $sum: 1 },
        scheduledTrips: { $sum: { $cond: [{ $eq: ['$status', 'scheduled'] }, 1, 0] } },
        boardingTrips: { $sum: { $cond: [{ $eq: ['$status', 'boarding'] }, 1, 0] } },
        completedTrips: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
        cancelledTrips: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
        totalSeats: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 0, '$capacity'] } },
        occupiedSeats: { $sum: '$occupiedSeats' },
        collectedAmount: { $sum: '$totalCollected' },
        platformCommission: { $sum: '$platformCommission' },
        driverPayouts: { $sum: '$driverPayoutAmount' },
        pendingDriverPayouts: {
          $sum: { $cond: [{ $eq: ['$payoutStatus', 'pending'] }, '$driverPayoutAmount', 0] }
        }
      }
    }
  ]);
  res.json({
    ...summary,
    occupancyRate: summary.totalSeats
      ? Math.round((summary.occupiedSeats / summary.totalSeats) * 10000) / 100
      : 0
  });
});

exports.processIntercityRefund = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.rideRequestId)) return res.status(400).json({ error: 'Invalid booking ID' });
  const { reason } = req.body;
  const booking = await RideRequest.findById(req.params.rideRequestId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (!['cancelled', 'expired'].includes(booking.bookingStatus) || booking.refundStatus !== 'pending') {
    return res.status(409).json({ error: 'This booking has no pending refund to process' });
  }
  const payment = await Payment.findOne({ rideRequest: booking._id, status: 'completed' });
  if (!payment) return res.status(409).json({ error: 'No completed intercity payment was found' });
  const amount = Math.min(Number(booking.refundAmount || 0), Number(payment.amount) - Number(payment.refundedAmount || 0));
  if (!Number.isFinite(amount) || amount <= 0) return res.status(409).json({ error: 'No refundable amount remains' });
  if (typeof reason !== 'string' || !reason.trim()) return res.status(400).json({ error: 'Refund reason is required' });

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const refundEntryId = new mongoose.Types.ObjectId();
      const updatedPayment = await Payment.findOneAndUpdate(
        { _id: payment._id, status: 'completed', refundedAmount: Number(payment.refundedAmount || 0) },
        {
          $inc: { refundedAmount: amount },
          $push: {
            refunds: {
              _id: refundEntryId,
              amount,
              reason: reason.trim(),
              processedBy: req.user._id,
              createdAt: new Date(),
              method: 'wallet'
            }
          },
          $set: {
            status: amount >= Number(payment.amount) - Number(payment.refundedAmount || 0) ? 'refunded' : 'completed',
            refundReason: reason.trim(),
            refundedAt: new Date()
          }
        },
        { new: true, session }
      );
      if (!updatedPayment) throw Object.assign(new Error('Payment changed during refund processing'), { statusCode: 409 });
      await User.updateOne({ _id: booking.passenger }, { $inc: { walletBalance: amount } }, { session });
      const trip = await VehicleTrip.findById(booking.vehicleTrip).session(session);
      if (trip) {
        const remainingBeforeRefund = Math.max(0, Number(payment.amount || 0) - Number(payment.refundedAmount || 0));
        trip.totalCollected = Math.max(0, Number(trip.totalCollected || 0) - amount);
        trip.escrowAmount = Math.max(0, Number(trip.escrowAmount || 0) - Math.min(remainingBeforeRefund, Number(trip.escrowAmount || 0)));
        trip.platformCommission = Number(trip.platformCommission || 0)
          + Math.max(0, Number(payment.amount || 0) - Number(updatedPayment.refundedAmount || 0));
        if (trip.escrowAmount === 0) {
          const retainedAmount = Math.max(0, Number(payment.amount || 0) - Number(updatedPayment.refundedAmount || 0));
          trip.escrowStatus = trip.status === 'cancelled' || retainedAmount === 0 ? 'refunded' : 'released';
        } else {
          trip.escrowStatus = 'held';
        }
        await trip.save({ session });
      }
      const updatedBooking = await RideRequest.findOneAndUpdate(
        { _id: booking._id, refundStatus: 'pending' },
        { $set: { refundStatus: 'processed', paymentStatus: 'refunded' } },
        { new: true, session }
      );
      if (!updatedBooking) throw Object.assign(new Error('Booking refund status changed'), { statusCode: 409 });
    });
  } finally {
    await session.endSession();
  }
  await createNotification(
    booking.passenger,
    'refund_processed',
    'Intercity refund processed',
    `${amount.toFixed(2)} ETB has been credited to your DIRS wallet.`,
    { rideRequestId: booking._id, amount },
    'in_app'
  );
  res.json({ message: 'Refund credited to passenger DIRS wallet', amount, method: 'wallet' });
});
