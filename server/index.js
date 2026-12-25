import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import {
  api,
  getCatalogSummary,
  getConfig,
  getHomeCatalogSummary,
  getHomePairs,
  getProductBySlug,
  getProductRelated,
  getTestimonials,
} from './api.js';
import { buildSrcSet, getResponsiveWidths, isOptimizableImage } from '../src/lib/responsiveImage.js';
import {
  buildDistIndex,
  COMPRESSIBLE_EXTENSIONS,
  createCompressionMiddleware,
  createPrecompressedStaticMiddleware,
  decodeSafeUrlPath,
  getStaticCacheControl,
} from './compression.js';
import { createSsrCache, sendCachedHtml } from './ssrCache.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SSR_ENTRY = path.join(ROOT, 'dist-server', 'entry-server.js');
const PORT = Number(process.env.PORT || 3000);

function serializeBootstrapData(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function buildLcpPreloadTag(lcpImage) {
  if (!lcpImage?.src) return '';
  if (isOptimizableImage(lcpImage.src)) {
    const widths = getResponsiveWidths(lcpImage.width);
    const avifSrcSet = buildSrcSet(lcpImage.src, 'avif', widths);
    return `<link rel="preload" as="image" type="image/avif" imagesrcset="${escapeAttr(avifSrcSet)}" imagesizes="${escapeAttr(lcpImage.sizes)}" fetchpriority="high" />`;
  }
  return `<link rel="preload" href="${escapeAttr(lcpImage.src)}" as="image" fetchpriority="high" />`;
}

const INITIAL_REVIEW_COUNT = 5;

function trimShopBootstrapProduct(product) {
  const {
    materials: _materials,
    attributes: _attributes,
    sizes: _sizes,
    edition: _edition,
    sku: _sku,
    ratingCount: _ratingCount,
    isPrimary: _isPrimary,
    isNew: _isNew,
    createdAt: _createdAt,
    ...rest
  } = product;
  return rest;
}

function trimProductCardItem(product) {
  return {
    slug: product.slug,
    name: product.name,
    categoryLabel: product.categoryLabel,
    image: product.image,
    badge: product.badge,
    rating: product.rating,
    price: product.price,
    compareAtPrice: product.compareAtPrice ?? null,
  };
}

function trimProductBootstrapPayload(product) {
  if (!product) return null;
  const { related: _related, reviews, ...rest } = product;
  return {
    ...rest,
    reviews: Array.isArray(reviews) ? reviews.slice(0, INITIAL_REVIEW_COUNT) : [],
  };
}

function buildRouteContext(pathname, utcDate = new Date().toISOString().slice(0, 10)) {
  const config = getConfig();
  const renderedAt = `${utcDate}T00:00:00.000Z`;

  if (pathname === '/' || pathname === '') {
    return {
      routeEntry: 'src/pages/Home.jsx',
      initialData: {
        config,
        catalog: getHomeCatalogSummary(),
        catalogComplete: false,
        testimonials: getTestimonials().testimonials,
        homePairs: getHomePairs(),
        renderedAt,
      },
      lcpImage: {
        src: config.heroImage || '/images/hero.png',
        width: 2400,
        sizes: '100vw',
      },
    };
  }

  if (pathname === '/shop' || pathname === '/shop/') {
    return {
      routeEntry: 'src/pages/Shop.jsx',
      initialData: {
        config,
        catalog: getCatalogSummary().map(trimShopBootstrapProduct),
        catalogComplete: true,
        renderedAt,
      },
      lcpImage: {
        src: config.collectionImage || '/images/collection-header.png',
        width: 1400,
        sizes: '100vw',
      },
    };
  }

  const productMatch = pathname.match(/^\/product\/([^/]+)\/?$/);
  if (productMatch) {
    let slug = productMatch[1];
    try {
      slug = decodeURIComponent(productMatch[1]);
    } catch {
      // Keep raw segment if malformed percent-encoding
    }
    const product = getProductBySlug(slug);
    return {
      routeEntry: 'src/pages/Product.jsx',
      initialData: {
        config,
        productSlug: slug,
        product: trimProductBootstrapPayload(product),
        productRelated: product ? getProductRelated(slug).map(trimProductCardItem) : [],
        renderedAt,
      },
      lcpImage: product
        ? {
            src: config.collectionImage || '/images/collection-header.png',
            width: 1400,
            sizes: '(max-width: 1180px) 100vw, 1140px',
          }
        : null,
    };
  }

  if (pathname === '/cart' || pathname === '/cart/') {
    return {
      routeEntry: 'src/pages/Cart.jsx',
      initialData: {
        config,
        renderedAt,
      },
      lcpImage: null,
    };
  }

  return {
    routeEntry: 'src/pages/NotFound.jsx',
    initialData: {
      config,
      renderedAt,
    },
    lcpImage: null,
  };
}

let ssrRendererPromise = null;
function loadSsrRenderer() {
  if (!ssrRendererPromise) {
    if (!fs.existsSync(SSR_ENTRY)) {
      return Promise.resolve(null);
    }
    ssrRendererPromise = import(pathToFileURL(SSR_ENTRY).href)
      .then((mod) => mod.render || null)
      .catch((err) => {
        console.error('[terra] failed to load SSR bundle', err);
        ssrRendererPromise = null;
        return null;
      });
  }
  return ssrRendererPromise;
}

let cachedTemplate = null;
function getHtmlTemplate() {
  if (cachedTemplate) return cachedTemplate;
  const indexFile = path.join(DIST, 'index.html');
  if (!fs.existsSync(indexFile)) return null;
  cachedTemplate = fs.readFileSync(indexFile, 'utf8');
  return cachedTemplate;
}

let cachedManifest = undefined;
const routeModulePreloadCache = new Map();
const cssFileContentCache = new Map();
const routeInlineStyleCache = new Map();

function getClientManifest() {
  if (cachedManifest !== undefined) return cachedManifest;
  const manifestFile = path.join(DIST, '.vite', 'manifest.json');
  if (!fs.existsSync(manifestFile)) {
    cachedManifest = null;
    return cachedManifest;
  }
  try {
    cachedManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (err) {
    console.error('[terra] failed to read Vite manifest', err);
    cachedManifest = null;
  }
  return cachedManifest;
}

function buildRouteModulePreloadTags(routeEntry) {
  if (!routeEntry) return '';
  if (routeModulePreloadCache.has(routeEntry)) {
    return routeModulePreloadCache.get(routeEntry);
  }
  const manifest = getClientManifest();
  if (!manifest || !manifest[routeEntry]) {
    return '';
  }

  const visited = new Set();
  const files = [];

  function collect(key) {
    if (!key || visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    if (chunk.file && !chunk.isEntry) {
      files.push(chunk.file);
    }
    if (Array.isArray(chunk.imports)) {
      for (const importedKey of chunk.imports) {
        collect(importedKey);
      }
    }
  }

  collect(routeEntry);

  const tags = files
    .map((file) => `<link rel="modulepreload" href="/${escapeAttr(file.replace(/^\/+/, ''))}" />`)
    .join('\n    ');
  routeModulePreloadCache.set(routeEntry, tags);
  return tags;
}

function readDistCssFile(relFile) {
  const normalized = String(relFile || '').replace(/^\/+/, '');
  if (!normalized) return '';
  if (cssFileContentCache.has(normalized)) {
    return cssFileContentCache.get(normalized);
  }
  const fullPath = path.join(DIST, normalized);
  if (!fs.existsSync(fullPath)) {
    cssFileContentCache.set(normalized, '');
    return '';
  }
  const content = fs.readFileSync(fullPath, 'utf8').trim();
  cssFileContentCache.set(normalized, content);
  return content;
}

function collectManifestCssFiles(manifest, entryKeys) {
  const visitedChunks = new Set();
  const seenCss = new Set();
  const cssFiles = [];

  function collect(key) {
    if (!key || visitedChunks.has(key)) return;
    visitedChunks.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    if (Array.isArray(chunk.imports)) {
      for (const importedKey of chunk.imports) {
        collect(importedKey);
      }
    }
    if (Array.isArray(chunk.css)) {
      for (const cssFile of chunk.css) {
        if (!seenCss.has(cssFile)) {
          seenCss.add(cssFile);
          cssFiles.push(cssFile);
        }
      }
    }
  }

  for (const key of entryKeys) {
    collect(key);
  }

  return cssFiles;
}

function getRouteInlineCssInfo(routeEntry) {
  const cacheKey = routeEntry || '__base__';
  if (routeInlineStyleCache.has(cacheKey)) {
    return routeInlineStyleCache.get(cacheKey);
  }
  const manifest = getClientManifest();
  if (!manifest) {
    return { tag: '', routeCssFile: null };
  }

  const baseCssFiles = collectManifestCssFiles(manifest, ['index.html']);
  const routeOnlyCssFiles =
    routeEntry && manifest[routeEntry]
      ? collectManifestCssFiles(manifest, [routeEntry]).filter((file) => !baseCssFiles.includes(file))
      : [];
  const allCssFiles = [...baseCssFiles, ...routeOnlyCssFiles];
  const combined = allCssFiles.map(readDistCssFile).filter(Boolean).join('');
  const info = {
    tag: combined ? `<style>${combined.replace(/<\/style/gi, '<\\/style')}</style>` : '',
    routeCssFile: routeOnlyCssFiles[0] || null,
  };
  routeInlineStyleCache.set(cacheKey, info);
  return info;
}

function buildRouteInlineStyleTag(routeEntry) {
  return getRouteInlineCssInfo(routeEntry).tag;
}

const app = express();
app.disable('x-powered-by');

app.use(createCompressionMiddleware());

app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false }));

app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, uptime: process.uptime() });
});

app.use('/api', api);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.warn('[terra] dist/index.html not found. Run `npm run build` before starting the production server.');
}

const CORE_SSR_ROUTES = [
  '/',
  '/shop',
  '/cart',
  ...getCatalogSummary().map((product) => `/product/${product.slug}`),
];
const CORE_SSR_ROUTE_SET = new Set(CORE_SSR_ROUTES);

const ssrCache = createSsrCache({
  isCoreRoute: (canonicalPath) => CORE_SSR_ROUTE_SET.has(canonicalPath),
  maxUnknownEntries: 64,
  brotliQuality: 6,
  coreBrotliQuality: 11,
  async renderHtml(canonicalPath, utcDate) {
    const template = getHtmlTemplate();
    if (!template) return null;

    const render = await loadSsrRenderer();
    if (!render) return null;

    const { routeEntry, initialData, lcpImage } = buildRouteContext(canonicalPath, utcDate);
    const { tag: inlineStyleTag, routeCssFile } = getRouteInlineCssInfo(routeEntry);
    if (routeCssFile) {
      initialData.inlinedCss = routeCssFile;
    }
    const appHtml = await render(canonicalPath, initialData);
    const headHints = [
      buildLcpPreloadTag(lcpImage),
      buildRouteModulePreloadTags(routeEntry),
      template.includes('<!--ssr-style-->') ? '' : inlineStyleTag,
    ]
      .filter(Boolean)
      .join('\n    ');
    const bootstrapScript = `<script>window.__INITIAL_DATA__=${serializeBootstrapData(initialData)};</script>`;

    return template
      .replace('<!--ssr-head-->', headHints)
      .replace('<!--ssr-style-->', inlineStyleTag)
      .replace('<!--ssr-html-->', appHtml)
      .replace('<!--ssr-data-->', bootstrapScript);
  },
});

const distIndex = buildDistIndex(DIST);

function isIndexedStaticAsset(urlPath) {
  if (urlPath === '/') return false;
  const decoded = decodeSafeUrlPath(urlPath);
  if (!decoded) return false;
  return distIndex.files.has(decoded);
}

app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (req.path.startsWith('/api/')) {
    next();
    return;
  }
  if (isIndexedStaticAsset(req.path)) {
    next();
    return;
  }

  const template = getHtmlTemplate();
  if (!template) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).type('text/plain').send('Build output not found. Run `npm run build` first.');
    return;
  }

  try {
    const entry = await ssrCache.getOrRender(req.path);
    if (!entry) {
      res.setHeader('Cache-Control', 'no-cache');
      res.status(200).type('text/html; charset=utf-8').send(template.replace('<!--ssr-style-->', buildRouteInlineStyleTag(null)));
      return;
    }
    sendCachedHtml(req, res, entry);
  } catch (err) {
    console.error('[terra] SSR render failed, falling back to SPA shell', err);
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).type('text/html; charset=utf-8').send(template.replace('<!--ssr-style-->', buildRouteInlineStyleTag(null)));
  }
});

const precompressedStatic = createPrecompressedStaticMiddleware(DIST, distIndex);
app.use((req, res, next) => {
  if (req.path === '/' || req.path === '/index.html') {
    next();
    return;
  }
  precompressedStatic(req, res, next);
});

app.use(
  express.static(DIST, {
    index: false,
    etag: true,
    lastModified: true,
    cacheControl: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      const relPath = `/${path.relative(DIST, filePath).split(path.sep).join('/')}`;
      res.setHeader('Cache-Control', getStaticCacheControl(relPath));
      if (COMPRESSIBLE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
        res.vary('Accept-Encoding');
      }
    },
  }),
);

app.use('/api', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (err && err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON body' });
    return;
  }
  console.error('[terra] unhandled error', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`[terra] Terra & Kiln listening on http://localhost:${PORT}`);
  // Pre-warm core SSR routes asynchronously without blocking startup
  ssrCache.warmRoutes(CORE_SSR_ROUTES).catch((err) => {
    console.error('[terra] SSR cache warm-up failed', err);
  });
});
