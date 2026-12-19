const mongoose = require('mongoose');

const seatSchema = new mongoose.Schema({
  seatId: { type: String, required: true },
  row: { type: Number, min: 1, max: 30, default: null },
  column: { type: Number, min: 1, max: 9, default: null },
  status: {
    type: String,
    enum: ['available', 'reserved', 'booked', 'occupied', 'expired'],
    default: 'available'
  },
  passenger: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rideRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'RideRequest', default: null },
  holdExpiresAt: { type: Date, default: null },
  bookingCode: { type: String, default: null },
  qrCode: { type: String, default: null },
  bookedAt: { type: Date, default: null },
  checkedInAt: { type: Date, default: null }
}, { _id: false });

const farePricingSchema = new mongoose.Schema({
  source: {
    type: String,
    enum: ['tariff', 'override'],
    default: 'tariff'
  },
  distanceKm: { type: Number, default: null },
  durationMinutes: { type: Number, default: null },
  routeSource: { type: String, default: null },
  pricingConfig: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PricingConfig',
    default: null
  },
  calculatedFarePerSeat: { type: Number, default: null },
  fareBreakdown: {
    baseFare: Number,
    distanceFare: Number,
    timeFare: Number,
    surgeMultiplier: Number,
    totalFare: Number,
    minimumFare: Number,
    maximumFare: { type: Number, default: null },
    currency: { type: String, default: 'ETB' }
  }
}, { _id: false });

const vehicleTripSchema = new mongoose.Schema({
  vehicle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Vehicle',
    required: true
  },
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  rideType: {
    type: String,
    enum: ['intra_city', 'intercity'],
    required: true
  },
  vehicleType: {
    type: String,
    required: true,
    trim: true,
    lowercase: true
  },
  destinationCity: {
    type: String,
    default: null
  },
  departureCity: {
    type: String,
    default: 'Dire Dawa'
  },
  departureTerminal: {
    type: String,
    default: null
  },
  destinationTerminal: {
    type: String,
    default: null
  },
  departureDate: {
    type: Date,
    default: null
  },
  estimatedArrivalTime: {
    type: Date,
    default: null
  },
  baggagePolicy: {
    type: String,
    default: null
  },
  departureTime: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ['scheduled', 'boarding', 'in_progress', 'completed', 'cancelled'],
    default: 'scheduled'
  },
  capacity: {
    type: Number,
    required: true
  },
  seats: [seatSchema],
  farePerSeat: {
    type: Number,
    default: 0
  },
  farePricing: {
    type: farePricingSchema,
    default: null
  },
  passengers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'RideRequest'
  }],
  totalCollected: {
    type: Number,
    default: 0
  },
  holdDurationMinutes: {
    type: Number,
    default: 15,
    min: 1,
    max: 120
  },
  escrowAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  escrowStatus: {
    type: String,
    enum: ['none', 'held', 'released', 'refunded'],
    default: 'none'
  },
  payoutStatus: {
    type: String,
    enum: ['not_due', 'pending', 'paid', 'partially_paid'],
    default: 'not_due'
  },
  platformCommission: {
    type: Number,
    default: 0,
    min: 0
  },
  driverPayoutAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  payoutSettledAt: {
    type: Date,
    default: null
  },
  driverReminder2hSentAt: {
    type: Date,
    default: null
  },
  driverReminder30mSentAt: {
    type: Date,
    default: null
  },
  overdueAlertSentAt: {
    type: Date,
    default: null
  },
  delayStatus: {
    type: String,
    enum: ['on_time', 'delayed', 'overdue', null],
    default: 'on_time'
  },
  cancellationReason: {
    type: String,
    default: null
  },
  cancelledBy: {
    type: String,
    enum: ['admin', 'system', null],
    default: null
  },
  cancelledAt: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

vehicleTripSchema.index({ status: 1, rideType: 1, vehicleType: 1 });
vehicleTripSchema.index({ destinationCity: 1, status: 1 });
vehicleTripSchema.index({ driver: 1, status: 1 });
vehicleTripSchema.index({ vehicle: 1, status: 1 });
vehicleTripSchema.index({ vehicle: 1, departureTime: 1, status: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['scheduled', 'boarding'] } } });

vehicleTripSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('VehicleTrip', vehicleTripSchema);
