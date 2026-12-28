// Server v7 — gzip compression + cache headers for performance
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const compression = require('compression');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const authRoutes = require('./Routes/authRoutes');
const categoryRoutes = require('./Routes/CategoryRoutes');
const productRoutes = require('./Routes/ProductRoutes');
const orderRoutes = require('./Routes/OrderRoutes');
const paymentRoutes = require('./Routes/PaymentRoutes');
const assistantRoutes = require('./Routes/AssistantRoutes');
const analyticsRoutes = require('./Routes/AnalyticsRoutes');
const contactRoutes = require('./Routes/ContactRoutes');
const supportRoutes = require('./Routes/SupportRoutes');
const whatsappRoutes = require('./Routes/WhatsappRoutes');
const adminRoutes = require('./Routes/AdminRoute');
const emailCampaignRoutes = require('./Routes/EmailCampaignRoutes');
const roomStylistRoutes = require('./Routes/RoomStylistRoutes');
const storeRoutes = require('./Routes/StoreRoutes');
const StoredImage = require('./Models/StoredImage');
const Coupon = require('./Models/Coupon');
const { syncEnvAdmin } = require('./Controllers/adminAuthController');
const { syncDiskUploadsToMongo } = require('./Utils/imageStorage');

const app = express();
app.set('trust proxy', 1);
const uploadsDir = path.join(__dirname, 'uploads');
let allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

// In development, also allow the dev server on port 3001 (CRA may prompt to use alternate port)
if (process.env.NODE_ENV !== 'production') {
  ['http://localhost:3000', 'http://localhost:3001'].forEach((o) => {
    if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
  });
}

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(cors({
  origin: (origin, callback) => {
    // In development, allow all origins to support local mobile testing
    if (process.env.NODE_ENV !== 'production') {
      return callback(null, true);
    }
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true
}));
// Gzip compress all API responses (reduces sizes ~70%)
app.use(compression());

// WAHA signs the original JSON bytes, so this route must run before express.json().
app.use(
  '/api/whatsapp/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  whatsappRoutes
);
app.use(express.json());

// Serve uploaded images from MongoDB first (persists across Render restarts),
// falling back to local disk static folder if not yet migrated.
app.get('/uploads/:filename', async (req, res, next) => {
  try {
    const filename = String(req.params.filename || '').trim();
    if (!filename || filename.includes('..') || filename.includes('/')) {
      return next();
    }
    const imageDoc = await StoredImage.findOne({ filename }).lean();
    if (!imageDoc || !imageDoc.data) {
      return next();
    }
    const buffer = Buffer.isBuffer(imageDoc.data) ? imageDoc.data : Buffer.from(imageDoc.data.buffer || imageDoc.data);
    res.set('Content-Type', imageDoc.contentType || 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(buffer);
  } catch (err) {
    return next();
  }
});

// Cache local uploaded images for 30 days when no MongoDB copy exists.
app.use('/uploads', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(uploadsDir, {
  maxAge: '30d',
  immutable: true
}));
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/marketing', emailCampaignRoutes);
app.use('/api/room-stylist', roomStylistRoutes);
app.use('/api/store', storeRoutes);

app.get('/', (req, res) => res.send('WF Bedding Store API is running 🚀'));

// Robust MongoDB connection with retry and pooling options
const mongooseOptions = {
  // Connection pool size
  maxPoolSize: 10,
  // How long to try selecting a server (ms)
  serverSelectionTimeoutMS: 5000,
  // Socket timeout (ms)
  socketTimeoutMS: 45000
};

const connectWithRetry = () => {
  mongoose.connect(process.env.MONGO_URI, mongooseOptions)
    .then(() => {
      console.log('✅ MongoDB Connected!');
      syncEnvAdmin();
      Coupon.ensureDefaultCoupons().catch(() => {});
      syncDiskUploadsToMongo().catch(() => {});
    })
    .catch((err) => {
      console.error('❌ MongoDB connection error:', err && err.message ? err.message : err);
      console.log('Retrying MongoDB connection in 5 seconds...');
      setTimeout(connectWithRetry, 5000);
    });
};

connectWithRetry();

mongoose.connection.on('connected', () => console.log('Mongoose connected to DB'));
mongoose.connection.on('reconnected', () => console.log('Mongoose reconnected to DB'));
mongoose.connection.on('disconnected', () => console.warn('Mongoose disconnected from DB'));
mongoose.connection.on('error', (err) => console.error('Mongoose error:', err && err.message ? err.message : err));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));