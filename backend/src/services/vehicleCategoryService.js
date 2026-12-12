const VehicleCategory = require('../models/VehicleCategory');

const DEFAULT_VEHICLE_CATEGORIES = [
  {
    name: 'bajaj',
    displayName: 'Bajaj',
    capacity: { passengers: 3, luggage: 1 },
    serviceType: 'intra_city'
  },
  {
    name: 'car',
    displayName: 'Car',
    capacity: { passengers: 4, luggage: 2 },
    serviceType: 'both'
  },
  {
    name: 'minivan',
    displayName: 'Minivan',
    capacity: { passengers: 7, luggage: 4 },
    serviceType: 'both'
  },
  {
    name: 'minibus',
    displayName: 'Minibus',
    capacity: { passengers: 16, luggage: 8 },
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  },
  {
    name: 'bus',
    displayName: 'Bus',
    capacity: { passengers: 30, luggage: 15 },
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  },
  {
    name: 'hiace',
    displayName: 'Hiace',
    capacity: { passengers: 12, luggage: 6 },
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  },
  {
    name: 'coach_bus',
    displayName: 'Coach Bus',
    capacity: { passengers: 30, luggage: 20 },
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  },
  {
    name: 'vip_bus',
    displayName: 'VIP Bus',
    capacity: { passengers: 24, luggage: 12 },
    serviceType: 'intercity',
    supportsSharedSeats: true,
    supportsSeatSelection: true
  }
];

const defaultsByName = new Map(DEFAULT_VEHICLE_CATEGORIES.map((category) => [category.name, category]));

const normalizeVehicleCategory = (category) => {
  const name = String(category.name || '').trim().toLowerCase();
  const defaults = defaultsByName.get(name) || {
    name,
    displayName: category.displayName || name,
    capacity: { passengers: 4, luggage: 2 },
    serviceType: 'both',
    supportsSharedSeats: false,
    supportsSeatSelection: false
  };

  return {
    ...defaults,
    ...category,
    name,
    displayName: category.displayName || defaults.displayName,
    capacity: { ...defaults.capacity, ...(category.capacity || {}) },
    serviceType: category.serviceType || defaults.serviceType,
    supportsSharedSeats: category.supportsSharedSeats ?? defaults.supportsSharedSeats ?? false,
    supportsSeatSelection: category.supportsSeatSelection ?? defaults.supportsSeatSelection ?? false,
    isActive: category.isActive !== false
  };
};

const getVehicleCategories = async ({ includeInactive = false } = {}) => {
  const storedCategories = await VehicleCategory.find({}).sort({ sortOrder: 1, name: 1 }).lean();
  const normalizedStored = storedCategories.map(normalizeVehicleCategory);
  const storedByName = new Map(normalizedStored.map((category) => [category.name, category]));
  const merged = DEFAULT_VEHICLE_CATEGORIES.map((defaults) => normalizeVehicleCategory(
    storedByName.get(defaults.name) || defaults
  ));

  normalizedStored.forEach((category) => {
    if (!defaultsByName.has(category.name)) {
      merged.push(normalizeVehicleCategory(category));
    }
  });

  return includeInactive ? merged : merged.filter((category) => category.isActive);
};

const getVehicleCategory = async (name, { includeInactive = false } = {}) => {
  if (!name) return null;
  const categories = await getVehicleCategories({ includeInactive });
  const normalizedName = String(name).trim().toLowerCase();
  return categories.find((category) => category.name === normalizedName) || null;
};

const supportsRideType = (category, rideType) => (
  Boolean(category)
  && (category.serviceType === 'both' || category.serviceType === rideType)
);

module.exports = {
  DEFAULT_VEHICLE_CATEGORIES,
  getVehicleCategories,
  getVehicleCategory,
  supportsRideType
};
