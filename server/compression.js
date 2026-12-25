import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotliCompress = promisify(zlib.brotliCompress);
const gzipCompress = promisify(zlib.gzip);

export const COMPRESSIBLE_EXTENSIONS = new Set(['.html', '.js', '.css', '.ttf', '.svg', '.json']);

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/[^;\s]+|application\/(?:json|javascript|ecmascript|xml|xhtml\+xml|x-font-ttf)|image\/svg\+xml|font\/ttf|\S+\+(?:json|xml))(?:;|$)/i;

function equalsIgnoreCase(str, start, end, lowerTarget) {
  const len = end - start;
  if (len !== lowerTarget.length) return false;
  for (let i = 0; i < len; i += 1) {
    let code = str.charCodeAt(start + i);
    if (code >= 65 && code <= 90) code += 32;
    if (code !== lowerTarget.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Parses Accept-Encoding and picks the preferred supported encoding ('br' or 'gzip').
 * Respects q-values (q=0 excludes an encoding) and prefers 'br' over 'gzip' on equal quality.
 */
export function negotiateEncoding(acceptEncodingHeader) {
  if (!acceptEncodingHeader || typeof acceptEncodingHeader !== 'string') {
    return null;
  }

  // Fast path for the most common Accept-Encoding header values (zero allocations)
  switch (acceptEncodingHeader) {
    case 'gzip, deflate, br, zstd':
    case 'gzip, deflate, br':
    case 'br, gzip':
    case 'br, gzip, deflate':
    case 'br':
      return 'br';
    case 'gzip, deflate':
    case 'gzip':
    case 'x-gzip':
      return 'gzip';
    case 'identity':
      return null;
  }

  // Zero-allocation scanner when no q-values (;) or wildcards (*) are present
  if (acceptEncodingHeader.indexOf(';') === -1 && acceptEncodingHeader.indexOf('*') === -1) {
    const len = acceptEncodingHeader.length;
    let hasGzip = false;
    let start = 0;

    while (start < len) {
      let comma = acceptEncodingHeader.indexOf(',', start);
      if (comma === -1) comma = len;

      let tokenStart = start;
      let tokenEnd = comma;
      while (tokenStart < tokenEnd && acceptEncodingHeader.charCodeAt(tokenStart) <= 32) {
        tokenStart += 1;
      }
      while (tokenEnd > tokenStart && acceptEncodingHeader.charCodeAt(tokenEnd - 1) <= 32) {
        tokenEnd -= 1;
      }

      const tokenLen = tokenEnd - tokenStart;
      if (tokenLen === 2) {
        const c0 = acceptEncodingHeader.charCodeAt(tokenStart) | 32;
        const c1 = acceptEncodingHeader.charCodeAt(tokenStart + 1) | 32;
        if (c0 === 98 && c1 === 114) {
          // 'br'
          return 'br';
        }
      } else if (
        (tokenLen === 4 && equalsIgnoreCase(acceptEncodingHeader, tokenStart, tokenEnd, 'gzip')) ||
        (tokenLen === 6 && equalsIgnoreCase(acceptEncodingHeader, tokenStart, tokenEnd, 'x-gzip'))
      ) {
        hasGzip = true;
      }

      start = comma + 1;
    }

    return hasGzip ? 'gzip' : null;
  }

  let brQ = 0;
  let gzQ = 0;
  let wildcardQ = -1;

  for (const rawPart of acceptEncodingHeader.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;

    const [rawCoding, ...params] = part.split(';');
    const coding = rawCoding.trim().toLowerCase();
    let q = 1;

    for (const param of params) {
      const [key, value] = param.split('=');
      if (key && key.trim().toLowerCase() === 'q' && value !== undefined) {
        const parsed = Number.parseFloat(value.trim());
        q = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
      }
    }

    if (coding === 'br') {
      brQ = Math.max(brQ, q);
    } else if (coding === 'gzip' || coding === 'x-gzip') {
      gzQ = Math.max(gzQ, q);
    } else if (coding === '*') {
      wildcardQ = q;
    }
  }

  if (brQ === 0 && gzQ === 0 && wildcardQ > 0) {
    return 'br';
  }
  if (brQ === 0 && gzQ === 0) {
    return null;
  }
  return brQ >= gzQ ? 'br' : 'gzip';
}

export function isCompressibleContentType(contentType) {
  if (!contentType) return false;
  const value = Array.isArray(contentType) ? contentType[0] : String(contentType);
  return COMPRESSIBLE_CONTENT_TYPE_RE.test(value.trim());
}

/**
 * Returns the tiered Cache-Control header for a static asset URL path.
 */
export function getStaticCacheControl(urlPath) {
  if (urlPath.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (
    urlPath.startsWith('/images/') ||
    urlPath.startsWith('/fonts/') ||
    urlPath.startsWith('/vendor/')
  ) {
    return 'public, max-age=86400';
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    return 'no-cache';
  }
  return 'no-cache';
}

/**
 * Recursively indexes all static files and precompressed (.br / .gz) sidecars in distDir
 * at startup so request handling avoids per-request fs.existsSync / fs.stat calls.
 */
export function buildDistIndex(distDir) {
  const files = new Set();
  const sidecars = new Map();

  if (!distDir || !fs.existsSync(distDir)) {
    return { files, sidecars };
  }

  function walk(currentDir) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const relUrl = `/${path.relative(distDir, fullPath).split(path.sep).join('/')}`;

      if (relUrl.endsWith('.br') || relUrl.endsWith('.gz')) {
        const isBr = relUrl.endsWith('.br');
        const baseUrl = relUrl.slice(0, -3);
        const baseExt = path.extname(baseUrl).toLowerCase();
        if (!COMPRESSIBLE_EXTENSIONS.has(baseExt)) continue;

        let record = sidecars.get(baseUrl);
        if (!record) {
          record = { br: null, gz: null };
          sidecars.set(baseUrl, record);
        }
        if (isBr) {
          record.br = fullPath;
        } else {
          record.gz = fullPath;
        }
      } else {
        files.add(relUrl);
      }
    }
  }

  walk(distDir);
  return { files, sidecars };
}

/**
 * Safely decodes a URL pathname for index lookup, returning null on invalid URI or null bytes.
 */
export function decodeSafeUrlPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  return decoded;
}

/**
 * Safely resolves a URL pathname inside distDir, returning null on path traversal or invalid URI.
 */
function resolveSafeDistPath(distDir, urlPath) {
  const decoded = decodeSafeUrlPath(urlPath);
  if (!decoded) return null;

  const normalized = decoded === '/' ? '/index.html' : decoded;
  const candidate = path.resolve(distDir, `.${normalized}`);
  const rootPrefix = distDir.endsWith(path.sep) ? distDir : `${distDir}${path.sep}`;

  if (candidate !== distDir && !candidate.startsWith(rootPrefix)) {
    return null;
  }
  return { candidate, normalized };
}

function acceptsGzipWithoutBr(acceptEncodingHeader) {
  const gzAccept = negotiateEncoding(
    String(acceptEncodingHeader || '')
      .split(',')
      .filter((part) => !part.trim().toLowerCase().startsWith('br'))
      .join(','),
  );
  return gzAccept === 'gzip';
}

/**
 * Serves a precompressed sidecar (.br or .gz) for a specific file in distDir if available
 * and accepted by the client. Uses pre-indexed sidecars when provided to avoid fs.existsSync.
 * Returns true if a response was initiated, false otherwise.
 */
export function sendPrecompressedFile(req, res, next, distDir, urlPath, cacheControl, distIndex = null) {
  if (distIndex) {
    const decoded = decodeSafeUrlPath(urlPath);
    if (!decoded) return false;

    const normalized = decoded === '/' ? '/index.html' : decoded;
    const record = distIndex.sidecars.get(normalized);
    if (!record) return false;

    res.vary('Accept-Encoding');

    const encoding = negotiateEncoding(req.headers['accept-encoding']);
    if (!encoding) return false;

    if (encoding === 'br') {
      if (record.br) {
        return serveSidecar(res, next, record.br, 'br', normalized, cacheControl);
      }
      if (record.gz && acceptsGzipWithoutBr(req.headers['accept-encoding'])) {
        return serveSidecar(res, next, record.gz, 'gzip', normalized, cacheControl);
      }
      return false;
    }

    if (encoding === 'gzip' && record.gz) {
      return serveSidecar(res, next, record.gz, 'gzip', normalized, cacheControl);
    }

    return false;
  }

  const resolved = resolveSafeDistPath(distDir, urlPath);
  if (!resolved) return false;

  const { candidate, normalized } = resolved;
  const ext = path.extname(candidate).toLowerCase();
  if (!COMPRESSIBLE_EXTENSIONS.has(ext)) {
    return false;
  }

  res.vary('Accept-Encoding');

  const encoding = negotiateEncoding(req.headers['accept-encoding']);
  if (!encoding) {
    return false;
  }

  const sidecarExt = encoding === 'br' ? '.br' : '.gz';
  const sidecarPath = `${candidate}${sidecarExt}`;

  if (!fs.existsSync(sidecarPath)) {
    // Fall back to gzip if br sidecar is missing and client accepts gzip
    if (encoding === 'br' && acceptsGzipWithoutBr(req.headers['accept-encoding']) && fs.existsSync(`${candidate}.gz`)) {
      return serveSidecar(res, next, `${candidate}.gz`, 'gzip', normalized, cacheControl);
    }
    return false;
  }

  return serveSidecar(res, next, sidecarPath, encoding, normalized, cacheControl);
}

function serveSidecar(res, next, sidecarPath, encoding, originalPath, cacheControl) {
  res.type(path.extname(originalPath));
  res.setHeader('Content-Encoding', encoding);
  res.setHeader('Cache-Control', cacheControl);
  res.sendFile(sidecarPath, { etag: true, lastModified: true, cacheControl: false }, (err) => {
    if (err && !res.headersSent) {
      next(err);
    }
  });
  return true;
}

/**
 * Express middleware that serves precompressed .br / .gz sidecar files from distDir
 * for GET and HEAD requests using a startup-built index to avoid per-request fs.existsSync.
 */
export function createPrecompressedStaticMiddleware(distDir, distIndex = buildDistIndex(distDir)) {
  return function precompressedStatic(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    const urlPath = req.path;
    const cacheControl = getStaticCacheControl(urlPath);
    if (sendPrecompressedFile(req, res, next, distDir, urlPath, cacheControl, distIndex)) {
      return;
    }

    next();
  };
}

/**
 * Express middleware that compresses dynamic/API responses using node:zlib
 * (br preferred over gzip) when compressible and exceeding `threshold` bytes.
 */
export function createCompressionMiddleware({
  threshold = 1024,
  brotliQuality = 4,
  gzipLevel = 6,
} = {}) {
  return function runtimeCompression(req, res, next) {
    if (req.method === 'HEAD') {
      next();
      return;
    }

    const encoding = negotiateEncoding(req.headers['accept-encoding']);
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    let mode = null; // null | 'passthrough' | 'buffer'
    const chunks = [];
    let totalLength = 0;

    function shouldSkip() {
      if (res.headersSent) return true;
      const status = res.statusCode;
      if (status === 204 || status === 304 || (status >= 100 && status < 200)) {
        return true;
      }
      if (res.getHeader('Content-Encoding')) {
        return true;
      }
      const contentType = res.getHeader('Content-Type');
      if (!isCompressibleContentType(contentType)) {
        return true;
      }
      res.vary('Accept-Encoding');
      return !encoding;
    }

    function toBuffer(chunk, chunkEncoding) {
      if (chunk === undefined || chunk === null) return null;
      return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, chunkEncoding);
    }

    res.write = function wrappedWrite(chunk, chunkEncoding, callback) {
      if (typeof chunkEncoding === 'function') {
        callback = chunkEncoding;
        chunkEncoding = undefined;
      }

      if (mode === null) {
        mode = shouldSkip() ? 'passthrough' : 'buffer';
      }

      if (mode === 'passthrough') {
        return originalWrite(chunk, chunkEncoding, callback);
      }

      const buf = toBuffer(chunk, chunkEncoding);
      if (buf && buf.length > 0) {
        chunks.push(buf);
        totalLength += buf.length;
      }
      if (typeof callback === 'function') {
        callback();
      }
      return true;
    };

    res.end = function wrappedEnd(chunk, chunkEncoding, callback) {
      if (typeof chunk === 'function') {
        callback = chunk;
        chunk = undefined;
        chunkEncoding = undefined;
      } else if (typeof chunkEncoding === 'function') {
        callback = chunkEncoding;
        chunkEncoding = undefined;
      }

      if (mode === null) {
        mode = shouldSkip() ? 'passthrough' : 'buffer';
      }

      if (mode === 'passthrough') {
        return originalEnd(chunk, chunkEncoding, callback);
      }

      const finalBuf = toBuffer(chunk, chunkEncoding);
      if (finalBuf && finalBuf.length > 0) {
        chunks.push(finalBuf);
        totalLength += finalBuf.length;
      }

      const payload =
        chunks.length === 0
          ? Buffer.alloc(0)
          : chunks.length === 1
            ? chunks[0]
            : Buffer.concat(chunks, totalLength);

      if (payload.length <= threshold) {
        return originalEnd(payload, callback);
      }

      const compressPromise =
        encoding === 'br'
          ? brotliCompress(payload, {
              params: {
                [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
                [zlib.constants.BROTLI_PARAM_QUALITY]: brotliQuality,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: payload.length,
              },
            })
          : gzipCompress(payload, { level: gzipLevel });

      compressPromise
        .then((compressed) => {
          if (res.writableEnded) return;
          res.setHeader('Content-Encoding', encoding);
          res.setHeader('Content-Length', compressed.length);
          originalEnd(compressed, callback);
        })
        .catch(() => {
          if (res.writableEnded) return;
          originalEnd(payload, callback);
        });

      return res;
    };

    next();
  };
}
