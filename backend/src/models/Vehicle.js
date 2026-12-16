const mongoose = require('mongoose');

const vehicleSchema = new mongoose.Schema({
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    default: null
  },
  vehicleType: {
    type: String,
    required: [true, 'Vehicle type is required'],
    trim: true,
    lowercase: true,
    match: [/^[a-z][a-z0-9_]{0,39}$/, 'Invalid vehicle type key']
  },
  make: {
    type: String,
    required: [true, 'Vehicle make is required']
  },
  model: {
    type: String,
    required: [true, 'Vehicle model is required']
  },
  year: {
    type: Number,
    required: [true, 'Vehicle year is required'],
    min: 2000,
    max: new Date().getFullYear() + 1
  },
  color: {
    type: String,
    required: [true, 'Vehicle color is required']
  },
  plateNumber: {
    type: String,
    required: [true, 'Plate number is required'],
    unique: true
  },
  registrationExpiry: {
    type: Date
  },
  registrationPhoto: {
    type: String
  },
  vehiclePhoto: {
    type: String
  },
  photos: [{
    type: String
  }],
  capacity: {
    type: Number,
    default: 4,
    min: 1,
    max: 30
  },
  seatLayout: {
    type: [{
      seatId: { type: String, required: true, trim: true },
      row: { type: Number, required: true, min: 1, max: 30 },
      column: { type: Number, required: true, min: 1, max: 9 }
    }],
    default: []
  },
  serviceType: {
    type: String,
    enum: ['intra_city', 'intercity', 'both'],
    default: 'both'
  },
  insuranceExpiry: {
    type: Date
  },
  insurancePhoto: {
    type: String
  },
  ownershipType: {
    type: String,
    enum: ['self_owned', 'third_party_owned'],
    default: 'self_owned'
  },
  ownerFullName: {
    type: String,
    trim: true,
    default: null
  },
  ownerPhoneNumber: {
    type: String,
    trim: true,
    default: null
  },
  ownerNationalId: {
    type: String,
    trim: true,
    default: null
  },
  ownerNationalIdPhoto: {
    type: String,
    default: null
  },
  authorizationLetterPhoto: {
    type: String,
    default: null
  },
  ownerVerificationStatus: {
    type: String,
    enum: ['not_required', 'pending', 'verified', 'rejected'],
    default: function () {
      return this.ownershipType === 'third_party_owned' ? 'pending' : 'not_required';
    }
  },
  ownerVerifiedAt: {
    type: Date,
    default: null
  },
  ownerVerifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  ownerVerificationNotes: {
    type: String,
    default: null
  },
  isActive: {
    type: Boolean,
    default: true
  },
  status: {
    type: String,
    enum: ['active', 'inactive'],
    default: 'active'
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

vehicleSchema.index({ driver: 1 });
vehicleSchema.index({ plateNumber: 1 });
vehicleSchema.index({ vehicleType: 1, serviceType: 1 });

vehicleSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  if (this.status) this.isActive = this.status === 'active';
  next();
});

module.exports = mongoose.model('Vehicle', vehicleSchema);
