/**
 * Pure Web Crypto (crypto.subtle) authentication & dual access-mode module.
 * Supports:
 * - First-run admin password setup persisted in SQLite / Cloudflare D1 (PBKDF2-SHA256, 100k iterations)
 * - Optional APP_PASSWORD environment variable override
 * - Dual access modes: "private" (full lock screen) & "public_readonly" (visitor read-only + admin edit)
 * Zero Node-only imports — runs identically on Cloudflare Workers and Node.js.
 */

import {
  DEFAULT_SECURITY_CONFIG,
  VALID_ACCESS_MODES,
  normalizeSecurityConfig,
} from './db-schema.js';

export const SESSION_COOKIE_NAME = 'srcal_session';
export const SESSION_MAX_AGE_SECONDS = 2592000; // 30 days
export const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers Web Crypto max & OWASP standard
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;
export const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const LOGIN_MAX_FAILURES = 8;

const loginAttemptsByIp = new Map();

function getClientIpKey(request) {
  try {
    const cfIp = request.headers.get('cf-connecting-ip');
    if (cfIp && cfIp.trim()) return cfIp.trim();
    const xff = request.headers.get('x-forwarded-for');
    if (xff && xff.trim()) return xff.split(',')[0].trim();
    const realIp = request.headers.get('x-real-ip');
    if (realIp && realIp.trim()) return realIp.trim();
  } catch {
    // Ignore header access errors
  }
  return 'local';
}

function pruneLoginRateLimits(nowMs) {
  if (loginAttemptsByIp.size <= 256) return;
  for (const [key, entry] of loginAttemptsByIp.entries()) {
    if (nowMs - entry.windowStart >= LOGIN_WINDOW_MS) {
      loginAttemptsByIp.delete(key);
    }
  }
  if (loginAttemptsByIp.size > 512) {
    const oldestKey = loginAttemptsByIp.keys().next().value;
    if (oldestKey !== undefined) loginAttemptsByIp.delete(oldestKey);
  }
}

export function resetLoginRateLimits() {
  loginAttemptsByIp.clear();
}

function checkLoginRateLimit(ipKey, nowMs) {
  const entry = loginAttemptsByIp.get(ipKey);
  if (!entry) return { blocked: false, retryAfterSec: 0 };
  if (nowMs - entry.windowStart >= LOGIN_WINDOW_MS) {
    loginAttemptsByIp.delete(ipKey);
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.failures >= LOGIN_MAX_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (nowMs - entry.windowStart)) / 1000));
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function recordLoginFailure(ipKey, nowMs) {
  pruneLoginRateLimits(nowMs);
  const existing = loginAttemptsByIp.get(ipKey);
  if (!existing || nowMs - existing.windowStart >= LOGIN_WINDOW_MS) {
    loginAttemptsByIp.set(ipKey, { failures: 1, windowStart: nowMs });
  } else {
    existing.failures += 1;
  }
}

export function verifySameOriginRequest(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const reqUrl = new URL(request.url);
    const originUrl = new URL(origin);
    const forwardedHost = request.headers.get('x-forwarded-host');
    const expectedHost = forwardedHost
      ? forwardedHost.split(',')[0].trim().toLowerCase()
      : reqUrl.host.toLowerCase();
    return originUrl.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

const encoder = new TextEncoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  const normalized = String(str || '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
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

export async function hashPasswordPbkdf2(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password ?? '')),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToBase64Url(new Uint8Array(derivedBits));
}

export async function createPasswordRecord(password) {
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const passwordHash = await hashPasswordPbkdf2(password, saltBytes, PBKDF2_ITERATIONS);
  return {
    passwordHash,
    passwordSalt: bytesToBase64Url(saltBytes),
    iterations: PBKDF2_ITERATIONS,
  };
}

export async function verifyStoredPassword(submitted, securityCfg) {
  if (typeof submitted !== 'string' || !submitted) return false;
  if (!securityCfg?.passwordHash || !securityCfg?.passwordSalt) return false;
  let saltBytes;
  try {
    saltBytes = base64UrlToBytes(securityCfg.passwordSalt);
  } catch {
    return false;
  }
  if (!saltBytes.length) return false;
  const iterations = Number(securityCfg.iterations) || PBKDF2_ITERATIONS;
  const candidateHash = await hashPasswordPbkdf2(submitted, saltBytes, iterations);
  return timingSafeEqualString(candidateHash, securityCfg.passwordHash);
}

function validateNewPassword(password) {
  if (typeof password !== 'string' || !password.trim()) {
    return '管理员密码不能为空';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `管理员密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `管理员密码长度不能超过 ${MAX_PASSWORD_LENGTH} 位`;
  }
  return null;
}

async function importHmacKey(secret) {
  const keyMaterial = encoder.encode(`srcal-session-hmac-v1:${secret}`);
  return globalThis.crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

async function signPayload(payload, secret) {
  const key = await importHmacKey(secret);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function createSessionToken(secret, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await signPayload(payload, secret);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== 'string' || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;

  const exp = Number(parts[1]);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isInteger(exp) || exp <= nowSec) return false;

  const expectedSig = await signPayload(`v1.${exp}`, secret);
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

export function resolveAuthContextFromSecurity(rawSecurity, env) {
  const envPassword = getConfiguredPassword(env);
  const security = normalizeSecurityConfig(rawSecurity);
  const envMode =
    env && typeof env.ACCESS_MODE === 'string' && VALID_ACCESS_MODES.includes(env.ACCESS_MODE.trim())
      ? env.ACCESS_MODE.trim()
      : '';
  const accessMode =
    security.updatedAt || !envMode ? security.accessMode : envMode;

  if (envPassword) {
    return {
      setupRequired: false,
      passwordSource: 'env',
      accessMode,
      envPassword,
      security,
      signingSecret: `env:${envPassword}:v${security.sessionVersion || 1}`,
    };
  }

  if (security.passwordHash && security.passwordSalt) {
    return {
      setupRequired: false,
      passwordSource: 'db',
      accessMode,
      envPassword: '',
      security,
      signingSecret: `db:${security.passwordHash}:v${security.sessionVersion || 1}`,
    };
  }

  return {
    setupRequired: true,
    passwordSource: 'none',
    accessMode,
    envPassword: '',
    security,
    signingSecret: '',
  };
}

export async function resolveAuthContext(db, env) {
  const rawSecurity =
    db && typeof db.getSecurityConfig === 'function'
      ? await db.getSecurityConfig()
      : DEFAULT_SECURITY_CONFIG;
  return resolveAuthContextFromSecurity(rawSecurity, env);
}

export async function getRequestAuthStateFromSecurity(
  request,
  env,
  rawSecurity,
  nowMs = Date.now()
) {
  const ctx = resolveAuthContextFromSecurity(rawSecurity, env);
  if (ctx.setupRequired) {
    return {
      enabled: true,
      setupRequired: true,
      authenticated: false,
      accessMode: ctx.accessMode,
      passwordSource: 'none',
    };
  }

  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[SESSION_COOKIE_NAME];
  const authenticated = token
    ? await verifySessionToken(token, ctx.signingSecret, nowMs)
    : false;

  return {
    enabled: true,
    setupRequired: false,
    authenticated,
    accessMode: ctx.accessMode,
    passwordSource: ctx.passwordSource,
  };
}

export async function getRequestAuthState(request, env, db = null, nowMs = Date.now()) {
  const rawSecurity =
    db && typeof db.getSecurityConfig === 'function'
      ? await db.getSecurityConfig()
      : DEFAULT_SECURITY_CONFIG;
  return getRequestAuthStateFromSecurity(request, env, rawSecurity, nowMs);
}

export async function isRequestAuthenticated(request, env, nowMs = Date.now(), db = null) {
  const state = await getRequestAuthState(request, env, db, nowMs);
  return state.authenticated;
}

export async function getAuthStatus(request, env, nowMs = Date.now(), db = null) {
  return getRequestAuthState(request, env, db, nowMs);
}

export async function handleSetup(request, env, db, body, nowMs = Date.now()) {
  if (!db || typeof db.saveSecurityConfig !== 'function') {
    return jsonResponse({ error: '数据库未就绪，无法保存管理员密码' }, 500);
  }

  const ctx = await resolveAuthContext(db, env);
  if (!ctx.setupRequired) {
    return jsonResponse({ error: '管理员密码已完成初始化，请直接登录' }, 409);
  }

  const password = typeof body?.password === 'string' ? body.password : '';
  const pwErr = validateNewPassword(password);
  if (pwErr) {
    return jsonResponse({ error: pwErr }, 400);
  }

  const rawMode =
    typeof body?.accessMode === 'string' ? body.accessMode.trim() : DEFAULT_SECURITY_CONFIG.accessMode;
  if (!VALID_ACCESS_MODES.includes(rawMode)) {
    return jsonResponse({ error: '无效的访问模式（仅支持 private 或 public_readonly）' }, 400);
  }

  const record = await createPasswordRecord(password);
  await db.saveSecurityConfig({
    ...record,
    accessMode: rawMode,
    sessionVersion: (ctx.security.sessionVersion || 0) + 1,
  });

  const nextCtx = await resolveAuthContext(db, env);
  const token = await createSessionToken(nextCtx.signingSecret, nowMs);
  const cookie = buildCookieHeader(token, SESSION_MAX_AGE_SECONDS, isSecureRequest(request));

  return jsonResponse(
    {
      ok: true,
      enabled: true,
      setupRequired: false,
      authenticated: true,
      accessMode: nextCtx.accessMode,
      passwordSource: nextCtx.passwordSource,
    },
    200,
    { 'Set-Cookie': cookie }
  );
}

export async function handleLogin(request, env, body, nowMs = Date.now(), db = null) {
  const ipKey = getClientIpKey(request);
  const rateCheck = checkLoginRateLimit(ipKey, nowMs);
  if (rateCheck.blocked) {
    return jsonResponse(
      {
        error: `密码尝试过于频繁，请 ${rateCheck.retryAfterSec} 秒后再试`,
        retryAfter: rateCheck.retryAfterSec,
      },
      429,
      { 'Retry-After': String(rateCheck.retryAfterSec) }
    );
  }

  const ctx = await resolveAuthContext(db, env);
  if (ctx.setupRequired) {
    return jsonResponse(
      {
        error: '系统尚未初始化管理员密码，请先设置初始密码',
        setupRequired: true,
      },
      400
    );
  }

  const submitted = typeof body?.password === 'string' ? body.password : '';
  const valid =
    ctx.passwordSource === 'env'
      ? await timingSafeEqualString(submitted, ctx.envPassword)
      : await verifyStoredPassword(submitted, ctx.security);

  if (!valid) {
    recordLoginFailure(ipKey, nowMs);
    return jsonResponse({ error: '管理员密码错误' }, 401);
  }

  loginAttemptsByIp.delete(ipKey);
  const token = await createSessionToken(ctx.signingSecret, nowMs);
  const cookie = buildCookieHeader(token, SESSION_MAX_AGE_SECONDS, isSecureRequest(request));
  return jsonResponse(
    {
      ok: true,
      enabled: true,
      setupRequired: false,
      authenticated: true,
      accessMode: ctx.accessMode,
      passwordSource: ctx.passwordSource,
    },
    200,
    { 'Set-Cookie': cookie }
  );
}

export async function handleUpdateAuthSettings(request, env, db, body, nowMs = Date.now()) {
  if (!db || typeof db.saveSecurityConfig !== 'function') {
    return jsonResponse({ error: '数据库未就绪，无法更新安全设置' }, 500);
  }

  const ctx = await resolveAuthContext(db, env);
  const patch = {};

  if (body?.accessMode !== undefined) {
    const mode = typeof body.accessMode === 'string' ? body.accessMode.trim() : '';
    if (!VALID_ACCESS_MODES.includes(mode)) {
      return jsonResponse({ error: '无效的访问模式（仅支持 private 或 public_readonly）' }, 400);
    }
    patch.accessMode = mode;
  }

  const wantsPasswordChange =
    body?.newPassword !== undefined && String(body.newPassword) !== '';

  if (wantsPasswordChange) {
    if (ctx.passwordSource === 'env') {
      return jsonResponse(
        {
          error:
            '当前管理员密码由环境变量 APP_PASSWORD 托管，如需改密请修改环境变量（或移除 APP_PASSWORD 后使用网页密码管理）',
        },
        400
      );
    }

    const currentSubmitted = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const currentValid = await verifyStoredPassword(currentSubmitted, ctx.security);
    if (!currentValid) {
      return jsonResponse({ error: '当前管理员密码错误' }, 401);
    }

    const nextPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const pwErr = validateNewPassword(nextPassword);
    if (pwErr) {
      return jsonResponse({ error: pwErr }, 400);
    }

    const record = await createPasswordRecord(nextPassword);
    patch.passwordHash = record.passwordHash;
    patch.passwordSalt = record.passwordSalt;
    patch.iterations = record.iterations;
    patch.sessionVersion = (ctx.security.sessionVersion || 1) + 1;
  }

  await db.saveSecurityConfig(patch);
  const nextCtx = await resolveAuthContext(db, env);

  const extraHeaders = {};
  if (wantsPasswordChange && nextCtx.signingSecret) {
    const freshToken = await createSessionToken(nextCtx.signingSecret, nowMs);
    extraHeaders['Set-Cookie'] = buildCookieHeader(
      freshToken,
      SESSION_MAX_AGE_SECONDS,
      isSecureRequest(request)
    );
  }

  return jsonResponse(
    {
      ok: true,
      passwordChanged: wantsPasswordChange,
      accessMode: nextCtx.accessMode,
      passwordSource: nextCtx.passwordSource,
    },
    200,
    extraHeaders
  );
}

export function handleLogout(request) {
  const cookie = buildCookieHeader('', 0, isSecureRequest(request));
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
}
