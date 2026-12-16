const express = require('express');
const router = express.Router();
const { getCategories, createCategory, updateCategory, deleteCategory } = require('../Controllers/CategoryController');
const upload = require('../Middleware/uploadMiddleware');
const { adminProtect } = require('../Middleware/AdminMiddleware');

router.get('/', getCategories);
router.post('/', adminProtect, upload.single('imageFile'), createCategory);
router.put('/:id', adminProtect, upload.single('imageFile'), updateCategory);
router.delete('/:id', adminProtect, deleteCategory);

module.exports = router;