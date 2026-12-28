/**
 * Cloudflare Workers entrypoint (ES Module format).
 * Handles /api/* requests via D1 + Web Standard router, delegates static assets to env.ASSETS,
 * and runs scheduled Telegram renewal reminder checks via Cron Triggers.
 */

import { createD1Db } from './db-d1.js';
import {
  buildInitialPageBootstrap,
  handleApiRequest,
  injectBootstrapIntoHtml,
  isMissingTableError,
} from './web-app.js';
import { runScheduledReminderTick } from './telegram.js';
import { isFxStale, syncFxRates } from './fx.js';

async function runWithLazyD1Init(db, fn) {
  try {
    return await fn(true);
  } catch (err) {
    if (!isMissingTableError(err)) {
      throw err;
    }
    await db.ensureInitialized();
    return await fn(false);
  }
}

function scheduleAsyncFxWarmup(db, fx, ctx) {
  if (fx && isFxStale(fx) && ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(
      syncFxRates(db, { force: false, fetchImpl: globalThis.fetch }).catch(() => {})
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const method = String(request.method || 'GET').toUpperCase();

      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        if (!env || !env.DB) {
          return new Response(
            JSON.stringify({ error: 'D1 database binding "DB" is not configured' }),
            {
              status: 500,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
              },
            }
          );
        }
        const db = createD1Db(env.DB, env);
        let bootstrapFx = null;

        let response;
        if (method === 'GET' || method === 'HEAD') {
          // Zero upfront DDL / app_initialized queries on initialized DBs; auto-heals fresh DBs on demand
          response = await runWithLazyD1Init(db, (rethrowMissingTable) =>
            handleApiRequest(request, {
              db,
              env,
              rethrowMissingTable,
              onBootstrapFx: (fx) => {
                bootstrapFx = fx;
              },
            })
          );
        } else {
          await db.ensureInitialized();
          response = await handleApiRequest(request, { db, env });
        }

        // Warm live FX rates asynchronously without blocking response or re-querying D1
        if (response.status === 200 && bootstrapFx) {
          scheduleAsyncFxWarmup(db, bootstrapFx, ctx);
        }

        return response;
      }

      if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        const isHtmlEntry =
          method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html');

        if (isHtmlEntry && env.DB) {
          const db = createD1Db(env.DB, env);
          // Fetch HTML template (without conditional headers so we always receive the full HTML body)
          // in parallel with a single D1 read batch for 1-RTT instant page hydration.
          const cleanAssetReq = new Request(request.url, { method: 'GET' });
          const [assetRes, bootResult] = await Promise.all([
            env.ASSETS.fetch(cleanAssetReq),
            runWithLazyD1Init(db, () => buildInitialPageBootstrap(request, { db, env })).catch(
              () => null
            ),
          ]);

          const contentType = assetRes.headers.get('content-type') || '';
          if (assetRes.status === 200 && /text\/html/i.test(contentType) && bootResult) {
            const html = await assetRes.text();
            const injected = injectBootstrapIntoHtml(html, bootResult.envelope);
            if (injected !== null) {
              if (bootResult.status === 200) {
                scheduleAsyncFxWarmup(db, bootResult.fx, ctx);
              }
              return new Response(injected, {
                status: 200,
                headers: {
                  'Content-Type': 'text/html; charset=utf-8',
                  'Cache-Control': 'private, no-store',
                  Vary: 'Cookie',
                  'X-Content-Type-Options': 'nosniff',
                },
              });
            }
            return new Response(html, {
              status: assetRes.status,
              headers: assetRes.headers,
            });
          }

          return assetRes;
        }

        return await env.ASSETS.fetch(request);
      }

      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'worker_fetch_error',
          url: request?.url || '',
          message: err?.message || String(err),
        })
      );
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  },

  async scheduled(controller, env, ctx) {
    void ctx;
    const scheduledTime = controller?.scheduledTime
      ? new Date(controller.scheduledTime)
      : new Date();
    try {
      if (!env || !env.DB) {
        console.error(
          JSON.stringify({
            event: 'cron_tick_error',
            cron: controller?.cron || '',
            scheduledTime: scheduledTime.toISOString(),
            error: 'D1 database binding "DB" is not configured',
          })
        );
        return;
      }

      const db = createD1Db(env.DB, env);
      await db.ensureInitialized();
      const result = await runScheduledReminderTick(db, {
        now: scheduledTime,
        fetchImpl: globalThis.fetch,
      });

      let fxResult = null;
      try {
        fxResult = await syncFxRates(db, {
          force: false,
          now: scheduledTime,
          fetchImpl: globalThis.fetch,
        });
      } catch (fxErr) {
        fxResult = {
          ok: false,
          updated: false,
          skipped: false,
          error: fxErr?.message || String(fxErr),
        };
      }

      console.log(
        JSON.stringify({
          event: 'cron_tick',
          cron: controller?.cron || '',
          scheduledTime: scheduledTime.toISOString(),
          ran: Boolean(result?.ran),
          reason: result?.reason || null,
          summary: result?.summary
            ? {
                todayYmd: result.summary.todayYmd,
                checked: result.summary.checked,
                matched: result.summary.matched,
                sent: result.summary.sent,
                skipped: result.summary.skipped,
                failed: result.summary.failed,
              }
            : null,
          fx: fxResult
            ? {
                ok: Boolean(fxResult.ok),
                updated: Boolean(fxResult.updated),
                skipped: Boolean(fxResult.skipped),
                reason: fxResult.reason || null,
                provider: fxResult.provider || null,
                error: fxResult.error || null,
              }
            : null,
        })
      );
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'cron_tick_error',
          cron: controller?.cron || '',
          scheduledTime: scheduledTime.toISOString(),
          message: err?.message || String(err),
        })
      );
    }
  },
};
