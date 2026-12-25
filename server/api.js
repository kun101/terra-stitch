import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import express, { Router } from 'express';
import { buildRecommendationBoard } from '../src/lib/fuzzy.js';
import { computeRelated } from '../src/lib/similarity.js';
import { negotiateEncoding } from './compression.js';
import { matchesIfNoneMatch } from './ssrCache.js';

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

function loadRawData() {
  const products = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'products.json'), 'utf8'));
  const reviews = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'reviews.json'), 'utf8'));
  return { products, reviews };
}

const CATEGORIES = [
  { id: 'vases', label: 'Vases', image: '/images/products/terracotta-vessel.png' },
  { id: 'tableware', label: 'Tableware', image: '/images/products/speckled-breakfast-bowl.png' },
  { id: 'planters', label: 'Planters', image: '/images/products/terra-cylinder-planter.png' },
  { id: 'sculptural', label: 'Sculptural', image: '/images/products/cairn-object.png' },
];

const TESTIMONIALS = [
  {
    id: 't1',
    name: 'Mara Ellison',
    location: 'Portland, OR',
    quote:
      'I have slowly replaced most of my cupboard with pieces from this studio. Everything feels considered, from the weight in your hand to the way the glaze catches the light.',
    rating: 5,
    productSlug: 'speckled-breakfast-bowl',
  },
  {
    id: 't2',
    name: 'Devon Park',
    location: 'Austin, TX',
    quote:
      'The terracotta vessel was my first purchase and it is still the piece guests ask about. It manages to be both sculptural and useful, which is rare.',
    rating: 5,
    productSlug: 'terracotta-vessel',
  },
  {
    id: 't3',
    name: 'Priya Raman',
    location: 'Chicago, IL',
    quote:
      'Packaging was thoughtful, shipping was quick, and the mug feels like it was made for my hand. I have already ordered two more as gifts.',
    rating: 5,
    productSlug: 'hearth-mug',
  },
  {
    id: 't4',
    name: 'Jonah Fields',
    location: 'Asheville, NC',
    quote:
      'There is a quiet confidence in this work. Nothing is over-decorated; the form and the clay do the talking. My planter has aged beautifully on the porch.',
    rating: 5,
    productSlug: 'mossy-footed-planter',
  },
  {
    id: 't5',
    name: 'Clara Whitmore',
    location: 'Brooklyn, NY',
    quote:
      'I bought a serving platter for a dinner party and ended up using it every day since. It cleans up easily and still looks like an heirloom.',
    rating: 4,
    productSlug: 'fig-and-ash-serving-platter',
  },
  {
    id: 't6',
    name: 'Elliot Sato',
    location: 'Seattle, WA',
    quote:
      'Small-batch means small differences, and that is exactly what I wanted. The two bud vases I ordered are clearly siblings, not copies.',
    rating: 5,
    productSlug: 'sandstone-bud-vase',
  },
];

function tokenVector(product) {
  const weights = new Map();
  const add = (token, weight) => {
    if (!token) return;
    weights.set(token, (weights.get(token) || 0) + weight);
  };
  add(`category:${product.category}`, 1.4);
  add(`color:${product.colorway}`, 0.9);
  for (const tag of product.tags) add(`tag:${tag}`, 1);
  if (product.materials) {
    add(`clay:${product.materials.clay}`, 0.8);
    add(`glaze:${product.materials.glaze}`, 0.8);
    add(`finish:${product.materials.finish}`, 0.5);
  }
  add(`price:${Math.round(product.price / 40)}`, 0.4);
  return weights;
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const value of a.values()) na += value * value;
  for (const value of b.values()) nb += value * value;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (other) dot += value * other;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function buildRelated(product, products, vectorBySlug) {
  const base = vectorBySlug.get(product.slug);
  return products
    .filter((candidate) => candidate.slug !== product.slug)
    .map((candidate) => ({
      product: candidate,
      score:
        cosine(base, vectorBySlug.get(candidate.slug)) +
        (candidate.category === product.category ? 0.12 : 0) +
        (candidate.rating >= 4.6 ? 0.04 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.product.slug.localeCompare(b.product.slug))
    .slice(0, 4)
    .map(({ product: candidate }) => ({
      slug: candidate.slug,
      name: candidate.name,
      category: candidate.category,
      price: candidate.price,
      rating: candidate.rating,
      reviewCount: candidate.reviewCount,
      image: candidate.image,
      badge: candidate.badge,
      shortDescription: candidate.shortDescription,
    }));
}

function hashSlug(slug) {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i += 1) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildPriceHistory(product) {
  const seed = hashSlug(product.slug);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months.map((label, index) => {
    const wobble = Math.sin((seed % 97) * 0.37 + index * 0.9) * 0.055;
    const drift = (index - 6) * 0.004;
    const price = Math.round(product.price * (1 + wobble + drift));
    const demand = Math.round(38 + Math.abs(Math.sin(seed * 0.011 + index * 0.68)) * 46 + (index > 8 ? 8 : 0));
    return { month: `2025-${String(index + 1).padStart(2, '0')}`, label, price, demand };
  });
}

function normalizeQuery(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function buildSearchHaystack(product) {
  return [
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
}

function matchesQuery(haystack, tokens) {
  if (tokens.length === 0) return true;
  return tokens.every((token) => haystack.includes(token));
}

function compareFeatured(a, b) {
  return (
    (b.featured ? 1 : 0) - (a.featured ? 1 : 0) ||
    (a.featuredRank ?? 999) - (b.featuredRank ?? 999) ||
    a.slug.localeCompare(b.slug)
  );
}

function computeWeakEtag(buffer) {
  const hash = crypto.createHash('sha1').update(buffer).digest('base64').slice(0, 27);
  return `W/"${buffer.length.toString(16)}-${hash}"`;
}

const COMPRESSION_THRESHOLD = 1024;
const STARTUP_BROTLI_QUALITY = 6;
const STARTUP_GZIP_LEVEL = 6;
const PRODUCTS_GZIP_LEVEL = 9;
const PRODUCTS_BG_BROTLI_QUALITY = 11;

function buildApiHeaders(etag, rawLength, brLength, gzLength) {
  const headers304 = Object.freeze({
    'Cache-Control': 'public, max-age=60',
    ETag: etag,
    Vary: 'Accept-Encoding',
  });
  const headersRaw = Object.freeze({
    'Cache-Control': 'public, max-age=60',
    ETag: etag,
    Vary: 'Accept-Encoding',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': rawLength,
  });
  const headersBr =
    brLength != null
      ? Object.freeze({
          'Cache-Control': 'public, max-age=60',
          ETag: etag,
          Vary: 'Accept-Encoding',
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'br',
          'Content-Length': brLength,
        })
      : null;
  const headersGz =
    gzLength != null
      ? Object.freeze({
          'Cache-Control': 'public, max-age=60',
          ETag: etag,
          Vary: 'Accept-Encoding',
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Content-Length': gzLength,
        })
      : null;
  return { headers304, headersRaw, headersBr, headersGz };
}

function buildCachedResponse(
  payload,
  { brotliQuality = STARTUP_BROTLI_QUALITY, gzipLevel = STARTUP_GZIP_LEVEL } = {},
) {
  const buffer = Buffer.from(JSON.stringify(payload), 'utf8');
  let br = null;
  let gz = null;
  if (buffer.length > COMPRESSION_THRESHOLD) {
    br = zlib.brotliCompressSync(buffer, {
      params: {
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
        [zlib.constants.BROTLI_PARAM_QUALITY]: brotliQuality,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
      },
    });
    gz = zlib.gzipSync(buffer, { level: gzipLevel });
  }
  const etag = computeWeakEtag(buffer);
  const { headers304, headersRaw, headersBr, headersGz } = buildApiHeaders(
    etag,
    buffer.length,
    br ? br.length : null,
    gz ? gz.length : null,
  );
  return { buffer, br, gz, etag, headers304, headersRaw, headersBr, headersGz };
}

function buildCatalogCache() {
  const { products, reviews } = loadRawData();

  const rawReviewsBySlug = new Map();
  for (const review of reviews) {
    let list = rawReviewsBySlug.get(review.productSlug);
    if (!list) {
      list = [];
      rawReviewsBySlug.set(review.productSlug, list);
    }
    list.push(review);
  }

  const sortedReviewsBySlug = new Map();
  for (const [slug, list] of rawReviewsBySlug) {
    sortedReviewsBySlug.set(
      slug,
      list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    );
  }

  const vectorBySlug = new Map();
  for (const product of products) {
    vectorBySlug.set(product.slug, tokenVector(product));
  }

  const catalogProducts = [];
  const catalogProductBySlug = new Map();
  const haystackBySlug = new Map();
  const detailPayloadBySlug = new Map();
  const detailResponseBySlug = new Map();

  for (const product of products) {
    const rawReviews = rawReviewsBySlug.get(product.slug) || [];
    const sortedReviews = sortedReviewsBySlug.get(product.slug) || [];

    const catalogProduct = {
      ...product,
      reviews: rawReviews,
    };
    catalogProducts.push(catalogProduct);
    catalogProductBySlug.set(product.slug, catalogProduct);
    haystackBySlug.set(product.slug, buildSearchHaystack(product));

    const detailPayload = {
      ...product,
      reviews: sortedReviews,
      related: buildRelated(product, products, vectorBySlug),
      priceHistory: buildPriceHistory(product),
    };
    detailPayloadBySlug.set(product.slug, detailPayload);
    detailResponseBySlug.set(product.slug, buildCachedResponse(detailPayload));
  }

  const summaryProducts = products.slice();
  const featuredSummaryProducts = summaryProducts.slice().sort(compareFeatured);
  const homeFeatured = featuredSummaryProducts
    .filter((product) => product.featured)
    .sort((a, b) => (a.featuredRank ?? 99) - (b.featuredRank ?? 99))
    .slice(0, 5);
  const homeNewest = featuredSummaryProducts
    .filter((product) => product.isNew)
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 8);
  const homeSlugSet = new Set();
  const homeSummaryProducts = [];
  for (const product of [...homeFeatured, ...homeNewest]) {
    if (!homeSlugSet.has(product.slug)) {
      homeSlugSet.add(product.slug);
      homeSummaryProducts.push(product);
    }
  }
  const defaultSummaryProductsResponse = buildCachedResponse({
    products: featuredSummaryProducts,
    total: featuredSummaryProducts.length,
  });

  const featuredProducts = catalogProducts.slice().sort(compareFeatured);
  const defaultProductsResponse = buildCachedResponse(
    {
      products: featuredProducts,
      total: featuredProducts.length,
    },
    { gzipLevel: PRODUCTS_GZIP_LEVEL },
  );

  const configResponse = buildCachedResponse(getConfig());
  const testimonialsResponse = buildCachedResponse(getTestimonials());

  return {
    catalogProducts,
    catalogProductBySlug,
    featuredProducts,
    summaryProducts,
    featuredSummaryProducts,
    homeSummaryProducts,
    haystackBySlug,
    configResponse,
    testimonialsResponse,
    defaultProductsResponse,
    defaultSummaryProductsResponse,
    detailPayloadBySlug,
    detailResponseBySlug,
    homePairs: null,
    relatedBySlug: new Map(),
  };
}

const CATALOG = buildCatalogCache();

function scheduleProductsBrotliUpgrade(catalog) {
  const initial = catalog.defaultProductsResponse;
  if (!initial || !initial.buffer || initial.buffer.length <= COMPRESSION_THRESHOLD) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    zlib.brotliCompress(
      initial.buffer,
      {
        params: {
          [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          [zlib.constants.BROTLI_PARAM_QUALITY]: PRODUCTS_BG_BROTLI_QUALITY,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: initial.buffer.length,
        },
      },
      (err, compressed) => {
        if (err || !compressed || compressed.length === 0) {
          if (err) {
            console.error('[terra] background brotli q11 compression failed for /api/products', err);
          }
          resolve(false);
          return;
        }
        const headersBr = Object.freeze({
          'Cache-Control': 'public, max-age=60',
          ETag: initial.etag,
          Vary: 'Accept-Encoding',
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'br',
          'Content-Length': compressed.length,
        });
        // Atomically replace the cached entry so br buffer and Content-Length header always match
        catalog.defaultProductsResponse = Object.freeze({
          buffer: initial.buffer,
          br: compressed,
          gz: initial.gz,
          etag: initial.etag,
          headers304: initial.headers304,
          headersRaw: initial.headersRaw,
          headersBr,
          headersGz: initial.headersGz,
        });
        resolve(true);
      },
    );
  });
}

const productsBrotliUpgradePromise = scheduleProductsBrotliUpgrade(CATALOG);

export function waitForProductsBrotliUpgrade() {
  return productsBrotliUpgradePromise;
}

export function getCachedProductsResponse() {
  return CATALOG.defaultProductsResponse;
}

export function getCachedProductDetailResponse(slug) {
  return CATALOG.detailResponseBySlug.get(slug) || null;
}

export function getCachedConfigResponse() {
  return CATALOG.configResponse;
}

export function getCachedTestimonialsResponse() {
  return CATALOG.testimonialsResponse;
}

export function getConfig() {
  return {
    store: {
      name: 'Terra & Kiln',
      tagline: 'Hand-thrown stoneware from a small coastal studio',
      currency: 'USD',
      freeShippingThreshold: 75,
      studio: 'Kiln House, Mendocino Coast',
      hours: 'Studio visits by appointment, Thu–Sat',
    },
    promo: {
      text: 'Free studio shipping over $75 · Use code TERRA10 for 10% off your first order',
      code: 'TERRA10',
    },
    heroImage: '/images/hero.png',
    collectionImage: '/images/collection-header.png',
    categories: CATEGORIES,
    announcement: 'New autumn glaze run is live — small batches only.',
  };
}

export function getCatalogSummary() {
  return CATALOG.featuredSummaryProducts;
}

export function getHomeCatalogSummary() {
  return CATALOG.homeSummaryProducts;
}

export function getHomePairs() {
  if (!CATALOG.homePairs) {
    CATALOG.homePairs = buildRecommendationBoard(CATALOG.catalogProducts, '')
      .pairs.slice(0, 3)
      .map(({ slug, name, priceLabel }) => ({ slug, name, priceLabel }));
  }
  return CATALOG.homePairs;
}

export function getProductBySlug(slug) {
  return CATALOG.detailPayloadBySlug.get(slug) || null;
}

export function getProductRelated(slug) {
  if (CATALOG.relatedBySlug.has(slug)) {
    return CATALOG.relatedBySlug.get(slug);
  }
  const product = CATALOG.catalogProductBySlug.get(slug);
  if (!product) return [];
  const related = computeRelated(CATALOG.catalogProducts, product).map(({ reviews: _reviews, ...rest }) => rest);
  CATALOG.relatedBySlug.set(slug, related);
  return related;
}

export function getTestimonials() {
  return { testimonials: TESTIMONIALS };
}

export function sendCachedResponse(req, res, cached) {
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && matchesIfNoneMatch(ifNoneMatch, cached.etag)) {
    res.writeHead(304, cached.headers304);
    res.end();
    return;
  }

  if (req.method === 'HEAD') {
    res.writeHead(200, cached.headersRaw);
    res.end();
    return;
  }

  const encoding = negotiateEncoding(req.headers['accept-encoding']);
  if (encoding === 'br' && cached.br) {
    res.writeHead(200, cached.headersBr);
    res.end(cached.br);
    return;
  }
  if (encoding === 'gzip' && cached.gz) {
    res.writeHead(200, cached.headersGz);
    res.end(cached.gz);
    return;
  }

  res.writeHead(200, cached.headersRaw);
  res.end(cached.buffer);
}

const parseJson = express.json({ limit: '256kb' });
const parseUrlencoded = express.urlencoded({ extended: false });

export const api = Router();

api.get('/config', (req, res) => {
  sendCachedResponse(req, res, CATALOG.configResponse);
});

api.get('/products', (req, res) => {
  const isSummary = req.query.summary === '1';
  const category = normalizeQuery(req.query.category);
  const query = normalizeQuery(req.query.q);
  const sort = String(req.query.sort || 'featured');
  const isCustomSort = sort === 'price-asc' || sort === 'price-desc' || sort === 'rating';
  const hasCategoryFilter = Boolean(category && category !== 'all');

  if (!hasCategoryFilter && !query && !isCustomSort) {
    const cached = isSummary ? CATALOG.defaultSummaryProductsResponse : CATALOG.defaultProductsResponse;
    sendCachedResponse(req, res, cached);
    return;
  }

  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  const source = isSummary
    ? isCustomSort
      ? CATALOG.summaryProducts
      : CATALOG.featuredSummaryProducts
    : isCustomSort
      ? CATALOG.catalogProducts
      : CATALOG.featuredProducts;
  const filtered = source.filter((product) => {
    if (hasCategoryFilter && product.category !== category) return false;
    return matchesQuery(CATALOG.haystackBySlug.get(product.slug), tokens);
  });

  if (sort === 'price-asc') {
    filtered.sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
  } else if (sort === 'price-desc') {
    filtered.sort((a, b) => b.price - a.price || a.slug.localeCompare(b.slug));
  } else if (sort === 'rating') {
    filtered.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
  }

  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ products: filtered, total: filtered.length });
});

api.get('/products/:slug', (req, res) => {
  const cached = CATALOG.detailResponseBySlug.get(req.params.slug);
  if (!cached) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Product not found', slug: req.params.slug });
    return;
  }
  sendCachedResponse(req, res, cached);
});

api.get('/testimonials', (req, res) => {
  sendCachedResponse(req, res, CATALOG.testimonialsResponse);
});

api.post('/newsletter', parseJson, parseUrlencoded, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const email = String(req.body?.email || '').trim();
  const valid = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email);
  if (!valid) {
    res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    return;
  }
  res.json({ ok: true, email });
});

api.post('/collect', parseJson, parseUrlencoded, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(204).end();
});

api.use((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({ error: 'Not found' });
});
