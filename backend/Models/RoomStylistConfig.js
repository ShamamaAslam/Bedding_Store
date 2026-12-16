const mongoose = require('mongoose');

const DEFAULT_ROOM_TYPES = ['Auto-detect', 'Bedroom', 'Living Room', 'Guest Room', 'Lounge', 'Prayer Corner'];
const DEFAULT_STYLE_PRESETS = ['Luxury Modern', 'Warm Neutral', 'Royal Classic', 'Minimalist Cozy', 'Soft Pastel'];

const roomStylistConfigSchema = new mongoose.Schema({
  singletonKey: { type: String, default: 'default', unique: true },
  isEnabled: { type: Boolean, default: true },
  allowedCategories: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Categories' }],
  excludedProductIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Products' }],
  maxRecommendations: { type: Number, default: 4, min: 1, max: 8 },
  includeOutOfStock: { type: Boolean, default: false },
  previewMode: {
    type: String,
    enum: ['ai_and_moodboard', 'moodboard_only', 'ai_only'],
    default: 'ai_and_moodboard'
  },
  customInstructions: { type: String, default: '', trim: true, maxlength: 1000 },
  roomTypes: { type: [String], default: DEFAULT_ROOM_TYPES },
  stylePresets: { type: [String], default: DEFAULT_STYLE_PRESETS },
  totalAnalyses: { type: Number, default: 0 },
  lastAnalyzedAt: { type: Date },
  recentLogs: [{
    roomType: String,
    stylePreference: String,
    provider: String,
    recommendedProductNames: [String],
    createdAt: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

roomStylistConfigSchema.statics.getOrCreateConfig = async function () {
  let doc = await this.findOne({ singletonKey: 'default' });
  if (!doc) {
    doc = await this.create({ singletonKey: 'default' });
  }
  return doc;
};

module.exports = mongoose.model('RoomStylistConfig', roomStylistConfigSchema);
module.exports.DEFAULT_ROOM_TYPES = DEFAULT_ROOM_TYPES;
module.exports.DEFAULT_STYLE_PRESETS = DEFAULT_STYLE_PRESETS;
