const {
  calculateFare,
  getPricingContext,
  getSurgeMultiplierForConfig,
  selectPricingConfig
} = require('./pricingService');
const { matchDestinationCity } = require('./rideMatchingService');
const { getRoadRoute } = require('./routingService');

const DIRE_DAWA_COORDINATES = [9.6009, 41.8508];

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

const getCityCoordinates = async (city) => {
  const normalizedCity = String(city || '').trim().toLowerCase();
  if (['dire dawa', 'dire'].includes(normalizedCity)) return DIRE_DAWA_COORDINATES;

  const match = await matchDestinationCity(city);
  if (!match?.coordinates || match.coordinates.length !== 2) return null;
  const [longitude, latitude] = match.coordinates.map(Number);
  if (![longitude, latitude].every(Number.isFinite)) return null;
  return [latitude, longitude];
};

const calculateScheduledIntercityFare = async ({
  departureCity,
  destinationCity,
  departureTime,
  estimatedArrivalTime,
  vehicleType,
  fareOverrideEnabled = false,
  farePerSeat
}) => {
  const useOverride = fareOverrideEnabled === true || fareOverrideEnabled === 'true';
  const overrideFare = Number(farePerSeat);
  if (useOverride && (!Number.isFinite(overrideFare) || overrideFare <= 0)) {
    throw badRequest('Manual ticket price must be greater than zero');
  }

  const [departureCoordinates, destinationCoordinates] = await Promise.all([
    getCityCoordinates(departureCity),
    getCityCoordinates(destinationCity)
  ]);
  if (!departureCoordinates || !destinationCoordinates) {
    if (useOverride) {
      return {
        farePerSeat: Math.round(overrideFare * 100) / 100,
        farePricing: {
          source: 'override',
          distanceKm: null,
          durationMinutes: null,
          routeSource: null,
          pricingConfig: null,
          calculatedFarePerSeat: null,
          fareBreakdown: null
        }
      };
    }
    throw badRequest('Could not calculate a tariff for this route. Choose a recognized city or enable a manual price override.');
  }

  const route = await getRoadRoute(departureCoordinates, destinationCoordinates, 'intercity');
  let durationMinutes = route.durationMinutes;
  const departure = new Date(departureTime);
  const arrival = estimatedArrivalTime ? new Date(estimatedArrivalTime) : null;
  if (arrival && !Number.isNaN(departure.getTime()) && arrival > departure) {
    durationMinutes = Math.max(Math.round((arrival - departure) / 60000), 1);
  }

  const pricingContext = await getPricingContext(departureCoordinates);
  const pricingConfig = selectPricingConfig(
    pricingContext.configs,
    'intercity',
    vehicleType,
    departureCity,
    destinationCity
  );
  const fareBreakdown = calculateFare(
    'intercity',
    route.distanceKm,
    durationMinutes,
    getSurgeMultiplierForConfig(pricingConfig),
    pricingConfig
  );
  const calculatedFarePerSeat = fareBreakdown.totalFare;

  return {
    farePerSeat: useOverride
      ? Math.round(overrideFare * 100) / 100
      : calculatedFarePerSeat,
    farePricing: {
      source: useOverride ? 'override' : 'tariff',
      distanceKm: route.distanceKm,
      durationMinutes,
      routeSource: route.source,
      pricingConfig: pricingConfig?._id || null,
      pricingScope: pricingConfig?.departureCity && pricingConfig?.destinationCity
        ? 'route'
        : 'generic',
      calculatedFarePerSeat,
      fareBreakdown
    }
  };
};

module.exports = { calculateScheduledIntercityFare };
