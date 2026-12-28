const axios = require('axios');
const Order = require('../Models/Order');

const getDigits = (value) => String(value || '').replace(/\D/g, '');

const normalizePhone = (value) => {
  let digits = getDigits(value);

  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return `92${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('3')) return `92${digits}`;
  return digits;
};

const isConfigured = () => Boolean(process.env.WAHA_BASE_URL && process.env.WAHA_API_KEY);

const sendText = async (chatId, text) => {
  if (!isConfigured()) {
    console.warn('WAHA is not configured; WhatsApp message was not sent.');
    return false;
  }

  const baseUrl = process.env.WAHA_BASE_URL.replace(/\/+$/, '');
  await axios.post(`${baseUrl}/api/sendText`, {
    chatId,
    text,
    session: process.env.WAHA_SESSION || 'default'
  }, {
    headers: { 'X-Api-Key': process.env.WAHA_API_KEY },
    timeout: 10000
  });

  return true;
};

const { handleWhatsappMessage } = require('./whatsappOrderBot');

const getCustomerChatId = (phone) => {
  const digits = normalizePhone(phone);
  if (digits.length < 10) return null;
  return `${digits}@c.us`;
};

const resolveLidToPhone = async (lid) => {
  if (!isConfigured() || !lid || !lid.endsWith('@lid')) return '';
  try {
    const baseUrl = process.env.WAHA_BASE_URL.replace(/\/+$/, '');
    const session = process.env.WAHA_SESSION || 'default';
    const resp = await axios.get(`${baseUrl}/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(lid)}`, {
      headers: { 'X-Api-Key': process.env.WAHA_API_KEY },
      timeout: 4000
    });
    const pn = resp.data?.pn || resp.data?.phoneNumber || '';
    if (pn) return normalizePhone(String(pn).replace(/@c\.us$/i, ''));
  } catch {
    // LID resolution endpoint may not exist on older WAHA builds; fall back gracefully
  }
  return '';
};

const sendOrderConfirmation = async (order) => {
  if (!order.whatsappOptIn) return false;
  const chatId = getCustomerChatId(order.shippingAddress?.phone);
  if (!chatId) {
    console.warn(`WhatsApp confirmation skipped for order ${order._id}: invalid phone number.`);
    return false;
  }

  const shortId = order._id.toString().slice(-8);
  const text = [
    `Thank you for your order with *Wajahat Fabrics*!`,
    `Order: *#${shortId}*`,
    `Status: ${order.orderStatus || 'Processing'}`,
    `Payment: ${order.paymentMethod} (${order.paymentStatus})`,
    `Total: Rs. ${order.totalAmount}`,
    ``,
    `Reply *TRACK ${shortId}* to check your order status.`,
    `Reply *MENU* to browse & place new orders right on WhatsApp! 🛍️`
  ].join('\n');

  return sendText(chatId, text);
};

const sendOrderStatusUpdate = async (order) => {
  if (!order.whatsappOptIn) return false;
  const chatId = getCustomerChatId(order.shippingAddress?.phone);
  if (!chatId) {
    console.warn(`WhatsApp status update skipped for order ${order._id}: invalid phone number.`);
    return false;
  }

  const shortId = order._id.toString().slice(-8);
  return sendText(
    chatId,
    `Wajahat Fabrics order update: order #${shortId} is now ${order.orderStatus}.`
  );
};

const buildSupportReply = async ({ body, from }) => {
  const normalizedBody = String(body || '').trim();
  const lowerBody = normalizedBody.toLowerCase();
  const digits = from.endsWith('@c.us') ? normalizePhone(from.slice(0, -5)) : '';
  const isTrackingRequest = /\b(track|tracking|status|where is|where's)\b/i.test(lowerBody);

  if (isTrackingRequest) {
    const orders = digits.length >= 10
      ? await Order.find({
        'shippingAddress.phone': {
          $regex: digits.slice(-10).split('').join('\\D*')
        }
        }).sort({ createdAt: -1 }).lean()
      : [];
    const matchingPhoneOrders = orders.filter(
      (order) => normalizePhone(order.shippingAddress?.phone) === digits
    );
    const orderIdMatch = normalizedBody.match(/\b([0-9a-f]{6,24})\b/i);

    if (!orderIdMatch) {
      return 'Please reply with TRACK followed by your order ID (for example: TRACK a1b2c3d4).';
    }

    const requestedId = orderIdMatch[1].toLowerCase();
    const order = matchingPhoneOrders.find(
      (candidate) => candidate._id.toString().toLowerCase().endsWith(requestedId)
    );

    if (!order) {
      return 'I could not find that order for this WhatsApp number. Please message us from the phone number used at checkout, or contact our team at +92 327 6354709.';
    }

    return `Order #${order._id.toString().slice(-8)} is currently ${order.orderStatus || 'Processing'}. For help, reply SUPPORT.`;
  }

  if (/\b(delivery|shipping|ship|deliver)\b/i.test(lowerBody)) {
    return 'Standard delivery usually takes 2-5 business days. Reply TRACK followed by your order ID for an update.';
  }
  if (/\b(return|refund|exchange)\b/i.test(lowerBody)) {
    return 'For returns or exchanges, please contact our team at +92 327 6354709 or use the Contact page on our website.';
  }
  if (/\b(support|help|human|agent|contact)\b/i.test(lowerBody)) {
    return 'Our team can help at +92 327 6354709. Store hours and contact details are available on our website.';
  }

  return 'Thanks for contacting Wajahat Fabrics! I can help with delivery, returns, or order tracking. Reply TRACK followed by your order ID, or SUPPORT to reach our team.';
};

const sendSupportReply = async ({ from, body }) => {
  if (!from || typeof from !== 'string' || (!from.endsWith('@c.us') && !from.endsWith('@lid'))) {
    return false;
  }

  let senderPhone = from.endsWith('@c.us') ? normalizePhone(from.slice(0, -5)) : '';
  if (!senderPhone && from.endsWith('@lid')) {
    senderPhone = await resolveLidToPhone(from);
  }

  const reply = await handleWhatsappMessage({ chatId: from, body, senderPhone });
  if (!reply) return false;
  return sendText(from, reply);
};

module.exports = {
  buildSupportReply,
  getCustomerChatId,
  isConfigured,
  normalizePhone,
  resolveLidToPhone,
  sendOrderConfirmation,
  sendOrderStatusUpdate,
  sendSupportReply,
  sendText
};
