import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import worker from '../src/worker.js';
import { createD1Db } from '../src/db-d1.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Strip JSONC comments and trailing commas cleanly while preserving string literals.
 */
function parseJsonc(source) {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas before } or ]
  const cleaned = out.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(cleaned);
}

/**
 * Faithful Cloudflare D1 shim backed by built-in node:sqlite (DatabaseSync).
 */
function createD1Shim() {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');

  function isReadQuery(sql) {
    return /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
  }

  function makeStatement(sql, params = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...values) {
        return makeStatement(sql, values);
      },
      async all() {
        const stmt = raw.prepare(sql);
        const rows = stmt.all(...params).map((r) => ({ ...r }));
        return {
          success: true,
          results: rows,
          meta: { changes: 0, last_row_id: 0 },
        };
      },
      async first(colName) {
        const stmt = raw.prepare(sql);
        const row = stmt.get(...params);
        if (!row) return null;
        if (colName !== undefined) {
          return Object.prototype.hasOwnProperty.call(row, colName) ? row[colName] : null;
        }
        return { ...row };
      },
      async run() {
        const stmt = raw.prepare(sql);
        const info = stmt.run(...params);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
      async raw() {
        const stmt = raw.prepare(sql);
        return stmt.all(...params).map((r) => Object.values(r));
      },
    };
  }

  return {
    raw,
    prepare(sql) {
      return makeStatement(sql, []);
    },
    async batch(statements) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const s of statements) {
          if (isReadQuery(s._sql)) {
            results.push(await s.all());
          } else {
            results.push(await s.run());
          }
        }
        raw.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          raw.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    async exec(sql) {
      const start = Date.now();
      raw.exec(sql);
      return { count: 1, duration: Date.now() - start };
    },
    close() {
      raw.close();
    },
  };
}

function createMockCtx() {
  const promises = [];
  return {
    promises,
    waitUntil(p) {
      promises.push(Promise.resolve(p));
    },
    passThroughOnException() {},
  };
}

function createMockAssets() {
  const requests = [];
  return {
    requests,
    async fetch(request) {
      requests.push(request.url);
      const url = new URL(request.url);
      if (url.pathname === '/' || url.pathname === '/index.html') {
        return new Response('<!doctype html><html><body>Swiss Calendar Asset</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('/* static asset */', {
        status: 200,
        headers: { 'content-type': 'text/css; charset=utf-8' },
      });
    },
  };
}

function extractCookiePair(response) {
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  assert.ok(setCookies.length >= 1, 'expected Set-Cookie header');
  const first = setCookies[0];
  return {
    raw: first,
    pair: first.split(';')[0],
  };
}

describe('Cloudflare Workers configuration & bundle portability', () => {
  it('wrangler.jsonc is valid JSONC with required Free Plan / Deploy Button settings', () => {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'wrangler.jsonc'), 'utf8');
    const cfg = parseJsonc(raw);

    assert.equal(cfg.main, 'src/worker.js');
    assert.match(String(cfg.compatibility_date || ''), /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(
      Array.isArray(cfg.compatibility_flags) && cfg.compatibility_flags.includes('nodejs_compat'),
      'compatibility_flags must include nodejs_compat',
    );

    assert.equal(cfg.assets?.directory, './public');
    assert.equal(cfg.assets?.binding, 'ASSETS');
    assert.ok(
      Array.isArray(cfg.assets?.run_worker_first) && cfg.assets.run_worker_first.includes('/api/*'),
      'assets.run_worker_first must include /api/*',
    );

    assert.ok(Array.isArray(cfg.d1_databases) && cfg.d1_databases.length >= 1);
    const dbCfg = cfg.d1_databases[0];
    assert.equal(dbCfg.binding, 'DB');
    assert.ok(dbCfg.database_name, 'd1 database_name must be set');
    assert.equal(dbCfg.migrations_dir, 'migrations');
    assert.equal(
      dbCfg.database_id,
      undefined,
      'database_id must be omitted in wrangler.jsonc for Deploy to Cloudflare one-click provisioning',
    );

    assert.ok(
      Array.isArray(cfg.triggers?.crons) && cfg.triggers.crons.includes('*/15 * * * *'),
      'triggers.crons must include */15 * * * *',
    );

    assert.equal(cfg.observability?.enabled, true);
    assert.equal(cfg.observability?.logs?.enabled, true);
    assert.equal(cfg.observability?.traces?.enabled, true);
  });

  it('.dev.vars.example keeps all optional secrets commented out for Deploy Button ergonomics', () => {
    const text = fs.readFileSync(path.join(ROOT_DIR, '.dev.vars.example'), 'utf8');
    const nonCommentLines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));

    assert.deepEqual(
      nonCommentLines,
      [],
      'All lines in .dev.vars.example must be commented out so Cloudflare Deploy Button does not require them',
    );
    assert.match(text, /APP_PASSWORD/);
    assert.match(text, /TG_BOT_TOKEN/);
    assert.match(text, /TG_CHAT_ID/);
    assert.match(text, /TG_API_BASE/);
    assert.match(text, /CRON_SECRET/);
  });

  it('migrations/0001_init.sql applies cleanly and idempotently to SQLite', () => {
    const sql = fs.readFileSync(path.join(ROOT_DIR, 'migrations', '0001_init.sql'), 'utf8');
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec('PRAGMA foreign_keys = ON;');
      sqlite.exec(sql);
      // Run twice to confirm full idempotency
      sqlite.exec(sql);

      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => r.name);
      for (const expected of ['calendars', 'servers', 'settings', 'notification_logs']) {
        assert.ok(tables.includes(expected), `missing table ${expected}`);
      }

      const indexes = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((r) => r.name);
      assert.ok(indexes.includes('idx_notif_dedup'), 'missing unique dedup index idx_notif_dedup');
    } finally {
      sqlite.close();
    }
  });

  it('Workers runtime modules contain ZERO node:* imports and ZERO process.env reads', () => {
    const workerModules = [
      'src/worker.js',
      'src/web-app.js',
      'src/db-d1.js',
      'src/auth.js',
      'src/fx.js',
      'src/telegram.js',
      'src/renewal-math.js',
      'public/js/renewal-math.js',
      'src/db-schema.js',
    ];

    for (const rel of workerModules) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(!/\bfrom\s+['"]node:/.test(content), `${rel} must not import node:* modules`);
      assert.ok(!/\bprocess\.env\b/.test(content), `${rel} must not reference process.env`);
    }
  });
});

describe('D1 async repository (createD1Db)', () => {
  let d1;

  beforeEach(() => {
    d1 = createD1Shim();
  });

  afterEach(() => {
    d1.close();
  });

  it('auto-initializes clean empty state with default settings and never auto-seeds demo data', async () => {
    const db = createD1Db(d1, {});
    await db.ensureInitialized('2026-03-10');

    assert.equal((await db.listCalendars()).length, 0);
    assert.equal((await db.listServers()).length, 0);
    assert.equal((await db.getAppearanceConfig()).preset, 'swiss-white');
    assert.equal((await db.getFxConfig()).baseCurrency, 'CNY');

    // Create a user calendar then clear all data
    await db.createCalendar({ name: 'My Servers', color: '#111111' });
    assert.equal((await db.listCalendars()).length, 1);

    await db.clearAllData();
    assert.equal((await db.listCalendars()).length, 0);
    assert.equal((await db.listServers()).length, 0);

    // Create a brand new repository instance against the same D1 binding
    const db2 = createD1Db(d1, {});
    await db2.ensureInitialized('2026-03-10');
    assert.equal(
      (await db2.listCalendars()).length,
      0,
      'must remain empty after initialization and clearAllData',
    );
  });

  it('supports CRUD, cascade delete, settings, env fallbacks, dedup logs, export/import, and resetDemo', async () => {
    const db = createD1Db(d1, {
      TG_BOT_TOKEN: '111111:ENV_FALLBACK_TOKEN_9999',
      TG_CHAT_ID: '-100888888',
      TG_API_BASE: 'https://tg-proxy.example.com/',
    });
    await db.ensureInitialized('2026-03-10');

    // Env fallbacks work and botToken is masked when includeSecret = false
    const tgPub = await db.getTelegramConfig(false);
    assert.equal(tgPub.hasBotToken, true);
    assert.equal(tgPub.botToken, undefined);
    assert.ok(tgPub.botTokenMasked.includes('***'));
    assert.equal(tgPub.chatId, '-100888888');
    assert.equal(tgPub.apiBase, 'https://tg-proxy.example.com');

    // Create calendar + server + update + cascade delete
    const cal = await db.createCalendar({
      name: 'Cloudflare Edge',
      description: 'Workers & D1 nodes',
      color: '#0047AB',
      custom_css: ':root { --accent: #0047AB; }',
    });
    assert.ok(cal.id);
    assert.equal(cal.custom_css, ':root { --accent: #0047AB; }');

    const srv = await db.createServer({
      calendar_id: cal.id,
      name: 'CF-Worker-Node',
      amount: 15,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-15',
    });
    assert.equal(srv.calendar_id, cal.id);

    const updatedSrv = await db.updateServer(srv.id, { amount: 20, notes: 'upgraded' });
    assert.equal(updatedSrv.amount, 20);
    assert.equal(updatedSrv.notes, 'upgraded');

    await db.deleteCalendar(cal.id);
    assert.equal(await db.getServer(srv.id), null, 'server must cascade-delete with calendar');

    // Notification dedup handling
    const log1 = await db.insertNotificationLog({
      server_id: 'srv_tokyo_db',
      server_name: 'Tokyo-01',
      target_renewal_date: '2026-03-12',
      remind_days_before: 2,
      status: 'sent',
      sent_at: '2026-03-10T01:15:00.000Z',
    });
    assert.equal(log1.duplicate, false);
    assert.equal(await db.hasSentNotification('srv_tokyo_db', '2026-03-12', 2), true);

    const logDup = await db.insertNotificationLog({
      server_id: 'srv_tokyo_db',
      server_name: 'Tokyo-01',
      target_renewal_date: '2026-03-12',
      remind_days_before: 2,
      status: 'sent',
      sent_at: '2026-03-10T01:30:00.000Z',
    });
    assert.equal(logDup.duplicate, true);

    // Appearance & FX persistence
    await db.saveAppearanceConfig({ preset: 'noir-mono', globalCss: 'body { color: #fff; }' });
    const appCfg = await db.getAppearanceConfig();
    assert.equal(appCfg.preset, 'noir-mono');
    assert.equal(appCfg.globalCss, 'body { color: #fff; }');

    await db.saveFxConfig({ baseCurrency: 'USD', rates: { CNY: 1, USD: 7.2 } });
    const fxCfg = await db.getFxConfig();
    assert.equal(fxCfg.baseCurrency, 'USD');
    assert.equal(fxCfg.rates.USD, 7.2);

    // Export / Import replace & merge / Clear all / Reset demo
    const exported = await db.exportAll();
    assert.equal(exported.calendars.length, 0);
    assert.equal(exported.servers.length, 0);

    await db.importAll(
      {
        calendars: [{ id: 'cal_one', name: 'One', color: '#111111' }],
        servers: [
          {
            id: 'srv_one',
            calendar_id: 'cal_one',
            name: 'Srv-One',
            amount: 10,
            currency: 'USD',
            billing_cycle: 'monthly',
            next_renewal_date: '2026-03-20',
          },
        ],
      },
      'replace',
    );
    assert.equal((await db.listCalendars()).length, 1);
    assert.equal((await db.listServers()).length, 1);

    await db.importAll(
      {
        calendars: [{ id: 'cal_two', name: 'Two', color: '#E1251B' }],
        servers: [
          {
            id: 'srv_two',
            calendar_id: 'cal_two',
            name: 'Srv-Two',
            amount: 20,
            currency: 'EUR',
            billing_cycle: 'monthly',
            next_renewal_date: '2026-03-22',
          },
        ],
      },
      'merge',
    );
    assert.equal((await db.listCalendars()).length, 2);
    assert.equal((await db.listServers()).length, 2);

    await db.resetDemo('2026-03-10');
    assert.equal((await db.listCalendars()).length, 3);
    assert.equal((await db.listServers()).length, 8);

    await db.clearAllData();
    assert.equal((await db.listCalendars()).length, 0);
    assert.equal((await db.listServers()).length, 0);
  });
});

describe('Cloudflare Worker fetch() & scheduled() integration', () => {
  let d1;
  let assets;
  let ctx;
  let originalFetch;
  let fxFetchCount;

  const MOCK_FX_PRIMARY = {
    result: 'success',
    time_last_update_utc: 'Sun, 13 Dec 2026 00:00:01 +0000',
    rates: {
      CNY: 1,
      USD: 0.14969,
      EUR: 0.128205,
      HKD: 1.075269,
      GBP: 0.10929,
      JPY: 24.13127,
    },
  };

  beforeEach(() => {
    d1 = createD1Shim();
    assets = createMockAssets();
    ctx = createMockCtx();
    fxFetchCount = 0;
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('open.er-api.com') || urlStr.includes('frankfurter.dev')) {
        fxFetchCount += 1;
        return new Response(JSON.stringify(MOCK_FX_PRIMARY), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(url, init);
    };
  });

  afterEach(async () => {
    await Promise.allSettled(ctx.promises);
    globalThis.fetch = originalFetch;
    d1.close();
  });

  it('serves API routes and delegates non-API requests to env.ASSETS.fetch', async () => {
    const env = { DB: d1, ASSETS: assets };

    // Static asset fallback
    const rootRes = await worker.fetch(new Request('https://cal.example.com/'), env, ctx);
    assert.equal(rootRes.status, 200);
    assert.match(await rootRes.text(), /Swiss Calendar Asset/);
    assert.equal(assets.requests.length, 1);

    // Health
    const healthRes = await worker.fetch(new Request('https://cal.example.com/api/health'), env, ctx);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    // Fresh deployment requires initial admin password setup before allowing data access
    const authStatusRes = await worker.fetch(
      new Request('https://cal.example.com/api/auth/status'),
      env,
      ctx,
    );
    assert.equal(authStatusRes.status, 200);
    assert.deepEqual(await authStatusRes.json(), {
      enabled: true,
      setupRequired: true,
      authenticated: false,
      accessMode: 'private',
      passwordSource: 'none',
    });

    const preSetupBoot = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=3&calendarId=all'),
      env,
      ctx,
    );
    assert.equal(preSetupBoot.status, 401);

    const setupRes = await worker.fetch(
      new Request('https://cal.example.com/api/auth/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'worker-admin-password', accessMode: 'public_readonly' }),
      }),
      env,
      ctx,
    );
    assert.equal(setupRes.status, 200);
    const adminCookie = extractCookiePair(setupRes);

    // Bootstrap auto-initializes cleanly with zero pre-seeded demo data
    const bootRes = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=3&calendarId=all', {
        headers: { cookie: adminCookie.pair },
      }),
      env,
      ctx,
    );
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.calendars.length, 0);
    assert.equal(boot.servers.length, 0);

    // Create calendar -> Create server -> Renew -> Save appearance CSS
    const createCalRes = await worker.fetch(
      new Request('https://cal.example.com/api/calendars', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie.pair },
        body: JSON.stringify({ name: 'Worker Cal', color: '#E1251B' }),
      }),
      env,
      ctx,
    );
    assert.equal(createCalRes.status, 201);
    const { calendar } = await createCalRes.json();

    const createSrvRes = await worker.fetch(
      new Request('https://cal.example.com/api/servers', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie.pair },
        body: JSON.stringify({
          calendar_id: calendar.id,
          name: 'Edge-01',
          ip: '203.0.113.9',
          notes: 'secret worker note',
          amount: 10,
          currency: 'USD',
          billing_cycle: 'monthly',
          next_renewal_date: '2026-01-31',
        }),
      }),
      env,
      ctx,
    );
    assert.equal(createSrvRes.status, 201);
    const { server } = await createSrvRes.json();

    // Unauthenticated visitor in public_readonly mode can read redacted bootstrap, but cannot mutate
    const publicBootRes = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=1&calendarId=all'),
      env,
      ctx,
    );
    assert.equal(publicBootRes.status, 200);
    const publicBoot = await publicBootRes.json();
    assert.equal(publicBoot.readOnly, true);
    assert.equal(publicBoot.servers[0].ip, '');
    assert.equal(publicBoot.servers[0].notes, '');

    const publicWriteAttempt = await worker.fetch(
      new Request(`https://cal.example.com/api/servers/${server.id}/renew`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      env,
      ctx,
    );
    assert.equal(publicWriteAttempt.status, 401);

    const renewRes = await worker.fetch(
      new Request(`https://cal.example.com/api/servers/${server.id}/renew`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie.pair },
        body: '{}',
      }),
      env,
      ctx,
    );
    assert.equal(renewRes.status, 200);
    const renewed = await renewRes.json();
    assert.equal(renewed.server.next_renewal_date, '2026-02-28');

    const cssRes = await worker.fetch(
      new Request('https://cal.example.com/api/settings/appearance', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: adminCookie.pair },
        body: JSON.stringify({ preset: 'blueprint', globalCss: ':root { --accent: #0047AB; }' }),
      }),
      env,
      ctx,
    );
    assert.equal(cssRes.status, 200);
    assert.equal((await cssRes.json()).preset, 'blueprint');
  });

  it('enforces APP_PASSWORD with HttpOnly HMAC cookie login/logout lifecycle', async () => {
    const env = {
      DB: d1,
      ASSETS: assets,
      APP_PASSWORD: 'swiss-ultra-secret-password',
      CRON_SECRET: 'cron-token-123',
    };

    // Public routes remain accessible
    const healthRes = await worker.fetch(new Request('https://cal.example.com/api/health'), env, ctx);
    assert.equal(healthRes.status, 200);

    const statusBefore = await worker.fetch(
      new Request('https://cal.example.com/api/auth/status'),
      env,
      ctx,
    );
    assert.equal(statusBefore.status, 200);
    assert.deepEqual(await statusBefore.json(), {
      enabled: true,
      setupRequired: false,
      authenticated: false,
      accessMode: 'private',
      passwordSource: 'env',
    });

    // Protected route returns 401 authRequired
    const unauthBoot = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap'),
      env,
      ctx,
    );
    assert.equal(unauthBoot.status, 401);
    const unauthJson = await unauthBoot.json();
    assert.equal(unauthJson.authRequired, true);

    // Wrong password -> 401
    const badLogin = await worker.fetch(
      new Request('https://cal.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      }),
      env,
      ctx,
    );
    assert.equal(badLogin.status, 401);

    // Correct password -> 200 + HttpOnly Secure SameSite=Lax cookie
    const goodLogin = await worker.fetch(
      new Request('https://cal.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'swiss-ultra-secret-password' }),
      }),
      env,
      ctx,
    );
    assert.equal(goodLogin.status, 200);
    assert.equal((await goodLogin.json()).ok, true);

    const cookie = extractCookiePair(goodLogin);
    assert.match(cookie.raw, /^srcal_session=/);
    assert.match(cookie.raw, /HttpOnly/i);
    assert.match(cookie.raw, /SameSite=Lax/i);
    assert.match(cookie.raw, /Secure/i);

    // Authenticated requests succeed
    const statusAuthed = await worker.fetch(
      new Request('https://cal.example.com/api/auth/status', {
        headers: { cookie: cookie.pair },
      }),
      env,
      ctx,
    );
    assert.deepEqual(await statusAuthed.json(), {
      enabled: true,
      setupRequired: false,
      authenticated: true,
      accessMode: 'private',
      passwordSource: 'env',
    });

    const authedBoot = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=3'),
      env,
      ctx,
    );
    assert.equal(authedBoot.status, 401, 'without cookie must remain 401');

    const authedBootWithCookie = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=3', {
        headers: { cookie: cookie.pair },
      }),
      env,
      ctx,
    );
    assert.equal(authedBootWithCookie.status, 200);

    // Tampered cookie rejected
    const tamperedBoot = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap', {
        headers: { cookie: `${cookie.pair}tampered` },
      }),
      env,
      ctx,
    );
    assert.equal(tamperedBoot.status, 401);

    // Cron endpoint still works with CRON_SECRET without session cookie
    const cronRes = await worker.fetch(
      new Request('https://cal.example.com/api/cron/check-reminders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-cron-secret': 'cron-token-123',
        },
        body: JSON.stringify({ dryRun: true }),
      }),
      env,
      ctx,
    );
    assert.equal(cronRes.status, 200);

    // When APP_PASSWORD is set WITHOUT CRON_SECRET, unauthenticated cron endpoint must be rejected
    const cronWithoutSecretEnv = {
      DB: d1,
      ASSETS: assets,
      APP_PASSWORD: 'swiss-ultra-secret-password',
    };
    const cronUnauth = await worker.fetch(
      new Request('https://cal.example.com/api/cron/check-reminders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun: true }),
      }),
      cronWithoutSecretEnv,
      ctx,
    );
    assert.equal(cronUnauth.status, 401);

    // Logout clears cookie
    const logoutRes = await worker.fetch(
      new Request('https://cal.example.com/api/auth/logout', {
        method: 'POST',
        headers: { cookie: cookie.pair },
      }),
      env,
      ctx,
    );
    assert.equal(logoutRes.status, 200);
    const clearedCookie = extractCookiePair(logoutRes);
    assert.match(clearedCookie.raw, /Max-Age=0/i);

    // Using cleared empty cookie fails with 401
    const afterLogout = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap', {
        headers: { cookie: clearedCookie.pair },
      }),
      env,
      ctx,
    );
    assert.equal(afterLogout.status, 401);
  });

  it('worker.scheduled fires 2-day Telegram reminder on Cron tick, logs to D1, and deduplicates repeat ticks', async () => {
    const db = createD1Db(d1, {});
    await db.ensureInitialized('2026-03-10');

    // Replace with deterministic dataset: 1 server due in 2 days (2026-03-12), 1 due in 5 days (2026-03-15)
    await db.importAll(
      {
        calendars: [{ id: 'cal_cron', name: '生产集群', color: '#111111' }],
        servers: [
          {
            id: 'srv_due_2d',
            calendar_id: 'cal_cron',
            name: 'Tokyo-Prod-2D',
            provider: 'Vultr',
            amount: 24,
            currency: 'USD',
            billing_cycle: 'monthly',
            next_renewal_date: '2026-03-12',
            status: 'active',
            remind_enabled: 1,
          },
          {
            id: 'srv_due_5d',
            calendar_id: 'cal_cron',
            name: 'SG-Future-5D',
            provider: 'Aliyun',
            amount: 100,
            currency: 'CNY',
            billing_cycle: 'monthly',
            next_renewal_date: '2026-03-15',
            status: 'active',
            remind_enabled: 1,
          },
        ],
      },
      'replace',
    );

    await db.saveTelegramConfig({
      enabled: true,
      botToken: '123456:MOCK_CRON_TOKEN',
      chatId: '-100999888',
      remindDaysBefore: 2,
      catchUpWindow: true,
      dailyCheckTime: '09:00',
      timezone: 'Asia/Shanghai',
      apiBase: 'https://api.telegram.org',
    });

    const sentMessages = [];
    const baseMockFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/sendMessage')) {
        const body = JSON.parse(init.body);
        sentMessages.push({ url: urlStr, body });
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 7000 + sentMessages.length } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return baseMockFetch(url, init);
    };

    try {
      const env = { DB: d1, ASSETS: assets };

      // 1. Before dailyCheckTime: 2026-03-10 08:30 Asia/Shanghai == 2026-03-10T00:30:00Z
      // Note: FX is stale on first tick, so Cron auto-syncs FX rates into D1 once!
      await worker.scheduled(
        {
          cron: '*/15 * * * *',
          scheduledTime: Date.parse('2026-03-10T00:30:00Z'),
        },
        env,
        ctx,
      );
      await Promise.all(ctx.promises);
      assert.equal(sentMessages.length, 0, 'must not send before dailyCheckTime');
      assert.equal(fxFetchCount, 1, 'first cron tick should auto-sync stale FX rates');

      const fxAfterTick1 = await db.getFxConfig();
      assert.equal(fxAfterTick1.rates.USD, 6.6805);
      assert.equal(fxAfterTick1.rates.JPY, 0.04144);
      assert.match(fxAfterTick1.source, /open\.er-api\.com/i);
      assert.ok(fxAfterTick1.lastUpdatedAt, 'lastUpdatedAt should be recorded in D1');

      // 2. After dailyCheckTime: 2026-03-10 09:15 Asia/Shanghai == 2026-03-10T01:15:00Z
      await worker.scheduled(
        {
          cron: '*/15 * * * *',
          scheduledTime: Date.parse('2026-03-10T01:15:00Z'),
        },
        env,
        ctx,
      );
      await Promise.all(ctx.promises);
      assert.equal(sentMessages.length, 1, 'must send exactly 1 reminder for server due in 2 days');
      assert.equal(sentMessages[0].body.chat_id, '-100999888');
      assert.match(sentMessages[0].body.text, /Tokyo-Prod-2D/);
      assert.equal(fxFetchCount, 1, 'subsequent cron tick within 24h must not re-fetch FX rates');

      const logs = await db.listNotificationLogs(10);
      assert.equal(logs.length, 1);
      assert.equal(logs[0].server_id, 'srv_due_2d');
      assert.equal(logs[0].status, 'sent');

      // 3. Second cron tick 15 min later: 2026-03-10 09:30 Asia/Shanghai == 2026-03-10T01:30:00Z -> deduplicated!
      await worker.scheduled(
        {
          cron: '*/15 * * * *',
          scheduledTime: Date.parse('2026-03-10T01:30:00Z'),
        },
        env,
        ctx,
      );
      await Promise.all(ctx.promises);
      assert.equal(sentMessages.length, 1, 'second cron tick must deduplicate and not re-send');
      assert.equal(fxFetchCount, 1, 'FX rates remain cached within updateIntervalHours');
    } finally {
      globalThis.fetch = baseMockFetch;
    }
  });

  it('executes exactly 1 D1 round trip on GET / and GET /api/bootstrap and injects safe bootstrap into real index.html', async () => {
    const db = createD1Db(d1, {});
    await db.ensureInitialized();

    const cal = await db.createCalendar({ name: 'Fast Edge', color: '#0047AB' });
    await db.createServer({
      calendar_id: cal.id,
      name: 'Edge-Instant-01',
      ip: '198.51.100.7',
      notes: 'private-note-secret',
      amount: 12,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-12-30',
    });

    const realIndexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8');
    const realHtmlAssets = {
      async fetch() {
        return new Response(realIndexHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    };

    // Instrument D1 calls on a brand-new binding wrapper (simulates cold start / per-request env.DB)
    let standaloneCalls = 0;
    let batchCalls = 0;
    let ddlCalls = 0;
    function makeCountingD1() {
      return {
        prepare(sql) {
          const base = d1.prepare(sql);
          const wrapStmt = (s) => ({
            _inner: s,
            _sql: s._sql,
            _params: s._params,
            bind(...vals) {
              return wrapStmt(s.bind(...vals));
            },
            async all() {
              standaloneCalls += 1;
              if (/^\s*CREATE\b/i.test(s._sql)) ddlCalls += 1;
              return s.all();
            },
            async first(col) {
              standaloneCalls += 1;
              if (/^\s*CREATE\b/i.test(s._sql)) ddlCalls += 1;
              return s.first(col);
            },
            async run() {
              standaloneCalls += 1;
              if (/^\s*CREATE\b/i.test(s._sql)) ddlCalls += 1;
              return s.run();
            },
            async raw() {
              standaloneCalls += 1;
              return s.raw();
            },
          });
          return wrapStmt(base);
        },
        async batch(stmts) {
          batchCalls += 1;
          for (const s of stmts) {
            if (/^\s*CREATE\b/i.test(s._sql)) ddlCalls += 1;
          }
          return d1.batch(stmts.map((s) => s._inner || s));
        },
      };
    }

    // Complete setup in public_readonly mode and grab admin cookie
    const setupRes = await worker.fetch(
      new Request('https://cal.example.com/api/auth/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'fast-worker-password', accessMode: 'public_readonly' }),
      }),
      { DB: d1, ASSETS: realHtmlAssets },
      ctx,
    );
    assert.equal(setupRes.status, 200);
    const adminCookie = extractCookiePair(setupRes);
    // Mark FX fresh so waitUntil doesn't add background D1 writes during count
    await db.saveFxConfig({ lastUpdatedAt: new Date().toISOString() });

    // 1. Cold-wrapper GET /api/bootstrap must take EXACTLY 1 D1 batch call, 0 standalone, 0 DDL
    standaloneCalls = 0;
    batchCalls = 0;
    ddlCalls = 0;
    const bootRes = await worker.fetch(
      new Request('https://cal.example.com/api/bootstrap?year=2026&month=12', {
        headers: { cookie: adminCookie.pair },
      }),
      { DB: makeCountingD1(), ASSETS: realHtmlAssets },
      ctx,
    );
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.auth.authenticated, true);
    assert.equal(batchCalls, 1, 'GET /api/bootstrap must execute exactly 1 D1 batch round trip');
    assert.equal(standaloneCalls, 0, 'GET /api/bootstrap must execute 0 standalone D1 queries');
    assert.equal(ddlCalls, 0, 'GET /api/bootstrap must execute 0 DDL statements');

    // 2. Cold-wrapper GET / (authenticated) injects full data in EXACTLY 1 D1 batch call
    standaloneCalls = 0;
    batchCalls = 0;
    ddlCalls = 0;
    const authedHtmlRes = await worker.fetch(
      new Request('https://cal.example.com/', {
        headers: { cookie: adminCookie.pair },
      }),
      { DB: makeCountingD1(), ASSETS: realHtmlAssets },
      ctx,
    );
    assert.equal(authedHtmlRes.status, 200);
    assert.match(String(authedHtmlRes.headers.get('cache-control') || ''), /private,\s*no-store/i);
    assert.equal(batchCalls, 1, 'GET / must execute exactly 1 D1 batch round trip');
    assert.equal(standaloneCalls, 0, 'GET / must execute 0 standalone D1 queries');
    assert.equal(ddlCalls, 0, 'GET / must execute 0 DDL statements');
    const authedHtml = await authedHtmlRes.text();
    const authedMatch = /<script id="__srcal_bootstrap__" type="application\/json">([\s\S]*?)<\/script>/.exec(
      authedHtml,
    );
    assert.ok(authedMatch, 'GET / must inject __srcal_bootstrap__ JSON');
    const authedEnvelope = JSON.parse(authedMatch[1]);
    assert.equal(authedEnvelope.ok, true);
    assert.equal(authedEnvelope.data.servers[0].ip, '198.51.100.7');

    // 3. Unauthenticated visitor GET / in public_readonly redacts sensitive fields in 1 D1 batch call
    standaloneCalls = 0;
    batchCalls = 0;
    ddlCalls = 0;
    const publicHtmlRes = await worker.fetch(
      new Request('https://cal.example.com/'),
      { DB: makeCountingD1(), ASSETS: realHtmlAssets },
      ctx,
    );
    assert.equal(publicHtmlRes.status, 200);
    assert.equal(batchCalls, 1);
    assert.equal(standaloneCalls, 0);
    const publicHtml = await publicHtmlRes.text();
    assert.ok(!publicHtml.includes('198.51.100.7'), 'public HTML must never expose private IP');
    assert.ok(!publicHtml.includes('private-note-secret'), 'public HTML must never expose private notes');
    const publicMatch = /<script id="__srcal_bootstrap__" type="application\/json">([\s\S]*?)<\/script>/.exec(
      publicHtml,
    );
    assert.ok(publicMatch);
    const publicEnvelope = JSON.parse(publicMatch[1]);
    assert.equal(publicEnvelope.data.readOnly, true);
    assert.equal(publicEnvelope.data.servers[0].name, 'Edge-Instant-01');
  });
});
