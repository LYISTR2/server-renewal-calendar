/**
 * Pure Cloudflare D1 async database repository.
 * Zero Node-only imports — reads optional fallbacks strictly from the Workers `env` object.
 */

import {
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_FX_CONFIG,
  DEFAULT_TELEGRAM_CONFIG,
  SCHEMA_STATEMENTS,
  buildSeedData,
  generateId,
  isUniqueConstraintError,
  maskBotToken,
  mergeFxPatch,
  mergeSecurityPatch,
  normalizeApiBase,
  normalizeFxConfig,
  normalizeSecurityConfig,
  normalizeServerInput,
} from './db-schema.js';

// Track completed initialization per D1 binding without sharing in-flight I/O Promises across requests.
const initializedD1 = new WeakSet();

function nowIso() {
  return new Date().toISOString();
}

function toPlain(row) {
  return row ? { ...row } : null;
}

function toPlainList(result) {
  const rows = Array.isArray(result) ? result : Array.isArray(result?.results) ? result.results : [];
  return rows.map((row) => ({ ...row }));
}

function extractChanges(res) {
  return Number(res?.meta?.changes ?? res?.changes ?? 0);
}

function extractLastRowId(res) {
  const id = res?.meta?.last_row_id ?? res?.lastInsertRowid ?? null;
  return id === null || id === undefined ? null : Number(id);
}

export function createD1Db(d1, env = {}) {
  if (!d1 || typeof d1.prepare !== 'function') {
    throw new Error('createD1Db requires a valid Cloudflare D1Database binding');
  }

  function stmt(sql, params = []) {
    const prepared = d1.prepare(sql);
    return params.length > 0 ? prepared.bind(...params) : prepared;
  }

  function buildSetSettingStmt(key, value, ts = nowIso()) {
    return stmt(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), ts]
    );
  }

  async function getSetting(key, fallback = null) {
    const row = await stmt('SELECT value FROM settings WHERE key = ?', [key]).first();
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  }

  async function setSetting(key, value) {
    await buildSetSettingStmt(key, value).run();
    return value;
  }

  function parseSettingValue(rawVal, fallback = null) {
    if (rawVal === undefined || rawVal === null) return fallback;
    try {
      return JSON.parse(rawVal);
    } catch {
      return rawVal;
    }
  }

  function formatAppearanceConfig(stored) {
    return {
      preset:
        typeof stored?.preset === 'string' && stored.preset
          ? stored.preset
          : DEFAULT_APPEARANCE_CONFIG.preset,
      globalCss:
        typeof stored?.globalCss === 'string'
          ? stored.globalCss
          : DEFAULT_APPEARANCE_CONFIG.globalCss,
    };
  }

  function normalizeStoredTelegram(storedRaw) {
    const stored = storedRaw && typeof storedRaw === 'object' ? storedRaw : {};
    return {
      enabled: Boolean(stored.enabled ?? DEFAULT_TELEGRAM_CONFIG.enabled),
      botToken:
        typeof stored.botToken === 'string' ? stored.botToken : DEFAULT_TELEGRAM_CONFIG.botToken,
      chatId: typeof stored.chatId === 'string' ? stored.chatId : DEFAULT_TELEGRAM_CONFIG.chatId,
      apiBase: typeof stored.apiBase === 'string' ? stored.apiBase : '',
      remindDaysBefore:
        stored.remindDaysBefore !== undefined && Number.isFinite(Number(stored.remindDaysBefore))
          ? Math.max(0, Math.trunc(Number(stored.remindDaysBefore)))
          : DEFAULT_TELEGRAM_CONFIG.remindDaysBefore,
      catchUpWindow:
        stored.catchUpWindow !== undefined
          ? Boolean(stored.catchUpWindow)
          : DEFAULT_TELEGRAM_CONFIG.catchUpWindow,
      dailyCheckTime:
        typeof stored.dailyCheckTime === 'string' && stored.dailyCheckTime.trim()
          ? stored.dailyCheckTime.trim()
          : DEFAULT_TELEGRAM_CONFIG.dailyCheckTime,
      timezone:
        typeof stored.timezone === 'string' && stored.timezone.trim()
          ? stored.timezone.trim()
          : DEFAULT_TELEGRAM_CONFIG.timezone,
      messageTemplate: typeof stored.messageTemplate === 'string' ? stored.messageTemplate : '',
    };
  }

  function formatTelegramConfig(storedRaw, includeSecret = false) {
    const stored = normalizeStoredTelegram(storedRaw);
    const envToken = typeof env?.TG_BOT_TOKEN === 'string' ? env.TG_BOT_TOKEN.trim() : '';
    const envChatId = typeof env?.TG_CHAT_ID === 'string' ? env.TG_CHAT_ID.trim() : '';
    const envApiBase = typeof env?.TG_API_BASE === 'string' ? env.TG_API_BASE.trim() : '';

    const effectiveToken = stored.botToken || envToken;
    const effectiveChatId = stored.chatId || envChatId;
    const effectiveApiBase = normalizeApiBase(
      stored.apiBase || envApiBase || DEFAULT_TELEGRAM_CONFIG.apiBase
    );

    const publicView = {
      enabled: stored.enabled,
      hasBotToken: Boolean(effectiveToken),
      botTokenMasked: maskBotToken(effectiveToken),
      chatId: effectiveChatId,
      apiBase: effectiveApiBase,
      remindDaysBefore: stored.remindDaysBefore,
      catchUpWindow: stored.catchUpWindow,
      dailyCheckTime: stored.dailyCheckTime,
      timezone: stored.timezone,
      messageTemplate: stored.messageTemplate,
    };

    if (includeSecret) {
      return {
        ...publicView,
        botToken: effectiveToken,
      };
    }
    return publicView;
  }

  async function getAppearanceConfig() {
    const stored = await getSetting('appearance', null);
    return formatAppearanceConfig(stored);
  }

  async function saveAppearanceConfig(patch = {}) {
    const current = await getAppearanceConfig();
    const next = {
      preset: patch.preset !== undefined ? String(patch.preset) : current.preset,
      globalCss: patch.globalCss !== undefined ? String(patch.globalCss) : current.globalCss,
    };
    await setSetting('appearance', next);
    return next;
  }

  async function getFxConfig() {
    const stored = await getSetting('fx', null);
    return normalizeFxConfig(stored);
  }

  async function saveFxConfig(patch = {}) {
    const current = await getFxConfig();
    const next = mergeFxPatch(current, patch);
    await setSetting('fx', next);
    return next;
  }

  async function getSecurityConfig() {
    const stored = await getSetting('security', null);
    return normalizeSecurityConfig(stored);
  }

  async function saveSecurityConfig(patch = {}) {
    const current = await getSecurityConfig();
    const next = mergeSecurityPatch(current, {
      ...patch,
      updatedAt: patch.updatedAt !== undefined ? patch.updatedAt : nowIso(),
    });
    await setSetting('security', next);
    return next;
  }

  async function readStoredTelegramConfig() {
    const stored = await getSetting('telegram', null);
    return normalizeStoredTelegram(stored);
  }

  async function getTelegramConfig(includeSecret = false) {
    const stored = await getSetting('telegram', null);
    return formatTelegramConfig(stored, includeSecret);
  }

  function mergeTelegramPatch(current, patch = {}) {
    let nextBotToken = current.botToken;
    if (patch.botToken !== undefined && patch.botToken !== '__UNCHANGED__') {
      if (patch.botToken === '' || patch.botToken === null) {
        nextBotToken = '';
      } else {
        nextBotToken = String(patch.botToken).trim();
      }
    }

    return {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
      botToken: nextBotToken,
      chatId: patch.chatId !== undefined ? String(patch.chatId ?? '').trim() : current.chatId,
      apiBase:
        patch.apiBase !== undefined
          ? String(patch.apiBase ?? '').trim().replace(/\/+$/, '')
          : current.apiBase,
      remindDaysBefore:
        patch.remindDaysBefore !== undefined
          ? Math.max(0, Math.trunc(Number(patch.remindDaysBefore)))
          : current.remindDaysBefore,
      catchUpWindow:
        patch.catchUpWindow !== undefined ? Boolean(patch.catchUpWindow) : current.catchUpWindow,
      dailyCheckTime:
        patch.dailyCheckTime !== undefined
          ? String(patch.dailyCheckTime).trim()
          : current.dailyCheckTime,
      timezone:
        patch.timezone !== undefined ? String(patch.timezone).trim() : current.timezone,
      messageTemplate:
        patch.messageTemplate !== undefined
          ? String(patch.messageTemplate ?? '')
          : current.messageTemplate,
    };
  }

  async function saveTelegramConfig(patch = {}) {
    const current = await readStoredTelegramConfig();
    const next = mergeTelegramPatch(current, patch);
    await setSetting('telegram', next);
    return getTelegramConfig(false);
  }

  async function listCalendars() {
    const res = await stmt(
      `SELECT c.*,
              COUNT(s.id) AS server_count,
              SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS active_server_count
       FROM calendars c
       LEFT JOIN servers s ON s.calendar_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.created_at ASC`
    ).all();
    return toPlainList(res).map((r) => ({
      ...r,
      server_count: Number(r.server_count || 0),
      active_server_count: Number(r.active_server_count || 0),
    }));
  }

  async function getCalendar(id) {
    const row = await stmt(
      `SELECT c.*,
              COUNT(s.id) AS server_count,
              SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS active_server_count
       FROM calendars c
       LEFT JOIN servers s ON s.calendar_id = c.id
       WHERE c.id = ?
       GROUP BY c.id`,
      [id]
    ).first();
    if (!row) return null;
    return {
      ...row,
      server_count: Number(row.server_count || 0),
      active_server_count: Number(row.active_server_count || 0),
    };
  }

  async function createCalendar(data = {}) {
    const ts = nowIso();
    const id = data.id ? String(data.id).trim() : generateId('cal');
    const name = String(data.name ?? '').trim();
    const description = String(data.description ?? '').trim();
    const color = String(data.color || '#111111').trim();
    const customCss = String(data.custom_css ?? data.customCss ?? '');

    let sortOrder;
    if (data.sort_order !== undefined) {
      sortOrder = Math.trunc(Number(data.sort_order) || 0);
    } else if (data.sortOrder !== undefined) {
      sortOrder = Math.trunc(Number(data.sortOrder) || 0);
    } else {
      const orderRow = await stmt(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM calendars'
      ).first();
      sortOrder = Number(orderRow?.next_order ?? 0);
    }

    await stmt(
      `INSERT INTO calendars (id, name, description, color, custom_css, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, description, color, customCss, sortOrder, ts, ts]
    ).run();

    return getCalendar(id);
  }

  async function updateCalendar(id, patch = {}) {
    const existing = await getCalendar(id);
    if (!existing) return null;

    const ts = nowIso();
    const name = patch.name !== undefined ? String(patch.name).trim() : existing.name;
    const description =
      patch.description !== undefined ? String(patch.description).trim() : existing.description;
    const color = patch.color !== undefined ? String(patch.color).trim() : existing.color;
    const customCss =
      patch.custom_css !== undefined
        ? String(patch.custom_css)
        : patch.customCss !== undefined
          ? String(patch.customCss)
          : existing.custom_css;
    const sortOrder =
      patch.sort_order !== undefined
        ? Math.trunc(Number(patch.sort_order) || 0)
        : patch.sortOrder !== undefined
          ? Math.trunc(Number(patch.sortOrder) || 0)
          : existing.sort_order;

    await stmt(
      `UPDATE calendars
       SET name = ?, description = ?, color = ?, custom_css = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
      [name, description, color, customCss, sortOrder, ts, id]
    ).run();

    return getCalendar(id);
  }

  async function deleteCalendar(id) {
    const results = await d1.batch([
      stmt('DELETE FROM servers WHERE calendar_id = ?', [id]),
      stmt('DELETE FROM calendars WHERE id = ?', [id]),
    ]);
    return { deleted: extractChanges(results[1]) > 0 };
  }

  async function listServers(filters = {}) {
    const where = [];
    const params = [];

    const calId = filters.calendarId ?? filters.calendar_id;
    if (calId && calId !== 'all') {
      where.push('calendar_id = ?');
      params.push(String(calId));
    }

    if (filters.status && filters.status !== 'all') {
      where.push('status = ?');
      params.push(String(filters.status));
    }

    if (filters.search && String(filters.search).trim()) {
      const q = `%${String(filters.search).trim()}%`;
      where.push('(name LIKE ? OR provider LIKE ? OR region LIKE ? OR ip LIKE ? OR notes LIKE ?)');
      params.push(q, q, q, q, q);
    }

    const sql = `SELECT * FROM servers${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY next_renewal_date ASC, name ASC`;
    const res = await stmt(sql, params).all();
    return toPlainList(res);
  }

  async function getServer(id) {
    const row = await stmt('SELECT * FROM servers WHERE id = ?', [id]).first();
    return toPlain(row);
  }

  async function createServer(data = {}) {
    const ts = nowIso();
    const id = data.id ? String(data.id).trim() : generateId('srv');
    const normalized = normalizeServerInput(data, null);

    await stmt(
      `INSERT INTO servers (
        id, calendar_id, name, provider, region, ip, amount, currency,
        billing_cycle, custom_interval, next_renewal_date, auto_renew,
        status, remind_enabled, remind_days_override, renewal_url, notes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        normalized.calendar_id,
        normalized.name,
        normalized.provider,
        normalized.region,
        normalized.ip,
        normalized.amount,
        normalized.currency,
        normalized.billing_cycle,
        normalized.custom_interval,
        normalized.next_renewal_date,
        normalized.auto_renew,
        normalized.status,
        normalized.remind_enabled,
        normalized.remind_days_override,
        normalized.renewal_url,
        normalized.notes,
        ts,
        ts,
      ]
    ).run();

    return getServer(id);
  }

  async function updateServer(id, patch = {}) {
    const existing = await getServer(id);
    if (!existing) return null;

    const ts = nowIso();
    const normalized = normalizeServerInput(patch, existing);

    await stmt(
      `UPDATE servers SET
        calendar_id = ?, name = ?, provider = ?, region = ?, ip = ?,
        amount = ?, currency = ?, billing_cycle = ?, custom_interval = ?,
        next_renewal_date = ?, auto_renew = ?, status = ?, remind_enabled = ?,
        remind_days_override = ?, renewal_url = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        normalized.calendar_id,
        normalized.name,
        normalized.provider,
        normalized.region,
        normalized.ip,
        normalized.amount,
        normalized.currency,
        normalized.billing_cycle,
        normalized.custom_interval,
        normalized.next_renewal_date,
        normalized.auto_renew,
        normalized.status,
        normalized.remind_enabled,
        normalized.remind_days_override,
        normalized.renewal_url,
        normalized.notes,
        ts,
        id,
      ]
    ).run();

    return getServer(id);
  }

  async function deleteServer(id) {
    const res = await stmt('DELETE FROM servers WHERE id = ?', [id]).run();
    return { deleted: extractChanges(res) > 0 };
  }

  async function hasSentNotification(serverId, targetRenewalDate, remindDaysBefore) {
    const row = await stmt(
      `SELECT 1 AS hit FROM notification_logs
       WHERE server_id = ? AND target_renewal_date = ? AND remind_days_before = ? AND status = 'sent'
       LIMIT 1`,
      [String(serverId), String(targetRenewalDate), Math.trunc(Number(remindDaysBefore))]
    ).first();
    return Boolean(row);
  }

  async function insertNotificationLog(entry = {}) {
    const normalized = {
      server_id: String(entry.server_id ?? ''),
      server_name: String(entry.server_name ?? ''),
      calendar_name: String(entry.calendar_name ?? ''),
      target_renewal_date: String(entry.target_renewal_date ?? ''),
      remind_days_before: Math.trunc(Number(entry.remind_days_before ?? 2)),
      channel: String(entry.channel || 'telegram'),
      status: String(entry.status || 'sent'),
      message_preview: String(entry.message_preview ?? ''),
      error_message: String(entry.error_message ?? ''),
      sent_at: String(entry.sent_at || nowIso()),
    };

    try {
      const res = await stmt(
        `INSERT INTO notification_logs (
          server_id, server_name, calendar_name, target_renewal_date,
          remind_days_before, channel, status, message_preview,
          error_message, sent_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          normalized.server_id,
          normalized.server_name,
          normalized.calendar_name,
          normalized.target_renewal_date,
          normalized.remind_days_before,
          normalized.channel,
          normalized.status,
          normalized.message_preview,
          normalized.error_message,
          normalized.sent_at,
        ]
      ).run();
      const insertedId = extractLastRowId(res);
      if (insertedId && insertedId > 0 && insertedId % 50 === 0) {
        await stmt(
          `DELETE FROM notification_logs
           WHERE status != 'sent'
             AND id NOT IN (SELECT id FROM notification_logs ORDER BY id DESC LIMIT 500)`
        ).run();
      }
      return {
        id: insertedId,
        duplicate: false,
        ...normalized,
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return {
          id: null,
          duplicate: true,
          ...normalized,
        };
      }
      throw err;
    }
  }

  async function listNotificationLogs(limit = 50) {
    const safeLimit = Math.min(500, Math.max(1, Math.trunc(Number(limit) || 50)));
    const res = await stmt('SELECT * FROM notification_logs ORDER BY id DESC LIMIT ?', [
      safeLimit,
    ]).all();
    return toPlainList(res);
  }

  async function seedIfEmpty(todayStr) {
    const initialized = await getSetting('app_initialized', false);
    const calCountRow = await stmt('SELECT COUNT(*) AS count FROM calendars').first();
    const calCount = Number(calCountRow?.count ?? 0);

    if (initialized === true || calCount > 0) {
      if (initialized !== true) {
        await setSetting('app_initialized', true);
      }
      const srvCountRow = await stmt('SELECT COUNT(*) AS count FROM servers').first();
      return {
        seeded: false,
        calendars: calCount,
        servers: Number(srvCountRow?.count ?? 0),
      };
    }

    const { calendars, servers } = buildSeedData(todayStr);
    const ts = nowIso();
    const batchStmts = [];

    for (const cal of calendars) {
      batchStmts.push(
        stmt(
          `INSERT OR IGNORE INTO calendars (id, name, description, color, custom_css, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [cal.id, cal.name, cal.description, cal.color, cal.custom_css, cal.sort_order, ts, ts]
        )
      );
    }

    for (const srv of servers) {
      batchStmts.push(
        stmt(
          `INSERT OR IGNORE INTO servers (
            id, calendar_id, name, provider, region, ip, amount, currency,
            billing_cycle, custom_interval, next_renewal_date, auto_renew,
            status, remind_enabled, remind_days_override, renewal_url, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            srv.id,
            srv.calendar_id,
            srv.name,
            srv.provider,
            srv.region,
            srv.ip,
            srv.amount,
            srv.currency,
            srv.billing_cycle,
            srv.custom_interval,
            srv.next_renewal_date,
            srv.auto_renew,
            srv.status,
            srv.remind_enabled,
            srv.remind_days_override,
            srv.renewal_url,
            srv.notes,
            ts,
            ts,
          ]
        )
      );
    }

    const existingAppearance = await getSetting('appearance', null);
    if (!existingAppearance) {
      batchStmts.push(buildSetSettingStmt('appearance', { ...DEFAULT_APPEARANCE_CONFIG }, ts));
    }
    const existingFx = await getSetting('fx', null);
    if (!existingFx) {
      batchStmts.push(buildSetSettingStmt('fx', normalizeFxConfig(null), ts));
    }
    const existingTelegram = await getSetting('telegram', null);
    if (!existingTelegram) {
      batchStmts.push(
        buildSetSettingStmt('telegram', { ...DEFAULT_TELEGRAM_CONFIG, apiBase: '' }, ts)
      );
    }

    batchStmts.push(buildSetSettingStmt('app_initialized', true, ts));

    await d1.batch(batchStmts);
    return { seeded: true, calendars: calendars.length, servers: servers.length };
  }

  async function resetDemo(todayStr) {
    await d1.batch([
      stmt('DELETE FROM servers'),
      stmt('DELETE FROM calendars'),
      stmt('DELETE FROM notification_logs'),
      stmt('DELETE FROM settings WHERE key = ?', ['app_initialized']),
    ]);
    return seedIfEmpty(todayStr);
  }

  async function clearAllData() {
    const ts = nowIso();
    await d1.batch([
      stmt('DELETE FROM servers'),
      stmt('DELETE FROM calendars'),
      stmt('DELETE FROM notification_logs'),
      buildSetSettingStmt('app_initialized', true, ts),
    ]);
    return { cleared: true, calendars: 0, servers: 0 };
  }

  async function getBootstrapSnapshot() {
    const [settingsRes, calendarsRes, serversRes] = await d1.batch([
      stmt(
        "SELECT key, value FROM settings WHERE key IN ('security', 'telegram', 'fx', 'appearance')"
      ),
      stmt('SELECT * FROM calendars ORDER BY sort_order ASC, created_at ASC'),
      stmt('SELECT * FROM servers ORDER BY next_renewal_date ASC, name ASC'),
    ]);

    const settingsMap = Object.create(null);
    for (const row of toPlainList(settingsRes)) {
      settingsMap[row.key] = parseSettingValue(row.value, null);
    }

    const rawCalendars = toPlainList(calendarsRes);
    const servers = toPlainList(serversRes);

    const totalByCal = new Map();
    const activeByCal = new Map();
    for (const srv of servers) {
      totalByCal.set(srv.calendar_id, (totalByCal.get(srv.calendar_id) || 0) + 1);
      if (srv.status === 'active') {
        activeByCal.set(srv.calendar_id, (activeByCal.get(srv.calendar_id) || 0) + 1);
      }
    }

    const calendars = rawCalendars.map((c) => ({
      ...c,
      server_count: totalByCal.get(c.id) || 0,
      active_server_count: activeByCal.get(c.id) || 0,
    }));

    return {
      calendars,
      servers,
      security: normalizeSecurityConfig(settingsMap.security),
      fx: normalizeFxConfig(settingsMap.fx),
      appearance: formatAppearanceConfig(settingsMap.appearance),
      telegram: formatTelegramConfig(settingsMap.telegram, false),
    };
  }

  async function batchUpdateServerRenewalDates(updates = []) {
    if (!Array.isArray(updates) || updates.length === 0) return 0;
    const ts = nowIso();
    const batchStmts = updates.map((item) =>
      stmt('UPDATE servers SET next_renewal_date = ?, updated_at = ? WHERE id = ?', [
        item.nextDate,
        ts,
        item.id,
      ])
    );
    await d1.batch(batchStmts);
    return updates.length;
  }

  async function ensureInitialized() {
    if (initializedD1.has(d1)) return;

    // Fast path: avoid DDL write-lock round trip when schema & defaults are already initialized.
    try {
      const initialized = await getSetting('app_initialized', false);
      if (initialized === true) {
        initializedD1.add(d1);
        return;
      }
    } catch {
      // Schema not created yet; fall through to idempotent initialization
    }

    await d1.batch(SCHEMA_STATEMENTS.map((sql) => d1.prepare(sql)));
    const existingRows = toPlainList(
      await stmt(
        "SELECT key, value FROM settings WHERE key IN ('app_initialized', 'appearance', 'fx', 'telegram')"
      ).all()
    );
    const existingMap = Object.create(null);
    for (const row of existingRows) {
      existingMap[row.key] = parseSettingValue(row.value, null);
    }

    if (existingMap.app_initialized !== true) {
      const ts = nowIso();
      const batchStmts = [];
      if (!existingMap.appearance) {
        batchStmts.push(buildSetSettingStmt('appearance', { ...DEFAULT_APPEARANCE_CONFIG }, ts));
      }
      if (!existingMap.fx) {
        batchStmts.push(buildSetSettingStmt('fx', normalizeFxConfig(null), ts));
      }
      if (!existingMap.telegram) {
        batchStmts.push(
          buildSetSettingStmt('telegram', { ...DEFAULT_TELEGRAM_CONFIG, apiBase: '' }, ts)
        );
      }
      batchStmts.push(buildSetSettingStmt('app_initialized', true, ts));
      await d1.batch(batchStmts);
    }
    initializedD1.add(d1);
  }

  async function exportAll() {
    const [calRes, servers, appearance, fx, telegram] = await Promise.all([
      stmt('SELECT * FROM calendars ORDER BY sort_order ASC, created_at ASC').all(),
      listServers(),
      getAppearanceConfig(),
      getFxConfig(),
      getTelegramConfig(false),
    ]);

    return {
      version: 1,
      exportedAt: nowIso(),
      calendars: toPlainList(calRes),
      servers,
      settings: {
        appearance,
        fx,
        telegram,
      },
    };
  }

  async function importAll(payload, mode = 'merge') {
    const normalizedMode = mode === 'replace' ? 'replace' : 'merge';
    const data =
      payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object'
        ? payload.data
        : payload;

    if (!data || typeof data !== 'object') {
      throw new Error('Invalid import payload');
    }

    const calendars = Array.isArray(data.calendars) ? data.calendars : [];
    const servers = Array.isArray(data.servers) ? data.servers : [];

    const validCalendarIds = new Set();
    if (normalizedMode === 'merge') {
      const existingCalRes = await stmt('SELECT id FROM calendars').all();
      for (const row of toPlainList(existingCalRes)) {
        validCalendarIds.add(row.id);
      }
    }

    const ts = nowIso();
    const batchStmts = [];

    if (normalizedMode === 'replace') {
      batchStmts.push(stmt('DELETE FROM servers'));
      batchStmts.push(stmt('DELETE FROM calendars'));
    }

    let calendarsImported = 0;
    for (const cal of calendars) {
      if (!cal || typeof cal !== 'object' || !String(cal.name || '').trim()) continue;
      const id = cal.id ? String(cal.id).trim() : generateId('cal');
      validCalendarIds.add(id);
      batchStmts.push(
        stmt(
          `INSERT INTO calendars (id, name, description, color, custom_css, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             color = excluded.color,
             custom_css = excluded.custom_css,
             sort_order = excluded.sort_order,
             updated_at = excluded.updated_at`,
          [
            id,
            String(cal.name).trim(),
            String(cal.description ?? '').trim(),
            String(cal.color || '#111111').trim(),
            String(cal.custom_css ?? cal.customCss ?? ''),
            Math.trunc(Number(cal.sort_order ?? cal.sortOrder ?? calendarsImported) || 0),
            String(cal.created_at || ts),
            ts,
          ]
        )
      );
      calendarsImported += 1;
    }

    let serversImported = 0;
    for (const srv of servers) {
      if (!srv || typeof srv !== 'object') continue;
      const norm = normalizeServerInput(srv, null);
      if (!norm.name || !norm.calendar_id || !norm.next_renewal_date) continue;
      if (!validCalendarIds.has(norm.calendar_id)) {
        throw new Error(`Calendar not found for server "${norm.name}": ${norm.calendar_id}`);
      }
      const id = srv.id ? String(srv.id).trim() : generateId('srv');
      batchStmts.push(
        stmt(
          `INSERT INTO servers (
            id, calendar_id, name, provider, region, ip, amount, currency,
            billing_cycle, custom_interval, next_renewal_date, auto_renew,
            status, remind_enabled, remind_days_override, renewal_url, notes,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            calendar_id = excluded.calendar_id,
            name = excluded.name,
            provider = excluded.provider,
            region = excluded.region,
            ip = excluded.ip,
            amount = excluded.amount,
            currency = excluded.currency,
            billing_cycle = excluded.billing_cycle,
            custom_interval = excluded.custom_interval,
            next_renewal_date = excluded.next_renewal_date,
            auto_renew = excluded.auto_renew,
            status = excluded.status,
            remind_enabled = excluded.remind_enabled,
            remind_days_override = excluded.remind_days_override,
            renewal_url = excluded.renewal_url,
            notes = excluded.notes,
            updated_at = excluded.updated_at`,
          [
            id,
            norm.calendar_id,
            norm.name,
            norm.provider,
            norm.region,
            norm.ip,
            Number.isFinite(norm.amount) ? norm.amount : 0,
            norm.currency,
            norm.billing_cycle,
            norm.custom_interval,
            norm.next_renewal_date,
            norm.auto_renew,
            norm.status,
            norm.remind_enabled,
            norm.remind_days_override,
            norm.renewal_url,
            norm.notes,
            String(srv.created_at || ts),
            ts,
          ]
        )
      );
      serversImported += 1;
    }

    if (data.settings && typeof data.settings === 'object') {
      if (data.settings.appearance && typeof data.settings.appearance === 'object') {
        const curApp = await getAppearanceConfig();
        const nextApp = {
          preset:
            data.settings.appearance.preset !== undefined
              ? String(data.settings.appearance.preset)
              : curApp.preset,
          globalCss:
            data.settings.appearance.globalCss !== undefined
              ? String(data.settings.appearance.globalCss)
              : curApp.globalCss,
        };
        batchStmts.push(buildSetSettingStmt('appearance', nextApp, ts));
      }

      if (data.settings.fx && typeof data.settings.fx === 'object') {
        const curFx = await getFxConfig();
        const nextFx = mergeFxPatch(curFx, data.settings.fx);
        batchStmts.push(buildSetSettingStmt('fx', nextFx, ts));
      }

      if (data.settings.telegram && typeof data.settings.telegram === 'object') {
        const curTg = await readStoredTelegramConfig();
        const tgPatch = { ...data.settings.telegram };
        if (tgPatch.botToken === undefined || tgPatch.botToken === '') {
          tgPatch.botToken = '__UNCHANGED__';
        }
        const nextTg = mergeTelegramPatch(curTg, tgPatch);
        batchStmts.push(buildSetSettingStmt('telegram', nextTg, ts));
      }
    }

    batchStmts.push(buildSetSettingStmt('app_initialized', true, ts));

    if (batchStmts.length > 0) {
      await d1.batch(batchStmts);
    }

    return {
      mode: normalizedMode,
      calendarsImported,
      serversImported,
    };
  }

  async function close() {
    // D1 connections are managed by the Cloudflare Workers runtime.
  }

  return {
    raw: d1,
    close,
    ensureInitialized,
    getBootstrapSnapshot,
    batchUpdateServerRenewalDates,
    seedIfEmpty,
    resetDemo,
    clearAllData,
    listCalendars,
    getCalendar,
    createCalendar,
    updateCalendar,
    deleteCalendar,
    listServers,
    getServer,
    createServer,
    updateServer,
    deleteServer,
    getSetting,
    setSetting,
    getTelegramConfig,
    saveTelegramConfig,
    getAppearanceConfig,
    saveAppearanceConfig,
    getFxConfig,
    saveFxConfig,
    getSecurityConfig,
    saveSecurityConfig,
    hasSentNotification,
    insertNotificationLog,
    listNotificationLogs,
    exportAll,
    importAll,
  };
}
