const mongoose = require('mongoose');

const whatsappCartItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Products', required: true },
  name: { type: String, required: true },
  price: { type: Number, required: true },
  quantity: { type: Number, default: 1, min: 1 },
  size: { type: String, default: 'Standard' },
  color: { type: String, default: '' }
}, { _id: false });

const lastProductSchema = new mongoose.Schema({
  index: { type: Number, required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Products', required: true },
  name: { type: String, required: true },
  price: { type: Number, required: true },
  sizes: [{ type: String }],
  colors: [{ type: String }],
  stock: { type: Number, default: 0 },
  slug: { type: String, default: '' }
}, { _id: false });

const whatsappMessageSchema = new mongoose.Schema({
  role: { type: String, enum: ['user', 'assistant'], required: true },
  content: { type: String, required: true },
  ts: { type: Date, default: Date.now }
}, { _id: false });

const whatsappSessionSchema = new mongoose.Schema({
  chatId: { type: String, required: true, unique: true, index: true },
  phone: { type: String, default: '' },
  cart: { type: [whatsappCartItemSchema], default: [] },
  couponCode: { type: String, default: '' },
  couponDiscountPercent: { type: Number, default: 0 },
  lastProducts: { type: [lastProductSchema], default: [] },
  pendingOrder: {
    fullName: String,
    email: String,
    phone: String,
    street: String,
    city: String,
    state: String,
    pincode: String,
    notes: String,
    subtotal: Number,
    discountAmount: Number,
    deliveryCharge: Number,
    totalAmount: Number,
    couponCode: String,
    items: { type: [whatsappCartItemSchema], default: [] },
    expiresAt: Date
  },
  history: { type: [whatsappMessageSchema], default: [] },
  humanTakeover: { type: Boolean, default: false },
  humanTakeoverUntil: { type: Date, default: null },
  activeTicketId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportTicket', default: null },
  awaitingRatingForOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  awaitingRatingShortId: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now }
});

whatsappSessionSchema.pre('save', function () {
  this.updatedAt = new Date();
  if (Array.isArray(this.history) && this.history.length > 14) {
    this.history = this.history.slice(-14);
  }
});

module.exports = mongoose.model('WhatsappSession', whatsappSessionSchema);
