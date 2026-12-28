import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_FX_CONFIG,
  DEFAULT_SECURITY_CONFIG,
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

export {
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_FX_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_TELEGRAM_CONFIG,
  maskBotToken,
};

function toPlain(row) {
  return row ? { ...row } : null;
}

function toPlainList(rows) {
  return rows.map((row) => ({ ...row }));
}

function nowIso() {
  return new Date().toISOString();
}

export function createDb(dbPath = process.env.DB_PATH || './data/renewals.db') {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const resolved = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA foreign_keys = ON;');
  if (!isMemory) {
    raw.exec('PRAGMA journal_mode = WAL;');
  }

  raw.exec(SCHEMA_STATEMENTS.join('\n'));

  function getSetting(key, fallback = null) {
    const row = raw.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  }

  function setSetting(key, value) {
    const ts = nowIso();
    const serialized = JSON.stringify(value);
    raw
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, serialized, ts);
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
    const effectiveToken = stored.botToken || (process.env.TG_BOT_TOKEN || '').trim();
    const effectiveChatId = stored.chatId || (process.env.TG_CHAT_ID || '').trim();
    const effectiveApiBase = normalizeApiBase(
      stored.apiBase || process.env.TG_API_BASE || DEFAULT_TELEGRAM_CONFIG.apiBase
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

  function getAppearanceConfig() {
    return formatAppearanceConfig(getSetting('appearance', null));
  }

  function saveAppearanceConfig(patch = {}) {
    const current = getAppearanceConfig();
    const next = {
      preset: patch.preset !== undefined ? String(patch.preset) : current.preset,
      globalCss: patch.globalCss !== undefined ? String(patch.globalCss) : current.globalCss,
    };
    setSetting('appearance', next);
    return next;
  }

  function getFxConfig() {
    const stored = getSetting('fx', null);
    return normalizeFxConfig(stored);
  }

  function saveFxConfig(patch = {}) {
    const current = getFxConfig();
    const next = mergeFxPatch(current, patch);
    setSetting('fx', next);
    return next;
  }

  function getSecurityConfig() {
    const stored = getSetting('security', null);
    return normalizeSecurityConfig(stored);
  }

  function saveSecurityConfig(patch = {}) {
    const current = getSecurityConfig();
    const next = mergeSecurityPatch(current, {
      ...patch,
      updatedAt: patch.updatedAt !== undefined ? patch.updatedAt : nowIso(),
    });
    setSetting('security', next);
    return next;
  }

  function readStoredTelegramConfig() {
    return normalizeStoredTelegram(getSetting('telegram', null));
  }

  function getTelegramConfig(includeSecret = false) {
    return formatTelegramConfig(getSetting('telegram', null), includeSecret);
  }

  function saveTelegramConfig(patch = {}) {
    const current = readStoredTelegramConfig();
    let nextBotToken = current.botToken;
    if (patch.botToken !== undefined && patch.botToken !== '__UNCHANGED__') {
      if (patch.botToken === '' || patch.botToken === null) {
        nextBotToken = '';
      } else {
        nextBotToken = String(patch.botToken).trim();
      }
    }

    const next = {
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

    setSetting('telegram', next);
    return getTelegramConfig(false);
  }

  function getBootstrapSnapshot() {
    const settingRows = raw
      .prepare(
        "SELECT key, value FROM settings WHERE key IN ('security', 'telegram', 'fx', 'appearance')"
      )
      .all();
    const settingsMap = Object.create(null);
    for (const row of settingRows) {
      settingsMap[row.key] = parseSettingValue(row.value, null);
    }

    const rawCalendars = toPlainList(
      raw.prepare('SELECT * FROM calendars ORDER BY sort_order ASC, created_at ASC').all()
    );
    const servers = toPlainList(
      raw.prepare('SELECT * FROM servers ORDER BY next_renewal_date ASC, name ASC').all()
    );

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

  function batchUpdateServerRenewalDates(updates = []) {
    if (!Array.isArray(updates) || updates.length === 0) return 0;
    const ts = nowIso();
    const updateStmt = raw.prepare(
      'UPDATE servers SET next_renewal_date = ?, updated_at = ? WHERE id = ?'
    );
    raw.exec('BEGIN IMMEDIATE');
    try {
      for (const item of updates) {
        updateStmt.run(item.nextDate, ts, item.id);
      }
      raw.exec('COMMIT');
      return updates.length;
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }

  function listCalendars() {
    const rows = raw
      .prepare(
        `SELECT c.*,
                COUNT(s.id) AS server_count,
                SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS active_server_count
         FROM calendars c
         LEFT JOIN servers s ON s.calendar_id = c.id
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.created_at ASC`
      )
      .all();
    return rows.map((r) => ({
      ...r,
      server_count: Number(r.server_count || 0),
      active_server_count: Number(r.active_server_count || 0),
    }));
  }

  function getCalendar(id) {
    const row = raw
      .prepare(
        `SELECT c.*,
                COUNT(s.id) AS server_count,
                SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS active_server_count
         FROM calendars c
         LEFT JOIN servers s ON s.calendar_id = c.id
         WHERE c.id = ?
         GROUP BY c.id`
      )
      .get(id);
    if (!row) return null;
    return {
      ...row,
      server_count: Number(row.server_count || 0),
      active_server_count: Number(row.active_server_count || 0),
    };
  }

  function createCalendar(data = {}) {
    const ts = nowIso();
    const id = data.id ? String(data.id).trim() : generateId('cal');
    const name = String(data.name ?? '').trim();
    const description = String(data.description ?? '').trim();
    const color = String(data.color || '#111111').trim();
    const customCss = String(data.custom_css ?? data.customCss ?? '');
    const sortOrder =
      data.sort_order !== undefined
        ? Math.trunc(Number(data.sort_order) || 0)
        : data.sortOrder !== undefined
          ? Math.trunc(Number(data.sortOrder) || 0)
          : Number(
              raw
                .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM calendars')
                .get().next_order
            );

    raw
      .prepare(
        `INSERT INTO calendars (id, name, description, color, custom_css, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, name, description, color, customCss, sortOrder, ts, ts);

    return getCalendar(id);
  }

  function updateCalendar(id, patch = {}) {
    const existing = getCalendar(id);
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

    raw
      .prepare(
        `UPDATE calendars
         SET name = ?, description = ?, color = ?, custom_css = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(name, description, color, customCss, sortOrder, ts, id);

    return getCalendar(id);
  }

  function deleteCalendar(id) {
    const res = raw.prepare('DELETE FROM calendars WHERE id = ?').run(id);
    return { deleted: Number(res.changes) > 0 };
  }

  function listServers(filters = {}) {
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
    return toPlainList(raw.prepare(sql).all(...params));
  }

  function getServer(id) {
    return toPlain(raw.prepare('SELECT * FROM servers WHERE id = ?').get(id));
  }

  function createServer(data = {}) {
    const ts = nowIso();
    const id = data.id ? String(data.id).trim() : generateId('srv');
    const normalized = normalizeServerInput(data, null);

    raw
      .prepare(
        `INSERT INTO servers (
          id, calendar_id, name, provider, region, ip, amount, currency,
          billing_cycle, custom_interval, next_renewal_date, auto_renew,
          status, remind_enabled, remind_days_override, renewal_url, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        ts
      );

    return getServer(id);
  }

  function updateServer(id, patch = {}) {
    const existing = getServer(id);
    if (!existing) return null;

    const ts = nowIso();
    const normalized = normalizeServerInput(patch, existing);

    raw
      .prepare(
        `UPDATE servers SET
          calendar_id = ?, name = ?, provider = ?, region = ?, ip = ?,
          amount = ?, currency = ?, billing_cycle = ?, custom_interval = ?,
          next_renewal_date = ?, auto_renew = ?, status = ?, remind_enabled = ?,
          remind_days_override = ?, renewal_url = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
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
        id
      );

    return getServer(id);
  }

  function deleteServer(id) {
    const res = raw.prepare('DELETE FROM servers WHERE id = ?').run(id);
    return { deleted: Number(res.changes) > 0 };
  }

  function hasSentNotification(serverId, targetRenewalDate, remindDaysBefore) {
    const row = raw
      .prepare(
        `SELECT 1 AS hit FROM notification_logs
         WHERE server_id = ? AND target_renewal_date = ? AND remind_days_before = ? AND status = 'sent'
         LIMIT 1`
      )
      .get(String(serverId), String(targetRenewalDate), Math.trunc(Number(remindDaysBefore)));
    return Boolean(row);
  }

  function insertNotificationLog(entry = {}) {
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
      const res = raw
        .prepare(
          `INSERT INTO notification_logs (
            server_id, server_name, calendar_name, target_renewal_date,
            remind_days_before, channel, status, message_preview,
            error_message, sent_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          normalized.server_id,
          normalized.server_name,
          normalized.calendar_name,
          normalized.target_renewal_date,
          normalized.remind_days_before,
          normalized.channel,
          normalized.status,
          normalized.message_preview,
          normalized.error_message,
          normalized.sent_at
        );
      const insertedId = Number(res.lastInsertRowid);
      if (insertedId > 0 && insertedId % 50 === 0) {
        raw
          .prepare(
            `DELETE FROM notification_logs
             WHERE status != 'sent'
               AND id NOT IN (SELECT id FROM notification_logs ORDER BY id DESC LIMIT 500)`
          )
          .run();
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

  function listNotificationLogs(limit = 50) {
    const safeLimit = Math.min(500, Math.max(1, Math.trunc(Number(limit) || 50)));
    return toPlainList(
      raw.prepare('SELECT * FROM notification_logs ORDER BY id DESC LIMIT ?').all(safeLimit)
    );
  }

  function seedIfEmpty(todayStr) {
    const initialized = getSetting('app_initialized', false);
    const calCount = Number(raw.prepare('SELECT COUNT(*) AS count FROM calendars').get().count);
    if (initialized === true || calCount > 0) {
      if (initialized !== true) {
        setSetting('app_initialized', true);
      }
      return {
        seeded: false,
        calendars: calCount,
        servers: Number(raw.prepare('SELECT COUNT(*) AS count FROM servers').get().count),
      };
    }

    const { calendars, servers } = buildSeedData(todayStr);

    raw.exec('BEGIN IMMEDIATE');
    try {
      for (const cal of calendars) {
        createCalendar(cal);
      }
      for (const srv of servers) {
        createServer(srv);
      }

      if (!getSetting('appearance', null)) {
        setSetting('appearance', { ...DEFAULT_APPEARANCE_CONFIG });
      }
      if (!getSetting('fx', null)) {
        setSetting('fx', normalizeFxConfig(null));
      }
      if (!getSetting('telegram', null)) {
        setSetting('telegram', { ...DEFAULT_TELEGRAM_CONFIG, apiBase: '' });
      }
      setSetting('app_initialized', true);

      raw.exec('COMMIT');
      return { seeded: true, calendars: calendars.length, servers: servers.length };
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }

  function ensureInitialized() {
    if (!getSetting('appearance', null)) {
      setSetting('appearance', { ...DEFAULT_APPEARANCE_CONFIG });
    }
    if (!getSetting('fx', null)) {
      setSetting('fx', normalizeFxConfig(null));
    }
    if (!getSetting('telegram', null)) {
      setSetting('telegram', { ...DEFAULT_TELEGRAM_CONFIG, apiBase: '' });
    }
    if (getSetting('app_initialized', false) !== true) {
      setSetting('app_initialized', true);
    }
    return {
      seeded: false,
      calendars: Number(raw.prepare('SELECT COUNT(*) AS count FROM calendars').get().count),
      servers: Number(raw.prepare('SELECT COUNT(*) AS count FROM servers').get().count),
    };
  }

  function clearAllData() {
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.exec('DELETE FROM servers;');
      raw.exec('DELETE FROM calendars;');
      raw.exec('DELETE FROM notification_logs;');
      setSetting('app_initialized', true);
      raw.exec('COMMIT');
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
    return { cleared: true, calendars: 0, servers: 0 };
  }

  function resetDemo(todayStr) {
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.exec('DELETE FROM servers;');
      raw.exec('DELETE FROM calendars;');
      raw.exec('DELETE FROM notification_logs;');
      raw.prepare('DELETE FROM settings WHERE key = ?').run('app_initialized');
      raw.exec('COMMIT');
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
    return seedIfEmpty(todayStr);
  }

  function exportAll() {
    const calendars = toPlainList(
      raw.prepare('SELECT * FROM calendars ORDER BY sort_order ASC, created_at ASC').all()
    );
    const servers = listServers();
    return {
      version: 1,
      exportedAt: nowIso(),
      calendars,
      servers,
      settings: {
        appearance: getAppearanceConfig(),
        fx: getFxConfig(),
        telegram: getTelegramConfig(false),
      },
    };
  }

  function importAll(payload, mode = 'merge') {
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

    raw.exec('BEGIN IMMEDIATE');
    try {
      if (normalizedMode === 'replace') {
        raw.exec('DELETE FROM servers;');
        raw.exec('DELETE FROM calendars;');
      }

      const ts = nowIso();
      let calendarsImported = 0;
      const upsertCal = raw.prepare(
        `INSERT INTO calendars (id, name, description, color, custom_css, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           color = excluded.color,
           custom_css = excluded.custom_css,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at`
      );

      for (const cal of calendars) {
        if (!cal || typeof cal !== 'object' || !String(cal.name || '').trim()) continue;
        const id = cal.id ? String(cal.id).trim() : generateId('cal');
        upsertCal.run(
          id,
          String(cal.name).trim(),
          String(cal.description ?? '').trim(),
          String(cal.color || '#111111').trim(),
          String(cal.custom_css ?? cal.customCss ?? ''),
          Math.trunc(Number(cal.sort_order ?? cal.sortOrder ?? calendarsImported) || 0),
          String(cal.created_at || ts),
          ts
        );
        calendarsImported += 1;
      }

      let serversImported = 0;
      const upsertSrv = raw.prepare(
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
          updated_at = excluded.updated_at`
      );

      for (const srv of servers) {
        if (!srv || typeof srv !== 'object') continue;
        const norm = normalizeServerInput(srv, null);
        if (!norm.name || !norm.calendar_id || !norm.next_renewal_date) continue;
        if (!getCalendar(norm.calendar_id)) {
          throw new Error(`Calendar not found for server "${norm.name}": ${norm.calendar_id}`);
        }
        const id = srv.id ? String(srv.id).trim() : generateId('srv');
        upsertSrv.run(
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
          ts
        );
        serversImported += 1;
      }

      if (data.settings && typeof data.settings === 'object') {
        if (data.settings.appearance && typeof data.settings.appearance === 'object') {
          saveAppearanceConfig(data.settings.appearance);
        }
        if (data.settings.fx && typeof data.settings.fx === 'object') {
          saveFxConfig(data.settings.fx);
        }
        if (data.settings.telegram && typeof data.settings.telegram === 'object') {
          const tgPatch = { ...data.settings.telegram };
          if (tgPatch.botToken === undefined || tgPatch.botToken === '') {
            tgPatch.botToken = '__UNCHANGED__';
          }
          saveTelegramConfig(tgPatch);
        }
      }

      setSetting('app_initialized', true);

      raw.exec('COMMIT');
      return {
        mode: normalizedMode,
        calendarsImported,
        serversImported,
      };
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }

  function close() {
    raw.close();
  }

  return {
    raw,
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
