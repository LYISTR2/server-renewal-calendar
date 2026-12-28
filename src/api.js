/**
 * Node.js HTTP <-> Web Standard Request/Response adapter + static file server.
 * Delegates all /api/* routes to pure Web Standard `handleApiRequest` in ./web-app.js.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  buildInitialPageBootstrap,
  handleApiRequest,
  injectBootstrapIntoHtml,
} from './web-app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const MAX_REQUEST_BODY_BYTES = 1024 * 1024; // 1MB
const COMPRESS_MIN_BYTES = 512;

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt']);

function negotiateEncoding(acceptEncodingHeader) {
  if (typeof acceptEncodingHeader !== 'string' || !acceptEncodingHeader) return '';
  const lower = acceptEncodingHeader.toLowerCase();
  if (/\bbr\b/.test(lower) && !/\bbr\s*;\s*q\s*=\s*0(\.0+)?\b/.test(lower)) {
    return 'br';
  }
  if (/\bgzip\b/.test(lower) && !/\bgzip\s*;\s*q\s*=\s*0(\.0+)?\b/.test(lower)) {
    return 'gzip';
  }
  return '';
}

function compressBuffer(buf, encoding, { staticAsset = false } = {}) {
  if (!encoding || buf.length < COMPRESS_MIN_BYTES) {
    return { body: buf, encoding: '' };
  }
  if (encoding === 'br') {
    return {
      body: zlib.brotliCompressSync(buf, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: staticAsset ? 6 : 4,
        },
      }),
      encoding: 'br',
    };
  }
  if (encoding === 'gzip') {
    return {
      body: zlib.gzipSync(buf, { level: staticAsset ? 6 : 4 }),
      encoding: 'gzip',
    };
  }
  return { body: buf, encoding: '' };
}

function appendVary(existing, token) {
  if (!existing) return token;
  const parts = String(existing)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.some((p) => p.toLowerCase() === token.toLowerCase())) {
    parts.push(token);
  }
  return parts.join(', ');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readNodeRequestBody(req, maxBytes = MAX_REQUEST_BODY_BYTES) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      const err = new Error('Request body too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function nodeReqToWebRequest(req) {
  const method = (req.method || 'GET').toUpperCase();
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string' && forwardedProto.trim()
      ? forwardedProto.split(',')[0].trim()
      : req.socket?.encrypted
        ? 'https'
        : 'http';
  const host = req.headers.host || '127.0.0.1';
  const url = new URL(req.url || '/', `${proto}://${host}`);

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    const bodyBuf = await readNodeRequestBody(req);
    if (bodyBuf.length > 0) {
      init.body = bodyBuf;
    }
  }

  return new Request(url, init);
}

async function writeWebResponseToNodeRes(webResponse, req, res, method) {
  res.statusCode = webResponse.status;

  webResponse.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie' || lower === 'content-length') return;
    res.setHeader(key, value);
  });

  const setCookies =
    typeof webResponse.headers.getSetCookie === 'function'
      ? webResponse.headers.getSetCookie()
      : webResponse.headers.has('set-cookie')
        ? [webResponse.headers.get('set-cookie')]
        : [];
  if (setCookies.length > 0) {
    res.setHeader('set-cookie', setCookies);
  }

  const rawBuf = Buffer.from(await webResponse.arrayBuffer());
  const contentType = webResponse.headers.get('content-type') || '';
  const isCompressible = /application\/json|text\/|application\/javascript|image\/svg/i.test(
    contentType
  );
  const preferredEncoding = isCompressible
    ? negotiateEncoding(req.headers['accept-encoding'])
    : '';
  const { body: finalBuf, encoding } = compressBuffer(rawBuf, preferredEncoding, {
    staticAsset: false,
  });

  if (encoding) {
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', appendVary(res.getHeader('vary'), 'Accept-Encoding'));
  }
  res.setHeader('content-length', finalBuf.length);

  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(finalBuf);
  }
}

export function createApp(db, options = {}) {
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;
  const staticCache = new Map();

  async function loadCachedStaticFile(resolvedFile, ext) {
    const stat = await fs.stat(resolvedFile);
    if (!stat.isFile()) return null;

    const mtimeMs = Math.trunc(stat.mtimeMs);
    const size = stat.size;
    const cached = staticCache.get(resolvedFile);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
      return cached;
    }

    const raw = await fs.readFile(resolvedFile);
    const entry = {
      mtimeMs,
      size,
      etag: `W/"${size}-${mtimeMs}"`,
      contentType: MIME_TYPES[ext] || 'application/octet-stream',
      compressible: COMPRESSIBLE_EXTS.has(ext) && raw.length >= COMPRESS_MIN_BYTES,
      raw,
      text: ext === '.html' ? raw.toString('utf8') : null,
      br: null,
      gzip: null,
    };
    staticCache.set(resolvedFile, entry);
    return entry;
  }

  function getStaticEncodedBuffer(entry, encoding) {
    if (!entry.compressible || !encoding) {
      return { body: entry.raw, encoding: '' };
    }
    if (encoding === 'br') {
      if (!entry.br) {
        entry.br = compressBuffer(entry.raw, 'br', { staticAsset: true }).body;
      }
      return { body: entry.br, encoding: 'br' };
    }
    if (encoding === 'gzip') {
      if (!entry.gzip) {
        entry.gzip = compressBuffer(entry.raw, 'gzip', { staticAsset: true }).body;
      }
      return { body: entry.gzip, encoding: 'gzip' };
    }
    return { body: entry.raw, encoding: '' };
  }

  function buildRuntimeEnv() {
    const env = {
      ...process.env,
      ...(options.env || {}),
    };
    if (options.appPassword !== undefined) env.APP_PASSWORD = options.appPassword;
    if (options.cronSecret !== undefined) env.CRON_SECRET = options.cronSecret;
    return env;
  }

  async function serveStaticFile(req, res, rawUrl) {
    const qIdx = String(rawUrl || '/').indexOf('?');
    const rawPathname = qIdx >= 0 ? String(rawUrl).slice(0, qIdx) : String(rawUrl || '/');
    const rawQuery = qIdx >= 0 ? String(rawUrl).slice(qIdx + 1) : '';
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPathname);
    } catch {
      sendJson(res, 400, { error: 'Malformed URL path' });
      return;
    }

    if (
      decodedPath.includes('\0') ||
      decodedPath.includes('\\') ||
      /(^|\/)\.\.(\/|$)/.test(decodedPath)
    ) {
      sendJson(res, 403, { error: 'Forbidden path' });
      return;
    }

    const relativeTarget = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const resolvedRoot = path.resolve(publicDir);
    const resolvedFile = path.resolve(resolvedRoot, relativeTarget);

    if (resolvedFile !== resolvedRoot && !resolvedFile.startsWith(resolvedRoot + path.sep)) {
      sendJson(res, 403, { error: 'Forbidden path' });
      return;
    }

    const ext = path.extname(resolvedFile).toLowerCase();
    let entry;
    try {
      entry = await loadCachedStaticFile(resolvedFile, ext);
    } catch {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('Not Found');
      return;
    }

    if (!entry) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('Not Found');
      return;
    }

    // Inject live bootstrap snapshot directly into GET / and GET /index.html for 1-RTT instant render
    if (
      req.method === 'GET' &&
      (decodedPath === '/' || decodedPath === '/index.html') &&
      entry.text !== null &&
      db
    ) {
      try {
        const webReq = await nodeReqToWebRequest(req);
        const bootResult = await buildInitialPageBootstrap(webReq, {
          db,
          env: buildRuntimeEnv(),
          now: options.now,
        });
        const injectedHtml = injectBootstrapIntoHtml(entry.text, bootResult.envelope);
        if (injectedHtml !== null) {
          const rawBuf = Buffer.from(injectedHtml, 'utf8');
          const preferred = negotiateEncoding(req.headers['accept-encoding']);
          const { body, encoding } = compressBuffer(rawBuf, preferred, { staticAsset: false });
          const headers = {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': body.length,
            'Cache-Control': 'private, no-store',
            Vary: encoding ? 'Cookie, Accept-Encoding' : 'Cookie',
            'X-Content-Type-Options': 'nosniff',
          };
          if (encoding) {
            headers['Content-Encoding'] = encoding;
          }
          res.writeHead(200, headers);
          res.end(body);
          return;
        }
      } catch {
        // Fall through to standard static index.html if bootstrap injection fails
      }
    }

    const hasVersionParam = /(?:^|&)v=[^&]+/.test(rawQuery);
    const cacheControl =
      ext === '.html'
        ? 'no-cache'
        : hasVersionParam
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=300, stale-while-revalidate=86400';

    const ifNoneMatch = req.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() === entry.etag) {
      res.writeHead(304, {
        ETag: entry.etag,
        'Cache-Control': cacheControl,
        Vary: 'Accept-Encoding',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end();
      return;
    }

    const preferredEncoding = negotiateEncoding(req.headers['accept-encoding']);
    const { body, encoding } = getStaticEncodedBuffer(entry, preferredEncoding);
    const headers = {
      'Content-Type': entry.contentType,
      'Content-Length': body.length,
      ETag: entry.etag,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    };
    if (entry.compressible) {
      headers.Vary = 'Accept-Encoding';
    }
    if (encoding) {
      headers['Content-Encoding'] = encoding;
    }

    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(body);
    }
  }

  return async function requestListener(req, res) {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const rawUrl = req.url || '/';
      const rawPathOnly = rawUrl.split('?')[0];

      if (!rawPathOnly.startsWith('/api/') && rawPathOnly !== '/api') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Method Not Allowed' });
          return;
        }
        await serveStaticFile(req, res, rawUrl);
        return;
      }

      const webRequest = await nodeReqToWebRequest(req);
      const env = buildRuntimeEnv();

      const webResponse = await handleApiRequest(webRequest, {
        db,
        env,
        fetchImpl: options.fetchImpl,
        now: options.now,
        telegram: options.telegram,
      });

      await writeWebResponseToNodeRes(webResponse, req, res, method);
    } catch (err) {
      if (err && err.status === 413) {
        sendJson(res, 413, { error: 'Request body too large' });
        return;
      }
      console.error(
        JSON.stringify({
          event: 'node_adapter_error',
          message: err?.message || String(err),
        })
      );
      sendJson(res, 500, { error: 'Internal server error' });
    }
  };
}
