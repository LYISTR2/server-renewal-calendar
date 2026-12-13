/**
 * Free, zero-API-key live Exchange Rate sync engine.
 * Primary: open.er-api.com (CNY base)
 * Fallback: api.frankfurter.dev (ECB CNY base)
 *
 * Pure Web Standard module (zero Node-only imports) — runs identically on
 * Cloudflare Workers and Node.js.
 */

export const SUPPORTED_FX_CODES = Object.freeze(['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY']);

export const FX_PRIMARY_URL = 'https://open.er-api.com/v6/latest/CNY';
export const FX_FALLBACK_URL =
  'https://api.frankfurter.dev/v1/latest?base=CNY&symbols=USD,EUR,HKD,GBP,JPY';

export function roundFxRate(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n < 0.5) {
    return Math.round(n * 100_000) / 100_000;
  }
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Convert CNY-based API rates (`1 CNY = apiRates[CODE]`) to the app's convention
 * (`1 unit of CODE = rates[CODE] CNY`, with `rates.CNY = 1`).
 */
export function convertApiRatesToCnyBase(apiRates) {
  if (!apiRates || typeof apiRates !== 'object') return null;

  const converted = { CNY: 1 };
  for (const code of SUPPORTED_FX_CODES) {
    if (code === 'CNY') continue;
    const raw = Number(apiRates[code]);
    if (!Number.isFinite(raw) || raw <= 0) {
      return null;
    }
    const cnyPerUnit = roundFxRate(1 / raw);
    if (!Number.isFinite(cnyPerUnit) || cnyPerUnit <= 0) {
      return null;
    }
    converted[code] = cnyPerUnit;
  }
  return converted;
}

async function fetchJsonWithTimeout(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveFxRates({
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  const activeFetch = fetchImpl || globalThis.fetch;
  const errors = [];

  // 1. Primary provider: open.er-api.com
  try {
    const data = await fetchJsonWithTimeout(FX_PRIMARY_URL, activeFetch, timeoutMs);
    if (data?.result !== 'success') {
      throw new Error(data?.['error-type'] ? `API error: ${data['error-type']}` : 'Unexpected response');
    }
    const rates = convertApiRatesToCnyBase(data.rates);
    if (!rates) {
      throw new Error('Missing or invalid currency rates in response');
    }
    return {
      ok: true,
      provider: 'open.er-api.com',
      providerDate: String(data.time_last_update_utc || ''),
      rates,
    };
  } catch (err) {
    errors.push(`open.er-api.com: ${err?.message || String(err)}`);
  }

  // 2. Fallback provider: api.frankfurter.dev (ECB)
  try {
    const data = await fetchJsonWithTimeout(FX_FALLBACK_URL, activeFetch, timeoutMs);
    if (data?.base && String(data.base).toUpperCase() !== 'CNY') {
      throw new Error(`Unexpected base currency: ${data.base}`);
    }
    const rates = convertApiRatesToCnyBase(data?.rates);
    if (!rates) {
      throw new Error('Missing or invalid currency rates in response');
    }
    return {
      ok: true,
      provider: 'api.frankfurter.dev',
      providerDate: String(data?.date || ''),
      rates,
    };
  } catch (err) {
    errors.push(`api.frankfurter.dev: ${err?.message || String(err)}`);
  }

  return {
    ok: false,
    error: errors.join('; '),
  };
}

export function isFxStale(fxConfig, now = new Date()) {
  if (!fxConfig || fxConfig.autoUpdate === false) {
    return false;
  }
  if (!fxConfig.lastUpdatedAt) {
    return true;
  }
  const lastMs = Date.parse(fxConfig.lastUpdatedAt);
  if (!Number.isFinite(lastMs)) {
    return true;
  }
  const intervalHours = Math.min(168, Math.max(1, Number(fxConfig.updateIntervalHours) || 24));
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  return nowMs - lastMs >= intervalHours * 3_600_000;
}

export async function syncFxRates(
  db,
  { force = false, now = new Date(), fetchImpl, timeoutMs = 8000 } = {}
) {
  const activeFetch = fetchImpl || globalThis.fetch;
  const nowDate = now instanceof Date ? now : new Date(now);
  const current = await db.getFxConfig();

  if (!force) {
    if (current.autoUpdate === false) {
      return {
        ok: true,
        updated: false,
        skipped: true,
        reason: 'auto_update_disabled',
        fx: current,
      };
    }
    if (!isFxStale(current, nowDate)) {
      return {
        ok: true,
        updated: false,
        skipped: true,
        reason: 'fresh',
        fx: current,
      };
    }
  }

  const fetched = await fetchLiveFxRates({ fetchImpl: activeFetch, timeoutMs });
  if (!fetched.ok) {
    const saved = await db.saveFxConfig({ lastError: fetched.error });
    return {
      ok: false,
      updated: false,
      skipped: false,
      error: fetched.error,
      fx: saved,
    };
  }

  const mergedRates = {
    ...current.rates,
    ...fetched.rates,
    CNY: 1,
  };

  const saved = await db.saveFxConfig({
    rates: mergedRates,
    source: fetched.provider,
    lastUpdatedAt: nowDate.toISOString(),
    lastError: '',
  });

  return {
    ok: true,
    updated: true,
    skipped: false,
    provider: fetched.provider,
    providerDate: fetched.providerDate,
    fx: saved,
  };
}

export function startFxAutoSyncScheduler(
  db,
  { intervalMs = 3_600_000, initialDelayMs = 1500, fetchImpl, logger = console } = {}
) {
  let stopped = false;

  async function tick({ force = false } = {}) {
    if (stopped) return null;
    try {
      const result = await syncFxRates(db, {
        force,
        now: new Date(),
        fetchImpl: fetchImpl || globalThis.fetch,
      });
      if (result.updated) {
        logger.log(
          `[fx] Synced live exchange rates from ${result.provider} (USD=${result.fx.rates.USD}, EUR=${result.fx.rates.EUR})`
        );
      } else if (!result.ok) {
        logger.warn(`[fx] Live exchange rate sync failed (kept cached rates): ${result.error}`);
      }
      return result;
    } catch (err) {
      logger.error(`[fx] Unexpected error during FX sync: ${err?.message || String(err)}`);
      return null;
    }
  }

  const initialTimer = setTimeout(() => {
    void tick();
  }, initialDelayMs);
  if (typeof initialTimer.unref === 'function') {
    initialTimer.unref();
  }

  const intervalTimer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof intervalTimer.unref === 'function') {
    intervalTimer.unref();
  }

  return {
    stop() {
      stopped = true;
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
    },
    tick,
  };
}
