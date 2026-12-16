const mongoose = require('mongoose');

const vehicleAssignmentSchema = new mongoose.Schema({
  vehicle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Vehicle',
    required: true
  },
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    required: true,
    index: true
  },
  previousDriver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    default: null
  },
  pendingVehicle: {
    type: mongoose.Schema.Types.ObjectId,
    default: undefined
  },
  ownershipType: {
    type: String,
    enum: ['self_owned', 'third_party_owned'],
    required: true
  },
  ownerFullName: { type: String, trim: true, default: null },
  ownerPhoneNumber: { type: String, trim: true, default: null },
  ownerNationalId: { type: String, trim: true, default: null },
  ownerNationalIdPhoto: { type: String, default: null },
  authorizationLetterPhoto: { type: String, default: null },
  status: {
    type: String,
    enum: ['pending_owner_review', 'pending_admin_review', 'active', 'ended', 'rejected'],
    default: 'pending_admin_review',
    index: true
  },
  ownerVerifiedAt: { type: Date, default: null },
  ownerVerifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  reviewedAt: { type: Date, default: null },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  assignedAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  rejectionReason: { type: String, default: null }
}, { timestamps: true });

vehicleAssignmentSchema.index({ vehicle: 1, status: 1 });
vehicleAssignmentSchema.index(
  { vehicle: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);
vehicleAssignmentSchema.index(
  { pendingVehicle: 1 },
  { unique: true, partialFilterExpression: { pendingVehicle: { $exists: true } } }
);
vehicleAssignmentSchema.index({ driver: 1, createdAt: -1 });

module.exports = mongoose.model('VehicleAssignment', vehicleAssignmentSchema);
