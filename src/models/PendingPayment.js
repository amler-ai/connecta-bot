// backend/src/models/PendingPayment.js
const mongoose = require('mongoose');

const pendingPaymentSchema = new mongoose.Schema({
  cryptoPayInvoiceId: { type: String, sparse: true },
  orderId: { type: String, required: true },
  userId: { type: Number, required: true },
  amount: { type: Number, required: true },
  type: { type: String, required: true },
  meta: { type: mongoose.Schema.Types.Mixed, default: {} },
  processed: { type: Boolean, default: false },
  paidAt: { type: Date },
  paidAsset: { type: String },
  paidAmount: { type: String },
  createdAt: { type: Date, default: Date.now, expires: 86400 }
}, { autoIndex: false });

pendingPaymentSchema.index({ cryptoPayInvoiceId: 1 }, { sparse: true });
pendingPaymentSchema.index({ orderId: 1 });
pendingPaymentSchema.index({ userId: 1, processed: 1 });
pendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.model('PendingPayment', pendingPaymentSchema);