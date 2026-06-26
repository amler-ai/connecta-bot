// backend/src/models/Broadcast.js
const mongoose = require('mongoose');

const broadcastSchema = new mongoose.Schema({
  name: { type: String, required: true },
  title: { type: String, default: '' },
  message: { type: String, required: true },
  
  // Media
  image: {
    url: String,
    fileId: String, // Telegram file_id
    fileName: String,
  },
  sticker: {
    fileId: String,
    emoji: String,
  },
  customEmojiId: String,
  
  // Buttons
  buttons: [{
    text: String,
    emoji: String,
    customEmojiId: String,
    color: { 
      type: String, 
      enum: ['red', 'blue', 'green', 'primary', 'secondary'],
      default: 'primary'
    },
    url: String,
    callbackData: String,
  }],
  
  // Scheduling
  scheduledFor: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  
  // Status
  status: {
    type: String,
    enum: ['draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'],
    default: 'draft'
  },
  
  // Statistics
  stats: {
    total: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    delivered: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    pending: { type: Number, default: 0 },
    viewed: { type: Number, default: 0 },
    clicked: { type: Number, default: 0 },
  },
  
  // Filters
  filters: {
    sourceTypes: [String],
    campaigns: [String],
    excludeUsers: [Number],
    includeUsers: [Number],
    registeredFrom: Date,
    registeredTo: Date,
    hasPurchases: { type: Boolean, default: false },
    minPurchases: { type: Number, default: 0 },
    minSpent: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    hasEsim: { type: Boolean, default: false },
  },
  
  // Tracking
  userResults: [{
    userId: Number,
    status: { type: String, enum: ['pending', 'sent', 'delivered', 'failed', 'viewed', 'clicked'] },
    sentAt: Date,
    deliveredAt: Date,
    error: String,
  }],
  
  createdBy: { type: String, default: 'admin' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

broadcastSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('Broadcast', broadcastSchema);