const mongoose = require('mongoose');

const DEFAULT_COUPONS = [
  { code: 'SAVE10', discountPercent: 10, description: '10% off storewide savings' },
  { code: 'WELCOME5', discountPercent: 5, description: '5% welcome discount' },
  { code: 'WFSUPER', discountPercent: 15, description: '15% special customer discount' },
  { code: 'BEDDING20', discountPercent: 20, description: '20% seasonal bedding offer' }
];

const couponSchema = new mongoose.Schema({
  code: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true
  },
  discountPercent: {
    type: Number,
    required: true,
    min: 1,
    max: 90
  },
  description: {
    type: String,
    trim: true,
    default: ''
  },
  isActive: {
    type: Boolean,
    default: true
  },
  expiresAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

couponSchema.statics.ensureDefaultCoupons = async function () {
  const count = await this.countDocuments();
  if (count === 0) {
    await this.insertMany(DEFAULT_COUPONS);
  }
};

module.exports = mongoose.model('Coupon', couponSchema);
module.exports.DEFAULT_COUPONS = DEFAULT_COUPONS;
