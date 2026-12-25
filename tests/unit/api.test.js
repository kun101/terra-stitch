import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import express from 'express';
import { api } from '../../server/api.js';
import { createCompressionMiddleware } from '../../server/compression.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../server/data');

const rawProducts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'products.json'), 'utf8'));
const rawReviews = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'reviews.json'), 'utf8'));

function referenceProductsList({ category = '', q = '', sort = 'featured' } = {}) {
  const normCategory = String(category || '').trim().toLowerCase();
  const normQuery = String(q || '').trim().toLowerCase();
  const sortKey = String(sort || 'featured');

  let filtered = rawProducts.filter((product) => {
    if (normCategory && normCategory !== 'all' && product.category !== normCategory) return false;
    if (!normQuery) return true;
    const haystack = [
      product.name,
      product.categoryLabel,
      product.shortDescription,
      product.description,
      product.tags.join(' '),
      product.materials.clay,
      product.materials.glaze,
      product.colorway,
    ]
      .join(' ')
      .toLowerCase();
    return normQuery
      .split(/\s+/)
      .filter(Boolean)
      .every((token) => haystack.includes(token));
  });

  if (sortKey === 'price-asc') {
    filtered = filtered.slice().sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
  } else if (sortKey === 'price-desc') {
    filtered = filtered.slice().sort((a, b) => b.price - a.price || a.slug.localeCompare(b.slug));
  } else if (sortKey === 'rating') {
    filtered = filtered.slice().sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
  } else {
    filtered = filtered
      .slice()
      .sort(
        (a, b) =>
          (b.featured ? 1 : 0) - (a.featured ? 1 : 0) ||
          (a.featuredRank ?? 999) - (b.featuredRank ?? 999) ||
          a.slug.localeCompare(b.slug),
      );
  }

  return {
    products: filtered.map((product) => ({
      ...product,
      reviews: rawReviews.filter((review) => review.productSlug === product.slug),
    })),
    total: filtered.length,
  };
}

let server;
let baseUrl;

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', api);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/products matches reference output for default, filtered, and sorted queries', async () => {
  const cases = [
    { path: '/api/products', params: {} },
    { path: '/api/products?category=all', params: { category: 'all' } },
    { path: '/api/products?sort=unknown', params: { sort: 'unknown' } },
    { path: '/api/products?category=vases', params: { category: 'vases' } },
    { path: '/api/products?sort=price-asc', params: { sort: 'price-asc' } },
    { path: '/api/products?sort=price-desc', params: { sort: 'price-desc' } },
    { path: '/api/products?sort=rating', params: { sort: 'rating' } },
    { path: '/api/products?q=terracotta', params: { q: 'terracotta' } },
    {
      path: '/api/products?category=tableware&q=stoneware+glaze&sort=price-asc',
      params: { category: 'tableware', q: 'stoneware glaze', sort: 'price-asc' },
    },
  ];

  for (const testCase of cases) {
    const res = await fetch(`${baseUrl}${testCase.path}`);
    assert.equal(res.status, 200, `Expected 200 for ${testCase.path}`);
    assert.match(res.headers.get('content-type') || '', /^application\/json;\s*charset=utf-8$/i);
    const body = await res.json();
    const expected = referenceProductsList(testCase.params);
    assert.deepEqual(body, expected, `JSON mismatch for ${testCase.path}`);
    assert.equal(JSON.stringify(body), JSON.stringify(expected), `Serialized JSON mismatch for ${testCase.path}`);
  }
});

test('GET /api/products/:slug returns precomputed detail payload with date-descending reviews and 404 for unknown slug', async () => {
  const res = await fetch(`${baseUrl}/api/products/terracotta-vessel`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^application\/json;\s*charset=utf-8$/i);
  const body = await res.json();

  const expectedReviews = rawReviews
    .filter((r) => r.productSlug === 'terracotta-vessel')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  assert.equal(body.slug, 'terracotta-vessel');
  assert.deepEqual(body.reviews, expectedReviews);
  assert.equal(body.related.length, 4);
  assert.equal(body.priceHistory.length, 12);

  // Confirm review order differs from raw file order on /api/products when dates are unsorted
  const listRes = await fetch(`${baseUrl}/api/products`);
  const listBody = await listRes.json();
  const listProduct = listBody.products.find((p) => p.slug === 'terracotta-vessel');
  const rawOrderReviews = rawReviews.filter((r) => r.productSlug === 'terracotta-vessel');
  assert.deepEqual(listProduct.reviews, rawOrderReviews);

  // Unknown slug returns 404 JSON
  const notFound = await fetch(`${baseUrl}/api/products/does-not-exist`);
  assert.equal(notFound.status, 404);
  assert.match(notFound.headers.get('content-type') || '', /^application\/json;\s*charset=utf-8$/i);
  assert.deepEqual(await notFound.json(), { error: 'Product not found', slug: 'does-not-exist' });
});

test('product API requests do not call fs.readFileSync or mutate cached catalog order', async () => {
  const originalReadFileSync = fs.readFileSync;
  let readFileSyncCalls = 0;
  fs.readFileSync = (...args) => {
    readFileSyncCalls += 1;
    return originalReadFileSync.apply(fs, args);
  };

  try {
    const beforeDefault = await (await fetch(`${baseUrl}/api/products`)).text();
    await fetch(`${baseUrl}/api/products?sort=price-asc`);
    await fetch(`${baseUrl}/api/products?sort=price-desc`);
    await fetch(`${baseUrl}/api/products?sort=rating`);
    await fetch(`${baseUrl}/api/products?category=vases&q=clay`);
    await fetch(`${baseUrl}/api/products/terracotta-vessel`);
    await fetch(`${baseUrl}/api/products/unknown-slug`);
    const afterDefault = await (await fetch(`${baseUrl}/api/products`)).text();

    assert.equal(readFileSyncCalls, 0, 'Expected zero fs.readFileSync calls during request handling');
    assert.equal(afterDefault, beforeDefault, 'Default catalog response must remain immutable across requests');
  } finally {
    fs.readFileSync = originalReadFileSync;
  }
});

function rawRequest(urlBase, urlPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, urlBase);
    const req = http.request(url, { method, headers }, (res) => {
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
    req.end();
  });
}

test('static API endpoints serve precompressed br/gzip and raw identity with ETag, 304, and HEAD support', async () => {
  const compressedPaths = [
    '/api/products',
    '/api/products?summary=1',
    '/api/products/terracotta-vessel',
    '/api/testimonials',
  ];

  for (const urlPath of compressedPaths) {
    const rawRes = await rawRequest(baseUrl, urlPath, {
      headers: { 'Accept-Encoding': 'identity' },
    });
    assert.equal(rawRes.status, 200, `Expected 200 raw for ${urlPath}`);
    assert.equal(rawRes.headers['content-encoding'], undefined, `No Content-Encoding for raw ${urlPath}`);
    assert.equal(rawRes.headers['cache-control'], 'public, max-age=60');
    assert.match(rawRes.headers.vary || '', /accept-encoding/i);
    assert.match(rawRes.headers.etag || '', /^W\/"/);
    assert.equal(Number(rawRes.headers['content-length']), rawRes.body.length);

    const brRes = await rawRequest(baseUrl, urlPath, {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(brRes.status, 200, `Expected 200 br for ${urlPath}`);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.equal(brRes.headers['cache-control'], 'public, max-age=60');
    assert.match(brRes.headers.vary || '', /accept-encoding/i);
    assert.equal(brRes.headers.etag, rawRes.headers.etag);
    assert.equal(Number(brRes.headers['content-length']), brRes.body.length);
    assert.ok(zlib.brotliDecompressSync(brRes.body).equals(rawRes.body), `br payload mismatch for ${urlPath}`);

    const gzRes = await rawRequest(baseUrl, urlPath, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(gzRes.status, 200, `Expected 200 gzip for ${urlPath}`);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.equal(gzRes.headers['cache-control'], 'public, max-age=60');
    assert.match(gzRes.headers.vary || '', /accept-encoding/i);
    assert.equal(gzRes.headers.etag, rawRes.headers.etag);
    assert.equal(Number(gzRes.headers['content-length']), gzRes.body.length);
    assert.ok(zlib.gunzipSync(gzRes.body).equals(rawRes.body), `gzip payload mismatch for ${urlPath}`);

    if (urlPath === '/api/products') {
      assert.ok(brRes.body.length < 70 * 1024, `br /api/products should be < 70 KB (got ${brRes.body.length})`);
      assert.ok(gzRes.body.length < 70 * 1024, `gzip /api/products should be < 70 KB (got ${gzRes.body.length})`);
    }

    const notModified = await rawRequest(baseUrl, urlPath, {
      headers: {
        'Accept-Encoding': 'br, gzip',
        'If-None-Match': rawRes.headers.etag,
      },
    });
    assert.equal(notModified.status, 304, `Expected 304 for ${urlPath}`);
    assert.equal(notModified.body.length, 0);
  }

  // /api/config is below the 1024-byte compression threshold: cached, raw UTF-8, supports 304
  const configRes = await rawRequest(baseUrl, '/api/config', {
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(configRes.status, 200);
  assert.equal(configRes.headers['content-encoding'], undefined);
  assert.equal(configRes.headers['cache-control'], 'public, max-age=60');
  assert.match(configRes.headers.vary || '', /accept-encoding/i);
  assert.match(configRes.headers.etag || '', /^W\/"/);
  assert.equal(JSON.parse(configRes.body.toString('utf8')).promo.code, 'TERRA10');

  const config304 = await rawRequest(baseUrl, '/api/config', {
    headers: {
      'Accept-Encoding': 'br, gzip',
      'If-None-Match': configRes.headers.etag,
    },
  });
  assert.equal(config304.status, 304);
  assert.equal(config304.body.length, 0);

  // HEAD /api/products omits Content-Encoding and returns an empty body
  const headRes = await rawRequest(baseUrl, '/api/products', {
    method: 'HEAD',
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers['content-encoding'], undefined);
  assert.match(headRes.headers.vary || '', /accept-encoding/i);
  assert.match(headRes.headers.etag || '', /^W\/"/);
  assert.equal(headRes.body.length, 0);
});

test('createCompressionMiddleware takes synchronous passthrough for precompressed static API routes', async () => {
  const syncResults = new Map();
  const app = express();
  app.use((req, res, next) => {
    let endCalled = false;
    const origEnd = res.end.bind(res);
    res.end = function trackedEnd(...args) {
      endCalled = true;
      return origEnd(...args);
    };
    res.locals._wasSync = () => endCalled;
    next();
  });
  app.use(createCompressionMiddleware());
  app.use('/api', (req, res, next) => {
    const wrappedEnd = res.end.bind(res);
    res.end = function afterApiEnd(...args) {
      const ret = wrappedEnd(...args);
      syncResults.set(req.originalUrl, res.locals._wasSync());
      return ret;
    };
    next();
  });
  app.use('/api', api);

  const compServer = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const compBase = `http://127.0.0.1:${compServer.address().port}`;

  try {
    for (const urlPath of [
      '/api/products',
      '/api/products?summary=1',
      '/api/products/terracotta-vessel',
      '/api/testimonials',
      '/api/config',
    ]) {
      const res = await rawRequest(compBase, urlPath, {
        headers: { 'Accept-Encoding': 'br, gzip' },
      });
      assert.equal(res.status, 200, `Expected 200 for ${urlPath}`);
      assert.equal(
        syncResults.get(urlPath),
        true,
        `Expected synchronous passthrough (no async zlib) for ${urlPath}`,
      );
    }

    // Filtered query is not precompressed and should still be compressed asynchronously by middleware
    const filteredRes = await rawRequest(compBase, '/api/products?category=vases', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(filteredRes.status, 200);
    assert.equal(filteredRes.headers['content-encoding'], 'br');
    assert.equal(
      syncResults.get('/api/products?category=vases'),
      false,
      'Expected async runtime compression for filtered /api/products query',
    );
    const filteredJson = JSON.parse(zlib.brotliDecompressSync(filteredRes.body).toString('utf8'));
    assert.ok(filteredJson.total > 0);
  } finally {
    await new Promise((resolve) => compServer.close(resolve));
  }
});
