import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import express from 'express';
import {
  buildDistIndex,
  createCompressionMiddleware,
  createPrecompressedStaticMiddleware,
} from '../../server/compression.js';
import {
  canonicalizePath,
  createSsrCache,
  matchesIfNoneMatch,
  sendCachedHtml,
} from '../../server/ssrCache.js';

function httpRequest(port, reqPath, { method = 'GET', headers = {} } = {}) {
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
    req.end();
  });
}

test('canonicalizePath strips trailing slashes while preserving root', () => {
  assert.equal(canonicalizePath(''), '/');
  assert.equal(canonicalizePath('/'), '/');
  assert.equal(canonicalizePath('///'), '/');
  assert.equal(canonicalizePath('/shop'), '/shop');
  assert.equal(canonicalizePath('/shop/'), '/shop');
  assert.equal(canonicalizePath('/shop///'), '/shop');
  assert.equal(canonicalizePath('/product/terracotta-vessel/'), '/product/terracotta-vessel');
});

test('matchesIfNoneMatch supports weak/strong tags, lists, and wildcard', () => {
  const etag = 'W/"100-abc123"';
  assert.equal(matchesIfNoneMatch('W/"100-abc123"', etag), true);
  assert.equal(matchesIfNoneMatch('"100-abc123"', etag), true);
  assert.equal(matchesIfNoneMatch('"other", W/"100-abc123"', etag), true);
  assert.equal(matchesIfNoneMatch('*', etag), true);
  assert.equal(matchesIfNoneMatch('W/"999-xyz"', etag), false);
  assert.equal(matchesIfNoneMatch('', etag), false);
});

test('createSsrCache serves precompressed br/gzip/raw buffers, 304, HEAD, and deduplicates renders', async () => {
  let renderCount = 0;
  let currentDate = '2026-12-24';

  const coreRoutes = new Set(['/', '/shop', '/cart', '/product/terracotta-vessel']);
  const cache = createSsrCache({
    isCoreRoute: (p) => coreRoutes.has(p),
    getUtcDate: () => currentDate,
    maxUnknownEntries: 3,
    async renderHtml(canonicalPath, utcDate) {
      renderCount += 1;
      const body = `<!doctype html><html><body>path=${canonicalPath};renderedAt=${utcDate}T00:00:00.000Z;${'x'.repeat(2048)}</body></html>`;
      return body;
    },
  });

  const app = express();
  app.use(createCompressionMiddleware());
  app.use(async (req, res) => {
    const entry = await cache.getOrRender(req.path);
    sendCachedHtml(req, res, entry);
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  try {
    // Concurrent requests to /shop and /shop?category=vases and /shop/ share one render
    const [r1, r2, r3] = await Promise.all([
      httpRequest(port, '/shop', { headers: { 'Accept-Encoding': 'br, gzip' } }),
      httpRequest(port, '/shop?category=vases', { headers: { 'Accept-Encoding': 'gzip' } }),
      httpRequest(port, '/shop/', { headers: { 'Accept-Encoding': 'identity' } }),
    ]);

    assert.equal(renderCount, 1, 'Expected single-flight render for canonical /shop');

    // Brotli response
    assert.equal(r1.status, 200);
    assert.equal(r1.headers['content-encoding'], 'br');
    assert.equal(r1.headers['cache-control'], 'no-cache');
    assert.match(String(r1.headers['vary']), /Accept-Encoding/i);
    assert.ok(r1.headers['etag']);
    const decodedBr = zlib.brotliDecompressSync(r1.body).toString('utf8');
    assert.match(decodedBr, /path=\/shop;renderedAt=2026-12-24T00:00:00\.000Z/);

    // Gzip response
    assert.equal(r2.status, 200);
    assert.equal(r2.headers['content-encoding'], 'gzip');
    assert.equal(r2.headers['etag'], r1.headers['etag']);
    const decodedGz = zlib.gunzipSync(r2.body).toString('utf8');
    assert.equal(decodedGz, decodedBr);

    // Uncompressed response
    assert.equal(r3.status, 200);
    assert.equal(r3.headers['content-encoding'], undefined);
    assert.equal(r3.headers['etag'], r1.headers['etag']);
    assert.equal(r3.body.toString('utf8'), decodedBr);

    // If-None-Match returns 304 Not Modified with empty body
    const r304 = await httpRequest(port, '/shop', {
      headers: { 'Accept-Encoding': 'br', 'If-None-Match': r1.headers['etag'] },
    });
    assert.equal(r304.status, 304);
    assert.equal(r304.body.length, 0);
    assert.equal(r304.headers['etag'], r1.headers['etag']);
    assert.equal(r304.headers['cache-control'], 'no-cache');
    assert.equal(renderCount, 1);

    // HEAD request returns headers with empty body
    const rHead = await httpRequest(port, '/shop', {
      method: 'HEAD',
      headers: { 'Accept-Encoding': 'br' },
    });
    assert.equal(rHead.status, 200);
    assert.equal(rHead.headers['content-encoding'], 'br');
    assert.equal(Number(rHead.headers['content-length']), r1.body.length);
    assert.equal(rHead.body.length, 0);
    assert.equal(renderCount, 1);

    // Bounded LRU for unknown paths (cap = 3)
    await httpRequest(port, '/unknown-1', { headers: { 'Accept-Encoding': 'br' } });
    await httpRequest(port, '/unknown-2', { headers: { 'Accept-Encoding': 'br' } });
    await httpRequest(port, '/unknown-3', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(cache.stats().unknownSize, 3);

    // Access /unknown-1 to promote it, then add /unknown-4 -> should evict /unknown-2
    const beforePromote = renderCount;
    await httpRequest(port, '/unknown-1', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(renderCount, beforePromote, '/unknown-1 should be a cache hit');

    await httpRequest(port, '/unknown-4', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(cache.stats().unknownSize, 3, 'Unknown cache must stay bounded by maxUnknownEntries');

    const beforeCheck1 = renderCount;
    await httpRequest(port, '/unknown-1', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(renderCount, beforeCheck1, 'Promoted /unknown-1 should still be cached');

    const beforeCheck2 = renderCount;
    await httpRequest(port, '/unknown-2', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(renderCount, beforeCheck2 + 1, 'Evicted /unknown-2 should re-render');

    // UTC midnight rollover evicts prior-day entries and updates renderedAt
    currentDate = '2026-12-25';
    const rNextDay = await httpRequest(port, '/shop', { headers: { 'Accept-Encoding': 'br' } });
    const nextDayHtml = zlib.brotliDecompressSync(rNextDay.body).toString('utf8');
    assert.match(nextDayHtml, /renderedAt=2026-12-25T00:00:00\.000Z/);
    assert.notEqual(rNextDay.headers['etag'], r1.headers['etag']);
    assert.equal(cache.stats().date, '2026-12-25');
    assert.equal(cache.stats().coreSize, 1);
    assert.equal(cache.stats().unknownSize, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('pre-indexed static middleware serves precompressed sidecars with zero fs.existsSync calls per request', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terra-dist-test-'));
  const assetsDir = path.join(tmpDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const jsContent = Buffer.from('console.log("hello world");\n'.repeat(200), 'utf8');
  fs.writeFileSync(path.join(assetsDir, 'app.js'), jsContent);
  fs.writeFileSync(path.join(assetsDir, 'app.js.br'), zlib.brotliCompressSync(jsContent));
  fs.writeFileSync(path.join(assetsDir, 'app.js.gz'), zlib.gzipSync(jsContent));

  const distIndex = buildDistIndex(tmpDir);
  assert.equal(distIndex.files.has('/assets/app.js'), true);
  assert.equal(distIndex.files.has('/assets/app.js.br'), false);
  assert.ok(distIndex.sidecars.get('/assets/app.js')?.br);
  assert.ok(distIndex.sidecars.get('/assets/app.js')?.gz);

  const app = express();
  app.use(createPrecompressedStaticMiddleware(tmpDir, distIndex));
  app.use((req, res) => res.status(404).end('not found'));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  const originalExistsSync = fs.existsSync;
  let existsSyncCalls = 0;
  fs.existsSync = (...args) => {
    existsSyncCalls += 1;
    return originalExistsSync.apply(fs, args);
  };

  try {
    const brRes = await httpRequest(port, '/assets/app.js', { headers: { 'Accept-Encoding': 'br, gzip' } });
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.equal(zlib.brotliDecompressSync(brRes.body).toString('utf8'), jsContent.toString('utf8'));

    const gzRes = await httpRequest(port, '/assets/app.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gzRes.body).toString('utf8'), jsContent.toString('utf8'));

    const missRes = await httpRequest(port, '/does-not-exist', { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(missRes.status, 404);

    assert.equal(existsSyncCalls, 0, 'Expected zero fs.existsSync calls during static request handling');
  } finally {
    fs.existsSync = originalExistsSync;
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createSsrCache compresses core routes at coreBrotliQuality (11) and unknown routes at brotliQuality (6)', async () => {
  const sampleHtml =
    '<!doctype html><html><head><style>' +
    Array.from({ length: 120 }, (_, i) => `.card-${i}{display:grid;gap:12px;color:#29221c;background:#fffdf8}`).join('') +
    '</style></head><body>' +
    Array.from({ length: 80 }, (_, i) => `<article class="card-${i}"><h3>Piece ${i}</h3><p>Hand-thrown stoneware vessel.</p></article>`).join('') +
    '</body></html>';

  const coreRoutes = new Set(['/']);
  const cache = createSsrCache({
    isCoreRoute: (p) => coreRoutes.has(p),
    brotliQuality: 6,
    coreBrotliQuality: 11,
    async renderHtml() {
      return sampleHtml;
    },
  });

  const [coreEntry, unknownEntry] = await Promise.all([
    cache.getOrRender('/'),
    cache.getOrRender('/unknown-404'),
  ]);

  const rawBuf = Buffer.from(sampleHtml, 'utf8');
  const expectedQ11 = zlib.brotliCompressSync(rawBuf, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: rawBuf.length,
    },
  });
  const expectedQ6 = zlib.brotliCompressSync(rawBuf, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: rawBuf.length,
    },
  });

  assert.equal(coreEntry.br.length, expectedQ11.length);
  assert.equal(unknownEntry.br.length, expectedQ6.length);
  assert.ok(coreEntry.br.length < unknownEntry.br.length, 'Expected brotli quality 11 to compress smaller than quality 6');
});

