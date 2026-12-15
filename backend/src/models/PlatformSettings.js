const mongoose = require('mongoose');

const platformSettingsSchema = new mongoose.Schema({
  commission: {
    platformRate: {
      type: Number,
      required: true,
      default: 0.15
    },
    driverRate: {
      type: Number,
      required: true,
      default: 0.85
    },
    specialRates: [{
      vehicleCategory: String,
      rate: Number
    }]
  },
  paymentMethods: {
    enabledMethods: [{
      type: String,
      enum: ['cash', 'mobile_money', 'card', 'wallet', 'bank_transfer']
    }],
    defaultMethod: {
      type: String,
      enum: ['cash', 'mobile_money', 'card', 'wallet']
    },
    cashPaymentLimit: {
      type: Number,
      default: null
    }
  },
  currency: {
    code: {
      type: String,
      required: true,
      default: 'ETB'
    },
    symbol: {
      type: String,
      required: true,
      default: 'Br'
    },
    decimalPlaces: {
      type: Number,
      default: 2
    },
    exchangeRates: [{
      from: String,
      to: String,
      rate: Number,
      updatedAt: Date
    }]
  },
  taxes: {
    vatEnabled: {
      type: Boolean,
      default: false
    },
    vatRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    },
    serviceTaxEnabled: {
      type: Boolean,
      default: false
    },
    serviceTaxRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    }
  },
  intercity: {
    tripStartWindowMinutes: {
      type: Number,
      default: 30,
      min: 0,
      max: 180
    },
    boardingWindowAfterMinutes: {
      type: Number,
      default: 120,
      min: 0,
      max: 720
    },
    driverCheckInAlertMinutesBefore: {
      type: Number,
      default: 15,
      min: 0,
      max: 120
    },
    departureGraceMinutes: {
      type: Number,
      default: 30,
      min: 0,
      max: 240
    },
    autoCancelOverdueMinutes: {
      type: Number,
      default: 120,
      min: 0,
      max: 720
    }
  },
  intraCity: {
    driverAcceptTimeoutSeconds: {
      type: Number,
      default: 30,
      min: 10,
      max: 300
    },
    driverArrivalGraceMinutes: {
      type: Number,
      default: 10,
      min: 1,
      max: 120
    },
    autoCancelDriverNoShowMinutes: {
      type: Number,
      default: 20,
      min: 0,
      max: 180
    }
  },
  wallet: {
    minimumBalance: {
      type: Number,
      default: 0
    },
    rechargeMinimum: {
      type: Number,
      default: 100
    },
    rechargeMaximum: {
      type: Number,
      default: 10000
    },
    autoRecharge: {
      enabled: {
        type: Boolean,
        default: false
      },
      threshold: Number,
      rechargeAmount: Number
    }
  },
  refundPolicy: {
    enabled: {
      type: Boolean,
      default: true
    },
    autoRefundThreshold: {
      type: Number,
      default: 500
    },
    refundTimeLimit: {
      type: Number,
      default: 24 // hours
    },
    over24HoursPercent: {
      type: Number,
      default: 100,
      min: 0,
      max: 100
    },
    within24HoursPercent: {
      type: Number,
      default: 90,
      min: 0,
      max: 100
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  version: {
    type: Number,
    default: 1
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

platformSettingsSchema.index({ isActive: 1 });

module.exports = mongoose.model('PlatformSettings', platformSettingsSchema);
