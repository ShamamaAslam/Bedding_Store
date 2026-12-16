const express = require('express');
const router = express.Router();
const {
  registerUser,
  verifyEmail,
  resendVerificationEmail,
  loginUser,
  getProfile,
  forgotPassword,
  resetPassword,
  updatePassword,
  updateMarketingPreference,
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  getServerCart,
  syncServerCart,
  getServerRecentlyViewed,
  pushServerRecentlyViewed,
  heartbeatUser,
  getAllUsers,
  updateUserStatus,
  deleteUserByAdmin
} = require('../Controllers/authController');
const { protect } = require('../Middleware/authMiddleware');
const { adminProtect } = require('../Middleware/AdminMiddleware');
const rateLimiter = require('../Middleware/rateLimiter');

const loginLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many login attempts, please try again in 15 minutes.' });
const forgotPasswordLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: 5, message: 'Too many password reset attempts, please try again in 15 minutes.' });
const verifyResendLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: 15, message: 'Too many verification email requests, please wait 15 minutes.' });

// ── Public ────────────────────────────────────────────────
router.post('/register', registerUser);
router.get('/verify-email/:token', verifyEmail);
router.post('/verify-email/:token', verifyEmail);
router.post('/resend-verification', verifyResendLimiter, resendVerificationEmail);
router.post('/login', loginLimiter, loginUser);
router.post('/forgotpassword', forgotPasswordLimiter, forgotPassword);
router.put('/resetpassword/:resettoken', resetPassword);

// ── User (protected) ─────────────────────────────────────
router.get('/profile', protect, getProfile);
router.put('/updatepassword', protect, updatePassword);
router.put('/marketing-preference', protect, updateMarketingPreference);

// Wishlist
router.get('/wishlist', protect, getWishlist);
router.post('/wishlist/:productId', protect, addToWishlist);
router.delete('/wishlist/:productId', protect, removeFromWishlist);

// Server-Synced Cart & Recently Viewed
router.get('/cart', protect, getServerCart);
router.put('/cart', protect, syncServerCart);
router.get('/recently-viewed', protect, getServerRecentlyViewed);
router.post('/recently-viewed', protect, pushServerRecentlyViewed);
router.post('/heartbeat', protect, heartbeatUser);

// ── Admin (isolated admin portal only) ────────────────────
router.get('/admin/users', adminProtect, getAllUsers);
router.patch('/admin/users/:id', adminProtect, updateUserStatus);
router.delete('/admin/users/:id', adminProtect, deleteUserByAdmin);

module.exports = router;
