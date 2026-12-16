const multer = require('multer');

// Memory storage so uploaded images are persisted directly to MongoDB / Cloudinary
// rather than ephemeral container disk.
const storage = multer.memoryStorage();

const fileFilter = (_, file, cb) => {
  if (file.mimetype && file.mimetype.startsWith('image/')) {
    cb(null, true);
    return;
  }

  cb(new Error('Only image files are allowed'));
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});

module.exports = upload;
