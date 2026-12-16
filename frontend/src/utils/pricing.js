const STORE_SALE_KEY = 'wf_store_sale_percent';
const STORE_SALE_EXPIRES_KEY = 'wf_store_sale_expires';

let serverSaleState = {
  percent: null,
  expiresAt: null
};

const normalizeSizeName = (value = '') => String(value).trim().toLowerCase();

export const hydrateStoreSaleFromServer = ({ storeSalePercent = 0, storeSaleExpiresAt = null } = {}) => {
  const num = Number(storeSalePercent || 0);
  const expiresIso = storeSaleExpiresAt ? new Date(storeSaleExpiresAt).toISOString() : null;
  const expired = expiresIso && Date.now() > new Date(expiresIso).getTime();

  const normalized = !expired && Number.isFinite(num) && num > 0 ? Math.min(90, Math.round(num)) : 0;
  serverSaleState = {
    percent: normalized,
    expiresAt: normalized > 0 ? expiresIso : null
  };

  try {
    if (normalized > 0) {
      localStorage.setItem(STORE_SALE_KEY, String(normalized));
      if (expiresIso) localStorage.setItem(STORE_SALE_EXPIRES_KEY, expiresIso);
      else localStorage.removeItem(STORE_SALE_EXPIRES_KEY);
    } else {
      localStorage.removeItem(STORE_SALE_KEY);
      localStorage.removeItem(STORE_SALE_EXPIRES_KEY);
    }
    window.dispatchEvent(new CustomEvent('wf_store_sale_updated', { detail: serverSaleState }));
  } catch {
    // ignore storage/event failures
  }

  return normalized;
};

export const getSizePrice = (product, selectedSize) => {
  if (!product) return null;

  const targetSize = normalizeSizeName(selectedSize);
  if (!targetSize || !Array.isArray(product.sizePrices) || product.sizePrices.length === 0) {
    return null;
  }

  const match = product.sizePrices.find((entry) => normalizeSizeName(entry?.size) === targetSize);
  const price = Number(match?.price);
  return Number.isFinite(price) && price >= 0 ? price : null;
};

const getBasePrice = (product, selectedSize) => {
  const sizePrice = getSizePrice(product, selectedSize);
  if (sizePrice !== null) return sizePrice;

  if (Array.isArray(product?.sizePrices) && product.sizePrices.length > 0) {
    const numericPrices = product.sizePrices
      .map((entry) => Number(entry?.price))
      .filter((value) => Number.isFinite(value) && value >= 0);

    if (numericPrices.length > 0) {
      return Math.min(...numericPrices);
    }
  }

  return Number(product?.price || 0);
};

export const getStoreSalePercent = () => {
  if (serverSaleState.percent !== null) {
    if (serverSaleState.expiresAt && Date.now() > new Date(serverSaleState.expiresAt).getTime()) {
      serverSaleState = { percent: 0, expiresAt: null };
      return 0;
    }
    return serverSaleState.percent;
  }

  try {
    const expires = localStorage.getItem(STORE_SALE_EXPIRES_KEY);
    if (expires) {
      const expireTime = new Date(expires).getTime();
      if (Date.now() > expireTime) {
        localStorage.removeItem(STORE_SALE_KEY);
        localStorage.removeItem(STORE_SALE_EXPIRES_KEY);
        return 0;
      }
    }
    const value = Number(localStorage.getItem(STORE_SALE_KEY) || 0);
    return Number.isFinite(value) && value > 0 ? Math.min(90, value) : 0;
  } catch {
    return 0;
  }
};

export const getEffectivePrice = (product, selectedSize = product?.selectedSize) => {
  if (!product) return 0;

  const basePrice = getBasePrice(product, selectedSize);

  let hasValidProductDiscount = false;
  let productDiscount = 0;

  if (!(Array.isArray(product.sizePrices) && product.sizePrices.length > 0)) {
    const discountVal = Number(product.discountPrice || 0);
    if (discountVal > 0) {
      const expires = product.discountExpires;
      if (expires) {
        const expireTime = new Date(expires).getTime();
        if (Date.now() <= expireTime) {
          hasValidProductDiscount = true;
          productDiscount = discountVal;
        }
      } else {
        hasValidProductDiscount = true;
        productDiscount = discountVal;
      }
    }
  }

  const storeSale = getStoreSalePercent();

  if (hasValidProductDiscount && productDiscount > 0) {
    return productDiscount;
  }

  if (storeSale > 0) {
    return Math.max(0, Math.round(basePrice - (basePrice * storeSale) / 100));
  }

  return basePrice;
};

export const getSaleLabel = (product, selectedSize = product?.selectedSize) => {
  if (!product) return '';

  let hasValidProductDiscount = false;
  let discounted = 0;

  if (product.discountPrice && !(Array.isArray(product.sizePrices) && product.sizePrices.length > 0)) {
    const discountVal = Number(product.discountPrice || 0);
    if (discountVal > 0) {
      const expires = product.discountExpires;
      if (expires) {
        const expireTime = new Date(expires).getTime();
        if (Date.now() <= expireTime) {
          hasValidProductDiscount = true;
          discounted = discountVal;
        }
      } else {
        hasValidProductDiscount = true;
        discounted = discountVal;
      }
    }
  }

  if (hasValidProductDiscount && discounted > 0) {
    const original = getBasePrice(product, selectedSize);
    if (original > 0 && discounted < original) {
      return Math.round(((original - discounted) / original) * 100);
    }
    return 0;
  }

  const sale = getStoreSalePercent();
  return sale > 0 ? sale : 0;
};

export const getOriginalPrice = (product, selectedSize = product?.selectedSize) => {
  if (!product) return 0;
  return getBasePrice(product, selectedSize);
};

export const setStoreSalePercent = (percent, expiresAt = null) => {
  return hydrateStoreSaleFromServer({
    storeSalePercent: percent,
    storeSaleExpiresAt: expiresAt
  });
};

export const clearStoreSale = () => {
  return hydrateStoreSaleFromServer({
    storeSalePercent: 0,
    storeSaleExpiresAt: null
  });
};
