const express = require('express');
const router = express.Router();
const rateLimiter = require('../Middleware/rateLimiter');
const { adminProtect } = require('../Middleware/AdminMiddleware');
const { adminLogin, getAdminMe, changeAdminPassword } = require('../Controllers/adminAuthController');

const adminLoginLimiter = rateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Too many admin login attempts from this IP. Please try again in 15 minutes.'
});

router.post('/login', adminLoginLimiter, adminLogin);
router.get('/me', adminProtect, getAdminMe);
router.put('/change-password', adminProtect, changeAdminPassword);

module.exports = router;
