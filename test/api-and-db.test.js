import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createDb } from '../src/db.js';
import { createApp } from '../src/server.js';

function startTestServer(db, options = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(createApp(db, options));
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

let defaultAuthCookie = '';

function extractSetCookiePair(res) {
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
  return list.length > 0 ? list[0].split(';')[0] : '';
}

async function reqJson(baseUrl, method, path, body, { cookie = defaultAuthCookie } = {}) {
  const init = {
    method,
    headers: {},
  };
  if (cookie) {
    init.headers.cookie = cookie;
  }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('API & SQLite integration tests', () => {
  let db;
  let srv;

  beforeEach(async () => {
    defaultAuthCookie = '';
    db = createDb(':memory:');
    db.seedIfEmpty('2026-03-10');
    srv = await startTestServer(db);
    const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'admin-init-password', accessMode: 'private' }),
    });
    assert.equal(setupRes.status, 200);
    defaultAuthCookie = extractSetCookiePair(setupRes);
  });

  afterEach(async () => {
    defaultAuthCookie = '';
    await srv.close();
    db.close();
  });

  it('GET /api/health returns 200 OK', async () => {
    const res = await reqJson(srv.baseUrl, 'GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
  });

  it('seeds demo calendars and servers and serves /api/bootstrap & /api/calendar-view with calendarId filtering', async () => {
    const bootAll = await reqJson(
      srv.baseUrl,
      'GET',
      '/api/bootstrap?year=2026&month=3&calendarId=all',
    );
    assert.equal(bootAll.status, 200);
    assert.equal(bootAll.json.year, 2026);
    assert.equal(bootAll.json.month, 3);
    assert.ok(bootAll.json.calendars.length >= 3, 'should seed at least 3 calendars');
    assert.ok(bootAll.json.servers.length >= 6, 'should seed demo servers');
    assert.ok(bootAll.json.summary && typeof bootAll.json.summary.monthlyAverage === 'number');
    assert.ok(bootAll.json.eventsByDate && typeof bootAll.json.eventsByDate === 'object');
    assert.ok(bootAll.json.appearance);
    assert.ok(bootAll.json.fx);
    assert.ok(bootAll.json.telegram);

    // Filter to a specific calendar
    const targetCal = bootAll.json.calendars[0];
    const viewSingle = await reqJson(
      srv.baseUrl,
      'GET',
      `/api/calendar-view?year=2026&month=3&calendarId=${encodeURIComponent(targetCal.id)}`,
    );
    assert.equal(viewSingle.status, 200);
    assert.equal(viewSingle.json.year, 2026);
    assert.equal(viewSingle.json.month, 3);
    assert.ok(viewSingle.json.summary.monthlyAverage <= bootAll.json.summary.monthlyAverage);

    // Every event in filtered calendar-view must belong to targetCal.id
    for (const events of Object.values(viewSingle.json.eventsByDate)) {
      for (const ev of events) {
        const cid = ev.calendarId ?? ev.calendar_id ?? ev.server?.calendar_id;
        assert.equal(cid, targetCal.id);
      }
    }
  });

  it('supports full calendar CRUD including multi-calendar creation, update, and cascade delete', async () => {
    // Create calendar
    const createCal = await reqJson(srv.baseUrl, 'POST', '/api/calendars', {
      name: '测试海外节点',
      description: '欧美与新加坡测试机',
      color: '#0047AB',
      custom_css: '.cal-header { border-bottom-width: 3px; }',
    });
    assert.ok(createCal.status === 200 || createCal.status === 201);
    const cal = createCal.json.calendar ?? createCal.json;
    assert.ok(cal.id);
    assert.equal(cal.name, '测试海外节点');
    assert.equal(cal.color, '#0047AB');

    // Add a server to this calendar
    const createSrv = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: cal.id,
      name: 'SG-Edge-01',
      provider: 'Vultr',
      region: 'Singapore',
      amount: 12,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-15',
    });
    assert.ok(createSrv.status === 200 || createSrv.status === 201);
    const createdServer = createSrv.json.server ?? createSrv.json;
    assert.equal(createdServer.calendar_id, cal.id);

    // Update calendar including per-calendar custom_css
    const updatedCss = ':root { --accent: #0047AB; }';
    const updateCal = await reqJson(srv.baseUrl, 'PUT', `/api/calendars/${cal.id}`, {
      name: '测试海外节点-改',
      custom_css: updatedCss,
    });
    assert.equal(updateCal.status, 200);
    const updated = updateCal.json.calendar ?? updateCal.json;
    assert.equal(updated.name, '测试海外节点-改');
    assert.equal(updated.custom_css, updatedCss);

    // Verify persisted via GET /api/calendars
    const listCals = await reqJson(srv.baseUrl, 'GET', '/api/calendars');
    assert.equal(listCals.status, 200);
    const allCals = Array.isArray(listCals.json) ? listCals.json : listCals.json.calendars;
    const fetchedCal = allCals.find((c) => c.id === cal.id);
    assert.equal(fetchedCal.custom_css, updatedCss);

    // Delete calendar -> should cascade delete its server
    const delCal = await reqJson(srv.baseUrl, 'DELETE', `/api/calendars/${cal.id}`);
    assert.equal(delCal.status, 200);

    const listSrvs = await reqJson(srv.baseUrl, 'GET', '/api/servers');
    const allSrvs = Array.isArray(listSrvs.json) ? listSrvs.json : listSrvs.json.servers;
    assert.equal(
      allSrvs.find((s) => s.id === createdServer.id),
      undefined,
      'deleting calendar must cascade-delete its servers',
    );
  });

  it('supports server validation (400 errors), CRUD, and POST /api/servers/:id/renew advancing date', async () => {
    const calsRes = await reqJson(srv.baseUrl, 'GET', '/api/calendars');
    const calendars = Array.isArray(calsRes.json) ? calsRes.json : calsRes.json.calendars;
    const calId = calendars[0].id;

    // Validation errors -> 400
    const badJson = await reqJson(srv.baseUrl, 'POST', '/api/servers', '{invalid json');
    assert.equal(badJson.status, 400);

    const badDate = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: calId,
      name: 'BadDate',
      amount: 10,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-99-99',
    });
    assert.equal(badDate.status, 400);
    assert.ok(badDate.json?.error);

    const negativeAmount = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: calId,
      name: 'NegAmt',
      amount: -50,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-20',
    });
    assert.equal(negativeAmount.status, 400);

    const badCycle = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: calId,
      name: 'BadCycle',
      amount: 10,
      currency: 'CNY',
      billing_cycle: 'weekly_unsupported',
      next_renewal_date: '2026-03-20',
    });
    assert.equal(badCycle.status, 400);

    const missingCalendar = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: 'non-existent-cal-id',
      name: 'Orphan',
      amount: 10,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-20',
    });
    assert.equal(missingCalendar.status, 400);

    // Create valid server (Jan 31 monthly to also verify clamped renewal!)
    const createdRes = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: calId,
      name: 'JP-Tokyo-09',
      provider: 'Linode',
      region: 'Tokyo',
      ip: '198.51.100.9',
      amount: 24,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-01-31',
      auto_renew: 0,
      remind_enabled: 1,
      remind_days_override: 3,
      renewal_url: 'https://cloud.linode.com',
      notes: '核心中转机',
    });
    assert.ok(createdRes.status === 200 || createdRes.status === 201);
    const serverObj = createdRes.json.server ?? createdRes.json;
    assert.equal(serverObj.name, 'JP-Tokyo-09');
    assert.equal(serverObj.next_renewal_date, '2026-01-31');

    // Update server
    const updatedRes = await reqJson(srv.baseUrl, 'PUT', `/api/servers/${serverObj.id}`, {
      amount: 30,
      notes: '升级配置',
    });
    assert.equal(updatedRes.status, 200);
    const updatedSrv = updatedRes.json.server ?? updatedRes.json;
    assert.equal(updatedSrv.amount, 30);
    assert.equal(updatedSrv.notes, '升级配置');

    // Mark renewed (+1 cycle: 2026-01-31 monthly -> 2026-02-28)
    const renewRes = await reqJson(srv.baseUrl, 'POST', `/api/servers/${serverObj.id}/renew`, {});
    assert.equal(renewRes.status, 200);
    const renewedSrv = renewRes.json.server ?? renewRes.json;
    assert.equal(renewedSrv.next_renewal_date, '2026-02-28');

    // Delete server
    const delRes = await reqJson(srv.baseUrl, 'DELETE', `/api/servers/${serverObj.id}`);
    assert.equal(delRes.status, 200);

    // Verify gone (updating deleted server returns 404)
    const afterDel = await reqJson(srv.baseUrl, 'PUT', `/api/servers/${serverObj.id}`, {
      name: 'Ghost',
    });
    assert.equal(afterDel.status, 404);
  });

  it('persists global appearance custom CSS via PUT /api/settings/appearance', async () => {
    const customCss = ':root { --bg-page: #F4F7FB; --accent: #0047AB; }';
    const putRes = await reqJson(srv.baseUrl, 'PUT', '/api/settings/appearance', {
      preset: 'blueprint',
      globalCss: customCss,
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.preset, 'blueprint');
    assert.equal(putRes.json.globalCss, customCss);

    const getRes = await reqJson(srv.baseUrl, 'GET', '/api/settings/appearance');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.preset, 'blueprint');
    assert.equal(getRes.json.globalCss, customCss);
  });

  it('persists FX rates and recalculates monthlyAverage on currency switch', async () => {
    const before = await reqJson(srv.baseUrl, 'GET', '/api/bootstrap?year=2026&month=3&calendarId=all');
    assert.equal(before.json.summary.baseCurrency, 'CNY');
    const cnyMonthly = before.json.summary.monthlyAverage;
    assert.ok(cnyMonthly > 0);

    // Switch baseCurrency to USD with fixed rate USD = 10 CNY so math is exact
    const fxPut = await reqJson(srv.baseUrl, 'PUT', '/api/settings/fx', {
      baseCurrency: 'USD',
      rates: {
        CNY: 1,
        USD: 10,
        EUR: 10,
        HKD: 1,
        GBP: 12,
        JPY: 0.05,
      },
    });
    assert.equal(fxPut.status, 200);
    assert.equal(fxPut.json.baseCurrency, 'USD');
    assert.equal(fxPut.json.rates.USD, 10);

    const after = await reqJson(srv.baseUrl, 'GET', '/api/calendar-view?year=2026&month=3&calendarId=all');
    assert.equal(after.status, 200);
    assert.equal(after.json.summary.baseCurrency, 'USD');
    assert.ok(after.json.summary.monthlyAverage > 0);
    assert.notEqual(after.json.summary.monthlyAverage, cnyMonthly);
  });

  it('masks Telegram botToken on GET and preserves it on PUT when omitted or __UNCHANGED__', async () => {
    const rawSecret = '123456789:AAH_super_secret_token_9876';

    // Save initial TG config
    const put1 = await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
      enabled: true,
      botToken: rawSecret,
      chatId: '-1001234567890',
      remindDaysBefore: 2,
      catchUpWindow: true,
      dailyCheckTime: '09:30',
      timezone: 'Asia/Shanghai',
      apiBase: 'https://api.telegram.org',
    });
    assert.equal(put1.status, 200);
    assert.ok(!put1.text.includes(rawSecret), 'PUT response must never leak raw botToken');

    // GET must mask botToken and never leak raw secret
    const get1 = await reqJson(srv.baseUrl, 'GET', '/api/settings/telegram');
    assert.equal(get1.status, 200);
    assert.ok(!get1.text.includes(rawSecret), 'GET /api/settings/telegram must never leak raw botToken');
    assert.equal(get1.json.botToken, undefined, 'raw botToken field should not be exposed on GET');
    assert.ok(get1.json.botTokenMasked && get1.json.botTokenMasked.includes('***'));
    assert.ok(get1.json.botTokenMasked.endsWith('9876'));
    assert.equal(get1.json.hasBotToken, true);
    assert.equal(get1.json.chatId, '-1001234567890');
    assert.equal(get1.json.remindDaysBefore, 2);

    // Bootstrap must also not leak raw secret
    const boot = await reqJson(srv.baseUrl, 'GET', '/api/bootstrap?year=2026&month=3');
    assert.ok(!boot.text.includes(rawSecret), '/api/bootstrap must never leak raw botToken');

    // PUT with botToken: '__UNCHANGED__' preserves stored secret
    const put2 = await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
      botToken: '__UNCHANGED__',
      dailyCheckTime: '10:00',
    });
    assert.equal(put2.status, 200);
    assert.equal(db.getTelegramConfig(true).botToken, rawSecret);
    assert.equal(db.getTelegramConfig(true).dailyCheckTime, '10:00');

    // PUT omitting botToken also preserves stored secret
    const put3 = await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
      remindDaysBefore: 3,
    });
    assert.equal(put3.status, 200);
    assert.equal(db.getTelegramConfig(true).botToken, rawSecret);
    assert.equal(db.getTelegramConfig(true).remindDaysBefore, 3);

    // PUT with botToken: '' explicitly clears token
    const putClear = await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
      botToken: '',
    });
    assert.equal(putClear.status, 200);
    assert.equal(db.getTelegramConfig(true).botToken, '');
    assert.equal(putClear.json.hasBotToken, false);
  });

  it('supports /api/export, /api/import (merge and replace), and /api/demo/reset', async () => {
    const exp1 = await reqJson(srv.baseUrl, 'GET', '/api/export');
    assert.equal(exp1.status, 200);
    const snapshot = exp1.json;
    assert.ok(Array.isArray(snapshot.calendars) && snapshot.calendars.length >= 3);
    assert.ok(Array.isArray(snapshot.servers) && snapshot.servers.length >= 6);

    // Import with mode: 'replace' using a minimal custom dataset
    const customPayload = {
      calendars: [
        {
          id: 'cal-imported',
          name: '导入日历',
          description: 'replace test',
          color: '#0A7A4B',
          custom_css: '',
          sort_order: 0,
        },
      ],
      servers: [
        {
          id: 'srv-imported-1',
          calendar_id: 'cal-imported',
          name: 'Imported-Node-1',
          provider: 'Hetzner',
          amount: 5.5,
          currency: 'EUR',
          billing_cycle: 'monthly',
          next_renewal_date: '2026-03-20',
          status: 'active',
        },
      ],
    };

    const repRes = await reqJson(srv.baseUrl, 'POST', '/api/import', {
      data: customPayload,
      mode: 'replace',
    });
    assert.equal(repRes.status, 200);

    const afterReplace = await reqJson(srv.baseUrl, 'GET', '/api/export');
    assert.equal(afterReplace.json.calendars.length, 1);
    assert.equal(afterReplace.json.calendars[0].id, 'cal-imported');
    assert.equal(afterReplace.json.servers.length, 1);
    assert.equal(afterReplace.json.servers[0].id, 'srv-imported-1');

    // Import with mode: 'merge' adding a second calendar + server while keeping existing ones
    const mergePayload = {
      calendars: [
        {
          id: 'cal-merged',
          name: '合并日历',
          color: '#E1251B',
        },
      ],
      servers: [
        {
          id: 'srv-merged-2',
          calendar_id: 'cal-merged',
          name: 'Merged-Node-2',
          provider: 'DigitalOcean',
          amount: 18,
          currency: 'USD',
          billing_cycle: 'monthly',
          next_renewal_date: '2026-03-25',
          status: 'active',
        },
      ],
    };

    const mergeRes = await reqJson(srv.baseUrl, 'POST', '/api/import', {
      data: mergePayload,
      mode: 'merge',
    });
    assert.equal(mergeRes.status, 200);

    const afterMerge = await reqJson(srv.baseUrl, 'GET', '/api/export');
    assert.equal(afterMerge.json.calendars.length, 2);
    assert.equal(afterMerge.json.servers.length, 2);

    // Demo reset restores seeded demo data
    const resetRes = await reqJson(srv.baseUrl, 'POST', '/api/demo/reset', {});
    assert.equal(resetRes.status, 200);

    const afterReset = await reqJson(srv.baseUrl, 'GET', '/api/export');
    assert.ok(afterReset.json.calendars.length >= 3);
    assert.ok(afterReset.json.servers.length >= 6);
    assert.equal(
      afterReset.json.calendars.find((c) => c.id === 'cal-imported'),
      undefined,
    );

    // Clear all empties calendars, servers, and logs completely
    const clearRes = await reqJson(srv.baseUrl, 'POST', '/api/data/clear', {});
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.cleared, true);
    const afterClear = await reqJson(srv.baseUrl, 'GET', '/api/export');
    assert.equal(afterClear.json.calendars.length, 0);
    assert.equal(afterClear.json.servers.length, 0);
  });

  it('serves static files from public/ and blocks path traversal attacks', async () => {
    const indexRes = await rawHttpGet(srv.port, '/');
    assert.equal(indexRes.status, 200);
    assert.match(String(indexRes.headers['content-type'] || ''), /text\/html/i);
    assert.match(indexRes.body, /<!doctype html>/i);

    const cssRes = await rawHttpGet(srv.port, '/css/swiss-default.css');
    assert.equal(cssRes.status, 200);
    assert.match(String(cssRes.headers['content-type'] || ''), /text\/css/i);

    // Raw path traversal attempts must be rejected (400/403/404) and never return package.json
    for (const badPath of ['/../package.json', '/%2e%2e/package.json', '/css/../../package.json']) {
      const trav = await rawHttpGet(srv.port, badPath);
      assert.ok(
        [400, 403, 404].includes(trav.status),
        `expected 400/403/404 for ${badPath}, got ${trav.status}`,
      );
      assert.ok(!trav.body.includes('"server-renewal-calendar"'), `leaked package.json via ${badPath}`);
    }
  });

  it('supports /api/reminders/check (dryRun), /api/settings/telegram/test, /api/reminders/logs, and CRON_SECRET auth', async () => {
    // Re-spin server with deterministic clock, cronSecret, and mocked fetchImpl
    await srv.close();
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 4242 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    srv = await startTestServer(db, {
      cronSecret: 'super-cron-secret',
      fetchImpl: mockFetch,
      now: () => new Date('2026-03-10T02:00:00Z'), // 2026-03-10 10:00 Asia/Shanghai
    });

    // Save Telegram config
    await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
      enabled: true,
      botToken: '999999:TEST_TOKEN_ABCD',
      chatId: '12345678',
      remindDaysBefore: 2,
      catchUpWindow: true,
      timezone: 'Asia/Shanghai',
    });

    // Dry-run check should match seeded +1d and +2d servers without calling Telegram API
    const dryRes = await reqJson(srv.baseUrl, 'POST', '/api/reminders/check', {
      dryRun: true,
      force: false,
    });
    assert.equal(dryRes.status, 200);
    assert.equal(dryRes.json.ok, true);
    assert.ok(dryRes.json.matched >= 2, 'seeded demo should have >= 2 servers due within 2 days');
    assert.equal(dryRes.json.sent, 0);
    assert.equal(calls.length, 0);

    // Send test message via mock Telegram API
    const testRes = await reqJson(srv.baseUrl, 'POST', '/api/settings/telegram/test', {});
    assert.equal(testRes.status, 200);
    assert.equal(testRes.json.ok, true);
    assert.equal(testRes.json.messageId, 4242);
    assert.equal(calls.length, 1);

    // Logs endpoint returns recorded test notification
    const logsRes = await reqJson(srv.baseUrl, 'GET', '/api/reminders/logs?limit=10');
    assert.equal(logsRes.status, 200);
    assert.ok(Array.isArray(logsRes.json.logs) && logsRes.json.logs.length >= 1);
    assert.equal(logsRes.json.logs[0].status, 'test');

    // Cron endpoint rejects missing/wrong secret (401)
    const noAuth = await reqJson(
      srv.baseUrl,
      'POST',
      '/api/cron/check-reminders',
      { dryRun: true },
      { cookie: '' },
    );
    assert.equal(noAuth.status, 401);

    const wrongAuth = await fetch(`${srv.baseUrl}/api/cron/check-reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cron-secret': 'wrong' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(wrongAuth.status, 401);

    // Cron endpoint accepts valid X-Cron-Secret and Authorization: Bearer
    const okHeader = await fetch(`${srv.baseUrl}/api/cron/check-reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cron-secret': 'super-cron-secret' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(okHeader.status, 200);

    const okBearer = await fetch(`${srv.baseUrl}/api/cron/check-reminders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer super-cron-secret',
      },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(okBearer.status, 200);
  });

  it('enforces APP_PASSWORD auth flow on Node HTTP adapter with HttpOnly Set-Cookie passthrough', async () => {
    await srv.close();
    defaultAuthCookie = '';
    srv = await startTestServer(db, {
      appPassword: 'node-swiss-password',
      cronSecret: '',
    });

    // Health stays open; auth status reports enabled=true, authenticated=false, passwordSource=env
    const health = await reqJson(srv.baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);

    const statusUnauth = await reqJson(srv.baseUrl, 'GET', '/api/auth/status');
    assert.equal(statusUnauth.status, 200);
    assert.deepEqual(statusUnauth.json, {
      enabled: true,
      setupRequired: false,
      authenticated: false,
      accessMode: 'private',
      passwordSource: 'env',
    });

    // Protected endpoints return 401 authRequired (including cron endpoint when CRON_SECRET is unset)
    const bootUnauth = await reqJson(srv.baseUrl, 'GET', '/api/bootstrap');
    assert.equal(bootUnauth.status, 401);
    assert.equal(bootUnauth.json.authRequired, true);

    const cronUnauth = await reqJson(srv.baseUrl, 'POST', '/api/cron/check-reminders', { dryRun: true });
    assert.equal(cronUnauth.status, 401);

    // Wrong password -> 401 without authRequired
    const wrongLogin = await reqJson(srv.baseUrl, 'POST', '/api/auth/login', { password: 'nope' });
    assert.equal(wrongLogin.status, 401);
    assert.ok(wrongLogin.json?.error);
    assert.equal(wrongLogin.json.authRequired, undefined);

    // Valid password -> 200 + Set-Cookie passthrough
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'node-swiss-password' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookies =
      typeof loginRes.headers.getSetCookie === 'function'
        ? loginRes.headers.getSetCookie()
        : [loginRes.headers.get('set-cookie')].filter(Boolean);
    assert.ok(setCookies.length >= 1, 'Node HTTP adapter must forward Set-Cookie header');
    assert.match(setCookies[0], /^srcal_session=/);
    assert.match(setCookies[0], /HttpOnly/i);
    assert.match(setCookies[0], /SameSite=Lax/i);
    const cookiePair = setCookies[0].split(';')[0];

    // Authenticated bootstrap succeeds with cookie
    const authedBoot = await fetch(`${srv.baseUrl}/api/bootstrap?year=2026&month=3`, {
      headers: { cookie: cookiePair },
    });
    assert.equal(authedBoot.status, 200);
    const bootJson = await authedBoot.json();
    assert.ok(Array.isArray(bootJson.calendars) && bootJson.calendars.length >= 3);

    // Logout clears cookie
    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    const clearedCookies =
      typeof logoutRes.headers.getSetCookie === 'function'
        ? logoutRes.headers.getSetCookie()
        : [logoutRes.headers.get('set-cookie')].filter(Boolean);
    assert.ok(clearedCookies.length >= 1);
    assert.match(clearedCookies[0], /Max-Age=0/i);

    // Cleared cookie is rejected
    const afterLogout = await fetch(`${srv.baseUrl}/api/bootstrap`, {
      headers: { cookie: clearedCookies[0].split(';')[0] },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('enforces first-run password setup, public_readonly visitor redaction, and password change session rotation', async () => {
    await srv.close();
    db.close();
    defaultAuthCookie = '';

    db = createDb(':memory:');
    db.seedIfEmpty('2026-03-10');
    db.saveTelegramConfig({
      enabled: true,
      botToken: '888888:SECRET_TG_TOKEN_XYZ',
      chatId: '-100777666',
    });
    srv = await startTestServer(db, { appPassword: '' });

    // 1. Fresh instance requires initial admin password setup & blocks all data/write endpoints
    const initStatus = await reqJson(srv.baseUrl, 'GET', '/api/auth/status');
    assert.deepEqual(initStatus.json, {
      enabled: true,
      setupRequired: true,
      authenticated: false,
      accessMode: 'private',
      passwordSource: 'none',
    });

    const blockedBoot = await reqJson(srv.baseUrl, 'GET', '/api/bootstrap');
    assert.equal(blockedBoot.status, 401);
    assert.equal(blockedBoot.json.setupRequired, true);

    const blockedWrite = await reqJson(srv.baseUrl, 'POST', '/api/calendars', {
      name: 'Unauthorized Cal',
    });
    assert.equal(blockedWrite.status, 401);

    // Short password (< 6 chars) rejected
    const shortSetup = await reqJson(srv.baseUrl, 'POST', '/api/auth/setup', {
      password: '123',
    });
    assert.equal(shortSetup.status, 400);

    // 2. Complete initial setup with private mode
    const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'first-admin-password', accessMode: 'private' }),
    });
    assert.equal(setupRes.status, 200);
    const adminCookie1 = extractSetCookiePair(setupRes);
    assert.ok(adminCookie1.startsWith('srcal_session='));

    // Second setup attempt must be rejected with 409 Conflict
    const dupSetup = await reqJson(srv.baseUrl, 'POST', '/api/auth/setup', {
      password: 'hijack-password',
    });
    assert.equal(dupSetup.status, 409);

    // 3. Switch to public_readonly mode as admin
    const switchMode = await reqJson(
      srv.baseUrl,
      'PUT',
      '/api/auth/settings',
      { accessMode: 'public_readonly' },
      { cookie: adminCookie1 },
    );
    assert.equal(switchMode.status, 200);
    assert.equal(switchMode.json.accessMode, 'public_readonly');

    // Unauthenticated visitor CAN view bootstrap & calendar-view, with private fields redacted!
    const visitorBoot = await reqJson(
      srv.baseUrl,
      'GET',
      '/api/bootstrap?year=2026&month=3',
      undefined,
      { cookie: '' },
    );
    assert.equal(visitorBoot.status, 200);
    assert.equal(visitorBoot.json.readOnly, true);
    assert.ok(visitorBoot.json.servers.length >= 6);
    for (const s of visitorBoot.json.servers) {
      assert.equal(s.ip, '', 'visitor must not see server IP');
      assert.equal(s.renewal_url, '', 'visitor must not see renewal_url');
      assert.equal(s.notes, '', 'visitor must not see private notes');
    }
    assert.equal(visitorBoot.json.telegram.chatId, '', 'visitor must not see TG chatId');
    assert.equal(visitorBoot.json.telegram.botTokenMasked, '', 'visitor must not see masked token');
    assert.equal(visitorBoot.json.telegram.hasBotToken, false);

    // Visitor cannot probe hidden IPs via /api/servers?search=
    const ipProbe = await reqJson(
      srv.baseUrl,
      'GET',
      '/api/servers?search=45.76.192.14',
      undefined,
      { cookie: '' },
    );
    assert.equal(ipProbe.status, 200);
    assert.equal(ipProbe.json.servers.length, 0, 'search must not leak redacted IP addresses');

    // Visitor CANNOT mutate anything or access admin-only GET endpoints
    for (const [m, p, payload] of [
      ['POST', '/api/calendars', { name: 'Hack' }],
      ['POST', '/api/servers', { calendar_id: 'cal_prod', name: 'Hack', amount: 1, next_renewal_date: '2026-03-20' }],
      ['POST', '/api/servers/srv_tokyo_db/renew', {}],
      ['PUT', '/api/settings/appearance', { preset: 'noir-mono', globalCss: '' }],
      ['PUT', '/api/settings/fx', { baseCurrency: 'USD' }],
      ['POST', '/api/data/clear', {}],
      ['GET', '/api/export', undefined],
      ['GET', '/api/settings/telegram', undefined],
      ['GET', '/api/reminders/logs', undefined],
    ]) {
      const blocked = await reqJson(srv.baseUrl, m, p, payload, { cookie: '' });
      assert.equal(blocked.status, 401, `expected 401 for visitor ${m} ${p}, got ${blocked.status}`);
    }

    // 4. Admin password change rotates sessionVersion and invalidates old session cookie
    const badPwChange = await reqJson(
      srv.baseUrl,
      'PUT',
      '/api/auth/settings',
      { currentPassword: 'wrong', newPassword: 'second-admin-password' },
      { cookie: adminCookie1 },
    );
    assert.equal(badPwChange.status, 401);

    const pwChangeRes = await fetch(`${srv.baseUrl}/api/auth/settings`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie1,
      },
      body: JSON.stringify({
        currentPassword: 'first-admin-password',
        newPassword: 'second-admin-password',
        accessMode: 'private',
      }),
    });
    assert.equal(pwChangeRes.status, 200);
    const adminCookie2 = extractSetCookiePair(pwChangeRes);
    assert.ok(adminCookie2 && adminCookie2 !== adminCookie1);

    // Old cookie is immediately rejected in private mode
    const oldCookieRes = await reqJson(
      srv.baseUrl,
      'GET',
      '/api/bootstrap',
      undefined,
      { cookie: adminCookie1 },
    );
    assert.equal(oldCookieRes.status, 401);

    // New cookie succeeds & export never leaks security passwordHash
    const exported = await reqJson(srv.baseUrl, 'GET', '/api/export', undefined, {
      cookie: adminCookie2,
    });
    assert.equal(exported.status, 200);
    assert.equal(exported.json.settings?.security, undefined);
    assert.ok(!JSON.stringify(exported.json).includes('passwordHash'));
  });

  it('enforces login brute-force rate limiting (429), cross-origin CSRF rejection (403), SSRF blocking (400), ETag 304, and auto-renew rollover', async () => {
    // 1. Static asset ETag + 304 Not Modified negotiation
    const cssFirst = await fetch(`${srv.baseUrl}/css/swiss-default.css`);
    assert.equal(cssFirst.status, 200);
    const etag = cssFirst.headers.get('etag');
    assert.ok(etag, 'static asset response must include ETag');
    const cssSecond = await fetch(`${srv.baseUrl}/css/swiss-default.css`, {
      headers: { 'if-none-match': etag },
    });
    assert.equal(cssSecond.status, 304);
    assert.equal(await cssSecond.text(), '');

    // 2. Cross-origin CSRF attempt with valid session cookie is rejected (403)
    const csrfAttempt = await fetch(`${srv.baseUrl}/api/calendars`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: defaultAuthCookie,
        origin: 'https://evil-attacker.example',
      },
      body: JSON.stringify({ name: 'CSRF Cal' }),
    });
    assert.equal(csrfAttempt.status, 403);

    // Same-origin header succeeds
    const sameOriginRes = await fetch(`${srv.baseUrl}/api/calendars`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: defaultAuthCookie,
        origin: srv.baseUrl,
      },
      body: JSON.stringify({ name: 'Same Origin Cal', color: '#111111' }),
    });
    assert.equal(sameOriginRes.status, 201);
    const createdCal = (await sameOriginRes.json()).calendar;

    // 3. Telegram apiBase SSRF guard rejects localhost and cloud metadata IPs
    for (const badBase of [
      'http://127.0.0.1:9000',
      'http://localhost:8080',
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal',
    ]) {
      const ssrfRes = await reqJson(srv.baseUrl, 'PUT', '/api/settings/telegram', {
        apiBase: badBase,
      });
      assert.equal(ssrfRes.status, 400, `expected 400 for internal apiBase ${badBase}`);
    }

    // 4. Auto-renew past-due server automatically advances on /api/bootstrap
    const pastAutoRes = await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: createdCal.id,
      name: 'Auto-Streaming-Sub',
      amount: 15,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2025-01-20',
      auto_renew: true,
    });
    assert.equal(pastAutoRes.status, 201);
    const pastAutoId = pastAutoRes.json.server.id;

    const bootAfterAuto = await reqJson(srv.baseUrl, 'GET', '/api/bootstrap');
    assert.equal(bootAfterAuto.status, 200);
    const rolledSrv = bootAfterAuto.json.servers.find((s) => s.id === pastAutoId);
    assert.ok(
      rolledSrv.next_renewal_date >= bootAfterAuto.json.today,
      `expected auto-renew server to roll forward >= ${bootAfterAuto.json.today}, got ${rolledSrv.next_renewal_date}`,
    );

    // 5. Per-IP login rate limiter triggers 429 after 8 failed attempts
    for (let i = 0; i < 8; i += 1) {
      const failLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.88',
        },
        body: JSON.stringify({ password: `wrong-attempt-${i}` }),
      });
      assert.equal(failLogin.status, 401);
    }

    const rateLimited = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.88',
      },
      body: JSON.stringify({ password: 'admin-init-password' }),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get('retry-after'));

    // Another client IP is unaffected and can still log in normally
    const cleanIpLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.99',
      },
      body: JSON.stringify({ password: 'admin-init-password' }),
    });
    assert.equal(cleanIpLogin.status, 200);
  });

  it('compresses static & API payloads with br/gzip, caches versioned assets immutably, and injects safe bootstrap into GET /', async () => {
    const zlib = await import('node:zlib');

    // 1. Versioned CSS returns Brotli compression and immutable Cache-Control
    const brCss = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: srv.port,
          method: 'GET',
          path: '/css/swiss-default.css?v=20261228',
          headers: { 'accept-encoding': 'gzip, deflate, br' },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              buf: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(brCss.status, 200);
    assert.equal(brCss.headers['content-encoding'], 'br');
    assert.match(String(brCss.headers['cache-control'] || ''), /immutable/i);
    const decodedCss = zlib.brotliDecompressSync(brCss.buf).toString('utf8');
    assert.ok(decodedCss.includes('--bg-page'), 'brotli CSS must decompress cleanly');
    assert.ok(brCss.buf.length < decodedCss.length / 3, 'brotli CSS should compress > 3x');

    // 2. Unauthenticated GET / in private mode injects authRequired without leaking any server names
    const unauthHtmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(unauthHtmlRes.status, 200);
    assert.match(String(unauthHtmlRes.headers.get('cache-control') || ''), /private,\s*no-store/i);
    const unauthHtml = await unauthHtmlRes.text();
    const unauthMatch = /<script id="__srcal_bootstrap__" type="application\/json">([\s\S]*?)<\/script>/.exec(
      unauthHtml,
    );
    assert.ok(unauthMatch, 'GET / must include injected bootstrap JSON tag');
    const unauthBoot = JSON.parse(unauthMatch[1]);
    assert.equal(unauthBoot.authRequired, true);
    assert.equal(unauthBoot.data, undefined);
    assert.ok(!unauthHtml.includes('Tokyo-01'), 'private unauthenticated HTML must never leak server data');

    // 3. Authenticated GET / injects live bootstrap data and safely escapes </script> to prevent XSS
    const cals = (await reqJson(srv.baseUrl, 'GET', '/api/calendars')).json.calendars;
    await reqJson(srv.baseUrl, 'POST', '/api/servers', {
      calendar_id: cals[0].id,
      name: 'Node </script><img src=x>',
      amount: 10,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-20',
    });

    const authedHtmlRes = await fetch(`${srv.baseUrl}/`, {
      headers: { cookie: defaultAuthCookie },
    });
    assert.equal(authedHtmlRes.status, 200);
    assert.match(String(authedHtmlRes.headers.get('cache-control') || ''), /private,\s*no-store/i);
    const authedHtml = await authedHtmlRes.text();
    assert.ok(!authedHtml.includes('Node </script>'), 'injected JSON must escape </script> tags');
    const authedMatch = /<script id="__srcal_bootstrap__" type="application\/json">([\s\S]*?)<\/script>/.exec(
      authedHtml,
    );
    assert.ok(authedMatch, 'authenticated GET / must embed bootstrap JSON');
    const authedBoot = JSON.parse(authedMatch[1]);
    assert.equal(authedBoot.ok, true);
    assert.equal(authedBoot.auth.authenticated, true);
    assert.ok(authedBoot.data.servers.some((s) => s.name === 'Node </script><img src=x>'));
  });
});
