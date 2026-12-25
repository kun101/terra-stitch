import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import express from 'express';
import {
  api,
  getCachedConfigResponse,
  getCachedDefaultProductsResponse,
  getCachedProductDetailResponse,
  getCachedTestimonialsResponse,
  sendCachedResponse,
  whenProductsBrotliUpgraded,
} from '../../server/api.js';
import { createCompressionMiddleware, negotiateEncoding } from '../../server/compression.js';
import { createFastPathDispatcher } from '../../server/fastPath.js';
import { createSsrCache, sendCachedHtml } from '../../server/ssrCache.js';

function rawHttpRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

function normalizeComparableHeaders(headers) {
  return {
    'cache-control': headers['cache-control'],
    'content-encoding': headers['content-encoding'],
    'content-length': headers['content-length'],
    'content-type': headers['content-type'],
    etag: headers.etag,
    vary: headers.vary ? String(headers.vary).toLowerCase() : undefined,
  };
}

test('GET /api/products serves valid brotli and gzip before and after background quality 11 brotli upgrade', async () => {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', api);

  const server = http.createServer(
    createFastPathDispatcher({
      app,
      ssrCache: { getCoreSync: () => null },
      getDefaultProducts: getCachedDefaultProductsResponse,
      getProductDetail: getCachedProductDetailResponse,
      getConfig: getCachedConfigResponse,
      getTestimonials: getCachedTestimonialsResponse,
      sendApiResponse: sendCachedResponse,
      sendHtmlResponse: sendCachedHtml,
    }),
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const rawRes = await rawHttpRequest(port, '/api/products', {
      headers: { 'Accept-Encoding': 'identity' },
    });
    assert.equal(rawRes.status, 200);
    const expectedJson = rawRes.body;

    // Request immediately (before or during background q11 upgrade)
    const [beforeBr, beforeGz] = await Promise.all([
      rawHttpRequest(port, '/api/products', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } }),
      rawHttpRequest(port, '/api/products', { headers: { 'Accept-Encoding': 'gzip' } }),
    ]);

    assert.equal(beforeBr.status, 200);
    assert.equal(beforeBr.headers['content-encoding'], 'br');
    assert.equal(Number(beforeBr.headers['content-length']), beforeBr.body.length);
    assert.ok(zlib.brotliDecompressSync(beforeBr.body).equals(expectedJson));

    assert.equal(beforeGz.status, 200);
    assert.equal(beforeGz.headers['content-encoding'], 'gzip');
    assert.equal(Number(beforeGz.headers['content-length']), beforeGz.body.length);
    assert.ok(zlib.gunzipSync(beforeGz.body).equals(expectedJson));

    // Wait for background q11 upgrade to complete
    const upgraded = await whenProductsBrotliUpgraded();
    assert.equal(upgraded, true);

    const [afterBr, afterGz] = await Promise.all([
      rawHttpRequest(port, '/api/products', { headers: { 'Accept-Encoding': 'br, gzip' } }),
      rawHttpRequest(port, '/api/products', { headers: { 'Accept-Encoding': 'gzip' } }),
    ]);

    assert.equal(afterBr.status, 200);
    assert.equal(afterBr.headers['content-encoding'], 'br');
    assert.equal(Number(afterBr.headers['content-length']), afterBr.body.length);
    assert.equal(afterBr.headers.etag, rawRes.headers.etag);
    assert.ok(zlib.brotliDecompressSync(afterBr.body).equals(expectedJson));
    assert.ok(
      afterBr.body.length <= beforeBr.body.length,
      `Expected upgraded br (${afterBr.body.length}) <= initial br (${beforeBr.body.length})`,
    );

    // Gzip level 9 payload remains valid and identical
    assert.equal(afterGz.status, 200);
    assert.equal(afterGz.headers['content-encoding'], 'gzip');
    assert.equal(Number(afterGz.headers['content-length']), afterGz.body.length);
    assert.ok(zlib.gunzipSync(afterGz.body).equals(expectedJson));
    assert.ok(afterGz.body.equals(beforeGz.body));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('negotiateEncoding fast path and fallback handle common, complex, q-value, and wildcard headers', () => {
  assert.equal(negotiateEncoding(undefined), null);
  assert.equal(negotiateEncoding(''), null);
  assert.equal(negotiateEncoding('identity'), null);
  assert.equal(negotiateEncoding('deflate'), null);

  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br');
  assert.equal(negotiateEncoding('gzip, deflate, br, zstd'), 'br');
  assert.equal(negotiateEncoding('br, gzip'), 'br');
  assert.equal(negotiateEncoding('br, gzip, deflate'), 'br');
  assert.equal(negotiateEncoding('br'), 'br');
  assert.equal(negotiateEncoding('gzip'), 'gzip');
  assert.equal(negotiateEncoding('gzip, deflate'), 'gzip');
  assert.equal(negotiateEncoding('x-gzip'), 'gzip');

  // Case-insensitive and whitespace without q-values
  assert.equal(negotiateEncoding('  GZIP ,  deflate , BR '), 'br');
  assert.equal(negotiateEncoding('\tX-GZIP\t, deflate'), 'gzip');
  assert.equal(negotiateEncoding('abracadabra, gzip-custom'), null);

  // Complex q-values and wildcards (slow path)
  assert.equal(negotiateEncoding('br;q=0, gzip;q=1'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0.5, gzip;q=0.8'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0.8, gzip;q=0.5'), 'br');
  assert.equal(negotiateEncoding('br;q=0, gzip;q=0'), null);
  assert.equal(negotiateEncoding('*'), 'br');
  assert.equal(negotiateEncoding('*;q=0'), null);
  assert.equal(negotiateEncoding('deflate, *;q=0.5'), 'br');
});

test('ssrCache.getCoreSync returns warm entries synchronously and clears on UTC date rollover', async () => {
  let currentDate = '2026-12-25';
  const coreSet = new Set(['/', '/shop', '/product/terracotta-vessel']);
  const cache = createSsrCache({
    isCoreRoute: (p) => coreSet.has(p),
    getUtcDate: () => currentDate,
    async renderHtml(canonicalPath, utcDate) {
      return `<!doctype html><html><body>${canonicalPath}@${utcDate}${'a'.repeat(1200)}</body></html>`;
    },
  });

  // Cold before warming
  assert.equal(cache.getCoreSync('/'), null);
  assert.equal(cache.getCoreSync('/shop'), null);

  await cache.warmRoutes(['/', '/shop', '/product/terracotta-vessel']);

  const homeEntry = cache.getCoreSync('/');
  assert.ok(homeEntry);
  assert.equal(homeEntry.date, '2026-12-25');
  assert.equal(Object.isFrozen(homeEntry.headersRaw), true);
  assert.equal(Object.isFrozen(homeEntry.headersBr), true);
  assert.equal(Object.isFrozen(homeEntry.headersGz), true);
  assert.equal(Object.isFrozen(homeEntry.headers304), true);

  // Unknown route stays out of coreCache
  await cache.getOrRender('/unknown-page');
  assert.equal(cache.getCoreSync('/unknown-page'), null);

  // Rollover clears coreCache synchronously
  currentDate = '2026-12-26';
  assert.equal(cache.getCoreSync('/'), null);
  assert.equal(cache.stats().coreSize, 0);
});

test('raw fast-path dispatcher maintains exact parity with Express and delegates non-cached routes', async () => {
  let expressCalls = 0;

  const coreSet = new Set(['/', '/shop', '/cart', '/product/terracotta-vessel']);
  const ssrCache = createSsrCache({
    isCoreRoute: (p) => coreSet.has(p),
    async renderHtml(canonicalPath, utcDate) {
      let resolvedPath = canonicalPath;
      const productMatch = canonicalPath.match(/^\/product\/([^/]+)$/);
      if (productMatch) {
        try {
          resolvedPath = `/product/${decodeURIComponent(productMatch[1])}`;
        } catch {
          // Keep raw path for malformed percent-encoding
        }
      }
      return `<!doctype html><html><body>SSR:${resolvedPath}:${utcDate}:${'x'.repeat(1500)}</body></html>`;
    },
  });
  await ssrCache.warmRoutes(['/', '/shop', '/cart', '/product/terracotta-vessel']);

  function buildTestApp(onEnter) {
    const app = express();
    app.disable('x-powered-by');
    app.use((req, res, next) => {
      if (onEnter) onEnter(req);
      next();
    });
    app.use(createCompressionMiddleware());
    app.get('/healthz', (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    });
    app.use('/api', api);
    app.use(async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Cache-Control', 'no-store');
        res.status(405).json({ error: 'Method not allowed' });
        return;
      }
      const entry = await ssrCache.getOrRender(req.path);
      sendCachedHtml(req, res, entry);
    });
    app.use((err, req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      if (err && err.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Invalid JSON body' });
        return;
      }
      res.status(500).json({ error: 'Internal server error' });
    });
    return app;
  }

  const expressOnlyApp = buildTestApp();
  const fastPathApp = buildTestApp(() => {
    expressCalls += 1;
  });

  const fastPathServer = http.createServer(
    createFastPathDispatcher({
      app: fastPathApp,
      ssrCache,
      getDefaultProducts: getCachedDefaultProductsResponse,
      getProductDetail: getCachedProductDetailResponse,
      getConfig: getCachedConfigResponse,
      getTestimonials: getCachedTestimonialsResponse,
      sendApiResponse: sendCachedResponse,
      sendHtmlResponse: sendCachedHtml,
    }),
  );
  const expressServer = http.createServer(expressOnlyApp);

  await Promise.all([
    new Promise((resolve) => fastPathServer.listen(0, '127.0.0.1', resolve)),
    new Promise((resolve) => expressServer.listen(0, '127.0.0.1', resolve)),
  ]);

  const fastPort = fastPathServer.address().port;
  const expressPort = expressServer.address().port;

  try {
    // Wait for background q11 upgrade so both servers compare identical buffers
    await whenProductsBrotliUpgraded();

    const fastRoutes = [
      '/',
      '/shop',
      '/shop/',
      '/product/terracotta-vessel',
      '/product/terracotta-vessel/',
      '/product/terracotta%2Dvessel',
      '/api/products',
      '/api/products/',
      '/api/products/terracotta-vessel',
      '/api/products/terracotta-vessel/',
      '/api/products/terracotta%2Dvessel',
      '/api/config',
      '/api/config/',
      '/api/testimonials',
      '/api/testimonials/',
    ];

    const encodings = ['gzip, deflate, br', 'gzip', 'identity'];

    for (const route of fastRoutes) {
      for (const ae of encodings) {
        const beforeCalls = expressCalls;
        const [fastRes, expRes] = await Promise.all([
          rawHttpRequest(fastPort, route, { headers: { 'Accept-Encoding': ae } }),
          rawHttpRequest(expressPort, route, { headers: { 'Accept-Encoding': ae } }),
        ]);

        assert.equal(expressCalls, beforeCalls, `Expected fast path (0 Express calls) for GET ${route} (${ae})`);
        assert.equal(fastRes.status, expRes.status, `Status mismatch for ${route} (${ae})`);
        assert.deepEqual(
          normalizeComparableHeaders(fastRes.headers),
          normalizeComparableHeaders(expRes.headers),
          `Header mismatch for ${route} (${ae})`,
        );
        assert.ok(fastRes.body.equals(expRes.body), `Body mismatch for ${route} (${ae})`);
      }

      // HEAD parity
      const beforeHeadCalls = expressCalls;
      const [fastHead, expHead] = await Promise.all([
        rawHttpRequest(fastPort, route, { method: 'HEAD', headers: { 'Accept-Encoding': 'br, gzip' } }),
        rawHttpRequest(expressPort, route, { method: 'HEAD', headers: { 'Accept-Encoding': 'br, gzip' } }),
      ]);
      assert.equal(expressCalls, beforeHeadCalls, `Expected fast path for HEAD ${route}`);
      assert.equal(fastHead.status, expHead.status, `HEAD status mismatch for ${route}`);
      assert.deepEqual(
        normalizeComparableHeaders(fastHead.headers),
        normalizeComparableHeaders(expHead.headers),
        `HEAD header mismatch for ${route}`,
      );
      assert.equal(fastHead.body.length, 0);

      // 304 parity with single ETag, list, and '*'
      const etag = fastHead.headers.etag;
      for (const inm of [etag, `"other", ${etag}`, '*']) {
        const before304Calls = expressCalls;
        const [fast304, exp304] = await Promise.all([
          rawHttpRequest(fastPort, route, {
            headers: { 'Accept-Encoding': 'br, gzip', 'If-None-Match': inm },
          }),
          rawHttpRequest(expressPort, route, {
            headers: { 'Accept-Encoding': 'br, gzip', 'If-None-Match': inm },
          }),
        ]);
        assert.equal(expressCalls, before304Calls, `Expected fast path for 304 ${route} (${inm})`);
        assert.equal(fast304.status, 304);
        assert.equal(exp304.status, 304);
        assert.deepEqual(
          normalizeComparableHeaders(fast304.headers),
          normalizeComparableHeaders(exp304.headers),
          `304 header mismatch for ${route}`,
        );
        assert.equal(fast304.body.length, 0);
      }
    }

    // Delegated routes must enter Express and match Express responses
    const delegatedRoutes = [
      '/api/products?category=vases',
      '/api/products?summary=1',
      '/api/products?sort=price-asc',
      '/api/products/does-not-exist',
      '/api/products/%E0%A4%A',
      '/product/does-not-exist',
      '/product/%E0%A4%A',
      '/cart',
      '/healthz',
    ];

    for (const route of delegatedRoutes) {
      const beforeCalls = expressCalls;
      const [fastRes, expRes] = await Promise.all([
        rawHttpRequest(fastPort, route, { headers: { 'Accept-Encoding': 'br, gzip' } }),
        rawHttpRequest(expressPort, route, { headers: { 'Accept-Encoding': 'br, gzip' } }),
      ]);
      assert.equal(expressCalls, beforeCalls + 1, `Expected Express delegation for ${route}`);
      assert.equal(fastRes.status, expRes.status, `Delegated status mismatch for ${route}`);
      assert.ok(fastRes.body.equals(expRes.body), `Delegated body mismatch for ${route}`);
    }

    // POST /api/newsletter (JSON, urlencoded, invalid email, invalid JSON) & POST /api/collect
    const postValidJson = await rawHttpRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'potter@example.com' }),
    });
    assert.equal(postValidJson.status, 200);
    assert.deepEqual(JSON.parse(postValidJson.body.toString('utf8')), { ok: true, email: 'potter@example.com' });

    const postValidForm = await rawHttpRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=kiln%40example.com',
    });
    assert.equal(postValidForm.status, 200);
    assert.deepEqual(JSON.parse(postValidForm.body.toString('utf8')), { ok: true, email: 'kiln@example.com' });

    const postBadEmail = await rawHttpRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert.equal(postBadEmail.status, 400);

    const postMalformedJson = await rawHttpRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(postMalformedJson.status, 400);
    assert.deepEqual(JSON.parse(postMalformedJson.body.toString('utf8')), { error: 'Invalid JSON body' });

    const postCollect = await rawHttpRequest(fastPort, '/api/collect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'purchase', total: 120 }),
    });
    assert.equal(postCollect.status, 204);
    assert.equal(postCollect.body.length, 0);

    // Non-GET/HEAD on page route delegates to Express and returns 405
    const postHome = await rawHttpRequest(fastPort, '/', { method: 'POST' });
    assert.equal(postHome.status, 405);
  } finally {
    await Promise.all([
      new Promise((resolve) => fastPathServer.close(resolve)),
      new Promise((resolve) => expressServer.close(resolve)),
    ]);
  }
});
