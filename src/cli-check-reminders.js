#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { createDb } from './db.js';
import { checkAndSendReminders } from './telegram.js';

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    force: false,
    dbPath: process.env.DB_PATH || undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '-n') {
      opts.dryRun = true;
    } else if (arg === '--force' || arg === '-f') {
      opts.force = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--db' && i + 1 < argv.length) {
      opts.dbPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--db=')) {
      opts.dbPath = arg.slice('--db='.length);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  return opts;
}

function printUsage() {
  console.log(
    [
      '用法: node src/cli-check-reminders.js [选项]',
      '',
      '选项:',
      '  --dry-run, -n   仅预览将发送的提醒，不实际发送或写入发送记录',
      '  --force, -f     忽略已发送去重与启用开关，强制发送提醒',
      '  --db <path>     指定 SQLite 数据库文件路径（默认使用 DB_PATH 或 ./data/renewals.db）',
      '  --help, -h      显示帮助信息',
    ].join('\n'),
  );
}

export async function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err.message }, null, 2));
    return 1;
  }

  if (opts.help) {
    printUsage();
    return 0;
  }

  const db = opts.dbPath ? createDb(opts.dbPath) : createDb();
  try {
    const summary = await checkAndSendReminders(db, {
      dryRun: opts.dryRun,
      force: opts.force,
    });
    console.log(JSON.stringify(summary, null, 2));
    return summary.ok ? 0 : 1;
  } catch (err) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: err?.message || String(err),
        },
        null,
        2,
      ),
    );
    return 1;
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close error on shutdown.
    }
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const code = await runCli();
  process.exit(code);
}
