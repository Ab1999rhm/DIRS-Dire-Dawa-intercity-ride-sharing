const mongoose = require('mongoose');
const User = require('../../models/User');
const Driver = require('../../models/Driver');
const Vehicle = require('../../models/Vehicle');
const { getVehicleCategory } = require('../../services/vehicleCategoryService');
const { notifyAdminsVehicleApprovalPending } = require('../vehicles/vehicleController');
const { asyncHandler } = require('../../middleware/errorHandler');

const requireDriverReverification = (driver) => {
  driver.verificationStatus = 'pending';
  driver.verifiedAt = null;
  driver.verifiedBy = null;
  driver.rejectionReason = null;
};

const resetDocumentReview = (driver, docType) => {
  const document = driver.documents?.[docType];
  if (!document?.data) return;
  driver.documents[docType] = {
    data: document.data,
    status: 'pending',
    updatedAt: new Date()
  };
};

exports.uploadProfilePhoto = asyncHandler(async (req, res) => {
  const { photoUrl } = req.body;
  if (!photoUrl) {
    return res.status(400).json({ error: 'photoUrl is required' });
  }
  await User.findByIdAndUpdate(req.user._id, { profilePhoto: photoUrl });
  res.json({ message: 'Profile photo uploaded', profilePhoto: photoUrl });
});

exports.uploadDocuments = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const { licensePhotoUrl, nationalIdPhotoUrl, licenseNumber, licenseExpiry, nationalId, librePhotoUrl, insurancePhotoUrl, policeClearancePhotoUrl } = req.body;
  const hasDocumentUpdates = [
    licensePhotoUrl,
    nationalIdPhotoUrl,
    licenseNumber,
    licenseExpiry,
    nationalId,
    librePhotoUrl,
    insurancePhotoUrl,
    policeClearancePhotoUrl
  ].some(Boolean);

  if (!driver.documents) driver.documents = {};
  if (licenseNumber || licenseExpiry) resetDocumentReview(driver, 'licensePhoto');
  if (nationalId) resetDocumentReview(driver, 'nationalIdPhoto');
  if (licensePhotoUrl) {
    driver.licensePhoto = licensePhotoUrl;
    driver.documents.licensePhoto = { data: licensePhotoUrl, status: 'pending', updatedAt: new Date() };
  }
  if (nationalIdPhotoUrl) {
    driver.nationalIdPhoto = nationalIdPhotoUrl;
    driver.documents.nationalIdPhoto = { data: nationalIdPhotoUrl, status: 'pending', updatedAt: new Date() };
  }
  if (licenseNumber) driver.licenseNumber = licenseNumber;
  if (licenseExpiry) driver.licenseExpiry = licenseExpiry;
  if (nationalId) driver.nationalId = nationalId;
  if (librePhotoUrl) {
    driver.documents.librePhoto = { data: librePhotoUrl, status: 'pending', updatedAt: new Date() };
  }
  if (insurancePhotoUrl) {
    driver.documents.insurancePhoto = { data: insurancePhotoUrl, status: 'pending', updatedAt: new Date() };
  }
  if (policeClearancePhotoUrl) {
    driver.documents.policeClearancePhoto = { data: policeClearancePhotoUrl, status: 'pending', updatedAt: new Date() };
  }

  driver.markModified('documents');

  if (hasDocumentUpdates && driver.verificationStatus !== 'pending') requireDriverReverification(driver);

  await driver.save();

  res.json({ message: 'Documents uploaded successfully', driver });
});

exports.submitDriverOnboarding = asyncHandler(async (req, res) => {
  const {
    licensePhotoUrl,
    nationalIdPhotoUrl,
    licenseNumber,
    licenseExpiry,
    nationalId,
    librePhotoUrl,
    commercialInsurancePhotoUrl,
    policeClearancePhotoUrl,
    vehiclePhotoUrl,
    registrationPhotoUrl,
    vehicleInsurancePhotoUrl,
    vehicleType,
    make,
    model,
    year,
    color,
    plateNumber,
    capacity,
    serviceType,
    registrationExpiry,
    insuranceExpiry
  } = req.body;

  const requiredFields = {
    licensePhotoUrl,
    nationalIdPhotoUrl,
    licenseNumber,
    licenseExpiry,
    nationalId,
    librePhotoUrl,
    commercialInsurancePhotoUrl,
    policeClearancePhotoUrl,
    vehiclePhotoUrl,
    registrationPhotoUrl,
    vehicleInsurancePhotoUrl,
    vehicleType,
    make,
    model,
    year,
    color,
    plateNumber,
    capacity
  };
  const missingFields = Object.entries(requiredFields)
    .filter(([, value]) => value === undefined || value === null || String(value).trim() === '')
    .map(([field]) => field);

  if (missingFields.length) {
    return res.status(400).json({
      error: 'All driver and vehicle details and documents are required.',
      missingFields
    });
  }

  const parsedYear = Number(year);
  const parsedCapacity = Number(capacity);
  const licenseExpiryDate = new Date(licenseExpiry);
  const registrationExpiryDate = registrationExpiry ? new Date(registrationExpiry) : undefined;
  const insuranceExpiryDate = insuranceExpiry ? new Date(insuranceExpiry) : undefined;

  if (!/^\d{16}$/.test(String(nationalId).trim())) {
    return res.status(400).json({ error: 'FAN (National ID) number must be exactly 16 digits.' });
  }
  if (!Number.isFinite(licenseExpiryDate.getTime())) {
    return res.status(400).json({ error: 'A valid driving license expiry date is required.' });
  }
  const vehicleCategory = await getVehicleCategory(vehicleType);
  if (!vehicleCategory) {
    return res.status(400).json({ error: 'Select an active vehicle category.' });
  }
  if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > new Date().getFullYear() + 1) {
    return res.status(400).json({ error: 'Vehicle year must be between 2000 and next year.' });
  }
  if (!Number.isInteger(parsedCapacity) || parsedCapacity < 1 || parsedCapacity > Number(vehicleCategory.capacity?.passengers)) {
    return res.status(400).json({
      error: `Vehicle capacity must be between 1 and ${vehicleCategory.capacity.passengers} for this category.`
    });
  }
  const normalizedServiceType = serviceType || vehicleCategory.serviceType || 'both';
  if (!['intra_city', 'intercity', 'both'].includes(normalizedServiceType)) {
    return res.status(400).json({ error: 'Invalid vehicle service type.' });
  }
  if (vehicleCategory.serviceType !== 'both' && vehicleCategory.serviceType !== normalizedServiceType) {
    return res.status(400).json({
      error: `Vehicle category is not enabled for ${normalizedServiceType.replace('_', '-')} service.`
    });
  }
  if (registrationExpiry && !Number.isFinite(registrationExpiryDate.getTime())) {
    return res.status(400).json({ error: 'Invalid vehicle registration expiry date.' });
  }
  if (insuranceExpiry && !Number.isFinite(insuranceExpiryDate.getTime())) {
    return res.status(400).json({ error: 'Invalid vehicle insurance expiry date.' });
  }

  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const normalizedLicenseNumber = String(licenseNumber).trim();
  const duplicateLicense = await Driver.findOne({ licenseNumber: normalizedLicenseNumber });
  if (duplicateLicense && !duplicateLicense._id.equals(driver._id)) {
    return res.status(400).json({ error: 'A driver is already registered with this license number.' });
  }

  const vehicle = await Vehicle.findOne({ driver: driver._id, isActive: true });
  const normalizedPlateNumber = String(plateNumber).trim();
  const duplicatePlate = await Vehicle.findOne({ plateNumber: normalizedPlateNumber });
  if (duplicatePlate && (!vehicle || !duplicatePlate._id.equals(vehicle._id))) {
    return res.status(400).json({ error: 'Vehicle with this plate number already exists.' });
  }

  const onboardingVehicle = vehicle || new Vehicle({ driver: driver._id });
  Object.assign(onboardingVehicle, {
    vehicleType,
    make: String(make).trim(),
    model: String(model).trim(),
    year: parsedYear,
    color: String(color).trim(),
    plateNumber: normalizedPlateNumber,
    capacity: parsedCapacity,
    serviceType: normalizedServiceType,
    registrationExpiry: registrationExpiryDate,
    insuranceExpiry: insuranceExpiryDate,
    vehiclePhoto: vehiclePhotoUrl,
    registrationPhoto: registrationPhotoUrl,
    insurancePhoto: vehicleInsurancePhotoUrl
  });

  if (!driver.documents) driver.documents = {};
  driver.licensePhoto = licensePhotoUrl;
  driver.documents.licensePhoto = { data: licensePhotoUrl, status: 'pending', updatedAt: new Date() };
  driver.licenseNumber = normalizedLicenseNumber;
  driver.licenseExpiry = licenseExpiryDate;
  driver.nationalId = String(nationalId).trim();
  driver.nationalIdPhoto = nationalIdPhotoUrl;
  driver.documents.nationalIdPhoto = { data: nationalIdPhotoUrl, status: 'pending', updatedAt: new Date() };
  driver.documents.librePhoto = { data: librePhotoUrl, status: 'pending', updatedAt: new Date() };
  driver.documents.insurancePhoto = {
    data: commercialInsurancePhotoUrl,
    status: 'pending',
    updatedAt: new Date()
  };
  driver.documents.policeClearancePhoto = {
    data: policeClearancePhotoUrl,
    status: 'pending',
    updatedAt: new Date()
  };
  driver.markModified('documents');
  requireDriverReverification(driver);
  await driver.save();
  await onboardingVehicle.save();
  await User.findByIdAndUpdate(req.user._id, { serviceType: onboardingVehicle.serviceType });

  res.json({
    message: 'Driver onboarding documents submitted successfully.',
    driver,
    vehicle: onboardingVehicle
  });
});

exports.uploadVehicleDocuments = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  let vehicle;
  if (req.params.vehicleId) {
    if (!mongoose.isValidObjectId(req.params.vehicleId)) {
      return res.status(400).json({ error: 'Invalid vehicle ID' });
    }
    vehicle = await Vehicle.findOne({ _id: req.params.vehicleId, driver: driver._id });
    if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  } else {
    vehicle = await Vehicle.findOne({ driver: driver._id, isActive: true });
  }
  if (!vehicle) {
    vehicle = await Vehicle.create({
      driver: driver._id,
      vehicleType: 'car',
      make: 'Pending',
      model: 'Pending',
      plateNumber: `PENDING-${driver._id}`,
      color: 'Unknown',
      year: new Date().getFullYear(),
      capacity: 4,
      status: 'inactive',
      isActive: false
    });
  }

  const {
    vehiclePhotoUrl,
    registrationPhotoUrl,
    insurancePhotoUrl,
    ownerNationalIdPhotoUrl,
    authorizationLetterPhotoUrl,
    insuranceExpiry,
    registrationExpiry
  } = req.body;
  if (vehiclePhotoUrl) vehicle.vehiclePhoto = vehiclePhotoUrl;
  if (registrationPhotoUrl) vehicle.registrationPhoto = registrationPhotoUrl;
  if (insurancePhotoUrl) vehicle.insurancePhoto = insurancePhotoUrl;
  if (ownerNationalIdPhotoUrl) vehicle.ownerNationalIdPhoto = ownerNationalIdPhotoUrl;
  if (authorizationLetterPhotoUrl) vehicle.authorizationLetterPhoto = authorizationLetterPhotoUrl;
  if (insuranceExpiry) vehicle.insuranceExpiry = insuranceExpiry;
  if (registrationExpiry) vehicle.registrationExpiry = registrationExpiry;

  const shouldRequeueVehicleApproval = Boolean(
    vehicle.ownershipType === 'third_party_owned'
    && (registrationPhotoUrl || ownerNationalIdPhotoUrl || authorizationLetterPhotoUrl)
  );
  if (shouldRequeueVehicleApproval) {
    vehicle.status = 'inactive';
    vehicle.isActive = false;
    vehicle.ownerVerificationStatus = 'pending';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = null;
    vehicle.ownerVerificationNotes = null;
  }
  await vehicle.save();

  if (shouldRequeueVehicleApproval) {
    await notifyAdminsVehicleApprovalPending({
      userId: req.user._id,
      driverId: driver._id,
      vehicle,
      isEdit: true
    });
  }

  res.json({ message: 'Vehicle documents uploaded', vehicle });
});

exports.getDocuments = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) {
    return res.status(404).json({ error: 'Driver profile not found' });
  }

  const vehicle = await Vehicle.findOne({ driver: driver._id, isActive: true });
  const user = await User.findById(req.user._id);

  res.json({
    profilePhoto: user.profilePhoto,
    driver: {
      licenseNumber: driver.licenseNumber,
      licenseExpiry: driver.licenseExpiry,
      licensePhoto: driver.licensePhoto,
      nationalId: driver.nationalId,
      nationalIdPhoto: driver.nationalIdPhoto,
      verificationStatus: driver.verificationStatus,
      rejectionReason: driver.rejectionReason,
      librePhoto: driver.documents?.librePhoto?.data || null,
      insurancePhoto: driver.documents?.insurancePhoto?.data || null,
      policeClearancePhoto: driver.documents?.policeClearancePhoto?.data || null
    },
    vehicle: vehicle ? {
      vehicleType: vehicle.vehicleType,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      color: vehicle.color,
      plateNumber: vehicle.plateNumber,
      capacity: vehicle.capacity,
      serviceType: vehicle.serviceType,
      vehiclePhoto: vehicle.vehiclePhoto,
      registrationPhoto: vehicle.registrationPhoto,
      registrationExpiry: vehicle.registrationExpiry,
      insuranceExpiry: vehicle.insuranceExpiry,
      insurancePhoto: vehicle.insurancePhoto
    } : null
  });
});
