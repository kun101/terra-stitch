import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet } from '../lib/api.js';

export const CART_STORAGE_KEY = 'store-cart';
export const PROMO_STORAGE_KEY = 'store-promo-dismissed';

const ConfigContext = createContext(null);
const CatalogContext = createContext(null);
const CartContext = createContext(null);

function readStoredCart() {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

export function StoreProvider({ children }) {
  const [config, setConfig] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [cart, setCart] = useState(readStoredCart);
  const [promoDismissed, setPromoDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(PROMO_STORAGE_KEY) === '1';
    } catch (storageError) {
      return false;
    }
  });

  const mountedRef = useRef(true);
  const catalogLoadedRef = useRef(false);
  const catalogPromiseRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    apiGet('/api/config')
      .then((nextConfig) => {
        if (!active) return;
        setConfig(nextConfig);
      })
      .catch(() => {
        /* fallback defaults in UI handle missing config */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch (storageError) {
      /* storage may be unavailable in private mode */
    }
  }, [cart]);

  const ensureCatalog = useCallback(() => {
    if (catalogLoadedRef.current) {
      return Promise.resolve();
    }
    if (catalogPromiseRef.current) {
      return catalogPromiseRef.current;
    }

    setStatus('loading');
    setError(null);

    const request = apiGet('/api/products?summary=1')
      .then((productsPayload) => {
        catalogLoadedRef.current = true;
        catalogPromiseRef.current = null;
        if (!mountedRef.current) return;
        setCatalog(productsPayload.products || []);
        setStatus('ready');
      })
      .catch((loadError) => {
        catalogPromiseRef.current = null;
        if (!mountedRef.current) return;
        setError(loadError.message);
        setStatus('error');
      });

    catalogPromiseRef.current = request;
    return request;
  }, []);

  const addToCart = useCallback((item) => {
    setCart((current) => {
      const existing = current.find((entry) => entry.id === item.id);
      if (existing) {
        return current.map((entry) =>
          entry.id === item.id ? { ...entry, quantity: entry.quantity + item.quantity } : entry,
        );
      }
      return [...current, item];
    });
  }, []);

  const updateQuantity = useCallback((id, quantity) => {
    const next = Math.max(1, Math.min(99, Number(quantity) || 1));
    setCart((current) => current.map((entry) => (entry.id === id ? { ...entry, quantity: next } : entry)));
  }, []);

  const removeItem = useCallback((id) => {
    setCart((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  const dismissPromo = useCallback(() => {
    try {
      window.localStorage.setItem(PROMO_STORAGE_KEY, '1');
    } catch (storageError) {
      /* ignore */
    }
    setPromoDismissed(true);
  }, []);

  const configValue = useMemo(
    () => ({
      config,
      promoDismissed,
      dismissPromo,
    }),
    [config, promoDismissed, dismissPromo],
  );

  const catalogValue = useMemo(
    () => ({
      catalog,
      status,
      error,
      ensureCatalog,
    }),
    [catalog, status, error, ensureCatalog],
  );

  const cartValue = useMemo(() => {
    const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
    const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    return {
      cart,
      cartCount,
      cartSubtotal,
      addToCart,
      updateQuantity,
      removeItem,
      clearCart,
    };
  }, [cart, addToCart, updateQuantity, removeItem, clearCart]);

  return (
    <ConfigContext.Provider value={configValue}>
      <CatalogContext.Provider value={catalogValue}>
        <CartContext.Provider value={cartValue}>{children}</CartContext.Provider>
      </CatalogContext.Provider>
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const value = useContext(ConfigContext);
  if (!value) throw new Error('useConfig must be used inside StoreProvider');
  return value;
}

export function useCatalog() {
  const value = useContext(CatalogContext);
  if (!value) throw new Error('useCatalog must be used inside StoreProvider');
  return value;
}

export function useCart() {
  const value = useContext(CartContext);
  if (!value) throw new Error('useCart must be used inside StoreProvider');
  return value;
}

export function useStore() {
  const configSlice = useConfig();
  const catalogSlice = useCatalog();
  const cartSlice = useCart();
  return useMemo(
    () => ({
      ...configSlice,
      ...catalogSlice,
      ...cartSlice,
    }),
    [configSlice, catalogSlice, cartSlice],
  );
}
