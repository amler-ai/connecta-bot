const mongoose = require('mongoose');

const productSettingSchema = new mongoose.Schema({
  productId: { type: String, required: true, unique: true },
  enabled: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// Update timestamp on save
productSettingSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('ProductSetting', productSettingSchema);