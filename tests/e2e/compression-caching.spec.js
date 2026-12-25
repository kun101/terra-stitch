import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');

function rawRequest(baseURL, urlPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseURL);
    const req = http.request(
      url,
      {
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

function findFirstAsset(ext) {
  const assetsDir = path.join(DIST, 'assets');
  const match = fs.readdirSync(assetsDir).find((name) => name.endsWith(ext));
  if (!match) {
    throw new Error(`No ${ext} asset found in ${assetsDir}`);
  }
  return `/assets/${match}`;
}

test.describe('precompression and tiered caching', () => {
  test('build generates .br and .gz sidecars in dist/ without modifying public/vendor/', () => {
    const htmlFile = path.join(DIST, 'index.html');
    expect(fs.existsSync(`${htmlFile}.br`)).toBeTruthy();
    expect(fs.existsSync(`${htmlFile}.gz`)).toBeTruthy();

    const jsAsset = findFirstAsset('.js');
    expect(fs.existsSync(path.join(DIST, `${jsAsset}.br`))).toBeTruthy();
    expect(fs.existsSync(path.join(DIST, `${jsAsset}.gz`))).toBeTruthy();

    const cssAssets = fs.readdirSync(path.join(DIST, 'assets')).filter((name) => name.endsWith('.css'));
    for (const cssFile of cssAssets) {
      expect(fs.existsSync(path.join(DIST, 'assets', `${cssFile}.br`))).toBeTruthy();
      expect(fs.existsSync(path.join(DIST, 'assets', `${cssFile}.gz`))).toBeTruthy();
    }

    for (const font of ['Inter-Regular.ttf', 'Lora-Bold.ttf']) {
      expect(fs.existsSync(path.join(DIST, 'fonts', `${font}.br`))).toBeTruthy();
      expect(fs.existsSync(path.join(DIST, 'fonts', `${font}.gz`))).toBeTruthy();
    }

    const vendorFiles = fs.readdirSync(path.join(ROOT, 'public', 'vendor'));
    expect(vendorFiles.some((name) => name.endsWith('.br') || name.endsWith('.gz'))).toBeFalsy();
  });

  test('/assets/* serves precompressed br and gz with immutable Cache-Control', async ({ baseURL }) => {
    const jsAsset = findFirstAsset('.js');

    const brRes = await rawRequest(baseURL, jsAsset, {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(brRes.status).toBe(200);
    expect(brRes.headers['content-encoding']).toBe('br');
    expect(brRes.headers.vary?.toLowerCase()).toContain('accept-encoding');
    expect(brRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(brRes.headers['content-type']).toMatch(/javascript/i);
    expect(brRes.headers.etag).toBeTruthy();
    expect(brRes.headers['last-modified']).toBeTruthy();
    const expectedRaw = fs.readFileSync(path.join(DIST, jsAsset));
    expect(zlib.brotliDecompressSync(brRes.body).equals(expectedRaw)).toBeTruthy();

    const gzRes = await rawRequest(baseURL, jsAsset, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers['content-encoding']).toBe('gzip');
    expect(gzRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(zlib.gunzipSync(gzRes.body).equals(expectedRaw)).toBeTruthy();
  });

  test('/images/*, /fonts/*, and /vendor/* use 86400 Cache-Control and skip PNG compression', async ({ baseURL }) => {
    const imgRes = await rawRequest(baseURL, '/images/hero.png', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers['content-encoding']).toBeUndefined();
    expect(imgRes.headers['cache-control']).toBe('public, max-age=86400');
    expect(imgRes.headers.etag).toBeTruthy();
    expect(imgRes.headers['last-modified']).toBeTruthy();

    const fontRes = await rawRequest(baseURL, '/fonts/Inter-Regular.ttf', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(fontRes.status).toBe(200);
    expect(fontRes.headers['content-encoding']).toBe('br');
    expect(fontRes.headers.vary?.toLowerCase()).toContain('accept-encoding');
    expect(fontRes.headers['cache-control']).toBe('public, max-age=86400');
    expect(fontRes.headers.etag).toBeTruthy();
    expect(fontRes.headers['last-modified']).toBeTruthy();

    const vendorRes = await rawRequest(baseURL, '/vendor/analytics.js', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(vendorRes.status).toBe(200);
    expect(vendorRes.headers['content-encoding']).toBe('br');
    expect(vendorRes.headers['cache-control']).toBe('public, max-age=86400');
    expect(vendorRes.headers.etag).toBeTruthy();
    expect(vendorRes.headers['last-modified']).toBeTruthy();
  });

  test('GET /api/products compresses with gzip and br under 70 KB and sets Cache-Control + ETag', async ({
    baseURL,
  }) => {
    const gzRes = await rawRequest(baseURL, '/api/products', {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers['content-encoding']).toBe('gzip');
    expect(gzRes.headers.vary?.toLowerCase()).toContain('accept-encoding');
    expect(gzRes.headers['cache-control']).toBe('public, max-age=60');
    expect(gzRes.headers.etag).toBeTruthy();
    expect(gzRes.body.length).toBeLessThan(70 * 1024);

    const parsed = JSON.parse(zlib.gunzipSync(gzRes.body).toString('utf8'));
    expect(parsed.total).toBe(48);

    const brRes = await rawRequest(baseURL, '/api/products', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(brRes.status).toBe(200);
    expect(brRes.headers['content-encoding']).toBe('br');
    expect(brRes.body.length).toBeLessThan(70 * 1024);
    expect(JSON.parse(zlib.brotliDecompressSync(brRes.body).toString('utf8')).total).toBe(48);
  });

  test('conditional If-None-Match returns 304 Not Modified for HTML, images, fonts, and API', async ({ baseURL }) => {
    const targets = [
      { path: '/', acceptEncoding: 'br, gzip', expectedCacheControl: 'no-cache' },
      { path: '/shop', acceptEncoding: 'br, gzip', expectedCacheControl: 'no-cache' },
      { path: '/images/hero.png', acceptEncoding: 'br, gzip', expectedCacheControl: 'public, max-age=86400' },
      { path: '/fonts/Inter-Regular.ttf', acceptEncoding: 'br, gzip', expectedCacheControl: 'public, max-age=86400' },
      { path: '/api/products', acceptEncoding: 'gzip', expectedCacheControl: 'public, max-age=60' },
    ];

    for (const target of targets) {
      const first = await rawRequest(baseURL, target.path, {
        headers: { 'Accept-Encoding': target.acceptEncoding },
      });
      expect(first.status, `GET ${target.path}`).toBe(200);
      expect(first.headers['cache-control'], `Cache-Control for ${target.path}`).toBe(target.expectedCacheControl);
      expect(first.headers.etag, `ETag for ${target.path}`).toBeTruthy();

      const conditional = await rawRequest(baseURL, target.path, {
        headers: {
          'Accept-Encoding': target.acceptEncoding,
          'If-None-Match': first.headers.etag,
        },
      });
      expect(conditional.status, `304 for ${target.path}`).toBe(304);
      expect(conditional.body.length, `Empty body on 304 for ${target.path}`).toBe(0);
    }
  });

  test('mutating endpoints, healthz, and errors return no-store and skip 204/HEAD compression', async ({
    baseURL,
  }) => {
    const health = await rawRequest(baseURL, '/healthz', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(health.status).toBe(200);
    expect(health.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(health.body.toString('utf8')).ok).toBe(true);

    const newsletterOk = await rawRequest(baseURL, '/api/newsletter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'br, gzip',
      },
      body: JSON.stringify({ email: 'cache-test@example.com' }),
    });
    expect(newsletterOk.status).toBe(200);
    expect(newsletterOk.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(newsletterOk.body.toString('utf8'))).toMatchObject({ ok: true });

    const newsletterErr = await rawRequest(baseURL, '/api/newsletter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'br, gzip',
      },
      body: JSON.stringify({ email: 'invalid' }),
    });
    expect(newsletterErr.status).toBe(400);
    expect(newsletterErr.headers['cache-control']).toBe('no-store');

    const collect = await rawRequest(baseURL, '/api/collect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'br, gzip',
      },
      body: JSON.stringify({ type: 'page_view', payload: {} }),
    });
    expect(collect.status).toBe(204);
    expect(collect.headers['cache-control']).toBe('no-store');
    expect(collect.headers['content-encoding']).toBeUndefined();
    expect(collect.body.length).toBe(0);

    const notFound = await rawRequest(baseURL, '/api/products/does-not-exist', {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(notFound.status).toBe(404);
    expect(notFound.headers['cache-control']).toBe('no-store');

    const headApi = await rawRequest(baseURL, '/api/products', {
      method: 'HEAD',
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(headApi.status).toBe(200);
    expect(headApi.headers['content-encoding']).toBeUndefined();
    expect(headApi.body.length).toBe(0);
  });
});
