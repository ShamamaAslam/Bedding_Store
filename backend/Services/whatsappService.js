const axios = require('axios');
const fs = require('fs');
const path = require('path');
const Order = require('../Models/Order');
const StoredImage = require('../Models/StoredImage');
const WhatsappSession = require('../Models/WhatsappSession');

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  sharp = null;
}

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const MAX_IMAGES_PER_REPLY = 4;
const IMAGE_RESIZE_THRESHOLD_BYTES = 700 * 1024;
const IMAGE_SEND_DELAY_MS = 350;

const getDigits = (value) => String(value || '').replace(/\D/g, '');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const extractUploadFilename = (imageUrl) => {
  const raw = String(imageUrl || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/uploads\/([^?#]+)/i);
  if (!match) return '';
  try {
    return path.basename(decodeURIComponent(match[1]));
  } catch {
    return path.basename(match[1]);
  }
};

const guessMimeType = (filename = '') => {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
};

const normalizeImageForWhatsapp = async (buffer, mimetype = 'image/jpeg', filename = 'product.jpg') => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
  const cleanMime = String(mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase();
  const needsConvert = cleanMime === 'image/webp' || cleanMime === 'image/gif' || buffer.length > IMAGE_RESIZE_THRESHOLD_BYTES;

  if (!sharp || !needsConvert) {
    return { buffer, mimetype: cleanMime || 'image/jpeg', filename: filename || 'product.jpg' };
  }

  try {
    const converted = await sharp(buffer)
      .rotate()
      .resize({ width: 1024, withoutEnlargement: true })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    const baseName = String(filename || 'product').replace(/\.[^.]+$/, '') || 'product';
    return { buffer: converted, mimetype: 'image/jpeg', filename: `${baseName}.jpg` };
  } catch (err) {
    console.warn('WAHA image optimization skipped:', err.message);
    return { buffer, mimetype: cleanMime || 'image/jpeg', filename: filename || 'product.jpg' };
  }
};

const toNodeBuffer = (data) => {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data.buffer && Buffer.isBuffer(data.buffer)) return data.buffer;
  if (data.buffer instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer || data);
  }
  return null;
};

const loadProductImageForWhatsapp = async (imageUrl) => {
  const rawUrl = String(imageUrl || '').trim();
  if (!rawUrl) return null;

  const uploadFilename = extractUploadFilename(rawUrl);
  if (uploadFilename) {
    try {
      const stored = await StoredImage.findOne({ filename: uploadFilename }).lean();
      const storedBuf = toNodeBuffer(stored?.data);
      if (storedBuf && storedBuf.length > 0) {
        return normalizeImageForWhatsapp(
          storedBuf,
          stored.contentType || guessMimeType(uploadFilename),
          uploadFilename
        );
      }
    } catch (err) {
      console.warn(`StoredImage lookup failed for ${uploadFilename}:`, err.message);
    }

    const diskPath = path.join(UPLOADS_DIR, uploadFilename);
    if (fs.existsSync(diskPath)) {
      try {
        const diskBuf = await fs.promises.readFile(diskPath);
        if (diskBuf.length > 0) {
          return normalizeImageForWhatsapp(diskBuf, guessMimeType(uploadFilename), uploadFilename);
        }
      } catch (err) {
        console.warn(`Disk image read failed for ${uploadFilename}:`, err.message);
      }
    }
  }

  if (/^https?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(parsed.hostname)) {
        return null;
      }
      const resp = await axios.get(rawUrl, {
        responseType: 'arraybuffer',
        timeout: 10000,
        maxContentLength: 8 * 1024 * 1024
      });
      const contentType = String(resp.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/')) return null;
      const remoteName = path.basename(parsed.pathname) || 'product.jpg';
      return normalizeImageForWhatsapp(Buffer.from(resp.data), contentType, remoteName);
    } catch (err) {
      console.warn(`External image fetch failed for ${rawUrl}:`, err.message);
      return null;
    }
  }

  return null;
};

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

const sendImage = async ({ chatId, buffer, mimetype = 'image/jpeg', filename = 'product.jpg', url, caption = '' }) => {
  if (!isConfigured()) {
    console.warn('WAHA is not configured; WhatsApp image was not sent.');
    return false;
  }

  let file = null;
  if (Buffer.isBuffer(buffer) && buffer.length > 0) {
    file = {
      mimetype,
      filename,
      data: buffer.toString('base64')
    };
  } else if (url) {
    file = { url, mimetype, filename };
  }

  if (!file) return false;

  const baseUrl = process.env.WAHA_BASE_URL.replace(/\/+$/, '');
  await axios.post(`${baseUrl}/api/sendImage`, {
    chatId,
    file,
    caption: String(caption || ''),
    session: process.env.WAHA_SESSION || 'default'
  }, {
    headers: { 'X-Api-Key': process.env.WAHA_API_KEY },
    timeout: 20000,
    maxBodyLength: 12 * 1024 * 1024
  });

  return true;
};

const sendProductImages = async (chatId, imageItems = []) => {
  if (!isConfigured() || !Array.isArray(imageItems) || imageItems.length === 0) return 0;

  const limited = imageItems.slice(0, MAX_IMAGES_PER_REPLY);
  let sentCount = 0;

  for (let i = 0; i < limited.length; i++) {
    const item = limited[i];
    if (!item?.imageUrl) continue;
    try {
      const prepared = await loadProductImageForWhatsapp(item.imageUrl);
      if (!prepared) {
        console.warn(`WAHA product image unavailable: ${item.imageUrl}`);
        continue;
      }
      await sendImage({
        chatId,
        buffer: prepared.buffer,
        mimetype: prepared.mimetype,
        filename: prepared.filename,
        caption: item.caption || ''
      });
      sentCount += 1;
      if (i < limited.length - 1) {
        await sleep(IMAGE_SEND_DELAY_MS);
      }
    } catch (err) {
      console.warn(`WAHA sendImage failed for ${item.name || item.imageUrl}:`, err.response?.data?.message || err.message);
    }
  }

  return sentCount;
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

const sendDeliveryFeedbackRequest = async (order) => {
  if (!order?.whatsappOptIn) return false;
  const digits = normalizePhone(order.shippingAddress?.phone);
  if (digits.length < 10) return false;

  // Prefer the customer's existing session chatId (handles WhatsApp @lid privacy IDs)
  const existingSession = await WhatsappSession.findOne({ phone: digits }).sort({ updatedAt: -1 });
  const targetChatId = existingSession?.chatId || `${digits}@c.us`;
  const shortId = order._id.toString().slice(-8);

  if (existingSession) {
    existingSession.awaitingRatingForOrderId = order._id;
    existingSession.awaitingRatingShortId = shortId;
    await existingSession.save().catch(() => {});
  } else {
    await WhatsappSession.findOneAndUpdate(
      { chatId: targetChatId },
      {
        $set: {
          phone: digits,
          awaitingRatingForOrderId: order._id,
          awaitingRatingShortId: shortId
        }
      },
      { upsert: true }
    ).catch(() => {});
  }

  return sendText(
    targetChatId,
    [
      `Assalam-o-Alaikum! Aapka *Wajahat Fabrics* order *#${shortId}* deliver ho gaya hai. 🎉`,
      ``,
      `Aapka experience kaisa raha? Please *1 se 5* tak reply karein (e.g. *5* excellent ke liye, ya *2* agar koi issue tha).`,
      `Agar koi problem aayi ho to seedha *HUMAN* likh dein — hamari team foran madad karegi!`
    ].join('\n')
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

  const replyText = typeof reply === 'string' ? reply : String(reply.text || '').trim();
  const replyImages = Array.isArray(reply?.images) ? reply.images : [];

  let sentText = false;
  if (replyText) {
    sentText = await sendText(from, replyText);
  }

  let sentImages = 0;
  if (replyImages.length > 0) {
    sentImages = await sendProductImages(from, replyImages);
  }

  return Boolean(sentText || sentImages > 0);
};

module.exports = {
  buildSupportReply,
  getCustomerChatId,
  isConfigured,
  loadProductImageForWhatsapp,
  normalizeImageForWhatsapp,
  normalizePhone,
  resolveLidToPhone,
  sendImage,
  sendDeliveryFeedbackRequest,
  sendOrderConfirmation,
  sendOrderStatusUpdate,
  sendProductImages,
  sendSupportReply,
  sendText
};
