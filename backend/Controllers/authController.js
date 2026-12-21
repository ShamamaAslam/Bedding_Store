const User = require('../Models/User');
const Product = require('../Models/Products');
const Subscriber = require('../Models/Subscriber');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const sendEmail = require('../Utils/sendEmail');
const {
  buildVerificationEmailHtml,
  buildWelcomeEmailHtml,
  buildPasswordResetEmailHtml
} = require('../Utils/sendEmail');

const getFrontendBaseUrl = () => {
  const raw = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim();
  return raw.replace(/\/$/, '');
};

const generateUserToken = (id) =>
  jwt.sign({ id, role: 'user', tokenType: 'user' }, process.env.JWT_SECRET, { expiresIn: '30d' });

const formatUserPayload = (user, includeToken = false) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: 'user',
  isVerified: Boolean(user.isVerified),
  marketingOptIn: user.marketingOptIn !== false,
  phone: user.phone,
  address: user.address,
  createdAt: user.createdAt,
  ...(includeToken ? { token: generateUserToken(user._id) } : {})
});

// ── Auth ─────────────────────────────────────────────────────────────────────

const registerUser = async (req, res) => {
  try {
    const { name, email, password, phone, address, marketingOptIn } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!name || !normalizedEmail || !password) {
      return res.status(400).json({ success: false, message: 'Name, email, and password are required' });
    }

    const userExists = await User.findOne({ email: normalizedEmail });
    if (userExists) {
      if (userExists.isVerified !== true) {
        return res.status(400).json({
          success: false,
          emailNotVerified: true,
          email: userExists.email,
          message: 'An account with this email already exists and is awaiting email verification. Please verify your email or resend the verification link.'
        });
      }
      return res.status(400).json({ success: false, message: 'User already exists with this email' });
    }

    const optIn = marketingOptIn !== false;

    const user = new User({
      name: String(name).trim(),
      email: normalizedEmail,
      password,
      role: 'user',
      isVerified: false,
      marketingOptIn: optIn,
      phone,
      address: address || {}
    });

    const verifyToken = user.getEmailVerificationToken();
    await user.save();

    if (optIn) {
      await Subscriber.findOneAndUpdate(
        { email: normalizedEmail },
        { email: normalizedEmail, name: user.name, isSubscribed: true, source: 'register' },
        { upsert: true, new: true }
      ).catch(() => {});
    }

    const verifyUrl = `${getFrontendBaseUrl()}/verify-email/${verifyToken}`;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Verify your email — Wajahat Fabrics',
        message: `Hi ${user.name},\n\nPlease verify your Wajahat Fabrics account by clicking this link:\n${verifyUrl}\n\nThis link expires in 24 hours.`,
        html: buildVerificationEmailHtml({ name: user.name, verifyUrl })
      });

      return res.status(201).json({
        success: true,
        requiresVerification: true,
        email: user.email,
        message: 'Account created! We sent a verification email via Brevo. Please check your inbox (and spam folder) to verify your account.'
      });
    } catch (emailErr) {
      console.error('Verification email send failed:', emailErr.message);
      console.log('--- VERIFY EMAIL LINK (Fallback log):', verifyUrl);
      return res.status(201).json({
        success: true,
        requiresVerification: true,
        emailSendFailed: true,
        email: user.email,
        message: 'Account created, but the verification email could not be sent right now. Please click "Resend Verification Email" or check email configuration.'
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const verifyEmail = async (req, res) => {
  try {
    const rawToken = String(req.params.token || '').trim();
    if (!rawToken) {
      return res.status(400).json({ success: false, message: 'Verification token is required' });
    }

    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpire: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Verification link is invalid or has expired. Please request a new verification email.'
      });
    }

    user.isVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpire = undefined;
    user.lastLogin = Date.now();
    user.lastSeen = Date.now();
    await user.save({ validateBeforeSave: false });

    const shopUrl = `${getFrontendBaseUrl()}/products`;
    sendEmail({
      email: user.email,
      subject: 'Welcome to Wajahat Fabrics — Your Account is Verified!',
      message: `Hi ${user.name},\n\nYour email is verified! Use code SAVE10 on your order at ${shopUrl}.`,
      html: buildWelcomeEmailHtml({ name: user.name, shopUrl })
    }).catch((err) => console.warn('Welcome email failed:', err.message));

    res.json({
      success: true,
      message: 'Email verified successfully! You are now logged in.',
      user: formatUserPayload(user, true)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const resendVerificationEmail = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return res.status(400).json({ success: false, message: 'Please provide your email address' });
    }

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ success: false, message: 'No account found with that email address' });
    }

    if (user.isVerified === true) {
      return res.status(400).json({ success: false, message: 'This email is already verified. You can log in now.' });
    }

    const verifyToken = user.getEmailVerificationToken();
    await user.save({ validateBeforeSave: false });

    const verifyUrl = `${getFrontendBaseUrl()}/verify-email/${verifyToken}`;

    await sendEmail({
      email: user.email,
      subject: 'Verify your email — Wajahat Fabrics',
      message: `Hi ${user.name},\n\nVerify your Wajahat Fabrics account using this link:\n${verifyUrl}\n\nThis link expires in 24 hours.`,
      html: buildVerificationEmailHtml({ name: user.name, verifyUrl })
    });

    res.json({
      success: true,
      message: 'Verification email resent! Please check your inbox.'
    });
  } catch (error) {
    console.error('Resend verification error:', error.message);
    res.status(500).json({
      success: false,
      message: `Could not send verification email: ${error.message}`
    });
  }
};

const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    if (user.isBlocked || user.isActive === false) {
      return res.status(403).json({ success: false, message: 'Your account has been blocked by the administrator.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    if (user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        emailNotVerified: true,
        email: user.email,
        message: 'Email verification is required before logging in. Please verify your email or click Resend Verification Email.'
      });
    }

    user.lastLogin = Date.now();
    user.lastSeen = Date.now();
    await user.save({ validateBeforeSave: false });

    res.json({
      success: true,
      message: 'Login successful',
      user: formatUserPayload(user, true)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const forgotPassword = async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return res.status(404).json({ success: false, message: 'There is no user with that email' });
    }

    const resetToken = user.getResetPasswordToken();
    await user.save({ validateBeforeSave: false });

    const resetUrl = `${getFrontendBaseUrl()}/resetpassword/${resetToken}`;
    const message = `You requested a password reset for Wajahat Fabrics. Reset your password here:\n\n${resetUrl}\n\nThis link expires in 10 minutes.`;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Password Reset — Wajahat Fabrics',
        message,
        html: buildPasswordResetEmailHtml({ name: user.name, resetUrl })
      });

      res.status(200).json({ success: true, message: 'Password reset email sent! Check your inbox.' });
    } catch (err) {
      console.error('Forgot password email error:', err.message);
      user.resetPasswordToken = undefined;
      user.resetPasswordExpire = undefined;
      await user.save({ validateBeforeSave: false });
      console.log('--- RESET LINK (Fallback log):', resetUrl);

      res.status(500).json({ success: false, message: 'Email could not be sent. Please check email configuration.' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const resetPassword = async (req, res) => {
  try {
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(req.params.resettoken)
      .digest('hex');

    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid token or token expired' });
    }

    user.password = req.body.password;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Password reset successful',
      ...(user.isVerified ? { token: generateUserToken(user._id) } : {})
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const updatePassword = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('+password');

    if (!(await user.comparePassword(req.body.currentPassword))) {
      return res.status(401).json({ success: false, message: 'Password incorrect' });
    }

    user.password = req.body.newPassword;
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Password updated successfully',
      token: generateUserToken(user._id)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const updateMarketingPreference = async (req, res) => {
  try {
    const marketingOptIn = Boolean(req.body.marketingOptIn);
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { marketingOptIn },
      { new: true }
    ).select('-password');

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    await Subscriber.findOneAndUpdate(
      { email: user.email },
      { email: user.email, name: user.name, isSubscribed: marketingOptIn, source: 'profile' },
      { upsert: true, new: true }
    ).catch(() => {});

    res.json({ success: true, marketingOptIn: user.marketingOptIn, user: formatUserPayload(user, false) });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password').populate('wishlist');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// ── Wishlist ──────────────────────────────────────────────────────────────────

const getWishlist = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).populate('wishlist');
    res.json({ success: true, wishlist: user.wishlist || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const addToWishlist = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $addToSet: { wishlist: req.params.productId } },
      { new: true }
    ).populate('wishlist');
    res.json({ success: true, message: 'Added to wishlist', wishlist: user.wishlist });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const removeFromWishlist = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $pull: { wishlist: req.params.productId } },
      { new: true }
    ).populate('wishlist');
    res.json({ success: true, message: 'Removed from wishlist', wishlist: user.wishlist });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// ── Server-Synced Cart & Recently Viewed ──────────────────────────────────────

const serializeServerCart = (cartEntries = []) =>
  cartEntries
    .filter((entry) => entry?.product)
    .map((entry) => {
      const p = entry.product.toObject ? entry.product.toObject() : entry.product;
      return {
        ...p,
        quantity: entry.quantity || 1,
        selectedSize: entry.selectedSize || '',
        selectedColor: entry.selectedColor || ''
      };
    });

const getServerCart = async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .select('cart cartUpdatedAt appliedCoupon')
      .populate({
        path: 'cart.product',
        select: 'name slug price discountPrice discountExpires sizePrices images stock category fabricType colors'
      });

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    res.json({
      success: true,
      cartItems: serializeServerCart(user.cart),
      cartUpdatedAt: user.cartUpdatedAt || null,
      appliedCoupon: user.appliedCoupon?.code ? user.appliedCoupon : null
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const syncServerCart = async (req, res) => {
  try {
    const incomingItems = Array.isArray(req.body?.cartItems) ? req.body.cartItems : [];
    const incomingCoupon = req.body?.appliedCoupon;

    const candidateIds = Array.from(new Set(
      incomingItems.map((item) => String(item?._id || item?.product || '')).filter((id) => /^[0-9a-fA-F]{24}$/.test(id))
    ));

    const validProducts = await Product.find({ _id: { $in: candidateIds }, isActive: true }).select('_id').lean();
    const validIdSet = new Set(validProducts.map((p) => String(p._id)));

    const sanitizedCart = incomingItems
      .map((item) => {
        const productId = String(item?._id || item?.product || '');
        if (!validIdSet.has(productId)) return null;
        return {
          product: productId,
          quantity: Math.max(1, Number(item.quantity || 1)),
          selectedSize: String(item.selectedSize || ''),
          selectedColor: String(item.selectedColor || '')
        };
      })
      .filter(Boolean);

    const updateDoc = {
      cart: sanitizedCart,
      cartUpdatedAt: new Date()
    };

    if (incomingCoupon !== undefined) {
      updateDoc.appliedCoupon = incomingCoupon && incomingCoupon.code
        ? { code: String(incomingCoupon.code).toUpperCase(), discountPercent: Number(incomingCoupon.discountPercent || 0) }
        : { code: '', discountPercent: 0 };
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updateDoc },
      { new: true }
    )
      .select('cart cartUpdatedAt appliedCoupon')
      .populate({
        path: 'cart.product',
        select: 'name slug price discountPrice discountExpires sizePrices images stock category fabricType colors'
      });

    res.json({
      success: true,
      cartItems: serializeServerCart(user?.cart || []),
      cartUpdatedAt: user?.cartUpdatedAt || null,
      appliedCoupon: user?.appliedCoupon?.code ? user.appliedCoupon : null
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const getServerRecentlyViewed = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('recentlyViewed').lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({
      success: true,
      recentlyViewed: (user.recentlyViewed || []).map((id) => String(id))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const pushServerRecentlyViewed = async (req, res) => {
  try {
    const productId = String(req.body?.productId || '').trim();
    if (!/^[0-9a-fA-F]{24}$/.test(productId)) {
      return res.status(400).json({ success: false, message: 'Valid productId required' });
    }

    const user = await User.findById(req.user.id).select('recentlyViewed');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const existing = (user.recentlyViewed || []).map((id) => String(id));
    const next = [productId, ...existing.filter((id) => id !== productId)].slice(0, 15);
    user.recentlyViewed = next;
    await user.save({ validateBeforeSave: false });

    res.json({ success: true, recentlyViewed: next });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const heartbeatUser = async (req, res) => {
  try {
    await User.updateOne({ _id: req.user.id }, { $set: { lastSeen: new Date() } });
    res.json({ success: true, lastSeen: new Date() });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ── Admin: User Management ────────────────────────────────────────────────────

const ONLINE_WINDOW_MS = 8000;

const getAllUsers = async (req, res) => {
  try {
    const serverNow = new Date();
    const serverNowMs = serverNow.getTime();
    const rawUsers = await User.find().select('-password').sort('-createdAt').lean();
    const users = rawUsers.map((u) => {
      const isBlocked = Boolean(u.isBlocked || u.isActive === false);
      const lastSeenMs = u.lastSeen ? new Date(u.lastSeen).getTime() : 0;
      const isLiveOnline = !isBlocked && lastSeenMs > 0 && (serverNowMs - lastSeenMs <= ONLINE_WINDOW_MS);
      return {
        ...u,
        isLiveOnline
      };
    });
    res.json({ success: true, count: users.length, serverNow, users });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const updateUserStatus = async (req, res) => {
  try {
    const { isBlocked, isActive, isVerified, marketingOptIn } = req.body;
    const updateData = {};
    if (typeof isBlocked === 'boolean') {
      updateData.isBlocked = isBlocked;
      updateData.isActive = !isBlocked;
    } else if (typeof isActive === 'boolean') {
      updateData.isActive = isActive;
      updateData.isBlocked = !isActive;
    }
    if (typeof isVerified === 'boolean') updateData.isVerified = isVerified;
    if (typeof marketingOptIn === 'boolean') updateData.marketingOptIn = marketingOptIn;

    const user = await User.findByIdAndUpdate(req.params.id, updateData, { new: true }).select('-password');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, message: 'User updated', user });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

const deleteUserByAdmin = async (req, res) => {
  try {
    const deleted = await User.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, message: `User ${deleted.email} deleted permanently.` });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

module.exports = {
  registerUser,
  verifyEmail,
  resendVerificationEmail,
  loginUser,
  getProfile,
  forgotPassword,
  resetPassword,
  updatePassword,
  updateMarketingPreference,
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  getServerCart,
  syncServerCart,
  getServerRecentlyViewed,
  pushServerRecentlyViewed,
  heartbeatUser,
  getAllUsers,
  updateUserRole: updateUserStatus,
  updateUserStatus,
  deleteUserByAdmin
};
