const crypto = require('crypto');
const { isConfigured, sendSupportReply } = require('../Services/whatsappService');

const processedMessageIds = new Set();
const MAX_PROCESSED_MESSAGE_IDS = 5000;

const isValidWebhook = (rawBody, signature, algorithm, secret) => {
  if (!signature || algorithm !== 'sha512') return false;

  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest();
  let received;
  try {
    received = Buffer.from(signature, 'hex');
  } catch {
    return false;
  }

  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
};

const receiveWebhook = async (req, res) => {
  const secret = process.env.WAHA_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(503).json({ success: false, message: 'WAHA webhook secret is not configured.' });
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!isValidWebhook(
    rawBody,
    req.get('X-Webhook-Hmac'),
    req.get('X-Webhook-Hmac-Algorithm'),
    secret
  )) {
    return res.status(401).json({ success: false, message: 'Invalid WAHA webhook signature.' });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid WAHA webhook JSON.' });
  }

  if (event.event !== 'message' || event.payload?.fromMe || !event.payload?.from) {
    return res.status(200).json({ success: true, ignored: true });
  }

  if (!event.payload.from.endsWith('@c.us') && !event.payload.from.endsWith('@lid')) {
    return res.status(200).json({ success: true, ignored: true });
  }
  const messageBody = String(event.payload.body || '').trim();
  if (!messageBody) {
    return res.status(200).json({ success: true, ignored: true });
  }
  if (!isConfigured()) {
    return res.status(503).json({ success: false, message: 'WAHA API connection is not configured.' });
  }

  const messageId = event.payload.id;
  if (messageId && processedMessageIds.has(messageId)) {
    return res.status(200).json({ success: true, duplicate: true });
  }

  if (messageId) {
    processedMessageIds.add(messageId);
    if (processedMessageIds.size > MAX_PROCESSED_MESSAGE_IDS) {
      processedMessageIds.delete(processedMessageIds.values().next().value);
    }
  }

  // Acknowledge immediately so WAHA never times out or retries while Gemini processes the message
  res.status(200).json({ success: true, accepted: true });

  setImmediate(() => {
    sendSupportReply({
      from: event.payload.from,
      body: messageBody
    }).catch((error) => {
      console.error('WAHA inbound AI ordering handling failed:', error.message);
    });
  });
};

module.exports = { receiveWebhook };
