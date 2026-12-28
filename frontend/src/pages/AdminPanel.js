import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAdminAuth } from '../context/AdminAuthContext';
import { getProductImage, makeAbsoluteUrl } from '../utils/productImage';
import { clearStoreSale, getStoreSalePercent, hydrateStoreSaleFromServer, setStoreSalePercent } from '../utils/pricing';
import { getStoreConfig } from '../services/api';
import {
  getProducts, createProduct, updateProduct, deleteProduct,
  getCategories, createCategory, updateCategory, deleteCategory,
  getAllOrders, updateOrderStatus,
  getAllUsers, updateUserStatus, deleteUserByAdmin,
  changeAdminPassword,
  assistantSeo,
  getAnalytics,
  getMarketingAudience,
  sendMarketingCampaign,
  getEmailStatus,
  sendTestEmail,
  getAdminRoomStylistConfig,
  updateAdminRoomStylistConfig,
  updateAdminStoreSale,
  getAdminCoupons,
  saveAdminCoupon,
  deleteAdminCoupon,
  getAdminStorageStats,
  migrateAdminUploads,
  getAdminTickets,
  updateAdminTicket,
  replyAdminTicketWhatsapp,
  resumeAdminTicketBot,
  deleteAdminTicket
} from '../services/adminApi';

// ── Helpers ───────────────────────────────────────────────────────────────────
const getCatIcon = (name = '') => {
  const icons = { Bedsheets: '🛏️', Blankets: '🧣', Curtains: '🪟', 'Pillow Covers': '🛋️', 'Sofa Covers': '🪑', Fabrics: '🧵' };
  return icons[name] || '🛍️';
};

const ORDER_STATUSES = ['Processing', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled'];
const FABRIC_TYPE_PRESETS = ['Cotton', 'Silk', 'Linen', 'Polyester', 'Wool', 'Blend', 'Other'];
const SHADE_PRESETS = ['light', 'dark'];

const statusColor = { Processing: '#f0ad4e', Confirmed: '#5bc0de', Shipped: '#9b59b6', Delivered: '#2ecc71', Cancelled: '#e74c3c' };

const normalizeColorName = (value = '') => value.trim().replace(/\s+/g, ' ');

const toExistingImageEntries = (images = [], fallbackAlt = 'Product image') => {
  if (!Array.isArray(images)) return [];

  return images
    .map((image) => {
      if (!image || typeof image !== 'object') return null;
      const url = typeof image.url === 'string' ? image.url.trim() : '';
      if (!url) return null;

      return {
        url,
        alt: (typeof image.alt === 'string' && image.alt.trim()) ? image.alt.trim() : fallbackAlt,
        color: (typeof image.color === 'string') ? image.color.trim() : ''
      };
    })
    .filter(Boolean);
};

const createSelectedImageItem = (file, color = '') => ({
  id: `${Date.now()}-${Math.round(Math.random() * 1e9)}`,
  file,
  color,
  previewUrl: URL.createObjectURL(file)
});

const reorderItems = (items, fromIndex, toIndex) => {
  if (!Array.isArray(items)) return [];
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return items;
  }

  const cloned = [...items];
  const [moved] = cloned.splice(fromIndex, 1);
  cloned.splice(toIndex, 0, moved);
  return cloned;
};

const getApiErrorText = (err) => (
  err?.response?.data?.error
  || err?.response?.data?.message
  || err?.message
  || 'Request failed'
);

const normalizePercent = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(90, Math.max(0, Math.round(parsed)));
};

const discountedPrice = (price, percent) => {
  const base = Number(price || 0);
  const pct = normalizePercent(percent);
  return Math.max(0, Math.round(base - (base * pct) / 100));
};

// ── Empty product form ────────────────────────────────────────────────────────
const createEmptyProduct = () => ({
  name: '', description: '', price: '', discountPrice: '',
  stock: '', fabricType: 'Cotton', category: '',
  costPrice: '', shippingCost: '', marketingCost: '',
  supplierName: '', supplierAvgDeliveryDays: '', supplierQualityScore: '',
  shadeCategories: [],
  sizes: '',
  // SEO
  slug: '', metaTitle: '', metaDescription: '', metaKeywords: ''
});

const normalizeSizeName = (value = '') => value.trim().replace(/\s+/g, ' ');

const parseSizeNames = (value = '') => (
  String(value)
    .split(',')
    .map(normalizeSizeName)
    .filter(Boolean)
);

const buildSizePriceDraft = (product) => {
  const sizeNames = Array.isArray(product?.sizes) && product.sizes.length > 0
    ? product.sizes.map(normalizeSizeName).filter(Boolean)
    : parseSizeNames(product?.sizes || '');
  const priceMap = new Map(
    (Array.isArray(product?.sizePrices) ? product.sizePrices : [])
      .map((entry) => [normalizeSizeName(entry?.size), entry?.price])
      .filter(([size]) => Boolean(size))
  );

  return sizeNames.map((size) => ({
    size,
    price: priceMap.has(size) && priceMap.get(size) !== undefined && priceMap.get(size) !== null
      ? String(priceMap.get(size))
      : ''
  }));
};

const buildProductDraft = (product, { duplicate = false } = {}) => {
  const baseName = product?.name || '';
  const nextName = duplicate && baseName ? `${baseName} (Copy)` : baseName;

  return {
    name: nextName,
    description: product?.description || '',
    price: product?.price || '',
    discountPrice: product?.discountPrice || '',
    stock: product?.stock || '',
    fabricType: product?.fabricType || 'Cotton',
    costPrice: product?.costPrice || '',
    shippingCost: product?.shippingCost || '',
    marketingCost: product?.marketingCost || '',
    supplierName: product?.supplier?.name || '',
    supplierAvgDeliveryDays: product?.supplier?.avgDeliveryDays || '',
    supplierQualityScore: product?.supplier?.qualityScore || '',
    category: product?.category?._id || '',
    shadeCategories: Array.isArray(product?.shadeCategories) ? product.shadeCategories : [],
    sizes: product?.sizes?.join(', ') || '',
    slug: duplicate ? '' : (product?.slug || ''),
    metaTitle: duplicate ? '' : (product?.metaTitle || ''),
    metaDescription: duplicate ? '' : (product?.metaDescription || ''),
    metaKeywords: duplicate ? '' : (product?.metaKeywords?.join(', ') || '')
  };
};

// ═════════════════════════════════════════════════════════════════════════════
const AdminPanel = () => {
  const { admin, logoutAdmin, updateAdminToken } = useAdminAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState('products');
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [orders, setOrders] = useState([]);
  const [users, setUsers] = useState([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);

  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [productForm, setProductForm] = useState(createEmptyProduct());
  const [sizePrices, setSizePrices] = useState([]);
  const [colorVariants, setColorVariants] = useState([]);
  const [newColorName, setNewColorName] = useState('');
  const [selectedImages, setSelectedImages] = useState([]);
  const [existingImages, setExistingImages] = useState([]);
  const [fileInputVersion, setFileInputVersion] = useState(0);
  const [customFabricType, setCustomFabricType] = useState('');
  const [dragState, setDragState] = useState({ list: '', index: -1 });
  const [storeSalePercent, setStoreSalePercentState] = useState(() => getStoreSalePercent());
  const [discountDialog, setDiscountDialog] = useState({ open: false, mode: 'apply' });
  const [discountScope, setDiscountScope] = useState('all');
  const [selectedDiscountProductIds, setSelectedDiscountProductIds] = useState([]);
  const [discountBusy, setDiscountBusy] = useState(false);
  const [discountDurationType, setDiscountDurationType] = useState('indefinite'); // 'indefinite' | 'limited'
  const [discountDurationDays, setDiscountDurationDays] = useState(0);
  const [discountDurationHours, setDiscountDurationHours] = useState(0);
  const [productSearchTerm, setProductSearchTerm] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('all');
  const [productShadeFilter, setProductShadeFilter] = useState('all');
  const [productStockFilter, setProductStockFilter] = useState('all');
  const [seoSuggestions, setSeoSuggestions] = useState(null);
  const [seoLoading, setSeoLoading] = useState(false);
  const [analyticsData, setAnalyticsData] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // ── Email Campaigns (Brevo) State ────────────────────────
  const [audienceData, setAudienceData] = useState(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [emailStatus, setEmailStatus] = useState(null);
  const [testEmailInput, setTestEmailInput] = useState('');
  const [testEmailBusy, setTestEmailBusy] = useState(false);
  const [campaignBusy, setCampaignBusy] = useState(false);
  const [campaignResult, setCampaignResult] = useState(null);
  const [campaignForm, setCampaignForm] = useState({
    audience: 'all_active',
    testEmail: '',
    manualEmails: '',
    subject: '',
    headline: '',
    discountText: '',
    promoCode: '',
    message: '',
    ctaLabel: 'Shop Offer Now',
    ctaPath: '/products'
  });

  // ── AI Room Stylist Admin Control State ──────────────────
  const [roomConfigLoading, setRoomConfigLoading] = useState(false);
  const [roomConfigSaving, setRoomConfigSaving] = useState(false);
  const [roomConfig, setRoomConfig] = useState({
    isEnabled: true,
    allowedCategories: [],
    excludedProductIds: [],
    maxRecommendations: 4,
    includeOutOfStock: false,
    previewMode: 'ai_and_moodboard',
    customInstructions: '',
    roomTypesText: 'Auto-detect, Bedroom, Living Room, Guest Room, Lounge, Prayer Corner',
    stylePresetsText: 'Luxury Modern, Warm Neutral, Royal Classic, Minimalist Cozy, Soft Pastel',
    totalAnalyses: 0,
    lastAnalyzedAt: null,
    recentLogs: []
  });

  // ── Server Storage & Coupons State ───────────────────────
  const [storageStats, setStorageStats] = useState(null);
  const [migratingUploads, setMigratingUploads] = useState(false);
  const [coupons, setCoupons] = useState([]);
  const [couponForm, setCouponForm] = useState({ code: '', discountPercent: '', description: '' });
  const [couponSaving, setCouponSaving] = useState(false);

  // ── Support / Complaints Tickets State ───────────────────
  const [tickets, setTickets] = useState([]);
  const [ticketCounts, setTicketCounts] = useState({ open: 0, inProgress: 0, resolved: 0, humanPausedCount: 0 });
  const [ticketFilter, setTicketFilter] = useState('All');
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketDraftNotes, setTicketDraftNotes] = useState({});
  const [ticketReplyDrafts, setTicketReplyDrafts] = useState({});
  const [ticketBusyId, setTicketBusyId] = useState('');

  const [newCategory, setNewCategory] = useState({ name: '', description: '', image: '' });
  const [newCategoryImageFile, setNewCategoryImageFile] = useState(null);
  const [quickCategoryName, setQuickCategoryName] = useState('');
  const [msg, setMsg] = useState({ text: '', type: 'success' });

  // ── Change Password State ────────────────────────────────
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordData, setPasswordData] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      flash('❌ New passwords do not match', 'error');
      return;
    }
    setPasswordLoading(true);
    try {
      const res = await changeAdminPassword({
        currentPassword: passwordData.currentPassword,
        newPassword: passwordData.newPassword
      });
      if (res.data?.token) {
        updateAdminToken(res.data.token);
      }
      flash('✅ Admin password updated securely!');
      setShowPasswordModal(false);
      setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setShowPasswords(false);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setPasswordLoading(false);
    }
  };

  const resolveCategoryPreviewSrc = (raw) => {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return '';
    if (value.startsWith('/uploads/') || value.startsWith('uploads/') || value.startsWith('http://') || value.startsWith('https://')) {
      return makeAbsoluteUrl(value);
    }
    return value;
  };

  const buildCategoryPayload = ({ name, description, image, imageFile }) => {
    const hasFile = imageFile instanceof File;
    if (!hasFile) {
      return {
        name: (name || '').trim(),
        description: (description || '').trim(),
        image: (image || '').trim()
      };
    }

    const payload = new FormData();
    payload.append('name', (name || '').trim());
    payload.append('description', (description || '').trim());
    payload.append('image', (image || '').trim());
    payload.append('imageFile', imageFile);
    return payload;
  };

  // ── Data loading ────────────────────────────────────────
  const flash = (text, type = 'success') => { setMsg({ text, type }); setTimeout(() => setMsg({ text: '', type: 'success' }), 3500); };

  const loadProducts = async () => { const r = await getProducts(); setProducts(r.data.products); };
  const loadCategories = async () => { const r = await getCategories(); setCategories(r.data.categories); };
  const loadOrders = async () => { const r = await getAllOrders(); setOrders(r.data.orders); };
  const loadUsers = async () => {
    const r = await getAllUsers();
    setUsers(r.data.users || []);
    if (r.data?.serverNow) {
      setNowMs(new Date(r.data.serverNow).getTime());
    } else {
      setNowMs(Date.now());
    }
  };

  useEffect(() => {
    loadProducts();
    loadCategories();
  }, []);

  useEffect(() => {
    if (tab === 'orders') loadOrders();
    if (tab === 'users') loadUsers();
    if (tab === 'analytics') loadAnalytics();
    if (tab === 'campaigns') loadAudience();
    if (tab === 'room_stylist') loadRoomConfig();
    if (tab === 'storage') loadStorageAndCoupons();
    if (tab === 'support') loadTickets(ticketFilter);
  }, [tab]);

  const loadTickets = async (statusFilter = ticketFilter) => {
    try {
      setTicketsLoading(true);
      const params = statusFilter && statusFilter !== 'All' ? { status: statusFilter } : undefined;
      const res = await getAdminTickets(params);
      if (res?.data?.success) {
        const list = res.data.tickets || [];
        setTickets(list);
        setTicketCounts(res.data.counts || { open: 0, inProgress: 0, resolved: 0, humanPausedCount: 0 });
        setTicketDraftNotes((prev) => {
          const next = { ...prev };
          list.forEach((t) => {
            if (next[t._id] === undefined) next[t._id] = t.adminNotes || '';
          });
          return next;
        });
      }
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTicketsLoading(false);
    }
  };

  const handleUpdateTicket = async (ticketId, updates) => {
    setTicketBusyId(ticketId);
    try {
      const res = await updateAdminTicket(ticketId, updates);
      flash(`✅ ${res.data?.message || 'Ticket updated'}`);
      await loadTickets(ticketFilter);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTicketBusyId('');
    }
  };

  const handleReplyTicketWhatsapp = async (ticketId) => {
    const text = String(ticketReplyDrafts[ticketId] || '').trim();
    if (!text) return;
    setTicketBusyId(ticketId);
    try {
      const res = await replyAdminTicketWhatsapp(ticketId, { message: text });
      flash(`✅ ${res.data?.message || 'WhatsApp reply sent!'}`);
      setTicketReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
      await loadTickets(ticketFilter);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTicketBusyId('');
    }
  };

  const handleResumeTicketBot = async (ticketId) => {
    setTicketBusyId(ticketId);
    try {
      const res = await resumeAdminTicketBot(ticketId, { notifyCustomer: true });
      flash(`✅ ${res.data?.message || 'AI bot resumed!'}`);
      await loadTickets(ticketFilter);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTicketBusyId('');
    }
  };

  const handleDeleteTicket = async (ticketId) => {
    if (!window.confirm('Delete this support ticket permanently?')) return;
    setTicketBusyId(ticketId);
    try {
      const res = await deleteAdminTicket(ticketId);
      flash(`🗑️ ${res.data?.message || 'Ticket deleted'}`);
      await loadTickets(ticketFilter);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTicketBusyId('');
    }
  };

  // Live presence monitor on Customers tab (synced to server clock)
  useEffect(() => {
    if (tab !== 'users') return;
    const refreshId = window.setInterval(() => {
      loadUsers().catch(() => {});
    }, 2500);
    return () => {
      window.clearInterval(refreshId);
    };
  }, [tab]);

  const loadStorageAndCoupons = async () => {
    try {
      const [statsRes, couponsRes] = await Promise.all([
        getAdminStorageStats().catch(() => null),
        getAdminCoupons().catch(() => null)
      ]);
      if (statsRes?.data?.storage) setStorageStats(statsRes.data.storage);
      if (couponsRes?.data?.coupons) setCoupons(couponsRes.data.coupons);
    } catch {
      // ignore
    }
  };

  const handleMigrateUploads = async () => {
    setMigratingUploads(true);
    try {
      const res = await migrateAdminUploads();
      flash(`✅ ${res.data?.message || 'Uploads synced to MongoDB!'}`);
      await loadStorageAndCoupons();
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setMigratingUploads(false);
    }
  };

  const handleSaveCoupon = async (e) => {
    e.preventDefault();
    setCouponSaving(true);
    try {
      const res = await saveAdminCoupon({
        code: couponForm.code.trim().toUpperCase(),
        discountPercent: Number(couponForm.discountPercent),
        description: couponForm.description.trim()
      });
      if (res.data?.success) {
        flash(`✅ ${res.data.message}`);
        setCouponForm({ code: '', discountPercent: '', description: '' });
        await loadStorageAndCoupons();
      }
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setCouponSaving(false);
    }
  };

  const handleDeleteCoupon = async (id) => {
    if (!window.confirm('Delete this coupon?')) return;
    try {
      await deleteAdminCoupon(id);
      flash('🗑️ Coupon deleted');
      await loadStorageAndCoupons();
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    }
  };

  const loadRoomConfig = async () => {
    try {
      setRoomConfigLoading(true);
      const res = await getAdminRoomStylistConfig();
      const cfg = res?.data?.config;
      if (cfg) {
        setRoomConfig({
          isEnabled: cfg.isEnabled !== false,
          allowedCategories: Array.isArray(cfg.allowedCategories) ? cfg.allowedCategories : [],
          excludedProductIds: Array.isArray(cfg.excludedProductIds) ? cfg.excludedProductIds : [],
          maxRecommendations: cfg.maxRecommendations || 4,
          includeOutOfStock: Boolean(cfg.includeOutOfStock),
          previewMode: cfg.previewMode || 'ai_and_moodboard',
          customInstructions: cfg.customInstructions || '',
          roomTypesText: (cfg.roomTypes || []).join(', '),
          stylePresetsText: (cfg.stylePresets || []).join(', '),
          totalAnalyses: cfg.totalAnalyses || 0,
          lastAnalyzedAt: cfg.lastAnalyzedAt || null,
          recentLogs: Array.isArray(cfg.recentLogs) ? cfg.recentLogs : []
        });
      }
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setRoomConfigLoading(false);
    }
  };

  const handleSaveRoomConfig = async (e) => {
    e.preventDefault();
    setRoomConfigSaving(true);
    try {
      const payload = {
        isEnabled: roomConfig.isEnabled,
        allowedCategories: roomConfig.allowedCategories,
        excludedProductIds: roomConfig.excludedProductIds,
        maxRecommendations: Number(roomConfig.maxRecommendations) || 4,
        includeOutOfStock: roomConfig.includeOutOfStock,
        previewMode: roomConfig.previewMode,
        customInstructions: roomConfig.customInstructions,
        roomTypes: roomConfig.roomTypesText.split(',').map(v => v.trim()).filter(Boolean),
        stylePresets: roomConfig.stylePresetsText.split(',').map(v => v.trim()).filter(Boolean)
      };
      const res = await updateAdminRoomStylistConfig(payload);
      if (res.data?.success) {
        flash('✅ AI Room Stylist settings saved!');
        await loadRoomConfig();
      }
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setRoomConfigSaving(false);
    }
  };

  const loadAudience = async () => {
    try {
      setAudienceLoading(true);
      const [audRes, statusRes] = await Promise.all([
        getMarketingAudience(),
        getEmailStatus().catch(() => null)
      ]);
      if (audRes?.data?.success) setAudienceData(audRes.data);
      if (statusRes?.data?.status) setEmailStatus(statusRes.data.status);
    } catch (err) {
      console.error('Audience load error:', err);
    } finally {
      setAudienceLoading(false);
    }
  };

  const handleSendTestEmail = async (e) => {
    e.preventDefault();
    if (!testEmailInput.trim()) return;
    setTestEmailBusy(true);
    try {
      const res = await sendTestEmail({ email: testEmailInput.trim() });
      flash(`✅ ${res.data?.message || 'Test email sent!'}`);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setTestEmailBusy(false);
    }
  };

  const handleSendCampaign = async (e) => {
    e.preventDefault();
    setCampaignBusy(true);
    setCampaignResult(null);
    try {
      const res = await sendMarketingCampaign(campaignForm);
      if (res.data?.success) {
        const msgText = res.data.message || 'Offer campaign sent!';
        flash(`✅ ${msgText}`);
        setCampaignResult({ type: 'success', text: msgText });
        if (campaignForm.audience !== 'test_email') {
          setCampaignForm((prev) => ({
            ...prev,
            subject: '',
            headline: '',
            discountText: '',
            promoCode: '',
            message: ''
          }));
        }
      } else {
        const errMsg = res.data?.message || 'Campaign failed';
        flash('❌ ' + errMsg, 'error');
        setCampaignResult({ type: 'error', text: errMsg });
      }
    } catch (err) {
      const errMsg = getApiErrorText(err);
      flash('❌ ' + errMsg, 'error');
      setCampaignResult({ type: 'error', text: errMsg });
    } finally {
      setCampaignBusy(false);
    }
  };

  const loadAnalytics = async () => {
    try {
      setAnalyticsLoading(true);
      const res = await getAnalytics();
      if (res?.data?.success) setAnalyticsData(res.data);
    } catch (err) {
      console.error('Analytics load error:', err);
    } finally {
      setAnalyticsLoading(false);
    }
  };

  useEffect(() => {
    getStoreConfig()
      .then((res) => {
        if (res.data?.config) {
          const pct = hydrateStoreSaleFromServer(res.data.config);
          setStoreSalePercentState(pct);
        }
      })
      .catch(() => {});

    const syncSale = () => setStoreSalePercentState(getStoreSalePercent());
    window.addEventListener('storage', syncSale);
    window.addEventListener('wf_store_sale_updated', syncSale);
    return () => {
      window.removeEventListener('storage', syncSale);
      window.removeEventListener('wf_store_sale_updated', syncSale);
    };
  }, []);

  useEffect(() => {
    return () => {
      selectedImages.forEach(item => {
        if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, [selectedImages]);

  useEffect(() => {
    const validIds = new Set(products.map(item => item._id));
    setSelectedDiscountProductIds(prev => prev.filter(id => validIds.has(id)));
  }, [products]);

  useEffect(() => {
    const sizeNames = parseSizeNames(productForm.sizes);
    setSizePrices((prev) => {
      const previousMap = new Map(prev.map((item) => [normalizeSizeName(item.size), item.price]));

      return sizeNames.map((size) => ({
        size,
        price: previousMap.has(size) ? previousMap.get(size) : ''
      }));
    });
  }, [productForm.sizes]);

  // ── Product handlers ────────────────────────────────────
  const handleProductSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const data = new FormData();
      data.append('name', productForm.name);
      data.append('description', productForm.description);
      data.append('category', productForm.category);
      data.append('price', productForm.price);
      data.append('stock', productForm.stock);
      data.append('fabricType', productForm.fabricType);
      data.append('costPrice', productForm.costPrice || 0);
      data.append('shippingCost', productForm.shippingCost || 0);
      data.append('marketingCost', productForm.marketingCost || 0);
      data.append('supplierName', productForm.supplierName || '');
      data.append('supplierAvgDeliveryDays', productForm.supplierAvgDeliveryDays || 0);
      data.append('supplierQualityScore', productForm.supplierQualityScore || 0);
      data.append('shadeCategories', JSON.stringify(Array.isArray(productForm.shadeCategories) ? productForm.shadeCategories : []));

      if (productForm.slug.trim()) data.append('slug', productForm.slug.trim());
      if (productForm.metaTitle.trim()) data.append('metaTitle', productForm.metaTitle.trim());
      if (productForm.metaDescription.trim()) data.append('metaDescription', productForm.metaDescription.trim());

      const normalizedDiscountPrice = String(productForm.discountPrice ?? '').trim();
      if (editingProduct || normalizedDiscountPrice !== '') {
        data.append('discountPrice', normalizedDiscountPrice);
      }

      data.append('colors', JSON.stringify(colorVariants.map(variant => variant.name)));
      data.append('sizes', JSON.stringify(productForm.sizes.split(',').map(s => s.trim()).filter(Boolean)));
      if (editingProduct || sizePrices.length > 0) {
        data.append('sizePrices', JSON.stringify(sizePrices.filter(item => item.size && item.price !== '')));
      }
      data.append('metaKeywords', JSON.stringify(productForm.metaKeywords.split(',').map(s => s.trim()).filter(Boolean)));

      if (editingProduct || existingImages.length > 0) {
        data.append('existingImages', JSON.stringify(existingImages));
      }

      const filesToUpload = selectedImages.map(item => item.file);
      const imageColors = selectedImages.map(item => item.color || '');

      if (filesToUpload.length > 0) {
        filesToUpload.forEach((file) => data.append('images', file));
        if (imageColors.some(Boolean)) {
          data.append('imageColors', JSON.stringify(imageColors));
        }
      }

      let savedProduct = null;

      if (editingProduct) {
        const response = await updateProduct(editingProduct._id, data);
        savedProduct = response?.data?.product || null;
        flash('✅ Product updated!');
      } else {
        const response = await createProduct(data);
        savedProduct = response?.data?.product || null;
        flash('✅ Product created!');
      }

      try {
        await loadProducts();
      } catch (_) {
        if (savedProduct) {
          setProducts(prev => {
            if (editingProduct) {
              return prev.map(item => item._id === savedProduct._id ? savedProduct : item);
            }
            return [savedProduct, ...prev];
          });
        }
      }

      setShowProductForm(false);
      setEditingProduct(null);
      setProductForm(createEmptyProduct());
      setSizePrices([]);
      setColorVariants([]);
      setNewColorName('');
      setSelectedImages([]);
      setExistingImages([]);
      setCustomFabricType('');
      setFileInputVersion(v => v + 1);
    } catch (err) {
      console.error('Product save failed:', err?.response?.data || err);
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (p) => {
    setEditingProduct(p);
    setSelectedImages([]);
    setFileInputVersion(v => v + 1);
    setCustomFabricType('');
    setExistingImages(toExistingImageEntries(p.images, p.name || 'Product image'));
    setColorVariants((Array.isArray(p.colors) ? p.colors : [])
      .map(normalizeColorName)
      .filter(Boolean)
      .map((name) => ({ id: `${Date.now()}-${Math.round(Math.random() * 1e9)}`, name })));
    setNewColorName('');
    setSizePrices(buildSizePriceDraft(p));
    setProductForm(buildProductDraft(p));
    setShowProductForm(true);
    setTab('products');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDuplicate = (p) => {
    setEditingProduct(null);
    setSelectedImages([]);
    setFileInputVersion(v => v + 1);
    setCustomFabricType('');
    setExistingImages(toExistingImageEntries(p.images, p.name || 'Product image'));
    setColorVariants((Array.isArray(p.colors) ? p.colors : [])
      .map(normalizeColorName)
      .filter(Boolean)
      .map((name) => ({ id: `${Date.now()}-${Math.round(Math.random() * 1e9)}`, name })));
    setNewColorName('');
    setSizePrices(buildSizePriceDraft(p));
    setProductForm(buildProductDraft(p, { duplicate: true }));
    setShowProductForm(true);
    setTab('products');
    flash(`✅ Duplicated ${p.name}. Review details and publish as a new product.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteProduct = async (id) => {
    if (!window.confirm('Delete this product?')) return;
    await deleteProduct(id);
    flash('🗑️ Product deleted');
    loadProducts();
  };

  const addColorVariant = () => {
    const name = normalizeColorName(newColorName);
    if (!name) return;

    const exists = colorVariants.some(item => item.name.toLowerCase() === name.toLowerCase());
    if (exists) {
      flash('Color already exists in this product', 'error');
      return;
    }

    setColorVariants(prev => [...prev, { id: `${Date.now()}-${Math.round(Math.random() * 1e9)}`, name }]);
    setNewColorName('');
  };

  const renameColorVariant = (variantId, nextNameRaw) => {
    const nextName = normalizeColorName(nextNameRaw);
    const currentVariant = colorVariants.find(item => item.id === variantId);
    if (!currentVariant) return;

    if (!nextName) {
      setColorVariants(prev => prev.map(item => item.id === variantId ? { ...item, name: '' } : item));
      return;
    }

    const duplicate = colorVariants.some(item => item.id !== variantId && item.name.toLowerCase() === nextName.toLowerCase());
    if (duplicate) return;

    const oldName = currentVariant.name;
    setColorVariants(prev => prev.map(item => item.id === variantId ? { ...item, name: nextName } : item));
    setSelectedImages(prev => prev.map(item => ((item.color || '').toLowerCase() === oldName.toLowerCase() ? { ...item, color: nextName } : item)));
    setExistingImages(prev => prev.map(item => ((item.color || '').toLowerCase() === oldName.toLowerCase() ? { ...item, color: nextName } : item)));
  };

  const removeColorVariant = (variantId) => {
    const target = colorVariants.find(item => item.id === variantId);
    if (!target) return;

    const targetNameLower = target.name.toLowerCase();
    setColorVariants(prev => prev.filter(item => item.id !== variantId));
    setSelectedImages(prev => prev.map(item => ((item.color || '').toLowerCase() === targetNameLower ? { ...item, color: '' } : item)));
    setExistingImages(prev => prev.map(item => ((item.color || '').toLowerCase() === targetNameLower ? { ...item, color: '' } : item)));
  };

  const addSelectedFiles = (files, color = '') => {
    const nextFiles = Array.from(files || []);
    if (nextFiles.length === 0) return;

    setSelectedImages(prev => [
      ...prev,
      ...nextFiles.map(file => createSelectedImageItem(file, color))
    ]);
  };

  const removeSelectedImage = (id) => {
    setSelectedImages(prev => {
      const target = prev.find(item => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter(item => item.id !== id);
    });
  };

  const removeExistingImage = (index) => {
    setExistingImages(prev => prev.filter((_, i) => i !== index));
  };

  const handleDragStart = (list, index) => {
    setDragState({ list, index });
  };

  const handleDragOver = (list, hoverIndex, event) => {
    event.preventDefault();

    if (dragState.list !== list) return;
    if (dragState.index === hoverIndex) return;

    if (list === 'existing') {
      setExistingImages(prev => reorderItems(prev, dragState.index, hoverIndex));
    }

    if (list === 'selected') {
      setSelectedImages(prev => reorderItems(prev, dragState.index, hoverIndex));
    }

    setDragState({ list, index: hoverIndex });
  };

  const handleDragEnd = () => {
    setDragState({ list: '', index: -1 });
  };

  // ── Category handlers ───────────────────────────────────
  const handleAddCategory = async (e) => {
    e.preventDefault();
    try {
      const payload = buildCategoryPayload({ ...newCategory, imageFile: newCategoryImageFile });
      await createCategory(payload);
      flash('✅ Category added!');
      setNewCategory({ name: '', description: '', image: '' });
      setNewCategoryImageFile(null);
      loadCategories();
    } catch (err) {
      flash('❌ ' + (err.response?.data?.error || err.message), 'error');
    }
  };

  const handleDeleteCategory = async (id) => {
    if (!window.confirm('Delete this category?')) return;
    await deleteCategory(id);
    flash('🗑️ Category deleted');
    loadCategories();
  };

  const handleUpdateCategoryImage = async (category) => {
    const currentImage = typeof category?.image === 'string' ? category.image : '';
    const nextImage = window.prompt('Enter category image URL (leave empty to remove):', currentImage || '');
    if (nextImage === null) return;

    try {
      await updateCategory(category._id, { image: nextImage.trim() });
      flash('🖼️ Category image updated');
      await loadCategories();
    } catch (err) {
      flash('❌ ' + (err.response?.data?.error || err.response?.data?.message || err.message), 'error');
    }
  };

  const handleUpdateCategoryImageFile = async (category, file) => {
    if (!file) return;

    try {
      const payload = new FormData();
      payload.append('imageFile', file);
      await updateCategory(category._id, payload);
      flash('🖼️ Category image uploaded');
      await loadCategories();
    } catch (err) {
      flash('❌ ' + (err.response?.data?.error || err.response?.data?.message || err.message), 'error');
    }
  };

  const handleQuickAddCategory = async () => {
    const name = quickCategoryName.trim();
    if (!name) {
      flash('❌ Please enter a category name', 'error');
      return;
    }

    try {
      const response = await createCategory({ name });
      const createdCategory = response?.data?.category;

      if (createdCategory?._id) {
        setProductForm(prev => ({ ...prev, category: createdCategory._id }));
      }

      setQuickCategoryName('');
      flash('✅ Category added and selected');
      await loadCategories();
    } catch (err) {
      flash('❌ ' + (err.response?.data?.error || err.response?.data?.message || err.message), 'error');
    }
  };

  const handleQuickAddFabricType = () => {
    const name = normalizeColorName(customFabricType);
    if (!name) {
      flash('❌ Please enter a fabric type', 'error');
      return;
    }

    setProductForm(prev => ({ ...prev, fabricType: name }));
    setCustomFabricType('');
    flash('✅ Fabric type selected');
  };

  // ── Order handlers ──────────────────────────────────────
  const handleStatusChange = async (orderId, newStatus) => {
    try {
      await updateOrderStatus(orderId, { orderStatus: newStatus });
      flash('✅ Order status updated');
      loadOrders();
    } catch (err) {
      flash('❌ Failed to update status', 'error');
    }
  };

  // ── User handlers ───────────────────────────────────────
  const handleToggleVerified = async (userId, isVerified) => {
    try {
      await updateUserStatus(userId, { isVerified: !isVerified });
      flash(`✅ User email marked as ${!isVerified ? 'verified' : 'unverified'}`);
      loadUsers();
    } catch (err) {
      flash('❌ Failed to update verification status', 'error');
    }
  };

  const handleToggleBlock = async (userId, isCurrentlyBlocked) => {
    try {
      await updateUserStatus(userId, { isBlocked: !isCurrentlyBlocked });
      flash(`✅ User ${!isCurrentlyBlocked ? 'blocked' : 'unblocked'}`);
      loadUsers();
    } catch (err) {
      flash('❌ Failed to update user block status', 'error');
    }
  };

  const handleDeleteUser = async (targetUser) => {
    if (!window.confirm(`Permanently delete customer "${targetUser.name}" (${targetUser.email})? This cannot be undone.`)) return;
    try {
      await deleteUserByAdmin(targetUser._id);
      flash(`🗑️ Deleted ${targetUser.email}`);
      loadUsers();
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    }
  };

  // ── Render ──────────────────────────────────────────────
  const pf = (k) => (e) => setProductForm({ ...productForm, [k]: e.target.value });
  const colorList = colorVariants.map(variant => normalizeColorName(variant.name)).filter(Boolean);
  const fabricTypeOptions = Array.from(new Set([
    ...FABRIC_TYPE_PRESETS,
    ...products.map(item => normalizeColorName(item?.fabricType || '')).filter(Boolean),
    normalizeColorName(productForm.fabricType || '')
  ].filter(Boolean)));
  const getSelectedColorImageCount = (color) => selectedImages.filter(image => (image.color || '').toLowerCase() === color.toLowerCase()).length;

  const handleStoreSaleChange = (e) => {
    const nextValue = e.target.value;
    setStoreSalePercentState(nextValue);
  };

  const openDiscountDialog = (mode) => {
    setDiscountDialog({ open: true, mode });
    setDiscountScope('all');
    setDiscountDurationType('indefinite');
    setDiscountDurationDays(0);
    setDiscountDurationHours(0);
  };

  const closeDiscountDialog = () => {
    if (discountBusy) return;
    setDiscountDialog({ open: false, mode: 'apply' });
  };

  const toggleDiscountProductSelection = (id) => {
    setSelectedDiscountProductIds(prev => (
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    ));
  };

  const selectAllDiscountProducts = () => {
    setSelectedDiscountProductIds(products.map(item => item._id));
  };

  const clearDiscountSelection = () => {
    setSelectedDiscountProductIds([]);
  };

  const runDiscountAction = async () => {
    const isApply = discountDialog.mode === 'apply';
    const isAll = discountScope === 'all';
    const selectedProducts = products.filter(item => selectedDiscountProductIds.includes(item._id));
    const targets = isAll ? products : selectedProducts;

    if (targets.length === 0) {
      flash('❌ Please select at least one product', 'error');
      return;
    }

    const percent = normalizePercent(storeSalePercent);
    if (isApply && percent <= 0) {
      flash('❌ Enter a discount percent greater than 0', 'error');
      return;
    }

    let expiresAt = null;
    if (isApply && discountDurationType === 'limited') {
      const days = Number(discountDurationDays) || 0;
      const hours = Number(discountDurationHours) || 0;
      if (days <= 0 && hours <= 0) {
        flash('❌ Please set a duration in days or hours', 'error');
        return;
      }
      const now = new Date();
      now.setDate(now.getDate() + days);
      now.setHours(now.getHours() + hours);
      expiresAt = now;
    }

    setDiscountBusy(true);
    try {
      if (isApply && isAll) {
        const normalized = setStoreSalePercent(percent, expiresAt);
        setStoreSalePercentState(normalized);
        await updateAdminStoreSale({
          storeSalePercent: normalized,
          storeSaleExpiresAt: expiresAt ? expiresAt.toISOString() : null
        });
      }

      if (!isApply && isAll) {
        clearStoreSale();
        setStoreSalePercentState(0);
        await updateAdminStoreSale({
          storeSalePercent: 0,
          storeSaleExpiresAt: null
        });
      }

      for (const product of targets) {
        if (isApply) {
          await updateProduct(product._id, { 
            discountPrice: discountedPrice(product.price, percent),
            discountExpires: expiresAt ? expiresAt.toISOString() : ''
          });
        } else {
          await updateProduct(product._id, { discountPrice: '', discountExpires: '' });
        }
      }

      await loadProducts();

      if (isApply) {
        flash(`✅ ${isAll ? 'All products' : `${targets.length} selected products`} discounted by ${percent}%`);
      } else {
        flash(`✅ Discount cleared from ${isAll ? 'all products' : `${targets.length} selected products`}`);
      }

      setDiscountDialog({ open: false, mode: 'apply' });
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setDiscountBusy(false);
    }
  };

  const clearProductDiscountPrices = async ({ applyToAll }) => {
    const targets = applyToAll
      ? products
      : products.filter(item => selectedDiscountProductIds.includes(item._id));

    if (targets.length === 0) {
      flash('❌ Please select at least one product', 'error');
      return;
    }

    const confirmText = applyToAll
      ? `Clear discount price for all ${targets.length} products?`
      : `Clear discount price for ${targets.length} selected products?`;

    if (!window.confirm(confirmText)) return;

    setDiscountBusy(true);
    try {
      for (const product of targets) {
        await updateProduct(product._id, { discountPrice: '', discountExpires: '' });
      }

      await loadProducts();
      flash(`✅ Discount price removed from ${applyToAll ? 'all products' : `${targets.length} selected products`}`);
    } catch (err) {
      flash('❌ ' + getApiErrorText(err), 'error');
    } finally {
      setDiscountBusy(false);
    }
  };

  const allProductsSelected = products.length > 0 && selectedDiscountProductIds.length === products.length;

  const filteredProducts = useMemo(() => {
    const search = productSearchTerm.trim().toLowerCase();

    return products.filter((product) => {
      if (search) {
        const name = (product?.name || '').toLowerCase();
        const slug = (product?.slug || '').toLowerCase();
        const description = (product?.description || '').toLowerCase();
        if (!name.includes(search) && !slug.includes(search) && !description.includes(search)) {
          return false;
        }
      }

      if (productCategoryFilter !== 'all') {
        if ((product?.category?._id || '') !== productCategoryFilter) return false;
      }

      if (productShadeFilter !== 'all') {
        const shades = Array.isArray(product?.shadeCategories) ? product.shadeCategories : [];
        if (!shades.includes(productShadeFilter)) return false;
      }

      if (productStockFilter === 'in_stock' && Number(product?.stock || 0) <= 0) return false;
      if (productStockFilter === 'out_of_stock' && Number(product?.stock || 0) > 0) return false;

      return true;
    });
  }, [products, productSearchTerm, productCategoryFilter, productShadeFilter, productStockFilter]);

  return (
    <div style={s.page}>
      {/* Sidebar */}
      <div style={s.sidebar}>
        <h2 style={s.sideTitle}>🛡️ Admin Portal</h2>
        <p style={s.sideUser}>@{admin?.username || 'admin'}</p>
        <button 
          onClick={() => setShowPasswordModal(true)} 
          style={{...s.sideBtn, fontSize: '13px', padding: '6px 12px', marginBottom: '20px', backgroundColor: 'rgba(255,255,255,0.1)'}}
        >
          🔑 Change Password
        </button>
        {[
          { id: 'products', label: '🛍️ Products' },
          { id: 'categories', label: '📦 Categories' },
          { id: 'orders', label: '📋 Orders' },
          { id: 'support', label: '🎧 Complaints & Support' },
          { id: 'users', label: '👥 Customers' },
          { id: 'room_stylist', label: '🎨 AI Room Stylist' },
          { id: 'campaigns', label: '📧 Offer Emails (Brevo)' },
          { id: 'storage', label: '🗄️ Storage & Coupons' },
          { id: 'analytics', label: '📊 Analytics' },
        ].map(t => (
          <button
            key={t.id}
            style={{ ...s.sideBtn, ...(tab === t.id ? s.sideBtnActive : {}) }}
            onClick={() => { setTab(t.id); setShowProductForm(false); }}
          >{t.label}</button>
        ))}
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <button style={{ ...s.sideBtn, color: '#9ed8cf' }} onClick={() => window.open('/', '_blank', 'noopener,noreferrer')}>
            ↗ View Storefront
          </button>
          <button
            style={{ ...s.sideBtn, color: '#ffb4ac', backgroundColor: 'rgba(231,76,60,0.15)' }}
            onClick={() => {
              logoutAdmin();
              navigate('/admin/login', { replace: true });
            }}
          >
            🚪 Logout Admin
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div style={s.main}>
        {msg.text && (
          <div style={{ ...s.flash, backgroundColor: msg.type === 'error' ? '#f8d7da' : '#d4edda', color: msg.type === 'error' ? '#721c24' : '#155724' }}>
            {msg.text}
          </div>
        )}

        <div style={s.salePanel}>
          <div>
            <div style={s.saleTitle}>Whole Store Sale</div>
            <div style={s.saleText}>
              Apply one live discount across the storefront. Product-level sale prices still take priority.
            </div>
          </div>
          <div style={s.saleControls}>
            <input
              style={s.saleInput}
              type="number"
              min="0"
              max="90"
              step="1"
              value={storeSalePercent}
              onChange={handleStoreSaleChange}
              placeholder="0"
            />
            <span style={s.saleSuffix}>%</span>
            <button type="button" style={s.saleBtn} onClick={() => openDiscountDialog('apply')}>Apply</button>
            <button type="button" style={s.saleClearBtn} onClick={() => openDiscountDialog('clear')}>Clear</button>
          </div>
        </div>

        {discountDialog.open && (
          <div style={s.discountDialog}>
            <div style={s.discountDialogTitle}>{discountDialog.mode === 'apply' ? 'Apply Discount' : 'Clear Discount'}</div>
            <div style={s.discountDialogText}>Choose where this action should be applied.</div>

            <div style={s.discountScopeRow}>
              <label style={s.scopeLabel}>
                <input
                  type="radio"
                  name="discountScope"
                  value="all"
                  checked={discountScope === 'all'}
                  onChange={(e) => setDiscountScope(e.target.value)}
                />
                Every item
              </label>
              <label style={s.scopeLabel}>
                <input
                  type="radio"
                  name="discountScope"
                  value="selected"
                  checked={discountScope === 'selected'}
                  onChange={(e) => setDiscountScope(e.target.value)}
                />
                Selected items
              </label>
            </div>

            {discountScope === 'selected' && (
              <>
                <div style={s.discountDialogActions}>
                  <button type="button" style={s.smallActionBtn} onClick={selectAllDiscountProducts}>
                    {allProductsSelected ? 'All Selected' : 'Select All'}
                  </button>
                  <button type="button" style={s.saleClearBtn} onClick={clearDiscountSelection}>Clear Selection</button>
                  <span style={s.selectionCount}>{selectedDiscountProductIds.length} selected</span>
                </div>
                <div style={s.discountSelectionList}>
                  {products.map(product => (
                    <label key={product._id} style={s.discountSelectionItem}>
                      <input
                        type="checkbox"
                        checked={selectedDiscountProductIds.includes(product._id)}
                        onChange={() => toggleDiscountProductSelection(product._id)}
                      />
                      <span>{product.name}</span>
                    </label>
                  ))}
                </div>
              </>
            )}

            {discountDialog.mode === 'apply' && (
              <div style={{ marginTop: '14px', borderTop: '1px solid #efefef', paddingTop: '14px', marginBottom: '8px' }}>
                <div style={{ fontWeight: 'bold', fontSize: '13px', color: '#1a1a2e', marginBottom: '8px' }}>⏰ Discount Duration</div>
                <div style={{ display: 'flex', gap: '16px', marginBottom: '10px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#444', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="discountDurationType"
                      value="indefinite"
                      checked={discountDurationType === 'indefinite'}
                      onChange={() => setDiscountDurationType('indefinite')}
                    />
                    Indefinite (No time limit)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#444', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="discountDurationType"
                      value="limited"
                      checked={discountDurationType === 'limited'}
                      onChange={() => setDiscountDurationType('limited')}
                    />
                    Apply for a specific time
                  </label>
                </div>

                {discountDurationType === 'limited' && (
                  <div style={{ display: 'flex', gap: '14px', alignItems: 'center', backgroundColor: '#fcfcfc', border: '1px solid #eee', borderRadius: '8px', padding: '10px', marginTop: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        style={{ ...s.input, width: '64px', padding: '6px 8px', fontSize: '13px', boxSizing: 'border-box' }}
                        value={discountDurationDays}
                        onChange={(e) => setDiscountDurationDays(Math.max(0, parseInt(e.target.value) || 0))}
                      />
                      <span style={{ fontSize: '13px', color: '#555' }}>Days</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        style={{ ...s.input, width: '64px', padding: '6px 8px', fontSize: '13px', boxSizing: 'border-box' }}
                        value={discountDurationHours}
                        onChange={(e) => setDiscountDurationHours(Math.max(0, parseInt(e.target.value) || 0))}
                      />
                      <span style={{ fontSize: '13px', color: '#555' }}>Hours</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={s.discountDialogActions}>
              <button type="button" style={s.saleBtn} disabled={discountBusy} onClick={runDiscountAction}>
                {discountBusy ? 'Processing...' : discountDialog.mode === 'apply' ? 'Apply Now' : 'Clear Now'}
              </button>
              <button type="button" style={s.saleClearBtn} disabled={discountBusy} onClick={closeDiscountDialog}>Cancel</button>
            </div>
          </div>
        )}

        {/* ── PRODUCTS TAB ── */}
        {tab === 'products' && (
          <>
            <div style={s.header}>
              <h2 style={s.heading}>Products ({filteredProducts.length}/{products.length})</h2>
              <div style={s.headerActions}>
                <button
                  type="button"
                  style={s.selectToggleBtn}
                  disabled={products.length === 0}
                  onClick={allProductsSelected ? clearDiscountSelection : selectAllDiscountProducts}
                >
                  {allProductsSelected ? 'Unselect All' : 'Select All'}
                </button>
                <button
                  type="button"
                  style={s.bulkClearSelectedBtn}
                  disabled={discountBusy}
                  onClick={() => clearProductDiscountPrices({ applyToAll: false })}
                >
                  {discountBusy ? 'Processing...' : 'Clear Discount (Selected)'}
                </button>
                <button
                  type="button"
                  style={s.bulkClearAllBtn}
                  disabled={discountBusy}
                  onClick={() => clearProductDiscountPrices({ applyToAll: true })}
                >
                  {discountBusy ? 'Processing...' : 'Clear Discount (All)'}
                </button>
                <button style={s.addBtn} onClick={() => { setShowProductForm(!showProductForm); setEditingProduct(null); setProductForm(createEmptyProduct()); setSizePrices([]); setColorVariants([]); setNewColorName(''); setSelectedImages([]); setExistingImages([]); setCustomFabricType(''); setFileInputVersion(v => v + 1); }}>
                  {showProductForm ? '✕ Cancel' : '+ Add Product'}
                </button>
              </div>
            </div>

            <div style={s.filterBar}>
              <input
                style={s.input}
                value={productSearchTerm}
                onChange={(e) => setProductSearchTerm(e.target.value)}
                placeholder="Search by name, slug, description"
              />
              <select style={s.input} value={productCategoryFilter} onChange={(e) => setProductCategoryFilter(e.target.value)}>
                <option value="all">All Categories</option>
                {categories.map((category) => (
                  <option key={category._id} value={category._id}>{category.name}</option>
                ))}
              </select>
              <select style={s.input} value={productShadeFilter} onChange={(e) => setProductShadeFilter(e.target.value)}>
                <option value="all">All Shades</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
              <select style={s.input} value={productStockFilter} onChange={(e) => setProductStockFilter(e.target.value)}>
                <option value="all">All Stock</option>
                <option value="in_stock">In Stock</option>
                <option value="out_of_stock">Out of Stock</option>
              </select>
              <button
                type="button"
                style={s.smallActionBtn}
                onClick={() => {
                  setProductSearchTerm('');
                  setProductCategoryFilter('all');
                  setProductShadeFilter('all');
                  setProductStockFilter('all');
                }}
              >
                Reset Filters
              </button>
            </div>

            {showProductForm && (
              <form onSubmit={handleProductSubmit} style={s.form}>
                <h3 style={s.formTitle}>{editingProduct ? '✏️ Edit Product' : '➕ New Product'}</h3>
                <div style={s.topSubmitRow}>
                  <button type="submit" style={s.topSubmitBtn} disabled={loading}>
                    {loading ? '⏳ Saving...' : editingProduct ? '💾 Save Changes' : '➕ Create Product'}
                  </button>
                </div>

                {editingProduct && (
                  <div style={s.editingPreviewRow}>
                    {getProductImage(editingProduct) ? (
                      <img
                        src={getProductImage(editingProduct)}
                        alt={editingProduct?.name || 'Product image'}
                        style={s.editingPreviewImage}
                      />
                    ) : (
                      <div style={s.editingPreviewFallback}>No image</div>
                    )}
                    <div>
                      <div style={s.editingPreviewTitle}>{editingProduct?.name || 'Product'}</div>
                      <div style={s.editingPreviewSub}>Editing selected product</div>
                    </div>
                  </div>
                )}

                {/* Basic Info */}
                <div style={s.formSection}>Basic Information</div>
                <div style={s.formGrid}>
                  <div>
                    <label style={s.label}>Product Name *</label>
                    <input style={s.input} value={productForm.name} onChange={pf('name')} required placeholder="e.g. Royal Cotton Bedsheet" />
                  </div>
                  <div>
                    <label style={s.label}>Category *</label>
                    <select style={s.input} value={productForm.category} onChange={pf('category')} required>
                      <option value="">Select category</option>
                      {categories.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                    </select>
                    <div style={s.colorAddRow}>
                      <input
                        style={s.input}
                        value={quickCategoryName}
                        onChange={(e) => setQuickCategoryName(e.target.value)}
                        placeholder="Add a new category"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleQuickAddCategory();
                          }
                        }}
                      />
                      <button type="button" style={s.smallActionBtn} onClick={handleQuickAddCategory}>Create</button>
                    </div>
                  </div>
                  <div>
                    <label style={s.label}>Price (Rs.) *</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.price} onChange={pf('price')} required placeholder="2500" />
                  </div>
                  <div>
                    <label style={s.label}>Discount Price (Rs.)</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.discountPrice} onChange={pf('discountPrice')} placeholder="1999 (optional)" />
                  </div>
                  <div>
                    <label style={s.label}>Stock *</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.stock} onChange={pf('stock')} required placeholder="50" />
                  </div>
                  <div>
                    <label style={s.label}>Product Cost (Rs.)</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.costPrice} onChange={pf('costPrice')} placeholder="1200" />
                  </div>
                  <div>
                    <label style={s.label}>Shipping Cost / Unit (Rs.)</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.shippingCost} onChange={pf('shippingCost')} placeholder="120" />
                  </div>
                  <div>
                    <label style={s.label}>Marketing Cost / Unit (Rs.)</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.marketingCost} onChange={pf('marketingCost')} placeholder="80" />
                  </div>
                  <div>
                    <label style={s.label}>Supplier Name</label>
                    <input style={s.input} value={productForm.supplierName} onChange={pf('supplierName')} placeholder="e.g. ABC Textiles" />
                  </div>
                  <div>
                    <label style={s.label}>Supplier Avg Delivery (Days)</label>
                    <input style={s.input} type="number" min="0" step="1" value={productForm.supplierAvgDeliveryDays} onChange={pf('supplierAvgDeliveryDays')} placeholder="5" />
                  </div>
                  <div>
                    <label style={s.label}>Supplier Quality Score (0-5)</label>
                    <input style={s.input} type="number" min="0" max="5" step="0.1" value={productForm.supplierQualityScore} onChange={pf('supplierQualityScore')} placeholder="4.4" />
                  </div>
                  <div>
                    <label style={s.label}>Fabric Type</label>
                    <select style={s.input} value={productForm.fabricType} onChange={pf('fabricType')}>
                      {fabricTypeOptions.map(f => <option key={f} value={f}>{f}</option>)}
                    </select>
                    <div style={s.colorAddRow}>
                      <input
                        style={s.input}
                        value={customFabricType}
                        onChange={(e) => setCustomFabricType(e.target.value)}
                        placeholder="Add a new fabric type"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleQuickAddFabricType();
                          }
                        }}
                      />
                      <button type="button" style={s.smallActionBtn} onClick={handleQuickAddFabricType}>Add</button>
                    </div>
                  </div>
                  <div>
                    <label style={s.label}>Shade Categories</label>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
                      {SHADE_PRESETS.map((shade) => {
                        const checked = Array.isArray(productForm.shadeCategories) && productForm.shadeCategories.includes(shade);
                        return (
                          <label key={shade} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#444' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setProductForm((prev) => {
                                  const current = Array.isArray(prev.shadeCategories) ? prev.shadeCategories : [];
                                  const next = checked
                                    ? current.filter((item) => item !== shade)
                                    : [...current, shade];

                                  return { ...prev, shadeCategories: next };
                                });
                              }}
                            />
                            {shade.charAt(0).toUpperCase() + shade.slice(1)}
                          </label>
                        );
                      })}
                    </div>
                    <div style={{ color: '#777', fontSize: '12px', marginTop: '6px' }}>
                      Tip: select one or both to make admin filtering explicit.
                    </div>
                  </div>
                  <div>
                    <label style={s.label}>Color Variants</label>
                    <div style={s.colorAddRow}>
                      <input
                        style={s.input}
                        value={newColorName}
                        onChange={(e) => setNewColorName(e.target.value)}
                        placeholder="e.g. White"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addColorVariant();
                          }
                        }}
                      />
                      <button type="button" style={s.smallActionBtn} onClick={addColorVariant}>Add</button>
                    </div>
                    {colorVariants.length > 0 && (
                      <div style={s.variantList}>
                        {colorVariants.map((variant) => (
                          <div key={variant.id} style={s.variantRow}>
                            <input
                              style={s.variantInput}
                              value={variant.name}
                              onChange={(e) => renameColorVariant(variant.id, e.target.value)}
                              placeholder="Color name"
                            />
                            <button type="button" style={s.variantRemoveBtn} onClick={() => removeColorVariant(variant.id)}>Remove</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={s.label}>Sizes (comma separated)</label>
                    <input style={s.input} value={productForm.sizes} onChange={pf('sizes')} placeholder="Single, Double, Queen" />
                  </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Size Pricing</label>
                  <div style={{ color: '#777', fontSize: '12px', marginBottom: '10px' }}>
                    Set a separate price for each size. If a size has no price, it will fall back to the base product price.
                  </div>
                  {parseSizeNames(productForm.sizes).length === 0 ? (
                    <div style={{ color: '#999', fontSize: '12px' }}>Add sizes first to configure per-size prices.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {parseSizeNames(productForm.sizes).map((size) => {
                        const currentRow = sizePrices.find((item) => normalizeSizeName(item.size) === size) || { price: '' };

                        return (
                          <div key={size} style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: '10px', alignItems: 'center' }}>
                            <div style={{ ...s.input, backgroundColor: '#fafafa', paddingTop: '11px', paddingBottom: '11px' }}>{size}</div>
                            <input
                              style={s.input}
                              type="number"
                              min="0"
                              step="1"
                              value={currentRow.price}
                              onChange={(e) => {
                                const nextPrice = e.target.value;
                                setSizePrices((prev) => {
                                  const nextRows = prev.filter((item) => normalizeSizeName(item.size) !== size);
                                  if (nextPrice !== '') {
                                    nextRows.push({ size, price: nextPrice });
                                  }
                                  return nextRows;
                                });
                              }}
                              placeholder="Price"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Product Photos</label>
                  <input
                    key={`general-${fileInputVersion}`}
                    style={s.input}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => addSelectedFiles(e.target.files, '')}
                  />
                  {editingProduct && existingImages.length > 0 && (
                    <div style={{ marginTop: '8px', color: '#666', fontSize: '12px' }}>
                      Existing images kept: {existingImages.length}
                    </div>
                  )}
                  {selectedImages.length > 0 && (
                    <div style={{ marginTop: '8px', color: '#2ecc71', fontSize: '12px', fontWeight: 'bold' }}>
                      New images selected: {selectedImages.length}
                    </div>
                  )}

                  <div style={{ marginTop: '12px', padding: '12px', border: '1px dashed #d8d8d8', borderRadius: '8px', backgroundColor: '#fcfcfc' }}>
                    <label style={s.label}>Color Variation Photos</label>
                    {colorList.length === 0 && (
                      <div style={{ color: '#777', fontSize: '12px' }}>
                        Add colors above first, then upload images per color.
                      </div>
                    )}
                    {colorList.map((color) => (
                      <div key={color} style={{ marginTop: '10px' }}>
                        <label style={{ ...s.label, marginBottom: '4px' }}>{color} Images</label>
                        <input
                          key={`${color}-${fileInputVersion}`}
                          style={s.input}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) => addSelectedFiles(e.target.files, color)}
                        />
                        <div style={{ color: '#666', fontSize: '12px', marginTop: '4px' }}>
                          New selected: {getSelectedColorImageCount(color)}
                        </div>
                      </div>
                    ))}
                  </div>

                  {editingProduct && existingImages.length > 0 && (
                    <div style={{ marginTop: '12px' }}>
                      <div style={{ ...s.label, marginBottom: '8px' }}>Existing Product Gallery</div>
                      <div style={s.imageGrid}>
                        {existingImages.map((image, index) => (
                          <div
                            key={`${image.url}-${index}`}
                            style={s.imageCard}
                            draggable
                            onDragStart={() => handleDragStart('existing', index)}
                            onDragOver={(e) => handleDragOver('existing', index, e)}
                            onDrop={handleDragEnd}
                            onDragEnd={handleDragEnd}
                            title="Drag to reorder"
                          >
                            <img
                              src={makeAbsoluteUrl(image.url)}
                              alt={image.alt || 'Product'}
                              style={s.imageThumb}
                            />
                            <div style={s.imageMeta}>{image.color || 'General'}</div>
                            <button type="button" style={s.removeImageBtn} onClick={() => removeExistingImage(index)}>Remove</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedImages.length > 0 && (
                    <div style={{ marginTop: '12px' }}>
                      <div style={{ ...s.label, marginBottom: '8px' }}>New Upload Queue</div>
                      <div style={s.imageGrid}>
                        {selectedImages.map((image, index) => (
                          <div
                            key={image.id}
                            style={s.imageCard}
                            draggable
                            onDragStart={() => handleDragStart('selected', index)}
                            onDragOver={(e) => handleDragOver('selected', index, e)}
                            onDrop={handleDragEnd}
                            onDragEnd={handleDragEnd}
                            title="Drag to reorder"
                          >
                            <img src={image.previewUrl} alt={image.file?.name || 'Upload'} style={s.imageThumb} />
                            <div style={s.imageMeta}>{image.color || 'General'}</div>
                            <button type="button" style={s.removeImageBtn} onClick={() => removeSelectedImage(image.id)}>Remove</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ marginTop: '12px' }}>
                    <div style={{ color: '#777', fontSize: '12px' }}>
                      Tip: Drag image cards to reorder. The saved gallery follows this exact sequence.
                    </div>
                  </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Description *</label>
                  <textarea style={{ ...s.input, height: '80px', resize: 'vertical' }} value={productForm.description} onChange={pf('description')} required placeholder="Product description..." />
                </div>

                {/* SEO Section */}
                <div style={{ ...s.formSection, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  SEO & Meta Details
                  <button
                    type="button"
                    style={{ padding: '6px 14px', fontSize: '13px', backgroundColor: '#0e7a6d', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
                    disabled={seoLoading || !productForm.name}
                    onClick={async () => {
                      try {
                        setSeoLoading(true);
                        const res = await assistantSeo({
                          name: productForm.name,
                          description: productForm.description,
                          category: productForm.category ? categories.find(c => c._id === productForm.category)?.name : '',
                          fabricType: productForm.fabricType,
                          colors: productForm.metaKeywords.split(',').map(k => k.trim()).filter(Boolean)
                        });
                        if (res?.data?.success && res.data.suggestions) {
                          setSeoSuggestions(res.data.suggestions);
                          setProductForm(prev => ({
                            ...prev,
                            metaTitle: res.data.suggestions.metaTitle,
                            metaDescription: res.data.suggestions.metaDescription,
                            metaKeywords: (res.data.suggestions.metaKeywords || []).join(', ')
                          }));
                          flash('✓ SEO suggestions generated and applied!', 'success');
                        }
                      } catch (err) {
                        flash('Failed to generate SEO suggestions', 'error');
                        console.error('SEO error:', err);
                      } finally {
                        setSeoLoading(false);
                      }
                    }}
                  >
                    {seoLoading ? '⏳ Generating...' : '✨ Generate SEO'}
                  </button>
                </div>
                <div style={s.formGrid}>
                  <div>
                    <label style={s.label}>URL Slug</label>
                    <input style={s.input} value={productForm.slug} onChange={pf('slug')} placeholder="royal-cotton-bedsheet (auto-generated if empty)" />
                  </div>
                  <div>
                    <label style={s.label}>Meta Title <span style={{ color: '#aaa', fontSize: '11px' }}>(max 70 chars)</span></label>
                    <input style={s.input} value={productForm.metaTitle} onChange={pf('metaTitle')} maxLength={70} placeholder="Buy Royal Cotton Bedsheet | WF Bedding" />
                    <div style={{ fontSize: '11px', color: productForm.metaTitle.length > 60 ? '#e74c3c' : '#aaa', textAlign: 'right' }}>{productForm.metaTitle.length}/70</div>
                  </div>
                  <div>
                    <label style={s.label}>Meta Keywords <span style={{ color: '#aaa', fontSize: '11px' }}>(comma separated)</span></label>
                    <input style={s.input} value={productForm.metaKeywords} onChange={pf('metaKeywords')} placeholder="bedsheet, cotton, double bed, luxury" />
                  </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Meta Description <span style={{ color: '#aaa', fontSize: '11px' }}>(max 160 chars)</span></label>
                  <textarea style={{ ...s.input, height: '60px', resize: 'vertical' }} value={productForm.metaDescription} onChange={pf('metaDescription')} maxLength={160} placeholder="Premium quality cotton bedsheet for double beds. Soft, durable and easy to wash." />
                  <div style={{ fontSize: '11px', color: productForm.metaDescription.length > 150 ? '#e74c3c' : '#aaa', textAlign: 'right' }}>{productForm.metaDescription.length}/160</div>
                </div>

                <button type="submit" style={s.submitBtn} disabled={loading}>
                  {loading ? '⏳ Saving...' : editingProduct ? '💾 Save Changes' : '➕ Create Product'}
                </button>
              </form>
            )}

            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr style={s.thead}>
                    {['Select', 'Product', 'Category', 'Shades', 'Price', 'Stock', 'Views', 'SEO', 'Actions'].map(h => (
                      <th key={h} style={s.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map((p, i) => (
                    <tr key={p._id} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                      <td style={s.td}>
                        <input
                          type="checkbox"
                          checked={selectedDiscountProductIds.includes(p._id)}
                          onChange={() => toggleDiscountProductSelection(p._id)}
                        />
                      </td>
                      <td style={s.td}>
                        <div style={s.productInfoCell}>
                          {getProductImage(p) ? (
                            <img src={getProductImage(p)} alt={p?.name || 'Product image'} style={s.productTableThumb} />
                          ) : (
                            <div style={s.productTableThumbFallback}>No image</div>
                          )}
                          <div>
                            <div style={s.productInfoName}>{getCatIcon(p.category?.name)} {p.name}</div>
                            <div style={s.productInfoHint}>Click edit to open this product</div>
                          </div>
                        </div>
                      </td>
                      <td style={s.td}>{p.category?.name || '—'}</td>
                      <td style={s.td}>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {(Array.isArray(p.shadeCategories) && p.shadeCategories.length > 0)
                            ? p.shadeCategories.map((shade) => (
                              <span
                                key={`${p._id}-${shade}`}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  fontSize: '11px',
                                  fontWeight: 'bold',
                                  backgroundColor: shade === 'light' ? '#eef6ff' : '#2f3542',
                                  color: shade === 'light' ? '#2d6cdf' : '#fff',
                                  border: shade === 'light' ? '1px solid #d6e6ff' : '1px solid #2f3542'
                                }}
                              >
                                {shade}
                              </span>
                            ))
                            : <span style={{ color: '#999', fontSize: '12px' }}>—</span>}
                        </div>
                      </td>
                      <td style={s.td}>
                        {p.discountPrice
                          ? <><s style={{ color: '#aaa' }}>Rs.{p.price}</s> <b style={{ color: '#e94560' }}>Rs.{p.discountPrice}</b></>
                          : `Rs.${p.price}`}
                      </td>
                      <td style={s.td}><span style={{ color: p.stock < 10 ? 'orange' : 'green', fontWeight: 'bold' }}>{p.stock}</span></td>
                      <td style={s.td}>{p.views}</td>
                      <td style={s.td}>
                        <span style={{ fontSize: '11px', color: p.metaTitle ? '#2ecc71' : '#e74c3c' }}>
                          {p.metaTitle ? '✓ Set' : '✗ Missing'}
                        </span>
                      </td>
                      <td style={s.td}>
                        <button style={s.editBtn} onClick={() => handleEdit(p)}>✏️ Edit</button>
                        <button style={{ ...s.editBtn, marginRight: '6px' }} onClick={() => handleDuplicate(p)}>📄 Duplicate</button>
                        <button style={s.delBtn} onClick={() => handleDeleteProduct(p._id)}>🗑️</button>
                      </td>
                    </tr>
                  ))}
                  {filteredProducts.length === 0 && (
                    <tr>
                      <td style={s.td} colSpan={9}>No products match current filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ── CATEGORIES TAB ── */}
        {tab === 'categories' && (
          <>
            <h2 style={s.heading}>Categories ({categories.length})</h2>
            <form onSubmit={handleAddCategory} style={{ ...s.form, maxWidth: '500px' }}>
              <h3 style={s.formTitle}>➕ Add New Category</h3>
              <label style={s.label}>Name *</label>
              <input style={s.input} value={newCategory.name} onChange={e => setNewCategory({ ...newCategory, name: e.target.value })} required placeholder="e.g. Towels" />
              <label style={s.label}>Description</label>
              <input style={s.input} value={newCategory.description} onChange={e => setNewCategory({ ...newCategory, description: e.target.value })} placeholder="Short description" />
              <label style={s.label}>Image URL (optional)</label>
              <input style={s.input} value={newCategory.image} onChange={e => setNewCategory({ ...newCategory, image: e.target.value })} placeholder="https://... or /images/..." />
              <label style={s.label}>Or Upload Image File</label>
              <input
                type="file"
                accept="image/*"
                style={s.input}
                onChange={(e) => setNewCategoryImageFile(e.target.files?.[0] || null)}
              />
              <button type="submit" style={s.submitBtn}>Add Category</button>
            </form>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {categories.map(cat => (
                <div key={cat._id} style={{ ...s.form, display: 'flex', alignItems: 'center', gap: '16px', padding: '14px 20px' }}>
                  {cat.image ? (
                    <img
                      src={resolveCategoryPreviewSrc(cat.image)}
                      alt={cat.name}
                      style={{ width: '52px', height: '52px', borderRadius: '10px', objectFit: 'cover', flexShrink: 0, backgroundColor: '#f1f1f1' }}
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <span style={{ fontSize: '28px' }}>{getCatIcon(cat.name)}</span>
                  )}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 'bold', color: '#1a1a2e' }}>{cat.name}</div>
                    <div style={{ color: '#888', fontSize: '13px' }}>{cat.description}</div>
                    {cat.image && <div style={{ color: '#999', fontSize: '12px', marginTop: '4px', wordBreak: 'break-all' }}>{cat.image}</div>}
                  </div>
                  <label style={{ ...s.editBtn, display: 'inline-flex', alignItems: 'center', marginRight: '6px', cursor: 'pointer' }}>
                    ⬆️ Upload
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        if (file) handleUpdateCategoryImageFile(cat, file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button style={s.editBtn} onClick={() => handleUpdateCategoryImage(cat)}>🖼️ Image</button>
                  <button style={s.delBtn} onClick={() => handleDeleteCategory(cat._id)}>🗑️</button>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ── ORDERS TAB ── */}
        {tab === 'orders' && (
          <>
            <h2 style={s.heading}>All Orders ({orders.length})</h2>
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr style={s.thead}>
                    {['Order ID', 'Customer', 'Items', 'Total', 'Payment', 'Status', 'Date', 'Update Status'].map(h => (
                      <th key={h} style={s.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o, i) => (
                    <tr key={o._id} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                      <td style={s.td}><code style={{ fontSize: '12px' }}>#{o._id.slice(-8)}</code></td>
                      <td style={s.td}>
                        <div style={{ fontWeight: 'bold', fontSize: '13px' }}>
                          {o.user?.name || o.shippingAddress?.fullName || 'Guest Customer'}
                          {!o.user && (
                            <span style={{ marginLeft: '6px', fontSize: '10px', background: '#eefaf6', color: '#0e7a6d', padding: '2px 6px', borderRadius: '6px', fontWeight: 700 }}>
                              Guest
                            </span>
                          )}
                        </div>
                        <div style={{ color: '#888', fontSize: '12px' }}>{o.user?.email || o.guestEmail || o.shippingAddress?.email || '—'}</div>
                      </td>
                      <td style={s.td}>{o.items?.length} item(s)</td>
                      <td style={s.td}><b style={{ color: '#e94560' }}>Rs. {o.totalAmount}</b></td>
                      <td style={s.td}>{o.paymentMethod}</td>
                      <td style={s.td}>
                        <span style={{ backgroundColor: statusColor[o.orderStatus] || '#888', color: 'white', padding: '3px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold' }}>
                          {o.orderStatus}
                        </span>
                      </td>
                      <td style={s.td}>{new Date(o.createdAt).toLocaleDateString()}</td>
                      <td style={s.td}>
                        <select
                          style={{ ...s.input, padding: '5px', fontSize: '13px' }}
                          value={o.orderStatus}
                          onChange={e => handleStatusChange(o._id, e.target.value)}
                        >
                          {ORDER_STATUSES.map(st => <option key={st}>{st}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ── ANALYTICS TAB ── */}
        {tab === 'analytics' && (
          <>
            <h2 style={s.heading}>📊 Analytics Dashboard</h2>
            {analyticsLoading ? (
              <div style={{ textAlign: 'center', padding: '40px', color: '#666' }}>Loading analytics...</div>
            ) : analyticsData ? (
              <>
                {/* Summary Cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Orders</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#1a1a2e', marginTop: '6px' }}>{analyticsData.summary?.totalOrders || 0}</div>
                  </div>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Revenue</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#0e7a6d', marginTop: '6px' }}>Rs. {(analyticsData.summary?.totalRevenue || 0).toLocaleString()}</div>
                  </div>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Avg Order Value</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#c66f2f', marginTop: '6px' }}>Rs. {(analyticsData.summary?.avgOrderValue || 0).toLocaleString()}</div>
                  </div>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Users</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#e94560', marginTop: '6px' }}>{analyticsData.summary?.totalUsers || 0}</div>
                  </div>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Products</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#0e7a6d', marginTop: '6px' }}>{analyticsData.summary?.totalProducts || 0}</div>
                  </div>
                  <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Stock</div>
                    <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#8f4e14', marginTop: '6px' }}>{analyticsData.summary?.totalStock || 0}</div>
                  </div>
                </div>

                {/* Automated Alerts */}
                {(analyticsData.alerts || []).length > 0 && (
                  <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)', border: '1px solid #fde4c2' }}>
                    <div style={{ padding: '16px', borderBottom: '1px solid #eee', backgroundColor: '#fff8ef' }}>
                      <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#8f4e14' }}>⚠️ Automated Alerts</h3>
                    </div>
                    <div style={{ padding: '14px 16px', display: 'grid', gap: '10px' }}>
                      {analyticsData.alerts.map((alert, idx) => (
                        <div key={`${alert.type}-${idx}`} style={{ border: '1px solid #f3e6d6', borderRadius: '10px', padding: '12px', backgroundColor: '#fff' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                            <div style={{ fontWeight: 'bold', color: '#1a1a2e' }}>{alert.title}</div>
                            <span style={{ padding: '3px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 'bold', backgroundColor: alert.severity === 'high' ? '#f8d7da' : '#fff3cd', color: alert.severity === 'high' ? '#721c24' : '#856404' }}>
                              {alert.severity}
                            </span>
                          </div>
                          <div style={{ marginTop: '6px', color: '#555', fontSize: '13px' }}>{alert.message}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Customer Psychology */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>🧠 Customer Psychology</h3>
                  </div>

                  <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Most Clicked Products</div>
                      <div style={{ maxHeight: '250px', overflow: 'auto' }}>
                        {(analyticsData.customerPsychology?.topClickedProducts || []).slice(0, 8).map((item) => (
                          <div key={item.productId} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                            <span style={{ color: '#333' }}>{item.productName}</span>
                            <b style={{ color: '#0e7a6d' }}>{item.clicks}</b>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Viewed But Not Bought</div>
                      <div style={{ maxHeight: '250px', overflow: 'auto' }}>
                        {(analyticsData.customerPsychology?.viewedNotBoughtProducts || []).slice(0, 8).map((item) => (
                          <div key={item.productId} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ color: '#333' }}>{item.productName}</span>
                            <span style={{ fontSize: '12px', color: '#777' }}>Views: {item.views} | Sold: {item.soldQty} | CVR: {item.conversionRate}%</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Added to Cart Then Abandoned</div>
                      <div style={{ maxHeight: '250px', overflow: 'auto' }}>
                        {(analyticsData.customerPsychology?.cartAbandonmentProducts || []).slice(0, 8).map((item) => (
                          <div key={item.productId} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ color: '#333' }}>{item.productName}</span>
                            <span style={{ fontSize: '12px', color: '#777' }}>Abandoned Qty: {item.abandonedQty} | Rate: {item.abandonmentRate}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div style={{ padding: '0 16px 16px 16px' }}>
                    <div style={s.tableWrap}>
                      <table style={s.table}>
                        <thead>
                          <tr style={s.thead}>
                            {['Checkout Step', 'Users', 'Drop-off', 'Drop-off Rate'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {(analyticsData.customerPsychology?.checkoutDropoff || []).map((row, i) => (
                            <tr key={`${row.step}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                              <td style={s.td}>{row.step.replaceAll('_', ' ')}</td>
                              <td style={s.td}>{row.count}</td>
                              <td style={s.td}>{row.dropOff}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: row.dropOffRate >= 40 ? '#e74c3c' : '#8f4e14' }}>{row.dropOffRate}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Profit Dashboard */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>💹 Profit Dashboard</h3>
                  </div>

                  <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Revenue</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#0e7a6d' }}>Rs. {(analyticsData.profitDashboard?.summary?.totalRevenue || 0).toLocaleString()}</div>
                    </div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Product Cost</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#8f4e14' }}>Rs. {(analyticsData.profitDashboard?.summary?.totalProductCost || 0).toLocaleString()}</div>
                    </div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Shipping Cost</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#8f4e14' }}>Rs. {(analyticsData.profitDashboard?.summary?.totalShippingCost || 0).toLocaleString()}</div>
                    </div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Marketing Cost</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#8f4e14' }}>Rs. {(analyticsData.profitDashboard?.summary?.totalMarketingCost || 0).toLocaleString()}</div>
                    </div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Net Profit</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>Rs. {(analyticsData.profitDashboard?.summary?.totalNetProfit || 0).toLocaleString()}</div>
                    </div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ fontSize: '12px', color: '#666', textTransform: 'uppercase', fontWeight: 'bold' }}>Net Margin</div>
                      <div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.profitDashboard?.summary?.netProfitMargin || 0}%</div>
                    </div>
                  </div>

                  <div style={{ padding: '0 16px 16px 16px' }}>
                    <div style={s.tableWrap}>
                      <table style={s.table}>
                        <thead>
                          <tr style={s.thead}>
                            {['Product', 'Units Sold', 'Selling Price', 'Revenue', 'Product Cost', 'Shipping', 'Marketing', 'Net Profit', 'Margin %'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {(analyticsData.profitDashboard?.byProduct || []).slice(0, 15).map((row, i) => (
                            <tr key={`${row.productId}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                              <td style={s.td}>{row.productName}</td>
                              <td style={s.td}>{row.unitsSold}</td>
                              <td style={s.td}>Rs. {Number(row.sellingPrice || 0).toLocaleString()}</td>
                              <td style={s.td}>Rs. {Number(row.revenue || 0).toLocaleString()}</td>
                              <td style={s.td}>Rs. {Number(row.productCost || 0).toLocaleString()}</td>
                              <td style={s.td}>Rs. {Number(row.shippingCost || 0).toLocaleString()}</td>
                              <td style={s.td}>Rs. {Number(row.marketingCost || 0).toLocaleString()}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: Number(row.netProfit || 0) >= 0 ? '#0e7a6d' : '#e74c3c' }}>Rs. {Number(row.netProfit || 0).toLocaleString()}</td>
                              <td style={s.td}>{row.marginPercent}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Customer Segmentation */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>👥 Customer Segmentation</h3>
                  </div>

                  <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>VIP Customers</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.customerSegmentation?.summary?.vipCount || 0}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Repeat Customers</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.customerSegmentation?.summary?.repeatCount || 0}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>High Spenders</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.customerSegmentation?.summary?.highSpenderCount || 0}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Inactive Customers</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.customerSegmentation?.summary?.inactiveCount || 0}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Cart Abandoners</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#1a1a2e' }}>{analyticsData.customerSegmentation?.summary?.cartAbandonerCount || 0}</div></div>
                  </div>

                  <div style={{ padding: '0 16px 16px 16px' }}>
                    <div style={s.tableWrap}>
                      <table style={s.table}>
                        <thead>
                          <tr style={s.thead}>
                            {['High Spender', 'Email', 'Total Spent', 'Orders', 'Last Order'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {(analyticsData.customerSegmentation?.highSpenders || []).slice(0, 12).map((row, i) => (
                            <tr key={`${row.userId}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                              <td style={s.td}>{row.name}</td>
                              <td style={s.td}>{row.email}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: '#0e7a6d' }}>Rs. {Number(row.totalSpent || 0).toLocaleString()}</td>
                              <td style={s.td}>{row.totalOrders}</td>
                              <td style={s.td}>{row.lastOrderAt ? new Date(row.lastOrderAt).toLocaleDateString() : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Search Intelligence */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>🔎 Search Intelligence</h3>
                  </div>

                  <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Most Searched Keywords</div>
                      <div style={{ maxHeight: '220px', overflow: 'auto' }}>
                        {(analyticsData.searchIntelligence?.topKeywords || []).slice(0, 10).map((row, i) => (
                          <div key={`${row.keyword}-${i}`} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', justifyContent: 'space-between' }}>
                            <span>{row.keyword}</span><b>{row.count}</b>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Searches With No Results</div>
                      <div style={{ maxHeight: '220px', overflow: 'auto' }}>
                        {(analyticsData.searchIntelligence?.noResultSearches || []).slice(0, 10).map((row, i) => (
                          <div key={`${row.keyword}-${i}`} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', justifyContent: 'space-between' }}>
                            <span>{row.keyword}</span><b style={{ color: '#e74c3c' }}>{row.count}</b>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Trending Searches (7 days)</div>
                      <div style={{ maxHeight: '220px', overflow: 'auto' }}>
                        {(analyticsData.searchIntelligence?.trendingSearches || []).slice(0, 10).map((row, i) => (
                          <div key={`${row.keyword}-trend-${i}`} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', justifyContent: 'space-between' }}>
                            <span>{row.keyword}</span><b style={{ color: '#0e7a6d' }}>{row.count}</b>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ border: '1px solid #ececec', borderRadius: '10px', overflow: 'hidden' }}>
                      <div style={{ padding: '10px 12px', backgroundColor: '#fafafa', fontWeight: 'bold', fontSize: '13px' }}>Misspelled Search Patterns</div>
                      <div style={{ maxHeight: '220px', overflow: 'auto' }}>
                        {(analyticsData.searchIntelligence?.misspelledSearches || []).slice(0, 10).map((row, i) => (
                          <div key={`${row.originalKeyword}-${i}`} style={{ padding: '10px 12px', borderTop: '1px solid #f3f3f3', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span><b>{row.originalKeyword}</b> → {row.correctedKeyword}</span>
                            <span style={{ fontSize: '12px', color: '#777' }}>Count: {row.count}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Return / Refund Analytics */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>↩️ Return & Refund Analytics</h3>
                  </div>

                  <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Returned Orders</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold' }}>{analyticsData.returnRefundAnalytics?.summary?.totalReturnedOrders || 0}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Refund Loss</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold', color: '#e74c3c' }}>Rs. {(analyticsData.returnRefundAnalytics?.summary?.refundLoss || 0).toLocaleString()}</div></div>
                    <div style={{ border: '1px solid #eee', borderRadius: '10px', padding: '12px' }}><div style={{ fontSize: '12px', color: '#666' }}>Defective Returns</div><div style={{ marginTop: '6px', fontSize: '22px', fontWeight: 'bold' }}>{analyticsData.returnRefundAnalytics?.summary?.defectiveCount || 0}</div></div>
                  </div>

                  <div style={{ padding: '0 16px 16px 16px' }}>
                    <div style={s.tableWrap}>
                      <table style={s.table}>
                        <thead>
                          <tr style={s.thead}>
                            {['Product', 'Returns', 'Refunded Amount', 'Defective Returns'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {(analyticsData.returnRefundAnalytics?.mostReturnedProducts || []).slice(0, 12).map((row, i) => (
                            <tr key={`${row.productId}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                              <td style={s.td}>{row.productName}</td>
                              <td style={s.td}>{row.returns}</td>
                              <td style={s.td}>Rs. {Number(row.refundedAmount || 0).toLocaleString()}</td>
                              <td style={s.td}>{row.defectiveReturns || 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Supplier / Vendor Intelligence */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>🏭 Supplier Intelligence</h3>
                  </div>
                  <div style={s.tableWrap}>
                    <table style={s.table}>
                      <thead>
                        <tr style={s.thead}>
                          {['Supplier', 'Products', 'Revenue', 'Margin', 'Avg Margin %', 'Avg Delivery Days', 'Quality Score', 'Quality Issues'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {(analyticsData.supplierIntelligence?.suppliers || []).slice(0, 12).map((row, i) => (
                          <tr key={`${row.supplier}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                            <td style={s.td}>{row.supplier}</td>
                            <td style={s.td}>{row.products}</td>
                            <td style={s.td}>Rs. {Number(row.revenue || 0).toLocaleString()}</td>
                            <td style={s.td}>Rs. {Number(row.margin || 0).toLocaleString()}</td>
                            <td style={s.td}>{row.avgMarginRate}%</td>
                            <td style={s.td}>{row.avgDeliveryDays}</td>
                            <td style={s.td}>{row.avgQualityScore}</td>
                            <td style={{ ...s.td, color: row.qualityIssues > 0 ? '#e74c3c' : '#2ecc71', fontWeight: 'bold' }}>{row.qualityIssues}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Marketing Attribution */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>📣 Marketing Attribution</h3>
                  </div>
                  <div style={s.tableWrap}>
                    <table style={s.table}>
                      <thead>
                        <tr style={s.thead}>
                          {['Source', 'Orders', 'Revenue'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {(analyticsData.marketingAttribution || []).map((row, i) => (
                          <tr key={`${row.source}-${i}`} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                            <td style={s.td}>{row.source}</td>
                            <td style={s.td}>{row.orders}</td>
                            <td style={{ ...s.td, fontWeight: 'bold', color: '#0e7a6d' }}>Rs. {Number(row.revenue || 0).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Best Sellers */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>Top Selling Products (Last 30 Days)</h3>
                  </div>
                  <div style={s.tableWrap}>
                    <table style={s.table}>
                      <thead>
                        <tr style={s.thead}>
                          {['Product', 'Qty Sold', 'Revenue'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {(analyticsData.bestSellers || []).map((item, i) => (
                          <tr key={i} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                            <td style={s.td}>{item.productName}</td>
                            <td style={s.td}>{item.totalQuantitySold}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: '#0e7a6d' }}>Rs. {item.totalRevenue?.toLocaleString() || '0'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Low Stock Products */}
                {(analyticsData.lowStockProducts || []).length > 0 && (
                  <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                    <div style={{ padding: '16px', borderBottom: '1px solid #eee', backgroundColor: '#fff3cd' }}>
                      <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#856404' }}>⚠️ Low Stock Products</h3>
                    </div>
                    <div style={s.tableWrap}>
                      <table style={s.table}>
                        <thead>
                          <tr style={s.thead}>
                            {['Product', 'Stock', 'Fabric'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                          </tr>
                        </thead>
                        <tbody>
                          {analyticsData.lowStockProducts.map((item, i) => (
                            <tr key={i} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                              <td style={s.td}>{item.name}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: item.stock === 0 ? '#e74c3c' : '#f0ad4e' }}>{item.stock}</td>
                              <td style={s.td}>{item.fabricType}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Payment Methods */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>Payment Methods</h3>
                  </div>
                  <div style={s.tableWrap}>
                    <table style={s.table}>
                      <thead>
                        <tr style={s.thead}>
                          {['Method', 'Orders', 'Revenue'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {(analyticsData.paymentMethods || []).map((item, i) => (
                          <tr key={i} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                            <td style={s.td}>{item._id || 'Unknown'}</td>
                            <td style={s.td}>{item.count}</td>
                              <td style={{ ...s.td, fontWeight: 'bold', color: '#0e7a6d' }}>Rs. {item.revenue?.toLocaleString() || '0'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Recent Orders */}
                <div style={{ backgroundColor: '#fff', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                  <div style={{ padding: '16px', borderBottom: '1px solid #eee' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#1a1a2e' }}>Recent Orders (Last 20)</h3>
                  </div>
                  <div style={s.tableWrap}>
                    <table style={s.table}>
                      <thead>
                        <tr style={s.thead}>
                          {['Customer', 'Order Date', 'Amount', 'Status', 'Payment'].map(h => (<th key={h} style={s.th}>{h}</th>))}
                        </tr>
                      </thead>
                      <tbody>
                        {(analyticsData.recentOrders || []).map((order, i) => (
                          <tr key={i} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa' }}>
                            <td style={s.td}>{order.user?.name || order.shippingAddress?.fullName || 'Guest Customer'}</td>
                            <td style={s.td}>{new Date(order.createdAt).toLocaleDateString()}</td>
                            <td style={s.td}>Rs. {order.totalAmount?.toLocaleString() || '0'}</td>
                            <td style={s.td}><span style={{ backgroundColor: order.orderStatus === 'Delivered' ? '#d4edda' : '#fff3cd', color: order.orderStatus === 'Delivered' ? '#155724' : '#856404', padding: '4px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 'bold' }}>{order.orderStatus}</span></td>
                            <td style={s.td}>{order.paymentStatus}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <div style={{ textAlign: 'center', padding: '40px', color: '#666' }}>No analytics data available</div>
            )}
          </>
        )}

        {/* ── AI ROOM STYLIST CONTROL TAB ── */}
        {tab === 'room_stylist' && (
          <>
            <h2 style={s.heading}>🎨 AI Room Stylist Control Center</h2>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '22px' }}>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Feature Status</div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: roomConfig.isEnabled ? '#0e7a6d' : '#e74c3c', marginTop: '6px' }}>
                  {roomConfig.isEnabled ? '🟢 Active on Store' : '🔴 Paused'}
                </div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Total Room Analyses</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#1a1a2e', marginTop: '6px' }}>
                  {roomConfigLoading ? '...' : roomConfig.totalAnalyses}
                </div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Last Used</div>
                <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#555', marginTop: '10px' }}>
                  {roomConfig.lastAnalyzedAt ? new Date(roomConfig.lastAnalyzedAt).toLocaleString() : 'No scans yet'}
                </div>
              </div>
            </div>

            <div style={s.formCard}>
              <h3 style={{ marginTop: 0, color: '#1a1a2e' }}>Stylist Rules & Catalog Controls</h3>
              <form onSubmit={handleSaveRoomConfig}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', marginBottom: '18px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={roomConfig.isEnabled}
                      onChange={(e) => setRoomConfig({ ...roomConfig, isEnabled: e.target.checked })}
                    />
                    <span>Enable AI Room Stylist for Customers (`/room-stylist`)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={roomConfig.includeOutOfStock}
                      onChange={(e) => setRoomConfig({ ...roomConfig, includeOutOfStock: e.target.checked })}
                    />
                    <span>Allow recommending Out-of-Stock products</span>
                  </label>
                </div>

                <div style={s.grid2}>
                  <div>
                    <label style={s.label}>Max Recommended Products (1–8)</label>
                    <input
                      type="number"
                      min="1"
                      max="8"
                      style={s.input}
                      value={roomConfig.maxRecommendations}
                      onChange={(e) => setRoomConfig({ ...roomConfig, maxRecommendations: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={s.label}>Demo Preview Mode</label>
                    <select
                      style={s.input}
                      value={roomConfig.previewMode}
                      onChange={(e) => setRoomConfig({ ...roomConfig, previewMode: e.target.value })}
                    >
                      <option value="ai_and_moodboard">AI Concept Render + Moodboard Fallback</option>
                      <option value="moodboard_only">Fast Room Moodboard Overlay Only</option>
                      <option value="ai_only">AI Preview Image Only</option>
                    </select>
                  </div>
                </div>

                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Allowed Product Categories (leave all unchecked to allow every category)</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '6px' }}>
                    {categories.map((cat) => {
                      const checked = roomConfig.allowedCategories.includes(cat._id);
                      return (
                        <label key={cat._id} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '999px', border: '1px solid #ddd', background: checked ? '#e8f7f4' : '#fff', cursor: 'pointer', fontSize: '13px' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...roomConfig.allowedCategories, cat._id]
                                : roomConfig.allowedCategories.filter((id) => id !== cat._id);
                              setRoomConfig({ ...roomConfig, allowedCategories: next });
                            }}
                          />
                          <span>{cat.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div style={s.grid2}>
                  <div>
                    <label style={s.label}>Room Type Options (comma separated)</label>
                    <input
                      style={s.input}
                      value={roomConfig.roomTypesText}
                      onChange={(e) => setRoomConfig({ ...roomConfig, roomTypesText: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={s.label}>Style Preset Options (comma separated)</label>
                    <input
                      style={s.input}
                      value={roomConfig.stylePresetsText}
                      onChange={(e) => setRoomConfig({ ...roomConfig, stylePresetsText: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Custom Brand Styling Instructions for AI</label>
                  <textarea
                    style={{ ...s.input, minHeight: '90px', resize: 'vertical' }}
                    placeholder="e.g. Prioritize breathable Pakistani cotton bedsheets for bright rooms and blackout velvet curtains for large windows..."
                    value={roomConfig.customInstructions}
                    onChange={(e) => setRoomConfig({ ...roomConfig, customInstructions: e.target.value })}
                  />
                </div>

                <button type="submit" style={s.saveBtn} disabled={roomConfigSaving}>
                  {roomConfigSaving ? 'Saving Settings...' : '💾 Save AI Room Stylist Settings'}
                </button>
              </form>
            </div>

            {roomConfig.recentLogs?.length > 0 && (
              <div style={{ marginTop: '22px' }}>
                <h3 style={{ color: '#1a1a2e' }}>Recent Customer Room Styling Requests</h3>
                <div style={s.tableWrap}>
                  <table style={s.table}>
                    <thead>
                      <tr style={s.thead}>
                        {['Room Type', 'Style', 'AI Provider', 'Recommended Store Products', 'Time'].map(h => (
                          <th key={h} style={s.th}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {roomConfig.recentLogs.map((log, idx) => (
                        <tr key={idx} style={{ backgroundColor: idx % 2 === 0 ? '#fff' : '#fafafa' }}>
                          <td style={s.td}><b>{log.roomType}</b></td>
                          <td style={s.td}>{log.stylePreference}</td>
                          <td style={s.td}>{log.provider}</td>
                          <td style={s.td}>{(log.recommendedProductNames || []).join(', ') || '—'}</td>
                          <td style={s.td}>{log.createdAt ? new Date(log.createdAt).toLocaleString() : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {/* ── EMAIL CAMPAIGNS TAB (BREVO) ── */}
        {tab === 'campaigns' && (
          <>
            <h2 style={s.heading}>📧 Promotional & Offer Emails (Brevo)</h2>

            {/* Brevo Connection Diagnostics & Test */}
            <div style={{ ...s.formCard, marginBottom: '20px', borderLeft: `4px solid ${emailStatus?.hasBrevoKey && emailStatus?.senderEmail ? '#0e7a6d' : '#e67e22'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: '0 0 6px', color: '#1a1a2e' }}>Brevo Delivery Diagnostics</h3>
                  <div style={{ fontSize: '13px', color: '#555' }}>
                    Provider: <b>{emailStatus?.provider || 'checking...'}</b> • Brevo API Key:{' '}
                    <b style={{ color: emailStatus?.hasBrevoKey ? '#0e7a6d' : '#e74c3c' }}>
                      {emailStatus?.hasBrevoKey ? 'Configured' : 'Missing on Render'}
                    </b>{' '}
                    • Sender: <b>{emailStatus?.senderEmail || 'Missing BREVO_SENDER_EMAIL'}</b>
                  </div>
                </div>
                <form onSubmit={handleSendTestEmail} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="email"
                    placeholder="Test recipient email"
                    value={testEmailInput}
                    onChange={(e) => setTestEmailInput(e.target.value)}
                    style={{ ...s.input, width: '220px' }}
                    required
                  />
                  <button type="submit" style={s.editBtn} disabled={testEmailBusy}>
                    {testEmailBusy ? 'Testing...' : 'Send Test Email'}
                  </button>
                </form>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '16px', marginBottom: '22px' }}>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>All Opt-in Customers</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#1a1a2e', marginTop: '6px' }}>
                  {audienceLoading ? '...' : (audienceData?.counts?.allCustomers || 0)}
                </div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Verified Customers</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#0e7a6d', marginTop: '6px' }}>
                  {audienceLoading ? '...' : (audienceData?.counts?.verifiedCustomers || 0)}
                </div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Newsletter Subscribers</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#b86224', marginTop: '6px' }}>
                  {audienceLoading ? '...' : (audienceData?.counts?.newsletterSubscribers || 0)}
                </div>
              </div>
            </div>

            <div style={s.formCard}>
              <h3 style={{ marginTop: 0, color: '#1a1a2e' }}>Compose E-Commerce Offer Campaign</h3>
              <form onSubmit={handleSendCampaign}>
                <div style={s.grid2}>
                  <div>
                    <label style={s.label}>Target Audience</label>
                    <select
                      style={s.input}
                      value={campaignForm.audience}
                      onChange={(e) => setCampaignForm({ ...campaignForm, audience: e.target.value })}
                    >
                      <option value="all_active">All Active Customers & Subscribers (Recommended)</option>
                      <option value="verified_customers">Verified Opt-In Customers Only</option>
                      <option value="newsletter_subscribers">Newsletter Subscribers Only</option>
                      <option value="manual_emails">Custom Email List (comma separated)</option>
                      <option value="test_email">Send Single Test Email</option>
                    </select>
                  </div>
                  {campaignForm.audience === 'test_email' ? (
                    <div>
                      <label style={s.label}>Test Email Address</label>
                      <input
                        type="email"
                        style={s.input}
                        placeholder="you@example.com"
                        value={campaignForm.testEmail}
                        onChange={(e) => setCampaignForm({ ...campaignForm, testEmail: e.target.value })}
                        required
                      />
                    </div>
                  ) : campaignForm.audience === 'manual_emails' ? (
                    <div>
                      <label style={s.label}>Recipient Emails (comma separated)</label>
                      <input
                        type="text"
                        style={s.input}
                        placeholder="a@example.com, b@example.com"
                        value={campaignForm.manualEmails}
                        onChange={(e) => setCampaignForm({ ...campaignForm, manualEmails: e.target.value })}
                        required
                      />
                    </div>
                  ) : (
                    <div>
                      <label style={s.label}>Discount Badge (optional)</label>
                      <input
                        style={s.input}
                        placeholder="e.g. FLAT 20% OFF THIS WEEKEND"
                        value={campaignForm.discountText}
                        onChange={(e) => setCampaignForm({ ...campaignForm, discountText: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                <div style={s.grid2}>
                  <div>
                    <label style={s.label}>Email Subject *</label>
                    <input
                      style={s.input}
                      placeholder="e.g. Eid Luxury Bedding Sale — Up to 20% Off!"
                      value={campaignForm.subject}
                      onChange={(e) => setCampaignForm({ ...campaignForm, subject: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label style={s.label}>Banner Headline</label>
                    <input
                      style={s.input}
                      placeholder="e.g. Refresh Your Bedroom for Less"
                      value={campaignForm.headline}
                      onChange={(e) => setCampaignForm({ ...campaignForm, headline: e.target.value })}
                    />
                  </div>
                </div>

                <div style={s.grid2}>
                  <div>
                    <label style={s.label}>Promo / Coupon Code (optional)</label>
                    <input
                      style={s.input}
                      placeholder="e.g. BEDDING20"
                      value={campaignForm.promoCode}
                      onChange={(e) => setCampaignForm({ ...campaignForm, promoCode: e.target.value.toUpperCase() })}
                    />
                  </div>
                  <div>
                    <label style={s.label}>Button Link Path</label>
                    <input
                      style={s.input}
                      placeholder="/products"
                      value={campaignForm.ctaPath}
                      onChange={(e) => setCampaignForm({ ...campaignForm, ctaPath: e.target.value })}
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '16px' }}>
                  <label style={s.label}>Offer Message *</label>
                  <textarea
                    style={{ ...s.input, minHeight: '120px', resize: 'vertical' }}
                    placeholder="Write your promotional announcement, featured collection highlights, and offer validity..."
                    value={campaignForm.message}
                    onChange={(e) => setCampaignForm({ ...campaignForm, message: e.target.value })}
                    required
                  />
                </div>

                {campaignResult && (
                  <div style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    marginBottom: '14px',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    backgroundColor: campaignResult.type === 'success' ? '#e7f7ef' : '#ffe9e7',
                    color: campaignResult.type === 'success' ? '#0e5a47' : '#842b22',
                    border: `1px solid ${campaignResult.type === 'success' ? '#b5e4ce' : '#efc5bf'}`
                  }}>
                    {campaignResult.text}
                  </div>
                )}

                <button type="submit" style={s.saveBtn} disabled={campaignBusy}>
                  {campaignBusy ? '⏳ Sending Offer Emails...' : '✉️ Send Offer Email via Brevo'}
                </button>
              </form>
            </div>

            {audienceData?.subscribers?.length > 0 && (
              <div style={{ ...s.formCard, marginTop: '20px' }}>
                <h3 style={{ marginTop: 0, color: '#1a1a2e' }}>
                  Current Opted-In Recipient List ({audienceData.subscribers.length})
                </h3>
                <p style={{ margin: '0 0 12px', fontSize: '12.5px', color: '#666' }}>
                  Note: Brevo promotional emails can land in Gmail's <b>Promotions</b> or <b>Spam</b> tab if your sender domain isn't authenticated yet.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', maxHeight: '160px', overflowY: 'auto' }}>
                  {audienceData.subscribers.map((sub, idx) => (
                    <span key={`${sub.email}-${idx}`} style={{ padding: '5px 10px', borderRadius: '999px', backgroundColor: '#f3f6f8', border: '1px solid #e1e6ea', fontSize: '12px', color: '#333' }}>
                      {sub.email}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* ── SERVER STORAGE & COUPONS TAB ── */}
        {tab === 'storage' && (
          <>
            <h2 style={s.heading}>🗄️ Server Image Storage & Coupons (MongoDB)</h2>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '22px' }}>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Images in MongoDB</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#0e7a6d', marginTop: '6px' }}>
                  {storageStats?.dbImagesCount ?? '...'}
                </div>
                <div style={{ fontSize: '12px', color: '#777', marginTop: '4px' }}>
                  {storageStats ? `${storageStats.dbImagesSizeMb} MB stored persistently` : 'Loading...'}
                </div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Repo / Disk Uploads</div>
                <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#1a1a2e', marginTop: '6px' }}>
                  {storageStats?.diskFilesCount ?? '...'}
                </div>
                <div style={{ fontSize: '12px', color: '#777', marginTop: '4px' }}>Auto-synced on startup</div>
              </div>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>Cloudinary CDN</div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: storageStats?.cloudinaryEnabled ? '#0e7a6d' : '#b86224', marginTop: '6px' }}>
                  {storageStats?.cloudinaryEnabled ? 'Connected' : 'MongoDB Active'}
                </div>
                <div style={{ fontSize: '12px', color: '#777', marginTop: '4px' }}>
                  {storageStats?.cloudinaryEnabled ? 'Uploading to Cloudinary' : 'Persisting images in MongoDB'}
                </div>
              </div>
            </div>

            <div style={{ ...s.formCard, marginBottom: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ margin: '0 0 6px', color: '#1a1a2e' }}>Sync Local Uploads to MongoDB</h3>
                  <p style={{ margin: 0, fontSize: '13px', color: '#555' }}>
                    Ensures all images in `backend/uploads/` are stored inside MongoDB so nothing is ever lost on Render restarts.
                  </p>
                </div>
                <button type="button" style={s.saveBtn} onClick={handleMigrateUploads} disabled={migratingUploads}>
                  {migratingUploads ? 'Syncing to MongoDB...' : '☁️ Sync All Images to MongoDB'}
                </button>
              </div>
            </div>

            <div style={s.formCard}>
              <h3 style={{ marginTop: 0, color: '#1a1a2e' }}>🎟️ Store Coupon Codes (MongoDB)</h3>
              <form onSubmit={handleSaveCoupon} style={{ marginBottom: '18px' }}>
                <div style={s.grid3}>
                  <div>
                    <label style={s.label}>Coupon Code *</label>
                    <input
                      style={s.input}
                      placeholder="e.g. EID25"
                      value={couponForm.code}
                      onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                      required
                    />
                  </div>
                  <div>
                    <label style={s.label}>Discount % (1–90) *</label>
                    <input
                      type="number"
                      min="1"
                      max="90"
                      style={s.input}
                      placeholder="15"
                      value={couponForm.discountPercent}
                      onChange={(e) => setCouponForm({ ...couponForm, discountPercent: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label style={s.label}>Description</label>
                    <input
                      style={s.input}
                      placeholder="Weekend Bedding Offer"
                      value={couponForm.description}
                      onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
                    />
                  </div>
                </div>
                <button type="submit" style={s.saveBtn} disabled={couponSaving}>
                  {couponSaving ? 'Saving...' : '+ Save Coupon Code'}
                </button>
              </form>

              <div style={s.tableWrap}>
                <table style={s.table}>
                  <thead>
                    <tr style={s.thead}>
                      {['Code', 'Discount %', 'Description', 'Status', 'Action'].map(h => <th key={h} style={s.th}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {coupons.map((c, idx) => (
                      <tr key={c._id} style={{ backgroundColor: idx % 2 === 0 ? '#fff' : '#fafafa' }}>
                        <td style={s.td}><b>{c.code}</b></td>
                        <td style={s.td}>{c.discountPercent}%</td>
                        <td style={s.td}>{c.description || '—'}</td>
                        <td style={s.td}>{c.isActive ? 'Active' : 'Inactive'}</td>
                        <td style={s.td}>
                          <button type="button" style={s.delBtn} onClick={() => handleDeleteCoupon(c._id)}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ── COMPLAINTS & SUPPORT TAB ── */}
        {tab === 'support' && (
          <>
            <div style={s.header}>
              <div>
                <h2 style={s.heading}>🎧 Complaints & Customer Support</h2>
                <div style={{ fontSize: '12.5px', color: '#666', marginTop: '4px' }}>
                  WhatsApp complaints, low delivery ratings, human handovers, and Contact Form messages — all in one inbox.
                </div>
              </div>
              <button type="button" style={s.editBtn} onClick={() => loadTickets(ticketFilter)}>
                🔄 Refresh
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '14px', marginBottom: '20px' }}>
              {[
                { label: 'Open Tickets', value: ticketCounts.open, color: '#e74c3c' },
                { label: 'In Progress', value: ticketCounts.inProgress, color: '#e67e22' },
                { label: 'Resolved', value: ticketCounts.resolved, color: '#0e7a6d' },
                { label: 'Bot Paused Chats', value: ticketCounts.humanPausedCount, color: '#6c5ce7' }
              ].map((card) => (
                <div key={card.label} style={{ backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '12px', padding: '16px' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 'bold', color: '#666', textTransform: 'uppercase' }}>{card.label}</div>
                  <div style={{ fontSize: '28px', fontWeight: 800, color: card.color, marginTop: '6px' }}>{card.value}</div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
              {['All', 'Open', 'In Progress', 'Resolved'].map((statusOpt) => (
                <button
                  key={statusOpt}
                  type="button"
                  onClick={() => { setTicketFilter(statusOpt); loadTickets(statusOpt); }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '999px',
                    border: '1px solid #d5dce0',
                    backgroundColor: ticketFilter === statusOpt ? '#1a1a2e' : '#fff',
                    color: ticketFilter === statusOpt ? '#fff' : '#333',
                    cursor: 'pointer',
                    fontSize: '13px',
                    fontWeight: 600
                  }}
                >
                  {statusOpt}
                </button>
              ))}
            </div>

            {ticketsLoading ? (
              <div style={{ padding: '36px', textAlign: 'center', color: '#666' }}>Loading support tickets...</div>
            ) : tickets.length === 0 ? (
              <div style={{ ...s.formCard, textAlign: 'center', color: '#666', padding: '36px' }}>
                No support tickets in this view. 🎉
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {tickets.map((t) => {
                  const sevBg = t.severity === 'high' ? '#ffe9e7' : t.severity === 'medium' ? '#fff4e5' : '#eef5f8';
                  const sevColor = t.severity === 'high' ? '#a62c22' : t.severity === 'medium' ? '#a85a00' : '#2c5d73';
                  const hasWhatsapp = Boolean(t.chatId || t.customerPhone);
                  const busy = ticketBusyId === t._id;
                  return (
                    <div key={t._id} style={{ ...s.formCard, borderLeft: `4px solid ${t.status === 'Resolved' ? '#2ecc71' : t.severity === 'high' ? '#e74c3c' : '#f0ad4e'}` }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontWeight: 800, fontSize: '15px', color: '#1a1a2e' }}>{t.ticketNumber}</span>
                          <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 700, backgroundColor: sevBg, color: sevColor }}>
                            {t.severity.toUpperCase()}
                          </span>
                          <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600, backgroundColor: '#f1f3f5', color: '#333' }}>
                            {t.category}
                          </span>
                          <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', backgroundColor: '#e8f4f8', color: '#145a73' }}>
                            {t.source === 'whatsapp' ? '💬 WhatsApp' : t.source === 'delivery_rating' ? `⭐ Rating ${t.rating}/5` : '🌐 Contact Form'}
                          </span>
                          {t.isBotPaused && (
                            <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 700, backgroundColor: '#efeaff', color: '#5b3cc4' }}>
                              ⏸️ AI Bot Paused
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '12px', color: '#777' }}>
                          {t.createdAt ? new Date(t.createdAt).toLocaleString() : ''}
                        </div>
                      </div>

                      <div style={{ fontSize: '13px', color: '#444', marginBottom: '10px', display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
                        {t.customerName && <span><b>Name:</b> {t.customerName}</span>}
                        {t.customerPhone && <span><b>Phone:</b> +{t.customerPhone}</span>}
                        {t.customerEmail && <span><b>Email:</b> {t.customerEmail}</span>}
                        {t.orderShortId && <span><b>Order:</b> #{t.orderShortId}</span>}
                      </div>

                      <div style={{ backgroundColor: '#fafafa', border: '1px solid #ececec', borderRadius: '8px', padding: '12px', fontSize: '13.5px', color: '#222', whiteSpace: 'pre-wrap', marginBottom: '12px' }}>
                        {t.subject ? `Subject: ${t.subject}\n` : ''}{t.message}
                      </div>

                      {Array.isArray(t.followUps) && t.followUps.length > 0 && (
                        <div style={{ marginBottom: '12px', paddingLeft: '12px', borderLeft: '2px solid #d7dfe4', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {t.followUps.map((f, idx) => (
                            <div key={idx} style={{ fontSize: '12.5px', color: f.sender === 'admin' ? '#0e7a6d' : '#333' }}>
                              <b>{f.sender === 'admin' ? 'Admin (WhatsApp):' : 'Customer:'}</b> {f.text}{' '}
                              <span style={{ color: '#999', fontSize: '11px' }}>({f.ts ? new Date(f.ts).toLocaleString() : ''})</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '10px' }}>
                        <select
                          style={{ ...s.input, width: '160px', padding: '7px 10px' }}
                          value={t.status}
                          disabled={busy}
                          onChange={(e) => handleUpdateTicket(t._id, { status: e.target.value, adminNotes: ticketDraftNotes[t._id] ?? t.adminNotes })}
                        >
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                        </select>
                        <input
                          style={{ ...s.input, flex: 1, minWidth: '220px', padding: '7px 10px' }}
                          placeholder="Internal admin note (e.g. replacement dispatched)..."
                          value={ticketDraftNotes[t._id] ?? ''}
                          onChange={(e) => setTicketDraftNotes((prev) => ({ ...prev, [t._id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          style={s.editBtn}
                          disabled={busy}
                          onClick={() => handleUpdateTicket(t._id, { status: t.status, adminNotes: ticketDraftNotes[t._id] ?? '' })}
                        >
                          Save Note
                        </button>
                        {t.isBotPaused && (
                          <button
                            type="button"
                            style={{ ...s.saveBtn, padding: '7px 14px', fontSize: '12.5px', backgroundColor: '#5b3cc4' }}
                            disabled={busy}
                            onClick={() => handleResumeTicketBot(t._id)}
                          >
                            ▶️ Resume AI Bot
                          </button>
                        )}
                        <button type="button" style={s.delBtn} disabled={busy} onClick={() => handleDeleteTicket(t._id)}>
                          Delete
                        </button>
                      </div>

                      {hasWhatsapp && (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid #f0f0f0', paddingTop: '10px' }}>
                          <input
                            style={{ ...s.input, flex: 1, minWidth: '220px', padding: '7px 10px' }}
                            placeholder="Send direct WhatsApp reply to customer..."
                            value={ticketReplyDrafts[t._id] || ''}
                            onChange={(e) => setTicketReplyDrafts((prev) => ({ ...prev, [t._id]: e.target.value }))}
                          />
                          <button
                            type="button"
                            style={{ ...s.saveBtn, padding: '7px 16px', fontSize: '13px' }}
                            disabled={busy || !String(ticketReplyDrafts[t._id] || '').trim()}
                            onClick={() => handleReplyTicketWhatsapp(t._id)}
                          >
                            💬 Reply on WhatsApp
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ── USERS TAB ── */}
        {tab === 'users' && (
          <>
            <div style={s.header}>
              <div>
                <h2 style={s.heading}>Registered Customers ({users.length})</h2>
                <div style={{ fontSize: '12.5px', color: '#666', marginTop: '4px' }}>
                  Live indicator updates automatically — users with a heartbeat within the last 5 seconds show as <b>Active</b>.
                </div>
              </div>
              <button type="button" style={s.editBtn} onClick={() => { loadUsers(); setNowMs(Date.now()); }}>
                🔄 Refresh Now
              </button>
            </div>
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr style={s.thead}>
                    {['Name', 'Email', 'Phone', 'Live Status (5s)', 'Account', 'Email Verified', 'Offers Opt-In', 'Joined', 'Actions'].map(h => (
                      <th key={h} style={s.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {users.map((u, i) => {
                    const isBlocked = Boolean(u.isBlocked || u.isActive === false);
                    const lastSeenMs = u.lastSeen ? new Date(u.lastSeen).getTime() : 0;
                    const isLiveOnline = typeof u.isLiveOnline === 'boolean'
                      ? (!isBlocked && u.isLiveOnline)
                      : (!isBlocked && lastSeenMs > 0 && (nowMs - lastSeenMs <= 8000));

                    return (
                      <tr key={u._id} style={{ backgroundColor: i % 2 === 0 ? 'white' : '#fafafa', opacity: isBlocked ? 0.65 : 1 }}>
                        <td style={s.td}><b>{u.name}</b></td>
                        <td style={s.td}>{u.email}</td>
                        <td style={s.td}>{u.phone || '—'}</td>
                        <td style={s.td}>
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: '6px',
                            padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 'bold',
                            backgroundColor: isLiveOnline ? '#e6f7ee' : '#f1f3f5',
                            color: isLiveOnline ? '#0d6e42' : '#6c757d'
                          }}>
                            <span>{isLiveOnline ? '🟢' : '⚫'}</span>
                            <span>{isLiveOnline ? 'Active (Live)' : 'Offline'}</span>
                          </span>
                        </td>
                        <td style={s.td}>
                          <span style={{
                            padding: '3px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold',
                            backgroundColor: isBlocked ? '#f8d7da' : '#e8f5e9',
                            color: isBlocked ? '#721c24' : '#1b5e20'
                          }}>
                            {isBlocked ? 'Blocked' : 'Allowed'}
                          </span>
                        </td>
                        <td style={s.td}>
                          <span style={{ backgroundColor: u.isVerified ? '#d4edda' : '#fff3cd', color: u.isVerified ? '#155724' : '#856404', padding: '3px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold' }}>
                            {u.isVerified ? 'Verified' : 'Unverified'}
                          </span>
                        </td>
                        <td style={s.td}>{u.marketingOptIn !== false ? 'Yes' : 'No'}</td>
                        <td style={s.td}>{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td style={s.td}>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button
                              style={s.editBtn}
                              onClick={() => handleToggleVerified(u._id, Boolean(u.isVerified))}
                            >
                              {u.isVerified ? 'Unverify' : '✓ Verify'}
                            </button>
                            <button
                              style={isBlocked ? s.editBtn : s.delBtn}
                              onClick={() => handleToggleBlock(u._id, isBlocked)}
                            >
                              {isBlocked ? '✓ Unblock' : '🚫 Block'}
                            </button>
                            <button
                              style={{ ...s.delBtn, backgroundColor: '#c0392b', color: '#fff' }}
                              onClick={() => handleDeleteUser(u)}
                            >
                              🗑️ Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
          backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
        }}>
          <div style={{
            backgroundColor: '#fff', padding: '24px', borderRadius: '12px', width: '90%', maxWidth: '400px', boxShadow: '0 10px 30px rgba(0,0,0,0.2)'
          }}>
            <h3 style={{ marginTop: 0, marginBottom: '20px', color: '#1a1a2e' }}>Change Password</h3>
            <form onSubmit={handleUpdatePassword} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ position: 'relative' }}>
                <label style={s.label}>Current Password</label>
                <input
                  type={showPasswords ? "text" : "password"}
                  style={{ ...s.input, paddingRight: '40px' }}
                  value={passwordData.currentPassword}
                  onChange={(e) => setPasswordData({...passwordData, currentPassword: e.target.value})}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords(!showPasswords)}
                  style={{ position: 'absolute', right: '10px', top: '32px', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                >
                  {showPasswords ? '🙈' : '👁️'}
                </button>
              </div>
              <div style={{ position: 'relative' }}>
                <label style={s.label}>New Password (min 8 chars, upper+lower+number/symbol)</label>
                <input
                  type={showPasswords ? "text" : "password"}
                  style={{ ...s.input, paddingRight: '40px' }}
                  value={passwordData.newPassword}
                  onChange={(e) => setPasswordData({...passwordData, newPassword: e.target.value})}
                  required
                  minLength="8"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords(!showPasswords)}
                  style={{ position: 'absolute', right: '10px', top: '32px', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                >
                  {showPasswords ? '🙈' : '👁️'}
                </button>
              </div>
              <div style={{ position: 'relative' }}>
                <label style={s.label}>Confirm New Password</label>
                <input
                  type={showPasswords ? "text" : "password"}
                  style={{ ...s.input, paddingRight: '40px' }}
                  value={passwordData.confirmPassword}
                  onChange={(e) => setPasswordData({...passwordData, confirmPassword: e.target.value})}
                  required
                  minLength="6"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords(!showPasswords)}
                  style={{ position: 'absolute', right: '10px', top: '32px', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                >
                  {showPasswords ? '🙈' : '👁️'}
                </button>
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button type="submit" disabled={passwordLoading} style={{...s.submitBtn, flex: 1, marginTop: 0}}>
                  {passwordLoading ? 'Updating...' : 'Update Password'}
                </button>
                <button 
                  type="button" 
                  onClick={() => setShowPasswordModal(false)}
                  style={{...s.sideBtn, backgroundColor: '#eee', color: '#333', textAlign: 'center', flex: 1, marginTop: 0}}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Styles ────────────────────────────────────────────────────────────────────
const s = {
  page: { display: 'flex', minHeight: '100vh', backgroundColor: '#f0f2f5' },
  sidebar: { width: '220px', backgroundColor: '#1a1a2e', padding: '30px 16px', display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: 0, minHeight: '100vh' },
  sideTitle: { color: 'white', fontSize: '18px', marginBottom: '6px' },
  sideUser: { color: '#aaa', fontSize: '13px', marginBottom: '16px' },
  sideBtn: { padding: '12px 16px', borderRadius: '8px', border: 'none', cursor: 'pointer', textAlign: 'left', fontSize: '14px', backgroundColor: 'transparent', color: '#ccc', transition: 'background .2s' },
  sideBtnActive: { backgroundColor: '#e94560', color: 'white' },
  main: { flex: 1, padding: '30px', overflow: 'auto' },
  flash: { padding: '12px 20px', borderRadius: '8px', marginBottom: '20px', fontWeight: 'bold' },
  salePanel: { display: 'flex', justifyContent: 'space-between', gap: '16px', alignItems: 'center', background: 'linear-gradient(135deg, #fff8ef, #fff)', border: '1px solid #efd9c1', borderRadius: '14px', padding: '16px 18px', marginBottom: '20px', boxShadow: '0 8px 20px rgba(0,0,0,0.04)' },
  saleTitle: { fontSize: '16px', fontWeight: 800, color: '#8f4e14', marginBottom: '4px' },
  saleText: { fontSize: '13px', color: '#6e6257', maxWidth: '560px' },
  saleControls: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  saleInput: { width: '92px', padding: '10px 12px', border: '1px solid #d9c7b3', borderRadius: '8px', fontSize: '14px', fontFamily: 'inherit', boxSizing: 'border-box', textAlign: 'center' },
  saleSuffix: { fontWeight: 'bold', color: '#8f4e14' },
  saleBtn: { backgroundColor: '#8f4e14', color: 'white', border: 'none', padding: '10px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' },
  saleClearBtn: { backgroundColor: '#fff3cd', color: '#856404', border: 'none', padding: '10px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' },
  discountDialog: { backgroundColor: '#ffffff', border: '1px solid #efd9c1', borderRadius: '12px', padding: '14px 16px', marginBottom: '20px', boxShadow: '0 8px 20px rgba(0,0,0,0.05)' },
  discountDialogTitle: { fontSize: '16px', fontWeight: 800, color: '#1a1a2e' },
  discountDialogText: { fontSize: '13px', color: '#6e6257', marginTop: '4px', marginBottom: '10px' },
  discountScopeRow: { display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '10px' },
  scopeLabel: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#444' },
  discountDialogActions: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '10px' },
  selectionCount: { fontSize: '12px', color: '#666', fontWeight: 'bold' },
  discountSelectionList: { maxHeight: '220px', overflowY: 'auto', border: '1px solid #eee', borderRadius: '8px', padding: '8px', backgroundColor: '#fcfcfc' },
  discountSelectionItem: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 4px', fontSize: '13px', color: '#333' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' },
  headerActions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' },
  heading: { fontSize: '24px', color: '#1a1a2e', margin: 0 },
  addBtn: { backgroundColor: '#e94560', color: 'white', border: 'none', padding: '10px 20px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '14px' },
  selectToggleBtn: { backgroundColor: '#eaf3ff', color: '#235cab', border: '1px solid #c8dcff', padding: '10px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' },
  bulkClearSelectedBtn: { backgroundColor: '#fff3cd', color: '#856404', border: '1px solid #f0db93', padding: '10px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' },
  bulkClearAllBtn: { backgroundColor: '#f8d7da', color: '#721c24', border: '1px solid #eab7be', padding: '10px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' },
  form: { backgroundColor: 'white', padding: '24px', borderRadius: '12px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' },
  formCard: { backgroundColor: 'white', padding: '24px', borderRadius: '12px', marginBottom: '20px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)', border: '1px solid #ececec' },
  grid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '16px' },
  grid3: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginBottom: '16px' },
  saveBtn: { background: 'linear-gradient(135deg, #0e7a6d, #115e54)', color: '#ffffff', border: 'none', padding: '12px 24px', borderRadius: '10px', cursor: 'pointer', fontWeight: 700, fontSize: '14px', boxShadow: '0 8px 20px rgba(14, 122, 109, 0.25)', display: 'inline-flex', alignItems: 'center', gap: '8px' },
  formTitle: { fontSize: '18px', color: '#1a1a2e', marginTop: 0, marginBottom: '16px' },
  topSubmitRow: { display: 'flex', justifyContent: 'flex-end', marginBottom: '12px' },
  topSubmitBtn: { backgroundColor: '#1a1a2e', color: 'white', border: 'none', padding: '10px 20px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px' },
  editingPreviewRow: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px', padding: '10px', border: '1px solid #efefef', borderRadius: '8px', backgroundColor: '#fcfcfc' },
  editingPreviewImage: { width: '56px', height: '56px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #eee', flexShrink: 0 },
  editingPreviewFallback: { width: '56px', height: '56px', borderRadius: '8px', border: '1px solid #eee', color: '#9a9a9a', fontSize: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', flexShrink: 0 },
  editingPreviewTitle: { fontSize: '14px', fontWeight: 'bold', color: '#1a1a2e' },
  editingPreviewSub: { fontSize: '12px', color: '#666', marginTop: '2px' },
  formSection: { fontSize: '13px', fontWeight: 'bold', color: '#555', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '8px 0 4px', borderBottom: '2px solid #e94560', marginBottom: '16px', marginTop: '8px' },
  formGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' },
  label: { display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#555', marginBottom: '5px' },
  input: { width: '100%', padding: '10px', border: '1px solid #ddd', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', fontFamily: 'inherit' },
  colorAddRow: { display: 'flex', gap: '8px', alignItems: 'center' },
  smallActionBtn: { border: 'none', backgroundColor: '#1a1a2e', color: '#fff', padding: '10px 14px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' },
  variantList: { marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' },
  variantRow: { display: 'flex', gap: '8px', alignItems: 'center' },
  variantInput: { flex: 1, padding: '9px 10px', border: '1px solid #ddd', borderRadius: '6px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' },
  variantRemoveBtn: { border: 'none', backgroundColor: '#f8d7da', color: '#721c24', padding: '9px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' },
  imageGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '10px' },
  imageCard: { border: '1px solid #ececec', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#fff', cursor: 'grab' },
  imageThumb: { width: '100%', height: '90px', objectFit: 'cover', display: 'block' },
  imageMeta: { fontSize: '11px', color: '#666', padding: '6px 8px', borderTop: '1px solid #f1f1f1' },
  removeImageBtn: { width: '100%', border: 'none', backgroundColor: '#f8d7da', color: '#721c24', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', padding: '6px 8px' },
  submitBtn: { marginTop: '16px', backgroundColor: '#1a1a2e', color: 'white', border: 'none', padding: '12px 28px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '15px' },
  tableWrap: { backgroundColor: 'white', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' },
  filterBar: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: '10px', marginBottom: '16px', backgroundColor: '#fff', borderRadius: '10px', padding: '12px', border: '1px solid #eee' },
  table: { width: '100%', borderCollapse: 'collapse' },
  thead: { backgroundColor: '#1a1a2e' },
  th: { padding: '14px 16px', color: 'white', textAlign: 'left', fontSize: '13px', fontWeight: 'bold' },
  td: { padding: '12px 16px', fontSize: '14px', borderBottom: '1px solid #f0f0f0', verticalAlign: 'middle' },
  productInfoCell: { display: 'flex', alignItems: 'center', gap: '10px' },
  productTableThumb: { width: '44px', height: '44px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #ececec', flexShrink: 0 },
  productTableThumbFallback: { width: '44px', height: '44px', borderRadius: '8px', border: '1px solid #ececec', color: '#a0a0a0', fontSize: '9px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', flexShrink: 0 },
  productInfoName: { fontWeight: 'bold', color: '#1a1a2e', lineHeight: 1.25 },
  productInfoHint: { fontSize: '11px', color: '#7d7d7d', marginTop: '2px' },
  editBtn: { backgroundColor: '#fff3cd', color: '#856404', border: 'none', padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', marginRight: '6px', fontSize: '12px' },
  delBtn: { backgroundColor: '#f8d7da', color: '#721c24', border: 'none', padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' },
};

export default AdminPanel;