const mongoose = require('mongoose');

const storedImageSchema = new mongoose.Schema({
  filename: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  contentType: {
    type: String,
    required: true,
    default: 'image/jpeg'
  },
  data: {
    type: Buffer,
    required: true
  },
  size: {
    type: Number,
    default: 0
  },
  source: {
    type: String,
    enum: ['upload', 'migrated'],
    default: 'upload'
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('StoredImage', storedImageSchema);
