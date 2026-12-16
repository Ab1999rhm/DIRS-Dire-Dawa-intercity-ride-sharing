const Vehicle = require('../../models/Vehicle');
const VehicleAssignment = require('../../models/VehicleAssignment');
const Driver = require('../../models/Driver');
const User = require('../../models/User');
const Trip = require('../../models/Trip');
const RideRequest = require('../../models/RideRequest');
const VehicleTrip = require('../../models/VehicleTrip');
const { getVehicleCategories, getVehicleCategory } = require('../../services/vehicleCategoryService');
const { createNotification } = require('../../services/notificationService');
const { getVehicleExpiryIssue } = require('../../services/vehicleComplianceService');
const { normalizeVehicleSeatLayout } = require('../../services/intercitySeatLayoutService');
const { getIO, isInitialized } = require('../../sockets/socketManager');
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');

const ETHIOPIAN_PHONE_REGEX = /^(\+251|0)?[97]\d{8}$/;
const FAYDA_ID_REGEX = /^\d{16}$/;
const dateValueChanged = (nextValue, currentValue) => {
  if (nextValue === undefined) return false;
  if (!nextValue || !currentValue) return Boolean(nextValue) !== Boolean(currentValue);
  const nextDate = new Date(nextValue);
  const currentDate = new Date(currentValue);
  return Number.isNaN(nextDate.getTime())
    || Number.isNaN(currentDate.getTime())
    || nextDate.getTime() !== currentDate.getTime();
};

const normalizeVehicleOwnership = (payload = {}, existingVehicle = null) => {
  const rawType = payload.ownershipType !== undefined
    ? payload.ownershipType
    : (existingVehicle?.ownershipType || 'self_owned');
  const ownershipType = String(rawType || 'self_owned').trim();

  if (!['self_owned', 'third_party_owned'].includes(ownershipType)) {
    return { error: 'Select a valid vehicle ownership type' };
  }

  if (ownershipType === 'self_owned') {
    return {
      ownershipType,
      ownerFullName: null,
      ownerPhoneNumber: null,
      ownerNationalId: null,
      ownerNationalIdPhoto: null,
      authorizationLetterPhoto: null
    };
  }

  const ownerFullName = String(
    payload.ownerFullName !== undefined ? payload.ownerFullName : (existingVehicle?.ownerFullName || '')
  ).trim();
  const ownerPhoneNumber = String(
    payload.ownerPhoneNumber !== undefined ? payload.ownerPhoneNumber : (existingVehicle?.ownerPhoneNumber || '')
  ).trim();
  const ownerNationalId = String(
    payload.ownerNationalId !== undefined ? payload.ownerNationalId : (existingVehicle?.ownerNationalId || '')
  ).replace(/\s+/g, '');
  const ownerNationalIdPhoto = (
    payload.ownerNationalIdPhotoUrl
    || payload.ownerNationalIdPhoto
    || (existingVehicle?.ownerNationalIdPhoto || null)
  );
  const authorizationLetterPhoto = (
    payload.authorizationLetterPhotoUrl
    || (payload.authorizationLetterPhoto !== undefined
      ? payload.authorizationLetterPhoto
      : existingVehicle?.authorizationLetterPhoto)
    || null
  );

  if (ownerFullName.length < 2) {
    return { error: 'Vehicle owner full name is required for third-party owned vehicles' };
  }
  if (!ETHIOPIAN_PHONE_REGEX.test(ownerPhoneNumber)) {
    return { error: 'Provide a valid Ethiopian phone number for the vehicle owner' };
  }
  if (!FAYDA_ID_REGEX.test(ownerNationalId)) {
    return { error: 'Vehicle owner 16-digit Fayda ID is required for third-party owned vehicles' };
  }

  return {
    ownershipType,
    ownerFullName,
    ownerPhoneNumber,
    ownerNationalId,
    ownerNationalIdPhoto,
    authorizationLetterPhoto
  };
};

const hasVehicleTripConflict = async (vehicleId) => {
  const [trip, vehicleTrip] = await Promise.all([
    Trip.exists({
      vehicle: vehicleId,
      status: { $in: ['driver_arriving', 'driver_arrived', 'in_progress'] }
    }),
    VehicleTrip.exists({
      vehicle: vehicleId,
      $or: [
        { status: { $in: ['boarding', 'in_progress'] } },
        { status: 'scheduled', departureTime: { $gte: new Date() } }
      ]
    })
  ]);
  return Boolean(trip || vehicleTrip);
};

const getAssignmentOwnerDetails = (payload = {}) => {
  const ownership = normalizeVehicleOwnership(payload);
  if (ownership.error) return ownership;
  if (ownership.ownershipType === 'third_party_owned') {
    if (!ownership.ownerNationalIdPhoto) {
      return { error: "Upload the vehicle owner's Fayda ID document before requesting this vehicle" };
    }
    if (!ownership.authorizationLetterPhoto) {
      return { error: "Upload the owner's signed authorization for this driver and vehicle" };
    }
  }
  return ownership;
};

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

const notifyAdminsVehicleApprovalPending = async ({ userId, driverId, vehicle, isEdit = false }) => {
  const [driverUser, admins] = await Promise.all([
    User.findById(userId).select('firstName lastName').lean(),
    User.find({ role: 'admin' }).select('_id').lean()
  ]);
  const driverName = driverUser
    ? `${driverUser.firstName || ''} ${driverUser.lastName || ''}`.trim() || 'A driver'
    : 'A driver';
  const ownershipNote = vehicle.ownershipType === 'third_party_owned'
    ? ` (owned by ${vehicle.ownerFullName || 'third party'})`
    : '';
  const vehicleSummary = `${vehicle.make} ${vehicle.model} (${vehicle.plateNumber})${ownershipNote}`;
  const title = isEdit ? 'Driver vehicle ownership update pending approval' : 'New driver vehicle pending approval';
  const actionVerb = isEdit ? 'updated ownership details on' : 'added';

  await Promise.all(admins.map((admin) => createNotification(
    admin._id,
    'vehicle_approval_pending',
    title,
    `${driverName} ${actionVerb} ${vehicleSummary} for ${vehicle.serviceType.replace('_', '-')} service. Approve it before it can accept rides.`,
    {
      vehicleId: vehicle._id,
      driverId,
      plateNumber: vehicle.plateNumber,
      serviceType: vehicle.serviceType,
      ownershipType: vehicle.ownershipType
    }
  )));
  if (isInitialized()) {
    getIO().to('admins').emit('vehicle_approval_pending', {
      vehicleId: vehicle._id,
      driverId,
      driverName,
      plateNumber: vehicle.plateNumber,
      serviceType: vehicle.serviceType,
      ownershipType: vehicle.ownershipType
    });
  }
};

exports.notifyAdminsVehicleApprovalPending = notifyAdminsVehicleApprovalPending;

exports.registerVehicle = asyncHandler(async (req, res) => {
  const {
    vehicleType, make, model, year, color,
    plateNumber, registrationExpiry, capacity,
    serviceType, insuranceExpiry,
    registrationPhotoUrl, vehiclePhotoUrl, insurancePhotoUrl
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

  const ownership = normalizeVehicleOwnership(req.body);
  if (ownership.error) return res.status(400).json({ error: ownership.error });

  const vehicle = await Vehicle.create({
    driver: driver._id,
    vehicleType, make, model, year, color,
    plateNumber: normalizedPlateNumber, registrationExpiry,
    capacity: vehicleSettings.capacity,
    serviceType: vehicleSettings.serviceType,
    insuranceExpiry,
    registrationPhoto: registrationPhotoUrl || req.files?.registrationPhoto?.[0]?.path,
    vehiclePhoto: vehiclePhotoUrl || req.files?.vehiclePhoto?.[0]?.path,
    insurancePhoto: insurancePhotoUrl || req.files?.insurancePhoto?.[0]?.path,
    ...ownership,
    ownerVerificationStatus: ownership.ownershipType === 'third_party_owned' ? 'pending' : 'not_required',
    status: 'inactive',
    isActive: false
  });

  await notifyAdminsVehicleApprovalPending({ userId: req.user._id, driverId: driver._id, vehicle });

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

  const ownership = normalizeVehicleOwnership(req.body, vehicle);
  if (ownership.error) return res.status(400).json({ error: ownership.error });

  const ownershipChanged = (
    ownership.ownershipType !== (vehicle.ownershipType || 'self_owned')
    || ownership.ownerFullName !== (vehicle.ownerFullName || null)
    || ownership.ownerPhoneNumber !== (vehicle.ownerPhoneNumber || null)
    || ownership.ownerNationalId !== (vehicle.ownerNationalId || null)
    || ownership.ownerNationalIdPhoto !== (vehicle.ownerNationalIdPhoto || null)
    || ownership.authorizationLetterPhoto !== (vehicle.authorizationLetterPhoto || null)
  );
  const effectiveRegistrationPhoto = registrationPhotoUrl || vehicle.registrationPhoto || driver?.documents?.librePhoto?.data;
  const missingThirdPartyDocs = ownership.ownershipType === 'third_party_owned'
    && (!effectiveRegistrationPhoto || !ownership.authorizationLetterPhoto);
  const complianceDataChanged = (
    dateValueChanged(registrationExpiry, vehicle.registrationExpiry)
    || dateValueChanged(insuranceExpiry, vehicle.insuranceExpiry)
    || (registrationPhotoUrl && registrationPhotoUrl !== vehicle.registrationPhoto)
    || (vehiclePhotoUrl && vehiclePhotoUrl !== vehicle.vehiclePhoto)
    || (insurancePhotoUrl && insurancePhotoUrl !== vehicle.insurancePhoto)
  );
  const needsAdminReapproval = (
    ownershipChanged
    || missingThirdPartyDocs
    || complianceDataChanged
  );

  Object.assign(vehicle, {
    vehicleType,
    make,
    model,
    year,
    color,
    plateNumber: normalizedPlateNumber,
    capacity: vehicleSettings.capacity,
    serviceType: vehicleSettings.serviceType,
    ...ownership
  });
  if (registrationExpiry !== undefined) vehicle.registrationExpiry = registrationExpiry || null;
  if (insuranceExpiry !== undefined) vehicle.insuranceExpiry = insuranceExpiry || null;
  if (registrationPhotoUrl) vehicle.registrationPhoto = registrationPhotoUrl;
  if (vehiclePhotoUrl) vehicle.vehiclePhoto = vehiclePhotoUrl;
  if (insurancePhotoUrl) vehicle.insurancePhoto = insurancePhotoUrl;
  if (needsAdminReapproval) {
    vehicle.status = 'inactive';
    vehicle.isActive = false;
  }
  if (ownership.ownershipType === 'self_owned') {
    vehicle.ownerVerificationStatus = 'not_required';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = null;
    vehicle.ownerVerificationNotes = null;
  } else if (ownershipChanged) {
    vehicle.ownerVerificationStatus = 'pending';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = null;
    vehicle.ownerVerificationNotes = null;
    vehicle.status = 'inactive';
    vehicle.isActive = false;
  }
  await vehicle.save();

  if (needsAdminReapproval) {
    await notifyAdminsVehicleApprovalPending({ userId: req.user._id, driverId: driver._id, vehicle, isEdit: true });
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

  const vehicleResponse = vehicle.toObject();
  if (req.user.role !== 'admin') {
    delete vehicleResponse.ownerNationalId;
    delete vehicleResponse.ownerNationalIdPhoto;
  }
  res.json({ vehicle: vehicleResponse });
});

exports.adminListVehicles = asyncHandler(async (req, res) => {
  const { status, vehicleType, serviceType } = req.query;
  const query = {};
  if (status) query.status = status;
  if (vehicleType) query.vehicleType = String(vehicleType).toLowerCase();
  if (serviceType) query.serviceType = { $in: [serviceType, 'both'] };
  const vehicles = await Vehicle.find(query)
    .populate({
      path: 'driver',
      select: 'user verificationStatus nationalId documents',
      populate: { path: 'user', select: 'firstName lastName phoneNumber' }
    })
    .populate('ownerVerifiedBy', 'firstName lastName')
    .sort({ createdAt: -1 });
  res.json({ vehicles });
});

exports.getMyVehicleAssignments = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id }).select('_id');
  if (!driver) return res.status(404).json({ error: 'Driver profile not found' });

  const assignments = await VehicleAssignment.find({ driver: driver._id })
    .select('vehicle driver previousDriver status assignedAt endedAt createdAt rejectionReason')
    .populate('vehicle', 'make model plateNumber vehicleType')
    .populate('previousDriver', 'user')
    .sort({ createdAt: -1 });
  res.json({ assignments });
});

exports.requestVehicleAssignment = asyncHandler(async (req, res) => {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) return res.status(404).json({ error: 'Driver profile not found' });
  if (driver.isSuspended || driver.isBanned) {
    return res.status(403).json({ error: 'Suspended or banned drivers cannot request vehicle assignments' });
  }

  const plateNumber = String(req.body.plateNumber || '').trim();
  if (!plateNumber) return res.status(400).json({ error: 'Enter the vehicle plate number' });
  const escapedPlateNumber = plateNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const vehicle = await Vehicle.findOne({ plateNumber: new RegExp(`^${escapedPlateNumber}$`, 'i') });
  if (!vehicle) return res.status(404).json({ error: 'No registered vehicle matches that plate number' });
  if (!vehicle.isActive || vehicle.status !== 'active') {
    return res.status(409).json({ error: 'This vehicle is not approved and active for assignment requests' });
  }
  if (
    vehicle.ownershipType === 'third_party_owned'
    && vehicle.ownerVerificationStatus !== 'verified'
  ) {
    return res.status(409).json({ error: 'The current vehicle owner must be verified before requesting reassignment' });
  }
  if (String(vehicle.driver || '') === String(driver._id)) {
    return res.status(409).json({ error: 'This vehicle is already assigned to your driver profile' });
  }

  const hasPendingAssignment = await VehicleAssignment.exists({
    vehicle: vehicle._id,
    status: { $in: ['pending_owner_review', 'pending_admin_review'] }
  });
  if (hasPendingAssignment) {
    return res.status(409).json({ error: 'This vehicle already has an assignment request awaiting review' });
  }
  if (await hasVehicleTripConflict(vehicle._id)) {
    return res.status(409).json({ error: 'This vehicle cannot be reassigned while it has active or scheduled trips' });
  }

  const ownership = getAssignmentOwnerDetails(req.body);
  if (ownership.error) return res.status(400).json({ error: ownership.error });
  let assignment;
  try {
    assignment = await VehicleAssignment.create({
      vehicle: vehicle._id,
      pendingVehicle: vehicle._id,
      driver: driver._id,
      previousDriver: vehicle.driver || null,
      ...ownership,
      status: ownership.ownershipType === 'third_party_owned'
        ? 'pending_owner_review'
        : 'pending_admin_review'
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'This vehicle already has an assignment request awaiting review' });
    }
    throw error;
  }

  const admins = await User.find({ role: 'admin' }).select('_id').lean();
  await Promise.all(admins.map((admin) => createNotification(
    admin._id,
    'vehicle_assignment_pending',
    'Vehicle assignment request',
    `A driver requested assignment to vehicle ${vehicle.plateNumber}.`,
    { assignmentId: assignment._id, vehicleId: vehicle._id, driverId: driver._id }
  )));

  res.status(201).json({ assignment });
});

exports.adminListVehicleAssignments = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const assignments = await VehicleAssignment.find(filter)
    .populate({
      path: 'vehicle',
      select: 'make model year color plateNumber vehicleType serviceType capacity ownershipType ownerFullName ownerPhoneNumber ownerNationalId ownerNationalIdPhoto authorizationLetterPhoto registrationExpiry registrationPhoto insuranceExpiry insurancePhoto vehiclePhoto status isActive driver',
      populate: {
        path: 'driver',
        select: 'user verificationStatus documents',
        populate: { path: 'user', select: 'firstName lastName phoneNumber' }
      }
    })
    .populate({
      path: 'driver',
      select: 'user verificationStatus nationalId nationalIdPhoto',
      populate: { path: 'user', select: 'firstName lastName phoneNumber' }
    })
    .populate({
      path: 'previousDriver',
      select: 'user verificationStatus',
      populate: { path: 'user', select: 'firstName lastName phoneNumber' }
    })
    .populate('ownerVerifiedBy reviewedBy', 'firstName lastName')
    .sort({ createdAt: -1 });
  res.json({ assignments });
});

exports.reviewVehicleOwner = asyncHandler(async (req, res) => {
  const { action, reason } = req.body;
  const vehicle = await Vehicle.findById(req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  if (vehicle.ownershipType !== 'third_party_owned') {
    return res.status(400).json({ error: 'Owner verification only applies to third-party vehicles' });
  }

  if (action === 'verify') {
    const assignedDriver = vehicle.driver
      ? await Driver.findById(vehicle.driver).select('documents').lean()
      : null;
    const hasRegistration = Boolean(vehicle.registrationPhoto || assignedDriver?.documents?.librePhoto?.data);
    if (
      !vehicle.ownerFullName
      || !vehicle.ownerPhoneNumber
      || !vehicle.ownerNationalId
      || !vehicle.ownerNationalIdPhoto
      || !vehicle.authorizationLetterPhoto
      || !hasRegistration
    ) {
      return res.status(400).json({
        error: 'Owner ID, registration, and signed authorization documents must be uploaded before owner verification'
      });
    }
    vehicle.ownerVerificationStatus = 'verified';
    vehicle.ownerVerifiedAt = new Date();
    vehicle.ownerVerifiedBy = req.user._id;
    vehicle.ownerVerificationNotes = reason || null;
  } else if (action === 'reject') {
    if (!String(reason || '').trim()) {
      return res.status(400).json({ error: 'Provide a reason for rejecting owner verification' });
    }
    vehicle.ownerVerificationStatus = 'rejected';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = req.user._id;
    vehicle.ownerVerificationNotes = String(reason).trim();
    vehicle.status = 'inactive';
    vehicle.isActive = false;
  } else {
    return res.status(400).json({ error: 'Choose verify or reject for owner review' });
  }

  await vehicle.save();
  res.json({ message: action === 'verify' ? 'Vehicle owner verified' : 'Vehicle owner verification rejected', vehicle });
});

exports.reviewVehicleAssignment = asyncHandler(async (req, res) => {
  const { action, reason } = req.body;
  const assignment = await VehicleAssignment.findById(req.params.assignmentId);
  if (!assignment) return res.status(404).json({ error: 'Vehicle assignment request not found' });
  const vehicle = await Vehicle.findById(assignment.vehicle);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

  if (action === 'verify_owner') {
    if (assignment.status !== 'pending_owner_review') {
      return res.status(409).json({ error: 'This assignment is not awaiting owner verification' });
    }
    const currentDriver = vehicle.driver
      ? await Driver.findById(vehicle.driver).select('documents').lean()
      : null;
    const hasRegistrationDocument = Boolean(
      vehicle.registrationPhoto || currentDriver?.documents?.librePhoto?.data
    );
    if (
      !assignment.ownerFullName
      || !assignment.ownerPhoneNumber
      || !assignment.ownerNationalId
      || !assignment.ownerNationalIdPhoto
      || !assignment.authorizationLetterPhoto
      || !hasRegistrationDocument
    ) {
      return res.status(400).json({ error: 'Owner identity, registration (Libre), and signed authorization documents are required' });
    }
    assignment.ownerVerifiedAt = new Date();
    assignment.ownerVerifiedBy = req.user._id;
    assignment.status = 'pending_admin_review';
  } else if (action === 'reject') {
    if (!['pending_owner_review', 'pending_admin_review'].includes(assignment.status)) {
      return res.status(409).json({ error: 'This assignment is no longer awaiting review' });
    }
    if (!String(reason || '').trim()) {
      return res.status(400).json({ error: 'Provide a reason for rejecting this assignment' });
    }
    assignment.status = 'rejected';
    assignment.pendingVehicle = undefined;
    assignment.rejectionReason = String(reason).trim();
    assignment.reviewedBy = req.user._id;
    assignment.reviewedAt = new Date();
  } else if (action === 'approve') {
    if (assignment.status !== 'pending_admin_review') {
      return res.status(409).json({ error: 'Verify the owner before approving this assignment' });
    }
    if (
      assignment.ownershipType === 'third_party_owned'
      && (!assignment.ownerVerifiedAt || !assignment.ownerVerifiedBy)
    ) {
      return res.status(409).json({ error: 'The third-party owner must be verified before assignment approval' });
    }
    if (String(vehicle.driver || '') !== String(assignment.previousDriver || '')) {
      return res.status(409).json({ error: 'The vehicle assignment changed while this request was pending; refresh and review again' });
    }
    if (!vehicle.isActive || vehicle.status !== 'active') {
      return res.status(409).json({ error: 'The vehicle is no longer approved and active; review the vehicle before assigning it' });
    }
    const expiryIssue = getVehicleExpiryIssue(vehicle);
    if (expiryIssue) return res.status(409).json({ error: expiryIssue });
    const currentDriver = vehicle.driver
      ? await Driver.findById(vehicle.driver).select('documents').lean()
      : null;
    const hasRegistrationDocument = Boolean(
      vehicle.registrationPhoto || currentDriver?.documents?.librePhoto?.data
    );
    if (!vehicle.vehiclePhoto || !hasRegistrationDocument || !vehicle.insurancePhoto) {
      return res.status(409).json({
        error: 'Vehicle photo, registration (Libre), and insurance documents are required before reassignment'
      });
    }
    if (await hasVehicleTripConflict(vehicle._id)) {
      return res.status(409).json({ error: 'The vehicle cannot be reassigned while it has active or scheduled trips' });
    }
    const driver = await Driver.findById(assignment.driver);
    if (!driver || driver.isSuspended || driver.isBanned) {
      return res.status(409).json({ error: 'The requested driver is not eligible for vehicle assignment' });
    }

    const activeAssignment = await VehicleAssignment.findOne({ vehicle: vehicle._id, status: 'active' });
    if (activeAssignment) {
      activeAssignment.status = 'ended';
      activeAssignment.endedAt = new Date();
      await activeAssignment.save();
    } else if (vehicle.driver) {
      await VehicleAssignment.create({
        vehicle: vehicle._id,
        driver: vehicle.driver,
        ownershipType: vehicle.ownershipType || 'self_owned',
        status: 'ended',
        assignedAt: vehicle.createdAt,
        endedAt: new Date()
      });
    }

    vehicle.driver = assignment.driver;
    vehicle.ownershipType = assignment.ownershipType;
    vehicle.ownerFullName = assignment.ownerFullName;
    vehicle.ownerPhoneNumber = assignment.ownerPhoneNumber;
    vehicle.ownerNationalId = assignment.ownerNationalId;
    vehicle.ownerNationalIdPhoto = assignment.ownerNationalIdPhoto;
    vehicle.authorizationLetterPhoto = assignment.authorizationLetterPhoto;
    vehicle.ownerVerificationStatus = assignment.ownershipType === 'third_party_owned' ? 'verified' : 'not_required';
    vehicle.ownerVerifiedAt = assignment.ownershipType === 'third_party_owned' ? assignment.ownerVerifiedAt : null;
    vehicle.ownerVerifiedBy = assignment.ownershipType === 'third_party_owned' ? assignment.ownerVerifiedBy : null;
    vehicle.ownerVerificationNotes = null;
    vehicle.status = 'active';
    vehicle.isActive = true;
    await vehicle.save();

    assignment.status = 'active';
    assignment.pendingVehicle = undefined;
    assignment.reviewedBy = req.user._id;
    assignment.reviewedAt = new Date();
    assignment.assignedAt = new Date();
    await assignment.save();
  } else {
    return res.status(400).json({ error: 'Choose verify_owner, approve, or reject' });
  }

  res.json({ message: 'Vehicle assignment review updated', assignment, vehicle });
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
  const seatLayout = normalizeVehicleSeatLayout(data.seatLayout || [], Number(data.capacity));
  if (seatLayout.error) return res.status(400).json({ error: seatLayout.error });

  const ownership = normalizeVehicleOwnership(data);
  if (ownership.error) return res.status(400).json({ error: ownership.error });
  const thirdPartyOwnerReviewPending = ownership.ownershipType === 'third_party_owned';
  const vehiclePhoto = data.vehiclePhoto || (Array.isArray(data.photos) ? data.photos[0] : data.vehiclePhotoUrl);
  const hasRequiredVehicleDocuments = Boolean(
    vehiclePhoto
    && data.registrationPhoto
    && data.insurancePhoto
    && data.vehicleType
    && data.make
    && data.model
    && data.year
    && data.color
    && data.plateNumber
    && data.capacity
  );
  const shouldActivate = !thirdPartyOwnerReviewPending
    && hasRequiredVehicleDocuments
    && (!data.driver || !getVehicleExpiryIssue(data))
    && data.isActive !== false
    && data.status !== 'inactive';

  const vehicle = await Vehicle.create({
    ...data,
    seatLayout: seatLayout.seatLayout,
    ...ownership,
    driver: data.driver || null,
    serviceType,
    plateNumber: String(data.plateNumber).trim(),
    ownerVerificationStatus: thirdPartyOwnerReviewPending ? 'pending' : 'not_required',
    status: shouldActivate ? 'active' : 'inactive',
    isActive: shouldActivate,
    photos: Array.isArray(data.photos) ? data.photos : (data.vehiclePhotoUrl ? [data.vehiclePhotoUrl] : []),
    vehiclePhoto
  });
  if (vehicle.driver && vehicle.isActive && vehicle.status === 'active') {
    await VehicleAssignment.create({
      vehicle: vehicle._id,
      driver: vehicle.driver,
      ownershipType: vehicle.ownershipType,
      ownerFullName: vehicle.ownerFullName,
      ownerPhoneNumber: vehicle.ownerPhoneNumber,
      ownerNationalId: vehicle.ownerNationalId,
      ownerNationalIdPhoto: vehicle.ownerNationalIdPhoto,
      authorizationLetterPhoto: vehicle.authorizationLetterPhoto,
      status: 'active',
      assignedAt: new Date()
    });
  }
  res.status(201).json({ vehicle });
});

exports.adminUpdateVehicle = asyncHandler(async (req, res) => {
  const vehicle = await Vehicle.findById(req.params.id);
  if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
  if (Object.prototype.hasOwnProperty.call(req.body, 'driver')) {
    return res.status(400).json({ error: 'Use the vehicle assignment review workflow to change its driver' });
  }

  const editableFields = [
    'vehicleType', 'serviceType', 'make', 'model', 'year', 'color',
    'plateNumber', 'capacity', 'seatLayout', 'photos', 'vehiclePhoto',
    'registrationExpiry', 'registrationPhoto', 'insuranceExpiry', 'insurancePhoto',
    'ownershipType', 'ownerFullName', 'ownerPhoneNumber', 'ownerNationalId', 'ownerNationalIdPhoto', 'authorizationLetterPhoto',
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

  if (Object.prototype.hasOwnProperty.call(update, 'seatLayout')) {
    const seatLayout = normalizeVehicleSeatLayout(update.seatLayout, capacity);
    if (seatLayout.error) return res.status(400).json({ error: seatLayout.error });
    update.seatLayout = seatLayout.seatLayout;
  } else if (
    Object.prototype.hasOwnProperty.call(update, 'capacity')
    && vehicle.seatLayout?.length
    && vehicle.seatLayout.length !== capacity
  ) {
    update.seatLayout = [];
  }

  if (update.status) update.isActive = update.status === 'active';
  if (update.isActive !== undefined) update.status = update.isActive ? 'active' : 'inactive';
  if (Array.isArray(update.photos)) {
    update.photos = [...new Set(update.photos.map((photo) => String(photo).trim()).filter(Boolean))];
    if (update.vehiclePhoto === undefined) update.vehiclePhoto = update.photos[0] || null;
  }

  const ownership = normalizeVehicleOwnership(update, vehicle);
  if (ownership.error) return res.status(400).json({ error: ownership.error });

  const ownerDetailsChanged = (
    ownership.ownershipType !== (vehicle.ownershipType || 'self_owned')
    || ownership.ownerFullName !== (vehicle.ownerFullName || null)
    || ownership.ownerPhoneNumber !== (vehicle.ownerPhoneNumber || null)
    || ownership.ownerNationalId !== (vehicle.ownerNationalId || null)
    || ownership.ownerNationalIdPhoto !== (vehicle.ownerNationalIdPhoto || null)
    || ownership.authorizationLetterPhoto !== (vehicle.authorizationLetterPhoto || null)
  );
  const ownerDriver = vehicle.driver
    ? await Driver.findById(vehicle.driver).select('user documents').lean()
    : null;
  const willBeActive = update.status !== undefined
    ? update.status === 'active'
    : (update.isActive !== undefined ? Boolean(update.isActive) : (vehicle.isActive && vehicle.status !== 'inactive'));

  if (willBeActive) {
    const expiryIssue = vehicle.driver
      ? getVehicleExpiryIssue({
        registrationExpiry: update.registrationExpiry ?? vehicle.registrationExpiry,
        insuranceExpiry: update.insuranceExpiry ?? vehicle.insuranceExpiry
      })
      : null;
    if (expiryIssue) return res.status(400).json({ error: expiryIssue });

    const hasLibrePhoto = Boolean(
      update.registrationPhoto ?? vehicle.registrationPhoto ?? ownerDriver?.documents?.librePhoto?.data
    );
    if (
      !vehicle.vehicleType
      || !vehicle.make
      || !vehicle.model
      || !vehicle.year
      || !vehicle.color
      || !vehicle.plateNumber
      || !vehicle.capacity
      || !(update.vehiclePhoto || vehicle.vehiclePhoto)
      || !hasLibrePhoto
      || !(update.insurancePhoto || vehicle.insurancePhoto)
    ) {
      return res.status(400).json({
        error: 'Vehicle details, photo, registration, and insurance documents are required before activation'
      });
    }
  }

  if (willBeActive && ownership.ownershipType === 'third_party_owned') {
    const hasLibrePhoto = Boolean(
      update.registrationPhoto ?? vehicle.registrationPhoto ?? ownerDriver?.documents?.librePhoto?.data
    );
    if (
      ownerDetailsChanged
      || vehicle.ownerVerificationStatus !== 'verified'
      || !ownership.ownerNationalIdPhoto
      || !hasLibrePhoto
      || !ownership.authorizationLetterPhoto
    ) {
      return res.status(400).json({
        error: 'Third-party vehicles require verified owner identity, Fayda ID, registration (Libre), and signed authorization before activation'
      });
    }
  }

  if (ownership.ownershipType === 'self_owned') {
    vehicle.ownerVerificationStatus = 'not_required';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = null;
    vehicle.ownerVerificationNotes = null;
  } else if (ownerDetailsChanged) {
    vehicle.ownerVerificationStatus = 'pending';
    vehicle.ownerVerifiedAt = null;
    vehicle.ownerVerifiedBy = null;
    vehicle.ownerVerificationNotes = null;
    vehicle.status = 'inactive';
    vehicle.isActive = false;
  }

  const wasInactive = !vehicle.isActive || vehicle.status === 'inactive';
  vehicle.set({
    ...update,
    ...ownership,
    vehicleType,
    serviceType,
    capacity,
    updatedAt: new Date()
  });
  if (!vehicle.registrationPhoto && ownerDriver?.documents?.librePhoto?.data) {
    vehicle.registrationPhoto = ownerDriver.documents.librePhoto.data;
  }
  await vehicle.save();

  if (wasInactive && vehicle.isActive && vehicle.status === 'active' && vehicle.driver) {
    const activeAssignment = await VehicleAssignment.exists({ vehicle: vehicle._id, status: 'active' });
    if (!activeAssignment) {
      await VehicleAssignment.create({
        vehicle: vehicle._id,
        driver: vehicle.driver,
        ownershipType: vehicle.ownershipType,
        ownerFullName: vehicle.ownerFullName,
        ownerPhoneNumber: vehicle.ownerPhoneNumber,
        ownerNationalId: vehicle.ownerNationalId,
        ownerNationalIdPhoto: vehicle.ownerNationalIdPhoto,
        authorizationLetterPhoto: vehicle.authorizationLetterPhoto,
        status: 'active',
        assignedAt: new Date()
      });
    }
  }

  if (wasInactive && vehicle.isActive && vehicle.status === 'active' && vehicle.driver) {
    if (ownerDriver?.user) {
      await createNotification(
        ownerDriver.user,
        'vehicle_approved',
        'Vehicle approved',
        `Your vehicle ${vehicle.make} ${vehicle.model} (${vehicle.plateNumber}) has been approved by an admin and is ready for service.`,
        { vehicleId: vehicle._id, plateNumber: vehicle.plateNumber }
      );
      if (isInitialized()) {
        getIO().to(`user_${ownerDriver.user}`).emit('vehicle_approved', {
          vehicleId: vehicle._id,
          plateNumber: vehicle.plateNumber,
          status: vehicle.status
        });
      }
    }
  }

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
