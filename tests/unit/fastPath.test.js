import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import express from 'express';
import {
  api,
  getCachedConfigResponse,
  getCachedProductDetailResponse,
  getCachedProductsResponse,
  getCachedTestimonialsResponse,
  waitForProductsBrotliUpgrade,
} from '../../server/api.js';
import { createCompressionMiddleware, negotiateEncoding } from '../../server/compression.js';
import { createFastPathDispatcher } from '../../server/fastPath.js';
import { createSsrCache, sendCachedHtml } from '../../server/ssrCache.js';

function rawRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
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

test('negotiateEncoding fast path matches complex q-value and wildcard semantics', () => {
  // Common exact fast-path headers
  assert.equal(negotiateEncoding('gzip, deflate, br, zstd'), 'br');
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br');
  assert.equal(negotiateEncoding('br, gzip'), 'br');
  assert.equal(negotiateEncoding('br, gzip, deflate'), 'br');
  assert.equal(negotiateEncoding('br'), 'br');
  assert.equal(negotiateEncoding('gzip, deflate'), 'gzip');
  assert.equal(negotiateEncoding('gzip'), 'gzip');
  assert.equal(negotiateEncoding('x-gzip'), 'gzip');
  assert.equal(negotiateEncoding('identity'), null);
  assert.equal(negotiateEncoding(''), null);
  assert.equal(negotiateEncoding(undefined), null);

  // Zero-allocation scanner (no ';' or '*')
  assert.equal(negotiateEncoding('deflate, GZIP, BR'), 'br');
  assert.equal(negotiateEncoding('deflate, X-GZIP'), 'gzip');
  assert.equal(negotiateEncoding('supergzip, brotli, x-br'), null);
  assert.equal(negotiateEncoding('  gzip ,  br  '), 'br');
  assert.equal(negotiateEncoding('deflate, gzip'), 'gzip');

  // Complex q-value and wildcard fallback
  assert.equal(negotiateEncoding('br;q=0, gzip;q=1'), 'gzip');
  assert.equal(negotiateEncoding('gzip;q=0.9, br;q=0.5'), 'gzip');
  assert.equal(negotiateEncoding('gzip;q=0.5, br;q=0.8'), 'br');
  assert.equal(negotiateEncoding('gzip;q=0.8, br;q=0.8'), 'br');
  assert.equal(negotiateEncoding('br;q=0, gzip;q=0'), null);
  assert.equal(negotiateEncoding('*'), 'br');
  assert.equal(negotiateEncoding('*;q=0'), null);
  assert.equal(negotiateEncoding('br;q=0, *;q=0.5'), 'br');
});

test('GET /api/products serves valid br and gzip payloads before and after background brotli q11 upgrade', async () => {
  // Capture entry immediately (may still be startup q6 or already upgraded q11 depending on timing)
  const initialEntry = getCachedProductsResponse();
  assert.ok(initialEntry.buffer.length > 1024);
  assert.ok(initialEntry.br);
  assert.ok(initialEntry.gz);
  assert.equal(initialEntry.headersBr['Content-Length'], initialEntry.br.length);
  assert.equal(initialEntry.headersGz['Content-Length'], initialEntry.gz.length);
  assert.ok(zlib.brotliDecompressSync(initialEntry.br).equals(initialEntry.buffer));
  assert.ok(zlib.gunzipSync(initialEntry.gz).equals(initialEntry.buffer));

  // Verify startup gzip is compressed at level 9
  const expectedGz9 = zlib.gzipSync(initialEntry.buffer, { level: 9 });
  assert.equal(initialEntry.gz.length, expectedGz9.length);

  // Wait for background quality-11 brotli upgrade to complete
  const upgraded = await waitForProductsBrotliUpgrade();
  assert.equal(upgraded, true);

  const upgradedEntry = getCachedProductsResponse();
  const expectedBr11 = zlib.brotliCompressSync(upgradedEntry.buffer, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: upgradedEntry.buffer.length,
    },
  });

  assert.equal(upgradedEntry.br.length, expectedBr11.length);
  assert.equal(upgradedEntry.headersBr['Content-Length'], upgradedEntry.br.length);
  assert.equal(upgradedEntry.etag, initialEntry.etag);
  assert.ok(zlib.brotliDecompressSync(upgradedEntry.br).equals(upgradedEntry.buffer));
  assert.ok(zlib.gunzipSync(upgradedEntry.gz).equals(upgradedEntry.buffer));
});

test('createSsrCache.getCoreSync returns warm entries synchronously and evicts on UTC date rollover', async () => {
  let currentDate = '2026-12-24';
  const coreRoutes = new Set(['/', '/shop', '/product/terracotta-vessel']);
  const cache = createSsrCache({
    isCoreRoute: (p) => coreRoutes.has(p),
    getUtcDate: () => currentDate,
    async renderHtml(canonicalPath, utcDate) {
      return `<!doctype html><html><body>${canonicalPath}:${utcDate}</body></html>`;
    },
  });

  // Cold miss returns null synchronously
  assert.equal(cache.getCoreSync('/'), null);

  await cache.warmRoutes(['/', '/shop', '/product/terracotta-vessel']);
  const entry = cache.getCoreSync('/shop');
  assert.ok(entry);
  assert.equal(entry.date, '2026-12-24');
  assert.ok(entry.headersBr);
  assert.ok(entry.headersGz);
  assert.ok(entry.headersRaw);
  assert.ok(entry.headers304);

  // Rollover clears cache synchronously on next getCoreSync call
  currentDate = '2026-12-25';
  assert.equal(cache.getCoreSync('/shop'), null);
  assert.equal(cache.stats().coreSize, 0);
  assert.equal(cache.stats().date, '2026-12-25');
});

test('raw HTTP fast-path dispatcher has exact parity with Express and delegates non-cached routes', async () => {
  await waitForProductsBrotliUpgrade();

  const coreRoutes = new Set(['/', '/shop', '/cart', '/product/terracotta-vessel']);
  const ssrCache = createSsrCache({
    isCoreRoute: (p) => coreRoutes.has(p),
    getUtcDate: () => '2026-12-25',
    async renderHtml(canonicalPath, utcDate) {
      let normalized = canonicalPath;
      const m = canonicalPath.match(/^\/product\/([^/]+)$/);
      if (m) {
        try {
          normalized = `/product/${decodeURIComponent(m[1])}`;
        } catch {
          // Keep raw segment if malformed percent-encoding, matching server/index.js
        }
      }
      return `<!doctype html><html><body>route=${normalized};date=${utcDate};${'p'.repeat(1500)}</body></html>`;
    },
  });
  await ssrCache.warmRoutes(['/', '/shop', '/cart', '/product/terracotta-vessel']);

  let expressHits = 0;

  function buildExpressApp(countHits = false) {
    const app = express();
    app.disable('x-powered-by');
    if (countHits) {
      app.use((req, res, next) => {
        expressHits += 1;
        next();
      });
    }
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

  const expressOnlyApp = buildExpressApp(false);
  const fastPathBackedApp = buildExpressApp(true);
  const fastPath = createFastPathDispatcher({
    ssrCache,
    getCachedProductsResponse,
    getCachedProductDetailResponse,
    getCachedConfigResponse,
    getCachedTestimonialsResponse,
  });

  const expressServer = await new Promise((resolve) => {
    const s = http.createServer(expressOnlyApp).listen(0, '127.0.0.1', () => resolve(s));
  });
  const fastServer = await new Promise((resolve) => {
    const s = http
      .createServer((req, res) => {
        if (fastPath(req, res)) return;
        fastPathBackedApp(req, res);
      })
      .listen(0, '127.0.0.1', () => resolve(s));
  });

  const expressPort = expressServer.address().port;
  const fastPort = fastServer.address().port;

  function assertParity(fastRes, expRes, label) {
    assert.equal(fastRes.status, expRes.status, `status mismatch for ${label}`);
    assert.equal(fastRes.headers['content-type'], expRes.headers['content-type'], `content-type mismatch for ${label}`);
    assert.equal(
      fastRes.headers['content-encoding'],
      expRes.headers['content-encoding'],
      `content-encoding mismatch for ${label}`,
    );
    assert.equal(
      fastRes.headers['cache-control'],
      expRes.headers['cache-control'],
      `cache-control mismatch for ${label}`,
    );
    assert.equal(fastRes.headers['vary'], expRes.headers['vary'], `vary mismatch for ${label}`);
    assert.equal(fastRes.headers['etag'], expRes.headers['etag'], `etag mismatch for ${label}`);
    assert.equal(
      fastRes.headers['content-length'],
      expRes.headers['content-length'],
      `content-length mismatch for ${label}`,
    );
    assert.ok(fastRes.body.equals(expRes.body), `body mismatch for ${label}`);
  }

  try {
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
      '/api/testimonials',
    ];

    for (const route of fastRoutes) {
      const hitsBefore = expressHits;

      for (const ae of ['br, gzip', 'gzip', 'identity']) {
        const [fastRes, expRes] = await Promise.all([
          rawRequest(fastPort, route, { headers: { 'Accept-Encoding': ae } }),
          rawRequest(expressPort, route, { headers: { 'Accept-Encoding': ae } }),
        ]);
        assertParity(fastRes, expRes, `GET ${route} (${ae})`);

        // 304 Not Modified with exact ETag and comma-separated If-None-Match list
        const etag = fastRes.headers['etag'];
        for (const inm of [etag, `"other-tag", ${etag}`, '*']) {
          const [fast304, exp304] = await Promise.all([
            rawRequest(fastPort, route, { headers: { 'Accept-Encoding': ae, 'If-None-Match': inm } }),
            rawRequest(expressPort, route, { headers: { 'Accept-Encoding': ae, 'If-None-Match': inm } }),
          ]);
          assert.equal(fast304.status, 304, `Expected 304 for ${route} with If-None-Match: ${inm}`);
          assertParity(fast304, exp304, `304 ${route} (${inm})`);
        }
      }

      // HEAD parity
      const [fastHead, expHead] = await Promise.all([
        rawRequest(fastPort, route, { method: 'HEAD', headers: { 'Accept-Encoding': 'br, gzip' } }),
        rawRequest(expressPort, route, { method: 'HEAD', headers: { 'Accept-Encoding': 'br, gzip' } }),
      ]);
      assertParity(fastHead, expHead, `HEAD ${route}`);
      assert.equal(fastHead.body.length, 0);

      assert.equal(expressHits, hitsBefore, `Expected Express to be bypassed for fast-path route ${route}`);
    }

    // Delegated routes MUST reach Express and match Express responses
    const delegatedGetRoutes = [
      '/api/products?category=vases',
      '/api/products?summary=1',
      '/api/products?category=tableware&q=clay&sort=price-asc',
      '/api/products/does-not-exist',
      '/api/products/%E0%A4%A',
      '/product/does-not-exist',
      '/product/%E0%A4%A',
      '/cart',
      '/healthz',
    ];

    for (const route of delegatedGetRoutes) {
      const hitsBefore = expressHits;
      const [fastRes, expRes] = await Promise.all([
        rawRequest(fastPort, route, { headers: { 'Accept-Encoding': 'br, gzip' } }),
        rawRequest(expressPort, route, { headers: { 'Accept-Encoding': 'br, gzip' } }),
      ]);
      assert.equal(expressHits, hitsBefore + 1, `Expected Express delegation for ${route}`);
      assertParity(fastRes, expRes, `Delegated GET ${route}`);
    }

    // Scoped POST body parsers on /api/newsletter and /api/collect, plus 405 on POST /
    const newsletterJson = await rawRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'potter@terra.example' }),
    });
    assert.equal(newsletterJson.status, 200);
    assert.deepEqual(JSON.parse(newsletterJson.body.toString('utf8')), {
      ok: true,
      email: 'potter@terra.example',
    });

    const newsletterForm = await rawRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=kiln%40terra.example',
    });
    assert.equal(newsletterForm.status, 200);
    assert.deepEqual(JSON.parse(newsletterForm.body.toString('utf8')), {
      ok: true,
      email: 'kiln@terra.example',
    });

    const newsletterBad = await rawRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert.equal(newsletterBad.status, 400);

    const newsletterMalformed = await rawRequest(fastPort, '/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(newsletterMalformed.status, 400);
    assert.deepEqual(JSON.parse(newsletterMalformed.body.toString('utf8')), { error: 'Invalid JSON body' });

    const collectRes = await rawRequest(fastPort, '/api/collect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'purchase', total: 120 }),
    });
    assert.equal(collectRes.status, 204);
    assert.equal(collectRes.body.length, 0);

    const methodNotAllowed = await rawRequest(fastPort, '/', { method: 'POST' });
    assert.equal(methodNotAllowed.status, 405);
  } finally {
    await Promise.all([
      new Promise((resolve) => expressServer.close(resolve)),
      new Promise((resolve) => fastServer.close(resolve)),
    ]);
  }
});
