import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import { getEffectivePrice } from '../utils/pricing';
import { trackCartEvent } from '../utils/behaviorTracker';
import { useAuth } from './AuthContext';
import { getServerCart, syncServerCart, getProducts } from '../services/api';

const CartContext = createContext();

const CART_KEY = 'wf_cart';
const CART_UPDATED_AT_KEY = 'wf_cart_updated_at';
const COUPON_KEY = 'wf_applied_coupon';

const mergeCartLists = (serverItems = [], localItems = []) => {
  const merged = [...serverItems];
  for (const item of localItems) {
    const matchIdx = merged.findIndex(
      (s) => s._id === item._id && s.selectedSize === item.selectedSize && s.selectedColor === item.selectedColor
    );
    if (matchIdx === -1) {
      merged.push(item);
    }
  }
  return merged;
};

export const CartProvider = ({ children }) => {
  const { user } = useAuth();
  const [cartItems, setCartItems] = useState(() => {
    try {
      const saved = localStorage.getItem(CART_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [appliedCoupon, setAppliedCoupon] = useState(() => {
    try {
      const raw = localStorage.getItem(COUPON_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [cartUpdatedAt, setCartUpdatedAt] = useState(() => localStorage.getItem(CART_UPDATED_AT_KEY) || null);
  const hydratingRef = useRef(false);

  // Hydrate from MongoDB whenever user logs in
  useEffect(() => {
    let active = true;
    const hydrateFromServer = async () => {
      if (!user?.token) return;
      hydratingRef.current = true;
      try {
        const res = await getServerCart();
        if (!active || !res.data?.success) return;
        const serverItems = Array.isArray(res.data.cartItems) ? res.data.cartItems : [];
        const localSaved = (() => {
          try {
            const raw = localStorage.getItem(CART_KEY);
            return raw ? JSON.parse(raw) : [];
          } catch {
            return [];
          }
        })();

        const merged = mergeCartLists(serverItems, localSaved);
        setCartItems(merged);
        localStorage.setItem(CART_KEY, JSON.stringify(merged));

        if (res.data.appliedCoupon?.code) {
          setAppliedCoupon(res.data.appliedCoupon);
          localStorage.setItem(COUPON_KEY, JSON.stringify(res.data.appliedCoupon));
        }
        if (res.data.cartUpdatedAt) {
          setCartUpdatedAt(res.data.cartUpdatedAt);
          localStorage.setItem(CART_UPDATED_AT_KEY, res.data.cartUpdatedAt);
        }

        if (merged.length !== serverItems.length) {
          await syncServerCart({
            cartItems: merged,
            appliedCoupon: res.data.appliedCoupon || appliedCoupon
          });
        }
      } catch {
        // fallback gracefully if offline
      } finally {
        hydratingRef.current = false;
      }
    };

    hydrateFromServer();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id, user?.token]);

  // Sync to server & local cache whenever cart changes
  useEffect(() => {
    const nowIso = new Date().toISOString();
    localStorage.setItem(CART_KEY, JSON.stringify(cartItems));
    localStorage.setItem(CART_UPDATED_AT_KEY, nowIso);
    setCartUpdatedAt(nowIso);

    if (user?.token && !hydratingRef.current) {
      syncServerCart({ cartItems, appliedCoupon }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartItems]);

  const applyCoupon = (couponObj) => {
    const normalized = couponObj?.code
      ? { code: String(couponObj.code).toUpperCase(), discountPercent: Number(couponObj.discountPercent || 0) }
      : null;
    setAppliedCoupon(normalized);
    if (normalized) {
      localStorage.setItem(COUPON_KEY, JSON.stringify(normalized));
    } else {
      localStorage.removeItem(COUPON_KEY);
    }
    if (user?.token) {
      syncServerCart({ cartItems, appliedCoupon: normalized }).catch(() => {});
    }
  };

  const clearCoupon = () => applyCoupon(null);

  const addToCart = (product) => {
    trackCartEvent({
      action: 'add_to_cart',
      productId: product?._id,
      quantity: product?.quantity || 1,
      metadata: {
        source: 'cart_context',
        selectedSize: product?.selectedSize || '',
        selectedColor: product?.selectedColor || ''
      }
    });

    setCartItems((prev) => {
      const exists = prev.find(
        (item) => item._id === product._id
          && item.selectedSize === product.selectedSize
          && item.selectedColor === product.selectedColor
      );
      if (exists) {
        return prev.map((item) => (
          item._id === product._id
          && item.selectedSize === product.selectedSize
          && item.selectedColor === product.selectedColor
            ? { ...item, quantity: item.quantity + (product.quantity || 1) }
            : item
        ));
      }
      return [...prev, { ...product, quantity: product.quantity || 1 }];
    });
  };

  const removeFromCart = (id, selectedSize, selectedColor) => {
    setCartItems((prev) =>
      prev.filter((item) =>
        !(item._id === id && item.selectedSize === selectedSize && item.selectedColor === selectedColor)
      )
    );
  };

  const updateQuantity = (id, quantity, selectedSize, selectedColor) => {
    if (quantity <= 0) return removeFromCart(id, selectedSize, selectedColor);
    setCartItems((prev) =>
      prev.map((item) =>
        item._id === id && item.selectedSize === selectedSize && item.selectedColor === selectedColor
          ? { ...item, quantity }
          : item
      )
    );
  };

  const refreshCartPrices = async () => {
    try {
      const res = await getProducts();
      const liveProducts = Array.isArray(res.data?.products) ? res.data.products : [];
      if (liveProducts.length === 0) return;
      const productMap = new Map(liveProducts.map((p) => [String(p._id), p]));
      setCartItems((prev) =>
        prev.map((item) => {
          const fresh = productMap.get(String(item._id));
          if (!fresh) return item;
          return {
            ...fresh,
            quantity: item.quantity,
            selectedSize: item.selectedSize,
            selectedColor: item.selectedColor
          };
        })
      );
    } catch {
      // keep existing items if offline
    }
  };

  const clearCart = () => {
    setCartItems([]);
    setAppliedCoupon(null);
    localStorage.removeItem(CART_KEY);
    localStorage.removeItem(COUPON_KEY);
    if (user?.token) {
      syncServerCart({ cartItems: [], appliedCoupon: null }).catch(() => {});
    }
  };

  const totalItems = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalPrice = cartItems.reduce(
    (sum, item) => sum + getEffectivePrice(item) * item.quantity,
    0
  );

  return (
    <CartContext.Provider
      value={{
        cartItems,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        totalItems,
        totalPrice,
        appliedCoupon,
        applyCoupon,
        clearCoupon,
        cartUpdatedAt,
        refreshCartPrices
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => useContext(CartContext);
