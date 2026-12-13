import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDb } from './db.js';
import { createApp } from './api.js';
import { startReminderScheduler } from './telegram.js';
import { startFxAutoSyncScheduler } from './fx.js';
import { getTodayInTimezone } from './renewal-math.js';

export { createApp } from './api.js';

export function startServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const port = Number(options.port ?? process.env.PORT ?? 3847);
  const logger = options.logger ?? console;
  const ownsDb = !options.db;
  const db = options.db || createDb(options.dbPath || process.env.DB_PATH || './data/renewals.db');

  if (options.seed === true) {
    const tg = db.getTelegramConfig(false);
    const today = getTodayInTimezone(tg.timezone || 'Asia/Shanghai');
    db.seedIfEmpty(today);
  } else {
    db.ensureInitialized();
  }

  const app = createApp(db, options);
  const server = http.createServer(app);
  const scheduler =
    options.enableScheduler === false
      ? { stop() {}, tick: async () => null }
      : startReminderScheduler(db, {
          fetchImpl: options.fetchImpl || fetch,
          logger,
        });

  const fxScheduler =
    options.enableScheduler === false || options.enableFxAutoSync === false
      ? { stop() {}, tick: async () => null }
      : startFxAutoSyncScheduler(db, {
          fetchImpl: options.fetchImpl || fetch,
          logger,
        });

  let closed = false;
  function shutdown(signal) {
    if (closed) return;
    closed = true;
    if (signal) {
      logger.log(`[server] Received ${signal}, shutting down gracefully...`);
    }
    try {
      scheduler.stop();
    } catch {
      // Ignore scheduler stop errors
    }
    try {
      fxScheduler.stop();
    } catch {
      // Ignore FX scheduler stop errors
    }
    server.close(() => {
      if (ownsDb) {
        try {
          db.close();
        } catch {
          // Ignore DB close errors
        }
      }
      if (signal) {
        process.exit(0);
      }
    });
    // Fallback exit in case keep-alive sockets linger during signal shutdown
    if (signal) {
      setTimeout(() => {
        if (ownsDb) {
          try {
            db.close();
          } catch {
            // Ignore
          }
        }
        process.exit(0);
      }, 5000).unref();
    }
  }

  server.listen(port, host, () => {
    const addr = server.address();
    const displayHost = typeof addr === 'object' && addr ? addr.address : host;
    const displayPort = typeof addr === 'object' && addr ? addr.port : port;
    logger.log(`[server] Server Renewal Calendar listening at http://${displayHost}:${displayPort}`);
  });

  if (options.registerSignals !== false) {
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  }

  return {
    server,
    db,
    scheduler,
    fxScheduler,
    close: () =>
      new Promise((resolve) => {
        if (closed) {
          resolve();
          return;
        }
        closed = true;
        try {
          scheduler.stop();
        } catch {
          // Ignore
        }
        try {
          fxScheduler.stop();
        } catch {
          // Ignore
        }
        server.close(() => {
          if (ownsDb) {
            try {
              db.close();
            } catch {
              // Ignore
            }
          }
          resolve();
        });
      }),
  };
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  startServer();
}
