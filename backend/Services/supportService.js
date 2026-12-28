const crypto = require('crypto');
const mongoose = require('mongoose');
const SupportTicket = require('../Models/SupportTicket');
const Order = require('../Models/Order');
const sendEmail = require('../Utils/sendEmail');

const DEFAULT_OWNER_PHONE = '923276354709';

const getDigits = (value) => String(value || '').replace(/\D/g, '');

const normalizeOwnerPhone = (value) => {
  let digits = getDigits(value);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return `92${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('3')) return `92${digits}`;
  return digits;
};

const getOwnerWhatsappChatId = () => {
  const configured = normalizeOwnerPhone(process.env.OWNER_WHATSAPP_PHONE || DEFAULT_OWNER_PHONE);
  if (configured.length < 10) return null;
  return `${configured}@c.us`;
};

const getOwnerAlertEmail = () =>
  (process.env.OWNER_ALERT_EMAIL || process.env.BREVO_SENDER_EMAIL || process.env.FROM_EMAIL || process.env.SMTP_EMAIL || '').trim();

const generateTicketNumber = () => `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const classifyCategoryFromText = (text = '') => {
  const lower = String(text || '').toLowerCase();
  if (/(damaged|broken|torn|defective|stain|wrong item|wrong color|wrong size|galat|galt|phata|kharab)/i.test(lower)) {
    return { category: 'Damaged / Wrong Item', severity: 'high' };
  }
  if (/(refund|return|exchange|money back|wapis|replace)/i.test(lower)) {
    return { category: 'Return / Refund', severity: 'high' };
  }
  if (/(late|delay|not received|nahi mila|nhi mila|still waiting|missing)/i.test(lower)) {
    return { category: 'Late Delivery', severity: 'medium' };
  }
  if (/(human|agent|manager|owner|complaint|bad|worst|scam|fraud|cheat|bakwas|bkwas|disappointed|angry|gussa)/i.test(lower)) {
    return { category: 'Complaint', severity: 'high' };
  }
  return { category: 'General Inquiry', severity: 'low' };
};

const resolveOrderRef = async (orderRef) => {
  const clean = String(orderRef || '').replace('#', '').trim();
  if (!clean) return { order: null, orderShortId: '' };

  let found = null;
  if (mongoose.Types.ObjectId.isValid(clean)) {
    found = await Order.findById(clean).select('_id').lean();
  } else if (clean.length >= 6) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    found = await Order.findOne({
      $expr: {
        $regexMatch: {
          input: { $toString: '$_id' },
          regex: `${escaped}$`,
          options: 'i'
        }
      }
    }).select('_id').lean();
  }

  return {
    order: found?._id || null,
    orderShortId: found ? found._id.toString().slice(-8) : clean.slice(-8)
  };
};

const notifyOwnerWhatsapp = async (text) => {
  try {
    const ownerChatId = getOwnerWhatsappChatId();
    if (!ownerChatId) return false;
    // Lazy require avoids circular dependency with whatsappService <-> whatsappOrderBot
    const { isConfigured, sendText } = require('./whatsappService');
    if (!isConfigured()) return false;
    await sendText(ownerChatId, text);
    return true;
  } catch (err) {
    console.warn('Owner WhatsApp alert failed:', err.message);
    return false;
  }
};

const notifyOwnerOfTicket = async (ticket) => {
  const lines = [
    `🚨 *New Support Alert — ${ticket.ticketNumber}*`,
    `Source: ${ticket.source}${ticket.rating ? ` (${ticket.rating}/5 ⭐)` : ''}`,
    `Category: *${ticket.category}* (${ticket.severity.toUpperCase()})`,
    ticket.customerName ? `Name: ${ticket.customerName}` : '',
    ticket.customerPhone ? `Phone: +${getDigits(ticket.customerPhone)}` : '',
    ticket.customerEmail ? `Email: ${ticket.customerEmail}` : '',
    ticket.orderShortId ? `Order: #${ticket.orderShortId}` : '',
    ``,
    `Issue: ${ticket.message}`,
    ``,
    `Manage in Admin Panel → *Complaints & Support*`
  ].filter(Boolean);

  const waText = lines.join('\n');

  let waSent = false;
  let emailSent = false;

  const ownerEmail = getOwnerAlertEmail();
  const tasks = [
    notifyOwnerWhatsapp(waText).then((ok) => { waSent = ok; })
  ];

  if (ownerEmail) {
    tasks.push(
      sendEmail({
        email: ownerEmail,
        replyTo: ticket.customerEmail || undefined,
        subject: `[${ticket.severity.toUpperCase()}] ${ticket.ticketNumber} — ${ticket.category} (${ticket.source})`,
        message: waText.replace(/\*/g, '')
      })
        .then(() => { emailSent = true; })
        .catch((err) => {
          console.warn('Owner ticket email alert failed:', err.message);
        })
    );
  }

  await Promise.allSettled(tasks);
  if (waSent || emailSent) {
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { ownerAlertSent: true } }).catch(() => {});
    ticket.ownerAlertSent = true;
  }
  return { waSent, emailSent };
};

const createSupportTicket = async ({
  source = 'whatsapp',
  chatId = '',
  customerName = '',
  customerPhone = '',
  customerEmail = '',
  orderId = '',
  category,
  severity,
  rating = null,
  subject = '',
  message = '',
  skipOwnerAlert = false
}) => {
  const cleanMessage = String(message || '').trim() || 'Customer requested support assistance.';
  const guessed = classifyCategoryFromText(`${subject} ${cleanMessage}`);
  const resolvedOrder = await resolveOrderRef(orderId);

  const ticket = await SupportTicket.create({
    ticketNumber: generateTicketNumber(),
    source,
    chatId: String(chatId || '').trim(),
    customerName: String(customerName || '').trim(),
    customerPhone: getDigits(customerPhone),
    customerEmail: String(customerEmail || '').trim().toLowerCase(),
    order: resolvedOrder.order,
    orderShortId: resolvedOrder.orderShortId,
    category: category || guessed.category,
    severity: severity || guessed.severity,
    rating: Number.isFinite(Number(rating)) ? Math.min(5, Math.max(1, Number(rating))) : null,
    subject: String(subject || '').trim(),
    message: cleanMessage
  });

  if (!skipOwnerAlert) {
    notifyOwnerOfTicket(ticket).catch((err) => {
      console.warn('notifyOwnerOfTicket error:', err.message);
    });
  }

  return ticket;
};

module.exports = {
  classifyCategoryFromText,
  createSupportTicket,
  getOwnerAlertEmail,
  getOwnerWhatsappChatId,
  notifyOwnerOfTicket,
  notifyOwnerWhatsapp
};
