import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const RouterContext = createContext(null);

const EXTERNAL_PROTOCOL_RE = /^(?:[a-z][a-z\d+\-.]*:|\/\/)/i;

function normalizePathname(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname.slice(0, -1) || '/' : pathname;
}

function parseUrl(input = '/') {
  if (input && typeof input === 'object') {
    return {
      pathname: input.pathname || '/',
      search: input.search || '',
      hash: input.hash || '',
    };
  }
  const str = String(input || '/');
  const hashIdx = str.indexOf('#');
  const hash = hashIdx >= 0 ? str.slice(hashIdx) : '';
  const beforeHash = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
  const searchIdx = beforeHash.indexOf('?');
  const search = searchIdx >= 0 ? beforeHash.slice(searchIdx) : '';
  const rawPath = searchIdx >= 0 ? beforeHash.slice(0, searchIdx) : beforeHash;
  const pathname = rawPath ? (rawPath.startsWith('/') ? rawPath : `/${rawPath}`) : '/';
  return { pathname, search, hash };
}

function readWindowLocation() {
  if (typeof window === 'undefined') {
    return { pathname: '/', search: '', hash: '' };
  }
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
    hash: window.location.hash || '',
  };
}

export function matchRoute(pathname) {
  const normalized = normalizePathname(pathname);
  if (normalized === '/') return { key: 'Home', params: {} };
  if (normalized === '/shop') return { key: 'Shop', params: {} };
  if (normalized === '/cart') return { key: 'Cart', params: {} };
  const productMatch = /^\/product\/([^/]+)$/.exec(normalized);
  if (productMatch) {
    let slug = productMatch[1];
    try {
      slug = decodeURIComponent(productMatch[1]);
    } catch {
      // Keep raw segment if malformed percent-encoding
    }
    return { key: 'Product', params: { slug } };
  }
  return { key: 'NotFound', params: {} };
}

export function BrowserRouter({ children }) {
  const [location, setLocation] = useState(readWindowLocation);

  useEffect(() => {
    const handlePopState = () => {
      setLocation(readWindowLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const navigate = useCallback((to, options = {}) => {
    const next = parseUrl(to);
    const url = `${next.pathname}${next.search}${next.hash}`;
    const sameUrl =
      window.location.pathname === next.pathname &&
      window.location.search === next.search &&
      window.location.hash === next.hash;
    if (options.replace || sameUrl) {
      window.history.replaceState(null, '', url);
    } else {
      window.history.pushState(null, '', url);
    }
    setLocation((prev) =>
      prev.pathname === next.pathname && prev.search === next.search && prev.hash === next.hash ? prev : next,
    );
  }, []);

  const route = useMemo(() => matchRoute(location.pathname), [location.pathname]);
  const value = useMemo(() => ({ location, navigate, route }), [location, navigate, route]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

const noopNavigate = () => {};

export function StaticRouter({ location: locationProp = '/', children }) {
  const location = useMemo(() => parseUrl(locationProp), [locationProp]);
  const route = useMemo(() => matchRoute(location.pathname), [location.pathname]);
  const value = useMemo(() => ({ location, navigate: noopNavigate, route }), [location, route]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

function useRouterContext() {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('Router hooks and components must be used inside BrowserRouter or StaticRouter');
  }
  return ctx;
}

export function useLocation() {
  return useRouterContext().location;
}

export function useRoute() {
  return useRouterContext().route;
}

export function useParams() {
  return useRouterContext().route.params;
}

export function useSearchParams() {
  const { location, navigate } = useRouterContext();
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const setSearchParams = useCallback(
    (nextInit, options) => {
      const next = typeof nextInit === 'function' ? nextInit(new URLSearchParams(location.search)) : nextInit;
      const nextParams = next instanceof URLSearchParams ? next : new URLSearchParams(next);
      const query = nextParams.toString();
      navigate(`${location.pathname}${query ? `?${query}` : ''}${location.hash}`, options);
    },
    [location.pathname, location.search, location.hash, navigate],
  );

  return [searchParams, setSearchParams];
}

export function Link({ to, onClick, target, replace, ...rest }) {
  const { navigate } = useRouterContext();
  const href = typeof to === 'string' ? to : `${to.pathname || '/'}${to.search || ''}${to.hash || ''}`;

  const handleClick = (event) => {
    if (onClick) onClick(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      (target && target !== '_self') ||
      EXTERNAL_PROTOCOL_RE.test(href)
    ) {
      return;
    }
    event.preventDefault();
    navigate(href, { replace });
  };

  return <a href={href} onClick={handleClick} target={target} {...rest} />;
}

export function NavLink({ to, end = false, className, ...rest }) {
  const { pathname } = useLocation();
  const currentPath = normalizePathname(pathname);
  const targetPath = normalizePathname(parseUrl(to).pathname);

  const isActive = end
    ? currentPath === targetPath
    : targetPath === '/'
      ? true
      : currentPath === targetPath || currentPath.startsWith(`${targetPath}/`);

  const resolvedClassName = typeof className === 'function' ? className({ isActive }) : className;

  return <Link to={to} className={resolvedClassName} aria-current={isActive ? 'page' : undefined} {...rest} />;
}
