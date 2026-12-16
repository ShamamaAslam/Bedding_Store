const jwt = require('jsonwebtoken');
const Admin = require('../Models/Admin');

const getAdminJwtSecret = () => {
  const dedicated = (process.env.ADMIN_JWT_SECRET || '').trim();
  if (dedicated) return dedicated;
  const base = (process.env.JWT_SECRET || '').trim();
  if (!base) {
    throw new Error('ADMIN_JWT_SECRET or JWT_SECRET must be configured.');
  }
  return `${base}_ADMIN_PORTAL_ISOLATED_KEY`;
};

const adminProtect = async (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: 'Admin authorization required'
    });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, getAdminJwtSecret());

    if (decoded.tokenType !== 'admin' || decoded.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Invalid admin token scope'
      });
    }

    const admin = await Admin.findById(decoded.id).select('-password');
    if (!admin || admin.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Admin account inactive or not found'
      });
    }

    if (admin.passwordChangedAt) {
      const changedTimestamp = Math.floor(admin.passwordChangedAt.getTime() / 1000);
      if (decoded.iat && decoded.iat < changedTimestamp) {
        return res.status(401).json({
          success: false,
          message: 'Admin password was changed recently. Please log in again.'
        });
      }
    }

    req.admin = admin;
    req.user = { id: admin._id, username: admin.username, role: 'admin' };
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Admin session expired or invalid. Please log in again.'
    });
  }
};

module.exports = {
  adminProtect,
  adminMiddleware: adminProtect,
  getAdminJwtSecret
};
