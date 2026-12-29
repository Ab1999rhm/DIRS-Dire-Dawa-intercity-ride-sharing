const mongoose = require('mongoose');
const RideRequest = require('../../models/RideRequest');
const Trip = require('../../models/Trip');
const Driver = require('../../models/Driver');
const Vehicle = require('../../models/Vehicle');
const VehicleTrip = require('../../models/VehicleTrip');
const Payment = require('../../models/Payment');
const Rating = require('../../models/Rating');
const PlatformSettings = require('../../models/PlatformSettings');
const SuspiciousActivity = require('../../models/SuspiciousActivity');
const { findNearbyDrivers, calculateETA } = require('../../services/rideMatchingService');
const {
  calculateFare,
  calculateTripPaymentBreakdown,
  getPlatformTaxSettings,
  getPricingContext,
  selectPricingConfig,
  getSurgeMultiplierForConfig,
  normalizeRideType,
} = require('../../services/pricingService');
const { getVehicleCategory, supportsRideType } = require('../../services/vehicleCategoryService');
const {
  findIntercityScheduleConflict,
  withDriverScheduleLocks
} = require('../../services/intercityDriverScheduleService');
const { getRoadRoute } = require('../../services/routingService');
const {
  createLiveShareToken,
  hashLiveShareToken,
  distanceBetweenCoordinatesKm
} = require('../../services/routeTrackingService');
const { notifyRideUpdate } = require('../../services/notificationService');
const notifyAdmins = require('../../services/adminNotificationService');
const { dispatchWebhooks } = require('../../services/webhookService');
const { getIO, isInitialized } = require('../../sockets/socketManager');
const getOptionalIO = () => (isInitialized() ? getIO() : null);
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');

const scaleFare = (fare, multiplier) => ({
  ...fare,
  baseFare: Math.round(fare.baseFare * multiplier * 100) / 100,
  distanceFare: Math.round(fare.distanceFare * multiplier * 100) / 100,
  timeFare: Math.round(fare.timeFare * multiplier * 100) / 100,
  minimumFare: Math.round(fare.minimumFare * multiplier * 100) / 100,
  maximumFare: fare.maximumFare == null
    ? null
    : Math.round(fare.maximumFare * multiplier * 100) / 100,
  totalFare: Math.round(fare.totalFare * multiplier * 100) / 100
});

const getRideRequestFareSnapshot = (rideRequest) => {
  const storedFare = rideRequest.fareBreakdown?.toObject?.() || rideRequest.fareBreakdown;
  if (storedFare?.totalFare != null) return storedFare;

  return {
    baseFare: rideRequest.estimatedFare,
    distanceFare: 0,
    timeFare: 0,
    surgeMultiplier: 1,
    totalFare: rideRequest.estimatedFare,
    currency: 'ETB'
  };
};

const getFareMultiplier = (category, passengersCount, selectedSeats = []) => {
  const passengerCount = category?.supportsSeatSelection
    ? selectedSeats.length || Number(passengersCount)
    : Number(passengersCount);
  return Math.max(passengerCount || 1, 1);
};

const calculateRideFare = ({
  rideType,
  distanceKm,
  durationMinutes,
  vehicleType,
  passengersCount,
  selectedSeats = [],
  pricingContext,
  departureCity = null,
  destinationCity = null
}) => {
  const vehicleCategory = pricingContext.vehicleCategories.find(
    (category) => category.name === vehicleType
  );
  const pricingConfig = selectPricingConfig(
    pricingContext.configs,
    rideType,
    vehicleType,
    departureCity,
    destinationCity
  );
  const farePerPassenger = calculateFare(
    rideType,
    distanceKm,
    durationMinutes,
    getSurgeMultiplierForConfig(pricingConfig),
    pricingConfig
  );
  const passengerMultiplier = getFareMultiplier(
    vehicleCategory,
    passengersCount,
    selectedSeats
  );

  return {
    fare: scaleFare(farePerPassenger, passengerMultiplier),
    pricingConfig
  };
};

const toPublicDriverCandidate = ({ driver, vehicle, distance, eta, currentArea }) => ({
  driverId: driver._id,
  name: `${driver.user.firstName} ${driver.user.lastName}`,
  profilePhoto: driver.user.profilePhoto || null,
  rating: driver.user.averageRating || 0,
  ratingCount: driver.user.totalRatings || 0,
  completedTrips: driver.completedTrips || 0,
  totalTrips: driver.totalTrips || 0,
  distanceKm: Math.round((distance / 1000) * 10) / 10,
  etaMinutes: eta,
  currentArea,
  safety: {
    verified: driver.verificationStatus === 'approved',
    backgroundCheckStatus: driver.backgroundCheckStatus,
    safetyTrainingCompleted: driver.safetyTrainingCompleted
  },
  vehicle: {
    vehicleType: vehicle.vehicleType,
    make: vehicle.make,
    model: vehicle.model,
    color: vehicle.color,
    plateNumber: vehicle.plateNumber,
    year: vehicle.year,
    capacity: vehicle.capacity,
    vehiclePhoto: vehicle.vehiclePhoto || null
  }
});

exports.estimateFare = asyncHandler(async (req, res) => {
  const {
    pickup,
    dropoff,
    vehicleType,
    rideType,
    vehicleCategory,
    passengersCount,
    selectedSeats,
    paymentMethod = 'cash'
  } = req.body;

  if (!pickup || !pickup.coordinates || !dropoff || !dropoff.coordinates) {
    return res.status(400).json({ error: 'Pickup and dropoff coordinates are required' });
  }

  const requestedRideType = rideType
    || (['intercity', 'inter_city', 'intra_city', 'intraCity'].includes(vehicleType) ? vehicleType : 'intra_city');
  const normalizedRideType = normalizeRideType(requestedRideType);
  const { distanceKm, durationMinutes, geometry, source: routeSource } = await getRoadRoute(
    pickup.coordinates,
    dropoff.coordinates,
    normalizedRideType
  );
  const pricingContext = await getPricingContext(pickup.coordinates);
  const requestedSeats = Array.isArray(selectedSeats) ? selectedSeats : [];
  const passengerCount = Number(passengersCount ?? (requestedSeats.length || 1));
  if (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > 30) {
    return res.status(400).json({ error: 'Passenger count must be between 1 and 30' });
  }
  if (requestedSeats.length > 0 && requestedSeats.length !== passengerCount) {
    return res.status(400).json({ error: 'Select one seat for each passenger' });
  }
  const availableCategories = pricingContext.vehicleCategories.filter((category) => (
    supportsRideType(category, normalizedRideType)
    && Number(category.capacity?.passengers) >= passengerCount
  ));
  const selectedVehicleType = vehicleCategory
    || (availableCategories.some((category) => category.name === vehicleType) ? vehicleType : availableCategories[0]?.name);
  if (!availableCategories.some((category) => category.name === selectedVehicleType)) {
    return res.status(400).json({ error: 'Select an active vehicle category with enough seats for all passengers' });
  }
  const fareForVehicle = (category) => calculateRideFare({
    rideType: normalizedRideType,
    distanceKm,
    durationMinutes,
    vehicleType: category,
    passengersCount: passengerCount,
    selectedSeats: requestedSeats,
    pricingContext,
    departureCity: pickup.address,
    destinationCity: dropoff.address
  }).fare;
  const vehicleFares = Object.fromEntries(
    availableCategories.map((category) => [category.name, fareForVehicle(category.name)])
  );
  const fareResult = vehicleFares[selectedVehicleType];
  const estimatedFare = fareResult.totalFare;
  const taxSettings = await getPlatformTaxSettings();
  const paymentBreakdown = calculateTripPaymentBreakdown(estimatedFare, paymentMethod, taxSettings);

  res.json({
    distance: Math.round(distanceKm * 100) / 100,
    duration: Math.round(durationMinutes),
    geometry,
    routeSource,
    estimatedFare,
    vehicleFares,
    breakdown: {
      baseFare: fareResult.baseFare,
      distanceFare: fareResult.distanceFare,
      timeFare: fareResult.timeFare,
      surgeMultiplier: fareResult.surgeMultiplier,
      minimumFare: fareResult.minimumFare,
      total: estimatedFare
    },
    paymentQuote: {
      fareAmount: paymentBreakdown.fareAmount,
      taxAmount: paymentBreakdown.taxAmount,
      paymentProcessingFee: paymentBreakdown.paymentProcessingFee,
      totalAmount: paymentBreakdown.totalAmount
    }
  });
});

exports.createRideRequest = asyncHandler(async (req, res) => {
  const {
    rideType, pickupLocation, dropoffLocation,
    passengersCount,
    scheduledTime, isScheduled, promoCode, notes,
    vehicleType, paymentMethod, selectedSeats: inputSeats
  } = req.body;

  const normalizedRideType = normalizeRideType(rideType || 'intra_city');
  const pricingContext = await getPricingContext(pickupLocation.coordinates);
  const vehicleCategory = pricingContext.vehicleCategories.find(
    (category) => category.name === String(vehicleType || 'car').trim().toLowerCase()
  );
  if (!vehicleCategory || !supportsRideType(vehicleCategory, normalizedRideType)) {
    return res.status(400).json({ error: 'Select an active vehicle category available for this ride type' });
  }
  const selectedSeats = Array.isArray(inputSeats) ? inputSeats : [];
  const passengerCount = Number(passengersCount ?? (selectedSeats.length || 1));
  if (
    !Number.isInteger(passengerCount)
    || passengerCount < 1
    || passengerCount > vehicleCategory.capacity.passengers
  ) {
    return res.status(400).json({ error: `Passenger count must be between 1 and ${vehicleCategory.capacity.passengers} for this vehicle` });
  }
  if (
    selectedSeats.length > 0
    && (!vehicleCategory.supportsSeatSelection || normalizedRideType !== 'intercity')
  ) {
    return res.status(400).json({ error: 'Seat selection is not available for this vehicle category' });
  }
  if (new Set(selectedSeats).size !== selectedSeats.length) {
    return res.status(400).json({ error: 'Each selected seat must be unique' });
  }
  if (selectedSeats.length > vehicleCategory.capacity.passengers) {
    return res.status(400).json({ error: 'Selected seats exceed this vehicle category capacity' });
  }
  if (vehicleCategory.supportsSeatSelection && normalizedRideType === 'intercity' && !selectedSeats.length) {
    return res.status(400).json({ error: 'Select at least one seat before booking this vehicle category' });
  }
  if (
    vehicleCategory.supportsSeatSelection
    && normalizedRideType === 'intercity'
    && selectedSeats.length !== passengerCount
  ) {
    return res.status(400).json({ error: 'Select one seat for each passenger' });
  }
  const selectedVehicleType = vehicleCategory.name;
  const roadRoute = await getRoadRoute(
    pickupLocation.coordinates,
    dropoffLocation.coordinates,
    normalizedRideType
  );
  const route = {
    distance: Math.round(roadRoute.distanceKm * 1000),
    duration: Math.round(roadRoute.durationMinutes * 60),
    geometry: roadRoute.geometry,
    source: roadRoute.source
  };
  const { fare } = calculateRideFare({
    rideType: normalizedRideType,
    distanceKm: route.distance / 1000,
    durationMinutes: route.duration / 60,
    vehicleType: selectedVehicleType,
    passengersCount: passengerCount,
    selectedSeats,
    pricingContext,
    departureCity: pickupLocation.address,
    destinationCity: dropoffLocation.address
  });
  const pricingConfig = selectPricingConfig(
    pricingContext.configs,
    normalizedRideType,
    selectedVehicleType,
    pickupLocation.address,
    dropoffLocation.address
  );

  // Frontend sends [lat, lon], MongoDB GeoJSON needs [lng, lat]
  const toLngLat = (coords) => coords && coords.length === 2 ? [coords[1], coords[0]] : coords;

  const rideRequest = await RideRequest.create({
    passenger: req.user._id,
    rideType: normalizedRideType,
    pickupLocation: {
      address: pickupLocation.address,
      coordinates: {
        type: 'Point',
        coordinates: toLngLat(pickupLocation.coordinates)
      },
      placeId: pickupLocation.placeId
    },
    dropoffLocation: {
      address: dropoffLocation.address,
      coordinates: {
        type: 'Point',
        coordinates: toLngLat(dropoffLocation.coordinates)
      },
      placeId: dropoffLocation.placeId
    },
    route,
    estimatedFare: fare.totalFare,
    fareBreakdown: fare,
    pricingConfigId: pricingConfig?._id || null,
    passengersCount: passengerCount,
    selectedSeats,
    scheduledTime,
    isScheduled: isScheduled || !!scheduledTime,
    promoCode,
    notes,
    vehicleType: selectedVehicleType,
    paymentMethod,
    driverSelectionPending: true
  });

  const recentBookings = await RideRequest.countDocuments({
    passenger: req.user._id,
    createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) }
  });
  if (recentBookings >= 5) {
    const existing = await SuspiciousActivity.findOne({
      user: req.user._id,
      type: 'rapid_bookings',
      status: { $in: ['detected', 'investigating'] },
      detectedAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) }
    });
    if (!existing) {
      await SuspiciousActivity.create({
        user: req.user._id,
        type: 'rapid_bookings',
        severity: 'medium',
        description: `${recentBookings} ride requests in 10 minutes`,
        status: 'detected'
      });
    }
  }

  // === SHARED RIDE POOLING ===
  const isSharedType = vehicleCategory.supportsSharedSeats;

  if (isSharedType && normalizedRideType === 'intercity' && inputSeats && inputSeats.length > 0) {
    // 1. Find existing VehicleTrips with available seats for this destination
    const { matchDestinationCity } = require('../../services/rideMatchingService');
    const destCity = await matchDestinationCity(dropoffLocation.address, dropoffLocation.placeId);

    const availableTrips = await VehicleTrip.find({
      status: { $in: ['scheduled', 'boarding'] },
      vehicleType: selectedVehicleType,
      rideType: 'intercity',
      departureTime: { $gte: new Date(Date.now() - 30 * 60 * 1000) },
      ...(destCity ? { destinationCity: destCity.key } : {})
    }).populate('vehicle', 'plateNumber make model color capacity')
      .populate('driver', 'firstName lastName phoneNumber averageRating');

    // 2. Try to find a trip with enough available seats
    for (const trip of availableTrips) {
      const availableSeats = trip.seats.filter(s => s.status === 'available');
      if (availableSeats.length < inputSeats.length) continue;
      const farePerSeat = fare.totalFare / Math.max(inputSeats.length, 1);
      if (Math.abs(Number(trip.farePerSeat || 0) - farePerSeat) >= 0.01) continue;

      // 3. Atomically reserve seats using findOneAndUpdate
      let reservationSuccess = true;
      for (const seatId of inputSeats) {
        const result = await VehicleTrip.findOneAndUpdate(
          {
            _id: trip._id,
            'seats.seatId': seatId,
            'seats.status': 'available'
          },
          {
            $set: {
              'seats.$.status': 'reserved',
              'seats.$.passenger': req.user._id,
              'seats.$.rideRequest': rideRequest._id
            },
            $inc: { totalCollected: trip.farePerSeat || 0 }
          },
          { new: true }
        );
        if (!result) {
          reservationSuccess = false;
          // Rollback: release any already-reserved seats
          for (const released of inputSeats) {
            if (released === seatId) break;
            await VehicleTrip.findOneAndUpdate(
              { _id: trip._id, 'seats.seatId': released },
              {
                $set: { 'seats.$.status': 'available', 'seats.$.passenger': null, 'seats.$.rideRequest': null },
                $inc: { totalCollected: -(trip.farePerSeat || 0) }
              }
            );
          }
          break;
        }
      }

      if (reservationSuccess) {
        await VehicleTrip.findByIdAndUpdate(trip._id, {
          $addToSet: { passengers: rideRequest._id }
        });
        const pooledDriver = await Driver.findOne({ user: trip.driver._id }).select('_id');
        const driverDocId = pooledDriver ? pooledDriver._id : trip.driver._id;

        // Link ride request to VehicleTrip
        rideRequest.vehicleTrip = trip._id;
        rideRequest.vehicle = trip.vehicle._id;
        rideRequest.driver = driverDocId;
        rideRequest.selectedSeats = inputSeats;
        rideRequest.status = 'accepted';
        await rideRequest.save();

        logger.info('Shared ride - seats reserved', {
          tripId: trip._id,
          passenger: req.user._id,
          seats: inputSeats,
          vehicle: trip.vehicle.plateNumber
        });

        // Create Trip document
        const newTrip = await Trip.create({
          rideRequest: rideRequest._id,
          passenger: req.user._id,
          driver: driverDocId,
          vehicle: trip.vehicle._id,
          status: 'driver_arriving',
          rideType: 'intercity',
          paymentMethod: rideRequest.paymentMethod || 'cash',
          pickupLocation: {
            address: rideRequest.pickupLocation.address,
            coordinates: rideRequest.pickupLocation.coordinates.coordinates
          },
          dropoffLocation: {
            address: rideRequest.dropoffLocation.address,
            coordinates: rideRequest.dropoffLocation.coordinates.coordinates
          },
          fare: getRideRequestFareSnapshot(rideRequest),
          pricingConfigId: rideRequest.pricingConfigId
        });

        const io = getOptionalIO();

        // Notify passenger
        io?.to(`user_${req.user._id}`).emit('ride_accepted', {
          rideRequestId: rideRequest._id,
          tripId: newTrip._id,
          driver: {
            name: `${trip.driver.firstName} ${trip.driver.lastName}`,
            phone: trip.driver.phoneNumber,
            rating: trip.driver.averageRating,
            profilePhoto: trip.driver.profilePhoto,
            vehicle: {
              make: trip.vehicle.make,
              model: trip.vehicle.model,
              color: trip.vehicle.color,
              plateNumber: trip.vehicle.plateNumber,
              vehicleType: trip.vehicle.vehicleType,
            },
            seats: inputSeats,
            vehicleTripId: trip._id
          }
        });

        await notifyRideUpdate(req.user._id, 'ride_accepted', {
          driverName: `${trip.driver.firstName} ${trip.driver.lastName}`,
          vehicleInfo: `${trip.vehicle.color} ${trip.vehicle.make} ${trip.vehicle.model}`,
          tripId: newTrip._id,
          seats: inputSeats
        });

        // Notify driver of new passenger
        io?.to(`user_${trip.driver._id}`).emit('new_passenger_joined', {
          rideRequestId: rideRequest._id,
          passenger: {
            name: `${req.user.firstName} ${req.user.lastName}`,
            phone: req.user.phoneNumber,
            seats: inputSeats
          },
          vehicleTripId: trip._id
        });

        return res.json({
          message: 'Seats reserved on shared trip',
          rideRequest,
          trip: newTrip,
          vehicleTrip: {
            id: trip._id,
            plateNumber: trip.vehicle.plateNumber,
            vehicle: `${trip.vehicle.color} ${trip.vehicle.make} ${trip.vehicle.model}`,
            driver: `${trip.driver.firstName} ${trip.driver.lastName}`,
            rating: trip.driver.averageRating || 0,
            profilePhoto: trip.driver.profilePhoto || null,
            seats: inputSeats,
            availableSeats: availableSeats.length - inputSeats.length
          }
        });
      }
    }

    // No available shared trip found — fall through to broadcast
    rideRequest.selectedSeats = inputSeats;
    await rideRequest.save();
  }

  const matchResult = await findNearbyDrivers(
    toLngLat(pickupLocation.coordinates),
    normalizedRideType,
    dropoffLocation,
    vehicleType
  );

  const nearbyDrivers = matchResult.drivers || [];
  const noDriverReason = matchResult.noDriverReason || null;
  const availableVehicles = matchResult.availableVehicles || [];
  const driverRateeIds = nearbyDrivers.flatMap(({ driver }) => [
    driver.user?._id,
    driver._id
  ]).filter(Boolean);
  const [driverRatingStats, recentDriverReviews] = driverRateeIds.length > 0
    ? await Promise.all([
      Rating.aggregate([
        { $match: { ratee: { $in: driverRateeIds } } },
        {
          $group: {
            _id: '$ratee',
            averageRating: { $avg: '$rating' },
            totalRatings: { $sum: 1 }
          }
        }
      ]),
      Rating.aggregate([
        {
          $match: {
            ratee: { $in: driverRateeIds },
            comment: { $type: 'string', $regex: /\S/ }
          }
        },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: '$ratee',
            review: {
              $first: {
                rating: '$rating',
                comment: '$comment',
                createdAt: '$createdAt'
              }
            }
          }
        }
      ])
    ])
    : [[], []];
  const ratingStatsByRatee = new Map(
    driverRatingStats.map(stats => [String(stats._id), stats])
  );
  const recentReviewsByDriver = new Map(
    recentDriverReviews.map(({ _id, review }) => [String(_id), review])
  );
  const availableDrivers = nearbyDrivers.map((candidate) => {
    const rateeKeys = [...new Set(
      [candidate.driver.user?._id, candidate.driver._id].filter(Boolean).map(String)
    )];
    const driverRatings = rateeKeys
      .map(key => ratingStatsByRatee.get(key))
      .filter(Boolean);
    const totalRatings = driverRatings.reduce((total, stats) => total + stats.totalRatings, 0);
    const rating = totalRatings
      ? driverRatings.reduce((total, stats) => total + stats.averageRating * stats.totalRatings, 0) / totalRatings
      : Number(candidate.driver.user?.averageRating) || 0;
    const latestReview = rateeKeys
      .map(key => recentReviewsByDriver.get(key))
      .filter(Boolean)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;

    return {
      ...toPublicDriverCandidate(candidate),
      rating: Number(rating.toFixed(1)),
      ratingCount: totalRatings || Number(candidate.driver.user?.totalRatings) || 0,
      recentReview: latestReview
    };
  });

  logger.info('Ride request created', {
    rideRequestId: rideRequest._id,
    rideType: normalizedRideType,
    vehicleType,
    nearbyDriversCount: nearbyDrivers.length,
    noDriverReason,
    availableVehiclesCount: availableVehicles.length
  });

  res.status(201).json({
    message: noDriverReason || 'Ride request created',
    rideRequest,
    nearbyDriversCount: nearbyDrivers.length,
    availableDrivers,
    noDriverReason,
    availableVehicles
  });
});

exports.selectRideDriver = asyncHandler(async (req, res) => {
  const { rideRequestId } = req.params;
  const { driverId } = req.body;

  const rideRequest = await RideRequest.findOne({
    _id: rideRequestId,
    passenger: req.user._id,
    status: 'pending',
    driverSelectionPending: true
  });
  if (!rideRequest) {
    return res.status(404).json({ error: 'Pending ride request not found' });
  }

  const matchResult = await findNearbyDrivers(
    rideRequest.pickupLocation.coordinates.coordinates,
    rideRequest.rideType,
    rideRequest.dropoffLocation,
    rideRequest.vehicleType
  );
  const candidate = (matchResult.drivers || []).find(
    result => result.driver._id.toString() === String(driverId)
  );
  if (!candidate) {
    return res.status(409).json({ error: 'Selected driver is no longer available. Please choose another driver.' });
  }

  const assignedRideRequest = await RideRequest.findOneAndUpdate(
    {
      _id: rideRequest._id,
      passenger: req.user._id,
      status: 'pending',
      selectedDriver: rideRequest.selectedDriver || null,
      driverSelectionPending: true
    },
    { $set: { selectedDriver: candidate.driver._id, driverSelectedAt: new Date() } },
    { new: true }
  );
  if (!assignedRideRequest) {
    return res.status(409).json({ error: 'Ride request was already assigned or is no longer available' });
  }

  if (rideRequest.selectedDriver && rideRequest.selectedDriver.toString() !== candidate.driver._id.toString()) {
    const previousDriver = await Driver.findById(rideRequest.selectedDriver).select('user');
    if (previousDriver) {
      await notifyRideUpdate(previousDriver.user, 'ride_cancelled', {
        rideRequestId: rideRequest._id,
        reason: 'Passenger selected another driver'
      });
      getOptionalIO()?.to(`user_${previousDriver.user}`).emit('ride_cancelled', {
        rideRequestId: rideRequest._id,
        passengerId: req.user._id,
        reason: 'Passenger selected another driver'
      });
    }
  }

  const populated = await RideRequest.findById(assignedRideRequest._id)
    .populate('passenger', 'firstName lastName phoneNumber averageRating');
  const rr = populated.toObject();
  getOptionalIO()?.to(`user_${candidate.driver.user._id}`).emit('new_ride_request', {
    rideRequest: {
      ...rr,
      _id: rr._id,
      passenger: rr.passenger,
      pickup: rr.pickupLocation,
      dropoff: rr.dropoffLocation,
      fare: { totalFare: rr.estimatedFare, currency: 'ETB' },
      distance: rr.route?.distance ? rr.route.distance / 1000 : 0,
      duration: rr.route?.duration ? rr.route.duration / 60 : 0
    },
    nearbyDriversCount: 1
  });

  await notifyRideUpdate(candidate.driver.user._id, 'ride_request', {
    rideRequestId: assignedRideRequest._id,
    passengerName: `${req.user.firstName} ${req.user.lastName}`,
    fare: assignedRideRequest.estimatedFare
  });

  res.json({
    message: 'Ride request sent to selected driver',
    rideRequest: assignedRideRequest,
    selectedDriver: toPublicDriverCandidate(candidate)
  });
});

exports.acceptRideRequest = asyncHandler(async (req, res) => {
  const { rideRequestId } = req.params;

  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver || driver.verificationStatus !== 'approved') {
    return res.status(403).json({ error: 'Driver not verified' });
  }

  const vehicle = await Vehicle.findOne({
    driver: driver._id,
    isActive: true,
    status: 'active',
    $or: [
      { ownershipType: { $ne: 'third_party_owned' } },
      { ownerVerificationStatus: 'verified' }
    ]
  });
  if (!vehicle) {
    return res.status(400).json({ error: 'No active vehicle found' });
  }

  const requestFilter = {
    _id: rideRequestId,
    status: 'pending',
    $or: [
      { selectedDriver: driver._id },
      { selectedDriver: null, driverSelectionPending: { $ne: true } }
    ]
  };
  const pendingRequest = await RideRequest.findOne(requestFilter).select('_id route rideType');
  if (!pendingRequest) {
    const existingRequest = await RideRequest.findById(rideRequestId).select('selectedDriver driverSelectionPending');
    const exists = Boolean(existingRequest);
    if (existingRequest?.selectedDriver && existingRequest.selectedDriver.toString() !== driver._id.toString()) {
      return res.status(403).json({ error: 'This ride request was assigned to another driver' });
    }
    if (existingRequest?.driverSelectionPending) {
      return res.status(403).json({ error: 'Passenger must select a driver before this request can be accepted' });
    }
    return res.status(exists ? 400 : 404).json({
      error: exists ? 'Ride request no longer available' : 'Ride request not found'
    });
  }

  const rideDurationSeconds = Number(pendingRequest.route?.duration);
  const estimatedRideDurationMinutes = Math.max(
    Number.isFinite(rideDurationSeconds) && rideDurationSeconds > 0
      ? rideDurationSeconds / 60
      : 60,
    1
  );
  const expectedRideEndTime = new Date(
    Date.now() + (estimatedRideDurationMinutes + 30) * 60_000
  );
  const acceptance = await withDriverScheduleLocks([req.user._id], async () => {
    const scheduleConflict = await findIntercityScheduleConflict({
      driverUserId: req.user._id,
      startTime: new Date(),
      endTime: expectedRideEndTime
    });
    if (scheduleConflict) {
      return {
        status: 409,
        error: 'You have an intercity trip scheduled during this ride. Finish or reschedule it before accepting.'
      };
    }

    const lockedDriver = await Driver.findOneAndUpdate(
      {
        _id: driver._id,
        isAvailable: true,
        currentTrip: null,
        isSuspended: { $ne: true },
        isBanned: { $ne: true }
      },
      { $set: { isAvailable: false, currentTrip: rideRequestId } },
      { new: true }
    );
    if (!lockedDriver) {
      return { status: 409, error: 'Driver is no longer available' };
    }

    const acceptedRequest = await RideRequest.findOneAndUpdate(
      requestFilter,
      { $set: { driver: driver._id, vehicle: vehicle._id, status: 'accepted', driverSelectionPending: false, expiresAt: null } },
      { new: true }
    );

    if (!acceptedRequest) {
      await Driver.updateOne(
        { _id: driver._id, currentTrip: rideRequestId },
        { $set: { isAvailable: true, currentTrip: null } }
      );
      const existingRequest = await RideRequest.findById(rideRequestId).select('selectedDriver driverSelectionPending');
      if (existingRequest?.selectedDriver && existingRequest.selectedDriver.toString() !== driver._id.toString()) {
        return { status: 403, error: 'This ride request was assigned to another driver' };
      }
      return { status: 400, error: 'Ride request no longer available' };
    }

    return { rideRequest: acceptedRequest };
  });
  if (acceptance.error) return res.status(acceptance.status).json({ error: acceptance.error });
  const rideRequest = acceptance.rideRequest;

  // === SHARED RIDE: Create VehicleTrip if shared vehicle type ===
  let vehicleTrip = null;
  const acceptedVehicleCategory = await getVehicleCategory(vehicle.vehicleType);
  if (acceptedVehicleCategory?.supportsSharedSeats && rideRequest.rideType === 'intercity') {
    const { matchDestinationCity } = require('../../services/rideMatchingService');
    const destCity = await matchDestinationCity(
      rideRequest.dropoffLocation.address,
      rideRequest.dropoffLocation.placeId
    );

    // Generate seat layout (3 seats per row: A, B, [aisle], D)
    const capacity = vehicle.capacity || 16;
    const seatsPerRow = 4;
    const seats = [];
    let seatNum = 1;
    let row = 1;
    while (seatNum <= capacity) {
      for (let col = 1; col <= seatsPerRow && seatNum <= capacity; col++) {
        if (col === 3) continue; // aisle
        const seatId = `${row}${String.fromCharCode(64 + col)}`;
        const isTaken = (rideRequest.selectedSeats || []).includes(seatId);
        seats.push({
          seatId,
          status: isTaken ? 'occupied' : 'available',
          passenger: isTaken ? rideRequest.passenger : null,
          rideRequest: isTaken ? rideRequest._id : null
        });
        seatNum++;
      }
      row++;
    }

    vehicleTrip = await VehicleTrip.create({
      vehicle: vehicle._id,
      driver: req.user._id,
      rideType: 'intercity',
      vehicleType: vehicle.vehicleType,
      destinationCity: destCity?.key || null,
      departureTime: new Date(),
      status: 'boarding',
      capacity,
      seats,
      farePerSeat: (rideRequest.estimatedFare || 0) / Math.max(rideRequest.selectedSeats?.length || 1, 1),
      passengers: [rideRequest._id],
      totalCollected: rideRequest.estimatedFare || 0
    });

    rideRequest.vehicleTrip = vehicleTrip._id;
    await rideRequest.save();

    driver.isAvailable = false;
    driver.currentTrip = rideRequest._id;
    await driver.save();

    logger.info('Shared VehicleTrip created', {
      vehicleTripId: vehicleTrip._id,
      driverId: driver._id,
      vehicle: vehicle.plateNumber,
      capacity,
      destinationCity: destCity?.key
    });
  } else {
    driver.isAvailable = false;
    driver.currentTrip = rideRequest._id;
    await driver.save();
  }

  const acceptedAt = new Date();
  const driverCoords = req.user.currentLocation?.coordinates;
  const pickupCoords = rideRequest.pickupLocation?.coordinates?.coordinates;
  const etaDistanceKm = driverCoords?.length >= 2 && pickupCoords?.length >= 2
    ? distanceBetweenCoordinatesKm(driverCoords, pickupCoords)
    : 0;
  const etaMinutes = Math.max(5, etaDistanceKm > 0 ? calculateETA(etaDistanceKm * 1000) : 10);
  const estimatedArrivalAt = new Date(acceptedAt.getTime() + etaMinutes * 60_000);

  const trip = await Trip.create({
    rideRequest: rideRequest._id,
    passenger: rideRequest.passenger,
    driver: driver._id,
    vehicle: vehicle._id,
    status: 'driver_arriving',
    acceptedAt,
    estimatedArrivalAt,
    rideType: rideRequest.rideType,
    paymentMethod: rideRequest.paymentMethod || 'cash',
    pickupLocation: {
      address: rideRequest.pickupLocation.address,
      coordinates: rideRequest.pickupLocation.coordinates.coordinates
    },
    dropoffLocation: {
      address: rideRequest.dropoffLocation.address,
      coordinates: rideRequest.dropoffLocation.coordinates.coordinates
    },
    fare: getRideRequestFareSnapshot(rideRequest),
    pricingConfigId: rideRequest.pricingConfigId
  });

  const io = getOptionalIO();

  io?.to('drivers').emit('ride_request_taken', {
    rideRequestId: rideRequest._id,
    tripId: trip._id,
    acceptedByUserId: req.user._id
  });

  io?.to(`user_${rideRequest.passenger}`).emit('ride_accepted', {
    rideRequestId: rideRequest._id,
    tripId: trip._id,
    driver: {
      name: `${req.user.firstName} ${req.user.lastName}`,
      phone: req.user.phoneNumber,
      rating: req.user.averageRating,
      profilePhoto: req.user.profilePhoto,
      vehicle: {
        make: vehicle.make,
        model: vehicle.model,
        color: vehicle.color,
        plateNumber: vehicle.plateNumber,
        vehicleType: vehicle.vehicleType,
      },
      vehicleTripId: vehicleTrip?._id || null,
      seats: rideRequest.selectedSeats || [],
      availableSeats: vehicleTrip ? vehicleTrip.seats.filter(s => s.status === 'available').length : 0
    }
  });

  await notifyRideUpdate(rideRequest.passenger, 'ride_accepted', {
    driverName: `${req.user.firstName} ${req.user.lastName}`,
    vehicleInfo: `${vehicle.color} ${vehicle.make} ${vehicle.model}`,
    tripId: trip._id
  });

  logger.info('Ride accepted', { rideRequestId, tripId: trip._id, driverId: driver._id });

  res.json({ message: 'Ride accepted', trip });
});

exports.declineRideRequest = asyncHandler(async (req, res) => {
  const { rideRequestId } = req.params;

  const rideRequest = await RideRequest.findById(rideRequestId);
  if (!rideRequest) {
    return res.status(404).json({ error: 'Ride request not found' });
  }

  res.json({ message: 'Ride declined' });
});

exports.cancelRideRequest = asyncHandler(async (req, res) => {
  const { rideRequestId } = req.params;
  const { cancellationReason } = req.body;

  const existingRideRequest = await RideRequest.findOne({
    _id: rideRequestId,
    passenger: req.user._id
  });

  if (!existingRideRequest) {
    return res.status(404).json({ error: 'Ride request not found' });
  }

  if (existingRideRequest.status === 'cancelled' && existingRideRequest.cancelledBy === 'passenger') {
    return res.json({ message: 'Ride already cancelled' });
  }

  if (existingRideRequest.status === 'in_progress') {
    return res.status(409).json({ error: 'A trip cannot be cancelled after it has started' });
  }

  const activeTrip = await Trip.exists({
    rideRequest: existingRideRequest._id,
    status: 'in_progress'
  });
  if (activeTrip) {
    return res.status(409).json({ error: 'A trip cannot be cancelled after it has started' });
  }

  if (!['pending', 'accepted'].includes(existingRideRequest.status)) {
    return res.status(400).json({ error: 'Cannot cancel this ride' });
  }

  const rideRequest = await RideRequest.findOneAndUpdate(
    {
      _id: existingRideRequest._id,
      passenger: req.user._id,
      status: { $in: ['pending', 'accepted'] }
    },
    {
      $set: {
        status: 'cancelled',
        cancellationReason,
        cancelledBy: 'passenger',
        cancelledAt: new Date()
      }
    },
    { new: true }
  );
  if (!rideRequest) {
    const latestRideRequest = await RideRequest.findById(existingRideRequest._id).select('status cancelledBy');
    if (latestRideRequest?.status === 'cancelled' && latestRideRequest.cancelledBy === 'passenger') {
      return res.json({ message: 'Ride already cancelled' });
    }
    if (latestRideRequest?.status === 'in_progress') {
      return res.status(409).json({ error: 'A trip cannot be cancelled after it has started' });
    }
    return res.status(400).json({ error: 'Cannot cancel this ride' });
  }

  // === SHARED RIDE: Release seats on VehicleTrip ===
  if (rideRequest.vehicleTrip) {
    const seatIds = rideRequest.selectedSeats || [];
    const farePerSeat = (rideRequest.estimatedFare || 0) / Math.max(seatIds.length, 1);
    for (const seatId of seatIds) {
      await VehicleTrip.findOneAndUpdate(
        { _id: rideRequest.vehicleTrip, 'seats.seatId': seatId },
        {
          $set: { 'seats.$.status': 'available', 'seats.$.passenger': null, 'seats.$.rideRequest': null },
          $pull: { passengers: rideRequest._id },
          $inc: { totalCollected: -farePerSeat }
        }
      );
    }
    // If no passengers left, cancel the VehicleTrip
    const updatedTrip = await VehicleTrip.findById(rideRequest.vehicleTrip);
    if (updatedTrip && updatedTrip.passengers.length === 0) {
      updatedTrip.status = 'cancelled';
      await updatedTrip.save();
    }
    logger.info('Shared ride seats released', { vehicleTripId: rideRequest.vehicleTrip, seats: seatIds });
  }

  const recentCancellations = await RideRequest.countDocuments({
    passenger: req.user._id,
    status: 'cancelled',
    cancelledAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
  });
  if (recentCancellations >= 3) {
    const existing = await SuspiciousActivity.findOne({
      user: req.user._id,
      type: 'multiple_cancellations',
      status: { $in: ['detected', 'investigating'] },
      detectedAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) }
    });
    if (!existing) {
      await SuspiciousActivity.create({
        user: req.user._id,
        type: 'multiple_cancellations',
        severity: 'medium',
        description: `${recentCancellations} cancellations in 24 hours`,
        status: 'detected',
        cancellationCount: recentCancellations,
        timeWindow: '1day'
      });
    }
  }

  if (rideRequest.driver) {
    const driver = await Driver.findById(rideRequest.driver);
    if (driver) {
      // For shared trips, only make driver available if VehicleTrip has no more passengers
      if (rideRequest.vehicleTrip) {
        const updatedVT = await VehicleTrip.findById(rideRequest.vehicleTrip);
        if (!updatedVT || updatedVT.status === 'completed' || updatedVT.status === 'cancelled' || updatedVT.passengers.length === 0) {
          driver.isAvailable = true;
          driver.currentTrip = null;
        }
      } else {
        driver.isAvailable = true;
        driver.currentTrip = null;
      }
      await driver.save();
    }

    if (driver?.user) {
      await notifyRideUpdate(driver.user, 'ride_cancelled', {
        rideRequestId: rideRequest._id,
        reason: cancellationReason
      });

      getOptionalIO()?.to(`user_${driver.user}`).emit('ride_cancelled', {
        rideRequestId: rideRequest._id,
        passengerId: req.user._id,
        reason: cancellationReason
      });
    }
  } else if (rideRequest.selectedDriver) {
    const selectedDriver = await Driver.findById(rideRequest.selectedDriver).select('user');
    if (selectedDriver?.user) {
      await notifyRideUpdate(selectedDriver.user, 'ride_cancelled', {
        rideRequestId: rideRequest._id,
        reason: cancellationReason
      });
      getOptionalIO()?.to(`user_${selectedDriver.user}`).emit('ride_cancelled', {
        rideRequestId: rideRequest._id,
        passengerId: req.user._id,
        reason: cancellationReason
      });
    }
  }

  logger.info('Ride cancelled', { rideRequestId, reason: cancellationReason });

  res.json({ message: 'Ride cancelled' });
});

exports.getAvailableRides = asyncHandler(async (req, res) => {
  const { pickup, dropoff, rideType } = req.query;
  let parsedPickup;
  let parsedDropoff;
  if (pickup && dropoff) {
    try {
      parsedPickup = JSON.parse(pickup);
      parsedDropoff = JSON.parse(dropoff);
    } catch {
      return res.status(400).json({ error: 'Invalid pickup or dropoff coordinates format' });
    }
    if (!Array.isArray(parsedPickup) || parsedPickup.length !== 2 || !Array.isArray(parsedDropoff) || parsedDropoff.length !== 2) {
      return res.status(400).json({ error: 'Pickup and dropoff must be [lat, lng] arrays' });
    }
  }

  const driver = await Driver.findOne({ user: req.user._id }).select('_id');
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }
  const query = {
    status: 'pending',
    $or: [
      { selectedDriver: driver._id },
      { selectedDriver: null, driverSelectionPending: { $ne: true } }
    ]
  };

  if (rideType) {
    query.rideType = rideType;
  }

  if (pickup && dropoff) {
    // Frontend sends [lat, lon], MongoDB needs [lng, lat]
    const toLngLat = (c) => [Number(c[1]), Number(c[0])];
    query.$and = [
      { 'pickupLocation.coordinates': { $near: { $geometry: { type: 'Point', coordinates: toLngLat(parsedPickup) }, $maxDistance: 10000 } } },
      { 'dropoffLocation.coordinates': { $near: { $geometry: { type: 'Point', coordinates: toLngLat(parsedDropoff) }, $maxDistance: 10000 } } }
    ];
  }

  const rides = await RideRequest.find(query)
    .populate('passenger', 'firstName lastName averageRating')
    .sort({ createdAt: -1 })
    .limit(20);

  res.json({ rides });
});

exports.getRideRequest = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const rideRequest = await RideRequest.findById(id)
    .select('-passengerTickets.nationalId -passengerTickets.ticketToken')
    .populate('passenger', 'firstName lastName phoneNumber averageRating')
    .populate('driver', 'user licenseNumber')
    .populate({
      path: 'driver',
      populate: { path: 'user', select: 'firstName lastName phoneNumber averageRating' }
    })
    .populate({
      path: 'selectedDriver',
      populate: { path: 'user', select: 'firstName lastName' }
    });

  if (!rideRequest) {
    return res.status(404).json({ error: 'Ride request not found' });
  }

  const isPassenger = rideRequest.passenger && rideRequest.passenger._id.toString() === req.user._id.toString();
  const isDriver = rideRequest.driver?.user?._id?.toString() === req.user._id.toString();
  const isAssignedDriver = rideRequest.selectedDriver?.user?._id?.toString() === req.user._id.toString();
  const isPendingDriverView = req.user.role === 'driver' &&
    rideRequest.status === 'pending' &&
    (isAssignedDriver || (!rideRequest.selectedDriver && !rideRequest.driverSelectionPending));
  if (!isPassenger && !isDriver && !isPendingDriverView && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this ride request' });
  }

  res.json({ rideRequest });
});

exports.startTrip = asyncHandler(async (req, res) => {
  const { tripId } = req.params;

  const trip = await Trip.findById(tripId);
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  if (req.user.role !== 'admin') {
    const driver = await Driver.findOne({ user: req.user._id }).select('_id');
    if (!driver || trip.driver?.toString() !== driver._id.toString()) {
      return res.status(403).json({ error: 'Not authorized to start this trip' });
    }
  }

  const startTime = new Date();
  const startedTrip = await Trip.findOneAndUpdate(
    { _id: tripId, status: { $in: ['driver_arriving', 'driver_arrived'] } },
    { $set: { status: 'in_progress', startTime } },
    { new: true }
  );
  if (!startedTrip) {
    return res.status(409).json({ error: 'Trip is no longer available to start' });
  }

  // === SHARED RIDE: Update VehicleTrip status and notify all passengers ===
  const rideRequest = await RideRequest.findById(trip.rideRequest);
  if (rideRequest?.vehicleTrip) {
    await RideRequest.updateMany(
      { vehicleTrip: rideRequest.vehicleTrip, status: { $in: ['accepted', 'pending'] } },
      { $set: { status: 'in_progress' } }
    );
    await VehicleTrip.findByIdAndUpdate(rideRequest.vehicleTrip, {
      status: 'in_progress',
      departureTime: startTime
    });

    // Start & notify ALL trips/passengers on this VehicleTrip
    const allPassengers = await RideRequest.find({
      vehicleTrip: rideRequest.vehicleTrip,
      status: 'in_progress'
    });
    const allRrIds = allPassengers.map(rr => rr._id);
    await Trip.updateMany(
      { rideRequest: { $in: allRrIds }, _id: { $ne: trip._id }, status: { $in: ['driver_arriving', 'driver_arrived'] } },
      { $set: { status: 'in_progress', startTime } }
    );
    const pooledTrips = await Trip.find({ rideRequest: { $in: allRrIds } }).select('_id passenger rideRequest').lean();
    const tripByRr = new Map(pooledTrips.map(t => [t.rideRequest.toString(), t._id]));

    const io = getOptionalIO();
    io?.to(`trip_${tripId}`).emit('trip_status', {
      tripId: trip._id,
      status: 'in_progress',
      startTime
    });
    for (const rr of allPassengers) {
      const passengerTripId = tripByRr.get(rr._id.toString()) || trip._id;
      io?.to(`user_${rr.passenger}`).emit('trip_status', {
        tripId: passengerTripId,
        vehicleTripId: rideRequest.vehicleTrip,
        status: 'in_progress',
        startTime
      });
      await notifyRideUpdate(rr.passenger, 'trip_started', {
        tripId: passengerTripId,
        vehicleTripId: rideRequest.vehicleTrip
      });
    }
  } else {
    if (rideRequest && rideRequest.status !== 'in_progress') {
      rideRequest.status = 'in_progress';
      await rideRequest.save();
    }
    await notifyRideUpdate(trip.passenger, 'trip_started', {
      tripId: trip._id
    });

    const io = getOptionalIO();
    io?.to(`trip_${tripId}`).emit('trip_status', {
      tripId: trip._id,
      status: 'in_progress',
      startTime
    });
    io?.to(`user_${trip.passenger}`).emit('trip_status', {
      tripId: trip._id,
      status: 'in_progress',
      startTime
    });
  }

  logger.info('Trip started', { tripId });

  res.json({ message: 'Trip started', trip: startedTrip });
});

exports.completeTrip = asyncHandler(async (req, res) => {
  const { tripId } = req.params;

  const trip = await Trip.findById(tripId);
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  if (req.user.role !== 'admin') {
    const driver = await Driver.findOne({ user: req.user._id }).select('_id');
    if (!driver || trip.driver?.toString() !== driver._id.toString()) {
      return res.status(403).json({ error: 'Not authorized to complete this trip' });
    }
  }

  trip.status = 'completed';
  trip.endTime = new Date();
  trip.liveShareTokenHash = undefined;
  trip.routeDeviationActive = false;
  trip.routeDeviationCount = 0;
  if (trip.startTime) {
    trip.actualDuration = Math.round((trip.endTime - trip.startTime) / 60000);
  }
  await trip.save();

  const rideRequest = await RideRequest.findById(trip.rideRequest);

  // === SHARED RIDE: Complete VehicleTrip and all pooled passenger trips ===
  let vehicleTrip = null;
  let remainingPassengers = [];
  if (rideRequest?.vehicleTrip) {
    vehicleTrip = await VehicleTrip.findById(rideRequest.vehicleTrip);
    if (vehicleTrip) {
      remainingPassengers = await RideRequest.find({
        vehicleTrip: vehicleTrip._id,
        _id: { $ne: rideRequest._id },
        status: { $in: ['accepted', 'pending', 'in_progress'] }
      });

      // Mark all reserved seats on this VehicleTrip as occupied and clear active passengers list
      await VehicleTrip.updateOne(
        { _id: vehicleTrip._id },
        {
          $set: {
            'seats.$[elem].status': 'occupied',
            status: 'completed',
            passengers: []
          }
        },
        { arrayFilters: [{ 'elem.status': 'reserved' }] }
      );

      if (remainingPassengers.length > 0) {
        const remIds = remainingPassengers.map(rr => rr._id);
        await RideRequest.updateMany(
          { _id: { $in: remIds } },
          { $set: { status: 'completed' } }
        );
        await Trip.updateMany(
          { rideRequest: { $in: remIds }, status: { $ne: 'completed' } },
          {
            $set: {
              status: 'completed',
              endTime: trip.endTime,
              actualDuration: trip.actualDuration,
              routeDeviationActive: false,
              routeDeviationCount: 0
            },
            $unset: { liveShareTokenHash: 1 }
          }
        );
      }
    }
  }

  const driver = await Driver.findById(trip.driver);
  if (driver) {
    driver.isAvailable = true;
    driver.currentTrip = null;
    driver.totalTrips += 1;
    await driver.save();
  }

  // Update rideRequest status
  if (rideRequest) {
    rideRequest.status = 'completed';
    await rideRequest.save();
  }

  await notifyRideUpdate(trip.passenger, 'trip_completed', {
    tripId: trip._id,
    fare: trip.fare
  });

  const io = getOptionalIO();
  io?.to(`trip_${tripId}`).emit('trip_status', {
    tripId: trip._id,
    status: 'completed',
    fare: trip.fare,
    startTime: trip.startTime,
    endTime: trip.endTime,
    actualDistance: trip.actualDistance,
    actualDuration: trip.actualDuration
  });
  io?.to(`user_${trip.passenger}`).emit('trip_status', {
    tripId: trip._id,
    status: 'completed',
    fare: trip.fare,
    startTime: trip.startTime,
    endTime: trip.endTime,
    actualDistance: trip.actualDistance,
    actualDuration: trip.actualDuration,
    ride: trip
  });

  // === SHARED RIDE: Notify all remaining passengers on VehicleTrip ===
  if (vehicleTrip && remainingPassengers.length > 0) {
    const remTrips = await Trip.find({ rideRequest: { $in: remainingPassengers.map(r => r._id) } }).lean();
    const remTripMap = new Map(remTrips.map(t => [t.rideRequest.toString(), t]));
    for (const rr of remainingPassengers) {
      const remTrip = remTripMap.get(rr._id.toString());
      io?.to(`user_${rr.passenger}`).emit('trip_status', {
        tripId: remTrip?._id || trip._id,
        vehicleTripId: vehicleTrip._id,
        status: 'completed',
        fare: remTrip?.fare || trip.fare,
        ride: remTrip || trip
      });
      io?.to(`user_${rr.passenger}`).emit('trip_completed', {
        vehicleTripId: vehicleTrip._id,
        message: 'Vehicle trip has ended'
      });
    }
  }

  logger.info('Trip completed', { tripId, fare: trip.fare?.totalFare });

  dispatchWebhooks('ride_completed', {
    tripId: trip._id,
    vehicleTripId: vehicleTrip?._id || null,
    passengerId: trip.passenger,
    driverId: trip.driver,
    fare: trip.fare?.totalFare || trip.fare || 0,
    completedAt: trip.endTime
  });

  try {
    const referralController = require('../referrals/referralController');
    await referralController.completeReferral(trip.passenger);
  } catch (err) {
    logger.warn('Failed to process referral completion', { error: err.message });
  }

  res.json({ message: 'Trip completed', trip });
});

const isExpiredUnpaidBooking = (booking, now = Date.now()) => {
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

const collapseExpiredUnpaidBookings = (bookings, now = Date.now()) => {
  const collapsed = [];
  const expiredByTrip = new Map();

  for (const booking of bookings) {
    if (!isExpiredUnpaidBooking(booking, now)) {
      collapsed.push(booking);
      continue;
    }
    const tripId = booking.vehicleTrip?._id || booking.vehicleTrip;
    const key = tripId ? `trip:${tripId}` : `booking:${booking._id}`;
    const existing = expiredByTrip.get(key);
    if (!existing) {
      const entry = { booking, groupedCount: 1 };
      expiredByTrip.set(key, entry);
      collapsed.push(entry);
    } else {
      existing.groupedCount += 1;
      if (new Date(booking.createdAt).getTime() > new Date(existing.booking.createdAt).getTime()) {
        existing.booking = booking;
      }
    }
  }

  return collapsed.map((item) => {
    if (item.booking) {
      const obj = item.booking.toObject ? item.booking.toObject() : { ...item.booking };
      obj.groupedAttemptsCount = item.groupedCount;
      return obj;
    }
    return item;
  });
};

const getIntercityHistoryStatus = (booking) => {
  if (['cancelled', 'expired', 'refunded'].includes(booking.bookingStatus)) return 'cancelled';
  if (isExpiredUnpaidBooking(booking)) return 'cancelled';
  if (booking.vehicleTrip?.status === 'completed') return 'completed';
  if (booking.vehicleTrip?.status === 'cancelled') return 'cancelled';
  if (['reserved', 'confirmed', 'checked_in'].includes(booking.bookingStatus)) return 'active';
  return 'pending';
};

const parseHistoryDateBoundary = (dateStr, endOfDay = false, tzOffsetMinutes = 0) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const [year, month, day] = String(dateStr).split('-').map(Number);
  const offset = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : 0;
  const utcMs = Date.UTC(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0
  );
  return new Date(utcMs + offset * 60_000);
};

exports.requestTripRefund = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.tripId)) {
    return res.status(400).json({ error: 'Invalid trip ID' });
  }
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason) return res.status(400).json({ error: 'Refund request reason is required' });
  if (reason.length > 1000) return res.status(400).json({ error: 'Refund request reason must be 1000 characters or fewer' });

  const trip = await Trip.findOne({
    _id: req.params.tripId,
    passenger: req.user._id
  }).populate('passenger', 'firstName lastName');
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (!['completed', 'cancelled'].includes(trip.status)) {
    return res.status(409).json({ error: 'Refund requests are available only for completed or cancelled trips' });
  }
  if (trip.refundStatus === 'pending') {
    return res.status(409).json({ error: 'A refund request is already pending for this trip' });
  }

  const payment = await Payment.findOne({
    trip: trip._id,
    type: 'trip_payment',
    status: { $in: ['completed', 'refunded'] }
  }).sort({ createdAt: -1 });
  if (!payment) return res.status(409).json({ error: 'No completed payment is available for refund' });

  const remainingAmount = Math.round(
    Math.max(0, Number(payment.amount) - Number(payment.refundedAmount || 0)) * 100
  ) / 100;
  if (remainingAmount <= 0) {
    return res.status(409).json({ error: 'No refundable balance remains for this trip' });
  }

  const request = await Trip.findOneAndUpdate(
    {
      _id: trip._id,
      passenger: req.user._id,
      status: { $in: ['completed', 'cancelled'] },
      refundStatus: { $ne: 'pending' }
    },
    {
      $set: {
        refundStatus: 'pending',
        refundAmount: remainingAmount,
        refundReason: reason,
        refundDecisionReason: null,
        refundRequestedAt: new Date(),
        refundProcessedAt: null,
        refundProcessedBy: null,
        refundDecidedAt: null,
        refundDecidedBy: null
      }
    },
    { new: true }
  );
  if (!request) return res.status(409).json({ error: 'Trip changed; refresh and try again' });

  await notifyAdmins({
    type: 'refund_pending',
    title: 'Passenger refund request',
    message: `${trip.passenger.firstName} ${trip.passenger.lastName} requested ETB ${remainingAmount.toFixed(2)} for a trip. Reason: ${reason}`,
    data: {
      tripId: trip._id,
      passengerId: trip.passenger._id,
      refundAmount: remainingAmount,
      reason
    }
  });

  res.status(201).json({
    message: 'Refund request submitted for admin review',
    refundStatus: request.refundStatus,
    refundAmount: request.refundAmount
  });
});

exports.getPassengerTrips = asyncHandler(async (req, res) => {
  const pageNum = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const { status, includeIntercity, search, fromDate, toDate, tzOffset } = req.query;
  const searchTerm = String(search || '').trim().toLowerCase();
  const fromBoundary = parseHistoryDateBoundary(fromDate, false, tzOffset);
  const toBoundary = parseHistoryDateBoundary(toDate, true, tzOffset);

  const query = { passenger: req.user._id };
  if (status === 'active') {
    query.status = { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] };
  } else if (status && status !== 'all') {
    query.status = status;
  }

  let allIntercityIds = [];
  let collapsedIntercity = [];
  if (includeIntercity === 'true') {
    const rawIntercityBookings = await RideRequest.find({
      passenger: req.user._id,
      rideType: 'intercity',
      vehicleTrip: { $ne: null },
      passengerHistoryHiddenAt: null
    })
      .populate('vehicleTrip', 'departureCity destinationCity departureTime estimatedArrivalTime status delayStatus vehicleType')
      .sort({ createdAt: -1 })
      .limit(500);

    allIntercityIds = rawIntercityBookings.map(booking => booking._id);
    collapsedIntercity = collapseExpiredUnpaidBookings(rawIntercityBookings);
  }

  if (allIntercityIds.length > 0) {
    query.rideRequest = { $nin: allIntercityIds };
  }

  const filteredIntercity = status && status !== 'all'
    ? collapsedIntercity.filter(booking => getIntercityHistoryStatus(booking) === status)
    : collapsedIntercity;

  const allStandardMeta = await Trip.find(query)
    .select('_id createdAt status fare paymentMethod pickupLocation.address dropoffLocation.address')
    .populate('passengerRating', 'rating')
    .sort({ createdAt: -1 })
    .lean();

  const matchesFilters = (createdAt, addresses) => {
    const dt = new Date(createdAt);
    if (fromBoundary && dt < fromBoundary) return false;
    if (toBoundary && dt > toBoundary) return false;
    if (searchTerm) {
      const haystacks = addresses.filter(Boolean).map(a => String(a).toLowerCase());
      if (!haystacks.some(text => text.includes(searchTerm))) return false;
    }
    return true;
  };

  const searchedStandardMeta = allStandardMeta.filter(item =>
    matchesFilters(item.createdAt, [item.pickupLocation?.address, item.dropoffLocation?.address])
  );
  const searchedIntercity = filteredIntercity.filter(item =>
    matchesFilters(item.createdAt, [
      item.pickupLocation?.address,
      item.dropoffLocation?.address,
      item.vehicleTrip?.departureCity,
      item.vehicleTrip?.destinationCity
    ])
  );

  const timeline = [
    ...searchedStandardMeta.map(item => ({ kind: 'trip', id: item._id, createdAt: item.createdAt })),
    ...searchedIntercity.map(item => ({ kind: 'intercity', item, createdAt: item.createdAt }))
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const combinedTotal = timeline.length;
  const skip = (pageNum - 1) * limitNum;
  const pageSlice = timeline.slice(skip, skip + limitNum);

  const pageTripIds = pageSlice.filter(entry => entry.kind === 'trip').map(entry => entry.id);
  const tripsById = new Map();
  if (pageTripIds.length > 0) {
    const populatedTrips = await Trip.find({ _id: { $in: pageTripIds } })
      .populate('driver', 'user')
      .populate({
        path: 'driver',
        populate: { path: 'user', select: 'firstName lastName phoneNumber averageRating totalRatings profilePhoto' }
      })
      .populate('passengerRating', 'rating comment')
      .populate('driverRating', 'rating comment')
      .populate('vehicle', 'make model color plateNumber')
      .lean();
    for (const t of populatedTrips) {
      tripsById.set(String(t._id), t);
    }
  }

  const rawTrips = pageSlice
    .filter(entry => entry.kind === 'trip')
    .map(entry => tripsById.get(String(entry.id)))
    .filter(Boolean);
  const pagePayments = pageTripIds.length > 0
    ? await Payment.find({
      trip: { $in: pageTripIds },
      type: 'trip_payment',
      status: { $in: ['completed', 'refunded'] }
    }).sort({ createdAt: -1 }).lean()
    : [];
  const paymentsByTrip = new Map();
  for (const payment of pagePayments) {
    const key = String(payment.trip);
    if (!paymentsByTrip.has(key)) paymentsByTrip.set(key, payment);
  }
  const trips = rawTrips.map(trip => {
    const payment = paymentsByTrip.get(String(trip._id));
    const remainingRefundableAmount = payment
      ? Math.round(Math.max(0, Number(payment.amount) - Number(payment.refundedAmount || 0)) * 100) / 100
      : 0;
    return {
      ...trip,
      remainingRefundableAmount,
      refundPaymentStatus: payment?.status || null
    };
  });
  const intercityBookings = pageSlice
    .filter(entry => entry.kind === 'intercity')
    .map(entry => entry.item);

  // Summary stats across all passenger activity (only paid/completed trips count toward totalSpent)
  const allStandardSpent = allStandardMeta
    .filter(t => t.status === 'completed')
    .reduce((sum, t) => sum + (Number(t.fare?.totalFare) || Number(t.fare?.total) || 0), 0);
  const allIntercitySpent = collapsedIntercity
    .filter(b => b.paymentStatus === 'completed' && !['cancelled', 'expired', 'refunded'].includes(b.bookingStatus))
    .reduce((sum, b) => sum + (Number(b.finalFare) || Number(b.estimatedFare) || 0), 0);
  const ratings = allStandardMeta
    .map(t => Number(t.passengerRating?.rating))
    .filter(r => Number.isFinite(r) && r > 0);
  const avgRating = ratings.length > 0
    ? (ratings.reduce((sum, r) => sum + r, 0) / ratings.length).toFixed(1)
    : '—';

  res.json({
    trips,
    intercityBookings,
    total: combinedTotal,
    page: pageNum,
    pages: Math.max(1, Math.ceil(combinedTotal / limitNum)),
    summary: {
      totalTrips: allStandardMeta.length + collapsedIntercity.length,
      totalSpent: Math.round((allStandardSpent + allIntercitySpent) * 100) / 100,
      avgRating
    }
  });
});

exports.getDriverTrips = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status } = req.query;

  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const query = { driver: driver._id };
  if (status) {
    query.status = status === 'pending'
      ? { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] }
      : status;
  }

  const trips = await Trip.find(query)
    .populate('passenger', 'firstName lastName averageRating')
    .populate('vehicle', 'make model color plateNumber')
    .populate('passengerRating', 'rating comment')
    .populate('driverRating', 'rating comment')
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await Trip.countDocuments(query);

  // Also include VehicleTrips this driver is running
  const vtQuery = { driver: req.user._id };
  if (status) {
    const statusMap = {
      active: { $in: ['scheduled', 'boarding', 'in_progress'] },
      pending: { $in: ['scheduled', 'boarding', 'in_progress'] },
      completed: 'completed',
      cancelled: 'cancelled'
    };
    if (statusMap[status]) vtQuery.status = statusMap[status];
  }
  const [vehicleTrips, settings] = await Promise.all([
    VehicleTrip.find(vtQuery)
      .populate('vehicle', 'make model color plateNumber vehicleType')
      .populate('passengers', 'passenger selectedSeats estimatedFare status')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit)),
    PlatformSettings.findOne({ isActive: true }).select('intercity.tripStartWindowMinutes intercity.departureGraceMinutes').lean()
  ]);
  const configuredStartWindow = settings?.intercity?.tripStartWindowMinutes;
  const tripStartWindowMinutes = Number.isInteger(configuredStartWindow) && configuredStartWindow >= 0 && configuredStartWindow <= 180
    ? configuredStartWindow
    : 30;
  const configuredDepartureGrace = settings?.intercity?.departureGraceMinutes;
  const departureGraceMinutes = Number.isInteger(configuredDepartureGrace) && configuredDepartureGrace >= 0 && configuredDepartureGrace <= 240
    ? configuredDepartureGrace
    : 30;

  res.json({ trips, vehicleTrips, tripStartWindowMinutes, departureGraceMinutes, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});

exports.getTripDetails = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const trip = await Trip.findById(id)
    .select('+liveShareTokenHash')
    .populate('rideRequest', 'route vehicleTrip')
    .populate('passenger', 'firstName lastName phoneNumber averageRating profilePhoto')
    .populate('driver', 'user licenseNumber averageRating')
    .populate({
      path: 'driver',
      populate: { path: 'user', select: 'firstName lastName phoneNumber averageRating profilePhoto' }
    })
    .populate('vehicle', 'make model color plateNumber vehicleType capacity')
    .populate('passengerRating', 'rating comment')
    .populate('driverRating', 'rating comment')
    .populate('payment');

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  const isPassenger = trip.passenger && trip.passenger._id.toString() === req.user._id.toString();
  const isDriver = trip.driver?.user?._id?.toString() === req.user._id.toString();
  if (!isPassenger && !isDriver && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this trip' });
  }

  const tripData = trip.toObject();
  tripData.isLiveShared = Boolean(tripData.liveShareTokenHash);
  delete tripData.liveShareTokenHash;
  res.json({ trip: tripData });
});

exports.createLiveShare = asyncHandler(async (req, res) => {
  const trip = await Trip.findById(req.params.tripId).select('+liveShareTokenHash');
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }
  if (trip.passenger.toString() !== req.user._id.toString()) {
    return res.status(403).json({ error: 'Only the passenger can share this trip' });
  }
  if (!['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status)) {
    return res.status(409).json({ error: 'Live sharing is available only while the trip is active' });
  }

  const { token, tokenHash } = createLiveShareToken();
  trip.liveShareTokenHash = tokenHash;
  await trip.save();

  res.status(201).json({ token });
});

exports.revokeLiveShare = asyncHandler(async (req, res) => {
  const trip = await Trip.findById(req.params.tripId).select('+liveShareTokenHash');
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }
  if (trip.passenger.toString() !== req.user._id.toString()) {
    return res.status(403).json({ error: 'Only the passenger can revoke this trip share' });
  }

  trip.liveShareTokenHash = undefined;
  await trip.save();
  res.json({ message: 'Live trip sharing stopped' });
});

exports.getSharedTrip = asyncHandler(async (req, res) => {
  const token = String(req.body?.token || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(404).json({ error: 'Live trip not found' });
  }

  const trip = await Trip.findOne({ liveShareTokenHash: hashLiveShareToken(token) })
    .select('status rideType pickupLocation dropoffLocation actualDistance actualRoute startTime routeDeviationActive routeDeviationUpdatedAt')
    .populate('rideRequest', 'route')
    .populate({
      path: 'driver',
      select: 'user',
      populate: { path: 'user', select: 'firstName currentLocation' }
    })
    .lean();

  if (!trip) {
    return res.status(404).json({ error: 'Live trip not found or sharing has been revoked' });
  }
  if (!['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status)) {
    return res.status(410).json({ error: 'Live trip sharing has ended' });
  }

  const driverLocation = trip.driver?.user?.currentLocation;
  res.json({
    trip: {
      id: trip._id,
      status: trip.status,
      rideType: trip.rideType,
      pickupLocation: trip.pickupLocation,
      dropoffLocation: trip.dropoffLocation,
      route: trip.rideRequest?.route || null,
      actualDistance: trip.actualDistance,
      actualRoute: (trip.actualRoute || []).slice(-100).map(point => point.coordinates),
      startTime: trip.startTime,
      routeDeviationActive: trip.routeDeviationActive,
      routeDeviationUpdatedAt: trip.routeDeviationUpdatedAt,
      driverLocation: driverLocation?.coordinates?.length === 2
        ? {
          coordinates: driverLocation.coordinates,
          accuracy: driverLocation.accuracy,
          updatedAt: driverLocation.updatedAt
        }
        : null
    }
  });
});

exports.confirmArrival = asyncHandler(async (req, res) => {
  const { tripId } = req.params;

  const trip = await Trip.findById(tripId);
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  if (req.user.role !== 'admin') {
    const driver = await Driver.findOne({ user: req.user._id }).select('_id');
    if (!driver || trip.driver?.toString() !== driver._id.toString()) {
      return res.status(403).json({ error: 'Not authorized to confirm arrival for this trip' });
    }
  }

  const arrivedTrip = await Trip.findOneAndUpdate(
    { _id: tripId, status: 'driver_arriving' },
    { $set: { status: 'driver_arrived' } },
    { new: true }
  );
  if (!arrivedTrip) {
    if (trip.status === 'driver_arrived') {
      return res.json({ message: 'Arrival already confirmed' });
    }
    return res.status(409).json({ error: 'Trip is no longer waiting for driver arrival' });
  }

  await notifyRideUpdate(arrivedTrip.passenger, 'driver_arrived', {
    tripId: arrivedTrip._id
  });

  const io = getOptionalIO();
  io?.to(`trip_${tripId}`).emit('trip_status', {
    tripId: arrivedTrip._id,
    status: 'driver_arrived'
  });
  io?.to(`user_${arrivedTrip.passenger}`).emit('trip_status', {
    tripId: arrivedTrip._id,
    status: 'driver_arrived'
  });

  logger.info('Driver arrived at pickup', { tripId });

  res.json({ message: 'Arrival confirmed' });
});

exports.cancelTrip = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const { reason, cancelledBy } = req.body;

  let trip = await Trip.findById(tripId);
  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  const isPassenger = trip.passenger?.toString() === req.user._id.toString();
  if (req.user.role !== 'admin') {
    const driver = isPassenger ? null : await Driver.findOne({ user: req.user._id }).select('_id');
    const isDriver = driver && trip.driver?.toString() === driver._id.toString();
    if (!isPassenger && !isDriver) {
      return res.status(403).json({ error: 'Not authorized to cancel this trip' });
    }
  }

  const rideRequest = await RideRequest.findById(trip.rideRequest);
  if (isPassenger && (trip.status === 'in_progress' || rideRequest?.status === 'in_progress')) {
    return res.status(409).json({ error: 'A trip cannot be cancelled after it has started' });
  }

  if (trip.status === 'completed' || trip.status === 'cancelled') {
    return res.status(400).json({ error: 'Cannot cancel this trip' });
  }

  const cancellableStatuses = isPassenger
    ? ['driver_arriving', 'driver_arrived']
    : ['driver_arriving', 'driver_arrived', 'in_progress'];
  const resolvedCancelledBy = cancelledBy || (isPassenger ? 'passenger' : req.user.role === 'admin' ? 'admin' : 'driver');
  const cancelledTrip = await Trip.findOneAndUpdate(
    { _id: tripId, status: { $in: cancellableStatuses } },
    {
      $set: {
        status: 'cancelled',
        cancellationReason: reason || null,
        cancelledBy: resolvedCancelledBy,
        cancelledAt: new Date(),
        routeDeviationActive: false,
        routeDeviationCount: 0
      },
      $unset: { liveShareTokenHash: 1 }
    },
    { new: true }
  );
  if (!cancelledTrip) {
    const latestTrip = await Trip.findById(tripId).select('status');
    if (isPassenger && latestTrip?.status === 'in_progress') {
      return res.status(409).json({ error: 'A trip cannot be cancelled after it has started' });
    }
    return res.status(400).json({ error: 'Cannot cancel this trip' });
  }
  trip = cancelledTrip;

  if (rideRequest) {
    rideRequest.status = 'cancelled';
    rideRequest.cancelledBy = cancelledBy || (isPassenger ? 'passenger' : req.user.role === 'admin' ? 'system' : 'driver');
    rideRequest.cancellationReason = reason;
    await rideRequest.save();

    // === SHARED RIDE: Release seats on VehicleTrip ===
    if (rideRequest.vehicleTrip) {
      const seatIds = rideRequest.selectedSeats || [];
      const farePerSeat = (rideRequest.estimatedFare || 0) / Math.max(seatIds.length, 1);
      for (const seatId of seatIds) {
        await VehicleTrip.findOneAndUpdate(
          { _id: rideRequest.vehicleTrip, 'seats.seatId': seatId },
          {
            $set: { 'seats.$.status': 'available', 'seats.$.passenger': null, 'seats.$.rideRequest': null },
            $pull: { passengers: rideRequest._id },
            $inc: { totalCollected: -farePerSeat }
          }
        );
      }
      // If no passengers left, cancel the VehicleTrip
      const updatedVT = await VehicleTrip.findById(rideRequest.vehicleTrip);
      if (updatedVT && updatedVT.passengers.length === 0) {
        updatedVT.status = 'cancelled';
        await updatedVT.save();
      }
    }
  }

  const driver = await Driver.findById(trip.driver);
  if (driver) {
    // For shared trips, only make driver available if VehicleTrip is done
    if (rideRequest?.vehicleTrip) {
      const updatedVT = await VehicleTrip.findById(rideRequest.vehicleTrip);
      if (!updatedVT || updatedVT.status === 'completed' || updatedVT.status === 'cancelled' || updatedVT.passengers.length === 0) {
        driver.isAvailable = true;
        driver.currentTrip = null;
      }
    } else {
      driver.isAvailable = true;
      driver.currentTrip = null;
    }
    await driver.save();
  }

  await notifyRideUpdate(trip.passenger, 'ride_cancelled', {
    tripId: trip._id,
    reason: reason || 'Trip cancelled'
  });

  const io = getOptionalIO();
  io?.to(`trip_${tripId}`).emit('trip_status', {
    tripId: trip._id,
    status: 'cancelled'
  });
  io?.to(`user_${trip.passenger}`).emit('trip_status', {
    tripId: trip._id,
    status: 'cancelled'
  });

  logger.info('Trip cancelled by driver', { tripId, reason });

  res.json({ message: 'Trip cancelled' });
});

exports.getDriverStats = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver not found' });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const todayTrips = await Trip.countDocuments({
    driver: driver._id,
    status: 'completed',
    createdAt: { $gte: today }
  });

  const allTimeTrips = await Trip.countDocuments({
    driver: driver._id,
    status: 'completed'
  });

  const todayPayments = await Payment.aggregate([
    {
      $match: {
        driver: driver._id,
        status: 'completed',
        paidAt: { $gte: today }
      }
    },
    {
      $group: {
        _id: null,
        todayEarnings: { $sum: '$driverEarnings' }
      }
    }
  ]);

  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - today.getDay());
  const weekPayments = await Payment.aggregate([
    {
      $match: {
        driver: driver._id,
        status: 'completed',
        paidAt: { $gte: weekStart }
      }
    },
    {
      $group: {
        _id: null,
        weekEarnings: { $sum: '$driverEarnings' }
      }
    }
  ]);

  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthPayments = await Payment.aggregate([
    {
      $match: {
        driver: driver._id,
        status: 'completed',
        paidAt: { $gte: monthStart }
      }
    },
    {
      $group: {
        _id: null,
        monthEarnings: { $sum: '$driverEarnings' }
      }
    }
  ]);

  const recentTrips = await Trip.find({ driver: driver._id })
    .populate('passenger', 'firstName lastName averageRating phoneNumber')
    .sort({ createdAt: -1 })
    .limit(5);

  const vehicle = await Vehicle.findOne({
    driver: driver._id,
    isActive: true,
    status: 'active',
    $or: [
      { ownershipType: { $ne: 'third_party_owned' } },
      { ownerVerificationStatus: 'verified' }
    ]
  });

  res.json({
    todayTrips,
    allTimeTrips,
    todayEarnings: todayPayments[0]?.todayEarnings || 0,
    weekEarnings: weekPayments[0]?.weekEarnings || 0,
    monthEarnings: monthPayments[0]?.monthEarnings || 0,
    totalEarnings: driver.totalEarnings,
    availableBalance: driver.availableBalance,
    averageRating: driver.user?.averageRating || 0,
    totalTrips: driver.totalTrips,
    vehicle: vehicle ? {
      type: vehicle.vehicleType,
      make: vehicle.make,
      model: vehicle.model,
      color: vehicle.color,
      plateNumber: vehicle.plateNumber
    } : null,
    recentTrips
  });
});

// === SHARED RIDE ENDPOINTS ===

exports.getSharedTrips = asyncHandler(async (req, res) => {
  const { destinationCity, departureCity, vehicleType, rideType = 'intercity', date } = req.query;

  const query = {
    status: { $in: ['scheduled', 'boarding'] },
    rideType,
    departureTime: { $gte: new Date(Date.now() - 30 * 60 * 1000) }
  };
  if (destinationCity) query.destinationCity = destinationCity;
  if (departureCity) query.departureCity = departureCity;
  if (vehicleType) query.vehicleType = vehicleType;
  if (date) {
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(`${date}T23:59:59.999`);
    if (!Number.isNaN(start.getTime())) query.departureTime = { $gte: start, $lte: end };
  }

  const trips = await VehicleTrip.find(query)
    .populate('vehicle', 'plateNumber make model color capacity vehicleType')
    .populate('driver', 'firstName lastName phoneNumber averageRating profilePhoto')
    .sort({ departureTime: 1 })
    .limit(20);

  const result = trips.map(t => ({
    _id: t._id,
    vehicle: t.vehicle,
    driver: t.driver,
    vehicleType: t.vehicleType,
    departureCity: t.departureCity,
    destinationCity: t.destinationCity,
    departureTerminal: t.departureTerminal,
    destinationTerminal: t.destinationTerminal,
    departureTime: t.departureTime,
    departureDate: t.departureDate,
    estimatedArrivalTime: t.estimatedArrivalTime,
    baggagePolicy: t.baggagePolicy,
    status: t.status,
    capacity: t.capacity,
    farePerSeat: t.farePerSeat,
    availableSeats: t.seats.filter(s => s.status === 'available').length,
    totalSeats: t.seats.length,
    seats: t.seats
  }));

  res.json({ sharedTrips: result });
});

exports.getVehicleTripSeats = asyncHandler(async (req, res) => {
  const { tripId } = req.params;

  const trip = await VehicleTrip.findById(tripId)
    .populate('vehicle', 'plateNumber make model color capacity')
    .populate('driver', 'firstName lastName averageRating');

  if (!trip) {
    return res.status(404).json({ error: 'Vehicle trip not found' });
  }

  res.json({
    trip: {
      _id: trip._id,
      vehicle: trip.vehicle,
      driver: trip.driver,
      vehicleType: trip.vehicleType,
      destinationCity: trip.destinationCity,
      departureTime: trip.departureTime,
      status: trip.status,
      capacity: trip.capacity,
      farePerSeat: trip.farePerSeat,
      seats: trip.seats,
      availableSeats: trip.seats.filter(s => s.status === 'available').length,
      occupiedSeats: trip.seats.filter(s => s.status === 'occupied').length,
      reservedSeats: trip.seats.filter(s => s.status === 'reserved').length
    }
  });
});
