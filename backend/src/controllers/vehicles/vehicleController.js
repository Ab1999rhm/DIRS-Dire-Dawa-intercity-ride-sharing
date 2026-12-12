const Vehicle = require('../../models/Vehicle');
const Driver = require('../../models/Driver');
const { getVehicleCategories, getVehicleCategory } = require('../../services/vehicleCategoryService');
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');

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

  const existingVehicle = await Vehicle.findOne({ plateNumber });
  if (existingVehicle) {
    return res.status(400).json({ error: 'Vehicle with this plate number already exists' });
  }

  const vehicle = await Vehicle.create({
    driver: driver._id,
    vehicleType, make, model, year, color,
    plateNumber, registrationExpiry, capacity,
    serviceType,
    insuranceExpiry,
    registrationPhoto: registrationPhotoUrl || req.files?.registrationPhoto?.[0]?.path,
    vehiclePhoto: vehiclePhotoUrl || req.files?.vehiclePhoto?.[0]?.path
  });

  logger.info('Vehicle registered', { vehicleId: vehicle._id, driverId: driver._id });

  res.status(201).json({ vehicle });
});

exports.getMyVehicle = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });

  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const vehicle = await Vehicle.findOne({ driver: driver._id, isActive: true });

  res.json({ vehicle });
});

exports.updateVehicle = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });

  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const { vehicleType, make, model, year, color, plateNumber, capacity, serviceType, registrationPhotoUrl, vehiclePhotoUrl } = req.body;

  const category = await getVehicleCategory(vehicleType);
  if (!category) {
    return res.status(400).json({ error: 'Select an active vehicle category' });
  }

  const updateData = { vehicleType, make, model, year, color, plateNumber, capacity, serviceType };
  if (registrationPhotoUrl) updateData.registrationPhoto = registrationPhotoUrl;
  if (vehiclePhotoUrl) updateData.vehiclePhoto = vehiclePhotoUrl;

  const vehicle = await Vehicle.findOneAndUpdate(
    { driver: driver._id, isActive: true },
    updateData,
    { new: true, runValidators: true }
  );

  if (!vehicle) {
    return res.status(404).json({ error: 'Vehicle not found' });
  }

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
  const update = { ...req.body };
  if (update.status) update.isActive = update.status === 'active';
  if (update.isActive !== undefined) update.status = update.isActive ? 'active' : 'inactive';
  const vehicle = await Vehicle.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  res.json({ vehicle });
});
