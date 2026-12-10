const mongoose = require('mongoose');

const storeConfigSchema = new mongoose.Schema({
  singletonKey: { type: String, default: 'default', unique: true },
  storeSalePercent: { type: Number, default: 0, min: 0, max: 90 },
  storeSaleExpiresAt: { type: Date, default: null },
  updatedBy: { type: String, default: '' }
}, { timestamps: true });

storeConfigSchema.statics.getOrCreateConfig = async function () {
  let doc = await this.findOne({ singletonKey: 'default' });
  if (!doc) {
    doc = await this.create({ singletonKey: 'default' });
  }
  if (doc.storeSalePercent > 0 && doc.storeSaleExpiresAt && Date.now() > new Date(doc.storeSaleExpiresAt).getTime()) {
    doc.storeSalePercent = 0;
    doc.storeSaleExpiresAt = null;
    await doc.save();
  }
  return doc;
};

module.exports = mongoose.model('StoreConfig', storeConfigSchema);
