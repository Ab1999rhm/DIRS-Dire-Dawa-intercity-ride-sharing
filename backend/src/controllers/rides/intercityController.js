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
const { cancelIntercityVehicleTrip } = require('../../services/intercityCancellationService');
const { emitIntercitySeatUpdate, releaseExpiredHolds } = require('../../services/intercitySeatService');
const { calculateScheduledIntercityFare } = require('../../services/scheduledIntercityPricingService');
const { getPlatformCommissionRate } = require('../../services/pricingService');
const { createNotification } = require('../../services/notificationService');
const { notifyIntercityPaymentReceived } = require('../../services/intercityPaymentNotificationService');
const Rating = require('../../models/Rating');

const escapeRegExp = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const cityAliasRegex = (value) => {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const withoutCountry = trimmed.replace(/,\s*ethiopia\s*$/i, '').trim();
  const base = withoutCountry.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (!base) return null;
  return new RegExp(`^${escapeRegExp(base)}(?:\\s*(?:\\([^)]*\\)|,\\s*ethiopia))?$`, 'i');
};
exports.cityAliasRegex = cityAliasRegex;
const { getVehicleCategory, supportsRideType } = require('../../services/vehicleCategoryService');
const {
  findIntercityScheduleConflict,
  formatScheduleConflictDetails,
  getProposedTripEndTime,
  withDriverScheduleLocks
} = require('../../services/intercityDriverScheduleService');
const {
  getSeatPosition,
  makeTripSeatLayout
} = require('../../services/intercitySeatLayoutService');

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

function getAddisAbabaDateKey(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = parts.reduce((result, { type, value }) => {
    result[type] = value;
    return result;
  }, {});
  return `${values.year}-${values.month}-${values.day}`;
}

const getEligibleIntercityVehicle = async (vehicleId) => {
  if (!mongoose.isValidObjectId(vehicleId)) {
    throw Object.assign(new Error('Select a valid registered vehicle'), { statusCode: 400 });
  }
  const vehicle = await Vehicle.findById(vehicleId);
  if (!vehicle || !vehicle.isActive || vehicle.status === 'inactive') {
    throw Object.assign(new Error('Active vehicle not found'), { statusCode: 400 });
  }
  if (
    vehicle.ownershipType === 'third_party_owned'
    && vehicle.ownerVerificationStatus !== 'verified'
  ) {
    throw Object.assign(new Error('The vehicle owner must be verified before this vehicle can be used'), { statusCode: 403 });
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

const parseScheduledDateTime = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value).trim();
  if (!raw) return null;
  // Treat naive datetime-local values (without timezone offset) as Africa/Addis_Ababa (+03:00)
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(raw)
    ? `${raw}+03:00`
    : raw;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

exports.createScheduledTrip = asyncHandler(async (req, res) => {
  const {
    vehicle, driver, departureCity = 'Dire Dawa', destinationCity,
    departureTerminal, destinationTerminal, departureDate, departureTime,
    estimatedArrivalTime, farePerSeat, fareOverrideEnabled = false, farePricingSnapshot, baggagePolicy,
    holdDurationMinutes = 15
  } = req.body;

  if (!destinationCity) {
    return res.status(400).json({ error: 'Destination city is required' });
  }
  const { vehicle: vehicleDoc, category } = await getEligibleIntercityVehicle(vehicle);
  if (!vehicleDoc.driver) {
    return res.status(400).json({ error: 'Assign this vehicle to an approved driver before scheduling a trip' });
  }
  const departure = departureTime ? parseScheduledDateTime(departureTime) : parseScheduledDateTime(departureDate);
  if ((!departureDate && !departureTime) || !departure) {
    return res.status(400).json({ error: 'Valid departure date/time is required' });
  }
  if (departure <= new Date()) {
    return res.status(400).json({ error: 'Departure date/time must be in the future' });
  }
  const parsedArrival = estimatedArrivalTime ? parseScheduledDateTime(estimatedArrivalTime) : null;
  if (estimatedArrivalTime) {
    if (!parsedArrival || parsedArrival <= departure) {
      return res.status(400).json({ error: 'Estimated arrival must be after departure' });
    }
  }
  if (vehicleDoc.capacity > Number(category.capacity.passengers)) {
    return res.status(400).json({ error: `Vehicle capacity cannot exceed ${category.capacity.passengers} seats for this category` });
  }
  const snapshotFare = Number(farePerSeat);
  const canSnapshotTariff = fareOverrideEnabled !== true
    && fareOverrideEnabled !== 'true'
    && farePricingSnapshot?.source === 'tariff'
    && Number.isFinite(snapshotFare)
    && snapshotFare > 0
    && Number(farePricingSnapshot.calculatedFarePerSeat) === snapshotFare;
  const fare = canSnapshotTariff
    ? {
      farePerSeat: snapshotFare,
      farePricing: farePricingSnapshot
    }
    : await calculateScheduledIntercityFare({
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
  const proposedEndTime = getProposedTripEndTime({
    departureTime: departure,
    estimatedArrivalTime: parsedArrival,
    durationMinutes: fare.farePricing?.durationMinutes
  });
  if (!proposedEndTime) {
    return res.status(400).json({ error: 'An estimated arrival time is required when the route duration is unavailable' });
  }
  const result = await withDriverScheduleLocks([tripDriver], async () => {
    const currentDriver = await Driver.findOne({
      user: tripDriver,
      verificationStatus: 'approved',
      isSuspended: { $ne: true },
      isBanned: { $ne: true }
    });
    if (!currentDriver) {
      return { status: 400, error: 'Only approved active drivers can operate trips' };
    }
    if (vehicleDoc.driver && String(vehicleDoc.driver) !== String(currentDriver._id)) {
      return { status: 400, error: 'The selected driver must be assigned to the selected vehicle' };
    }
    if (currentDriver.currentTrip) {
      return { status: 409, error: 'The selected driver is currently assigned to an active ride' };
    }
    const scheduleConflict = await findIntercityScheduleConflict({
      driverUserId: tripDriver,
      vehicleId: vehicleDoc._id,
      startTime: departure,
      endTime: proposedEndTime
    });
    if (scheduleConflict) {
      const sameVehicle = String(scheduleConflict.vehicle) === String(vehicleDoc._id);
      const sameDriver = String(scheduleConflict.driver) === String(tripDriver);
      const details = formatScheduleConflictDetails(scheduleConflict);
      const message = scheduleConflict.status === 'in_progress'
        ? (sameVehicle && !sameDriver
          ? `The selected vehicle is currently on an active trip${details}`
          : sameDriver && !sameVehicle
            ? `The selected driver is currently on an active trip${details}`
            : `The selected driver and vehicle are currently on an active trip${details}`)
        : (sameVehicle && !sameDriver
          ? `The selected vehicle is already assigned to an overlapping trip${details}`
          : `The selected driver or vehicle is already assigned to an overlapping trip${details}`);
      return { status: 409, error: message };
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
      estimatedArrivalTime: parsedArrival,
      farePerSeat: fare.farePerSeat,
      farePricing: fare.farePricing,
      baggagePolicy,
      holdDurationMinutes: Math.min(120, Math.max(1, Number(holdDurationMinutes) || 15)),
      capacity: vehicleDoc.capacity,
      seats: makeTripSeatLayout(vehicleDoc.capacity, vehicleDoc.seatLayout),
      status: 'scheduled'
    });
    return { trip };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json({ trip: result.trip });
});

exports.quoteScheduledTripFare = asyncHandler(quoteIntercityTrip);

exports.listScheduledTrips = asyncHandler(async (req, res) => {
  const { departureCity, destinationCity, date, status } = req.query;
  const query = {
    rideType: 'intercity',
    status: { $in: ['scheduled', 'boarding'] },
    departureTime: { $gt: new Date() }
  };
  if (departureCity) {
    const departureAlias = cityAliasRegex(departureCity);
    query.departureCity = departureAlias || departureCity;
  }
  if (destinationCity) {
    const destinationAlias = cityAliasRegex(destinationCity);
    query.destinationCity = destinationAlias || destinationCity;
  }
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
    .populate('vehicle', 'plateNumber make model year color capacity vehicleType photos vehiclePhoto isActive status ownershipType ownerVerificationStatus')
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
        && (vehicle.ownershipType !== 'third_party_owned' || vehicle.ownerVerificationStatus === 'verified')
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
          ...getSeatPosition(seat),
          status: seat.status === 'reserved' && seat.holdExpiresAt && seat.holdExpiresAt <= now
            ? 'available'
            : seat.status
        }))
      };
    })
  });
});

exports.listMyBookings = asyncHandler(async (req, res) => {
  const [bookings, settings] = await Promise.all([
    RideRequest.find({
      passenger: req.user._id,
      rideType: 'intercity',
      vehicleTrip: { $ne: null },
      passengerHistoryHiddenAt: null
    })
      .populate('vehicleTrip', 'departureCity destinationCity departureTerminal destinationTerminal departureTime estimatedArrivalTime vehicleType farePerSeat status delayStatus capacity seats holdDurationMinutes')
      .populate('passenger', 'firstName lastName nationalId')
      .sort({ createdAt: -1 })
      .limit(100),
    PlatformSettings.findOne({ isActive: true }).select('intercity.departureGraceMinutes').lean()
  ]);
  const configuredGrace = settings?.intercity?.departureGraceMinutes;
  const departureGraceMinutes = Number.isInteger(configuredGrace) && configuredGrace >= 0 && configuredGrace <= 240
    ? configuredGrace
    : 30;
  const now = new Date();
  res.json({
    departureGraceMinutes,
    bookings: bookings.map(booking => {
      const trip = booking.vehicleTrip?.toObject();
      if (trip) {
        trip.seats = trip.seats.map(seat => ({
          seatId: seat.seatId,
          ...getSeatPosition(seat),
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
        departureGraceMinutes,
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
    .populate({
      path: 'vehicleTrip',
      select: 'departureCity destinationCity departureTime status driver',
      populate: { path: 'driver', select: 'firstName lastName averageRating' }
    })
    .populate('paymentId', 'status method amount refundedAmount')
    .sort({ createdAt: -1 })
    .limit(500);
  const driverIds = [...new Set(
    bookings.map(booking => booking.vehicleTrip?.driver?._id).filter(Boolean).map(String)
  )];
  const ratings = driverIds.length
    ? await Rating.aggregate([
      { $match: { ratee: { $in: driverIds.map(id => new mongoose.Types.ObjectId(id)) } } },
      { $group: { _id: '$ratee', averageRating: { $avg: '$rating' } } }
    ])
    : [];
  const ratingsByDriver = new Map(
    ratings.map(({ _id, averageRating }) => [String(_id), Number(averageRating.toFixed(1))])
  );
  res.json({
    bookings: bookings.map(booking => {
      const data = booking.toObject();
      const driver = data.vehicleTrip?.driver;
      const rating = ratingsByDriver.get(String(driver?._id)) ?? Number(driver?.averageRating);
      data.driverAverageRating = Number.isFinite(rating) && rating > 0 ? rating : null;
      return data;
    })
  });
});

exports.updateScheduledTrip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) return res.status(400).json({ error: 'Invalid trip ID' });
  const trip = await VehicleTrip.findById(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  const originalTripUpdatedAt = trip.updatedAt?.getTime();
  const originalDriverUserId = trip.driver;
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
  trip.holdDurationMinutes = Math.min(120, Math.max(1, Number(trip.holdDurationMinutes) || 15));
  const updatedDeparture = parseScheduledDateTime(trip.departureTime);
  if (!updatedDeparture || updatedDeparture <= new Date()) {
    return res.status(400).json({ error: 'Departure time must be in the future' });
  }
  trip.departureTime = updatedDeparture;
  trip.departureDate = updatedDeparture;
  if (trip.estimatedArrivalTime) {
    const updatedArrival = parseScheduledDateTime(trip.estimatedArrivalTime);
    if (!updatedArrival || updatedArrival <= updatedDeparture) {
      return res.status(400).json({ error: 'Estimated arrival must be after departure' });
    }
    trip.estimatedArrivalTime = updatedArrival;
  }
  const fareOverrideEnabled = Object.prototype.hasOwnProperty.call(req.body, 'fareOverrideEnabled')
    ? req.body.fareOverrideEnabled === true || req.body.fareOverrideEnabled === 'true'
    : trip.farePricing?.source !== 'tariff';
  const snapshotFare = Number(req.body.farePerSeat ?? trip.farePerSeat);
  const farePricingSnapshot = req.body.farePricingSnapshot;
  const canSnapshotTariff = !fareOverrideEnabled
    && farePricingSnapshot?.source === 'tariff'
    && Number.isFinite(snapshotFare)
    && snapshotFare > 0
    && Number(farePricingSnapshot.calculatedFarePerSeat) === snapshotFare;
  const fare = canSnapshotTariff
    ? { farePerSeat: snapshotFare, farePricing: farePricingSnapshot }
    : await calculateScheduledIntercityFare({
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
  const result = await withDriverScheduleLocks([originalDriverUserId, tripDriver], async () => {
    const [currentTrip, currentDriver] = await Promise.all([
      VehicleTrip.findById(trip._id).select('updatedAt driver status'),
      Driver.findOne({
        user: tripDriver,
        verificationStatus: 'approved',
        isSuspended: { $ne: true },
        isBanned: { $ne: true }
      })
    ]);
    if (
      !currentTrip
      || currentTrip.updatedAt?.getTime() !== originalTripUpdatedAt
      || String(currentTrip.driver) !== String(originalDriverUserId)
      || !['scheduled', 'boarding'].includes(currentTrip.status)
    ) {
      return { status: 409, error: 'The scheduled trip changed while it was being updated. Refresh and try again.' };
    }
    if (!currentDriver) {
      return { status: 400, error: 'Only approved active drivers can operate trips' };
    }
    if (currentDriver.currentTrip) {
      return { status: 409, error: 'The selected driver is currently assigned to an active ride' };
    }
    const scheduleConflict = await findIntercityScheduleConflict({
      driverUserId: tripDriver,
      vehicleId: vehicleDoc._id,
      startTime: trip.departureTime,
      endTime: proposedEndTime,
      excludeTripId: trip._id
    });
    if (scheduleConflict) {
      const sameVehicle = String(scheduleConflict.vehicle) === String(vehicleDoc._id);
      const sameDriver = String(scheduleConflict.driver) === String(tripDriver);
      const details = formatScheduleConflictDetails(scheduleConflict);
      const message = scheduleConflict.status === 'in_progress'
        ? (sameVehicle && !sameDriver
          ? `The selected vehicle is currently on an active trip${details}`
          : sameDriver && !sameVehicle
            ? `The selected driver is currently on an active trip${details}`
            : `The selected driver and vehicle are currently on an active trip${details}`)
        : (sameVehicle && !sameDriver
          ? `The selected vehicle is already assigned to an overlapping trip${details}`
          : `The selected driver or vehicle is already assigned to an overlapping trip${details}`);
      return { status: 409, error: message };
    }
    if (!vehicleDoc.driver) {
      vehicleDoc.driver = currentDriver._id;
      await vehicleDoc.save();
    }
    const vehicleChanged = String(trip.vehicle) !== String(vehicleDoc._id);
    trip.vehicle = vehicleDoc._id;
    trip.driver = tripDriver;
    trip.vehicleType = vehicleDoc.vehicleType;
    if (vehicleChanged || trip.capacity !== vehicleDoc.capacity) {
      trip.seats = makeTripSeatLayout(vehicleDoc.capacity, vehicleDoc.seatLayout);
    }
    trip.capacity = vehicleDoc.capacity;
    trip.farePerSeat = fare.farePerSeat;
    trip.farePricing = fare.farePricing;
    await trip.save();
    return { trip };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json({ trip: result.trip });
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
      if (trip.status !== 'scheduled') {
        throw Object.assign(new Error('Only unstarted scheduled trips can be deleted'), { statusCode: 409 });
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
  const settings = await PlatformSettings.findOne({ isActive: true })
    .select('intercity.boardingWindowAfterMinutes')
    .lean();
  const configuredBoardingAfter = settings?.intercity?.boardingWindowAfterMinutes;
  const boardingWindowAfterMinutes = Number.isInteger(configuredBoardingAfter)
    && configuredBoardingAfter >= 0
    && configuredBoardingAfter <= 720
    ? configuredBoardingAfter
    : 120;
  if (new Date(trip.departureTime).getTime() + boardingWindowAfterMinutes * 60 * 1000 < Date.now()) {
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
  const passengerReason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!passengerReason) {
    return res.status(400).json({ error: 'Please provide a reason for cancelling and requesting a refund' });
  }
  if (passengerReason.length > 1000) {
    return res.status(400).json({ error: 'Cancellation reason must be 1000 characters or fewer' });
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
  const settings = await PlatformSettings.findOne({ isActive: true }).lean();
  const configuredGrace = settings?.intercity?.departureGraceMinutes;
  const departureGraceMinutes = Number.isInteger(configuredGrace) && configuredGrace >= 0 && configuredGrace <= 240
    ? configuredGrace
    : 30;
  const graceCutoff = new Date(new Date(trip.departureTime).getTime() + departureGraceMinutes * 60 * 1000);
  const isDriverOverdue = new Date() >= graceCutoff && ['scheduled', 'boarding'].includes(trip.status);
  if (new Date(trip.departureTime) <= new Date() && !isDriverOverdue) {
    return res.status(409).json({ error: 'Cancellation is not allowed after departure' });
  }
  let refundPercent = 0;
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
  if (paymentCompleted && (isDriverOverdue || refundPolicy?.enabled !== false)) {
    if (isDriverOverdue) {
      refundPercent = 100;
    } else {
      const hoursRemaining = (new Date(trip.departureTime).getTime() - Date.now()) / 3600000;
      refundPercent = hoursRemaining > 24
        ? Number(refundPolicy?.over24HoursPercent ?? 100)
        : Number(refundPolicy?.within24HoursPercent ?? 90);
    }
  }
  const cancellationReason = passengerReason;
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
            refundReason: refundAmount > 0 ? passengerReason : null,
            refundRequestSource: refundAmount > 0 ? 'passenger' : null,
            refundRequestedAt: refundAmount > 0 ? new Date() : null,
            refundDecisionReason: null,
            refundDecidedAt: null,
            refundDecidedBy: null,
            refundProcessedAt: null,
            refundProcessedBy: null,
            paymentStatus: payment?.status === 'pending'
              ? 'failed'
              : refundAmount > 0 ? 'refund_pending' : rideRequest.paymentStatus,
            cancellationReason,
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
      if (paymentCompleted && refundAmount > 0) {
        await Payment.updateOne(
          { _id: payment._id, status: 'completed' },
          { $set: { refundReason: passengerReason } },
          { session }
        );
      }
      if (payment?.status === 'pending') {
        await Payment.updateOne({ _id: payment._id, status: 'pending' }, { $set: { status: 'failed' } }, { session });
      }
      if (paymentCompleted && refundAmount === 0) {
        const refundCreditedNow = 0;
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
      `A paid intercity booking was cancelled. Refund of ${refundAmount.toFixed(2)} ETB requires admin processing. Passenger reason: ${passengerReason}`,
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
  const result = await withDriverScheduleLocks([trip.driver], async () => {
    const currentTrip = await VehicleTrip.findById(trip._id);
    if (!currentTrip) return { status: 404, error: 'Trip not found' };
    if (String(currentTrip.driver) !== String(trip.driver)) {
      return { status: 409, error: 'The trip driver changed. Refresh and try again.' };
    }
    if (req.user.role === 'driver' && String(currentTrip.driver) !== String(req.user._id)) {
      return { status: 403, error: 'You are not assigned to this trip' };
    }
    const [assignedDriver, vehicle] = await Promise.all([
      Driver.findOne({ user: currentTrip.driver }).select('_id currentTrip'),
      Vehicle.findById(currentTrip.vehicle)
    ]);
    if (
      !vehicle
      || !vehicle.isActive
      || vehicle.status !== 'active'
      || String(vehicle.driver || '') !== String(assignedDriver?._id || '')
      || (vehicle.ownershipType === 'third_party_owned' && vehicle.ownerVerificationStatus !== 'verified')
    ) {
      return { status: 403, error: 'The trip vehicle is no longer approved for this driver' };
    }
    if (assignedDriver?.currentTrip) {
      return { status: 409, error: 'Finish the active ride before starting this scheduled trip' };
    }
    if (req.user.role === 'driver') {
      const driver = await Driver.findOne({
        user: req.user._id,
        verificationStatus: 'approved',
        isSuspended: { $ne: true },
        isBanned: { $ne: true }
      });
      if (!driver) return { status: 403, error: 'Only approved active drivers can start trips' };
    }
    if (currentTrip.status !== 'boarding') {
      return {
        status: 409,
        error: currentTrip.status === 'scheduled'
          ? 'Scan and check in a passenger ticket before starting this trip'
          : `Trip cannot start while its status is ${currentTrip.status}`
      };
    }
    const settings = await PlatformSettings.findOne({ isActive: true })
      .select('intercity.tripStartWindowMinutes intercity.departureGraceMinutes')
      .lean();
    const configuredWindow = settings?.intercity?.tripStartWindowMinutes;
    const tripStartWindowMinutes = Number.isInteger(configuredWindow)
      && configuredWindow >= 0
      && configuredWindow <= 180
      ? configuredWindow
      : 30;
    const configuredGrace = settings?.intercity?.departureGraceMinutes;
    const departureGraceMinutes = Number.isInteger(configuredGrace)
      && configuredGrace >= 0
      && configuredGrace <= 240
      ? configuredGrace
      : 30;
    const now = new Date();
    const departureTime = new Date(currentTrip.departureTime);
    const earliestStart = new Date(departureTime.getTime() - tripStartWindowMinutes * 60 * 1000);
    const latestStart = new Date(departureTime.getTime() + departureGraceMinutes * 60 * 1000);
    if (now < earliestStart) {
      const timingMessage = tripStartWindowMinutes === 0
        ? 'at or after its scheduled departure'
        : `${tripStartWindowMinutes} minutes before its scheduled departure`;
      return { status: 409, error: `Trip can start ${timingMessage}` };
    }
    if (now > latestStart) {
      return {
        status: 409,
        error: `Trip cannot be started after the departure grace period (${departureGraceMinutes} minutes)`
      };
    }
    const updated = await VehicleTrip.findOneAndUpdate(
      {
        _id: currentTrip._id,
        status: 'boarding',
        departureTime: {
          $gte: new Date(now.getTime() - departureGraceMinutes * 60 * 1000),
          $lte: new Date(now.getTime() + tripStartWindowMinutes * 60 * 1000)
        }
      },
      { $set: { status: 'in_progress', delayStatus: now <= departureTime ? 'on_time' : 'delayed' } },
      { new: true }
    );
    if (!updated) {
      return { status: 409, error: 'Trip status changed. Refresh the trip and try again.' };
    }
    return { trip: updated };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  emitIntercitySeatUpdate(result.trip);
  res.json({ trip: result.trip });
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
      const paidRequests = await Payment.find({
        status: 'completed',
        $or: [
          ...(paidRequestIds.length ? [{ rideRequest: { $in: paidRequestIds } }] : []),
          { vehicleTrip: trip._id }
        ]
      }).session(session);
      const commissionPercent = (await getPlatformCommissionRate(session)) * 100;
      let payoutBase = 0;
      let commissionAmount = 0;
      let driverAmount = 0;
      for (const payment of paidRequests) {
        const amount = Number(payment.amount || 0);
        if (!(Number(payment.fareAmount) > 0)) {
          payment.fareAmount = amount;
        }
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
      await RideRequest.updateMany(
        { vehicleTrip: trip._id, bookingStatus: { $in: ['confirmed', 'checked_in'] } },
        { $set: { status: 'completed' } },
        { session }
      );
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
  const result = await cancelIntercityVehicleTrip({
    tripId: req.params.tripId,
    reason: req.body.reason,
    cancelledBy: 'admin',
    actorUserId: req.user._id,
    markDriverNoShow: Boolean(req.body.markDriverNoShow)
  });
  res.json(result);
});

exports.reassignScheduledTripDriver = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) {
    return res.status(400).json({ error: 'Invalid trip ID' });
  }
  const { driverId, vehicleId, markPreviousNoShow = false, reason } = req.body;
  if (!mongoose.isValidObjectId(driverId)) {
    return res.status(400).json({ error: 'Select a valid driver' });
  }

  const trip = await VehicleTrip.findById(req.params.tripId);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  const originalTripUpdatedAt = trip.updatedAt?.getTime();
  const oldDriverUserId = trip.driver;
  if (!['scheduled', 'boarding'].includes(trip.status)) {
    return res.status(409).json({ error: 'Only scheduled or boarding trips can be reassigned' });
  }

  let newDriver = await Driver.findById(driverId).populate('user');
  if (!newDriver) {
    newDriver = await Driver.findOne({ user: driverId }).populate('user');
  }
  if (!newDriver || !newDriver.user) {
    return res.status(404).json({ error: 'New driver not found' });
  }
  if (newDriver.verificationStatus !== 'approved' || newDriver.isSuspended || newDriver.isBanned) {
    return res.status(400).json({ error: 'Only approved active drivers can operate trips' });
  }

  const proposedEndTime = getProposedTripEndTime({
    departureTime: trip.departureTime,
    estimatedArrivalTime: trip.estimatedArrivalTime,
    durationMinutes: trip.farePricing?.durationMinutes
  });
  let nextVehicle = null;
  if (vehicleId) {
    const result = await getEligibleIntercityVehicle(vehicleId);
    nextVehicle = result.vehicle;
    const takenSeats = trip.seats.filter(seat => seat.status !== 'available').length;
    if (nextVehicle.capacity < takenSeats) {
      return res.status(409).json({ error: 'Replacement vehicle capacity is smaller than the already reserved seats' });
    }
  }

  const result = await withDriverScheduleLocks([oldDriverUserId, newDriver.user._id], async () => {
    const [currentTrip, currentDriver] = await Promise.all([
      VehicleTrip.findById(trip._id).select('updatedAt driver status'),
      Driver.findById(newDriver._id).populate('user')
    ]);
    if (
      !currentTrip
      || currentTrip.updatedAt?.getTime() !== originalTripUpdatedAt
      || String(currentTrip.driver) !== String(oldDriverUserId)
      || !['scheduled', 'boarding'].includes(currentTrip.status)
    ) {
      return { status: 409, error: 'The scheduled trip changed while it was being reassigned. Refresh and try again.' };
    }
    if (!currentDriver || !currentDriver.user) {
      return { status: 404, error: 'New driver not found' };
    }
    if (currentDriver.verificationStatus !== 'approved' || currentDriver.isSuspended || currentDriver.isBanned) {
      return { status: 400, error: 'Only approved active drivers can operate trips' };
    }
    if (currentDriver.currentTrip) {
      return { status: 409, error: 'The selected driver is currently assigned to an active ride' };
    }
    if (proposedEndTime) {
      const conflict = await findIntercityScheduleConflict({
        driverUserId: currentDriver.user._id,
        startTime: trip.departureTime,
        endTime: proposedEndTime,
        excludeTripId: trip._id
      });
      if (conflict) {
        return {
          status: 409,
          error: `The selected driver is already assigned to an overlapping trip${formatScheduleConflictDetails(conflict)}`
        };
      }
    }

    if (nextVehicle) {
      trip.vehicle = nextVehicle._id;
      trip.vehicleType = nextVehicle.vehicleType;
    }
    trip.driver = currentDriver.user._id;
    trip.overdueAlertSentAt = null;
    trip.driverReminder30mSentAt = null;
    await trip.save();
    return { trip, newDriver: currentDriver };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  const reassignedTrip = result.trip;
  newDriver = result.newDriver;

  if (markPreviousNoShow && oldDriverUserId && String(oldDriverUserId) !== String(newDriver.user._id)) {
    await Driver.updateOne(
      { user: oldDriverUserId },
      { $inc: { noShows: 1 } }
    );
  }

  if (oldDriverUserId && String(oldDriverUserId) !== String(newDriver.user._id)) {
    await createNotification(
      oldDriverUserId,
      markPreviousNoShow ? 'no_show' : 'trip_cancelled',
      'Intercity Trip Reassigned',
      `Your trip to ${reassignedTrip.destinationCity} has been reassigned to another driver.${reason ? ` Reason: ${reason}` : ''}`,
      { tripId: reassignedTrip._id },
      'in_app'
    );
  }

  await createNotification(
    newDriver.user._id,
    'trip_assigned',
    'Intercity Trip Assigned',
    `You have been assigned to the scheduled trip ${reassignedTrip.departureCity} -> ${reassignedTrip.destinationCity}.`,
    { tripId: reassignedTrip._id },
    'in_app'
  );

  try {
    const io = require('../../sockets/socketManager').getIO();
    if (io) {
      io.to(`user_${newDriver.user._id}`).emit('trip_assigned', {
        tripId: reassignedTrip._id,
        departureCity: reassignedTrip.departureCity,
        destinationCity: reassignedTrip.destinationCity,
        departureTime: reassignedTrip.departureTime
      });
    }
  } catch (_) {}

  const activeBookings = await RideRequest.find({
    vehicleTrip: reassignedTrip._id,
    bookingStatus: { $in: ['reserved', 'confirmed', 'checked_in'] }
  }).select('passenger');

  await Promise.all(activeBookings.map(booking => createNotification(
    booking.passenger,
    'driver_reassigned',
    'Intercity Driver Updated',
    `A new driver (${newDriver.user.firstName} ${newDriver.user.lastName}) has been assigned to your trip to ${reassignedTrip.destinationCity}.`,
    { tripId: reassignedTrip._id },
    'in_app'
  )));

  res.json({ message: 'Intercity driver reassigned successfully', trip: reassignedTrip });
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
  const booking = await RideRequest.findById(req.params.rideRequestId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (!['cancelled', 'expired'].includes(booking.bookingStatus) || booking.refundStatus !== 'pending') {
    return res.status(409).json({ error: 'This booking has no pending refund to process' });
  }
  const payment = await Payment.findOne({ rideRequest: booking._id, status: 'completed' });
  if (!payment) return res.status(409).json({ error: 'No completed intercity payment was found' });
  const amount = Math.min(Number(booking.refundAmount || 0), Number(payment.amount) - Number(payment.refundedAmount || 0));
  if (!Number.isFinite(amount) || amount <= 0) return res.status(409).json({ error: 'No refundable amount remains' });
  const reason = typeof booking.refundReason === 'string' && booking.refundReason.trim()
    ? booking.refundReason.trim()
    : typeof booking.cancellationReason === 'string' ? booking.cancellationReason.trim() : '';
  if (!reason) return res.status(409).json({ error: 'This refund request has no reason' });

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
              reason,
              processedBy: req.user._id,
              createdAt: new Date(),
              method: 'wallet'
            }
          },
          $set: {
            status: amount >= Number(payment.amount) - Number(payment.refundedAmount || 0) ? 'refunded' : 'completed',
            refundReason: reason,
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
        {
          $set: {
            refundStatus: 'processed',
            paymentStatus: amount >= Number(payment.amount) - Number(payment.refundedAmount || 0)
              ? 'refunded'
              : 'completed',
            refundProcessedAt: new Date(),
            refundProcessedBy: req.user._id
          }
        },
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

exports.rejectIntercityRefund = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.rideRequestId)) return res.status(400).json({ error: 'Invalid booking ID' });
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason) return res.status(400).json({ error: 'A rejection reason is required' });
  if (reason.length > 1000) return res.status(400).json({ error: 'Rejection reason must be 1000 characters or fewer' });

  const booking = await RideRequest.findById(req.params.rideRequestId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.refundStatus !== 'pending') {
    return res.status(409).json({ error: 'This booking has no pending refund request' });
  }

  const rejectedBooking = await RideRequest.findOneAndUpdate(
    { _id: booking._id, refundStatus: 'pending' },
    {
      $set: {
        refundStatus: 'rejected',
        paymentStatus: booking.paymentStatus === 'refund_pending' ? 'completed' : booking.paymentStatus,
        refundDecisionReason: reason,
        refundDecidedAt: new Date(),
        refundDecidedBy: req.user._id
      }
    },
    { new: true }
  );
  if (!rejectedBooking) return res.status(409).json({ error: 'Refund request changed; refresh and try again' });

  await createNotification(
    booking.passenger,
    'refund_rejected',
    'Refund Request Rejected',
    `Your intercity refund request was not approved. Reason: ${reason}`,
    { rideRequestId: booking._id },
    'in_app'
  );
  res.json({ message: 'Refund request rejected', refundStatus: rejectedBooking.refundStatus });
});
