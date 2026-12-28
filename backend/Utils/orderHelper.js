const Product = require('../Models/Products');
const Coupon = require('../Models/Coupon');
const StoreConfig = require('../Models/StoreConfig');
const sendEmail = require('./sendEmail');

const VALID_COUPONS = {
  'SAVE10': 10,
  'WELCOME5': 5,
  'WFSUPER': 15,
  'BEDDING20': 20
};

const DELIVERY_CHARGE = 250;

const normalizePakistaniMobile = (value = '') => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(2);
  if (digits.startsWith('92') && digits.length === 12) digits = digits;
  else if (digits.startsWith('03') && digits.length === 11) digits = `92${digits.slice(1)}`;
  else if (digits.startsWith('3') && digits.length === 10) digits = `92${digits}`;
  else return null;

  return /^923\d{9}$/.test(digits) ? `+${digits}` : null;
};

const normalizeSizeName = (value = '') => String(value).trim().toLowerCase();

const getProductUnitPrice = (product, selectedSize = '', storeSalePercent = 0) => {
  if (!product) return 0;

  let basePrice = Number(product.price || 0);

  if (Array.isArray(product.sizePrices) && product.sizePrices.length > 0) {
    const targetSize = normalizeSizeName(selectedSize);
    const match = targetSize
      ? product.sizePrices.find((entry) => normalizeSizeName(entry?.size) === targetSize)
      : null;

    const matchedPrice = Number(match?.price);
    if (Number.isFinite(matchedPrice) && matchedPrice >= 0) {
      basePrice = matchedPrice;
    } else {
      const numericPrices = product.sizePrices
        .map((entry) => Number(entry?.price))
        .filter((val) => Number.isFinite(val) && val >= 0);
      if (numericPrices.length > 0) {
        basePrice = Math.min(...numericPrices);
      }
    }
  } else {
    const discountVal = Number(product.discountPrice || 0);
    if (discountVal > 0) {
      const expires = product.discountExpires;
      if (!expires || Date.now() <= new Date(expires).getTime()) {
        return discountVal;
      }
    }
  }

  if (storeSalePercent > 0) {
    return Math.max(0, Math.round(basePrice - (basePrice * storeSalePercent) / 100));
  }

  return basePrice;
};

/**
 * Recalculates and validates the total amount of an order securely using database prices.
 */
const calculateSecureOrderTotal = async ({ items, couponCode }) => {
  let calculatedSubtotal = 0;
  const verifiedItems = [];

  const storeConfig = await StoreConfig.getOrCreateConfig().catch(() => null);
  const storeSalePercent = storeConfig?.storeSalePercent || 0;

  for (const item of items) {
    const product = await Product.findById(item.product);
    if (!product) {
      throw new Error(`Product matching ID ${item.product} not found in database.`);
    }

    const price = getProductUnitPrice(product, item.size || item.selectedSize, storeSalePercent);
    const qty = Math.max(1, Number(item.quantity || 1));
    calculatedSubtotal += price * qty;

    verifiedItems.push({
      product: item.product,
      name: product.name,
      price,
      quantity: qty,
      size: item.size,
      color: item.color
    });
  }

  let finalDiscountPercent = 0;
  if (couponCode) {
    const uppercaseCode = couponCode.toUpperCase().trim();
    const dbCoupon = await Coupon.findOne({ code: uppercaseCode, isActive: true }).lean();
    if (dbCoupon) {
      if (dbCoupon.expiresAt && Date.now() > new Date(dbCoupon.expiresAt).getTime()) {
        throw new Error(`Discount coupon code has expired: ${couponCode}`);
      }
      finalDiscountPercent = dbCoupon.discountPercent;
    } else if (VALID_COUPONS[uppercaseCode] !== undefined) {
      finalDiscountPercent = VALID_COUPONS[uppercaseCode];
    } else {
      throw new Error(`Invalid discount coupon code: ${couponCode}`);
    }
  }

  const discountAmount = Math.round((calculatedSubtotal * finalDiscountPercent) / 100);
  const discountedSubtotal = Math.max(0, calculatedSubtotal - discountAmount);
  const payableTotal = discountedSubtotal + DELIVERY_CHARGE;

  return {
    subtotal: calculatedSubtotal,
    discountAmount,
    discountPercent: finalDiscountPercent,
    payableTotal,
    verifiedItems
  };
};

/**
 * Atomically decrements stock for list of items. Rolls back already decremented items if any fail.
 */
const decrementProductStock = async (items) => {
  const decrementedItems = [];

  for (const item of items) {
    const updatedProduct = await Product.findOneAndUpdate(
      { _id: item.product, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity, purchases: item.quantity } },
      { new: true }
    );

    if (!updatedProduct) {
      for (const rolledBack of decrementedItems) {
        await Product.findByIdAndUpdate(rolledBack.product, {
          $inc: { stock: rolledBack.quantity, purchases: -rolledBack.quantity }
        });
      }
      return {
        success: false,
        failedProduct: item.name || 'a product'
      };
    }

    decrementedItems.push(item);
  }

  return { success: true };
};

/**
 * Sends a transactional order receipt email to the user.
 */
const sendOrderConfirmationEmail = async (order, userEmail) => {
  try {
    const itemsList = order.items
      .map((item) => `• ${item.quantity}x ${item.name} (${item.size || 'Standard'}/${item.color || 'None'}) — Rs. ${item.price * item.quantity}`)
      .join('\n');

    const address = order.shippingAddress;
    const addressStr = `${address.fullName}, ${address.street}, ${address.city}, ${address.state} (${address.pincode})`;

    const emailBody = `Thank you for your order at Wajahat Fabrics & Bedding Store!

Order Reference: #${order._id.toString().slice(-8)}
Order Status: ${order.orderStatus}
Payment Method: ${order.paymentMethod}
Payment Status: ${order.paymentStatus}

Order Details:
${itemsList}

Delivery Fee: Rs. ${DELIVERY_CHARGE}
Total Amount: Rs. ${order.totalAmount}

Shipping Address:
${addressStr}
Phone: ${address.phone}

We are processing your order and will dispatch it shortly. Standard delivery takes 2-5 business days.

For support, call us at +92 327 6354709.

Best Regards,
Wajahat Fabrics Team`;

    await sendEmail({
      email: userEmail,
      subject: `Order Confirmed — Wajahat Fabrics (#${order._id.toString().slice(-8)})`,
      message: emailBody
    });
  } catch (err) {
    console.error('Failed to send order confirmation email:', err.message);
  }
};

module.exports = {
  VALID_COUPONS,
  DELIVERY_CHARGE,
  normalizePakistaniMobile,
  getProductUnitPrice,
  calculateSecureOrderTotal,
  decrementProductStock,
  sendOrderConfirmationEmail
};
