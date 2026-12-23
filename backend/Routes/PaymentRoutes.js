const express = require('express');
const router = express.Router();
const {
  createPaymentIntent,
  createPayfastSession,
  verifyPayfastSession
} = require('../Controllers/PaymentController.js');
const { protect } = require('../Middleware/authMiddleware');
const { optionalAuth } = require('../Middleware/optionalAuthMiddleware');

router.post('/create-intent', protect, createPaymentIntent);
router.post('/payfast/create-session', optionalAuth, createPayfastSession);
router.post('/payfast/verify', optionalAuth, verifyPayfastSession);

module.exports = router;