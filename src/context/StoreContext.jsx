import { createContext, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { apiGet } from '../lib/api.js';

export const CART_STORAGE_KEY = 'store-cart';
export const PROMO_STORAGE_KEY = 'store-promo-dismissed';

const StoreContext = createContext(null);

function readStoredCart() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function readStoredPromoDismissed() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PROMO_STORAGE_KEY) === '1';
  } catch (storageError) {
    return false;
  }
}

export function StoreProvider({ children, initialData = null }) {
  const location = useLocation();
  const hasInitialConfig = Boolean(initialData?.config);
  const hasInitialCatalog = Array.isArray(initialData?.catalog);

  const [config, setConfig] = useState(() => initialData?.config || null);
  const [catalog, setCatalog] = useState(() => (hasInitialCatalog ? initialData.catalog : []));
  const [status, setStatus] = useState(() => (hasInitialCatalog ? 'ready' : 'loading'));
  const [error, setError] = useState(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [emailDraft, setEmailDraft] = useState('');
  const [cart, setCart] = useState([]);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [promoDismissed, setPromoDismissed] = useState(false);

  useEffect(() => {
    setCart(readStoredCart());
    setPromoDismissed(readStoredPromoDismissed());
    setCartLoaded(true);
  }, []);

  useEffect(() => {
    const needsConfig = !config;
    const routeNeedsCatalog =
      location.pathname === '/' || location.pathname === '/shop' || !hasInitialConfig;
    const needsCatalog = catalog.length === 0 && routeNeedsCatalog;

    if (!needsConfig && !needsCatalog) return undefined;

    let active = true;
    const tasks = [];
    if (needsConfig) tasks.push(apiGet('/api/config').then((nextConfig) => ({ type: 'config', data: nextConfig })));
    if (needsCatalog) {
      tasks.push(apiGet('/api/products').then((productsPayload) => ({ type: 'catalog', data: productsPayload })));
    }

    Promise.all(tasks)
      .then((results) => {
        if (!active) return;
        for (const result of results) {
          if (result.type === 'config') setConfig(result.data);
          if (result.type === 'catalog') {
            setCatalog(result.data.products || []);
            setStatus('ready');
          }
        }
      })
      .catch((loadError) => {
        if (!active) return;
        setError(loadError.message);
        setStatus('error');
      });

    return () => {
      active = false;
    };
  }, [config, catalog.length, location.pathname, hasInitialConfig]);

  useEffect(() => {
    if (!cartLoaded) return;
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch (storageError) {
      /* storage may be unavailable in private mode */
    }
  }, [cart, cartLoaded]);

  const addToCart = (item) => {
    setCart((current) => {
      const existing = current.find((entry) => entry.id === item.id);
      if (existing) {
        return current.map((entry) =>
          entry.id === item.id ? { ...entry, quantity: entry.quantity + item.quantity } : entry,
        );
      }
      return [...current, item];
    });
  };

  const updateQuantity = (id, quantity) => {
    const next = Math.max(1, Math.min(99, Number(quantity) || 1));
    setCart((current) => current.map((entry) => (entry.id === id ? { ...entry, quantity: next } : entry)));
  };

  const removeItem = (id) => {
    setCart((current) => current.filter((entry) => entry.id !== id));
  };

  const clearCart = () => setCart([]);

  const dismissPromo = () => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(PROMO_STORAGE_KEY, '1');
      }
    } catch (storageError) {
      /* ignore */
    }
    setPromoDismissed(true);
  };

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const value = {
    config,
    catalog,
    status,
    error,
    carouselIndex,
    setCarouselIndex,
    emailDraft,
    setEmailDraft,
    cart,
    cartCount,
    cartSubtotal,
    addToCart,
    updateQuantity,
    removeItem,
    clearCart,
    promoDismissed,
    dismissPromo,
    initialData,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used inside StoreProvider');
  return value;
}
