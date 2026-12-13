const mongoose = require('mongoose');
const Vehicle = require('../../models/Vehicle');
const Driver = require('../../models/Driver');
const Trip = require('../../models/Trip');
const RideRequest = require('../../models/RideRequest');
const VehicleTrip = require('../../models/VehicleTrip');
const { getVehicleCategories, getVehicleCategory } = require('../../services/vehicleCategoryService');
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');

const getCompatibleVehicleSettings = async ({ vehicleType, serviceType, capacity }) => {
  const category = await getVehicleCategory(vehicleType);
  if (!category) return { error: 'Select an active vehicle category' };

  const normalizedServiceType = serviceType || category.serviceType || 'both';
  if (!['intra_city', 'intercity', 'both'].includes(normalizedServiceType)) {
    return { error: 'Select a valid vehicle service type' };
  }
  if (category.serviceType !== 'both' && category.serviceType !== normalizedServiceType) {
    return { error: `Vehicle category is not enabled for ${normalizedServiceType.replace('_', '-')} service` };
  }

  const parsedCapacity = Number(capacity);
  const maximumCapacity = Number(category.capacity?.passengers);
  if (!Number.isInteger(parsedCapacity) || parsedCapacity < 1 || parsedCapacity > maximumCapacity) {
    return { error: `Vehicle capacity must be between 1 and ${maximumCapacity} seats for this category` };
  }

  return { serviceType: normalizedServiceType, capacity: parsedCapacity };
};

exports.getVehicleCategories = asyncHandler(async (req, res) => {
  const categories = await getVehicleCategories();
  res.json({ categories });
});

exports.registerVehicle = asyncHandler(async (req, res) => {
  const {
    vehicleType, make, model, year, color,
    plateNumber, registrationExpiry, capacity,
    serviceType, insuranceExpiry,
    registrationPhotoUrl, vehiclePhotoUrl
  } = req.body;

  const driver = await Driver.findOne({ user: req.user._id });

  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const normalizedPlateNumber = String(plateNumber).trim();
  const existingVehicle = await Vehicle.findOne({ plateNumber: normalizedPlateNumber });
  if (existingVehicle) {
    return res.status(400).json({ error: 'Vehicle with this plate number already exists' });
  }

  const vehicleSettings = await getCompatibleVehicleSettings({ vehicleType, serviceType, capacity });
  if (vehicleSettings.error) return res.status(400).json({ error: vehicleSettings.error });

  const vehicle = await Vehicle.create({
    driver: driver._id,
    vehicleType, make, model, year, color,
    plateNumber: normalizedPlateNumber, registrationExpiry,
    capacity: vehicleSettings.capacity,
    serviceType: vehicleSettings.serviceType,
    insuranceExpiry,
    registrationPhoto: registrationPhotoUrl || req.files?.registrationPhoto?.[0]?.path,
    vehiclePhoto: vehiclePhotoUrl || req.files?.vehiclePhoto?.[0]?.path,
    status: 'inactive',
    isActive: false
  });

  logger.info('Vehicle registered', { vehicleId: vehicle._id, driverId: driver._id });

  res.status(201).json({ vehicle });
});

exports.getMyVehicle = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });

  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const vehicles = await Vehicle.find({ driver: driver._id }).sort({ createdAt: -1 });
  const vehicle = vehicles.find((item) => item.isActive && item.status !== 'inactive') || null;

  res.json({ vehicle, vehicles });
});

exports.updateVehicle = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });

  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const vehicleQuery = { driver: driver._id };
  if (req.params.id) vehicleQuery._id = req.params.id;
  else vehicleQuery.isActive = true;
  const vehicle = await Vehicle.findOne(vehicleQuery);

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found' });
  }

  const {
    vehicleType, make, model, year, color, plateNumber, capacity, serviceType,
    registrationExpiry, insuranceExpiry, registrationPhotoUrl, vehiclePhotoUrl, insurancePhotoUrl
  } = req.body;
  const normalizedPlateNumber = String(plateNumber).trim();
  const duplicatePlate = await Vehicle.exists({
    plateNumber: normalizedPlateNumber,
    _id: { $ne: vehicle._id }
  });
  if (duplicatePlate) return res.status(400).json({ error: 'Vehicle with this plate number already exists' });

  const vehicleSettings = await getCompatibleVehicleSettings({ vehicleType, serviceType, capacity });
  if (vehicleSettings.error) return res.status(400).json({ error: vehicleSettings.error });

  Object.assign(vehicle, {
    vehicleType,
    make,
    model,
    year,
    color,
    plateNumber: normalizedPlateNumber,
    capacity: vehicleSettings.capacity,
    serviceType: vehicleSettings.serviceType
  });
  if (registrationExpiry !== undefined) vehicle.registrationExpiry = registrationExpiry || null;
  if (insuranceExpiry !== undefined) vehicle.insuranceExpiry = insuranceExpiry || null;
  if (registrationPhotoUrl) vehicle.registrationPhoto = registrationPhotoUrl;
  if (vehiclePhotoUrl) vehicle.vehiclePhoto = vehiclePhotoUrl;
  if (insurancePhotoUrl) vehicle.insurancePhoto = insurancePhotoUrl;
  await vehicle.save();

  res.json({ vehicle });
});

exports.getVehicleById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const vehicle = await Vehicle.findById(id)
    .populate('driver', 'user verificationStatus')
    .populate({
      path: 'driver',
      populate: { path: 'user', select: 'firstName lastName averageRating' }
    });

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found' });
  }

  res.json({ vehicle });
});

exports.adminListVehicles = asyncHandler(async (req, res) => {
  const { status, vehicleType, serviceType } = req.query;
  const query = {};
  if (status) query.status = status;
  if (vehicleType) query.vehicleType = String(vehicleType).toLowerCase();
  if (serviceType) query.serviceType = { $in: [serviceType, 'both'] };
  const vehicles = await Vehicle.find(query)
    .populate('driver', 'user verificationStatus')
    .sort({ createdAt: -1 });
  res.json({ vehicles });
});

exports.adminRegisterVehicle = asyncHandler(async (req, res) => {
  const data = req.body;
  const existing = await Vehicle.findOne({ plateNumber: String(data.plateNumber).trim() });
  if (existing) return res.status(400).json({ error: 'Vehicle with this plate number already exists' });

  const category = await getVehicleCategory(data.vehicleType);
  if (!category) return res.status(400).json({ error: 'Select an active vehicle category' });
  const serviceType = data.serviceType || category.serviceType;
  if (!['intra_city', 'intercity', 'both'].includes(serviceType)) {
    return res.status(400).json({ error: 'Select a valid vehicle service type' });
  }
  if (category.serviceType !== 'both' && category.serviceType !== serviceType) {
    return res.status(400).json({ error: `Vehicle category is not enabled for ${serviceType.replace('_', '-')} service` });
  }
  if (Number(data.capacity) > Number(category.capacity.passengers)) {
    return res.status(400).json({ error: `Vehicle capacity cannot exceed ${category.capacity.passengers} seats for this category` });
  }

  const vehicle = await Vehicle.create({
    ...data,
    driver: data.driver || null,
    serviceType,
    plateNumber: String(data.plateNumber).trim(),
    status: data.status || (data.isActive === false ? 'inactive' : 'active'),
    isActive: data.isActive !== false && data.status !== 'inactive',
    photos: Array.isArray(data.photos) ? data.photos : (data.vehiclePhotoUrl ? [data.vehiclePhotoUrl] : []),
    vehiclePhoto: data.vehiclePhoto || (Array.isArray(data.photos) ? data.photos[0] : data.vehiclePhotoUrl)
  });
  res.status(201).json({ vehicle });
});

exports.adminUpdateVehicle = asyncHandler(async (req, res) => {
  const vehicle = await Vehicle.findById(req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  const editableFields = [
    'vehicleType', 'serviceType', 'make', 'model', 'year', 'color',
    'plateNumber', 'capacity', 'driver', 'photos', 'vehiclePhoto',
    'registrationExpiry', 'registrationPhoto', 'insuranceExpiry', 'insurancePhoto',
    'status', 'isActive'
  ];
  const update = Object.fromEntries(
    editableFields
      .filter((field) => Object.prototype.hasOwnProperty.call(req.body, field))
      .map((field) => [field, req.body[field]])
  );

  if (update.plateNumber !== undefined) {
    update.plateNumber = String(update.plateNumber).trim();
    const duplicate = await Vehicle.exists({
      plateNumber: update.plateNumber,
      _id: { $ne: vehicle._id }
    });
    if (duplicate) return res.status(400).json({ error: 'Vehicle with this plate number already exists' });
  }

  const vehicleType = String(update.vehicleType ?? vehicle.vehicleType).trim().toLowerCase();
  let serviceType = update.serviceType || vehicle.serviceType;
  let capacity = Number(update.capacity ?? vehicle.capacity);
  const categoryFieldsChanged = ['vehicleType', 'serviceType', 'capacity']
    .some((field) => Object.prototype.hasOwnProperty.call(update, field));
  if (categoryFieldsChanged) {
    const category = await getVehicleCategory(vehicleType);
    if (!category) return res.status(400).json({ error: 'Select an active vehicle category' });

    serviceType = serviceType || category.serviceType;
    if (!['intra_city', 'intercity', 'both'].includes(serviceType)) {
      return res.status(400).json({ error: 'Select a valid vehicle service type' });
    }
    if (category.serviceType !== 'both' && category.serviceType !== serviceType) {
      return res.status(400).json({ error: `Vehicle category is not enabled for ${serviceType.replace('_', '-')} service` });
    }
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > Number(category.capacity.passengers)) {
      return res.status(400).json({ error: `Vehicle capacity must be between 1 and ${category.capacity.passengers} seats for this category` });
    }
  }

  if (update.driver) {
    if (!mongoose.isValidObjectId(update.driver) || !await Driver.exists({ _id: update.driver })) {
      return res.status(400).json({ error: 'Select a valid driver' });
    }
  } else if (Object.prototype.hasOwnProperty.call(update, 'driver')) {
    update.driver = null;
  }

  if (update.status) update.isActive = update.status === 'active';
  if (update.isActive !== undefined) update.status = update.isActive ? 'active' : 'inactive';
  if (Array.isArray(update.photos)) {
    update.photos = [...new Set(update.photos.map((photo) => String(photo).trim()).filter(Boolean))];
    if (update.vehiclePhoto === undefined) update.vehiclePhoto = update.photos[0] || null;
  }

  vehicle.set({
    ...update,
    vehicleType,
    serviceType,
    capacity,
    updatedAt: new Date()
  });
  await vehicle.save();
  res.json({ vehicle });
});

exports.adminDeleteVehicle = asyncHandler(async (req, res) => {
  const vehicle = await Vehicle.findById(req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  const [hasIntercityTrips, hasTrips, hasRideRequests] = await Promise.all([
    VehicleTrip.exists({ vehicle: vehicle._id }),
    Trip.exists({ vehicle: vehicle._id }),
    RideRequest.exists({ vehicle: vehicle._id })
  ]);
  if (hasIntercityTrips || hasTrips || hasRideRequests) {
    return res.status(409).json({
      error: 'This vehicle has trip or booking history and cannot be permanently deleted. Set its status to inactive instead.'
    });
  }

  await vehicle.deleteOne();
  res.json({ message: 'Fleet vehicle deleted', vehicleId: String(vehicle._id) });
});
