/**
 * Raw HTTP fast-path dispatcher for warm cached GET and HEAD routes.
 * Serves precompressed API and SSR responses directly via res.writeHead/res.end
 * without entering Express middleware, while delegating all dynamic, uncached,
 * static, and non-GET/HEAD requests to the Express app.
 */
export function createFastPathDispatcher({
  app,
  ssrCache,
  getDefaultProducts,
  getProductDetail,
  getConfig,
  getTestimonials,
  sendApiResponse,
  sendHtmlResponse,
}) {
  return function fastPathHandler(req, res) {
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      app(req, res);
      return;
    }

    const url = req.url || '/';

    // Zero-allocation exact matches for the hottest routes
    if (url === '/') {
      const entry = ssrCache.getCoreSync('/');
      if (entry) {
        sendHtmlResponse(req, res, entry);
        return;
      }
      app(req, res);
      return;
    }

    if (url === '/api/products') {
      sendApiResponse(req, res, getDefaultProducts());
      return;
    }

    if (url === '/shop') {
      const entry = ssrCache.getCoreSync('/shop');
      if (entry) {
        sendHtmlResponse(req, res, entry);
        return;
      }
      app(req, res);
      return;
    }

    if (url === '/api/config') {
      sendApiResponse(req, res, getConfig());
      return;
    }

    if (url === '/api/testimonials') {
      sendApiResponse(req, res, getTestimonials());
      return;
    }

    const qIndex = url.indexOf('?');
    const hasQuery = qIndex !== -1;
    const rawPath = hasQuery ? url.slice(0, qIndex) : url;

    // Strip at most one trailing slash (matching Express non-strict routing).
    // Paths ending with '//' fall back to Express.
    let pathname = rawPath;
    if (pathname.length > 1 && pathname.charCodeAt(pathname.length - 1) === 47) {
      if (pathname.charCodeAt(pathname.length - 2) === 47) {
        app(req, res);
        return;
      }
      pathname = pathname.slice(0, -1);
    }

    // Fast-path API routes: /api/products (no query), /api/products/:slug, /api/config, /api/testimonials
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/products') {
        if (!hasQuery) {
          sendApiResponse(req, res, getDefaultProducts());
          return;
        }
        app(req, res);
        return;
      }

      if (pathname === '/api/config') {
        sendApiResponse(req, res, getConfig());
        return;
      }

      if (pathname === '/api/testimonials') {
        sendApiResponse(req, res, getTestimonials());
        return;
      }

      if (pathname.startsWith('/api/products/')) {
        const rawSlug = pathname.slice(14);
        if (!rawSlug || rawSlug.indexOf('/') !== -1) {
          app(req, res);
          return;
        }
        let slug = rawSlug;
        if (rawSlug.indexOf('%') !== -1) {
          try {
            slug = decodeURIComponent(rawSlug);
          } catch {
            app(req, res);
            return;
          }
        }
        const cached = getProductDetail(slug);
        if (cached) {
          sendApiResponse(req, res, cached);
          return;
        }
      }

      app(req, res);
      return;
    }

    // Fast-path SSR routes: /, /shop, /product/:slug (explicitly excludes /cart, /healthz, static files)
    if (pathname === '/' || pathname === '/shop') {
      const entry = ssrCache.getCoreSync(pathname);
      if (entry) {
        sendHtmlResponse(req, res, entry);
        return;
      }
      app(req, res);
      return;
    }

    if (pathname.startsWith('/product/')) {
      const rawSlug = pathname.slice(9);
      if (!rawSlug || rawSlug.indexOf('/') !== -1) {
        app(req, res);
        return;
      }
      let lookupPath = pathname;
      if (rawSlug.indexOf('%') !== -1) {
        let decodedSlug;
        try {
          decodedSlug = decodeURIComponent(rawSlug);
        } catch {
          app(req, res);
          return;
        }
        if (decodedSlug.indexOf('/') !== -1) {
          app(req, res);
          return;
        }
        lookupPath = `/product/${decodedSlug}`;
      }
      const entry = ssrCache.getCoreSync(lookupPath);
      if (entry) {
        sendHtmlResponse(req, res, entry);
        return;
      }
    }

    app(req, res);
  };
}
