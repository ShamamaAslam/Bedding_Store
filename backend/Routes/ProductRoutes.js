const express = require('express');
const multer = require('multer');
const router = express.Router();
const { getProducts, getProduct, createProduct, updateProduct, deleteProduct, createProductReview } = require('../Controllers/ProductController');
const { protect } = require('../Middleware/authMiddleware');
const { adminProtect } = require('../Middleware/AdminMiddleware');
const upload = require('../Middleware/uploadMiddleware');

const uploadProductImages = (req, res, next) => {
	upload.fields([
		{ name: 'images', maxCount: 20 },
		{ name: 'image', maxCount: 1 }
	])(req, res, (err) => {
		if (!err) return next();

		if (err instanceof multer.MulterError) {
			return res.status(400).json({ success: false, error: err.message });
		}

		return res.status(400).json({ success: false, error: err.message || 'Upload failed' });
	});
};

router.get('/', getProducts);
router.get('/:id', getProduct);
router.post(
	'/',
	adminProtect,
	uploadProductImages,
	createProduct
);
router.put(
	'/:id',
	adminProtect,
	uploadProductImages,
	updateProduct
);
router.delete('/:id', adminProtect, deleteProduct);
router.post('/:id/reviews', protect, createProductReview);

module.exports = router;