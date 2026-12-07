const SOSAlert = require('../../models/SOSAlert');
const Incident = require('../../models/Incident');
const User = require('../../models/User');
const Trip = require('../../models/Trip');
const Driver = require('../../models/Driver');
const { sendRideNotification } = require('../../services/smsService');
const { notifyRideUpdate, createNotification } = require('../../services/notificationService');
const { dispatchWebhooks } = require('../../services/webhookService');
const { getIO } = require('../../sockets/socketManager');
const logger = require('../../config/logger');
const { asyncHandler } = require('../../middleware/errorHandler');

exports.triggerSOS = asyncHandler(async (req, res) => {
  const { tripId, message, coordinates, type, description, location } = req.body;

  const user = await User.findById(req.user._id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  let trip = null;
  if (tripId) {
    trip = await Trip.findById(tripId);
  }

  const sosCoordinates = coordinates
    || location?.coordinates
    || user.currentLocation?.coordinates
    || [0, 0];
  const sosAddress = location?.address
    || (sosCoordinates && sosCoordinates[1] !== 0 ? `${sosCoordinates[1]}, ${sosCoordinates[0]}` : 'Current Location');
  const sosMessage = message || description || 'Emergency SOS Alert';

  const sosAlert = await SOSAlert.create({
    user: req.user._id,
    trip: tripId || null,
    message: sosMessage,
    type: type || 'general',
    userName: `${user.firstName} ${user.lastName}`.trim(),
    userPhone: user.phoneNumber,
    location: {
      type: 'Point',
      coordinates: sosCoordinates,
      address: sosAddress
    }
  });

  const io = getIO();
  io.to('admins').emit('sos_alert', {
    alertId: sosAlert._id,
    userId: req.user._id,
    userName: `${user.firstName} ${user.lastName}`,
    phoneNumber: user.phoneNumber,
    location: sosCoordinates,
    type: sosAlert.type,
    message: sosAlert.message,
    tripId: tripId || null,
    timestamp: new Date()
  });

  dispatchWebhooks('sos_triggered', {
    alertId: sosAlert._id,
    userId: req.user._id,
    userName: `${user.firstName} ${user.lastName}`,
    phoneNumber: user.phoneNumber,
    location: sosCoordinates,
    type: sosAlert.type,
    message: sosAlert.message,
    tripId: tripId || null,
    triggeredAt: new Date()
  });

  if (user.emergencyContacts && user.emergencyContacts.length > 0) {
    for (const contact of user.emergencyContacts) {
      await sendRideNotification(contact.phoneNumber, 'sos_alert', {
        userName: `${user.firstName} ${user.lastName}`,
        location: sosAddress,
        message: sosMessage
      });

      sosAlert.notifiedContacts.push({
        name: contact.name,
        phoneNumber: contact.phoneNumber,
        notifiedAt: new Date()
      });
    }
  }

  sosAlert.notifiedAdmin = true;
  sosAlert.adminNotifiedAt = new Date();
  await sosAlert.save();

  if (trip && trip.driver) {
    const driver = await Driver.findById(trip.driver);
    if (driver) {
      await createNotification(driver.user, 'sos_alert', 'Emergency Alert',
        `Passenger has triggered an SOS alert`, { alertId: sosAlert._id });
    }
  }

  logger.warn('SOS Alert triggered', { userId: req.user._id, alertId: sosAlert._id });

  res.status(201).json({
    message: 'SOS alert triggered',
    alertId: sosAlert._id
  });
});

exports.resolveSOS = asyncHandler(async (req, res) => {
  const { alertId } = req.params;
  const { resolution, notes } = req.body;

  const sosAlert = await SOSAlert.findById(alertId);
  if (!sosAlert) {
    return res.status(404).json({ error: 'SOS alert not found' });
  }

  const validStatuses = ['resolved', 'false_alarm'];
  if (!validStatuses.includes(resolution)) {
    return res.status(400).json({ error: 'Invalid resolution. Must be "resolved" or "false_alarm".' });
  }

  sosAlert.status = resolution;
  sosAlert.resolvedBy = req.user._id;
  sosAlert.resolvedAt = new Date();
  sosAlert.resolutionNotes = notes;
  await sosAlert.save();

  if (sosAlert.user) {
    await createNotification(sosAlert.user, 'sos_alert', 'Alert Resolved',
      `Your SOS alert has been ${resolution}`, { alertId: sosAlert._id });
  }

  const io = getIO();
  io.to('admins').emit('sos_resolved', {
    alertId: sosAlert._id,
    status: resolution,
    resolvedBy: req.user._id
  });

  logger.info('SOS Alert resolved', { alertId, resolution });

  res.json({ message: 'SOS alert resolved', sosAlert });
});

exports.getActiveSOSAlerts = asyncHandler(async (req, res) => {
  const alerts = await SOSAlert.find({ status: 'active' })
    .populate('user', 'firstName lastName phoneNumber')
    .populate('trip')
    .sort({ createdAt: -1 });

  res.json({ alerts });
});

exports.getUserSOSHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10 } = req.query;

  const alerts = await SOSAlert.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await SOSAlert.countDocuments({ user: req.user._id });

  res.json({ alerts, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});

exports.shareTrip = asyncHandler(async (req, res) => {
  const { tripId, contactPhoneNumbers } = req.body;

  const trip = await Trip.findById(tripId)
    .populate('passenger', 'firstName lastName phoneNumber')
    .populate('driver', 'user')
    .populate({
      path: 'driver',
      populate: { path: 'user', select: 'firstName lastName phoneNumber' }
    })
    .populate('vehicle', 'make model color plateNumber');

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }
  if (trip.passenger?._id?.toString() !== req.user._id.toString()) {
    return res.status(403).json({ error: 'Only the passenger can share this trip' });
  }
  if (!['driver_arriving', 'driver_arrived', 'in_progress'].includes(trip.status)) {
    return res.status(409).json({ error: 'Only active trips can be shared' });
  }
  if (
    !Array.isArray(contactPhoneNumbers) ||
    contactPhoneNumbers.length === 0 ||
    contactPhoneNumbers.length > 10 ||
    contactPhoneNumbers.some((phone) => !/^\+?[0-9 ()-]{7,20}$/.test(String(phone)))
  ) {
    return res.status(400).json({ error: 'Provide 1 to 10 valid contact phone numbers' });
  }

  for (const phone of contactPhoneNumbers) {
    await sendRideNotification(phone, 'ride_request', {
      message: `${trip.passenger.firstName} is sharing their trip. Driver: ${trip.driver.user.firstName} ${trip.driver.user.lastName}, Vehicle: ${trip.vehicle.plateNumber}`
    });
  }

  res.json({ message: 'Trip shared successfully' });
});

exports.createUserIncident = asyncHandler(async (req, res) => {
  const { tripId, category, description, location, severity } = req.body;

  const validCategories = ['assault', 'theft', 'accident', 'harassment', 'reckless_driving', 'substance_abuse', 'vehicle_safety', 'passenger_misbehavior', 'vehicle_damage', 'fake_emergency', 'payment_evasion', 'other'];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: 'Invalid category' });
  }

  const user = await User.findById(req.user._id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const incidentData = {
    reportedBy: req.user._id,
    category,
    description,
    severity: severity || 'medium',
    status: 'reported'
  };

  if (location) {
    if (location.address) {
      incidentData.locationAddress = location.address;
    }
    if (Array.isArray(location.coordinates) && location.coordinates.length >= 2) {
      incidentData.location = {
        type: 'Point',
        coordinates: location.coordinates,
        address: location.address || ''
      };
    }
  }

  if (tripId) {
    const trip = await Trip.findById(tripId);
    if (trip) {
      incidentData.trip = tripId;
      if (user.role === 'passenger' && trip.driver) {
        incidentData.reportedDriver = trip.driver;
      }
      if (user.role === 'driver' && trip.passenger) {
        incidentData.reportedUser = trip.passenger;
      }
    }
  }

  const incident = await Incident.create(incidentData);

  const io = getIO();
  io.to('admins').emit('incident_reported', {
    incidentId: incident._id,
    category,
    severity: incident.severity,
    reportedBy: `${user.firstName} ${user.lastName}`,
    timestamp: new Date()
  });

  await createNotification(
    req.user._id,
    'incident_reported',
    'Issue Report Received',
    `Your ${category.replace(/_/g, ' ')} report has been received and is being reviewed by our team.`,
    { incidentId: incident._id, category },
    'in_app'
  );

  logger.info('User incident reported', { userId: req.user._id, incidentId: incident._id, category });

  res.status(201).json({
    message: 'Incident reported successfully',
    incidentId: incident._id
  });
});

exports.getUserIncidents = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10 } = req.query;

  const incidents = await Incident.find({ reportedBy: req.user._id })
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(parseInt(limit));

  const total = await Incident.countDocuments({ reportedBy: req.user._id });

  res.json({ incidents, total, page: parseInt(page), pages: Math.ceil(total / limit) });
});
