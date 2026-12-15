const Trip = require('../../models/Trip');
const VehicleTrip = require('../../models/VehicleTrip');
const RideRequest = require('../../models/RideRequest');
const ChatMessage = require('../../models/ChatMessage');
const ChatRead = require('../../models/ChatRead');
const { asyncHandler } = require('../../middleware/errorHandler');

const findParticipantTrip = async (tripId, userId) => {
  const trip = await Trip.findById(tripId).populate('driver', 'user').lean();
  if (trip) {
    const driverUserId = trip.driver?.user?.toString();
    const isPassenger = trip.passenger?.toString() === userId;
    const isDriver = driverUserId === userId;
    return isPassenger || isDriver
      ? { ...trip, chatParticipantUserIds: [trip.passenger?.toString(), driverUserId].filter(Boolean) }
      : null;
  }

  const vehicleTrip = await VehicleTrip.findOne({ _id: tripId, rideType: 'intercity' }).lean();
  if (!vehicleTrip) return null;

  const driverUserId = vehicleTrip.driver?.toString();
  const isDriver = driverUserId === userId;
  const passengerBooking = await RideRequest.exists({
    vehicleTrip: vehicleTrip._id,
    passenger: userId,
    bookingStatus: { $in: ['reserved', 'confirmed', 'checked_in'] }
  });
  if (!isDriver && !passengerBooking) return null;

  const passengerBookings = await RideRequest.find({
    vehicleTrip: vehicleTrip._id,
    bookingStatus: { $in: ['reserved', 'confirmed', 'checked_in'] }
  }).distinct('passenger');
  return {
    ...vehicleTrip,
    chatParticipantUserIds: [...new Set([driverUserId, ...passengerBookings.map(String)].filter(Boolean))]
  };
};

exports.getMessages = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);

  const trip = await findParticipantTrip(tripId, req.user._id.toString());
  if (!trip) {
    return res.status(403).json({ error: 'Not authorized for this trip chat' });
  }

  const messages = await ChatMessage.find({ trip: tripId })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();

  res.json({
    messages: messages.map((m) => ({
      id: m._id,
      tripId: m.trip,
      senderId: m.sender,
      senderRole: m.senderRole,
      text: m.deleted ? '' : m.text,
      edited: Boolean(m.edited),
      deleted: Boolean(m.deleted),
      timestamp: m.createdAt
    }))
  });
});

const emitChatUpdate = async (event, message) => {
  try {
    const trip = await findParticipantTrip(message.trip.toString(), message.sender.toString());
    if (!trip) return;
    const { getIO } = require('../../sockets/socketManager');
    const io = getIO();
    const payload = {
      id: message._id,
      tripId: message.trip,
      senderId: message.sender,
      senderRole: message.senderRole,
      text: message.deleted ? '' : message.text,
      edited: Boolean(message.edited),
      deleted: Boolean(message.deleted),
      timestamp: message.createdAt
    };
    trip.chatParticipantUserIds.forEach(userId => io.to(`user_${userId}`).emit(event, payload));
  } catch (socketError) {
    // Socket layer is optional; polling will pick up the change.
  }
};

exports.editMessage = asyncHandler(async (req, res) => {
  const { messageId } = req.params;
  const text = String(req.body?.text || '').trim();
  if (!text) {
    return res.status(400).json({ error: 'text is required' });
  }

  const message = await ChatMessage.findById(messageId);
  if (!message) {
    return res.status(404).json({ error: 'Message not found' });
  }
  if (message.sender.toString() !== req.user._id.toString()) {
    return res.status(403).json({ error: 'You can only edit your own messages' });
  }
  const trip = await findParticipantTrip(message.trip.toString(), req.user._id.toString());
  if (!trip) {
    return res.status(403).json({ error: 'Not authorized for this trip chat' });
  }

  message.text = text;
  message.edited = true;
  message.deleted = false;
  await message.save();

  await emitChatUpdate('chat_edited', message);
  res.json({ message: {
    id: message._id,
    tripId: message.trip,
    senderId: message.sender,
    senderRole: message.senderRole,
    text,
    edited: true,
    deleted: false,
    timestamp: message.createdAt
  } });
});

exports.deleteMessage = asyncHandler(async (req, res) => {
  const { messageId } = req.params;

  const message = await ChatMessage.findById(messageId);
  if (!message) {
    return res.status(404).json({ error: 'Message not found' });
  }
  if (message.sender.toString() !== req.user._id.toString()) {
    return res.status(403).json({ error: 'You can only delete your own messages' });
  }
  const trip = await findParticipantTrip(message.trip.toString(), req.user._id.toString());
  if (!trip) {
    return res.status(403).json({ error: 'Not authorized for this trip chat' });
  }

  message.deleted = true;
  message.edited = false;
  await message.save();

  await emitChatUpdate('chat_deleted', message);
  res.json({ message: {
    id: message._id,
    tripId: message.trip,
    senderId: message.sender,
    senderRole: message.senderRole,
    text: '',
    edited: false,
    deleted: true,
    timestamp: message.createdAt
  } });
});

exports.sendMessage = asyncHandler(async (req, res) => {
  const { tripId } = req.params;
  const text = String(req.body?.text || '').trim();
  if (!text) {
    return res.status(400).json({ error: 'text is required' });
  }

  const trip = await findParticipantTrip(tripId, req.user._id.toString());
  if (!trip || !trip._id) {
    return res.status(403).json({ error: 'Not authorized for this trip chat' });
  }

  const message = await ChatMessage.create({
    trip: trip._id,
    sender: req.user._id,
    senderRole: req.user.role,
    text
  });

  const payload = {
    id: message._id,
    tripId,
    senderId: req.user._id.toString(),
    senderRole: req.user.role,
    text,
    timestamp: message.createdAt ? new Date(message.createdAt).toISOString() : new Date().toISOString()
  };

  try {
    const { getIO } = require('../../sockets/socketManager');
    const io = getIO();
    const event = req.user.role === 'driver' ? 'trip_message' : 'chat_message';
    trip.chatParticipantUserIds
      .filter(userId => userId !== req.user._id.toString())
      .forEach(userId => io.to(`user_${userId}`).emit(event, payload));
  } catch (socketError) {
    // Socket layer is optional; the message is already persisted for REST polling.
  }

  res.status(201).json({ message: payload });
});

exports.markRead = asyncHandler(async (req, res) => {
  const { tripId } = req.params;

  const trip = await findParticipantTrip(tripId, req.user._id.toString());
  if (!trip) {
    return res.status(403).json({ error: 'Not authorized for this trip chat' });
  }

  await ChatRead.updateOne(
    { trip: tripId, user: req.user._id },
    { $set: { lastReadAt: new Date() } },
    { upsert: true }
  );

  res.json({ success: true });
});

exports.getUnread = asyncHandler(async (req, res) => {
  const driver = req.user.role === 'driver'
    ? await require('../../models/Driver').findOne({ user: req.user._id }).lean()
    : null;

  const tripQuery = req.user.role === 'driver'
    ? { driver: driver?._id }
    : { passenger: req.user._id };

  const trips = await Trip.find(tripQuery).select('_id status').lean();

  const readRecords = await ChatRead.find({ user: req.user._id, trip: { $in: trips.map((t) => t._id) } }).lean();
  const readByTrip = new Map(readRecords.map((r) => [r.trip.toString(), r.lastReadAt]));

  const result = [];
  for (const trip of trips) {
    const tripId = trip._id.toString();
    const lastReadAt = readByTrip.get(tripId);

    const match = { trip: trip._id, sender: { $ne: req.user._id } };
    if (lastReadAt) match.createdAt = { $gt: lastReadAt };

    const unread = await ChatMessage.countDocuments(match);
    result.push({ tripId, status: trip.status, unread });
  }

  res.json({ trips: result });
});
