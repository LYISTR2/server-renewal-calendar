/**
 * Pure Web Crypto (crypto.subtle) optional APP_PASSWORD authentication module.
 * Zero Node-only imports — runs identically on Cloudflare Workers and Node.js.
 */

export const SESSION_COOKIE_NAME = 'srcal_session';
export const SESSION_MAX_AGE_SECONDS = 2592000; // 30 days

const encoder = new TextEncoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function getConfiguredPassword(env) {
  const raw = env && typeof env.APP_PASSWORD === 'string' ? env.APP_PASSWORD.trim() : '';
  return raw;
}

export function isAuthEnabled(env) {
  return Boolean(getConfiguredPassword(env));
}

export async function timingSafeEqualString(a, b) {
  const subtle = globalThis.crypto.subtle;
  const hashA = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(String(a ?? ''))));
  const hashB = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(String(b ?? ''))));

  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(hashA, hashB);
  }

  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

async function importHmacKey(password) {
  const keyMaterial = encoder.encode(`srcal-session-hmac-v1:${password}`);
  return globalThis.crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function signPayload(payload, password) {
  const key = await importHmacKey(password);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function createSessionToken(password, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await signPayload(payload, password);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(token, password, nowMs = Date.now()) {
  if (typeof token !== 'string' || !password) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;

  const exp = Number(parts[1]);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isInteger(exp) || exp <= nowSec) return false;

  const expectedSig = await signPayload(`v1.${exp}`, password);
  return timingSafeEqualString(parts[2], expectedSig);
}

export function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (typeof cookieHeader !== 'string' || !cookieHeader) return cookies;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isSecureRequest(request) {
  try {
    const forwarded = request.headers.get('x-forwarded-proto');
    if (forwarded && forwarded.split(',')[0].trim().toLowerCase() === 'https') {
      return true;
    }
    const url = new URL(request.url);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildCookieHeader(value, maxAge, secure) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (maxAge === 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export async function isRequestAuthenticated(request, env, nowMs = Date.now()) {
  const password = getConfiguredPassword(env);
  if (!password) return true;

  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return false;

  return verifySessionToken(token, password, nowMs);
}

export async function getAuthStatus(request, env, nowMs = Date.now()) {
  const enabled = isAuthEnabled(env);
  if (!enabled) {
    return { enabled: false, authenticated: true };
  }
  const authenticated = await isRequestAuthenticated(request, env, nowMs);
  return { enabled: true, authenticated };
}

export async function handleLogin(request, env, body, nowMs = Date.now()) {
  const password = getConfiguredPassword(env);
  if (!password) {
    return jsonResponse({ ok: true, enabled: false }, 200);
  }

  const submitted = typeof body?.password === 'string' ? body.password : '';
  const valid = await timingSafeEqualString(submitted, password);
  if (!valid) {
    return jsonResponse({ error: '密码错误' }, 401);
  }

  const token = await createSessionToken(password, nowMs);
  const cookie = buildCookieHeader(token, SESSION_MAX_AGE_SECONDS, isSecureRequest(request));
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
}

export function handleLogout(request) {
  const cookie = buildCookieHeader('', 0, isSecureRequest(request));
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
}
