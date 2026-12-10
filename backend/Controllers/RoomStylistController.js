const mongoose = require('mongoose');
const Product = require('../Models/Products');
const RoomStylistConfig = require('../Models/RoomStylistConfig');
const { analyzeAndStyleRoom } = require('../Services/roomStylistService');

const getPublicRoomStylistConfig = async (req, res) => {
  try {
    const config = await RoomStylistConfig.getOrCreateConfig();
    res.json({
      success: true,
      config: {
        isEnabled: config.isEnabled !== false,
        maxRecommendations: config.maxRecommendations || 4,
        previewMode: config.previewMode || 'ai_and_moodboard',
        roomTypes: Array.isArray(config.roomTypes) && config.roomTypes.length > 0
          ? config.roomTypes
          : RoomStylistConfig.DEFAULT_ROOM_TYPES,
        stylePresets: Array.isArray(config.stylePresets) && config.stylePresets.length > 0
          ? config.stylePresets
          : RoomStylistConfig.DEFAULT_STYLE_PRESETS
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getAdminRoomStylistConfig = async (req, res) => {
  try {
    const config = await RoomStylistConfig.getOrCreateConfig();
    res.json({ success: true, config });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateAdminRoomStylistConfig = async (req, res) => {
  try {
    const config = await RoomStylistConfig.getOrCreateConfig();
    const {
      isEnabled,
      allowedCategories,
      excludedProductIds,
      maxRecommendations,
      includeOutOfStock,
      previewMode,
      customInstructions,
      roomTypes,
      stylePresets
    } = req.body || {};

    if (typeof isEnabled === 'boolean') config.isEnabled = isEnabled;
    if (typeof includeOutOfStock === 'boolean') config.includeOutOfStock = includeOutOfStock;

    if (maxRecommendations !== undefined) {
      const parsed = Number(maxRecommendations);
      if (Number.isFinite(parsed)) {
        config.maxRecommendations = Math.max(1, Math.min(8, Math.round(parsed)));
      }
    }

    if (['ai_and_moodboard', 'moodboard_only', 'ai_only'].includes(previewMode)) {
      config.previewMode = previewMode;
    }

    if (typeof customInstructions === 'string') {
      config.customInstructions = customInstructions.trim().slice(0, 1000);
    }

    if (Array.isArray(allowedCategories)) {
      config.allowedCategories = allowedCategories.filter((id) => mongoose.Types.ObjectId.isValid(id));
    }

    if (Array.isArray(excludedProductIds)) {
      config.excludedProductIds = excludedProductIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    }

    if (Array.isArray(roomTypes)) {
      const clean = roomTypes.map((r) => String(r || '').trim()).filter(Boolean);
      if (clean.length > 0) config.roomTypes = clean;
    }

    if (Array.isArray(stylePresets)) {
      const clean = stylePresets.map((s) => String(s || '').trim()).filter(Boolean);
      if (clean.length > 0) config.stylePresets = clean;
    }

    await config.save();
    res.json({ success: true, message: 'AI Room Stylist settings updated!', config });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const styleRoomFromPhoto = async (req, res) => {
  try {
    const config = await RoomStylistConfig.getOrCreateConfig();
    if (config.isEnabled === false) {
      return res.status(503).json({
        success: false,
        message: 'AI Room Stylist is currently paused by the store administrator. Please check back soon.'
      });
    }

    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a photo of your room or living space.'
      });
    }

    const query = { isActive: true };
    if (config.includeOutOfStock !== true) {
      query.stock = { $gt: 0 };
    }
    if (Array.isArray(config.allowedCategories) && config.allowedCategories.length > 0) {
      query.category = { $in: config.allowedCategories };
    }
    if (Array.isArray(config.excludedProductIds) && config.excludedProductIds.length > 0) {
      query._id = { $nin: config.excludedProductIds };
    }

    const products = await Product.find(query)
      .populate('category', 'name')
      .select('name slug price discountPrice category fabricType colors shadeCategories images stock purchases views description')
      .sort({ purchases: -1, createdAt: -1 })
      .lean();

    if (!products || products.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No matching active products are currently available for AI recommendations.'
      });
    }

    const roomType = String(req.body.roomType || '').trim();
    const stylePreference = String(req.body.stylePreference || '').trim();
    const notes = String(req.body.notes || '').trim();

    const configuredBackend = (process.env.BACKEND_URL || '').trim().replace(/\/$/, '');
    const publicBaseUrl = configuredBackend || `${req.protocol}://${req.get('host')}`;

    const result = await analyzeAndStyleRoom({
      imageBuffer: req.file.buffer,
      mimeType: req.file.mimetype || 'image/jpeg',
      products,
      roomType,
      stylePreference,
      notes,
      publicBaseUrl,
      maxRecommendations: config.maxRecommendations || 4,
      previewMode: config.previewMode || 'ai_and_moodboard',
      customInstructions: config.customInstructions || ''
    });

    // Record usage log for Admin analytics
    const logEntry = {
      roomType: result.roomAnalysis?.detectedRoomType || roomType || 'Auto-detect',
      stylePreference: stylePreference || 'Default',
      provider: result.provider,
      recommendedProductNames: (result.recommendations || []).map((r) => r.product?.name).filter(Boolean),
      createdAt: new Date()
    };

    await RoomStylistConfig.updateOne(
      { _id: config._id },
      {
        $inc: { totalAnalyses: 1 },
        $set: { lastAnalyzedAt: new Date() },
        $push: {
          recentLogs: {
            $each: [logEntry],
            $position: 0,
            $slice: 20
          }
        }
      }
    ).catch(() => {});

    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('Room Stylist error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Unable to analyze your room photo right now. Please try again.'
    });
  }
};

module.exports = {
  getPublicRoomStylistConfig,
  getAdminRoomStylistConfig,
  updateAdminRoomStylistConfig,
  styleRoomFromPhoto
};
