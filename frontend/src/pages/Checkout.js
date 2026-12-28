// ── CHECKOUT PAGE ─────────────────────────────────────────────────────────────
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { loadStripe } from '@stripe/stripe-js';
import { Elements } from '@stripe/react-stripe-js';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { createOrder, createPayfastSession, validateCoupon } from '../services/api';
import { getEffectivePrice } from '../utils/pricing';
import { getProductImage } from '../utils/productImage';
import { getStoredMarketingSource } from '../utils/attribution';
import { getBehaviorSessionId, trackCheckoutEvent } from '../utils/behaviorTracker';

const stripePromise = loadStripe(process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder')
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to load Stripe.js', err);
    return null;
  });

const DELIVERY_CHARGE = 250;

const PAKISTAN_STATES = [
  'Punjab',
  'Sindh',
  'Khyber Pakhtunkhwa',
  'Balochistan',
  'Islamabad Capital Territory',
  'Gilgit-Baltistan',
  'Azad Jammu and Kashmir'
];

const PAKISTAN_CITIES = {
  Punjab: ['Lahore', 'Faisalabad', 'Rawalpindi', 'Multan', 'Gujranwala', 'Sialkot', 'Sargodha', 'Bahawalpur'],
  Sindh: ['Karachi', 'Hyderabad', 'Sukkur', 'Larkana', 'Nawabshah', 'Mirpur Khas'],
  'Khyber Pakhtunkhwa': ['Peshawar', 'Mardan', 'Abbottabad', 'Swat', 'Kohat'],
  Balochistan: ['Quetta', 'Gwadar', 'Khuzdar', 'Turbat'],
  'Islamabad Capital Territory': ['Islamabad'],
  'Gilgit-Baltistan': ['Gilgit', 'Skardu', 'Hunza'],
  'Azad Jammu and Kashmir': ['Muzaffarabad', 'Mirpur', 'Kotli']
};

const extractPkLocalDigits = (raw = '') => {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(4);
  else if (digits.startsWith('92')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
};

const CheckoutForm = () => {
  const { cartItems, totalPrice, clearCart, appliedCoupon: coupon, applyCoupon, clearCoupon, refreshCartPrices } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [submitMessage, setSubmitMessage] = useState({ type: '', text: '' });
  const [formData, setFormData] = useState({
    fullName: user?.name || '',
    email: user?.email || '',
    phone: extractPkLocalDigits(user?.phone || ''),
    street: user?.address?.street || '',
    state: user?.address?.state || '',
    city: user?.address?.city || '',
    pincode: user?.address?.pincode || '',
    whatsappOptIn: true,
    paymentMethod: 'COD',
    notes: ''
  });
  const [cardError, setCardError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [couponStatus, setCouponStatus] = useState({ error: '', busy: false });

  useEffect(() => {
    if (!user) return;
    setFormData((prev) => ({
      ...prev,
      fullName: prev.fullName || user.name || '',
      email: prev.email || user.email || '',
      phone: prev.phone || extractPkLocalDigits(user.phone || '')
    }));
  }, [user]);

  const handleApplyCouponCode = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponStatus({ error: '', busy: true });
    try {
      const res = await validateCoupon(code);
      if (res.data?.success && res.data?.coupon) {
        applyCoupon(res.data.coupon);
        setCouponInput('');
        setCouponStatus({ error: '', busy: false });
      }
    } catch (err) {
      setCouponStatus({ error: err.response?.data?.message || 'Invalid coupon code', busy: false });
    }
  };

  const discountAmount = coupon ? Math.round((totalPrice * coupon.discountPercent) / 100) : 0;
  const discountedSubtotal = Math.max(0, totalPrice - discountAmount);
  const payableTotal = discountedSubtotal + DELIVERY_CHARGE;
  const cityOptions = PAKISTAN_CITIES[formData.state] || [];

  useEffect(() => {
    refreshCartPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    trackCheckoutEvent({
      step: 'checkout_start',
      metadata: {
        cartItems: cartItems.length,
        total: payableTotal
      }
    });

    if (cartItems.length === 0) {
      navigate('/cart');
    }
  }, [cartItems.length, navigate, payableTotal]);

  useEffect(() => {
    if (!formData.paymentMethod) return;
    trackCheckoutEvent({
      step: 'checkout_payment_selected',
      metadata: { paymentMethod: formData.paymentMethod }
    });
  }, [formData.paymentMethod]);

  if (cartItems.length === 0) {
    return null;
  }

  const handleChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value });

  const handlePhoneChange = (e) => {
    setFormData((prev) => ({ ...prev, phone: extractPkLocalDigits(e.target.value) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setCardError('');
    setSubmitMessage({ type: '', text: '' });

    const trimmedEmail = String(formData.email || '').trim().toLowerCase();
    if (!trimmedEmail || !/^\S+@\S+\.\S+$/.test(trimmedEmail)) {
      setSubmitMessage({ type: 'error', text: 'Please enter a valid email address so we can send your order receipt.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const pkLocalDigits = extractPkLocalDigits(formData.phone);
    if (!/^3\d{9}$/.test(pkLocalDigits)) {
      setSubmitMessage({ type: 'error', text: 'Please enter a valid Pakistani mobile number (e.g. +92 3001234567).' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const fullPkPhone = `+92${pkLocalDigits}`;

    setLoading(true);

    const orderPayload = {
      items: cartItems.map((item) => ({
        product: item._id,
        name: item.name,
        price: getEffectivePrice(item),
        quantity: item.quantity,
        size: item.selectedSize,
        color: item.selectedColor
      })),
      totalAmount: payableTotal,
      customerEmail: trimmedEmail,
      couponCode: coupon ? coupon.code : null,
      discountPercent: coupon ? coupon.discountPercent : 0,
      shippingAddress: {
        fullName: formData.fullName.trim(),
        email: trimmedEmail,
        street: formData.street.trim(),
        city: formData.city,
        state: formData.state,
        pincode: formData.pincode.trim(),
        phone: fullPkPhone
      },
      whatsappOptIn: formData.whatsappOptIn,
      paymentMethod: formData.paymentMethod,
      marketingSource: getStoredMarketingSource(),
      checkoutSessionId: getBehaviorSessionId(),
      notes: `${formData.notes || ''}${coupon ? `\nCoupon Applied: ${coupon.code} (${coupon.discountPercent}% off)` : ''}`.trim()
    };

    try {
      trackCheckoutEvent({
        step: 'checkout_shipping_filled',
        metadata: {
          city: formData.city,
          state: formData.state
        }
      });
      trackCheckoutEvent({
        step: 'checkout_submit_attempt',
        metadata: {
          paymentMethod: formData.paymentMethod,
          total: payableTotal
        }
      });

      if (formData.paymentMethod === 'Card') {
        const payfastRes = await createPayfastSession({ orderPayload });
        if (payfastRes.data.success) {
          trackCheckoutEvent({
            step: 'checkout_payment_success',
            metadata: { paymentMethod: 'Card' }
          });
          clearCart();
          setLoading(false);
          window.location.href = payfastRes.data.redirectUrl;
          return;
        } else {
          setCardError(payfastRes.data.message || 'Online payment initialization failed.');
          setLoading(false);
          return;
        }
      }

      const res = await createOrder(orderPayload);
      if (res.data.success) {
        const placedOrder = res.data.order;
        trackCheckoutEvent({
          step: 'checkout_order_success',
          metadata: {
            orderId: placedOrder._id,
            total: placedOrder.totalAmount,
            paymentMethod: placedOrder.paymentMethod
          }
        });
        clearCart();
        setSubmitMessage({
          type: 'success',
          text: `Order placed successfully! Order ID: #${placedOrder._id.slice(-8)}`
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(() => {
          navigate('/thank-you', {
            state: {
              order: placedOrder,
              orderId: placedOrder._id,
              shortOrderId: placedOrder._id.slice(-8),
              totalAmount: placedOrder.totalAmount,
              paymentMethod: placedOrder.paymentMethod,
              paymentStatus: placedOrder.paymentStatus,
              orderStatus: placedOrder.orderStatus,
              customerName: formData.fullName,
              customerEmail: trimmedEmail,
              shippingAddress: placedOrder.shippingAddress,
              items: placedOrder.items,
              createdAt: placedOrder.createdAt,
              coupon
            }
          });
        }, 550);
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Order failed. Please try again.';
      trackCheckoutEvent({ step: 'checkout_payment_failed', metadata: { reason: msg } });
      setSubmitMessage({ type: 'error', text: msg });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.container} className="responsive-container">
        {/* Top Checkout Header + Stepper */}
        <div style={styles.topHeader}>
          <div>
            <Link to="/cart" style={styles.backLink}>← Back to Cart</Link>
            <h1 style={styles.title}>Secure Checkout</h1>
            <p style={styles.subtitle}>
              Fast guest or member checkout — enter your email & delivery details to place your order.
            </p>
          </div>

          <div style={styles.stepper}>
            <span style={styles.stepDone}>✓ 1. Cart</span>
            <span style={styles.stepSep}>›</span>
            <span style={styles.stepActive}>2. Contact & Shipping</span>
            <span style={styles.stepSep}>›</span>
            <span style={styles.stepActive}>3. Payment</span>
            <span style={styles.stepSep}>›</span>
            <span style={styles.stepPending}>4. Done</span>
          </div>
        </div>

        {/* Express Guest / Optional Sign-in Banner */}
        {!user && (
          <div style={styles.guestNoticeBar}>
            <div>
              <strong>Checking out as Guest</strong> — No sign-in required. Just enter your email below for order confirmation.
            </div>
            <Link to="/login?redirect=/checkout" style={styles.signInLink}>
              Already have an account? Sign in →
            </Link>
          </div>
        )}

        {submitMessage.text && (
          <div style={{ ...styles.notice, ...(submitMessage.type === 'error' ? styles.noticeError : styles.noticeSuccess) }}>
            {submitMessage.text}
          </div>
        )}

        <div style={styles.layout} className="checkout-grid-layout">
          {/* Left — Structured E-Commerce Form */}
          <form onSubmit={handleSubmit} style={styles.leftCol}>
            {/* Card 1: Contact Information */}
            <div style={styles.card} className="responsive-card-form">
              <div style={styles.cardHeadingRow}>
                <span style={styles.stepBadge}>1</span>
                <div>
                  <h2 style={styles.sectionTitle}>Contact Information</h2>
                  <p style={styles.sectionHint}>We send your order receipt & delivery alerts here.</p>
                </div>
              </div>

              <div style={styles.row} className="responsive-form-row">
                <div style={styles.formGroup}>
                  <label style={styles.label}>Email Address *</label>
                  <input
                    type="email"
                    name="email"
                    value={formData.email}
                    onChange={handleChange}
                    required
                    placeholder="you@example.com"
                    autoComplete="email"
                    style={styles.input}
                  />
                </div>
                <div style={styles.formGroup}>
                  <label style={styles.label}>Phone / WhatsApp Number (Pakistan) *</label>
                  <div style={{ display: 'flex', alignItems: 'stretch', width: '100%' }}>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '0 12px',
                      backgroundColor: '#f3ede3',
                      border: '1px solid #d9c9b7',
                      borderRight: 'none',
                      borderRadius: '10px 0 0 10px',
                      fontSize: '14px',
                      fontWeight: 700,
                      color: '#1b2b2f',
                      whiteSpace: 'nowrap'
                    }}>
                      🇵🇰 +92
                    </span>
                    <input
                      type="tel"
                      name="phone"
                      inputMode="numeric"
                      value={formData.phone}
                      onChange={handlePhoneChange}
                      required
                      maxLength={14}
                      placeholder="3001234567"
                      autoComplete="tel-national"
                      style={{ ...styles.input, borderRadius: '0 10px 10px 0', flex: 1 }}
                    />
                  </div>
                  <span style={{ display: 'block', fontSize: '11.5px', color: '#7a6c5f', marginTop: '4px' }}>
                    Pakistani mobile number only (10 digits after +92, e.g. 3001234567)
                  </span>
                </div>
              </div>

              <label style={styles.whatsappBox}>
                <input
                  type="checkbox"
                  name="whatsappOptIn"
                  checked={formData.whatsappOptIn}
                  onChange={(e) => setFormData({ ...formData, whatsappOptIn: e.target.checked })}
                  style={{ width: '17px', height: '17px', accentColor: '#0e7a6d', cursor: 'pointer' }}
                />
                <span>
                  <strong style={{ color: '#0e5a47' }}>📱 Send me WhatsApp order confirmation & dispatch updates</strong>
                  <span style={{ display: 'block', fontSize: '12px', color: '#5c6b66' }}>
                    Instant order confirmation & tracking alerts directly on your WhatsApp number.
                  </span>
                </span>
              </label>
            </div>

            {/* Card 2: Shipping Address */}
            <div style={styles.card} className="responsive-card-form">
              <div style={styles.cardHeadingRow}>
                <span style={styles.stepBadge}>2</span>
                <div>
                  <h2 style={styles.sectionTitle}>Shipping Address</h2>
                  <p style={styles.sectionHint}>Nationwide delivery across Pakistan in 2–5 business days.</p>
                </div>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>Full Name *</label>
                <input
                  type="text"
                  name="fullName"
                  value={formData.fullName}
                  onChange={handleChange}
                  required
                  placeholder="Recipient's full name"
                  autoComplete="name"
                  style={styles.input}
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>Street Address / House & Sector *</label>
                <input
                  type="text"
                  name="street"
                  value={formData.street}
                  onChange={handleChange}
                  required
                  placeholder="House #, Street, Block / Sector, Near Landmark"
                  autoComplete="street-address"
                  style={styles.input}
                />
              </div>

              <div style={styles.row} className="responsive-form-row">
                <div style={styles.formGroup}>
                  <label style={styles.label}>Province / Region *</label>
                  <select
                    name="state"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value, city: '' })}
                    required
                    style={styles.input}
                  >
                    <option value="">Select Province</option>
                    {PAKISTAN_STATES.map((state) => <option key={state} value={state}>{state}</option>)}
                  </select>
                </div>
                <div style={styles.formGroup}>
                  <label style={styles.label}>City *</label>
                  <select
                    name="city"
                    value={formData.city}
                    onChange={handleChange}
                    required
                    style={styles.input}
                    disabled={!formData.state}
                  >
                    <option value="">{formData.state ? 'Select City' : 'Select Province First'}</option>
                    {cityOptions.map((city) => <option key={city} value={city}>{city}</option>)}
                  </select>
                </div>
              </div>

              <div style={styles.row} className="responsive-form-row">
                <div style={styles.formGroup}>
                  <label style={styles.label}>Postal / Pincode *</label>
                  <input
                    type="text"
                    name="pincode"
                    value={formData.pincode}
                    onChange={handleChange}
                    required
                    placeholder="e.g. 54000"
                    autoComplete="postal-code"
                    style={styles.input}
                  />
                </div>
                <div style={styles.formGroup}>
                  <label style={styles.label}>Delivery Notes (Optional)</label>
                  <input
                    type="text"
                    name="notes"
                    value={formData.notes}
                    onChange={handleChange}
                    placeholder="Call before arrival, gate instructions..."
                    style={styles.input}
                  />
                </div>
              </div>
            </div>

            {/* Card 3: Payment Method */}
            <div style={styles.card} className="responsive-card-form">
              <div style={styles.cardHeadingRow}>
                <span style={styles.stepBadge}>3</span>
                <div>
                  <h2 style={styles.sectionTitle}>Payment Method</h2>
                  <p style={styles.sectionHint}>Choose your preferred payment option.</p>
                </div>
              </div>

              <div style={styles.paymentOptions} className="responsive-form-row">
                <label style={{ ...styles.radioCard, ...(formData.paymentMethod === 'COD' ? styles.radioActive : {}) }}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="COD"
                    checked={formData.paymentMethod === 'COD'}
                    onChange={handleChange}
                    style={{ accentColor: '#0e7a6d' }}
                  />
                  <div>
                    <div style={styles.radioTitle}>💵 Cash on Delivery (COD)</div>
                    <div style={styles.radioSub}>Pay in cash when your parcel arrives at your doorstep.</div>
                  </div>
                </label>

                <label style={{ ...styles.radioCard, ...(formData.paymentMethod === 'Card' ? styles.radioActive : {}) }}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="Card"
                    checked={formData.paymentMethod === 'Card'}
                    onChange={handleChange}
                    style={{ accentColor: '#0e7a6d' }}
                  />
                  <div>
                    <div style={styles.radioTitle}>💳 Pay Online (Card / Easypaisa / JazzCash)</div>
                    <div style={styles.radioSub}>Encrypted checkout via Visa, Mastercard or mobile wallet.</div>
                  </div>
                </label>
              </div>

              {formData.paymentMethod === 'Card' && (
                <div style={styles.gatewayNotice}>
                  <p style={{ margin: 0, fontSize: '13.5px', color: '#0f4c45', fontWeight: 700 }}>
                    🔒 Secure Redirection to Payment Portal
                  </p>
                  <p style={{ margin: '6px 0 0', fontSize: '12.5px', color: '#53625e', lineHeight: 1.5 }}>
                    After clicking Complete Order, you will be securely redirected to authorize your Credit/Debit Card, Easypaisa, or JazzCash payment.
                  </p>
                  {cardError && <p style={styles.cardError}>{cardError}</p>}
                </div>
              )}

              <button type="submit" style={styles.submitBtn} disabled={loading}>
                {loading
                  ? '⏳ Processing Your Order...'
                  : formData.paymentMethod === 'Card'
                    ? `💳 Proceed to Pay Rs. ${payableTotal.toLocaleString()}`
                    : `🔒 Complete Order — Rs. ${payableTotal.toLocaleString()}`}
              </button>
            </div>
          </form>

          {/* Right — Sticky Order Summary */}
          <aside style={styles.summary} className="checkout-summary-box">
            <div style={styles.summaryHeader}>
              <h2 style={{ ...styles.sectionTitle, margin: 0 }}>Order Summary</h2>
              <span style={styles.itemCountPill}>
                {cartItems.reduce((acc, item) => acc + item.quantity, 0)} item{cartItems.reduce((acc, item) => acc + item.quantity, 0) !== 1 ? 's' : ''}
              </span>
            </div>

            <div style={styles.summaryItemsList}>
              {cartItems.map((item) => {
                const thumb = getProductImage(item);
                const unitPrice = getEffectivePrice(item);
                return (
                  <div key={`${item._id}-${item.selectedSize}-${item.selectedColor}`} style={styles.summaryItem}>
                    <div style={styles.thumbWrap}>
                      {thumb ? (
                        <img src={thumb} alt={item.name} style={styles.thumbImg} />
                      ) : (
                        <span style={{ fontSize: '22px' }}>🛏️</span>
                      )}
                      <span style={styles.qtyBadge}>{item.quantity}</span>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={styles.itemName}>{item.name}</p>
                      <p style={styles.itemMeta}>
                        {item.selectedColor && `${item.selectedColor} • `}
                        {item.selectedSize || 'Standard'}
                      </p>
                    </div>
                    <p style={styles.itemPrice}>Rs. {(unitPrice * item.quantity).toLocaleString()}</p>
                  </div>
                );
              })}
            </div>

            <hr style={styles.divider} />

            {/* Promo Code Box */}
            {!coupon ? (
              <div style={{ margin: '10px 0 14px' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="Promo code (e.g. SAVE10)"
                    style={{ ...styles.input, flex: 1, padding: '9px 11px', fontSize: '13px' }}
                  />
                  <button
                    type="button"
                    onClick={handleApplyCouponCode}
                    disabled={couponStatus.busy}
                    style={styles.applyCouponBtn}
                  >
                    {couponStatus.busy ? '...' : 'Apply'}
                  </button>
                </div>
                {couponStatus.error && <div style={{ color: '#c0392b', fontSize: '12px', marginTop: '5px' }}>{couponStatus.error}</div>}
              </div>
            ) : (
              <div style={styles.appliedCouponBar}>
                <span>🏷️ <b>{coupon.code}</b> ({coupon.discountPercent}% off applied)</span>
                <button type="button" style={styles.removeCouponBtn} onClick={clearCoupon}>✕</button>
              </div>
            )}

            <div style={styles.totalsBlock}>
              <div style={styles.totalRow}>
                <span>Subtotal</span>
                <span>Rs. {totalPrice.toLocaleString()}</span>
              </div>
              {coupon && (
                <div style={{ ...styles.totalRow, color: '#0e7a6d', fontWeight: 600 }}>
                  <span>Discount ({coupon.code})</span>
                  <span>- Rs. {discountAmount.toLocaleString()}</span>
                </div>
              )}
              <div style={styles.totalRow}>
                <span>Delivery Charges</span>
                <span>Rs. {DELIVERY_CHARGE}</span>
              </div>
              <div style={styles.totalRow}>
                <span>Tax</span>
                <span>Included</span>
              </div>
            </div>

            <hr style={styles.divider} />

            <div style={styles.grandTotalRow}>
              <span>Total Payable</span>
              <span style={styles.grandTotalPrice}>Rs. {payableTotal.toLocaleString()}</span>
            </div>

            {/* Trust Guarantees */}
            <div style={styles.trustGrid}>
              <div>🔒 Encrypted & Secure</div>
              <div>🚚 2–5 Day Delivery</div>
              <div>↩️ 7-Day Easy Returns</div>
              <div>📞 +92 327 6354709</div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};

const Checkout = () => (
  <Elements stripe={stripePromise}>
    <CheckoutForm />
  </Elements>
);

const styles = {
  page: {
    minHeight: '100vh',
    background: 'radial-gradient(circle at top left, #fffdf8 0%, #f6efe4 55%, #efe3d2 100%)',
    padding: '28px 16px 60px'
  },
  container: {
    maxWidth: '1220px',
    margin: '0 auto'
  },
  topHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    flexWrap: 'wrap',
    gap: '16px',
    marginBottom: '20px'
  },
  backLink: {
    display: 'inline-block',
    color: '#0e7a6d',
    fontWeight: 700,
    fontSize: '13.5px',
    textDecoration: 'none',
    marginBottom: '6px'
  },
  title: {
    margin: 0,
    fontFamily: 'Playfair Display, serif',
    fontSize: 'clamp(28px, 4vw, 38px)',
    color: '#1b2b2f'
  },
  subtitle: {
    margin: '4px 0 0',
    fontSize: '14px',
    color: '#63564b'
  },
  stepper: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '8px',
    backgroundColor: 'rgba(255,255,255,0.88)',
    border: '1px solid #e5d8c8',
    borderRadius: '999px',
    padding: '8px 16px',
    fontSize: '12.5px',
    fontWeight: 700
  },
  stepDone: { color: '#0e7a6d' },
  stepActive: { color: '#1b2b2f' },
  stepPending: { color: '#9c8f82' },
  stepSep: { color: '#c4b4a3' },
  guestNoticeBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px',
    padding: '12px 18px',
    borderRadius: '14px',
    backgroundColor: '#f2fbf8',
    border: '1px solid #bce4d8',
    color: '#16453e',
    fontSize: '13.5px',
    marginBottom: '20px'
  },
  signInLink: {
    color: '#0e7a6d',
    fontWeight: 700,
    textDecoration: 'none'
  },
  layout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 400px',
    gap: '26px',
    alignItems: 'start'
  },
  leftCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '20px'
  },
  card: {
    backgroundColor: '#fffdfa',
    padding: '26px 28px',
    borderRadius: '20px',
    border: '1px solid rgba(214, 190, 165, 0.55)',
    boxShadow: '0 14px 36px rgba(35, 26, 19, 0.06)'
  },
  cardHeadingRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    marginBottom: '18px'
  },
  stepBadge: {
    width: '30px',
    height: '30px',
    borderRadius: '50%',
    background: 'linear-gradient(135deg, #0e7a6d, #0a564d)',
    color: '#fff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 800,
    fontSize: '14px',
    flexShrink: 0
  },
  sectionTitle: {
    fontSize: '18px',
    color: '#1b2b2f',
    margin: 0,
    fontWeight: 700
  },
  sectionHint: {
    margin: '2px 0 0',
    fontSize: '12.5px',
    color: '#736559'
  },
  formGroup: {
    marginBottom: '14px'
  },
  label: {
    display: 'block',
    fontWeight: 700,
    color: '#473d36',
    marginBottom: '6px',
    fontSize: '13px'
  },
  input: {
    width: '100%',
    padding: '11px 13px',
    border: '1px solid #d9c9b7',
    borderRadius: '10px',
    fontSize: '14px',
    fontFamily: 'inherit',
    backgroundColor: '#fff',
    boxSizing: 'border-box',
    outline: 'none'
  },
  row: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '14px'
  },
  whatsappBox: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    padding: '12px 14px',
    borderRadius: '12px',
    backgroundColor: '#f3fbf9',
    border: '1px solid #c6e8de',
    fontSize: '13.5px',
    cursor: 'pointer',
    marginTop: '4px'
  },
  paymentOptions: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '12px',
    marginBottom: '16px'
  },
  radioCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    cursor: 'pointer',
    padding: '14px',
    border: '2px solid #e4d8ca',
    borderRadius: '14px',
    backgroundColor: '#fff',
    transition: 'all 0.2s ease'
  },
  radioActive: {
    border: '2px solid #0e7a6d',
    backgroundColor: '#f3fbf9'
  },
  radioTitle: {
    fontWeight: 700,
    fontSize: '14px',
    color: '#1b2b2f',
    marginBottom: '3px'
  },
  radioSub: {
    fontSize: '12px',
    color: '#6b5e53',
    lineHeight: 1.4
  },
  gatewayNotice: {
    border: '1px solid #c6e8de',
    borderRadius: '12px',
    padding: '14px',
    marginBottom: '14px',
    backgroundColor: '#f6fcfb'
  },
  cardError: {
    color: '#c0392b',
    fontSize: '13px',
    marginTop: '8px',
    fontWeight: 600
  },
  notice: {
    padding: '12px 16px',
    borderRadius: '12px',
    marginBottom: '18px',
    fontSize: '14px',
    fontWeight: 700
  },
  noticeSuccess: { backgroundColor: '#d8f3e5', color: '#0f5132', border: '1px solid #b5e4ce' },
  noticeError: { backgroundColor: '#fde8e8', color: '#842029', border: '1px solid #f5c2c7' },
  submitBtn: {
    width: '100%',
    background: 'linear-gradient(135deg, #0e7a6d, #0a564d)',
    color: 'white',
    border: 'none',
    padding: '15px 18px',
    borderRadius: '14px',
    fontSize: '16px',
    fontWeight: 800,
    cursor: 'pointer',
    marginTop: '6px',
    boxShadow: '0 14px 28px rgba(14, 122, 109, 0.24)'
  },
  summary: {
    backgroundColor: '#fffdfa',
    padding: '24px',
    borderRadius: '20px',
    border: '1px solid rgba(214, 190, 165, 0.55)',
    boxShadow: '0 16px 40px rgba(35, 26, 19, 0.08)',
    height: 'fit-content',
    position: 'sticky',
    top: '88px'
  },
  summaryHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '16px'
  },
  itemCountPill: {
    backgroundColor: '#f2ece3',
    color: '#4c3f34',
    padding: '4px 10px',
    borderRadius: '999px',
    fontSize: '12px',
    fontWeight: 700
  },
  summaryItemsList: {
    maxHeight: '300px',
    overflowY: 'auto',
    paddingRight: '4px'
  },
  summaryItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    marginBottom: '12px',
    paddingBottom: '12px',
    borderBottom: '1px solid #f1e8dc'
  },
  thumbWrap: {
    position: 'relative',
    width: '56px',
    height: '56px',
    borderRadius: '10px',
    backgroundColor: '#f5efe6',
    border: '1px solid #e6dacb',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    borderRadius: '10px'
  },
  qtyBadge: {
    position: 'absolute',
    top: '-7px',
    right: '-7px',
    minWidth: '20px',
    height: '20px',
    borderRadius: '999px',
    backgroundColor: '#1b2b2f',
    color: '#fff',
    fontSize: '11px',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 5px'
  },
  itemName: {
    fontWeight: 700,
    margin: '0 0 3px',
    fontSize: '13.5px',
    color: '#1b2b2f'
  },
  itemMeta: {
    margin: 0,
    fontSize: '12px',
    color: '#7a6c5f'
  },
  itemPrice: {
    fontWeight: 700,
    color: '#1b2b2f',
    fontSize: '14px',
    flexShrink: 0,
    margin: 0
  },
  divider: {
    margin: '14px 0',
    border: 'none',
    borderTop: '1px solid #efe6d9'
  },
  applyCouponBtn: {
    padding: '9px 16px',
    borderRadius: '10px',
    border: 'none',
    background: '#1b2b2f',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: '13px'
  },
  appliedCouponBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '9px 12px',
    borderRadius: '10px',
    backgroundColor: '#eefaf6',
    border: '1px solid #bde5d7',
    color: '#0e5a47',
    fontSize: '13px',
    marginBottom: '12px'
  },
  removeCouponBtn: {
    background: 'none',
    border: 'none',
    color: '#842029',
    fontWeight: 800,
    cursor: 'pointer',
    fontSize: '14px'
  },
  totalsBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '9px'
  },
  totalRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '14.5px',
    color: '#4e4238'
  },
  grandTotalRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontWeight: 800,
    fontSize: '19px',
    color: '#1b2b2f'
  },
  grandTotalPrice: {
    color: '#0e7a6d',
    fontSize: '21px'
  },
  trustGrid: {
    marginTop: '18px',
    paddingTop: '14px',
    borderTop: '1px dashed #e2d5c4',
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '8px',
    fontSize: '11.5px',
    color: '#63564b',
    fontWeight: 600
  }
};

export default Checkout;
