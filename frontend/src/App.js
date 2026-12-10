import React, { useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminAuthProvider } from './context/AdminAuthContext';
import { CartProvider } from './context/CartContext';

import Home from './pages/Home';
import Products from './pages/Products';
import ProductDetail from './pages/ProductDetail';
import Login from './pages/Login';
import Register from './pages/Register';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Cart from './pages/Cart';
import AdminLogin from './pages/AdminLogin';
import AdminPanel from './pages/AdminPanel';
import RoomStylist from './pages/RoomStylist';
import Checkout from './pages/Checkout';
import ThankYou from './pages/ThankYou';
import Profile from './pages/Profile';
import Wishlist from './pages/Wishlist';
import SecureGateway from './pages/SecureGateway';
import Contact from './pages/Contact';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsConditions from './pages/TermsConditions';
import ReturnPolicy from './pages/ReturnPolicy';
import ShippingPolicy from './pages/ShippingPolicy';
import NotFound from './pages/NotFound';

import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ChatAssistant from './components/ChatAssistant';
import AdminRoute from './components/AdminRoute';
import ProtectedRoute from './components/ProtectedRoute';
import { storeMarketingSource } from './utils/attribution';
import { hydrateRecentlyViewedFromServer, trackSessionSource } from './utils/behaviorTracker';
import { getStoreConfig, sendUserHeartbeat } from './services/api';
import { hydrateStoreSaleFromServer } from './utils/pricing';

function AppContent() {
  const location = useLocation();
  const { user } = useAuth();
  const isAdminArea = location.pathname.startsWith('/admin');
  const publicUrl = process.env.PUBLIC_URL || '';
  const [, setSaleSyncTick] = useState(0);
  const [showIntro, setShowIntro] = useState(() => {
    try {
      return !window.location.pathname.startsWith('/admin') && sessionStorage.getItem('wf_intro_seen') !== '1';
    } catch {
      return !window.location.pathname.startsWith('/admin');
    }
  });

  useEffect(() => {
    if (!showIntro) return;

    const timer = window.setTimeout(() => {
      setShowIntro(false);
      try {
        sessionStorage.setItem('wf_intro_seen', '1');
      } catch {
        // ignore storage failures
      }
    }, 1700);

    return () => window.clearTimeout(timer);
  }, [showIntro]);

  useEffect(() => {
    if (isAdminArea) return;
    const source = storeMarketingSource();
    trackSessionSource(source);

    getStoreConfig()
      .then((res) => {
        if (res.data?.config) {
          hydrateStoreSaleFromServer(res.data.config);
        }
      })
      .catch(() => {});

    hydrateRecentlyViewedFromServer().catch(() => {});

    const onSaleUpdated = () => setSaleSyncTick((t) => t + 1);
    window.addEventListener('wf_store_sale_updated', onSaleUpdated);
    return () => window.removeEventListener('wf_store_sale_updated', onSaleUpdated);
  }, [isAdminArea]);

  // 5-second live presence heartbeat for logged-in storefront users
  useEffect(() => {
    if (isAdminArea || !user?.token) return;

    const ping = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      sendUserHeartbeat().catch(() => {});
    };

    ping();
    const intervalId = window.setInterval(ping, 3000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') ping();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAdminArea, user?.token]);

  return (
    <>
      {!isAdminArea && showIntro && (
        <div style={introStyles.overlay}>
          <div style={introStyles.glowA} />
          <div style={introStyles.glowB} />
          <div style={introStyles.panel}>
            <div style={introStyles.logoShell}>
              <img src={`${publicUrl}/brand-logo.png`} alt="Wajahat Fabrics" style={introStyles.logo} />
            </div>
            <div style={introStyles.textBlock}>
              <div style={introStyles.kicker}>Luxury Bedding & Home Textiles</div>
              <div style={introStyles.title}>Wajahat Fabrics and bedding store</div>
              <div style={introStyles.sub}>Curated comfort. Elevated style. Premium shopping.</div>
            </div>
            <div style={introStyles.loaderRow}>
              <span style={introStyles.loaderDot} />
              <span style={introStyles.loaderDot} />
              <span style={introStyles.loaderDot} />
            </div>
          </div>
        </div>
      )}
      {!isAdminArea && <Navbar />}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/products" element={<Products />} />
        <Route path="/products/:id" element={<ProductDetail />} />
        <Route path="/room-stylist" element={<RoomStylist />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/privacy-policy" element={<PrivacyPolicy />} />
        <Route path="/terms-conditions" element={<TermsConditions />} />
        <Route path="/return-policy" element={<ReturnPolicy />} />
        <Route path="/shipping-policy" element={<ShippingPolicy />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-email/:token" element={<VerifyEmail />} />
        <Route path="/forgotpassword" element={<ForgotPassword />} />
        <Route path="/resetpassword/:resettoken" element={<ResetPassword />} />
        <Route path="/cart" element={<Cart />} />
        <Route
          path="/wishlist"
          element={
            <ProtectedRoute>
              <Wishlist />
            </ProtectedRoute>
          }
        />
        <Route
          path="/checkout"
          element={
            <ProtectedRoute>
              <Checkout />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <Profile />
            </ProtectedRoute>
          }
        />
        <Route
          path="/thank-you"
          element={
            <ProtectedRoute>
              <ThankYou />
            </ProtectedRoute>
          }
        />
        <Route
          path="/payment/secure-gateway"
          element={
            <ProtectedRoute>
              <SecureGateway />
            </ProtectedRoute>
          }
        />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminPanel />
            </AdminRoute>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
      {!isAdminArea && <ChatAssistant />}
      {!isAdminArea && <Footer />}
    </>
  );
}

function App() {
  return (
    <HelmetProvider>
      <AuthProvider>
        <AdminAuthProvider>
          <CartProvider>
            <Router>
              <AppContent />
            </Router>
          </CartProvider>
        </AdminAuthProvider>
      </AuthProvider>
    </HelmetProvider>
  );
}

const introStyles = {
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 4000,
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'radial-gradient(circle at top, rgba(255,255,255,0.96), rgba(247,240,229,0.98) 42%, rgba(236,226,210,0.98) 100%)',
    animation: 'wfIntroFadeOut 1.7s ease forwards'
  },
  glowA: {
    position: 'absolute',
    width: '520px',
    height: '520px',
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(14,122,109,0.22), transparent 65%)',
    top: '-120px',
    left: '-120px',
    animation: 'wfFloatA 5s ease-in-out infinite'
  },
  glowB: {
    position: 'absolute',
    width: '420px',
    height: '420px',
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(206,122,54,0.24), transparent 62%)',
    right: '-100px',
    bottom: '-120px',
    animation: 'wfFloatB 6s ease-in-out infinite'
  },
  panel: {
    position: 'relative',
    width: 'min(720px, calc(100vw - 32px))',
    padding: '26px 22px 22px',
    borderRadius: '28px',
    background: 'linear-gradient(180deg, rgba(255,255,255,0.96), rgba(255,249,241,0.92))',
    border: '1px solid rgba(138,112,89,0.16)',
    boxShadow: '0 30px 80px rgba(46, 35, 25, 0.16)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    transform: 'translateY(0)',
    animation: 'wfIntroRise 1.7s ease forwards'
  },
  logoShell: {
    width: '128px',
    height: '128px',
    borderRadius: '26px',
    background: 'linear-gradient(180deg, #fffefb, #f4ebdf)',
    border: '1px solid rgba(138,112,89,0.18)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 16px 32px rgba(0,0,0,0.08)',
    marginBottom: '18px',
    overflow: 'hidden'
  },
  logo: { width: '100%', height: '100%', objectFit: 'contain' },
  textBlock: { display: 'grid', gap: '8px' },
  kicker: {
    textTransform: 'uppercase',
    letterSpacing: '3px',
    fontSize: '11px',
    color: '#0e7a6d',
    fontWeight: 800
  },
  title: {
    fontFamily: 'Playfair Display, serif',
    fontSize: 'clamp(28px, 4.5vw, 54px)',
    lineHeight: 1.03,
    fontWeight: 800,
    color: '#172c31'
  },
  sub: {
    fontSize: 'clamp(14px, 2vw, 19px)',
    color: '#6e6056'
  },
  loaderRow: { display: 'flex', gap: '8px', marginTop: '18px' },
  loaderDot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    background: 'linear-gradient(135deg, #0e7a6d, #c66f2f)',
    animation: 'wfDotPulse 0.9s ease-in-out infinite'
  }
};

export default App;