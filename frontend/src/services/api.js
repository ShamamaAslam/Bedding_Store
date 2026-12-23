import axios from 'axios';

export const getApiBaseUrl = () => {
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname;
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('172.')
    ) {
      return `http://${hostname}:5000/api`;
    }
  }

  const envUrl = process.env.REACT_APP_API_BASE_URL;
  if (envUrl && typeof envUrl === 'string') {
    return envUrl.replace(/\/$/, '');
  }

  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api`;
  }

  return 'http://localhost:5000/api';
};

const API = axios.create({ baseURL: getApiBaseUrl() });

API.interceptors.request.use((req) => {
  const stored = localStorage.getItem('user');

  if (stored) {
    try {
      const user = JSON.parse(stored);
      if (user?.token) {
        req.headers.Authorization = `Bearer ${user.token}`;
      }
    } catch {
      localStorage.removeItem('user');
    }
  }

  return req;
});

API.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      localStorage.removeItem('user');

      const path = window.location.pathname;
      const requiresAuth = path.startsWith('/profile') || path.startsWith('/wishlist');

      if (requiresAuth) {
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

// ── Auth ──────────────────────────────────────────────────
export const registerUser = (data) => API.post('/auth/register', data);
export const verifyEmailToken = (token) => API.post(`/auth/verify-email/${token}`);
export const resendVerification = (data) => API.post('/auth/resend-verification', data);
export const loginUser = (data) => API.post('/auth/login', data);
export const getProfile = () => API.get('/auth/profile');
export const forgotPassword = (data) => API.post('/auth/forgotpassword', data);
export const resetPassword = (token, data) => API.put(`/auth/resetpassword/${token}`, data);
export const updatePassword = (data) => API.put('/auth/updatepassword', data);
export const updateMarketingPreference = (data) => API.put('/auth/marketing-preference', data);

// ── Server-Synced Cart & Recently Viewed ──────────────────
export const getServerCart = () => API.get('/auth/cart');
export const syncServerCart = (data) => API.put('/auth/cart', data);
export const getServerRecentlyViewed = () => API.get('/auth/recently-viewed');
export const pushServerRecentlyViewed = (productId) => API.post('/auth/recently-viewed', { productId });
export const sendUserHeartbeat = () => API.post('/auth/heartbeat');

// ── Store Config & Coupons ────────────────────────────────
export const getStoreConfig = () => API.get('/store/config');
export const validateCoupon = (code) => API.post('/store/validate-coupon', { code });

// ── Wishlist ──────────────────────────────────────────────
export const getWishlist = () => API.get('/auth/wishlist');
export const addToWishlist = (productId) => API.post(`/auth/wishlist/${productId}`);
export const removeFromWishlist = (productId) => API.delete(`/auth/wishlist/${productId}`);

// ── Categories ────────────────────────────────────────────
export const getCategories = () => API.get('/categories');

// ── Products ──────────────────────────────────────────────
export const getProducts = (params) => API.get('/products', { params });
export const getProduct = (id) => API.get(`/products/${id}`);
export const createProductReview = (id, data) => API.post(`/products/${id}/reviews`, data);

// ── Orders ────────────────────────────────────────────────
export const createOrder = (data) => API.post('/orders', data);
export const getUserOrders = () => API.get('/orders/my-orders');
export const getOrderById = (id, guestToken) =>
  API.get(`/orders/${id}`, guestToken ? { params: { guestToken } } : undefined);
export const updateOrderShippingAddress = (id, data) => API.put(`/orders/${id}/shipping`, data);

// ── Payment ───────────────────────────────────────────────
export const createPaymentIntent = (data) => API.post('/payment/create-intent', data);
export const createPayfastSession = (data) => API.post('/payment/payfast/create-session', data);
export const verifyPayfastSession = (data) => API.post('/payment/payfast/verify', data);

// ── AI Assistant & Room Stylist ───────────────────────────
export const assistantChat = (data) => API.post('/assistant/chat', data);
export const assistantSuggest = (q) => API.get('/assistant/suggest', { params: { q } });
export const getRoomStylistConfig = () => API.get('/room-stylist/config');
export const analyzeRoomPhoto = (formData) =>
  API.post('/room-stylist/analyze', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 90000
  });

// ── Analytics ──────────────────────────────────────────────
export const getPersonalizedRecommendations = (params) => API.get('/analytics/recommendations', { params });
export const logAnalyticsEvent = (data) => API.post('/analytics/events', data);

// ── Contact & Marketing ───────────────────────────────────
export const sendContactForm = (data) => API.post('/contact', data);
export const subscribeNewsletter = (data) => API.post('/marketing/subscribe', data);
