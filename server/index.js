import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { api } from './api.js';
import {
  COMPRESSIBLE_EXTENSIONS,
  createCompressionMiddleware,
  createPrecompressedStaticMiddleware,
  getStaticCacheControl,
  sendPrecompressedFile,
} from './compression.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 3000);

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

app.use(createPrecompressedStaticMiddleware(DIST));

app.use(
  express.static(DIST, {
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

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (req.path.startsWith('/api/')) {
    next();
    return;
  }
  const indexFile = path.join(DIST, 'index.html');
  if (!fs.existsSync(indexFile)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).type('text/plain').send('Build output not found. Run `npm run build` first.');
    return;
  }
  if (sendPrecompressedFile(req, res, next, DIST, '/index.html', 'no-cache')) {
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile('index.html', { root: DIST, etag: true, lastModified: true, cacheControl: false });
});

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
});
