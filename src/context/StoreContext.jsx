import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet } from '../lib/api.js';

export const CART_STORAGE_KEY = 'store-cart';
export const PROMO_STORAGE_KEY = 'store-promo-dismissed';

const ConfigContext = createContext(null);
const PromoContext = createContext(null);
const CatalogContext = createContext(null);
const CartStateContext = createContext(null);
const CartActionsContext = createContext(null);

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
  const hasInitialCatalog = Array.isArray(initialData?.catalog);
  const isInitialCatalogComplete = hasInitialCatalog && initialData?.catalogComplete !== false;

  const [config, setConfig] = useState(() => initialData?.config || null);
  const [catalog, setCatalog] = useState(() => (hasInitialCatalog ? initialData.catalog : []));
  const [catalogComplete, setCatalogComplete] = useState(() => isInitialCatalogComplete);
  const [status, setStatus] = useState(() => (hasInitialCatalog ? 'ready' : 'idle'));
  const [error, setError] = useState(null);
  const [cart, setCart] = useState([]);
  const [promoDismissed, setPromoDismissed] = useState(false);

  const mountedRef = useRef(true);
  const cartDirtyRef = useRef(false);
  const catalogCompleteRef = useRef(isInitialCatalogComplete);
  const catalogPromiseRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const storedCart = readStoredCart();
    if (storedCart.length > 0) {
      setCart(storedCart);
    }
    if (readStoredPromoDismissed()) {
      setPromoDismissed(true);
    }
  }, []);

  useEffect(() => {
    if (config) return undefined;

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
  }, [config]);

  useEffect(() => {
    if (!cartDirtyRef.current) return;
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch (storageError) {
      /* storage may be unavailable in private mode */
    }
  }, [cart]);

  const ensureCatalog = useCallback(({ force = false } = {}) => {
    if (!force && catalogCompleteRef.current) {
      return Promise.resolve();
    }
    if (catalogPromiseRef.current) {
      return catalogPromiseRef.current;
    }

    setStatus('loading');
    setError(null);

    const request = apiGet('/api/products?summary=1')
      .then((productsPayload) => {
        catalogCompleteRef.current = true;
        catalogPromiseRef.current = null;
        if (!mountedRef.current) return;
        setCatalog(productsPayload.products || []);
        setCatalogComplete(true);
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
    cartDirtyRef.current = true;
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
    cartDirtyRef.current = true;
    const next = Math.max(1, Math.min(99, Number(quantity) || 1));
    setCart((current) => current.map((entry) => (entry.id === id ? { ...entry, quantity: next } : entry)));
  }, []);

  const removeItem = useCallback((id) => {
    cartDirtyRef.current = true;
    setCart((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const clearCart = useCallback(() => {
    cartDirtyRef.current = true;
    setCart([]);
  }, []);

  const dismissPromo = useCallback(() => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(PROMO_STORAGE_KEY, '1');
      }
    } catch (storageError) {
      /* ignore */
    }
    setPromoDismissed(true);
  }, []);

  const configValue = useMemo(
    () => ({
      config,
    }),
    [config],
  );

  const promoValue = useMemo(
    () => ({
      promoDismissed,
      dismissPromo,
    }),
    [promoDismissed, dismissPromo],
  );

  const catalogValue = useMemo(
    () => ({
      catalog,
      catalogComplete,
      status,
      error,
      ensureCatalog,
      initialData,
    }),
    [catalog, catalogComplete, status, error, ensureCatalog, initialData],
  );

  const cartStateValue = useMemo(() => {
    const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
    const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    return {
      cart,
      cartCount,
      cartSubtotal,
    };
  }, [cart]);

  const cartActionsValue = useMemo(
    () => ({
      addToCart,
      updateQuantity,
      removeItem,
      clearCart,
    }),
    [addToCart, updateQuantity, removeItem, clearCart],
  );

  return (
    <ConfigContext.Provider value={configValue}>
      <PromoContext.Provider value={promoValue}>
        <CatalogContext.Provider value={catalogValue}>
          <CartActionsContext.Provider value={cartActionsValue}>
            <CartStateContext.Provider value={cartStateValue}>{children}</CartStateContext.Provider>
          </CartActionsContext.Provider>
        </CatalogContext.Provider>
      </PromoContext.Provider>
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const value = useContext(ConfigContext);
  if (!value) throw new Error('useConfig must be used inside StoreProvider');
  return value;
}

export function usePromo() {
  const value = useContext(PromoContext);
  if (!value) throw new Error('usePromo must be used inside StoreProvider');
  return value;
}

export function useCatalog() {
  const value = useContext(CatalogContext);
  if (!value) throw new Error('useCatalog must be used inside StoreProvider');
  return value;
}

export function useCartActions() {
  const value = useContext(CartActionsContext);
  if (!value) throw new Error('useCartActions must be used inside StoreProvider');
  return value;
}

export function useCart() {
  const state = useContext(CartStateContext);
  const actions = useContext(CartActionsContext);
  if (!state || !actions) throw new Error('useCart must be used inside StoreProvider');
  return useMemo(
    () => ({
      ...state,
      ...actions,
    }),
    [state, actions],
  );
}

export function useStore() {
  const configSlice = useConfig();
  const promoSlice = usePromo();
  const catalogSlice = useCatalog();
  const cartSlice = useCart();
  return useMemo(
    () => ({
      ...configSlice,
      ...promoSlice,
      ...catalogSlice,
      ...cartSlice,
    }),
    [configSlice, promoSlice, catalogSlice, cartSlice],
  );
}
