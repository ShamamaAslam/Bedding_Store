const express = require('express');
const router = express.Router();
const { adminProtect } = require('../Middleware/AdminMiddleware');
const {
  getPublicStoreConfig,
  updateStoreSale,
  validateCouponCode,
  getAdminCoupons,
  createOrUpdateCoupon,
  deleteCoupon,
  getStorageStats,
  triggerUploadsMigration
} = require('../Controllers/StoreController');

router.get('/config', getPublicStoreConfig);
router.post('/validate-coupon', validateCouponCode);

router.put('/admin/sale', adminProtect, updateStoreSale);
router.get('/admin/coupons', adminProtect, getAdminCoupons);
router.post('/admin/coupons', adminProtect, createOrUpdateCoupon);
router.delete('/admin/coupons/:id', adminProtect, deleteCoupon);
router.get('/admin/storage-stats', adminProtect, getStorageStats);
router.post('/admin/migrate-uploads', adminProtect, triggerUploadsMigration);

module.exports = router;
