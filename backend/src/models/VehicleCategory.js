const mongoose = require('mongoose');

const vehicleCategorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
    match: [/^[a-z][a-z0-9_]{0,39}$/, 'Name must be a lowercase type key using letters, numbers, and underscores']
  },
  displayName: {
    type: String,
    required: true
  },
  description: String,
  icon: String,
  capacity: {
    passengers: {
      type: Number,
      required: true,
      default: 4,
      min: 1,
      max: 30
    },
    luggage: {
      type: Number,
      default: 2
    }
  },
  vehicleRequirements: {
    minYear: Number,
    maxAge: Number, // in years
    insuranceRequired: {
      type: Boolean,
      default: true
    },
    licenseType: String,
    inspectionRequired: {
      type: Boolean,
      default: true
    }
  },
  pricingRules: {
    baseFareMultiplier: {
      type: Number,
      default: 1.0
    },
    perKmMultiplier: {
      type: Number,
      default: 1.0
    },
    perMinuteMultiplier: {
      type: Number,
      default: 1.0
    }
  },
  commissionRate: {
    type: Number,
    required: true,
    default: 0.15 // 15%
  },
  serviceType: {
    type: String,
    enum: ['intra_city', 'intercity', 'both'],
    default: 'both'
  },
  supportsSharedSeats: {
    type: Boolean,
    default: false
  },
  supportsSeatSelection: {
    type: Boolean,
    default: false
  },
  features: [{
    type: String,
    enum: ['ac', 'wifi', 'usb_charging', 'child_seat', 'wheelchair_accessible', 'pet_friendly']
  }],
  sortOrder: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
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

vehicleCategorySchema.index({ name: 1 });
vehicleCategorySchema.index({ isActive: 1 });
vehicleCategorySchema.index({ sortOrder: 1 });

vehicleCategorySchema.pre('validate', function (next) {
  if (this.supportsSeatSelection !== this.supportsSharedSeats) {
    this.invalidate('supportsSeatSelection', 'Shared ride pooling requires seat selection to be enabled too');
  }
  next();
});

module.exports = mongoose.model('VehicleCategory', vehicleCategorySchema);
