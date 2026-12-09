const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_TIME_MS = 15 * 60 * 1000;

const adminSchema = new mongoose.Schema({
  username: {
    type: String,
    required: [true, 'Admin username is required'],
    unique: true,
    lowercase: true,
    trim: true,
    minlength: 3,
    maxlength: 30,
    match: [/^[a-z0-9._-]+$/, 'Username can only contain letters, numbers, dots, underscores, and hyphens']
  },
  password: {
    type: String,
    required: [true, 'Admin password is required'],
    minlength: 8,
    select: false
  },
  fullName: {
    type: String,
    trim: true,
    default: 'Store Administrator'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  failedLoginAttempts: {
    type: Number,
    default: 0
  },
  lockUntil: {
    type: Date,
    default: null
  },
  lastLogin: {
    type: Date
  },
  lastLoginIp: {
    type: String,
    default: ''
  },
  passwordChangedAt: {
    type: Date
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

adminSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
  if (!this.isNew) {
    this.passwordChangedAt = new Date(Date.now() - 1000);
  }
});

adminSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

adminSchema.methods.isLocked = function () {
  return Boolean(this.lockUntil && this.lockUntil.getTime() > Date.now());
};

adminSchema.methods.registerFailedAttempt = async function () {
  const attempts = (this.failedLoginAttempts || 0) + 1;
  const updates = { failedLoginAttempts: attempts };
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    updates.lockUntil = new Date(Date.now() + LOCK_TIME_MS);
  }
  await this.updateOne({ $set: updates });
  return attempts;
};

adminSchema.methods.resetLoginAttempts = async function (ip = '') {
  await this.updateOne({
    $set: {
      failedLoginAttempts: 0,
      lockUntil: null,
      lastLogin: new Date(),
      lastLoginIp: ip
    }
  });
};

module.exports = mongoose.model('Admin', adminSchema);
