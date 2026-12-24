import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { api } from '../../server/api.js';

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
