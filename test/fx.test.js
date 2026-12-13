import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import {
  SUPPORTED_FX_CODES,
  fetchLiveFxRates,
  isFxStale,
  syncFxRates,
} from '../src/fx.js';

const MOCK_PRIMARY_RATES = {
  CNY: 1,
  USD: 0.14969, // 1 / 0.14969 = 6.680473... -> 6.6805
  EUR: 0.128205, // 1 / 0.128205 = 7.8000... -> 7.8
  HKD: 1.075269, // 1 / 1.075269 = 0.9300... -> 0.93
  GBP: 0.10929, // 1 / 0.10929 = 9.149968... -> 9.15
  JPY: 24.13127, // 1 / 24.13127 = 0.041440... -> 0.04144
};

const MOCK_FALLBACK_RATES = {
  USD: 0.14, // 1 / 0.14 = 7.1429
  EUR: 0.125, // 1 / 0.125 = 8
  HKD: 1.08, // 1 / 1.08 = 0.9259
  GBP: 0.11, // 1 / 0.11 = 9.0909
  JPY: 21.5, // 1 / 21.5 = 0.04651
};

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function startTestServer(db, options = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(createApp(db, options));
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

describe('fetchLiveFxRates (primary + fallback + error handling)', () => {
  it('parses primary open.er-api.com response and accurately inverts 1 / apiRate to CNY base', async () => {
    const calledUrls = [];
    const fetchImpl = async (url) => {
      calledUrls.push(String(url));
      assert.match(String(url), /open\.er-api\.com\/v6\/latest\/CNY/);
      return jsonResp({
        result: 'success',
        time_last_update_utc: 'Sun, 13 Dec 2026 00:00:01 +0000',
        base_code: 'CNY',
        rates: MOCK_PRIMARY_RATES,
      });
    };

    const res = await fetchLiveFxRates({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(calledUrls.length, 1);
    assert.match(res.provider, /open\.er-api\.com/i);
    assert.equal(res.rates.CNY, 1);
    assert.equal(res.rates.USD, 6.6805);
    assert.equal(res.rates.EUR, 7.8);
    assert.equal(res.rates.HKD, 0.93);
    assert.equal(res.rates.GBP, 9.15);
    assert.equal(res.rates.JPY, 0.04144);
    for (const code of SUPPORTED_FX_CODES) {
      assert.ok(Number.isFinite(res.rates[code]) && res.rates[code] > 0, `rate valid for ${code}`);
    }
  });

  it('automatically falls back to api.frankfurter.dev when primary returns HTTP 500 or network error', async () => {
    const calledUrls = [];
    const fetchImpl = async (url) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.includes('open.er-api.com')) {
        return jsonResp({ result: 'error' }, 500);
      }
      if (u.includes('frankfurter.dev')) {
        return jsonResp({
          amount: 1,
          base: 'CNY',
          date: '2026-12-12',
          rates: MOCK_FALLBACK_RATES,
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const res = await fetchLiveFxRates({ fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(calledUrls.length, 2);
    assert.match(res.provider, /frankfurter\.dev/i);
    assert.equal(res.rates.CNY, 1);
    assert.equal(res.rates.USD, 7.1429);
    assert.equal(res.rates.EUR, 8);
    assert.equal(res.rates.JPY, 0.04651);

    // Also test network exception on primary
    const calledUrls2 = [];
    const fetchNetErr = async (url) => {
      const u = String(url);
      calledUrls2.push(u);
      if (u.includes('open.er-api.com')) {
        throw new Error('ECONNRESET');
      }
      return jsonResp({
        base: 'CNY',
        date: '2026-12-12',
        rates: MOCK_FALLBACK_RATES,
      });
    };
    const res2 = await fetchLiveFxRates({ fetchImpl: fetchNetErr });
    assert.equal(res2.ok, true);
    assert.equal(calledUrls2.length, 2);
    assert.equal(res2.rates.USD, 7.1429);
  });

  it('returns ok: false cleanly without throwing when BOTH providers fail', async () => {
    const fetchBothFail = async (url) => {
      if (String(url).includes('open.er-api.com')) {
        return new Response('Upstream Error', { status: 503 });
      }
      throw new Error('Network unreachable');
    };

    const res = await fetchLiveFxRates({ fetchImpl: fetchBothFail });
    assert.equal(res.ok, false);
    assert.ok(typeof res.error === 'string' && res.error.length > 0);
  });
});

describe('isFxStale & syncFxRates interval / autoUpdate / preservation', () => {
  let db;

  beforeEach(() => {
    db = createDb(':memory:');
    db.seedIfEmpty('2026-12-13');
  });

  afterEach(() => {
    db.close();
  });

  it('evaluates staleness accurately against autoUpdate and updateIntervalHours', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    assert.equal(isFxStale({ autoUpdate: true, updateIntervalHours: 24, lastUpdatedAt: '' }, now), true);
    assert.equal(
      isFxStale(
        { autoUpdate: true, updateIntervalHours: 24, lastUpdatedAt: '2026-12-13T10:00:00Z' },
        now,
      ),
      false,
    );
    assert.equal(
      isFxStale(
        { autoUpdate: true, updateIntervalHours: 24, lastUpdatedAt: '2026-12-12T11:59:59Z' },
        now,
      ),
      true,
    );
    assert.equal(isFxStale({ autoUpdate: false, updateIntervalHours: 24, lastUpdatedAt: '' }, now), false);
  });

  it('skips re-fetch within interval unless force: true, respects autoUpdate: false, and preserves valid rates on failure', async () => {
    let calls = 0;
    const mockFetchOk = async () => {
      calls += 1;
      return jsonResp({
        result: 'success',
        time_last_update_utc: 'Sun, 13 Dec 2026 00:00:01 +0000',
        rates: MOCK_PRIMARY_RATES,
      });
    };

    const t0 = new Date('2026-12-13T02:00:00Z');
    const r1 = await syncFxRates(db, { force: false, now: t0, fetchImpl: mockFetchOk });
    assert.equal(r1.ok, true);
    assert.equal(r1.updated, true);
    assert.equal(calls, 1);
    assert.equal(r1.fx.rates.USD, 6.6805);
    assert.equal(r1.fx.lastUpdatedAt, t0.toISOString());
    assert.equal(r1.fx.lastError, '');

    // 2 hours later -> fresh -> should NOT re-fetch
    const t1 = new Date('2026-12-13T04:00:00Z');
    const r2 = await syncFxRates(db, { force: false, now: t1, fetchImpl: mockFetchOk });
    assert.equal(r2.ok, true);
    assert.equal(r2.updated, false);
    assert.equal(calls, 1);

    // Force refresh -> fetches even though fresh
    const r3 = await syncFxRates(db, { force: true, now: t1, fetchImpl: mockFetchOk });
    assert.equal(r3.ok, true);
    assert.equal(r3.updated, true);
    assert.equal(calls, 2);

    // Disable autoUpdate -> stale check does not fetch when force: false
    db.saveFxConfig({ autoUpdate: false });
    const tLater = new Date('2026-12-20T04:00:00Z');
    const r4 = await syncFxRates(db, { force: false, now: tLater, fetchImpl: mockFetchOk });
    assert.equal(r4.ok, true);
    assert.equal(r4.updated, false);
    assert.equal(calls, 2);

    // Upstream failure preserves previously saved valid rates & records lastError
    const failingFetch = async () => {
      throw new Error('DNS failed');
    };
    const rFail = await syncFxRates(db, { force: true, now: tLater, fetchImpl: failingFetch });
    assert.equal(rFail.ok, false);
    assert.equal(rFail.updated, false);
    assert.ok(rFail.error.length > 0);
    const afterFail = db.getFxConfig();
    assert.equal(afterFail.rates.USD, 6.6805, 'must preserve existing valid rates on failure');
    assert.ok(afterFail.lastError.length > 0, 'must persist lastError on failure');
  });
});

describe('POST /api/settings/fx/refresh HTTP endpoint', () => {
  let db;
  let srv;

  beforeEach(() => {
    db = createDb(':memory:');
    db.seedIfEmpty('2026-12-13');
  });

  afterEach(async () => {
    if (srv) {
      await srv.close();
      srv = null;
    }
    db.close();
  });

  it('returns 200 on live refresh, persists rates, recalculates monthlyAverage, and returns 502 on upstream failure preserving rates', async () => {
    let shouldFail = false;
    const mockFetch = async () => {
      if (shouldFail) {
        return new Response('Bad Gateway', { status: 503 });
      }
      return jsonResp({
        result: 'success',
        time_last_update_utc: 'Sun, 13 Dec 2026 00:00:01 +0000',
        rates: MOCK_PRIMARY_RATES,
      });
    };

    srv = await startTestServer(db, { fetchImpl: mockFetch });

    const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'fx-admin-password' }),
    });
    assert.equal(setupRes.status, 200);
    const cookieList =
      typeof setupRes.headers.getSetCookie === 'function'
        ? setupRes.headers.getSetCookie()
        : [setupRes.headers.get('set-cookie')].filter(Boolean);
    const adminCookie = cookieList[0].split(';')[0];

    const beforeBoot = await (
      await fetch(`${srv.baseUrl}/api/bootstrap?year=2026&month=12`, {
        headers: { cookie: adminCookie },
      })
    ).json();
    const beforeMonthly = beforeBoot.summary.monthlyAverage;

    // 1. Trigger manual refresh -> 200 OK
    const refreshRes = await fetch(`${srv.baseUrl}/api/settings/fx/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: '{}',
    });
    assert.equal(refreshRes.status, 200);
    const refreshJson = await refreshRes.json();
    assert.equal(refreshJson.ok, true);
    assert.equal(refreshJson.updated, true);
    assert.match(refreshJson.provider, /open\.er-api\.com/i);
    assert.equal(refreshJson.fx.rates.USD, 6.6805);
    assert.equal(refreshJson.fx.lastError, '');

    // Verify monthlyAverage recalculated with refreshed rates
    const afterBoot = await (
      await fetch(`${srv.baseUrl}/api/bootstrap?year=2026&month=12`, {
        headers: { cookie: adminCookie },
      })
    ).json();
    assert.notEqual(afterBoot.summary.monthlyAverage, beforeMonthly);

    // 2. Trigger refresh when upstream fails -> 502 while preserving valid rates
    shouldFail = true;
    const failRes = await fetch(`${srv.baseUrl}/api/settings/fx/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: '{}',
    });
    assert.equal(failRes.status, 502);
    const failJson = await failRes.json();
    assert.equal(failJson.ok, false);
    assert.equal(failJson.updated, false);
    assert.ok(failJson.error);
    assert.equal(failJson.fx.rates.USD, 6.6805, 'must preserve valid USD rate after 502');
    assert.ok(failJson.fx.lastError.length > 0);

    // 3. PUT /api/settings/fx accepts autoUpdate & updateIntervalHours
    const putFx = await fetch(`${srv.baseUrl}/api/settings/fx`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        baseCurrency: 'USD',
        autoUpdate: false,
        updateIntervalHours: 12,
        rates: { CNY: 1, USD: 7.1 },
      }),
    });
    assert.equal(putFx.status, 200);
    const putFxJson = await putFx.json();
    assert.equal(putFxJson.baseCurrency, 'USD');
    assert.equal(putFxJson.autoUpdate, false);
    assert.equal(putFxJson.updateIntervalHours, 12);
    assert.equal(putFxJson.rates.USD, 7.1);
  });

  it('protects POST /api/settings/fx/refresh with APP_PASSWORD when auth is enabled', async () => {
    srv = await startTestServer(db, {
      appPassword: 'fx-guard-password',
      fetchImpl: async () =>
        jsonResp({ result: 'success', rates: MOCK_PRIMARY_RATES }),
    });

    const unauth = await fetch(`${srv.baseUrl}/api/settings/fx/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauth.status, 401);
  });
});
