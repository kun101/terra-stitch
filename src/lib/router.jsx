import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const EMPTY_PARAMS = Object.freeze({});
const RouterContext = createContext(null);

function normalizePathname(pathname) {
  if (!pathname) return '/';
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export function parseLocation(input) {
  if (!input) {
    return { pathname: '/', search: '', hash: '' };
  }
  try {
    const parsed = new URL(input, 'http://localhost');
    return {
      pathname: parsed.pathname || '/',
      search: parsed.search || '',
      hash: parsed.hash || '',
    };
  } catch {
    return { pathname: '/', search: '', hash: '' };
  }
}

export function matchRoute(pathname) {
  const normalized = normalizePathname(pathname);
  if (normalized === '/') {
    return { route: 'Home', params: EMPTY_PARAMS };
  }
  if (normalized === '/shop') {
    return { route: 'Shop', params: EMPTY_PARAMS };
  }
  if (normalized === '/cart') {
    return { route: 'Cart', params: EMPTY_PARAMS };
  }
  const productMatch = /^\/product\/([^/]+)$/.exec(normalized);
  if (productMatch) {
    let slug = productMatch[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // Keep raw segment if malformed percent-encoding
    }
    return { route: 'Product', params: { slug } };
  }
  return { route: 'NotFound', params: EMPTY_PARAMS };
}

function readWindowLocation() {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
    hash: window.location.hash || '',
  };
}

export function BrowserRouter({ children }) {
  const [location, setLocation] = useState(readWindowLocation);

  useEffect(() => {
    const handlePopState = () => {
      setLocation(readWindowLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to, options) => {
    if (typeof window === 'undefined') return;
    let url;
    try {
      url = new URL(to, window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) {
      window.location.assign(to);
      return;
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (options?.replace) {
      window.history.replaceState(null, '', nextUrl);
    } else {
      window.history.pushState(null, '', nextUrl);
    }
    setLocation((prev) =>
      prev.pathname === url.pathname && prev.search === url.search && prev.hash === url.hash
        ? prev
        : { pathname: url.pathname, search: url.search, hash: url.hash },
    );
  }, []);

  const match = useMemo(() => matchRoute(location.pathname), [location.pathname]);
  const value = useMemo(
    () => ({
      location,
      route: match.route,
      params: match.params,
      navigate,
    }),
    [location, match, navigate],
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

const noopNavigate = () => {};

export function StaticRouter({ location: rawLocation = '/', children }) {
  const location = useMemo(() => parseLocation(rawLocation), [rawLocation]);
  const match = useMemo(() => matchRoute(location.pathname), [location.pathname]);
  const value = useMemo(
    () => ({
      location,
      route: match.route,
      params: match.params,
      navigate: noopNavigate,
    }),
    [location, match],
  );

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

export function useParams() {
  return useRouterContext().params;
}

export function useMatchedRoute() {
  return useRouterContext().route;
}

export function useSearchParams() {
  const { location, navigate } = useRouterContext();
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const setSearchParams = useCallback(
    (nextInit, options) => {
      const next =
        typeof nextInit === 'function'
          ? new URLSearchParams(nextInit(new URLSearchParams(location.search)))
          : new URLSearchParams(nextInit);
      const query = next.toString();
      const nextUrl = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
      navigate(nextUrl, options);
    },
    [location.pathname, location.search, location.hash, navigate],
  );
  return [searchParams, setSearchParams];
}

export function Link({ to, onClick, target, ...rest }) {
  const { navigate } = useRouterContext();
  const href = typeof to === 'string' ? to : '/';

  const handleClick = (event) => {
    if (onClick) onClick(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      (target && target !== '_self') ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      rest.download != null
    ) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };

  return <a href={href} onClick={handleClick} target={target} {...rest} />;
}

export function NavLink({ to, end = false, className, ...rest }) {
  const { location } = useRouterContext();
  const currentPath = normalizePathname(location.pathname);
  const targetPath = normalizePathname(parseLocation(typeof to === 'string' ? to : '/').pathname);

  const isActive = end
    ? currentPath === targetPath
    : targetPath === '/'
      ? true
      : currentPath === targetPath || currentPath.startsWith(`${targetPath}/`);

  const resolvedClassName = typeof className === 'function' ? className({ isActive }) : className;

  return (
    <Link
      to={to}
      className={resolvedClassName}
      aria-current={isActive ? 'page' : undefined}
      {...rest}
    />
  );
}
