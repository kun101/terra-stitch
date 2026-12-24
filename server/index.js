import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import {
  api,
  getCatalogSummary,
  getConfig,
  getHomePairs,
  getProductBySlug,
  getProductRelated,
  getTestimonials,
} from './api.js';
import { buildSrcSet, getResponsiveWidths, isOptimizableImage } from '../src/lib/responsiveImage.js';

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

function buildRouteContext(pathname) {
  const config = getConfig();
  const renderedAt = new Date().toISOString();

  if (pathname === '/' || pathname === '') {
    return {
      initialData: {
        config,
        catalog: getCatalogSummary(),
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

  if (pathname === '/shop') {
    return {
      initialData: {
        config,
        catalog: getCatalogSummary(),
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
    const slug = decodeURIComponent(productMatch[1]);
    const product = getProductBySlug(slug);
    return {
      initialData: {
        config,
        productSlug: slug,
        product,
        productRelated: product ? getProductRelated(slug) : [],
        renderedAt,
      },
      lcpImage: product
        ? {
            src: product.image,
            width: 1400,
            sizes: '(max-width: 980px) 92vw, 560px',
          }
        : null,
    };
  }

  return {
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

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false }));

app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

app.use('/api', api);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.warn('[terra] dist/index.html not found. Run `npm run build` before starting the production server.');
}

const COMPRESSIBLE_EXTS = new Map([
  ['.js', 'application/javascript; charset=utf-8'],
  ['.mjs', 'application/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);
const gzipAssetCache = new Map();

function acceptsGzip(req) {
  const encoding = req.headers['accept-encoding'];
  return typeof encoding === 'string' && /\bgzip\b/i.test(encoding);
}

app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !acceptsGzip(req)) {
    next();
    return;
  }
  const ext = path.extname(req.path).toLowerCase();
  const contentType = COMPRESSIBLE_EXTS.get(ext);
  if (!contentType) {
    next();
    return;
  }
  const relPath = path.posix.normalize(req.path).replace(/^\/+/, '');
  const fullPath = path.resolve(DIST, relPath);
  if (!fullPath.startsWith(DIST + path.sep) || !fs.existsSync(fullPath)) {
    next();
    return;
  }
  let compressed = gzipAssetCache.get(fullPath);
  if (!compressed) {
    const raw = fs.readFileSync(fullPath);
    compressed = zlib.gzipSync(raw, { level: 6 });
    gzipAssetCache.set(fullPath, compressed);
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Length', String(compressed.length));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).end(compressed);
});

app.use(
  express.static(DIST, {
    index: false,
    etag: false,
    lastModified: false,
    maxAge: 0,
    fallthrough: true,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    },
  }),
);

function sendHtml(req, res, html) {
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (acceptsGzip(req)) {
    const compressed = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 4 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(compressed.length));
    res.status(200).end(req.method === 'HEAD' ? undefined : compressed);
    return;
  }
  res.status(200).send(html);
}

app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (req.path.startsWith('/api/')) {
    next();
    return;
  }
  const template = getHtmlTemplate();
  if (!template) {
    res.status(503).type('text/plain').send('Build output not found. Run `npm run build` first.');
    return;
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  try {
    const render = await loadSsrRenderer();
    if (!render) {
      sendHtml(req, res, template);
      return;
    }

    const { initialData, lcpImage } = buildRouteContext(req.path);
    const appHtml = render(req.originalUrl, initialData);
    const headHint = buildLcpPreloadTag(lcpImage);
    const bootstrapScript = `<script>window.__INITIAL_DATA__=${serializeBootstrapData(initialData)};</script>`;

    const html = template
      .replace('<!--ssr-head-->', headHint)
      .replace('<!--ssr-html-->', appHtml)
      .replace('<!--ssr-data-->', bootstrapScript);

    sendHtml(req, res, html);
  } catch (err) {
    console.error('[terra] SSR render failed, falling back to SPA shell', err);
    sendHtml(req, res, template);
  }
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON body' });
    return;
  }
  console.error('[terra] unhandled error', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`[terra] Terra & Kiln listening on http://localhost:${PORT}`);
});
