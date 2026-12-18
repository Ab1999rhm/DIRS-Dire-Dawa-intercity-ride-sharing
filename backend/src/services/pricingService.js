const PricingConfigModel = require('../models/PricingConfig');
const PlatformSettings = require('../models/PlatformSettings');
const ServiceZone = require('../models/ServiceZone');
const { getVehicleCategories } = require('./vehicleCategoryService');

const PricingConfig = {
  intra_city: {
    baseFare: parseFloat(process.env.BASE_FARE_INTRA_CITY) || 50,
    perKmRate: parseFloat(process.env.PER_KM_RATE_INTRA_CITY) || 15,
    perMinuteRate: 2,
    minimumFare: 30,
    surgeThreshold: 0.8,
    surgeMultiplier: parseFloat(process.env.SURGE_MULTIPLIER) || 1.5
  },
  intraCity: {
    baseFare: parseFloat(process.env.BASE_FARE_INTRA_CITY) || 50,
    perKmRate: parseFloat(process.env.PER_KM_RATE_INTRA_CITY) || 15,
    perMinuteRate: 2,
    minimumFare: 30,
    surgeThreshold: 0.8,
    surgeMultiplier: parseFloat(process.env.SURGE_MULTIPLIER) || 1.5
  },
  intercity: {
    baseFare: parseFloat(process.env.BASE_FARE_INTER_CITY) || 150,
    perKmRate: parseFloat(process.env.PER_KM_RATE_INTER_CITY) || 20,
    perMinuteRate: 3,
    minimumFare: 100,
    surgeThreshold: 0.85,
    surgeMultiplier: parseFloat(process.env.SURGE_MULTIPLIER) || 1.5
  },
  commission: parseFloat(process.env.PLATFORM_COMMISSION) || 15
};

const getNonNegativeEnvNumber = (key, fallback) => {
  const rawValue = process.env[key];
  if (rawValue === undefined || rawValue.trim() === '') return fallback;
  const value = Number(rawValue);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${key} must be a non-negative number`);
  }
  return value;
};

const ChapaFeeConfig = {
  processingFeeRate: getNonNegativeEnvNumber('CHAPA_FEE_PERCENT', 2.5),
  processingFeeFixed: getNonNegativeEnvNumber('CHAPA_FEE_FIXED_ETB', 2)
};

const getPlatformTaxSettings = async () => {
  const settings = await PlatformSettings.findOne({ isActive: true })
    .select('taxes commission.platformRate')
    .lean();
  const configuredRate = Number(settings?.commission?.platformRate);
  return {
    ...(settings?.taxes || {}),
    platformCommissionRate: Number.isFinite(configuredRate) && configuredRate >= 0 && configuredRate <= 1
      ? configuredRate
      : PricingConfig.commission / 100
  };
};

const getPlatformCommissionRate = async (session) => {
  let query = PlatformSettings.findOne({ isActive: true }).select('commission.platformRate');
  if (session) query = query.session(session);
  const settings = await query.lean();
  const configuredRate = Number(settings?.commission?.platformRate);
  return Number.isFinite(configuredRate) && configuredRate >= 0 && configuredRate <= 1
    ? configuredRate
    : PricingConfig.commission / 100;
};

const roundMoney = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

const normalizeRideType = (rideType) => {
  if (rideType === 'intraCity' || rideType === 'intra_city') return 'intra_city';
  if (rideType === 'intercity' || rideType === 'inter_city') return 'intercity';
  throw new Error(`Unsupported ride type: ${rideType}`);
};

const getPricingContext = async (coordinates) => {
  const vehicleCategories = await getVehicleCategories();
  if (
    !Array.isArray(coordinates)
    || coordinates.length !== 2
    || !coordinates.every((coordinate) => Number.isFinite(Number(coordinate)))
  ) {
    return { zoneId: null, configs: [], vehicleCategories };
  }

  const [latitude, longitude] = coordinates.map(Number);
  const zone = await ServiceZone.findOne({
    isActive: true,
    isBlackoutZone: false,
    boundaries: {
      $geoIntersects: {
        $geometry: {
          type: 'Point',
          coordinates: [longitude, latitude]
        }
      }
    }
  }).sort({ priority: -1 }).select('_id').lean();

  if (!zone) return { zoneId: null, configs: [], vehicleCategories };

  const now = new Date();
  const configs = await PricingConfigModel.find({
    zoneId: zone._id,
    vehicleType: { $in: [...vehicleCategories.map((category) => category.name), 'all'] },
    isActive: true,
    effectiveFrom: { $lte: now },
    $and: [
      {
        $or: [
          { rideType: { $in: ['intra_city', 'intercity', 'all'] } },
          { rideType: { $exists: false } }
        ]
      },
      {
        $or: [
          { effectiveUntil: null },
          { effectiveUntil: { $gt: now } }
        ]
      }
    ]
  }).sort({ effectiveFrom: -1, updatedAt: -1 }).lean();

  return { zoneId: zone._id, configs, vehicleCategories };
};

const normalizeRouteCity = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, '')
  .replace(/\s+/g, ' ');

const selectPricingConfig = (configs, rideType, vehicleType, departureCity = null, destinationCity = null) => {
  const normalizedRideType = normalizeRideType(rideType);
  const routeDeparture = normalizeRouteCity(departureCity);
  const routeDestination = normalizeRouteCity(destinationCity);
  const matches = configs.filter((config) => {
    const configRideType = config.rideType || 'all';
    return (configRideType === normalizedRideType || configRideType === 'all')
      && (config.vehicleType === vehicleType || config.vehicleType === 'all');
  });

  matches.sort((left, right) => {
    const specificity = (config) =>
      (config.vehicleType === vehicleType ? 2 : 0)
      + ((config.rideType || 'all') === normalizedRideType ? 1 : 0)
      + (
        routeDeparture
        && routeDestination
        && normalizeRouteCity(config.departureCity) === routeDeparture
        && normalizeRouteCity(config.destinationCity) === routeDestination
          ? 4
          : 0
      );
    return specificity(right) - specificity(left)
      || new Date(right.effectiveFrom || 0) - new Date(left.effectiveFrom || 0);
  });

  return matches[0] || null;
};

const getSurgeMultiplierForConfig = (config) => (
  config?.surgePricing?.enabled
    ? Number(config.surgePricing.multiplier) || 1
    : 1
);

const calculateFare = (rideType, distanceKm, durationMinutes, surgeMultiplier = 1, pricingConfig = null) => {
  const normalizedRideType = normalizeRideType(rideType);
  const defaults = PricingConfig[normalizedRideType];
  const config = pricingConfig || {
    baseFare: defaults.baseFare,
    perKmRate: defaults.perKmRate,
    perMinuteRate: defaults.perMinuteRate,
    minimumFare: defaults.minimumFare
  };
  const baseFare = Number(config.baseFare);
  const perKmRate = Number(config.perKmRate);
  const isLegacyGenericConfig = pricingConfig
    && (!pricingConfig.rideType || pricingConfig.rideType === 'all');
  const perMinuteRate = config.perMinuteRate == null
    || (isLegacyGenericConfig && Number(config.perMinuteRate) === 0)
    ? defaults.perMinuteRate
    : Number(config.perMinuteRate);
  const minimumFare = Number(config.minimumFare);
  const maximumFare = config.maximumFare == null ? null : Number(config.maximumFare);
  const configuredSurge = pricingConfig ? getSurgeMultiplierForConfig(pricingConfig) : surgeMultiplier;
  if (
    ![baseFare, perKmRate, perMinuteRate, minimumFare, configuredSurge].every(Number.isFinite)
    || (maximumFare !== null && !Number.isFinite(maximumFare))
    || [baseFare, perKmRate, perMinuteRate, minimumFare].some((amount) => amount < 0)
    || configuredSurge < 1
    || (maximumFare !== null && maximumFare < minimumFare)
  ) {
    throw new Error('Pricing configuration contains invalid fare values');
  }

  const distanceFare = distanceKm * perKmRate;
  const timeFare = durationMinutes * perMinuteRate;
  const subtotal = baseFare + distanceFare + timeFare;
  const minimumAppliedFare = Math.max(subtotal * configuredSurge, minimumFare);
  const totalFare = maximumFare === null
    ? minimumAppliedFare
    : Math.min(minimumAppliedFare, maximumFare);

  return {
    baseFare,
    distanceFare: Math.round(distanceFare * 100) / 100,
    timeFare: Math.round(timeFare * 100) / 100,
    surgeMultiplier: configuredSurge,
    totalFare: Math.round(totalFare * 100) / 100,
    minimumFare,
    maximumFare,
    currency: 'ETB'
  };
};

const calculateCommission = (totalFare, configuredPlatformRate) => {
  const platformRate = Number(configuredPlatformRate);
  const commissionRate = Number.isFinite(platformRate) && platformRate >= 0 && platformRate <= 1
    ? platformRate
    : PricingConfig.commission / 100;
  const commission = totalFare * commissionRate;
  const driverEarnings = totalFare - commission;

  return {
    platformCommission: roundMoney(commission),
    driverEarnings: roundMoney(driverEarnings),
    commissionRate: commissionRate * 100
  };
};

const calculateTripPaymentBreakdown = (fareAmount, method, taxes = {}) => {
  const fare = Number(fareAmount);
  if (!Number.isFinite(fare) || fare < 0) {
    throw new Error('Trip fare must be a non-negative number');
  }

  const { platformCommission, driverEarnings } = calculateCommission(fare, taxes.platformCommissionRate);
  const isChapa = method === 'chapa';
  const vatRate = taxes.vatEnabled ? Number(taxes.vatRate) || 0 : 0;
  const serviceTaxRate = taxes.serviceTaxEnabled ? Number(taxes.serviceTaxRate) || 0 : 0;
  const taxAmount = roundMoney(fare * (vatRate + serviceTaxRate) / 100);
  const paymentProcessingFee = isChapa
    ? roundMoney(fare * ChapaFeeConfig.processingFeeRate / 100 + ChapaFeeConfig.processingFeeFixed)
    : 0;

  return {
    fareAmount: roundMoney(fare),
    platformCommission,
    taxAmount,
    paymentProcessingFee,
    totalAmount: roundMoney(fare + taxAmount + paymentProcessingFee),
    driverEarnings
  };
};

const getSurgeMultiplier = (rideType, activeRequestsCount, availableDriversCount) => {
  const config = PricingConfig[rideType];
  const ratio = activeRequestsCount / Math.max(availableDriversCount, 1);

  if (ratio >= config.surgeThreshold) {
    return config.surgeMultiplier;
  }
  return 1;
};

const calculateTotalFare = (distanceMeters, durationSeconds, rideType) => {
  const distanceKm = distanceMeters / 1000;
  const durationMinutes = durationSeconds / 60;
  return calculateFare(rideType, distanceKm, durationMinutes);
};

module.exports = {
  PricingConfig,
  getPricingContext,
  selectPricingConfig,
  getSurgeMultiplierForConfig,
  normalizeRideType,
  ChapaFeeConfig,
  calculateFare,
  calculateTotalFare,
  calculateCommission,
  calculateTripPaymentBreakdown,
  getPlatformTaxSettings,
  getPlatformCommissionRate,
  getSurgeMultiplier
};
