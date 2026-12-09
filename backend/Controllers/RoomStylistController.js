const Product = require('../Models/Products');
const { analyzeAndStyleRoom } = require('../Services/roomStylistService');

const styleRoomFromPhoto = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a photo of your room or living space.'
      });
    }

    const products = await Product.find({ isActive: true })
      .populate('category', 'name')
      .select('name slug price discountPrice category fabricType colors shadeCategories images stock purchases views description')
      .sort({ purchases: -1, createdAt: -1 })
      .lean();

    if (!products || products.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No active store products are currently available for recommendations.'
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
      publicBaseUrl
    });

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

module.exports = { styleRoomFromPhoto };
