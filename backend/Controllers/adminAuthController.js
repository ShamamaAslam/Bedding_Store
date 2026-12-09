const jwt = require('jsonwebtoken');
const Admin = require('../Models/Admin');
const { getAdminJwtSecret } = require('../Middleware/AdminMiddleware');

const generateAdminToken = (admin) =>
  jwt.sign(
    { id: admin._id, username: admin.username, role: 'admin', tokenType: 'admin' },
    getAdminJwtSecret(),
    { expiresIn: '8h' }
  );

const isStrongPassword = (password = '') => {
  if (typeof password !== 'string' || password.length < 8) return false;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigitOrSymbol = /[\d\W]/.test(password);
  return hasUpper && hasLower && hasDigitOrSymbol;
};

const syncEnvAdmin = async () => {
  const envUser = String(process.env.ADMIN_USERNAME || '').trim().toLowerCase();
  const envPass = String(process.env.ADMIN_PASSWORD || '').trim();

  if (!envUser || !envPass) {
    const existingCount = await Admin.countDocuments();
    if (existingCount === 0) {
      console.warn('⚠️ No Admin account exists yet. Set ADMIN_USERNAME and ADMIN_PASSWORD in environment variables to initialize admin access.');
    }
    return;
  }

  try {
    const existing = await Admin.findOne({ username: envUser });
    if (!existing) {
      await Admin.create({
        username: envUser,
        password: envPass,
        fullName: process.env.ADMIN_FULL_NAME || 'Wajahat Fabrics Admin'
      });
      console.log(`✅ Initialized Admin account "${envUser}" from environment config.`);
    }
  } catch (err) {
    console.error('Admin env sync error:', err.message);
  }
};

const adminLogin = async (req, res) => {
  try {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Admin username and password are required.' });
    }

    // Ensure env-configured admin exists on first login attempt if DB connected after startup
    await syncEnvAdmin();

    const admin = await Admin.findOne({ username }).select('+password');
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Invalid admin username or password.' });
    }

    if (admin.isActive === false) {
      return res.status(403).json({ success: false, message: 'This admin account is disabled.' });
    }

    if (admin.isLocked()) {
      const minutesLeft = Math.max(1, Math.ceil((admin.lockUntil.getTime() - Date.now()) / 60000));
      return res.status(423).json({
        success: false,
        message: `Account temporarily locked due to multiple failed login attempts. Try again in ${minutesLeft} minute(s).`
      });
    }

    const isMatch = await admin.comparePassword(password);
    if (!isMatch) {
      const attempts = await admin.registerFailedAttempt();
      const remaining = Math.max(0, 5 - attempts);
      return res.status(401).json({
        success: false,
        message: remaining > 0
          ? `Invalid admin username or password. ${remaining} attempt(s) remaining before temporary lockout.`
          : 'Too many failed attempts. Admin account locked for 15 minutes.'
      });
    }

    const ip = req.ip || req.headers['x-forwarded-for'] || '';
    await admin.resetLoginAttempts(String(ip));

    const token = generateAdminToken(admin);

    res.json({
      success: true,
      message: 'Admin login successful',
      admin: {
        _id: admin._id,
        username: admin.username,
        fullName: admin.fullName,
        role: 'admin',
        lastLogin: new Date(),
        token
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Admin authentication error', error: error.message });
  }
};

const getAdminMe = async (req, res) => {
  res.json({
    success: true,
    admin: {
      _id: req.admin._id,
      username: req.admin.username,
      fullName: req.admin.fullName,
      role: 'admin',
      lastLogin: req.admin.lastLogin
    }
  });
};

const changeAdminPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Current and new passwords are required.' });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters and include uppercase, lowercase, and a number or symbol.'
      });
    }

    const admin = await Admin.findById(req.admin._id).select('+password');
    if (!admin) {
      return res.status(404).json({ success: false, message: 'Admin account not found.' });
    }

    const validCurrent = await admin.comparePassword(currentPassword);
    if (!validCurrent) {
      return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
    }

    admin.password = newPassword;
    await admin.save();

    const token = generateAdminToken(admin);
    res.json({
      success: true,
      message: 'Admin password updated securely.',
      token
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  adminLogin,
  getAdminMe,
  changeAdminPassword,
  syncEnvAdmin
};
