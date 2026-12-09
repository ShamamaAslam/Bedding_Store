const express = require('express');
const multer = require('multer');
const router = express.Router();
const rateLimiter = require('../Middleware/rateLimiter');
const { styleRoomFromPhoto } = require('../Controllers/RoomStylistController');

const roomUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
      return;
    }
    cb(new Error('Only image files (JPG, PNG, WEBP) are allowed.'));
  }
});

const stylistLimiter = rateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many room styling requests. Please wait a few minutes and try again.'
});

const handleUpload = (req, res, next) => {
  roomUpload.single('roomImage')(req, res, (err) => {
    if (!err) return next();
    return res.status(400).json({ success: false, message: err.message || 'Invalid room image upload.' });
  });
};

router.post('/analyze', stylistLimiter, handleUpload, styleRoomFromPhoto);

module.exports = router;
