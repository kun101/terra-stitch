import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { negotiateEncoding } from './compression.js';

const brotliCompress = promisify(zlib.brotliCompress);
const gzipCompress = promisify(zlib.gzip);

/**
 * Canonicalizes a request pathname by stripping trailing slashes while preserving '/'.
 */
export function canonicalizePath(pathname) {
  if (!pathname || pathname === '/') return '/';
  const stripped = String(pathname).replace(/\/+$/, '');
  if (!stripped) return '/';
  if (stripped.startsWith('/product/') && stripped.indexOf('%', 9) !== -1) {
    const rawSlug = stripped.slice(9);
    if (rawSlug && rawSlug.indexOf('/') === -1) {
      try {
        const decoded = decodeURIComponent(rawSlug);
        if (decoded && decoded.indexOf('/') === -1 && decoded.indexOf('\0') === -1) {
          return `/product/${decoded}`;
        }
      } catch {
        // Keep raw path when percent-encoding is malformed
      }
    }
  }
  return stripped;
}

/**
 * Computes a weak ETag from a UTF-8 HTML buffer.
 */
export function computeWeakEtag(buffer) {
  const hash = crypto.createHash('sha1').update(buffer).digest('base64').slice(0, 27);
  return `W/"${buffer.length.toString(16)}-${hash}"`;
}

function stripWeakPrefix(tag) {
  return tag.startsWith('W/') || tag.startsWith('w/') ? tag.slice(2) : tag;
}

/**
 * Weak ETag comparison per RFC 9110 for If-None-Match headers.
 */
export function matchesIfNoneMatch(headerValue, etag) {
  if (!headerValue || !etag) return false;
  if (typeof headerValue === 'string') {
    if (headerValue === etag) return true;
    if (headerValue.indexOf(',') === -1) {
      const candidate = headerValue.trim();
      if (!candidate) return false;
      if (candidate === '*') return true;
      return stripWeakPrefix(candidate) === stripWeakPrefix(etag.trim());
    }
  }
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : String(headerValue);
  const target = stripWeakPrefix(etag.trim());

  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (stripWeakPrefix(candidate) === target) return true;
  }
  return false;
}

const MS_PER_UTC_DAY = 86_400_000;

function defaultUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

function buildHtmlHeaders(etag, rawLength, brLength, gzLength) {
  const headers304 = Object.freeze({
    'Cache-Control': 'no-cache',
    Vary: 'Accept-Encoding',
    ETag: etag,
  });
  const headersRaw = Object.freeze({
    'Cache-Control': 'no-cache',
    Vary: 'Accept-Encoding',
    ETag: etag,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': rawLength,
  });
  const headersBr = Object.freeze({
    'Cache-Control': 'no-cache',
    Vary: 'Accept-Encoding',
    ETag: etag,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Encoding': 'br',
    'Content-Length': brLength,
  });
  const headersGz = Object.freeze({
    'Cache-Control': 'no-cache',
    Vary: 'Accept-Encoding',
    ETag: etag,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Encoding': 'gzip',
    'Content-Length': gzLength,
  });
  return { headers304, headersRaw, headersBr, headersGz };
}

/**
 * Creates an in-memory cache of precompressed (raw, br, gz) SSR HTML responses,
 * keyed by UTC date (YYYY-MM-DD) and canonicalized pathname.
 *
 * Known core routes are stored in an unbounded map (bounded by catalog size).
 * Unknown routes and unknown product slugs are stored in a bounded LRU map.
 * All cached entries are automatically evicted when the UTC date changes.
 */
export function createSsrCache({
  renderHtml,
  isCoreRoute = () => false,
  getUtcDate = defaultUtcDate,
  maxUnknownEntries = 64,
  brotliQuality = 6,
  coreBrotliQuality = 11,
  gzipLevel = 6,
}) {
  const useFastUtcClock = getUtcDate === defaultUtcDate;
  let activeDate = getUtcDate();
  let nextMidnightMs = useFastUtcClock ? (Math.floor(Date.now() / MS_PER_UTC_DAY) + 1) * MS_PER_UTC_DAY : 0;
  const coreCache = new Map();
  const unknownCache = new Map();
  const inFlight = new Map();

  function evictForDate(newDate) {
    activeDate = newDate;
    coreCache.clear();
    unknownCache.clear();
    inFlight.clear();
  }

  function syncDate() {
    if (useFastUtcClock) {
      const now = Date.now();
      if (now >= nextMidnightMs) {
        nextMidnightMs = (Math.floor(now / MS_PER_UTC_DAY) + 1) * MS_PER_UTC_DAY;
        const currentDate = defaultUtcDate();
        if (currentDate !== activeDate) {
          evictForDate(currentDate);
        }
      }
      return activeDate;
    }

    const currentDate = getUtcDate();
    if (currentDate !== activeDate) {
      evictForDate(currentDate);
    }
    return activeDate;
  }

  function getCoreSync(canonicalPath) {
    syncDate();
    return coreCache.get(canonicalPath) || null;
  }

  function getCached(canonicalPath) {
    if (coreCache.has(canonicalPath)) {
      return coreCache.get(canonicalPath);
    }
    if (unknownCache.has(canonicalPath)) {
      const entry = unknownCache.get(canonicalPath);
      // Promote to most-recently-used position
      unknownCache.delete(canonicalPath);
      unknownCache.set(canonicalPath, entry);
      return entry;
    }
    return null;
  }

  function storeEntry(canonicalPath, entry) {
    if (entry.date !== activeDate) {
      return;
    }
    if (isCoreRoute(canonicalPath)) {
      coreCache.set(canonicalPath, entry);
      return;
    }
    if (maxUnknownEntries <= 0) {
      return;
    }
    if (unknownCache.has(canonicalPath)) {
      unknownCache.delete(canonicalPath);
    }
    unknownCache.set(canonicalPath, entry);
    while (unknownCache.size > maxUnknownEntries) {
      const oldestKey = unknownCache.keys().next().value;
      unknownCache.delete(oldestKey);
    }
  }

  async function buildEntry(canonicalPath, utcDate) {
    const html = await renderHtml(canonicalPath, utcDate);
    if (html === null || html === undefined) {
      return null;
    }

    const raw = Buffer.isBuffer(html) ? html : Buffer.from(html, 'utf8');
    const etag = computeWeakEtag(raw);

    const quality = isCoreRoute(canonicalPath) ? coreBrotliQuality : brotliQuality;

    const [br, gz] = await Promise.all([
      brotliCompress(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      }),
      gzipCompress(raw, { level: gzipLevel }),
    ]);

    const { headers304, headersRaw, headersBr, headersGz } = buildHtmlHeaders(
      etag,
      raw.length,
      br.length,
      gz.length,
    );

    return { date: utcDate, raw, br, gz, etag, headers304, headersRaw, headersBr, headersGz };
  }

  async function getOrRender(pathname) {
    const utcDate = syncDate();
    const canonicalPath = canonicalizePath(pathname);

    const hit = getCached(canonicalPath);
    if (hit) {
      return hit;
    }

    const flightKey = `${utcDate}:${canonicalPath}`;
    let pending = inFlight.get(flightKey);
    if (!pending) {
      pending = buildEntry(canonicalPath, utcDate)
        .then((entry) => {
          if (entry) {
            storeEntry(canonicalPath, entry);
          }
          return entry;
        })
        .finally(() => {
          inFlight.delete(flightKey);
        });
      inFlight.set(flightKey, pending);
    }

    return pending;
  }

  /**
   * Asynchronously pre-warms the given routes, yielding to the event loop between
   * renders so startup and early incoming requests are never blocked.
   */
  async function warmRoutes(routes) {
    let warmed = 0;
    for (const route of routes) {
      try {
        const entry = await getOrRender(route);
        if (!entry) {
          // Template or SSR renderer unavailable; stop warming.
          break;
        }
        warmed += 1;
      } catch (err) {
        console.error(`[terra] SSR warm-up failed for ${route}`, err);
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    return warmed;
  }

  function stats() {
    return {
      date: activeDate,
      coreSize: coreCache.size,
      unknownSize: unknownCache.size,
      inFlightSize: inFlight.size,
    };
  }

  return {
    getOrRender,
    getCoreSync,
    warmRoutes,
    stats,
  };
}

/**
 * Sends a cached SSR HTML entry with Accept-Encoding negotiation, ETag / If-None-Match
 * (304 Not Modified), Vary: Accept-Encoding, Cache-Control: no-cache, and HEAD support.
 */
export function sendCachedHtml(req, res, entry) {
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && matchesIfNoneMatch(ifNoneMatch, entry.etag)) {
    res.writeHead(
      304,
      entry.headers304 || {
        'Cache-Control': 'no-cache',
        Vary: 'Accept-Encoding',
        ETag: entry.etag,
      },
    );
    res.end();
    return;
  }

  const encoding = negotiateEncoding(req.headers['accept-encoding']);
  let body = entry.raw;
  let headers = entry.headersRaw;
  if (encoding === 'br' && entry.br) {
    body = entry.br;
    headers = entry.headersBr;
  } else if (encoding === 'gzip' && entry.gz) {
    body = entry.gz;
    headers = entry.headersGz;
  }

  if (headers) {
    res.writeHead(200, headers);
  } else {
    const fallbackHeaders = {
      'Cache-Control': 'no-cache',
      Vary: 'Accept-Encoding',
      ETag: entry.etag,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
    };
    if (body === entry.br) {
      fallbackHeaders['Content-Encoding'] = 'br';
    } else if (body === entry.gz) {
      fallbackHeaders['Content-Encoding'] = 'gzip';
    }
    res.writeHead(200, fallbackHeaders);
  }

  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}
