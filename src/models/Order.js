// backend/src/models/Order.js
const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  userId: { type: Number, required: true, ref: 'User' },
  env: { type: String, enum: ['dev', 'production'], default: 'production' },
  productId: String,
  productTitle: String,
  productCategory: String,
  dataAllowance: String,
  amount: Number,
  currency: { type: String, default: 'RUB' },
  status: {
    type: String,
    enum: ['created', 'processing', 'completed', 'cancelled', 'failed', 'refunded', 'pending_refund'],
    default: 'created'
  },
  esimDetails: {
    iccid: String,
    activationCode: String,
    phoneNumber: String,
    lpa: String,
    qrCode: String,
    apn: String,
    oneClickInstall: { ios: String, android: String },
    smdpAddress: String
  },
  usage: {
    usedMb: { type: Number, default: 0 },
    totalMb: { type: Number, default: 0 },
    lastChecked: Date,
    lastLocation: { country: String, network: String, updated: Date }
  },
  paymentMethod: String,
  paymentStatus: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
  paymentError: String,
  refundReason: String,
  refundFee: Number,
  isTopup: { type: Boolean, default: false },
  parentOrderId: String,
  createdAt: { type: Date, default: Date.now },
  completedAt: Date,
  expiresAt: Date,
  label: String,
  notes: String,
  metadata: mongoose.Schema.Types.Mixed
});

orderSchema.index({ env: 1, userId: 1 });
orderSchema.index({ env: 1, createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);