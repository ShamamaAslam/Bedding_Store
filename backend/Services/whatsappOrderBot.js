const mongoose = require('mongoose');
const Product = require('../Models/Products');
const Category = require('../Models/Categories');
const Order = require('../Models/Order');
const Coupon = require('../Models/Coupon');
const StoreConfig = require('../Models/StoreConfig');
const SupportTicket = require('../Models/SupportTicket');
const WhatsappSession = require('../Models/WhatsappSession');
const { createSupportTicket, notifyOwnerWhatsapp } = require('./supportService');
const { getGeminiClient, GEMINI_MODELS_BY_PRIORITY } = require('./aiService');
const {
  VALID_COUPONS,
  DELIVERY_CHARGE,
  normalizePakistaniMobile,
  getProductUnitPrice,
  calculateSecureOrderTotal,
  decrementProductStock,
  sendOrderConfirmationEmail
} = require('../Utils/orderHelper');

const EMAIL_REGEX = /^\S+@\S+\.\S+$/;
const AI_TIMEOUT_MS = 15000;
const PENDING_ORDER_TTL_MS = 30 * 60 * 1000;
const HUMAN_TAKEOVER_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGES_PER_REPLY = 4;

const toWhatsappFormatting = (text = '') =>
  String(text || '')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#{1,3}\s+(.+)$/gm, '*$1*')
    .trim();

const buildImageCaption = (product, { listIndex = null, storeSalePercent = 0, imageColor = '' } = {}) => {
  const unitPrice = getProductUnitPrice(product, product.sizes?.[0] || '', storeSalePercent);
  const title = listIndex ? `*#${listIndex} ${product.name}*` : `*${product.name}*`;
  const lines = [title, `Price: *${formatPkr(unitPrice)}*${imageColor ? ` | ${imageColor}` : ''}`];

  const metaParts = [];
  if (Array.isArray(product.sizes) && product.sizes.length > 0) {
    metaParts.push(`Sizes: ${product.sizes.slice(0, 3).join(', ')}`);
  }
  if (!imageColor && Array.isArray(product.colors) && product.colors.length > 0) {
    metaParts.push(`Colors: ${product.colors.slice(0, 3).join(', ')}`);
  }
  if (metaParts.length > 0) lines.push(metaParts.join(' | '));

  const actionHint = listIndex
    ? `Reply *"${listIndex} add karo"* to add to cart!`
    : `Reply *"add ${product.name}"* to order!`;
  lines.push(actionHint);
  return lines.join('\n');
};

const queueProductImages = (imagesToSend, product, { listIndex = null, maxImages = 1, storeSalePercent = 0 } = {}) => {
  if (!Array.isArray(imagesToSend) || !product || !Array.isArray(product.images)) return 0;
  const remainingGlobal = MAX_IMAGES_PER_REPLY - imagesToSend.length;
  if (remainingGlobal <= 0) return 0;

  const limit = Math.max(0, Math.min(maxImages, remainingGlobal));
  let added = 0;

  for (const img of product.images) {
    if (added >= limit) break;
    const url = String(img?.url || '').trim();
    if (!url) continue;
    const productId = String(product._id);
    const duplicate = imagesToSend.some((item) => item.productId === productId && item.imageUrl === url);
    if (duplicate) continue;

    imagesToSend.push({
      productId,
      name: product.name,
      imageUrl: url,
      caption: buildImageCaption(product, {
        listIndex,
        storeSalePercent,
        imageColor: img?.color || ''
      })
    });
    added += 1;
  }

  return added;
};

const getDigits = (value) => String(value || '').replace(/\D/g, '');

const normalizePhone = (value) => {
  let digits = getDigits(value);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return `92${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('3')) return `92${digits}`;
  return digits;
};

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const formatPkr = (amount) => `Rs. ${Number(amount || 0).toLocaleString('en-PK')}`;

const getStoreBaseUrl = () => {
  const configured = (process.env.PUBLIC_STORE_URL || process.env.FRONTEND_URL || '')
    .split(',')[0]
    .trim()
    .replace(/\/$/, '');
  if (!configured || /localhost|127\.0\.0\.1/i.test(configured)) {
    return 'https://bedding-store-zeta.vercel.app';
  }
  return configured;
};

const withTimeout = (promise, ms = AI_TIMEOUT_MS, label = 'WhatsApp AI') =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms))
  ]);

const hasActivePendingOrder = (session) =>
  Boolean(
    session?.pendingOrder &&
    session.pendingOrder.items?.length > 0 &&
    session.pendingOrder.expiresAt &&
    new Date(session.pendingOrder.expiresAt).getTime() > Date.now()
  );

const isConfirmIntent = (text = '') => {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return false;
  if (/\b(no|nope|nahi|nhi|cancel|stop|mat|wait|ruko|change|edit|remove|dont|don't)\b/i.test(clean)) {
    return false;
  }
  return /\b(confirm|confirmed|yes|haan|han|haa|ha|pakka|done|ok|okay|theek|thik|place|book|kar do|kr do|kardo|krdo|bhej do|bhejdo|proceed)\b/i.test(clean);
};

const buildMenuText = () => [
  'Assalam-o-Alaikum! Welcome to *Wajahat Fabrics* 🛍️',
  '',
  'Aap yahin WhatsApp se products dekh kar *direct Cash on Delivery (COD) order* place kar sakte hain:',
  '',
  '• *Search products:* "Bedsheets under 2000" ya "light color curtains"',
  '• *Trending items:* "Trending dikhao"',
  '• *Add to cart:* "1 add karo" ya "1 qty 2"',
  '• *View cart:* *CART*',
  '• *Apply promo:* "Apply SAVE10"',
  '• *Order place karein:* "Order karna hai" (naam, email, phone, address bhejein)',
  '• *Track order:* *TRACK <order-id>*',
  '• *Support:* +92 327 6354709',
  '',
  `Online Card / Easypaisa / JazzCash payment ke liye: ${getStoreBaseUrl()}`
].join('\n');

const getCartPricingSummary = async (session) => {
  const items = Array.isArray(session.cart) ? session.cart : [];
  if (items.length === 0) {
    return { items: [], subtotal: 0, discountAmount: 0, discountPercent: 0, deliveryCharge: 0, total: 0, couponCode: '' };
  }

  try {
    const calc = await calculateSecureOrderTotal({
      items: items.map((i) => ({
        product: i.product,
        quantity: i.quantity,
        size: i.size,
        color: i.color
      })),
      couponCode: session.couponCode || null
    });

    // Keep cached prices fresh
    session.cart = calc.verifiedItems.map((vi) => ({
      product: vi.product,
      name: vi.name,
      price: vi.price,
      quantity: vi.quantity,
      size: vi.size || 'Standard',
      color: vi.color || ''
    }));
    session.couponDiscountPercent = calc.discountPercent;

    return {
      items: session.cart,
      subtotal: calc.subtotal,
      discountAmount: calc.discountAmount,
      discountPercent: calc.discountPercent,
      deliveryCharge: DELIVERY_CHARGE,
      total: calc.payableTotal,
      couponCode: calc.discountPercent > 0 ? session.couponCode : ''
    };
  } catch (err) {
    // If a coupon expired or a product disappeared, clear coupon and recompute fallback
    if (/coupon/i.test(err.message || '')) {
      session.couponCode = '';
      session.couponDiscountPercent = 0;
      return getCartPricingSummary(session);
    }
    throw err;
  }
};

const formatCartText = (summary) => {
  if (!summary.items.length) {
    return 'Aapka cart abhi khali hai 🛒\nKoi product dekhne ke liye likhein, jaise: *"Bedsheets dikhao"* ya *"Trending"*.';
  }

  const lines = ['*Your Wajahat Fabrics Cart* 🛒', ''];
  summary.items.forEach((item, idx) => {
    const variant = [item.size && item.size !== 'Standard' ? item.size : '', item.color || ''].filter(Boolean).join(', ');
    lines.push(`${idx + 1}. *${item.name}*${variant ? ` (${variant})` : ''}`);
    lines.push(`   Qty: ${item.quantity} × ${formatPkr(item.price)} = *${formatPkr(item.price * item.quantity)}*`);
  });

  lines.push('');
  lines.push(`Subtotal: ${formatPkr(summary.subtotal)}`);
  if (summary.discountAmount > 0 && summary.couponCode) {
    lines.push(`Discount (${summary.couponCode} - ${summary.discountPercent}%): -${formatPkr(summary.discountAmount)}`);
  }
  lines.push(`Delivery: ${formatPkr(summary.deliveryCharge)}`);
  lines.push(`*Total Payable (COD): ${formatPkr(summary.total)}*`);
  lines.push('');
  lines.push('Order place karne ke liye apna *Full Name, Email, Phone, Street Address, City, Province* bhejein (ya item hatane ke liye *"remove 1"* likhein).');
  return lines.join('\n');
};

const formatPendingOrderText = (pending) => {
  const lines = ['*Please Review & Confirm Your Order* ✅', ''];
  (pending.items || []).forEach((item, idx) => {
    const variant = [item.size && item.size !== 'Standard' ? item.size : '', item.color || ''].filter(Boolean).join(', ');
    lines.push(`${idx + 1}. *${item.name}*${variant ? ` (${variant})` : ''} × ${item.quantity} — ${formatPkr(item.price * item.quantity)}`);
  });
  lines.push('');
  lines.push(`Subtotal: ${formatPkr(pending.subtotal)}`);
  if (pending.discountAmount > 0 && pending.couponCode) {
    lines.push(`Discount (${pending.couponCode}): -${formatPkr(pending.discountAmount)}`);
  }
  lines.push(`Delivery: ${formatPkr(pending.deliveryCharge)}`);
  lines.push(`*Total (Cash on Delivery): ${formatPkr(pending.totalAmount)}*`);
  lines.push('');
  lines.push(`*Name:* ${pending.fullName}`);
  lines.push(`*Email:* ${pending.email}`);
  lines.push(`*Phone:* ${pending.phone}`);
  lines.push(`*Address:* ${pending.street}, ${pending.city}, ${pending.state}${pending.pincode ? ` (${pending.pincode})` : ''}`);
  if (pending.notes) lines.push(`*Notes:* ${pending.notes}`);
  lines.push('');
  lines.push('Order confirm karne ke liye *CONFIRM* reply karein.');
  lines.push('Cancel karne ke liye *CANCEL* reply karein.');
  return lines.join('\n');
};

const resolveProductFromRef = async (session, productRef) => {
  const raw = String(productRef || '').trim();
  if (!raw) return null;

  // 1. Numeric index from lastProducts (e.g. "1", "#2", "2nd")
  const indexMatch = raw.match(/^#?(\d{1,2})(?:st|nd|rd|th)?$/i);
  if (indexMatch) {
    const idx = parseInt(indexMatch[1], 10);
    const saved = (session.lastProducts || []).find((p) => p.index === idx);
    if (saved?.productId) {
      return Product.findOne({ _id: saved.productId, isActive: true }).populate('category', 'name').lean();
    }
  }

  // 2. Direct MongoDB ObjectId
  if (mongoose.Types.ObjectId.isValid(raw)) {
    return Product.findOne({ _id: raw, isActive: true }).populate('category', 'name').lean();
  }

  // 3. Name match inside lastProducts first
  const lower = raw.toLowerCase();
  const savedMatch = (session.lastProducts || []).find((p) => p.name.toLowerCase().includes(lower));
  if (savedMatch?.productId) {
    return Product.findOne({ _id: savedMatch.productId, isActive: true }).populate('category', 'name').lean();
  }

  // 4. Live MongoDB name match
  return Product.findOne({ name: { $regex: escapeRegex(raw), $options: 'i' }, isActive: true })
    .populate('category', 'name')
    .sort({ purchases: -1 })
    .lean();
};

const saveLastProductsList = async (session, products = []) => {
  const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
  const storeSalePercent = storeConfig?.storeSalePercent || 0;
  const baseUrl = getStoreBaseUrl();

  const mapped = products.slice(0, 6).map((p, idx) => {
    const unitPrice = getProductUnitPrice(p, p.sizes?.[0] || '', storeSalePercent);
    return {
      index: idx + 1,
      productId: p._id,
      name: p.name,
      price: unitPrice,
      sizes: Array.isArray(p.sizes) ? p.sizes.filter(Boolean) : [],
      colors: Array.isArray(p.colors) ? p.colors.filter(Boolean) : [],
      stock: Number(p.stock || 0),
      slug: p.slug || String(p._id),
      imageCount: Array.isArray(p.images) ? p.images.filter((img) => img?.url).length : 0,
      url: `${baseUrl}/products/${p.slug || p._id}`
    };
  });

  session.lastProducts = mapped.map(({ url, imageCount, ...rest }) => rest);
  return mapped;
};

const finalizePendingOrder = async (session) => {
  if (!hasActivePendingOrder(session)) {
    session.pendingOrder = undefined;
    return {
      success: false,
      message: 'Koi active pending order nahi mila (ya 30 min baad expire ho gaya). Dobara checkout details bhej kar order confirm karein.'
    };
  }

  const pending = session.pendingOrder;
  const calc = await calculateSecureOrderTotal({
    items: pending.items.map((i) => ({
      product: i.product,
      quantity: i.quantity,
      size: i.size,
      color: i.color
    })),
    couponCode: pending.couponCode || null
  });

  const stockRes = await decrementProductStock(calc.verifiedItems);
  if (!stockRes.success) {
    return {
      success: false,
      message: `Maaf kijiye, *${stockRes.failedProduct}* ka sufficient stock is waqt available nahi hai. Cart update karke dobara try karein.`
    };
  }

  const order = await Order.create({
    user: null,
    guestEmail: pending.email,
    isGuestOrder: true,
    items: calc.verifiedItems,
    totalAmount: calc.payableTotal,
    shippingAddress: {
      fullName: pending.fullName,
      email: pending.email,
      street: pending.street,
      city: pending.city,
      state: pending.state,
      pincode: pending.pincode || '',
      country: 'Pakistan',
      phone: pending.phone
    },
    whatsappOptIn: true,
    paymentMethod: 'COD',
    marketingSource: 'whatsapp',
    checkoutSessionId: `wa_${session.chatId}`,
    paymentStatus: 'Pending',
    stockUpdated: true,
    notes: `${pending.notes || ''}${pending.couponCode ? `\nCoupon Applied: ${pending.couponCode} (${calc.discountPercent}% off)` : ''}\n[Placed via WhatsApp Bot]`.trim()
  });

  sendOrderConfirmationEmail(order, pending.email).catch((err) => {
    console.error('WhatsApp bot order email failed:', err.message);
  });

  const customerEmail = pending.email;
  const customerPhone = pending.phone;
  const shortId = order._id.toString().slice(-8);
  const itemsText = calc.verifiedItems
    .map((item) => `• ${item.quantity}x ${item.name} — ${formatPkr(item.price * item.quantity)}`)
    .join('\n');

  session.phone = normalizePhone(customerPhone) || session.phone;
  session.cart = [];
  session.couponCode = '';
  session.couponDiscountPercent = 0;
  session.pendingOrder = undefined;

  return {
    success: true,
    orderId: order._id.toString(),
    shortId,
    message: [
      `🎉 *Order Confirmed — Wajahat Fabrics!*`,
      `Order ID: *#${shortId}*`,
      '',
      itemsText,
      '',
      `Delivery: ${formatPkr(DELIVERY_CHARGE)}`,
      `*Total (COD): ${formatPkr(calc.payableTotal)}*`,
      `Status: Processing`,
      '',
      `Confirmation email *${customerEmail}* par bhej di gayi hai.`,
      `Standard delivery: 2–5 business days.`,
      '',
      `Status check karne ke liye reply karein: *TRACK ${shortId}*`,
      `Naya order place karne ke liye likhein: *MENU*`
    ].join('\n')
  };
};

const whatsappTools = [{
  functionDeclarations: [
    {
      name: 'search_products',
      description: 'Search active in-stock products from Wajahat Fabrics MongoDB catalog by keyword, category, color/shade, or PKR price range. Saves a numbered list so the customer can add items by number.',
      parameters: {
        type: 'OBJECT',
        properties: {
          keyword: { type: 'STRING', description: "Search term like 'cotton', 'velvet', 'bridal', 'floral'" },
          category: { type: 'STRING', description: "Category e.g. 'Bedsheets', 'Curtains', 'Blankets & Quilts', 'Comforters', 'Sofa Covers', 'Pillows & Cushions', 'Prayer Mats', 'Towels', 'Mattress Cover', 'Sofa throw', 'Bedspread'" },
          color: { type: 'STRING', description: "Shade or color like 'light', 'dark', 'white', 'pink', 'blue'" },
          minPrice: { type: 'NUMBER', description: 'Minimum price in PKR' },
          maxPrice: { type: 'NUMBER', description: 'Maximum price in PKR' }
        }
      }
    },
    {
      name: 'get_recommendations',
      description: 'Fetch top trending in-stock products from the store and save them as a numbered list.',
      parameters: { type: 'OBJECT', properties: {} }
    },
    {
      name: 'send_product_image',
      description: 'Send real product photo(s) from Wajahat Fabrics directly to the customer on WhatsApp. Call this whenever the user asks for a picture, photo, pic, image, tasveer, or more photos of a product (e.g. "2 ki picture dikhao" or "is ki aur photos bhejo").',
      parameters: {
        type: 'OBJECT',
        properties: {
          productRef: { type: 'STRING', description: 'List number ("1", "2"), MongoDB productId, or product name' },
          maxImages: { type: 'NUMBER', description: 'Number of photos to send for this product (1 to 4, default 3)' }
        },
        required: ['productRef']
      }
    },
    {
      name: 'add_to_cart',
      description: 'Add a product to the customer WhatsApp cart using its list number (e.g. "1"), productId, or name.',
      parameters: {
        type: 'OBJECT',
        properties: {
          productRef: { type: 'STRING', description: 'List number ("1", "2"), MongoDB productId, or product name' },
          quantity: { type: 'NUMBER', description: 'Quantity to add (default 1)' },
          size: { type: 'STRING', description: 'Preferred size if specified by customer (e.g. King, Double, Single)' },
          color: { type: 'STRING', description: 'Preferred color if specified by customer' }
        },
        required: ['productRef']
      }
    },
    {
      name: 'view_cart',
      description: 'View current WhatsApp cart items, subtotal, coupon discount, delivery charge (Rs. 250), and total.',
      parameters: { type: 'OBJECT', properties: {} }
    },
    {
      name: 'remove_from_cart',
      description: 'Remove an item from the WhatsApp cart by cart item number (1-based) or product name.',
      parameters: {
        type: 'OBJECT',
        properties: {
          itemRef: { type: 'STRING', description: 'Cart item number ("1") or product name substring' }
        },
        required: ['itemRef']
      }
    },
    {
      name: 'clear_cart',
      description: 'Clear all items and any pending draft order from the WhatsApp cart.',
      parameters: { type: 'OBJECT', properties: {} }
    },
    {
      name: 'apply_coupon',
      description: 'Validate and apply a promo/discount coupon code (e.g. SAVE10) to the WhatsApp cart.',
      parameters: {
        type: 'OBJECT',
        properties: {
          code: { type: 'STRING', description: 'Coupon code' }
        },
        required: ['code']
      }
    },
    {
      name: 'prepare_order',
      description: 'Save the customer shipping details, calculate the authoritative server total, and prepare a pending Cash on Delivery (COD) order summary so the customer can reply CONFIRM to place it. ONLY call when cart is non-empty and you have fullName, email, phone, street, city, and state.',
      parameters: {
        type: 'OBJECT',
        properties: {
          fullName: { type: 'STRING' },
          email: { type: 'STRING' },
          phone: { type: 'STRING' },
          street: { type: 'STRING' },
          city: { type: 'STRING' },
          state: { type: 'STRING', description: 'Province e.g. Punjab, Sindh, KPK, Islamabad Capital Territory, Balochistan' },
          pincode: { type: 'STRING', description: 'Optional postal code' },
          notes: { type: 'STRING', description: 'Optional delivery notes' }
        },
        required: ['fullName', 'email', 'phone', 'street', 'city', 'state']
      }
    },
    {
      name: 'confirm_order',
      description: 'Finalize and actually place the saved pendingOrder into MongoDB, decrement stock, and send confirmation email. ONLY call when pendingOrder already exists AND the customer explicitly confirmed in this message.',
      parameters: { type: 'OBJECT', properties: {} }
    },
    {
      name: 'track_order',
      description: 'Look up order status using its order ID (full or last 6+ characters). Phone number verification protects privacy.',
      parameters: {
        type: 'OBJECT',
        properties: {
          orderId: { type: 'STRING', description: 'Full or last 6-8 characters of Order ID' },
          phone: { type: 'STRING', description: 'Optional customer phone if not matched from WhatsApp sender ID' }
        },
        required: ['orderId']
      }
    },
    {
      name: 'create_support_ticket',
      description: 'Create a complaint/support ticket, alert the store owner immediately on WhatsApp & email, and optionally pause the AI bot for human takeover. Call this whenever a customer reports a bad experience, damaged/wrong/missing item, late delivery, refund/return request, anger/frustration, or asks to speak to a human/manager/owner.',
      parameters: {
        type: 'OBJECT',
        properties: {
          category: {
            type: 'STRING',
            description: "One of: 'Complaint', 'Damaged / Wrong Item', 'Late Delivery', 'Return / Refund', 'Human Support', 'Low Rating', 'General Inquiry'"
          },
          severity: { type: 'STRING', description: "'low', 'medium', or 'high'" },
          summary: { type: 'STRING', description: 'Clear concise summary of the customer issue' },
          orderId: { type: 'STRING', description: 'Optional related order ID if mentioned' },
          pauseBot: { type: 'BOOLEAN', description: 'True (default) to pause AI bot for 24h so a human agent can take over' }
        },
        required: ['summary']
      }
    }
  ]
}];

const buildSystemPrompt = (session, resolvedSenderPhone) => {
  const cartSummary = (session.cart || []).length > 0
    ? session.cart.map((c, i) => `${i + 1}. ${c.name} (${c.size || 'Standard'}) x${c.quantity} = Rs. ${c.price * c.quantity}`).join('; ')
    : 'Empty';
  const lastList = (session.lastProducts || []).length > 0
    ? session.lastProducts.map((p) => `#${p.index}: ${p.name} (Rs. ${p.price}, stock:${p.stock})`).join('; ')
    : 'None';
  const pendingState = hasActivePendingOrder(session)
    ? `YES (Total Rs. ${session.pendingOrder.totalAmount}, Name: ${session.pendingOrder.fullName}, Email: ${session.pendingOrder.email}, City: ${session.pendingOrder.city})`
    : 'NO';

  return `You are the official WhatsApp Shopping & Ordering Assistant for *Wajahat Fabrics* (WF Bedding Store, Lahore, Pakistan | Support: +92 327 6354709).
Reply concisely in clean WhatsApp formatting (single *bold* ONLY — never **double bold**, numbered lists, PKR prices like Rs. 1,600). Match the customer's language (warm English or natural Roman Urdu).
Keep responses short and easy to read on a mobile screen.

Store details:
- Categories: Bedsheets, Blankets & Quilts, Curtains, Sofa Covers, Pillows & Cushions, Comforters, Prayer Mats, Towels, Mattress Cover, Sofa throw, Bedspread.
- Delivery charge: Rs. 250 flat nationwide (2–5 business days major cities, 4–7 elsewhere).
- Returns: 7 days for unused items.
- Direct WhatsApp payment method: *Cash on Delivery (COD) only*. Never ask for card numbers, CVV, OTP, or passwords on WhatsApp. For Card/Easypaisa/JazzCash online payment, share ${getStoreBaseUrl()}.

Live Session State:
- Sender verified WhatsApp phone: ${resolvedSenderPhone || session.phone || 'unknown (ask phone for order tracking/checkout if needed)'}
- Current Cart: ${cartSummary}
- Active Coupon: ${session.couponCode || 'None'}
- Last Shown Products: ${lastList}
- Pending Order Waiting CONFIRM: ${pendingState}

Strict Workflow Rules:
1. ALWAYS use 'search_products' or 'get_recommendations' before listing products — NEVER invent products or prices. Show products numbered (1, 2, 3...) with price and size/color info if available. Real product photos for the top results are attached automatically below your reply — briefly mention that photos are attached below (never output fake URLs or markdown images).
1b. Whenever the customer asks to see a picture/photo/pic/tasveer/more angles of any product (e.g. "2 ki pic dikhao", "photo bhejo"), ALWAYS call 'send_product_image' with its list number or name.
2. When the user says "1 add karo" or names a product to buy, call 'add_to_cart' and confirm cart + ask if they want more items or to checkout.
3. To place a Cash on Delivery order in WhatsApp, collect ALL required fields: *Full Name, Email Address, Pakistani Phone Number (+92 3XX XXXXXXX), Street Address, City, Province* (pincode optional). If any field is missing, politely ask ONLY for the missing fields.
4. Once all required fields are collected and cart is non-empty, call 'prepare_order' and show the returned summary clearly asking the customer to reply *CONFIRM*.
5. NEVER call 'confirm_order' unless Pending Order is YES AND the customer explicitly confirms in their current message.
6. After 'confirm_order' succeeds, share the exact returned confirmation message with the Order ID.
7. If the customer reports a bad experience (damaged/wrong/missing item, late delivery, refund/return issue, frustration/anger) OR asks to speak to a human/manager/owner, ALWAYS apologize politely and call 'create_support_ticket' with pauseBot=true. Never argue or promise unapproved refunds.`;
};

const runTrackOrder = async ({ orderId, phone, resolvedSenderPhone, session }) => {
  const cleanId = String(orderId || '').replace('#', '').trim();
  if (!cleanId) return { found: false, message: 'Please share your Order ID (e.g. TRACK a1b2c3d4).' };

  let order = null;
  if (mongoose.Types.ObjectId.isValid(cleanId)) {
    order = await Order.findById(cleanId).lean();
  } else if (cleanId.length >= 6) {
    order = await Order.findOne({
      $expr: {
        $regexMatch: {
          input: { $toString: '$_id' },
          regex: `${escapeRegex(cleanId)}$`,
          options: 'i'
        }
      }
    }).lean();
  }

  if (!order) {
    return { found: false, message: `Order *#${cleanId}* nahi mila. Order ID dubara check karein ya support se contact karein: +92 327 6354709.` };
  }

  const verifiedDigits = normalizePhone(resolvedSenderPhone || phone || session?.phone || '');
  const orderDigits = normalizePhone(order.shippingAddress?.phone || '');
  if (!verifiedDigits || verifiedDigits.length < 10 || verifiedDigits !== orderDigits) {
    return {
      found: false,
      needsPhone: true,
      message: 'Privacy ke liye please wo phone number bhi bhejein jis se yeh order place kiya gaya tha (ya usi WhatsApp number se message karein).'
    };
  }

  const shortId = order._id.toString().slice(-8);
  return {
    found: true,
    orderId: shortId,
    status: order.orderStatus || 'Processing',
    paymentStatus: order.paymentStatus,
    totalAmount: order.totalAmount,
    message: `Order *#${shortId}* status: *${order.orderStatus || 'Processing'}*\nPayment: ${order.paymentMethod} (${order.paymentStatus})\nTotal: ${formatPkr(order.totalAmount)}${order.trackingNumber ? `\nTracking #: ${order.trackingNumber}` : ''}`
  };
};

const runBotTool = async (name, args = {}, { session, resolvedSenderPhone, userText, imagesToSend = [] }) => {
  try {
    if (name === 'search_products') {
      const query = { isActive: true, stock: { $gt: 0 } };
      const andClauses = [];
      let matchedCategoryName = '';

      if (args.category) {
        const catMatch = await Category.findOne({ name: { $regex: new RegExp(escapeRegex(args.category), 'i') } }).lean();
        if (catMatch) {
          query.category = catMatch._id;
          matchedCategoryName = catMatch.name.toLowerCase();
        }
      }

      if (args.keyword) {
        const stopWords = new Set(['and', 'for', 'the', 'with', 'under', 'below', 'above', 'pkr', 'all', 'any', 'show']);
        if (matchedCategoryName) {
          matchedCategoryName.split(/\s+/).map((w) => w.replace(/s\b/g, '').trim()).filter((w) => w.length > 2).forEach((w) => stopWords.add(w));
        }
        const words = String(args.keyword).toLowerCase().replace(/s\b/g, '').split(/\s+/).filter((w) => w.length > 2 && !stopWords.has(w));
        for (const word of words) {
          const rx = new RegExp(escapeRegex(word), 'i');
          andClauses.push({ $or: [{ name: { $regex: rx } }, { description: { $regex: rx } }, { fabricType: { $regex: rx } }] });
        }
      }

      if (args.color) {
        const cq = String(args.color).toLowerCase();
        if (cq.includes('light')) query.shadeCategories = 'light';
        else if (cq.includes('dark')) query.shadeCategories = 'dark';
        else {
          const rx = new RegExp(escapeRegex(args.color), 'i');
          andClauses.push({ $or: [{ shadeCategories: { $regex: rx } }, { colors: { $regex: rx } }] });
        }
      }

      if (andClauses.length > 0) query.$and = andClauses;

      let products = await Product.find(query)
        .populate('category', 'name')
        .sort({ purchases: -1, createdAt: -1 })
        .limit(50)
        .lean();

      const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
      const storeSalePercent = storeConfig?.storeSalePercent || 0;

      if (args.minPrice !== undefined || args.maxPrice !== undefined) {
        products = products.filter((p) => {
          const eff = getProductUnitPrice(p, p.sizes?.[0] || '', storeSalePercent);
          if (args.minPrice !== undefined && eff < Number(args.minPrice)) return false;
          if (args.maxPrice !== undefined && eff > Number(args.maxPrice)) return false;
          return true;
        });
      }

      const saved = await saveLastProductsList(session, products);
      let queuedCount = 0;
      products.slice(0, MAX_IMAGES_PER_REPLY).forEach((p, idx) => {
        queuedCount += queueProductImages(imagesToSend, p, { listIndex: idx + 1, maxImages: 1, storeSalePercent });
      });
      return { success: true, count: saved.length, attachedPhotos: queuedCount, products: saved };
    }

    if (name === 'get_recommendations') {
      const trending = await Product.find({ isActive: true, stock: { $gt: 0 } })
        .populate('category', 'name')
        .sort({ purchases: -1, views: -1 })
        .limit(6)
        .lean();
      const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
      const storeSalePercent = storeConfig?.storeSalePercent || 0;
      const saved = await saveLastProductsList(session, trending);
      let queuedCount = 0;
      trending.slice(0, MAX_IMAGES_PER_REPLY).forEach((p, idx) => {
        queuedCount += queueProductImages(imagesToSend, p, { listIndex: idx + 1, maxImages: 1, storeSalePercent });
      });
      return { success: true, count: saved.length, attachedPhotos: queuedCount, products: saved };
    }

    if (name === 'send_product_image') {
      const product = await resolveProductFromRef(session, args.productRef);
      if (!product) {
        return { success: false, message: 'Product not found. Search products first and select by list number or name.' };
      }

      const validUrls = Array.isArray(product.images) ? product.images.filter((img) => img?.url) : [];
      if (validUrls.length === 0) {
        return { success: false, message: `${product.name} ki photos abhi upload nahi hain.` };
      }

      const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
      const storeSalePercent = storeConfig?.storeSalePercent || 0;
      const savedEntry = (session.lastProducts || []).find((p) => String(p.productId) === String(product._id));
      const requestedMax = Math.max(1, Math.min(MAX_IMAGES_PER_REPLY, Math.round(Number(args.maxImages) || 3)));
      const queuedCount = queueProductImages(imagesToSend, product, {
        listIndex: savedEntry?.index || null,
        maxImages: requestedMax,
        storeSalePercent
      });
      return {
        success: queuedCount > 0,
        product: product.name,
        queuedImages: queuedCount,
        availableImages: validUrls.length,
        message: queuedCount > 0
          ? `${queuedCount} photo(s) of ${product.name} queued to send on WhatsApp.`
          : 'Photos are already attached to this reply.'
      };
    }

    if (name === 'add_to_cart') {
      const product = await resolveProductFromRef(session, args.productRef);
      if (!product) {
        return { success: false, message: 'Product not found. Search products first and select by list number.' };
      }

      const qty = Math.max(1, Math.min(20, Math.round(Number(args.quantity) || 1)));
      if ((product.stock || 0) < qty) {
        return { success: false, message: `Only ${product.stock || 0} pcs of ${product.name} in stock.` };
      }

      const availableSizes = Array.isArray(product.sizes) && product.sizes.length > 0
        ? product.sizes
        : (Array.isArray(product.sizePrices) ? product.sizePrices.map((sp) => sp.size).filter(Boolean) : []);
      let chosenSize = 'Standard';
      if (args.size && availableSizes.length > 0) {
        const match = availableSizes.find((s) => s.toLowerCase() === String(args.size).toLowerCase());
        chosenSize = match || String(args.size).trim();
      } else if (availableSizes.length > 0) {
        chosenSize = availableSizes[0];
      }

      const chosenColor = args.color ? String(args.color).trim() : (product.colors?.[0] || '');
      const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
      const unitPrice = getProductUnitPrice(product, chosenSize, storeConfig?.storeSalePercent || 0);

      const existingIdx = (session.cart || []).findIndex(
        (item) => String(item.product) === String(product._id) && item.size === chosenSize && item.color === chosenColor
      );

      if (existingIdx >= 0) {
        const nextQty = session.cart[existingIdx].quantity + qty;
        if ((product.stock || 0) < nextQty) {
          return { success: false, message: `Only ${product.stock || 0} pcs available in stock (already have ${session.cart[existingIdx].quantity} in cart).` };
        }
        session.cart[existingIdx].quantity = nextQty;
        session.cart[existingIdx].price = unitPrice;
      } else {
        session.cart.push({
          product: product._id,
          name: product.name,
          price: unitPrice,
          quantity: qty,
          size: chosenSize,
          color: chosenColor
        });
      }

      session.pendingOrder = undefined;
      const summary = await getCartPricingSummary(session);
      return { success: true, added: { name: product.name, quantity: qty, size: chosenSize, unitPrice }, cart: summary };
    }

    if (name === 'view_cart') {
      const summary = await getCartPricingSummary(session);
      return { success: true, cart: summary, formatted: formatCartText(summary) };
    }

    if (name === 'remove_from_cart') {
      const ref = String(args.itemRef || '').trim();
      const idxMatch = ref.match(/^#?(\d{1,2})$/);
      let removed = null;
      if (idxMatch) {
        const idx = parseInt(idxMatch[1], 10) - 1;
        if (idx >= 0 && idx < session.cart.length) {
          removed = session.cart.splice(idx, 1)[0];
        }
      } else if (ref) {
        const idx = session.cart.findIndex((i) => i.name.toLowerCase().includes(ref.toLowerCase()));
        if (idx >= 0) removed = session.cart.splice(idx, 1)[0];
      }
      session.pendingOrder = undefined;
      const summary = await getCartPricingSummary(session);
      return { success: Boolean(removed), removed: removed?.name || null, cart: summary };
    }

    if (name === 'clear_cart') {
      session.cart = [];
      session.couponCode = '';
      session.couponDiscountPercent = 0;
      session.pendingOrder = undefined;
      return { success: true, message: 'Cart cleared.' };
    }

    if (name === 'apply_coupon') {
      const code = String(args.code || '').trim().toUpperCase();
      if (!code) return { success: false, message: 'Coupon code required.' };

      let percent = 0;
      const dbCoupon = await Coupon.findOne({ code, isActive: true }).lean();
      if (dbCoupon) {
        if (dbCoupon.expiresAt && Date.now() > new Date(dbCoupon.expiresAt).getTime()) {
          return { success: false, message: `Coupon ${code} has expired.` };
        }
        percent = dbCoupon.discountPercent;
      } else if (VALID_COUPONS[code] !== undefined) {
        percent = VALID_COUPONS[code];
      } else {
        return { success: false, message: `Coupon code "${code}" invalid hai.` };
      }

      session.couponCode = code;
      session.couponDiscountPercent = percent;
      session.pendingOrder = undefined;
      const summary = await getCartPricingSummary(session);
      return { success: true, code, discountPercent: percent, cart: summary };
    }

    if (name === 'prepare_order') {
      if (!session.cart || session.cart.length === 0) {
        return { success: false, message: 'Cart is empty. Add products before preparing an order.' };
      }

      const email = String(args.email || '').trim().toLowerCase();
      if (!EMAIL_REGEX.test(email)) {
        return { success: false, message: 'Valid email address is required for order confirmation.' };
      }

      const normalizedPkPhone = normalizePakistaniMobile(args.phone || resolvedSenderPhone || session.phone || '');
      if (!normalizedPkPhone) {
        return { success: false, message: 'Please provide a valid Pakistani mobile number (+92 3XX XXXXXXX).' };
      }

      const fullName = String(args.fullName || '').trim();
      const street = String(args.street || '').trim();
      const city = String(args.city || '').trim();
      const state = String(args.state || '').trim();
      if (!fullName || !street || !city || !state) {
        return { success: false, message: 'fullName, street, city, and state are all required.' };
      }

      const calc = await calculateSecureOrderTotal({
        items: session.cart.map((i) => ({ product: i.product, quantity: i.quantity, size: i.size, color: i.color })),
        couponCode: session.couponCode || null
      });

      for (const item of calc.verifiedItems) {
        const prod = await Product.findById(item.product).select('stock name').lean();
        if (!prod || (prod.stock || 0) < item.quantity) {
          return { success: false, message: `Insufficient stock for ${item.name} (available: ${prod?.stock || 0}).` };
        }
      }

      session.phone = normalizePhone(normalizedPkPhone);
      session.pendingOrder = {
        fullName,
        email,
        phone: normalizedPkPhone,
        street,
        city,
        state,
        pincode: String(args.pincode || '').trim(),
        notes: String(args.notes || '').trim(),
        subtotal: calc.subtotal,
        discountAmount: calc.discountAmount,
        deliveryCharge: DELIVERY_CHARGE,
        totalAmount: calc.payableTotal,
        couponCode: calc.discountPercent > 0 ? session.couponCode : '',
        items: calc.verifiedItems.map((vi) => ({
          product: vi.product,
          name: vi.name,
          price: vi.price,
          quantity: vi.quantity,
          size: vi.size || 'Standard',
          color: vi.color || ''
        })),
        expiresAt: new Date(Date.now() + PENDING_ORDER_TTL_MS)
      };

      return { success: true, summaryText: formatPendingOrderText(session.pendingOrder) };
    }

    if (name === 'confirm_order') {
      if (!hasActivePendingOrder(session)) {
        return { success: false, message: 'No active pending order. Call prepare_order first and get customer CONFIRM.' };
      }
      if (!isConfirmIntent(userText)) {
        return { success: false, message: 'Customer has not explicitly confirmed yet. Ask them to reply CONFIRM.' };
      }
      const finalized = await finalizePendingOrder(session);
      return finalized;
    }

    if (name === 'track_order') {
      return runTrackOrder({
        orderId: args.orderId,
        phone: args.phone,
        resolvedSenderPhone,
        session
      });
    }

    if (name === 'create_support_ticket') {
      const validCategories = new Set([
        'Complaint', 'Damaged / Wrong Item', 'Late Delivery', 'Return / Refund', 'Human Support', 'Low Rating', 'General Inquiry'
      ]);
      const chosenCategory = validCategories.has(args.category) ? args.category : undefined;
      const chosenSeverity = ['low', 'medium', 'high'].includes(String(args.severity || '').toLowerCase())
        ? String(args.severity).toLowerCase()
        : undefined;
      const shouldPause = args.pauseBot !== false;

      const ticket = await createSupportTicket({
        source: 'whatsapp',
        chatId: session.chatId,
        customerName: session.pendingOrder?.fullName || '',
        customerPhone: resolvedSenderPhone || session.phone || '',
        customerEmail: session.pendingOrder?.email || '',
        orderId: args.orderId || '',
        category: chosenCategory,
        severity: chosenSeverity,
        message: args.summary || userText
      });

      session.activeTicketId = ticket._id;
      if (shouldPause) {
        session.humanTakeover = true;
        session.humanTakeoverUntil = new Date(Date.now() + HUMAN_TAKEOVER_MS);
      }

      const replyLines = [
        `Aapki pareshani ke liye dil se maafi chahte hain. 😔`,
        ``,
        `Hamne aapki complaint note kar li hai:`,
        `• *Ticket ID:* ${ticket.ticketNumber}`,
        `• *Category:* ${ticket.category}`,
        ticket.orderShortId ? `• *Order:* #${ticket.orderShortId}` : '',
        ``,
        `Hamari support team / owner ko foran alert bhej diya gaya hai aur woh jald aap se yahin WhatsApp par rabta karengi.`,
        shouldPause ? `_(AI bot temporary pause kar diya gaya hai taake hamari team seedha aap se baat kar sake. Wapas AI assistant chalu karne ke liye *BOT* likhein.)_` : ''
      ].filter(Boolean);

      return {
        success: true,
        ticketNumber: ticket.ticketNumber,
        message: replyLines.join('\n')
      };
    }

    return { success: false, message: `Unknown tool: ${name}` };
  } catch (err) {
    return { success: false, message: err.message };
  }
};

const runGeminiWhatsappAgent = async ({ session, userText, resolvedSenderPhone }) => {
  const genAI = getGeminiClient();
  if (!genAI) throw new Error('GEMINI_API_KEY not configured.');

  const historyMsgs = (session.history || []).slice(-10).map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }]
  }));
  while (historyMsgs.length > 0 && historyMsgs[0].role !== 'user') {
    historyMsgs.shift();
  }

  const contents = [...historyMsgs, { role: 'user', parts: [{ text: userText }] }];
  const systemInstruction = buildSystemPrompt(session, resolvedSenderPhone);
  let lastError = null;
  let directFinalReply = null;
  const imagesToSend = [];

  const snapshot = {
    phone: session.phone,
    cart: JSON.parse(JSON.stringify(session.cart || [])),
    couponCode: session.couponCode || '',
    couponDiscountPercent: session.couponDiscountPercent || 0,
    lastProducts: JSON.parse(JSON.stringify(session.lastProducts || [])),
    pendingOrder: session.pendingOrder ? JSON.parse(JSON.stringify(session.pendingOrder)) : undefined
  };

  for (const modelName of GEMINI_MODELS_BY_PRIORITY) {
    // Restore session state before retrying a fallback model so failed turns never double-add items or duplicate images
    session.phone = snapshot.phone;
    session.cart = JSON.parse(JSON.stringify(snapshot.cart));
    session.couponCode = snapshot.couponCode;
    session.couponDiscountPercent = snapshot.couponDiscountPercent;
    session.lastProducts = JSON.parse(JSON.stringify(snapshot.lastProducts));
    session.pendingOrder = snapshot.pendingOrder ? JSON.parse(JSON.stringify(snapshot.pendingOrder)) : undefined;
    directFinalReply = null;
    imagesToSend.length = 0;

    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        tools: whatsappTools,
        systemInstruction,
        generationConfig: { maxOutputTokens: 600, temperature: 0.45 }
      });

      const workingContents = [...contents];
      for (let loop = 0; loop < 4; loop++) {
        const result = await withTimeout(
          model.generateContent({ contents: workingContents }),
          AI_TIMEOUT_MS,
          `WhatsApp Gemini (${modelName})`
        );
        const response = result.response;
        const calls = typeof response.functionCalls === 'function' ? response.functionCalls() : null;

        if (calls && calls.length > 0) {
          const candidateContent = response.candidates?.[0]?.content;
          if (candidateContent) {
            workingContents.push(candidateContent);
          } else {
            workingContents.push({
              role: 'model',
              parts: calls.map((call) => ({ functionCall: { name: call.name, args: call.args } }))
            });
          }

          const responseParts = [];
          for (const call of calls) {
            const toolResult = await runBotTool(call.name, call.args || {}, {
              session,
              resolvedSenderPhone,
              userText,
              imagesToSend
            });

            // Return deterministic receipt directly on order confirmation or ticket creation to prevent duplicates/hallucinations
            if ((call.name === 'confirm_order' || call.name === 'create_support_ticket') && toolResult?.success && toolResult?.message) {
              return { text: toolResult.message, images: [] };
            }
            if (call.name === 'prepare_order' && toolResult?.success && toolResult?.summaryText) {
              directFinalReply = toolResult.summaryText;
            }

            responseParts.push({
              functionResponse: { name: call.name, response: toolResult }
            });
          }

          if (directFinalReply) {
            return { text: directFinalReply, images: [] };
          }

          workingContents.push({ role: 'user', parts: responseParts });
        } else {
          const text = String(response.text() || '').trim();
          return { text: text || buildMenuText(), images: imagesToSend };
        }
      }

      return {
        text: 'I updated your request! Reply *CART* to check your cart or *MENU* to see options.',
        images: imagesToSend
      };
    } catch (err) {
      console.warn(`WhatsApp Gemini (${modelName}) failed:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error('All Gemini models failed for WhatsApp bot.');
};

const chatQueues = new Map();

const handleWhatsappMessage = async ({ chatId, body, senderPhone = '' }) => {
  const userText = String(body || '').trim();
  if (!chatId || !userText) return null;

  const prev = chatQueues.get(chatId) || Promise.resolve();
  let result;
  const current = prev
    .catch(() => {})
    .then(async () => {
      result = await processWhatsappMessage({ chatId, userText, senderPhone });
    });
  chatQueues.set(chatId, current);
  await current;
  if (chatQueues.get(chatId) === current) {
    chatQueues.delete(chatId);
  }
  return result;
};

const processWhatsappMessage = async ({ chatId, userText, senderPhone = '' }) => {

  let session = await WhatsappSession.findOne({ chatId });
  if (!session) {
    session = new WhatsappSession({
      chatId,
      phone: normalizePhone(senderPhone || '')
    });
  } else if (senderPhone && !session.phone) {
    session.phone = normalizePhone(senderPhone);
  }

  const resolvedSenderPhone = normalizePhone(senderPhone || (chatId.endsWith('@c.us') ? chatId.slice(0, -5) : '') || '');
  const lower = userText.toLowerCase();

  // Auto-clear expired human handover window
  if (session.humanTakeover && session.humanTakeoverUntil && new Date(session.humanTakeoverUntil).getTime() <= Date.now()) {
    session.humanTakeover = false;
    session.humanTakeoverUntil = null;
  }

  // If a human agent currently owns this chat, stay quiet unless customer explicitly resumes AI
  if (session.humanTakeover) {
    if (/^(bot|bot on|resume|resume bot|start bot|menu)$/i.test(userText)) {
      session.humanTakeover = false;
      session.humanTakeoverUntil = null;
      const resumeText = /^menu$/i.test(userText)
        ? `AI Assistant wapas active hai! ✅\n\n${buildMenuText()}`
        : `AI Assistant wapas active hai! ✅\nMain aapki kya madad kar sakta hoon? (*MENU* likhein options dekhne ke liye.)`;
      session.history.push({ role: 'user', content: userText, ts: new Date() });
      session.history.push({ role: 'assistant', content: resumeText, ts: new Date() });
      await session.save();
      return { text: resumeText, images: [] };
    }

    // Record customer follow-up on the active ticket and quietly alert owner (no bot auto-reply)
    if (session.activeTicketId) {
      const updatedTicket = await SupportTicket.findByIdAndUpdate(
        session.activeTicketId,
        {
          $push: { followUps: { sender: 'customer', text: userText, ts: new Date() } },
          $set: { status: 'Open' }
        },
        { new: true }
      ).lean().catch(() => null);
      if (updatedTicket) {
        notifyOwnerWhatsapp(
          `💬 *Follow-up (${updatedTicket.ticketNumber})*\nFrom: ${resolvedSenderPhone ? `+${resolvedSenderPhone}` : chatId}\nMessage: ${userText}`
        ).catch(() => {});
      }
    }

    session.history.push({ role: 'user', content: userText, ts: new Date() });
    await session.save();
    return { text: '', images: [] };
  }

  let replyText = '';
  let replyImages = [];
  const ratingMatch = session.awaitingRatingForOrderId
    ? userText.match(/^(?:rating\s*[:\-]?\s*)?([1-5])(?:\s*(?:\/\s*5|stars?|star|⭐))?\b(.*)$/i)
    : null;

  // Instant zero-latency deterministic commands
  if (ratingMatch) {
    const score = Number(ratingMatch[1]);
    const extraComment = String(ratingMatch[2] || '').trim();
    const orderObjId = session.awaitingRatingForOrderId;
    const orderShort = session.awaitingRatingShortId || String(orderObjId).slice(-8);
    session.awaitingRatingForOrderId = null;
    session.awaitingRatingShortId = '';

    if (score >= 4) {
      replyText = `Shukriya aapke *${score}/5 ⭐* feedback ka! Khushi hui ke aapka order *#${orderShort}* pasand aaya. 💚\nDubara shopping ke liye kabhi bhi *MENU* likhein!`;
    } else {
      const ticket = await createSupportTicket({
        source: 'delivery_rating',
        chatId,
        customerPhone: resolvedSenderPhone || session.phone || '',
        orderId: String(orderObjId),
        category: 'Low Rating',
        severity: score <= 2 ? 'high' : 'medium',
        rating: score,
        subject: `Low rating ${score}/5 on order #${orderShort}`,
        message: extraComment || `Customer rated delivered order #${orderShort} ${score}/5.`
      });
      session.activeTicketId = ticket._id;
      replyText = [
        `Maaf kijiye ke order *#${orderShort}* par aapka experience acha nahi raha (${score}/5 ⭐). 😔`,
        ``,
        `Hamne aapke liye Ticket *${ticket.ticketNumber}* open kar diya hai aur hamari team ko alert bhej diya hai.`,
        `Please thori detail bata dein ke kya issue aya — ya team se seedha baat karne ke liye *HUMAN* likhein.`
      ].join('\n');
    }
  } else if (/^(human|agent|complaint|talk to human|owner|manager)$/i.test(userText)) {
    const ticket = await createSupportTicket({
      source: 'whatsapp',
      chatId,
      customerName: session.pendingOrder?.fullName || '',
      customerPhone: resolvedSenderPhone || session.phone || '',
      customerEmail: session.pendingOrder?.email || '',
      category: /^complaint$/i.test(userText) ? 'Complaint' : 'Human Support',
      severity: 'high',
      message: `Customer requested human support via WhatsApp command: "${userText}"`
    });
    session.activeTicketId = ticket._id;
    session.humanTakeover = true;
    session.humanTakeoverUntil = new Date(Date.now() + HUMAN_TAKEOVER_MS);
    replyText = [
      `Ji zaroor — hamne aapki request hamari team / owner ko bhej di hai. 🙋`,
      `• *Ticket ID:* ${ticket.ticketNumber}`,
      ``,
      `Aap apna issue yahin likh kar bhej dein; hamari team jald rabta karegi.`,
      `_(AI bot ab pause hai. Wapas AI start karne ke liye *BOT* likhein.)_`
    ].join('\n');
  } else if (/^(confirm|yes confirm|confirm order|haan confirm|han confirm)$/i.test(userText) && hasActivePendingOrder(session)) {
    const finalized = await finalizePendingOrder(session);
    replyText = finalized.message;
  } else if (/^(cancel|cancel order)$/i.test(userText) && hasActivePendingOrder(session)) {
    session.pendingOrder = undefined;
    replyText = 'Pending order cancel kar diya gaya hai. Aapke items cart mein mehfooz hain (*CART* likh kar dekh sakte hain ya *CLEAR* se khali kar dein).';
  } else if (/^(menu|start|help)$/i.test(userText)) {
    replyText = buildMenuText();
  } else if (/^cart$/i.test(userText)) {
    const summary = await getCartPricingSummary(session);
    replyText = formatCartText(summary);
  } else if (/^(clear|clear cart|reset)$/i.test(userText)) {
    session.cart = [];
    session.couponCode = '';
    session.couponDiscountPercent = 0;
    session.pendingOrder = undefined;
    session.history = [];
    replyText = 'Aapka cart aur conversation reset ho gaya hai ✅\nNayi shopping ke liye *MENU* ya product name likhein!';
  } else if (/^track\s+#?([0-9a-f]{6,24})\b/i.test(userText)) {
    const idMatch = userText.match(/^track\s+#?([0-9a-f]{6,24})\b/i);
    const tracked = await runTrackOrder({
      orderId: idMatch[1],
      resolvedSenderPhone,
      session
    });
    replyText = tracked.message;
  } else if (/^support$/i.test(userText)) {
    replyText = 'Hamari support team se contact karein: *+92 327 6354709*\nYa website visit karein: ' + getStoreBaseUrl() + '/contact';
  } else {
    // Full AI Shopping & Ordering Agent (greetings included for natural Gemini replies)
    try {
      const agentResult = await runGeminiWhatsappAgent({ session, userText, resolvedSenderPhone });
      replyText = typeof agentResult === 'string' ? agentResult : agentResult?.text || '';
      replyImages = Array.isArray(agentResult?.images) ? agentResult.images : [];
    } catch (aiErr) {
      console.warn('WhatsApp AI bot fallback used:', aiErr.message);
      if (lower.includes('order') || lower.includes('track')) {
        replyText = 'Order track karne ke liye *TRACK <order-id>* bhejein, ya naya order karne ke liye *MENU* likhein!';
      } else {
        replyText = 'Thora connection issue aa raha hai — please 1 minute baad dubara try karein, ya *MENU* / *CART* / *TRACK <id>* use karein. Support: +92 327 6354709';
      }
    }
  }

  replyText = toWhatsappFormatting(replyText);

  session.history.push({ role: 'user', content: userText, ts: new Date() });
  session.history.push({ role: 'assistant', content: replyText, ts: new Date() });
  await session.save();

  return { text: replyText, images: replyImages };
};

module.exports = {
  handleWhatsappMessage,
  buildMenuText,
  normalizePhone,
  toWhatsappFormatting
};
