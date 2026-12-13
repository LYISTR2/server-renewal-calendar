/**
 * Node.js HTTP <-> Web Standard Request/Response adapter + static file server.
 * Delegates all /api/* routes to pure Web Standard `handleApiRequest` in ./web-app.js.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './web-app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const MAX_REQUEST_BODY_BYTES = 1024 * 1024; // 1MB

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

async function writeWebResponseToNodeRes(webResponse, res, method) {
  res.statusCode = webResponse.status;

  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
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

  const bodyBuf = Buffer.from(await webResponse.arrayBuffer());
  res.setHeader('content-length', bodyBuf.length);

  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(bodyBuf);
  }
}

async function serveStaticFile(req, res, rawUrl, publicDir) {
  const rawPathname = String(rawUrl || '/').split('?')[0];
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

  let stat;
  try {
    stat = await fs.stat(resolvedFile);
  } catch {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Not Found');
    return;
  }

  if (!stat.isFile()) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(resolvedFile).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
  const ifNoneMatch = req.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() === etag) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return;
  }

  const data = await fs.readFile(resolvedFile);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    ETag: etag,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(data);
  }
}

export function createApp(db, options = {}) {
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;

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
        await serveStaticFile(req, res, rawUrl, publicDir);
        return;
      }

      const webRequest = await nodeReqToWebRequest(req);
      const env = {
        ...process.env,
        ...(options.env || {}),
      };
      if (options.appPassword !== undefined) env.APP_PASSWORD = options.appPassword;
      if (options.cronSecret !== undefined) env.CRON_SECRET = options.cronSecret;

      const webResponse = await handleApiRequest(webRequest, {
        db,
        env,
        fetchImpl: options.fetchImpl,
        now: options.now,
        telegram: options.telegram,
      });

      await writeWebResponseToNodeRes(webResponse, res, method);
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
