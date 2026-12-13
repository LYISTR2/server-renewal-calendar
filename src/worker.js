/**
 * Cloudflare Workers entrypoint (ES Module format).
 * Handles /api/* requests via D1 + Web Standard router, delegates static assets to env.ASSETS,
 * and runs scheduled Telegram renewal reminder checks via Cron Triggers.
 */

import { createD1Db } from './db-d1.js';
import { handleApiRequest } from './web-app.js';
import { runScheduledReminderTick } from './telegram.js';
import { isFxStale, syncFxRates } from './fx.js';

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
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
        await db.ensureInitialized();
        const response = await handleApiRequest(request, { db, env });

        // Warm live FX rates asynchronously on first /api/bootstrap without blocking first paint
        if (
          url.pathname.replace(/\/+$/, '') === '/api/bootstrap' &&
          response.status === 200 &&
          ctx &&
          typeof ctx.waitUntil === 'function'
        ) {
          const fx = await db.getFxConfig();
          if (isFxStale(fx)) {
            ctx.waitUntil(
              syncFxRates(db, { force: false, fetchImpl: globalThis.fetch }).catch(() => {})
            );
          }
        }

        return response;
      }

      if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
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
