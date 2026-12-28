/**
 * Pure Web Standard API router (Request -> Response).
 * Zero Node-only imports — runs identically on both Cloudflare Workers and Node.js.
 */

import {
  VALID_BILLING_CYCLES,
  VALID_STATUSES,
  advanceRenewalDate,
  buildEventsByDate,
  computeSummary,
  getTodayInTimezone,
  isValidTimezone,
  isValidYmd,
  parseYmd,
  rollForwardAutoRenewServers,
} from './renewal-math.js';
import {
  sendTestMessage,
  checkAndSendReminders,
  findDueServersForReminder,
} from './telegram.js';
import {
  getAuthStatus,
  getRequestAuthState,
  getRequestAuthStateFromSecurity,
  handleLogin,
  handleLogout,
  handleSetup,
  handleUpdateAuthSettings,
  parseCookies,
  timingSafeEqualString,
  verifySameOriginRequest,
} from './auth.js';
import {
  redactServerForPublic,
  redactTelegramForPublic,
} from './db-schema.js';
import { syncFxRates } from './fx.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1MB
export const BOOTSTRAP_HTML_MARKER = '<!--__SRCAL_BOOTSTRAP__-->';
export const ACTIVE_CALENDAR_COOKIE_NAME = 'srcal_cal';

export function isMissingTableError(err) {
  if (!err) return false;
  return /no such table/i.test(String(err.message || err));
}

export function serializeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function injectBootstrapIntoHtml(html, envelope) {
  if (typeof html !== 'string' || !html.includes(BOOTSTRAP_HTML_MARKER)) {
    return null;
  }
  const scriptTag = `<script id="__srcal_bootstrap__" type="application/json">${serializeInlineJson(envelope)}</script>`;
  return html.replace(BOOTSTRAP_HTML_MARKER, () => scriptTag);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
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

async function readJsonBody(request, { maxBytes = MAX_BODY_BYTES, allowEmpty = false } = {}) {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null && contentLength !== '') {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError(413, 'Request body too large');
    }
  }

  let buf;
  try {
    buf = await request.arrayBuffer();
  } catch {
    throw new HttpError(400, 'Failed to read request body');
  }

  if (buf.byteLength > maxBytes) {
    throw new HttpError(413, 'Request body too large');
  }

  const rawText = new TextDecoder().decode(buf).trim();
  if (!rawText) {
    if (allowEmpty) return {};
    throw new HttpError(400, 'Request body is required');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'JSON body must be an object');
  }

  return parsed;
}

function isValidHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isDisallowedInternalHost(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === 'metadata.google.internal' ||
      host === '169.254.169.254' ||
      host.startsWith('127.') ||
      host.startsWith('169.254.') ||
      host.startsWith('fe80:') ||
      host.startsWith('fc00:') ||
      host.startsWith('fd00:')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function parseYearMonth(searchParams, todayYmd) {
  const todayParts = parseYmd(todayYmd);
  const rawYear = searchParams.get('year');
  const rawMonth = searchParams.get('month');

  let year = todayParts.year;
  let month = todayParts.month;

  if (rawYear !== null && rawYear !== '') {
    const y = Number(rawYear);
    if (!Number.isInteger(y) || y < 1970 || y > 2100) {
      throw new HttpError(400, 'Invalid year parameter (expected integer 1970-2100)');
    }
    year = y;
  }

  if (rawMonth !== null && rawMonth !== '') {
    const m = Number(rawMonth);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      throw new HttpError(400, 'Invalid month parameter (expected integer 1-12)');
    }
    month = m;
  }

  return { year, month };
}

function validateCalendarPayload(body, { partial = false } = {}) {
  const out = {};

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      throw new HttpError(400, 'Calendar name is required');
    }
    if (body.name.trim().length > 100) {
      throw new HttpError(400, 'Calendar name must be at most 100 characters');
    }
    out.name = body.name.trim();
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string') {
      throw new HttpError(400, 'Calendar description must be a string');
    }
    if (body.description.length > 500) {
      throw new HttpError(400, 'Calendar description must be at most 500 characters');
    }
    out.description = body.description.trim();
  }

  if (body.color !== undefined) {
    if (
      typeof body.color !== 'string' ||
      !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(body.color.trim())
    ) {
      throw new HttpError(400, 'Calendar color must be a valid hex color (e.g. #111111)');
    }
    out.color = body.color.trim();
  }

  const rawCss = body.custom_css !== undefined ? body.custom_css : body.customCss;
  if (rawCss !== undefined) {
    if (typeof rawCss !== 'string') {
      throw new HttpError(400, 'custom_css must be a string');
    }
    if (rawCss.length > 200_000) {
      throw new HttpError(400, 'custom_css exceeds maximum length (200KB)');
    }
    out.custom_css = rawCss;
  }

  const rawSortOrder = body.sort_order !== undefined ? body.sort_order : body.sortOrder;
  if (rawSortOrder !== undefined) {
    const n = Number(rawSortOrder);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      throw new HttpError(400, 'sort_order must be an integer');
    }
    out.sort_order = n;
  }

  return out;
}

async function validateServerPayload(body, db, { partial = false, existing = null } = {}) {
  const pick = (snake, camel) => (body[snake] !== undefined ? body[snake] : body[camel]);
  const out = {};

  const calId = pick('calendar_id', 'calendarId');
  if (!partial || calId !== undefined) {
    if (typeof calId !== 'string' || !calId.trim()) {
      throw new HttpError(400, 'calendar_id is required');
    }
    const cal = await db.getCalendar(calId.trim());
    if (!cal) {
      throw new HttpError(400, `Calendar not found: ${calId.trim()}`);
    }
    out.calendar_id = calId.trim();
  }

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      throw new HttpError(400, 'Server name is required');
    }
    if (body.name.trim().length > 120) {
      throw new HttpError(400, 'Server name must be at most 120 characters');
    }
    out.name = body.name.trim();
  }

  for (const field of ['provider', 'region', 'ip']) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string') {
        throw new HttpError(400, `${field} must be a string`);
      }
      if (body[field].length > 120) {
        throw new HttpError(400, `${field} must be at most 120 characters`);
      }
      out[field] = body[field].trim();
    }
  }

  if (body.notes !== undefined) {
    if (typeof body.notes !== 'string') {
      throw new HttpError(400, 'notes must be a string');
    }
    if (body.notes.length > 2000) {
      throw new HttpError(400, 'notes must be at most 2000 characters');
    }
    out.notes = body.notes;
  }

  if (!partial || body.amount !== undefined) {
    const amt = Number(body.amount);
    if (body.amount === '' || body.amount === null || !Number.isFinite(amt) || amt < 0) {
      throw new HttpError(400, 'amount must be a non-negative number');
    }
    out.amount = amt;
  }

  if (body.currency !== undefined) {
    if (typeof body.currency !== 'string' || !/^[A-Za-z]{2,8}$/.test(body.currency.trim())) {
      throw new HttpError(400, 'currency must be a valid currency code (e.g. CNY, USD, EUR)');
    }
    out.currency = body.currency.trim().toUpperCase();
  }

  const rawCycle = pick('billing_cycle', 'billingCycle');
  const effectiveCycle = rawCycle !== undefined ? rawCycle : existing?.billing_cycle || 'monthly';
  if (!partial || rawCycle !== undefined) {
    if (typeof effectiveCycle !== 'string' || !VALID_BILLING_CYCLES.includes(effectiveCycle)) {
      throw new HttpError(
        400,
        `Invalid billing_cycle. Allowed values: ${VALID_BILLING_CYCLES.join(', ')}`
      );
    }
    out.billing_cycle = effectiveCycle;
  }

  const rawCustomInterval = pick('custom_interval', 'customInterval');
  if (effectiveCycle === 'custom_days' || effectiveCycle === 'custom_months') {
    const effectiveInterval =
      rawCustomInterval !== undefined ? rawCustomInterval : existing?.custom_interval;
    const n = Number(effectiveInterval);
    if (
      effectiveInterval === null ||
      effectiveInterval === undefined ||
      effectiveInterval === '' ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > 3650
    ) {
      throw new HttpError(
        400,
        'custom_interval must be an integer between 1 and 3650 for custom billing cycles'
      );
    }
    out.custom_interval = n;
  } else if (rawCustomInterval !== undefined) {
    out.custom_interval = null;
  }

  const rawNextDate = pick('next_renewal_date', 'nextRenewalDate');
  if (!partial || rawNextDate !== undefined) {
    if (typeof rawNextDate !== 'string' || !isValidYmd(rawNextDate.trim())) {
      throw new HttpError(400, 'next_renewal_date must be a valid YYYY-MM-DD date');
    }
    out.next_renewal_date = rawNextDate.trim();
  }

  const rawAutoRenew = pick('auto_renew', 'autoRenew');
  if (rawAutoRenew !== undefined) {
    out.auto_renew = Boolean(rawAutoRenew) ? 1 : 0;
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !VALID_STATUSES.includes(body.status)) {
      throw new HttpError(400, `Invalid status. Allowed values: ${VALID_STATUSES.join(', ')}`);
    }
    out.status = body.status;
  }

  const rawRemindEnabled = pick('remind_enabled', 'remindEnabled');
  if (rawRemindEnabled !== undefined) {
    out.remind_enabled = Boolean(rawRemindEnabled) ? 1 : 0;
  }

  const rawRemindOverride = pick('remind_days_override', 'remindDaysOverride');
  if (rawRemindOverride !== undefined) {
    if (rawRemindOverride === null || rawRemindOverride === '') {
      out.remind_days_override = null;
    } else {
      const n = Number(rawRemindOverride);
      if (!Number.isInteger(n) || n < 0 || n > 365) {
        throw new HttpError(
          400,
          'remind_days_override must be null or an integer between 0 and 365'
        );
      }
      out.remind_days_override = n;
    }
  }

  const rawUrl = pick('renewal_url', 'renewalUrl');
  if (rawUrl !== undefined) {
    if (typeof rawUrl !== 'string') {
      throw new HttpError(400, 'renewal_url must be a string');
    }
    const trimmed = rawUrl.trim();
    if (trimmed && !isValidHttpUrl(trimmed)) {
      throw new HttpError(400, 'renewal_url must be a valid http:// or https:// URL');
    }
    out.renewal_url = trimmed;
  }

  return out;
}

function validateAppearancePayload(body) {
  const out = {};
  if (body.preset !== undefined) {
    if (typeof body.preset !== 'string' || !body.preset.trim() || body.preset.length > 64) {
      throw new HttpError(400, 'preset must be a non-empty string');
    }
    out.preset = body.preset.trim();
  }
  if (body.globalCss !== undefined) {
    if (typeof body.globalCss !== 'string') {
      throw new HttpError(400, 'globalCss must be a string');
    }
    if (body.globalCss.length > 200_000) {
      throw new HttpError(400, 'globalCss exceeds maximum length (200KB)');
    }
    out.globalCss = body.globalCss;
  }
  return out;
}

function validateFxPayload(body) {
  const out = {};
  if (body.baseCurrency !== undefined) {
    if (
      typeof body.baseCurrency !== 'string' ||
      !/^[A-Za-z]{2,8}$/.test(body.baseCurrency.trim())
    ) {
      throw new HttpError(400, 'baseCurrency must be a valid currency code');
    }
    out.baseCurrency = body.baseCurrency.trim().toUpperCase();
  }
  if (body.rates !== undefined) {
    if (!body.rates || typeof body.rates !== 'object' || Array.isArray(body.rates)) {
      throw new HttpError(400, 'rates must be an object mapping currency codes to positive numbers');
    }
    const cleanRates = {};
    for (const [key, val] of Object.entries(body.rates)) {
      const code = String(key).trim().toUpperCase();
      const num = Number(val);
      if (!/^[A-Z]{2,8}$/.test(code)) {
        throw new HttpError(400, `Invalid currency code in rates: ${key}`);
      }
      if (!Number.isFinite(num) || num <= 0) {
        throw new HttpError(400, `Rate for ${code} must be a positive number`);
      }
      cleanRates[code] = num;
    }
    out.rates = cleanRates;
  }
  if (body.autoUpdate !== undefined) {
    out.autoUpdate = Boolean(body.autoUpdate);
  }
  if (body.updateIntervalHours !== undefined) {
    const n = Number(body.updateIntervalHours);
    if (!Number.isInteger(n) || n < 1 || n > 168) {
      throw new HttpError(400, 'updateIntervalHours must be an integer between 1 and 168');
    }
    out.updateIntervalHours = n;
  }
  return out;
}

function validateTelegramPayload(body) {
  const out = {};
  if (body.enabled !== undefined) out.enabled = Boolean(body.enabled);
  if (body.botToken !== undefined) {
    if (body.botToken !== null && typeof body.botToken !== 'string') {
      throw new HttpError(400, 'botToken must be a string');
    }
    out.botToken = body.botToken;
  }
  if (body.chatId !== undefined) {
    if (typeof body.chatId !== 'string' && typeof body.chatId !== 'number') {
      throw new HttpError(400, 'chatId must be a string or number');
    }
    out.chatId = String(body.chatId).trim();
  }
  if (body.apiBase !== undefined) {
    if (typeof body.apiBase !== 'string') {
      throw new HttpError(400, 'apiBase must be a string');
    }
    const trimmed = body.apiBase.trim();
    if (trimmed && !isValidHttpUrl(trimmed)) {
      throw new HttpError(400, 'apiBase must be a valid http:// or https:// URL');
    }
    if (trimmed && isDisallowedInternalHost(trimmed)) {
      throw new HttpError(400, 'apiBase cannot point to localhost or internal metadata addresses');
    }
    out.apiBase = trimmed;
  }
  if (body.remindDaysBefore !== undefined) {
    const n = Number(body.remindDaysBefore);
    if (!Number.isInteger(n) || n < 0 || n > 365) {
      throw new HttpError(400, 'remindDaysBefore must be an integer between 0 and 365');
    }
    out.remindDaysBefore = n;
  }
  if (body.catchUpWindow !== undefined) {
    out.catchUpWindow = Boolean(body.catchUpWindow);
  }
  if (body.dailyCheckTime !== undefined) {
    if (
      typeof body.dailyCheckTime !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.dailyCheckTime.trim())
    ) {
      throw new HttpError(400, 'dailyCheckTime must match HH:MM (00:00 - 23:59)');
    }
    out.dailyCheckTime = body.dailyCheckTime.trim();
  }
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== 'string' || !isValidTimezone(body.timezone.trim())) {
      throw new HttpError(400, `Invalid IANA timezone: ${body.timezone}`);
    }
    out.timezone = body.timezone.trim();
  }
  if (body.messageTemplate !== undefined) {
    if (typeof body.messageTemplate !== 'string') {
      throw new HttpError(400, 'messageTemplate must be a string');
    }
    if (body.messageTemplate.length > 4000) {
      throw new HttpError(400, 'messageTemplate must be at most 4000 characters');
    }
    out.messageTemplate = body.messageTemplate;
  }
  return out;
}

async function loadBootstrapSnapshot(db) {
  if (db && typeof db.getBootstrapSnapshot === 'function') {
    return await db.getBootstrapSnapshot();
  }
  const [calendars, servers, security, fx, appearance, telegram] = await Promise.all([
    db.listCalendars(),
    db.listServers(),
    typeof db.getSecurityConfig === 'function' ? db.getSecurityConfig() : Promise.resolve(null),
    db.getFxConfig(),
    db.getAppearanceConfig(),
    db.getTelegramConfig(false),
  ]);
  return { calendars, servers, security, fx, appearance, telegram };
}

function resolveCalendarId(requestedId, calendars) {
  const cleaned = String(requestedId || 'all').trim() || 'all';
  if (cleaned === 'all') return 'all';
  if (Array.isArray(calendars) && calendars.some((c) => c.id === cleaned)) {
    return cleaned;
  }
  return cleaned;
}

function assembleCalendarPayload(
  snapshot,
  {
    year,
    month,
    today,
    calendarId = 'all',
    includeBootstrap = false,
    readOnly = false,
    authState = null,
  }
) {
  const { calendars, servers: rawAllServers, fx, appearance, telegram: telegramCfg } = snapshot;
  const allServers = readOnly ? rawAllServers.map(redactServerForPublic) : rawAllServers;

  const scopedServers =
    calendarId === 'all'
      ? allServers
      : allServers.filter((srv) => srv.calendar_id === calendarId);
  const scopedCalendars =
    calendarId === 'all'
      ? calendars
      : calendars.filter((cal) => cal.id === calendarId);

  const eventsByDate = buildEventsByDate({
    servers: scopedServers,
    calendars,
    year,
    month,
    fxConfig: fx,
    todayYmd: today,
    remindDaysBefore: telegramCfg.remindDaysBefore,
  });

  const summary = computeSummary({
    servers: scopedServers,
    calendars: scopedCalendars,
    year,
    month,
    fxConfig: fx,
    todayYmd: today,
    remindDaysBefore: telegramCfg.remindDaysBefore,
  });

  if (includeBootstrap) {
    const payload = {
      year,
      month,
      today,
      calendarId,
      readOnly,
      calendars,
      servers: allServers,
      eventsByDate,
      summary,
      appearance,
      fx,
      telegram: readOnly ? redactTelegramForPublic(telegramCfg) : telegramCfg,
    };
    if (authState) {
      payload.auth = authState;
    }
    return payload;
  }

  return {
    year,
    month,
    today,
    calendarId,
    readOnly,
    servers: scopedServers,
    eventsByDate,
    summary,
  };
}

/**
 * Single-DB-batch bootstrap builder used by GET / HTML injection (1-RTT instant load).
 * Returns safe auth-only envelope when unauthenticated in private/setup mode, never leaking private data.
 */
export async function buildInitialPageBootstrap(request, options = {}) {
  const { db, env = {}, now } = options;
  const nowDate = typeof now === 'function' ? now() : new Date();
  const snapshot = await loadBootstrapSnapshot(db);
  const authState = await getRequestAuthStateFromSecurity(
    request,
    env,
    snapshot.security,
    nowDate.getTime()
  );

  if (authState.setupRequired) {
    return {
      status: 401,
      fx: snapshot.fx,
      envelope: {
        ok: false,
        authRequired: true,
        auth: authState,
      },
    };
  }

  const isReadOnlyVisitor = !authState.authenticated && authState.accessMode === 'public_readonly';
  if (!authState.authenticated && !isReadOnlyVisitor) {
    return {
      status: 401,
      fx: snapshot.fx,
      envelope: {
        ok: false,
        authRequired: true,
        auth: authState,
      },
    };
  }

  const today = getTodayInTimezone(snapshot.telegram.timezone || 'Asia/Shanghai', nowDate);
  await rollForwardAutoRenewServers(db, today, snapshot.servers);

  const cookies = parseCookies(request.headers.get('cookie') || '');
  const rawCalCookie = String(cookies[ACTIVE_CALENDAR_COOKIE_NAME] || '').trim();
  const calendarId =
    rawCalCookie &&
    rawCalCookie !== 'all' &&
    snapshot.calendars.some((c) => c.id === rawCalCookie)
      ? rawCalCookie
      : 'all';

  const todayParts = parseYmd(today);
  const data = assembleCalendarPayload(snapshot, {
    year: todayParts.year,
    month: todayParts.month,
    today,
    calendarId,
    includeBootstrap: true,
    readOnly: isReadOnlyVisitor,
    authState,
  });

  return {
    status: 200,
    fx: snapshot.fx,
    envelope: {
      ok: true,
      authRequired: false,
      auth: authState,
      data,
    },
  };
}

export async function handleApiRequest(request, options = {}) {
  const { db, env = {}, fetchImpl, now, telegram, onBootstrapFx, rethrowMissingTable = false } = options;
  const method = String(request.method || 'GET').toUpperCase();
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const { searchParams } = url;
  const nowFn = typeof now === 'function' ? now : () => new Date();
  const activeFetch = fetchImpl || globalThis.fetch;

  const tgService = {
    sendTestMessage: telegram?.sendTestMessage || sendTestMessage,
    checkAndSendReminders: telegram?.checkAndSendReminders || checkAndSendReminders,
    findDueServersForReminder: telegram?.findDueServersForReminder || findDueServersForReminder,
  };

  async function getToday() {
    const tg = await db.getTelegramConfig(false);
    return getTodayInTimezone(tg.timezone || 'Asia/Shanghai', nowFn());
  }

  try {
    // 1. Public health check
    if (method === 'GET' && pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        status: 'ok',
        time: nowFn().toISOString(),
      });
    }

    // 1.5. Same-origin CSRF check for browser state-changing requests (exempting CRON_SECRET token calls)
    if (
      method !== 'GET' &&
      method !== 'HEAD' &&
      method !== 'OPTIONS' &&
      pathname !== '/api/cron/check-reminders' &&
      !verifySameOriginRequest(request)
    ) {
      return jsonResponse({ error: 'Forbidden: cross-origin request rejected' }, 403);
    }

    // 2. Public auth endpoints
    if (pathname === '/api/auth/status') {
      if (method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const status = await getAuthStatus(request, env, nowFn().getTime(), db);
      return jsonResponse(status, 200);
    }

    if (pathname === '/api/auth/setup') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const body = await readJsonBody(request, { allowEmpty: true });
      return await handleSetup(request, env, db, body, nowFn().getTime());
    }

    if (pathname === '/api/auth/login') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const body = await readJsonBody(request, { allowEmpty: true });
      return await handleLogin(request, env, body, nowFn().getTime(), db);
    }

    if (pathname === '/api/auth/logout') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      return handleLogout(request);
    }

    // Fast single-batch path for GET /api/bootstrap and GET /api/calendar-view (1 DB round trip total)
    if (method === 'GET' && (pathname === '/api/bootstrap' || pathname === '/api/calendar-view')) {
      const nowDate = nowFn();
      const snapshot = await loadBootstrapSnapshot(db);
      const authState = await getRequestAuthStateFromSecurity(
        request,
        env,
        snapshot.security,
        nowDate.getTime()
      );

      if (authState.setupRequired) {
        return jsonResponse(
          {
            error: '请先设置初始管理员密码',
            authRequired: true,
            setupRequired: true,
            accessMode: authState.accessMode,
            passwordSource: authState.passwordSource,
            auth: authState,
          },
          401
        );
      }

      const isReadOnlyVisitor =
        !authState.authenticated && authState.accessMode === 'public_readonly';

      if (!authState.authenticated && !isReadOnlyVisitor) {
        return jsonResponse(
          {
            error: 'Unauthorized',
            authRequired: true,
            setupRequired: false,
            accessMode: authState.accessMode,
            passwordSource: authState.passwordSource,
            auth: authState,
          },
          401
        );
      }

      const includeBootstrap = pathname === '/api/bootstrap';
      const today = getTodayInTimezone(snapshot.telegram.timezone || 'Asia/Shanghai', nowDate);
      if (includeBootstrap) {
        await rollForwardAutoRenewServers(db, today, snapshot.servers);
      }

      const { year, month } = parseYearMonth(searchParams, today);
      const calendarId = resolveCalendarId(searchParams.get('calendarId'), snapshot.calendars);
      const payload = assembleCalendarPayload(snapshot, {
        year,
        month,
        today,
        calendarId,
        includeBootstrap,
        readOnly: isReadOnlyVisitor,
        authState: includeBootstrap ? authState : null,
      });

      if (includeBootstrap && typeof onBootstrapFx === 'function') {
        onBootstrapFx(snapshot.fx);
      }

      return jsonResponse(payload, 200);
    }

    const authState = await getRequestAuthState(request, env, db, nowFn().getTime());

    // 3. Cron HTTP trigger (protected by CRON_SECRET when configured, else requires admin auth)
    if (pathname === '/api/cron/check-reminders') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);

      const expectedSecret = typeof env?.CRON_SECRET === 'string' ? env.CRON_SECRET.trim() : '';
      if (expectedSecret) {
        const headerSecret = request.headers.get('x-cron-secret') || '';
        const authHeader = request.headers.get('authorization') || '';
        const bearerSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const provided = headerSecret || bearerSecret;
        const ok = provided ? await timingSafeEqualString(provided, expectedSecret) : false;
        if (!ok) {
          return jsonResponse({ error: 'Unauthorized: invalid cron secret' }, 401);
        }
      } else if (!authState.authenticated) {
        return jsonResponse(
          {
            error: 'Unauthorized',
            authRequired: true,
            setupRequired: authState.setupRequired,
          },
          401
        );
      }

      const body = await readJsonBody(request, { allowEmpty: true });
      const result = await tgService.checkAndSendReminders(db, {
        dryRun: Boolean(body.dryRun),
        force: Boolean(body.force),
        now: nowFn(),
        fetchImpl: activeFetch,
      });
      console.log(
        JSON.stringify({
          event: 'cron_http_check',
          dryRun: Boolean(body.dryRun),
          matched: result?.matched ?? 0,
          sent: result?.sent ?? 0,
          failed: result?.failed ?? 0,
        })
      );
      return jsonResponse(result, 200);
    }

    // 4. Admin-only security settings endpoint
    if (pathname === '/api/auth/settings') {
      if (method !== 'PUT') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      if (!authState.authenticated) {
        return jsonResponse(
          {
            error: '请先验证管理员密码',
            authRequired: true,
            setupRequired: authState.setupRequired,
          },
          401
        );
      }
      const body = await readJsonBody(request);
      return await handleUpdateAuthSettings(request, env, db, body, nowFn().getTime());
    }

    // 5. Auth & dual access-mode guard for all data/mutation endpoints
    if (authState.setupRequired) {
      return jsonResponse(
        {
          error: '请先设置初始管理员密码',
          authRequired: true,
          setupRequired: true,
        },
        401
      );
    }

    const isReadOnlyVisitor =
      !authState.authenticated && authState.accessMode === 'public_readonly';

    if (!authState.authenticated) {
      if (authState.accessMode !== 'public_readonly') {
        return jsonResponse({ error: 'Unauthorized', authRequired: true }, 401);
      }

      // In public_readonly mode, only safe public GET routes are allowed;
      // all mutations (POST/PUT/DELETE) and sensitive admin GET endpoints require login.
      const isPublicSafeGet =
        method === 'GET' &&
        (pathname === '/api/bootstrap' ||
          pathname === '/api/calendar-view' ||
          pathname === '/api/calendars' ||
          /^\/api\/calendars\/[^/]+$/.test(pathname) ||
          pathname === '/api/servers' ||
          pathname === '/api/settings/appearance' ||
          pathname === '/api/settings/fx');

      if (!isPublicSafeGet) {
        return jsonResponse(
          {
            error: '当前为访客只读模式，请先登录管理员以执行编辑或管理操作',
            authRequired: true,
            readOnly: true,
          },
          401
        );
      }
    }

    // 6. Calendars CRUD
    if (pathname === '/api/calendars') {
      if (method === 'GET') {
        return jsonResponse({ calendars: await db.listCalendars() }, 200);
      }
      if (method === 'POST') {
        const body = await readJsonBody(request);
        const validated = validateCalendarPayload(body, { partial: false });
        const calendar = await db.createCalendar(validated);
        return jsonResponse({ calendar }, 201);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    const calendarMatch = /^\/api\/calendars\/([^/]+)$/.exec(pathname);
    if (calendarMatch) {
      let calId;
      try {
        calId = decodeURIComponent(calendarMatch[1]);
      } catch {
        throw new HttpError(400, 'Invalid calendar id');
      }

      if (method === 'GET') {
        const calendar = await db.getCalendar(calId);
        if (!calendar) throw new HttpError(404, 'Calendar not found');
        return jsonResponse({ calendar }, 200);
      }
      if (method === 'PUT') {
        const existing = await db.getCalendar(calId);
        if (!existing) throw new HttpError(404, 'Calendar not found');
        const body = await readJsonBody(request);
        const validated = validateCalendarPayload(body, { partial: true });
        const calendar = await db.updateCalendar(calId, validated);
        return jsonResponse({ calendar }, 200);
      }
      if (method === 'DELETE') {
        const { deleted } = await db.deleteCalendar(calId);
        if (!deleted) throw new HttpError(404, 'Calendar not found');
        return jsonResponse({ ok: true, id: calId }, 200);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    // 7. Servers CRUD & Renew
    if (pathname === '/api/servers') {
      if (method === 'GET') {
        if (isReadOnlyVisitor) {
          const rawList = await db.listServers({
            calendarId: searchParams.get('calendarId') || 'all',
            status: searchParams.get('status') || '',
          });
          const q = (searchParams.get('search') || '').trim().toLowerCase();
          const redacted = rawList.map(redactServerForPublic);
          const filtered = q
            ? redacted.filter(
                (s) =>
                  s.name.toLowerCase().includes(q) ||
                  s.provider.toLowerCase().includes(q) ||
                  s.region.toLowerCase().includes(q)
              )
            : redacted;
          return jsonResponse({ servers: filtered }, 200);
        }

        const servers = await db.listServers({
          calendarId: searchParams.get('calendarId') || 'all',
          status: searchParams.get('status') || '',
          search: searchParams.get('search') || '',
        });
        return jsonResponse({ servers }, 200);
      }
      if (method === 'POST') {
        const body = await readJsonBody(request);
        const validated = await validateServerPayload(body, db, { partial: false });
        const server = await db.createServer(validated);
        return jsonResponse({ server }, 201);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    const serverRenewMatch = /^\/api\/servers\/([^/]+)\/renew$/.exec(pathname);
    if (serverRenewMatch) {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      let srvId;
      try {
        srvId = decodeURIComponent(serverRenewMatch[1]);
      } catch {
        throw new HttpError(400, 'Invalid server id');
      }
      const existing = await db.getServer(srvId);
      if (!existing) throw new HttpError(404, 'Server not found');

      const body = await readJsonBody(request, { allowEmpty: true });
      const previousRenewalDate = existing.next_renewal_date;
      let nextDate = previousRenewalDate;

      const explicitDate = body.next_renewal_date ?? body.nextRenewalDate;
      if (explicitDate !== undefined && explicitDate !== '') {
        if (typeof explicitDate !== 'string' || !isValidYmd(explicitDate.trim())) {
          throw new HttpError(400, 'next_renewal_date must be a valid YYYY-MM-DD date');
        }
        nextDate = explicitDate.trim();
      } else {
        const cycles = body.cycles !== undefined ? Number(body.cycles) : 1;
        if (!Number.isInteger(cycles) || cycles < 1 || cycles > 24) {
          throw new HttpError(400, 'cycles must be an integer between 1 and 24');
        }
        for (let i = 0; i < cycles; i += 1) {
          nextDate = advanceRenewalDate(nextDate, existing.billing_cycle, existing.custom_interval);
        }
      }

      const server = await db.updateServer(srvId, { next_renewal_date: nextDate });
      return jsonResponse(
        {
          server,
          previousRenewalDate,
          nextRenewalDate: server.next_renewal_date,
        },
        200
      );
    }

    const serverMatch = /^\/api\/servers\/([^/]+)$/.exec(pathname);
    if (serverMatch) {
      let srvId;
      try {
        srvId = decodeURIComponent(serverMatch[1]);
      } catch {
        throw new HttpError(400, 'Invalid server id');
      }

      if (method === 'GET') {
        const server = await db.getServer(srvId);
        if (!server) throw new HttpError(404, 'Server not found');
        return jsonResponse({ server }, 200);
      }
      if (method === 'PUT') {
        const existing = await db.getServer(srvId);
        if (!existing) throw new HttpError(404, 'Server not found');
        const body = await readJsonBody(request);
        const validated = await validateServerPayload(body, db, { partial: true, existing });
        const server = await db.updateServer(srvId, validated);
        return jsonResponse({ server }, 200);
      }
      if (method === 'DELETE') {
        const { deleted } = await db.deleteServer(srvId);
        if (!deleted) throw new HttpError(404, 'Server not found');
        return jsonResponse({ ok: true, id: srvId }, 200);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    // 8. Appearance settings
    if (pathname === '/api/settings/appearance') {
      if (method === 'GET') {
        return jsonResponse(await db.getAppearanceConfig(), 200);
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request);
        const validated = validateAppearancePayload(body);
        return jsonResponse(await db.saveAppearanceConfig(validated), 200);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    // 9. FX settings & live refresh
    if (pathname === '/api/settings/fx') {
      if (method === 'GET') {
        return jsonResponse(await db.getFxConfig(), 200);
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request);
        const validated = validateFxPayload(body);
        const currentFx = await db.getFxConfig();
        const effectiveAutoUpdate =
          validated.autoUpdate !== undefined ? validated.autoUpdate : currentFx.autoUpdate;
        if (validated.rates !== undefined) {
          validated.lastError = '';
          if (!effectiveAutoUpdate) {
            validated.source = 'manual';
            validated.lastUpdatedAt = nowFn().toISOString();
          }
        }
        return jsonResponse(await db.saveFxConfig(validated), 200);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    if (pathname === '/api/settings/fx/refresh') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const result = await syncFxRates(db, {
        force: true,
        now: nowFn(),
        fetchImpl: activeFetch,
      });
      if (result.ok) {
        return jsonResponse(
          {
            ok: true,
            updated: true,
            provider: result.provider,
            fx: result.fx,
          },
          200
        );
      }
      return jsonResponse(
        {
          ok: false,
          updated: false,
          error: result.error || 'Exchange rate refresh failed',
          fx: result.fx,
        },
        502
      );
    }

    // 10. Telegram settings & test
    if (pathname === '/api/settings/telegram') {
      if (method === 'GET') {
        return jsonResponse(await db.getTelegramConfig(false), 200);
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request);
        const validated = validateTelegramPayload(body);
        return jsonResponse(await db.saveTelegramConfig(validated), 200);
      }
      return jsonResponse({ error: 'Method Not Allowed' }, 405);
    }

    if (pathname === '/api/settings/telegram/test') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const result = await tgService.sendTestMessage(db, {
        fetchImpl: activeFetch,
        now: nowFn(),
      });
      return jsonResponse(result, 200);
    }

    // 11. Reminders check / preview / logs
    if (pathname === '/api/reminders/check') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const body = await readJsonBody(request, { allowEmpty: true });
      const result = await tgService.checkAndSendReminders(db, {
        dryRun: Boolean(body.dryRun),
        force: Boolean(body.force),
        now: nowFn(),
        fetchImpl: activeFetch,
      });
      return jsonResponse(result, 200);
    }

    if (pathname === '/api/reminders/preview') {
      if (method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const due = await tgService.findDueServersForReminder(db, { now: nowFn() });
      return jsonResponse({ count: due.length, due }, 200);
    }

    if (pathname === '/api/reminders/logs') {
      if (method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 50;
      return jsonResponse({ logs: await db.listNotificationLogs(limit) }, 200);
    }

    // 12. Export / Import / Demo Reset
    if (pathname === '/api/export') {
      if (method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      return jsonResponse(await db.exportAll(), 200);
    }

    if (pathname === '/api/import') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
      const mode = body.mode === undefined ? 'merge' : String(body.mode);
      if (mode !== 'merge' && mode !== 'replace') {
        throw new HttpError(400, 'mode must be "merge" or "replace"');
      }
      const payload = body.data && typeof body.data === 'object' ? body.data : body;
      if (!Array.isArray(payload.calendars) && !Array.isArray(payload.servers) && !payload.settings) {
        throw new HttpError(400, 'Import payload must include calendars, servers, or settings');
      }
      let result;
      try {
        result = await db.importAll(payload, mode);
      } catch (err) {
        throw new HttpError(400, err?.message || 'Failed to import data');
      }
      return jsonResponse({ ok: true, ...result }, 200);
    }

    if (pathname === '/api/data/clear') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const result = await db.clearAllData();
      return jsonResponse({ ok: true, ...result }, 200);
    }

    if (pathname === '/api/demo/reset') {
      if (method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
      const result = await db.resetDemo(await getToday());
      return jsonResponse({ ok: true, ...result }, 200);
    }

    return jsonResponse({ error: 'API endpoint not found' }, 404);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ error: err.message }, err.status);
    }
    if (rethrowMissingTable && isMissingTableError(err)) {
      throw err;
    }
    console.error(
      JSON.stringify({
        event: 'api_error',
        method,
        pathname,
        message: err?.message || String(err),
      })
    );
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
}
