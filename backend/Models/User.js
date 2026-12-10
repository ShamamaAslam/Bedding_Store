const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Please provide a name'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Please provide an email'],
    unique: true,
    lowercase: true,
    trim: true,
    match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email']
  },
  password: {
    type: String,
    required: [true, 'Please provide a password'],
    minlength: 6,
    select: false
  },
  role: {
    type: String,
    enum: ['user'],
    default: 'user'
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: String,
  emailVerificationExpire: Date,
  marketingOptIn: {
    type: Boolean,
    default: true
  },
  address: {
    street: String,
    city: String,
    state: String,
    pincode: String,
    country: { type: String, default: 'Pakistan' }
  },
  phone: {
    type: String,
    match: [/^[0-9+\-\s]+$/, 'Please provide a valid phone number']
  },

  // ── Wishlist ─────────────────────────────────────────────
  wishlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Products' }],
  // ─────────────────────────────────────────────────────────

  // ── Server-Synced Cart, Coupon & Recently Viewed ─────────
  cart: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Products', required: true },
    quantity: { type: Number, default: 1, min: 1 },
    selectedSize: { type: String, default: '' },
    selectedColor: { type: String, default: '' }
  }],
  cartUpdatedAt: { type: Date },
  appliedCoupon: {
    code: { type: String, default: '' },
    discountPercent: { type: Number, default: 0 }
  },
  recentlyViewed: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Products' }],
  // ─────────────────────────────────────────────────────────

  isActive: { type: Boolean, default: true },
  isBlocked: { type: Boolean, default: false },
  lastSeen: { type: Date, default: null },
  lastLogin: { type: Date },
  createdAt: { type: Date, default: Date.now },
  resetPasswordToken: String,
  resetPasswordExpire: Date
});

userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

// Generate and hash email verification token (24h expiry)
userSchema.methods.getEmailVerificationToken = function () {
  const verifyToken = crypto.randomBytes(24).toString('hex');

  this.emailVerificationToken = crypto
    .createHash('sha256')
    .update(verifyToken)
    .digest('hex');

  this.emailVerificationExpire = Date.now() + 24 * 60 * 60 * 1000;

  return verifyToken;
};

// Generate and hash password token
userSchema.methods.getResetPasswordToken = function () {
  const resetToken = crypto.randomBytes(20).toString('hex');

  this.resetPasswordToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  this.resetPasswordExpire = Date.now() + 10 * 60 * 1000;

  return resetToken;
};

module.exports = mongoose.model('User', userSchema);
