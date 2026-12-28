const mongoose = require('mongoose');

const supportTicketSchema = new mongoose.Schema({
  ticketNumber: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  source: {
    type: String,
    enum: ['whatsapp', 'contact_form', 'delivery_rating', 'website_chat'],
    default: 'whatsapp'
  },
  chatId: {
    type: String,
    default: '',
    index: true
  },
  customerName: {
    type: String,
    default: ''
  },
  customerPhone: {
    type: String,
    default: ''
  },
  customerEmail: {
    type: String,
    default: '',
    lowercase: true,
    trim: true
  },
  order: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    default: null
  },
  orderShortId: {
    type: String,
    default: ''
  },
  category: {
    type: String,
    enum: [
      'Complaint',
      'Damaged / Wrong Item',
      'Late Delivery',
      'Return / Refund',
      'Human Support',
      'Low Rating',
      'General Inquiry'
    ],
    default: 'Complaint'
  },
  severity: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium'
  },
  rating: {
    type: Number,
    min: 1,
    max: 5,
    default: null
  },
  subject: {
    type: String,
    default: ''
  },
  message: {
    type: String,
    required: true
  },
  followUps: [{
    sender: { type: String, enum: ['customer', 'admin', 'system'], default: 'customer' },
    text: { type: String, required: true },
    ts: { type: Date, default: Date.now }
  }],
  status: {
    type: String,
    enum: ['Open', 'In Progress', 'Resolved'],
    default: 'Open'
  },
  adminNotes: {
    type: String,
    default: ''
  },
  ownerAlertSent: {
    type: Boolean,
    default: false
  },
  resolvedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
