const mongoose = require('mongoose');

const intercityPassengerTicketSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 100 },
  nationalId: {
    type: String,
    required: true,
    trim: true,
    match: [/^\d{16}$/, 'National ID must contain exactly 16 digits']
  },
  seatNumbers: { type: [String], required: true },
  isBooker: { type: Boolean, default: false },
  ticketToken: { type: String, default: null },
  checkedInAt: { type: Date, default: null }
}, { _id: true });

const rideRequestSchema = new mongoose.Schema({
  passenger: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  rideType: {
    type: String,
    enum: ['intra_city', 'intercity'],
    required: [true, 'Ride type is required']
  },
  pickupLocation: {
    address: { type: String, required: true },
    coordinates: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }
    },
    placeId: String
  },
  dropoffLocation: {
    address: { type: String, required: true },
    coordinates: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }
    },
    placeId: String
  },
  route: {
    distance: { type: Number, default: 0 },
    duration: { type: Number, default: 0 },
    polyline: String,
    geometry: [[Number]],
    source: { type: String, enum: ['osrm', 'haversine'], default: 'haversine' }
  },
  estimatedFare: {
    type: Number,
    required: true
  },
  fareBreakdown: {
    baseFare: Number,
    distanceFare: Number,
    timeFare: Number,
    surgeMultiplier: { type: Number, default: 1 },
    minimumFare: Number,
    maximumFare: { type: Number, default: null },
    totalFare: Number,
    currency: { type: String, default: 'ETB' }
  },
  pricingConfigId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PricingConfig',
    default: null
  },
  paymentMethod: {
    type: String,
    enum: ['cash', 'telebirr', 'chapa', 'wallet'],
    default: 'cash'
  },
  finalFare: {
    type: Number,
    default: null
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'driver_arriving', 'driver_arrived', 'in_progress', 'completed', 'cancelled', 'expired'],
    default: 'pending'
  },
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    default: null
  },
  selectedDriver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    default: null
  },
  driverSelectionPending: {
    type: Boolean,
    default: false
  },
  driverSelectedAt: {
    type: Date,
    default: null
  },
  vehicle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Vehicle',
    default: null
  },
  vehicleType: {
    type: String,
    trim: true,
    lowercase: true,
    default: null
  },
  passengersCount: {
    type: Number,
    default: 1,
    min: 1,
    max: 30
  },
  selectedSeats: [{
    type: String
  }],
  passengerTickets: {
    type: [intercityPassengerTicketSchema],
    default: []
  },
  vehicleTrip: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'VehicleTrip',
    default: null
  },
  bookingStatus: {
    type: String,
    enum: ['draft', 'reserved', 'confirmed', 'checked_in', 'cancelled', 'expired', 'refunded'],
    default: 'draft'
  },
  paymentStatus: {
    type: String,
    enum: ['unpaid', 'processing', 'pending', 'completed', 'failed', 'refund_pending', 'refunded'],
    default: 'unpaid'
  },
  paymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payment',
    default: null
  },
  paymentProcessingAt: {
    type: Date,
    default: null
  },
  bookingCode: {
    type: String,
    default: undefined,
    unique: true,
    sparse: true
  },
  qrCode: {
    type: String,
    default: null
  },
  holdExpiresAt: {
    type: Date,
    default: null
  },
  paidAt: {
    type: Date,
    default: null
  },
  checkedInAt: {
    type: Date,
    default: null
  },
  reminder24hSentAt: {
    type: Date,
    default: null
  },
  reminder1hSentAt: {
    type: Date,
    default: null
  },
  refundAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  refundStatus: {
    type: String,
    enum: ['none', 'pending', 'processed', 'rejected', 'failed'],
    default: 'none'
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
  refundRequestSource: {
    type: String,
    enum: ['passenger', 'system', null],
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
  scheduledTime: {
    type: Date,
    default: null
  },
  isScheduled: {
    type: Boolean,
    default: false
  },
  cancellationReason: String,
  cancelledBy: {
    type: String,
    enum: ['passenger', 'driver', 'admin', 'system', null],
    default: null
  },
  cancelledAt: Date,
  passengerHistoryHiddenAt: {
    type: Date,
    default: null
  },
  expiresAt: {
    type: Date,
    default: function () {
      if (this.isScheduled || this.scheduledTime) return null;
      return new Date(Date.now() + 5 * 60 * 1000);
    }
  },
  promoCode: String,
  notes: String,
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

rideRequestSchema.index({ passenger: 1, status: 1 });
rideRequestSchema.index({ status: 1, rideType: 1 });
rideRequestSchema.index({ 'pickupLocation.coordinates': '2dsphere' });
rideRequestSchema.index({ 'passengerTickets.ticketToken': 1 }, { sparse: true });
rideRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

rideRequestSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('RideRequest', rideRequestSchema);
