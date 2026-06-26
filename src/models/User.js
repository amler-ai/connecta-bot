// backend/src/models/User.js
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  userId: { type: Number, required: true, unique: true },
  username: String,
  firstName: String,
  lastName: String,
  balance: { type: Number, default: 0 },
  referredBy: { type: Number, ref: 'User' },
  referralCode: { type: String, unique: true },
  referrals: [{
    userId: Number,
    username: String,
    date: { type: Date, default: Date.now },
    bonus: Number,
    firstPurchase: { type: Boolean, default: false }
  }],
  esims: [{
    orderId: String,
    name: String,
    iccid: String,
    productId: String,
    productTitle: String,
    dataAllowance: String,
    activationDate: Date,
    expirationDate: Date,
    status: { type: String, enum: ['active', 'inactive', 'expired'], default: 'active' },
    qrCode: String,
    lpa: String,
    usedMb: { type: Number, default: 0 },
    totalMb: { type: Number, default: 0 },
    lastChecked: Date,
    isReplacement: { type: Boolean, default: false }
  }],
  transactions: [{
    type: { 
      type: String, 
      enum: ['topup', 'purchase', 'refund', 'referral_bonus', 'admin', 'deposit', 'sim_issuance'] 
    },
    amount: Number,
    description: String,
    date: { type: Date, default: Date.now },
    orderId: String,
    paymentMethod: String,
    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'completed' }
  }],
  upsellNotifications: { type: mongoose.Schema.Types.Mixed, default: {} },
  source: {
    type: { type: String, enum: ['organic', 'referral', 'campaign', 'direct_purchase', 'inline'] },
    sourceUrl: String,
    campaign: String,
    referrer: String,
    utmSource: String,
    utmMedium: String,
    utmCampaign: String,
    utmTerm: String,
    utmContent: String,
    clickId: String,
    landingPage: String,
    registeredAt: { type: Date, default: Date.now }
  },
  registeredAt: { type: Date, default: Date.now },
  lastActive: Date,
  isAdmin: { type: Boolean, default: false },
  isBanned: { type: Boolean, default: false },
  totalPurchases: { type: Number, default: 0 },
  totalSpent: { type: Number, default: 0 }
}, {
  // Use this to define indexes instead of schema.index()
  // The unique: true in the schema already creates indexes
});

// Only define indexes that are NOT covered by unique: true
// userId and referralCode already have unique: true, so they get indexes automatically
// Define compound or additional indexes here if needed
userSchema.index({ 'source.type': 1 });
userSchema.index({ 'source.campaign': 1 });
userSchema.index({ registeredAt: -1 });
userSchema.index({ lastActive: -1 });

module.exports = mongoose.model('User', userSchema);