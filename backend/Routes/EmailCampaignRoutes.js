const express = require('express');
const router = express.Router();
const rateLimiter = require('../Middleware/rateLimiter');
const { adminProtect } = require('../Middleware/AdminMiddleware');
const {
  subscribeNewsletter,
  unsubscribeNewsletter,
  getAudienceStats,
  sendOfferCampaign
} = require('../Controllers/EmailCampaignController');

const subscribeLimiter = rateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many subscription attempts. Please try again later.'
});

router.post('/subscribe', subscribeLimiter, subscribeNewsletter);
router.get('/unsubscribe', unsubscribeNewsletter);
router.get('/subscribers', adminProtect, getAudienceStats);
router.post('/send-campaign', adminProtect, sendOfferCampaign);

module.exports = router;
