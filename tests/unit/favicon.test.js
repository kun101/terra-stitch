import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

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

async function waitForHealthz(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await httpRequest(port, '/healthz');
      if (res.status === 200) return;
    } catch {
      // Server not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
}

test('index.html defines an inline SVG favicon data URI under 200 bytes', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const linkMatch = html.match(/<link\b[^>]*rel=["']icon["'][^>]*>/i);
  assert.ok(linkMatch, 'Expected <link rel="icon"> in index.html');

  const tag = linkMatch[0];
  assert.match(tag, /type=["']image\/svg\+xml["']/i, 'Expected type="image/svg+xml"');

  const hrefMatch = tag.match(/href=["'](data:image\/svg\+xml,[^"']+)["']/i);
  assert.ok(hrefMatch, 'Expected inline data:image/svg+xml href');

  const dataUri = hrefMatch[1];
  assert.ok(
    Buffer.byteLength(dataUri, 'utf8') < 200,
    `Expected SVG data URI under 200 bytes, got ${Buffer.byteLength(dataUri, 'utf8')}`,
  );
});

test('server handles GET, HEAD, and non-GET/HEAD requests to /favicon.ico', async (t) => {
  const port = await getFreePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });

  t.after(() => {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  });

  await waitForHealthz(port);

  for (const method of ['GET', 'HEAD']) {
    const res = await httpRequest(port, '/favicon.ico', {
      method,
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(res.status, 204, `Expected 204 for ${method} /favicon.ico`);
    assert.equal(
      res.headers['cache-control'],
      'public, max-age=31536000, immutable',
      `Expected immutable Cache-Control for ${method} /favicon.ico`,
    );
    assert.equal(res.body.length, 0, `Expected empty body for ${method} /favicon.ico`);
  }

  const postRes = await httpRequest(port, '/favicon.ico', { method: 'POST' });
  assert.equal(postRes.status, 405, 'Expected 405 for POST /favicon.ico');
  assert.equal(postRes.headers['cache-control'], 'no-store');
});
