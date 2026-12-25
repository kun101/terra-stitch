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
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function rawRequest(port, reqPath, { method = 'GET', headers = {} } = {}) {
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

async function waitForServer(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rawRequest(port, '/healthz');
      if (res.status === 200) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not become ready on port ${port} within ${timeoutMs}ms`);
}

test('index.html defines a compact inline SVG data URI favicon', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const headMatch = html.match(/<head>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, 'Expected <head> section in index.html');

  const iconLinkMatch = headMatch[1].match(/<link\b[^>]*rel=["']icon["'][^>]*>/i);
  assert.ok(iconLinkMatch, 'Expected <link rel="icon"> inside <head>');

  const tag = iconLinkMatch[0];
  assert.match(tag, /type=["']image\/svg\+xml["']/i, 'Expected SVG icon MIME type');

  const hrefMatch = tag.match(/href=["'](data:image\/svg\+xml,[^"']+)["']/i);
  assert.ok(hrefMatch, 'Expected inline data:image/svg+xml URI in href');
  assert.ok(
    hrefMatch[1].length < 200,
    `Expected inline SVG data URI under 200 bytes (got ${hrefMatch[1].length})`,
  );
});

test('/favicon.ico returns immutable 204 No Content for GET/HEAD and 405 for other methods', async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  try {
    await waitForServer(port);

    const getRes = await rawRequest(port, '/favicon.ico', {
      method: 'GET',
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(getRes.status, 204, `Expected 204 for GET /favicon.ico (stderr: ${stderr})`);
    assert.equal(getRes.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(getRes.headers['content-encoding'], undefined);
    assert.equal(getRes.body.length, 0);

    const headRes = await rawRequest(port, '/favicon.ico', {
      method: 'HEAD',
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    assert.equal(headRes.status, 204);
    assert.equal(headRes.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(headRes.headers['content-encoding'], undefined);
    assert.equal(headRes.body.length, 0);

    const postRes = await rawRequest(port, '/favicon.ico', {
      method: 'POST',
    });
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(postRes.body.toString('utf8')), { error: 'Method not allowed' });
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 2000);
    });
  }
});
