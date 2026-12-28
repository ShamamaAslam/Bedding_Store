import axios from 'axios';
import { getApiBaseUrl } from './api';

export const ADMIN_SESSION_KEY = 'wf_admin_session';

const AdminAPI = axios.create({ baseURL: getApiBaseUrl() });

AdminAPI.interceptors.request.use((req) => {
  try {
    const stored = sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (stored) {
      const admin = JSON.parse(stored);
      if (admin?.token) {
        req.headers.Authorization = `Bearer ${admin.token}`;
      }
    }
  } catch {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  }
  return req;
});

AdminAPI.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
      if (window.location.pathname !== '/admin/login') {
        window.location.href = '/admin/login';
      }
    }
    return Promise.reject(error);
  }
);

// ── Admin Auth ────────────────────────────────────────────
export const adminLoginRequest = (data) => AdminAPI.post('/admin/login', data);
export const getAdminMe = () => AdminAPI.get('/admin/me');
export const changeAdminPassword = (data) => AdminAPI.put('/admin/change-password', data);

// ── Admin Catalog ─────────────────────────────────────────
export const getProducts = (params) => AdminAPI.get('/products', { params });
export const createProduct = (data) => AdminAPI.post('/products', data);
export const updateProduct = (id, data) => AdminAPI.put(`/products/${id}`, data);
export const deleteProduct = (id) => AdminAPI.delete(`/products/${id}`);

export const getCategories = () => AdminAPI.get('/categories');
export const createCategory = (data) => AdminAPI.post('/categories', data);
export const updateCategory = (id, data) => AdminAPI.put(`/categories/${id}`, data);
export const deleteCategory = (id) => AdminAPI.delete(`/categories/${id}`);

// ── Admin Orders & Customers ──────────────────────────────
export const getAllOrders = () => AdminAPI.get('/orders/admin/all');
export const updateOrderStatus = (id, data) => AdminAPI.put(`/orders/admin/${id}/status`, data);

export const getAllUsers = () => AdminAPI.get('/auth/admin/users');
export const updateUserStatus = (id, data) => AdminAPI.patch(`/auth/admin/users/${id}`, data);
export const deleteUserByAdmin = (id) => AdminAPI.delete(`/auth/admin/users/${id}`);

// ── Admin Analytics, SEO, Room Stylist & Email Campaigns ──
export const getAnalytics = () => AdminAPI.get('/analytics');
export const assistantSeo = (data) => AdminAPI.post('/assistant/seo', data);
export const getMarketingAudience = () => AdminAPI.get('/marketing/subscribers');
export const sendMarketingCampaign = (data) => AdminAPI.post('/marketing/send-campaign', data);
export const getEmailStatus = () => AdminAPI.get('/marketing/email-status');
export const sendTestEmail = (data) => AdminAPI.post('/marketing/test-email', data);
export const getAdminRoomStylistConfig = () => AdminAPI.get('/room-stylist/admin/config');
export const updateAdminRoomStylistConfig = (data) => AdminAPI.put('/room-stylist/admin/config', data);
export const updateAdminStoreSale = (data) => AdminAPI.put('/store/admin/sale', data);
export const getAdminCoupons = () => AdminAPI.get('/store/admin/coupons');
export const saveAdminCoupon = (data) => AdminAPI.post('/store/admin/coupons', data);
export const deleteAdminCoupon = (id) => AdminAPI.delete(`/store/admin/coupons/${id}`);
export const getAdminStorageStats = () => AdminAPI.get('/store/admin/storage-stats');
export const migrateAdminUploads = () => AdminAPI.post('/store/admin/migrate-uploads');

// ── Admin Complaints & Support Tickets ────────────────────
export const getAdminTickets = (params) => AdminAPI.get('/support/admin/tickets', { params });
export const updateAdminTicket = (id, data) => AdminAPI.patch(`/support/admin/tickets/${id}`, data);
export const replyAdminTicketWhatsapp = (id, data) => AdminAPI.post(`/support/admin/tickets/${id}/reply-whatsapp`, data);
export const resumeAdminTicketBot = (id, data) => AdminAPI.post(`/support/admin/tickets/${id}/resume-bot`, data);
export const deleteAdminTicket = (id) => AdminAPI.delete(`/support/admin/tickets/${id}`);
