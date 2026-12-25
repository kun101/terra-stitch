import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildRecommendationBoard, correctionFor, searchCatalog, warmCatalogIndex } from '../../src/lib/fuzzy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const productsData = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'products.json'), 'utf8'));
const catalog = Array.isArray(productsData) ? productsData : productsData.products;

test('handles empty catalog cleanly without DOM access', () => {
  assert.equal(typeof globalThis.document, 'undefined');

  const board = buildRecommendationBoard([], '');
  assert.deepEqual(board, { pairs: [], all: [] });

  const search = searchCatalog([], 'terracotta');
  assert.deepEqual(search, { rows: [], suggestion: '' });
});

test('buildRecommendationBoard scores products, formats prices, and runs without DOM layout calls', () => {
  assert.equal(typeof globalThis.document, 'undefined');

  const board = buildRecommendationBoard(catalog, '');
  assert.equal(board.all.length, catalog.length);
  assert.equal(board.pairs.length, 4);
  for (const item of board.pairs) {
    assert.match(item.priceLabel, /^\$\d+\.\d{2}$/);
    assert.equal(typeof item._score, 'number');
  }
});

test('searchCatalog returns catalog directly for empty query and strict subset for terracotta', () => {
  assert.equal(typeof globalThis.document, 'undefined');

  const catalogBySlug = new Map(catalog.map((product) => [product.slug, product]));

  const all = searchCatalog(catalog, '');
  assert.equal(all.rows, catalog);
  assert.equal(all.rows.length, catalog.length);
  assert.equal(all.suggestion, '');
  for (const row of all.rows) {
    assert.strictEqual(row, catalogBySlug.get(row.slug));
  }

  const whitespace = searchCatalog(catalog, '   ');
  assert.equal(whitespace.rows, catalog);
  assert.equal(whitespace.suggestion, '');

  assert.deepEqual(searchCatalog(null, ''), { rows: [], suggestion: '' });

  const terracotta = searchCatalog(catalog, 'terracotta');
  assert.ok(terracotta.rows.length > 0);
  assert.ok(terracotta.rows.length < catalog.length);
  assert.ok(terracotta.rows.some((row) => row.slug === 'terracotta-vessel'));
  for (const row of terracotta.rows) {
    assert.strictEqual(row, catalogBySlug.get(row.slug));
  }
});

test('correctionFor and searchCatalog suggest vase for typo vaze', () => {
  const typo = searchCatalog(catalog, 'vaze');
  assert.equal(typo.suggestion, 'Did you mean “vase”?');
  assert.ok(typo.rows.length > 0);

  const direct = correctionFor('vaze');
  assert.deepEqual(direct, { suggestion: 'Did you mean “vase”?', corrected: 'vase' });

  assert.deepEqual(correctionFor('va'), { suggestion: '', corrected: '' });
  assert.deepEqual(correctionFor('vase'), { suggestion: '', corrected: '' });
});

test('warmCatalogIndex safely warms index and vocabulary for subsequent lookups', () => {
  warmCatalogIndex([]);
  warmCatalogIndex(null);

  const freshCatalog = catalog.map((item) => ({ ...item }));
  warmCatalogIndex(freshCatalog);

  const board = buildRecommendationBoard(freshCatalog, 'kiln');
  assert.equal(board.pairs.length, 4);
  assert.equal(correctionFor('vaze').corrected, 'vase');
});
