import { sendCachedResponse } from './api.js';
import { sendCachedHtml } from './ssrCache.js';

function decodeSlugSafe(rawSlug) {
  if (!rawSlug) return null;
  if (rawSlug.indexOf('%') === -1) {
    return rawSlug;
  }
  try {
    const decoded = decodeURIComponent(rawSlug);
    if (decoded.indexOf('\0') !== -1) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Creates a raw Node HTTP fast-path dispatcher for warm cached GET and HEAD routes:
 * - SSR HTML: `/`, `/shop`, `/product/:slug`
 * - JSON API: `/api/products` (no query string), `/api/products/:slug`, `/api/config`, `/api/testimonials`
 *
 * Returns `true` when the response was handled directly, or `false` to delegate to Express.
 */
export function createFastPathDispatcher({
  ssrCache,
  getCachedProductsResponse,
  getCachedProductDetailResponse,
  getCachedConfigResponse,
  getCachedTestimonialsResponse,
}) {
  return function dispatchFastPath(req, res) {
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      return false;
    }

    const url = req.url;
    if (!url || url.charCodeAt(0) !== 47) {
      // Must start with '/'
      return false;
    }

    // Fast path for exact matches on the hottest routes
    if (url === '/') {
      const entry = ssrCache.getCoreSync('/');
      if (!entry) return false;
      sendCachedHtml(req, res, entry);
      return true;
    }

    if (url === '/api/products') {
      sendCachedResponse(req, res, getCachedProductsResponse());
      return true;
    }

    if (url === '/shop') {
      const entry = ssrCache.getCoreSync('/shop');
      if (!entry) return false;
      sendCachedHtml(req, res, entry);
      return true;
    }

    if (url === '/api/config') {
      sendCachedResponse(req, res, getCachedConfigResponse());
      return true;
    }

    if (url === '/api/testimonials') {
      sendCachedResponse(req, res, getCachedTestimonialsResponse());
      return true;
    }

    const qIndex = url.indexOf('?');
    const pathname = qIndex === -1 ? url : url.slice(0, qIndex);

    // Check API routes first when URL starts with '/api/'
    if (pathname.startsWith('/api/')) {
      // Delegate any query-parameterized API requests (e.g. /api/products?category=vases) to Express
      if (qIndex !== -1) {
        return false;
      }

      if (pathname === '/api/products' || pathname === '/api/products/') {
        sendCachedResponse(req, res, getCachedProductsResponse());
        return true;
      }

      if (pathname === '/api/config' || pathname === '/api/config/') {
        sendCachedResponse(req, res, getCachedConfigResponse());
        return true;
      }

      if (pathname === '/api/testimonials' || pathname === '/api/testimonials/') {
        sendCachedResponse(req, res, getCachedTestimonialsResponse());
        return true;
      }

      if (pathname.startsWith('/api/products/')) {
        let rawSlug = pathname.slice(14); // '/api/products/'.length === 14
        if (rawSlug.length > 0 && rawSlug.charCodeAt(rawSlug.length - 1) === 47) {
          rawSlug = rawSlug.slice(0, -1);
        }
        if (!rawSlug || rawSlug.indexOf('/') !== -1) {
          return false;
        }
        const slug = decodeSlugSafe(rawSlug);
        if (!slug) {
          return false;
        }
        const cached = getCachedProductDetailResponse(slug);
        if (!cached) {
          return false;
        }
        sendCachedResponse(req, res, cached);
        return true;
      }

      return false;
    }

    // SSR fast-path routes: '/', '/shop', '/product/:slug'
    if (pathname === '/') {
      const entry = ssrCache.getCoreSync('/');
      if (!entry) return false;
      sendCachedHtml(req, res, entry);
      return true;
    }

    if (pathname === '/shop' || pathname === '/shop/') {
      const entry = ssrCache.getCoreSync('/shop');
      if (!entry) return false;
      sendCachedHtml(req, res, entry);
      return true;
    }

    if (pathname.startsWith('/product/')) {
      let rawSlug = pathname.slice(9); // '/product/'.length === 9
      if (rawSlug.length > 0 && rawSlug.charCodeAt(rawSlug.length - 1) === 47) {
        rawSlug = rawSlug.slice(0, -1);
      }
      if (!rawSlug || rawSlug.indexOf('/') !== -1) {
        return false;
      }
      const slug = decodeSlugSafe(rawSlug);
      if (!slug || slug.indexOf('/') !== -1) {
        return false;
      }
      const entry = ssrCache.getCoreSync(`/product/${slug}`);
      if (!entry) return false;
      sendCachedHtml(req, res, entry);
      return true;
    }

    return false;
  };
}
