const mongoose = require('mongoose');

const tripSchema = new mongoose.Schema({
  rideRequest: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'RideRequest',
    required: true
  },
  passenger: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    required: true
  },
  vehicle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Vehicle',
    required: true
  },
  status: {
    type: String,
    enum: ['driver_arriving', 'driver_arrived', 'in_progress', 'completed', 'cancelled'],
    default: 'driver_arriving'
  },
  paymentMethod: {
    type: String,
    enum: ['cash', 'telebirr', 'chapa', 'wallet']
  },
  pickupLocation: {
    address: String,
    coordinates: [Number]
  },
  dropoffLocation: {
    address: String,
    coordinates: [Number]
  },
  actualRoute: [{
    coordinates: [Number],
    timestamp: Date,
    speed: Number,
    accuracy: Number
  }],
  lastTrackedLocation: {
    coordinates: [Number],
    timestamp: Date,
    accuracy: Number
  },
  actualDistance: {
    type: Number,
    default: 0
  },
  actualDuration: {
    type: Number,
    default: 0
  },
  liveShareTokenHash: {
    type: String,
    default: undefined,
    select: false
  },
  routeDeviationCount: {
    type: Number,
    default: 0
  },
  routeDeviationActive: {
    type: Boolean,
    default: false
  },
  routeDeviationUpdatedAt: Date,
  startTime: Date,
  endTime: Date,
  acceptedAt: {
    type: Date,
    default: Date.now
  },
  estimatedArrivalAt: {
    type: Date,
    default: null
  },
  lateWarningSentAt: {
    type: Date,
    default: null
  },
  noShow: {
    type: Boolean,
    default: false
  },
  noShowParty: {
    type: String,
    enum: ['driver', 'passenger', null],
    default: null
  },
  noShowReason: {
    type: String,
    default: null
  },
  cancellationReason: {
    type: String,
    default: null
  },
  cancelledBy: {
    type: String,
    enum: ['passenger', 'driver', 'admin', 'system', null],
    default: null
  },
  cancelledAt: {
    type: Date,
    default: null
  },
  rideType: {
    type: String,
    enum: ['intra_city', 'intercity'],
    default: 'intra_city'
  },
  pricingConfigId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PricingConfig',
    default: null
  },
  fare: {
    baseFare: Number,
    distanceFare: Number,
    timeFare: Number,
    surgeMultiplier: { type: Number, default: 1 },
    minimumFare: Number,
    maximumFare: { type: Number, default: null },
    totalFare: Number,
    currency: { type: String, default: 'ETB' }
  },
  payment: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payment',
    default: null
  },
  refundStatus: {
    type: String,
    enum: ['none', 'pending', 'processed', 'rejected'],
    default: 'none'
  },
  refundAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  refundProcessedAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  refundReason: {
    type: String,
    trim: true,
    default: null
  },
  refundDecisionReason: {
    type: String,
    trim: true,
    default: null
  },
  refundRequestedAt: {
    type: Date,
    default: null
  },
  refundProcessedAt: {
    type: Date,
    default: null
  },
  refundProcessedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  refundDecidedAt: {
    type: Date,
    default: null
  },
  refundDecidedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  passengerRating: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Rating',
    default: null
  },
  driverRating: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Rating',
    default: null
  },
  responseTime: {
    type: Number,
    default: 0
  },
  hasDispute: {
    type: Boolean,
    default: false
  },
  disputeIssue: {
    type: String,
    default: null
  },
  disputeStatus: {
    type: String,
    enum: ['open', 'investigating', 'resolved'],
    default: 'open'
  },
  disputeResolution: {
    type: String,
    default: null
  },
  promoCode: {
    type: String,
    default: null
  },
  promoDiscount: {
    type: Number,
    default: 0
  },
  hasLostItem: {
    type: Boolean,
    default: false
  },
  lostItemDescription: {
    type: String,
    default: null
  },
  lostItemStatus: {
    type: String,
    enum: ['pending', 'in_transit', 'returned'],
    default: 'pending'
  },
  hasDriverIssue: {
    type: Boolean,
    default: false
  },
  driverIssueType: {
    type: String,
    default: null
  },
  driverIssueDescription: {
    type: String,
    default: null
  },
  driverIssueStatus: {
    type: String,
    enum: ['open', 'resolved'],
    default: 'open'
  },
  driverIssueResolution: {
    type: String,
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

tripSchema.index({ passenger: 1, createdAt: -1 });
tripSchema.index({ driver: 1, createdAt: -1 });
tripSchema.index({ status: 1 });
tripSchema.index({ createdAt: -1 });
tripSchema.index({ liveShareTokenHash: 1 }, { unique: true, sparse: true });

tripSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('Trip', tripSchema);
