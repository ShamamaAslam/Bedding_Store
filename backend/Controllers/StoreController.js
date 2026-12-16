const fs = require('fs');
const path = require('path');
const StoreConfig = require('../Models/StoreConfig');
const Coupon = require('../Models/Coupon');
const StoredImage = require('../Models/StoredImage');
const { isCloudinaryConfigured, syncDiskUploadsToMongo } = require('../Utils/imageStorage');

const getPublicStoreConfig = async (req, res) => {
  try {
    const config = await StoreConfig.getOrCreateConfig();
    res.json({
      success: true,
      config: {
        storeSalePercent: config.storeSalePercent || 0,
        storeSaleExpiresAt: config.storeSaleExpiresAt || null
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateStoreSale = async (req, res) => {
  try {
    const config = await StoreConfig.getOrCreateConfig();
    const rawPercent = Number(req.body?.storeSalePercent || 0);
    const expiresAt = req.body?.storeSaleExpiresAt ? new Date(req.body.storeSaleExpiresAt) : null;

    if (!Number.isFinite(rawPercent) || rawPercent <= 0) {
      config.storeSalePercent = 0;
      config.storeSaleExpiresAt = null;
    } else {
      config.storeSalePercent = Math.min(90, Math.max(0, Math.round(rawPercent)));
      config.storeSaleExpiresAt = expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null;
    }

    config.updatedBy = req.admin?.username || 'admin';
    await config.save();

    res.json({
      success: true,
      message: config.storeSalePercent > 0
        ? `Storewide ${config.storeSalePercent}% sale saved to server!`
        : 'Storewide sale cleared from server.',
      config: {
        storeSalePercent: config.storeSalePercent,
        storeSaleExpiresAt: config.storeSaleExpiresAt
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const validateCouponCode = async (req, res) => {
  try {
    await Coupon.ensureDefaultCoupons();
    const code = String(req.body?.code || req.query?.code || '').trim().toUpperCase();
    if (!code) {
      return res.status(400).json({ success: false, message: 'Coupon code is required.' });
    }

    const coupon = await Coupon.findOne({ code, isActive: true }).lean();
    if (!coupon) {
      return res.status(404).json({ success: false, message: `Invalid coupon code: ${code}` });
    }

    if (coupon.expiresAt && Date.now() > new Date(coupon.expiresAt).getTime()) {
      return res.status(400).json({ success: false, message: `Coupon ${code} has expired.` });
    }

    res.json({
      success: true,
      coupon: {
        code: coupon.code,
        discountPercent: coupon.discountPercent,
        description: coupon.description
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getAdminCoupons = async (req, res) => {
  try {
    await Coupon.ensureDefaultCoupons();
    const coupons = await Coupon.find().sort('-createdAt').lean();
    res.json({ success: true, coupons });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const createOrUpdateCoupon = async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const discountPercent = Number(req.body?.discountPercent);
    const description = String(req.body?.description || '').trim();
    const isActive = req.body?.isActive !== false;
    const expiresAt = req.body?.expiresAt ? new Date(req.body.expiresAt) : null;

    if (!code || !/^[A-Z0-9_-]{3,24}$/.test(code)) {
      return res.status(400).json({ success: false, message: 'Coupon code must be 3-24 alphanumeric characters.' });
    }
    if (!Number.isFinite(discountPercent) || discountPercent < 1 || discountPercent > 90) {
      return res.status(400).json({ success: false, message: 'Discount percent must be between 1 and 90.' });
    }

    const coupon = await Coupon.findOneAndUpdate(
      { code },
      { code, discountPercent: Math.round(discountPercent), description, isActive, expiresAt },
      { upsert: true, new: true, runValidators: true }
    );

    res.status(201).json({ success: true, message: `Coupon ${coupon.code} saved!`, coupon });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteCoupon = async (req, res) => {
  try {
    const deleted = await Coupon.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Coupon not found.' });
    res.json({ success: true, message: `Coupon ${deleted.code} deleted.` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getStorageStats = async (req, res) => {
  try {
    const uploadsDir = path.join(__dirname, '..', 'uploads');
    const diskFilesCount = fs.existsSync(uploadsDir)
      ? fs.readdirSync(uploadsDir, { withFileTypes: true }).filter((e) => e.isFile()).length
      : 0;

    const [dbImagesCount, aggSize] = await Promise.all([
      StoredImage.countDocuments(),
      StoredImage.aggregate([{ $group: { _id: null, totalBytes: { $sum: '$size' } } }])
    ]);

    const totalMb = ((aggSize[0]?.totalBytes || 0) / (1024 * 1024)).toFixed(2);

    res.json({
      success: true,
      storage: {
        cloudinaryEnabled: isCloudinaryConfigured(),
        dbImagesCount,
        dbImagesSizeMb: Number(totalMb),
        diskFilesCount
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const triggerUploadsMigration = async (req, res) => {
  try {
    const result = await syncDiskUploadsToMongo();
    res.json({
      success: true,
      message: `Migration complete: ${result.migrated || 0} newly synced, ${result.alreadyInDb || 0} already in MongoDB.`,
      result
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getPublicStoreConfig,
  updateStoreSale,
  validateCouponCode,
  getAdminCoupons,
  createOrUpdateCoupon,
  deleteCoupon,
  getStorageStats,
  triggerUploadsMigration
};
