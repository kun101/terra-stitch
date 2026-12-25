import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatPrice } from '../../src/lib/api.js';
import { searchCatalog } from '../../src/lib/fuzzy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const productsData = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'products.json'), 'utf8'));
const catalog = Array.isArray(productsData) ? productsData : productsData.products;

test('formatPrice caches Intl.NumberFormat per currency and preserves exact output', () => {
  const OriginalNumberFormat = Intl.NumberFormat;
  const expectedUsd = new OriginalNumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(120);
  const expectedEur = new OriginalNumberFormat('en-US', { style: 'currency', currency: 'EUR' }).format(48.5);
  const expectedGbp = new OriginalNumberFormat('en-US', { style: 'currency', currency: 'GBP' }).format(99);

  let constructCount = 0;
  function CountingNumberFormat(...args) {
    constructCount += 1;
    return new OriginalNumberFormat(...args);
  }
  CountingNumberFormat.prototype = OriginalNumberFormat.prototype;
  CountingNumberFormat.supportedLocalesOf = OriginalNumberFormat.supportedLocalesOf;

  Intl.NumberFormat = CountingNumberFormat;
  try {
    // Use currencies not yet cached in this process so we observe construction count directly.
    assert.equal(formatPrice(48.5, 'EUR'), expectedEur);
    assert.equal(formatPrice(48.5, 'EUR'), expectedEur);
    assert.equal(formatPrice(12.25, 'EUR'), new OriginalNumberFormat('en-US', { style: 'currency', currency: 'EUR' }).format(12.25));
    assert.equal(constructCount, 1, 'Expected Intl.NumberFormat to be constructed only once for EUR');

    assert.equal(formatPrice(99, 'GBP'), expectedGbp);
    assert.equal(formatPrice(99, 'GBP'), expectedGbp);
    assert.equal(constructCount, 2, 'Expected Intl.NumberFormat to be constructed only once per distinct currency');

    // Default USD currency parity
    assert.equal(formatPrice(120), expectedUsd);
    assert.equal(formatPrice(120, 'USD'), expectedUsd);
  } finally {
    Intl.NumberFormat = OriginalNumberFormat;
  }
});

test('formatPrice executes 64 cached calls in under 1 ms', () => {
  // Warm up cache and JIT
  for (let i = 0; i < 64; i += 1) {
    formatPrice(40 + i);
  }

  const start = performance.now();
  let last = '';
  for (let i = 0; i < 64; i += 1) {
    last = formatPrice(40 + i);
  }
  const elapsedMs = performance.now() - start;

  assert.equal(last, '$103.00');
  assert.ok(elapsedMs < 1, `Expected 64 cached formatPrice calls to finish in < 1 ms, took ${elapsedMs.toFixed(3)} ms`);
});

test('searchCatalog preserves exact product object references from catalog', () => {
  const catalogBySlug = new Map(catalog.map((product) => [product.slug, product]));

  for (const query of ['', 'vase', 'terracotta', 'vaze']) {
    const result = searchCatalog(catalog, query);
    assert.ok(result.rows.length > 0, `Expected matches for query "${query}"`);
    for (const row of result.rows) {
      const original = catalogBySlug.get(row.slug);
      assert.strictEqual(row, original, `Expected exact object reference for ${row.slug} (query "${query}")`);
      assert.equal(Object.hasOwn(row, '_score'), false);
    }
  }
});
