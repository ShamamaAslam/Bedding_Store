const crypto = require('crypto');
const Order = require('../Models/Order');
const Product = require('../Models/Products');
const {
  calculateSecureOrderTotal,
  decrementProductStock,
  sendOrderConfirmationEmail,
  normalizePakistaniMobile
} = require('../Utils/orderHelper');
const {
  sendOrderConfirmation,
  sendOrderStatusUpdate,
  sendDeliveryFeedbackRequest
} = require('../Services/whatsappService');

const EMAIL_REGEX = /^\S+@\S+\.\S+$/;

// Create new order (supports both signed-in users and guest checkout)
const createOrder = async (req, res) => {
  try {
    if (req.user && (req.user.isBlocked || req.user.isActive === false)) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been blocked by the administrator.'
      });
    }

    const {
      items,
      totalAmount,
      shippingAddress,
      customerEmail,
      paymentMethod,
      paymentStatus,
      stripePaymentId,
      notes,
      marketingSource,
      checkoutSessionId,
      couponCode,
      discountPercent,
      whatsappOptIn
    } = req.body;

    if (!items || items.length === 0) {
      return res.status(400).json({ success: false, message: 'No items in order' });
    }

    const resolvedEmail = String(shippingAddress?.email || customerEmail || req.user?.email || '').trim().toLowerCase();
    if (!resolvedEmail || !EMAIL_REGEX.test(resolvedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address for order confirmation.'
      });
    }

    if (!shippingAddress?.fullName || !shippingAddress?.street || !shippingAddress?.city || !shippingAddress?.state || !shippingAddress?.phone) {
      return res.status(400).json({
        success: false,
        message: 'Please complete all required shipping address and contact fields.'
      });
    }

    const normalizedPhone = normalizePakistaniMobile(shippingAddress.phone);
    if (!normalizedPhone) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid Pakistani mobile number starting with +92 3XX XXXXXXX.'
      });
    }

    // 1. Secure Price and Coupon validation on Backend
    let calculatedAmountData;
    try {
      calculatedAmountData = await calculateSecureOrderTotal({
        items,
        couponCode,
        discountPercent: Number(discountPercent || 0)
      });
    } catch (calcError) {
      return res.status(400).json({ success: false, message: calcError.message });
    }

    // Protection check: Compare client-supplied amount with secured backend total
    const tolerance = 5; // tolerance for rounding differences
    if (Math.abs(calculatedAmountData.payableTotal - Number(totalAmount)) > tolerance) {
      return res.status(400).json({
        success: false,
        message: `Order amount validation failed. Client: Rs. ${totalAmount}, Server: Rs. ${calculatedAmountData.payableTotal}`
      });
    }

    const verifiedItems = calculatedAmountData.verifiedItems;
    let stockUpdated = false;

    // 2. Atomic Stock Decrement (COD orders update stock immediately)
    if (paymentMethod === 'COD') {
      const stockRes = await decrementProductStock(verifiedItems);
      if (!stockRes.success) {
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for ${stockRes.failedProduct}.`
        });
      }
      stockUpdated = true;
    }

    const isGuestOrder = !req.user;
    const guestAccessToken = isGuestOrder ? crypto.randomBytes(16).toString('hex') : '';

    const order = await Order.create({
      user: req.user?.id || null,
      guestEmail: resolvedEmail,
      isGuestOrder,
      guestAccessToken,
      items: verifiedItems,
      totalAmount: calculatedAmountData.payableTotal, // Securely calculated total
      shippingAddress: {
        ...shippingAddress,
        email: resolvedEmail,
        phone: normalizedPhone
      },
      whatsappOptIn: whatsappOptIn === true,
      paymentMethod,
      marketingSource: marketingSource || 'direct',
      checkoutSessionId: checkoutSessionId || '',
      paymentStatus: paymentStatus || 'Pending',
      stripePaymentId: stripePaymentId || null,
      stockUpdated,
      notes
    });

    // 3. Send Transactional Confirmation Email & WhatsApp (for COD orders immediately)
    if (paymentMethod === 'COD') {
      sendOrderConfirmationEmail(order, resolvedEmail).catch(console.error);
      sendOrderConfirmation(order).catch((error) => {
        console.error('WhatsApp order confirmation failed:', error.message);
      });
    }

    const orderObj = order.toObject();
    delete orderObj.guestAccessToken;

    res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      order: orderObj,
      ...(guestAccessToken ? { guestToken: guestAccessToken } : {})
    });
  } catch (error) {
    console.error('Order creation error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// Get user's orders
const getUserOrders = async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user.id })
      .populate('items.product', 'name images')
      .sort('-createdAt');
    
    res.json({
      success: true,
      count: orders.length,
      orders
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// Get single order by ID (supports owner, admin, or guest access token)
const getOrderById = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .select('+guestAccessToken')
      .populate('user', 'name email phone')
      .populate('items.product', 'name images');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const isOwner = Boolean(order.user && req.user && order.user._id.toString() === req.user.id);
    const isAdmin = req.user?.role === 'admin';
    const providedGuestToken = String(req.query.guestToken || req.get('x-guest-token') || '').trim();
    const isValidGuest = Boolean(
      !order.user &&
      order.guestAccessToken &&
      providedGuestToken &&
      providedGuestToken === order.guestAccessToken
    );

    if (!isOwner && !isAdmin && !isValidGuest) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this order'
      });
    }

    const orderObj = order.toObject();
    delete orderObj.guestAccessToken;

    res.json({
      success: true,
      order: orderObj
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// Admin: Get all orders
const getAllOrders = async (req, res) => {
  try {
    const orders = await Order.find()
      .populate('user', 'name email')
      .populate('items.product', 'name')
      .sort('-createdAt');
    
    res.json({
      success: true,
      count: orders.length,
      orders
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// Admin: Update order status
const updateOrderStatus = async (req, res) => {
  try {
    const { orderStatus, trackingNumber, returnReason, isDefective, refundAmount } = req.body;
    const existingOrder = await Order.findById(req.params.id).select('orderStatus paymentMethod paymentStatus');
    if (!existingOrder) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const updateData = { orderStatus, trackingNumber };

    if (orderStatus === 'Delivered') {
      updateData.deliveredAt = new Date();
    }

    if (typeof returnReason === 'string') {
      updateData.returnReason = returnReason;
    }

    if (typeof isDefective === 'boolean') {
      updateData.isDefective = isDefective;
    }

    if (Number.isFinite(Number(refundAmount))) {
      updateData.refundAmount = Math.max(0, Number(refundAmount));
    }

    if ((orderStatus === 'Cancelled' || updateData.refundAmount > 0) && !updateData.returnedAt) {
      updateData.returnedAt = new Date();
    }

    if (orderStatus === 'Delivered') {
      if (existingOrder.paymentMethod === 'COD' && existingOrder.paymentStatus === 'Pending') {
        updateData.paymentStatus = 'Paid';
      }
    }

    const order = await Order.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    );

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }
    
    if (order.whatsappOptIn && orderStatus && existingOrder.orderStatus !== orderStatus) {
      sendOrderStatusUpdate(order).catch((error) => {
        console.error('WhatsApp order status notification failed:', error.message);
      });
      if (orderStatus === 'Delivered') {
        sendDeliveryFeedbackRequest(order).catch((error) => {
          console.error('WhatsApp delivery feedback prompt failed:', error.message);
        });
      }
    }

    res.json({
      success: true,
      message: 'Order status updated',
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// User self-service: update shipping address (only allowed when orderStatus is Pending or Processing)
const updateOrderShippingAddress = async (req, res) => {
  try {
    const { shippingAddress } = req.body;
    if (!shippingAddress) {
      return res.status(400).json({ success: false, message: 'Shipping address is required' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // Verify ownership
    if (order.user.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Not authorized to modify this order' });
    }

    // Check status
    const editableStatuses = ['Pending', 'Processing'];
    if (!editableStatuses.includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Order shipping address cannot be modified once it has reached the "${order.orderStatus}" stage.`
      });
    }

    order.shippingAddress = shippingAddress;
    order.notes = `${order.notes || ''}\n[SYSTEM] Shipping address updated by user on ${new Date().toLocaleString()}`.trim();
    await order.save();

    res.json({
      success: true,
      message: 'Shipping address updated successfully!',
      order
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

module.exports = {
  createOrder,
  getUserOrders,
  getOrderById,
  getAllOrders,
  updateOrderStatus,
  updateOrderShippingAddress
};