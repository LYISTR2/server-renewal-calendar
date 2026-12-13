import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';
import { advanceRenewalDate, getTodayInTimezone, addDays } from '../src/renewal-math.js';
import {
  escapeHtml,
  formatReminderMessage,
  sendTelegramMessage,
  sendTestMessage,
  findDueServersForReminder,
  checkAndSendReminders,
  runScheduledReminderTick,
  startReminderScheduler,
} from '../src/telegram.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_SCRIPT = path.resolve(__dirname, '../src/cli-check-reminders.js');

/**
 * Local mock Telegram Bot API HTTP server on an ephemeral localhost port.
 */
function createMockTelegramServer() {
  const requests = [];
  let nextResponse = null;
  let msgSeq = 1000;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        body = rawBody;
      }

      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });

      if (typeof nextResponse === 'function') {
        const custom = nextResponse({ req, body, requests });
        res.writeHead(custom.status ?? 200, {
          'Content-Type': 'application/json',
        });
        res.end(
          typeof custom.body === 'string'
            ? custom.body
            : JSON.stringify(custom.body),
        );
        return;
      }

      if (nextResponse) {
        const custom = nextResponse;
        nextResponse = null;
        res.writeHead(custom.status ?? 200, {
          'Content-Type': 'application/json',
        });
        res.end(
          typeof custom.body === 'string'
            ? custom.body
            : JSON.stringify(custom.body),
        );
        return;
      }

      msgSeq += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          result: {
            message_id: msgSeq,
            chat: { id: body?.chat_id },
            text: body?.text,
          },
        }),
      );
    });
  });

  return {
    requests,
    setNextResponse(resp) {
      nextResponse = resp;
    },
    clear() {
      requests.length = 0;
      nextResponse = null;
    },
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      return `http://127.0.0.1:${port}`;
    },
    async close() {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function createSeededTestDb(apiBase, overrides = {}) {
  const db = createDb(':memory:');
  const cal = db.createCalendar({
    name: '生产集群',
    color: '#111111',
    description: '核心线上服务器',
  });

  db.saveFxConfig({
    baseCurrency: 'CNY',
    rates: {
      CNY: 1,
      USD: 7.25,
      EUR: 7.85,
      HKD: 0.93,
      GBP: 9.15,
      JPY: 0.048,
    },
  });

  db.saveTelegramConfig({
    enabled: true,
    botToken: '123456789:TEST_BOT_SECRET_TOKEN_XYZ',
    chatId: '-10099887766',
    apiBase,
    remindDaysBefore: 2,
    catchUpWindow: true,
    dailyCheckTime: '09:00',
    timezone: 'Asia/Shanghai',
    messageTemplate: '',
    ...overrides,
  });

  return { db, cal };
}

describe('Telegram Bot & Reminder Scheduler', () => {
  const mockTg = createMockTelegramServer();
  let apiBase;

  before(async () => {
    apiBase = await mockTg.start();
  });

  after(async () => {
    await mockTg.close();
  });

  beforeEach(() => {
    mockTg.clear();
  });

  it('1. exact 2-day advance trigger: due in 2 days triggers, due in 3 days does not', async () => {
    const { db, cal } = createSeededTestDb(apiBase);
    try {
      // 2026-05-10 10:00 Asia/Shanghai
      const now = new Date('2026-05-10T02:00:00.000Z');

      const sDue2 = db.createServer({
        calendar_id: cal.id,
        name: 'Tokyo-Prod-01',
        provider: 'Vultr',
        region: 'Tokyo',
        ip: '203.0.113.10',
        amount: 12,
        currency: 'USD',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        auto_renew: 0,
        status: 'active',
        remind_enabled: 1,
        renewal_url: 'https://my.vultr.com/subs/123',
        notes: '核心网关',
      });

      db.createServer({
        calendar_id: cal.id,
        name: 'Frankfurt-Prod-02',
        provider: 'Hetzner',
        amount: 20,
        currency: 'EUR',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-13',
        status: 'active',
        remind_enabled: 1,
      });

      const due = await findDueServersForReminder(db, { now });
      assert.equal(due.length, 1);
      assert.equal(due[0].server.id, sDue2.id);
      assert.equal(due[0].daysLeft, 2);
      assert.equal(due[0].alreadySent, false);

      const summary = await checkAndSendReminders(db, { now });
      assert.equal(summary.ok, true);
      assert.equal(summary.todayYmd, '2026-05-10');
      assert.equal(summary.checked, 2);
      assert.equal(summary.matched, 1);
      assert.equal(summary.sent, 1);
      assert.equal(summary.skipped, 0);
      assert.equal(summary.failed, 0);
      assert.equal(summary.results[0].action, 'sent');

      assert.equal(mockTg.requests.length, 1);
      assert.equal(
        mockTg.requests[0].url,
        '/bot123456789:TEST_BOT_SECRET_TOKEN_XYZ/sendMessage',
      );
      assert.equal(mockTg.requests[0].body.chat_id, '-10099887766');
      assert.equal(mockTg.requests[0].body.parse_mode, 'HTML');
      assert.equal(mockTg.requests[0].body.disable_web_page_preview, true);
      assert.match(mockTg.requests[0].body.text, /Tokyo-Prod-01/);
      assert.match(mockTg.requests[0].body.text, /提前 2 天续费提醒/);
      assert.match(mockTg.requests[0].body.text, /\$12\.00 USD/);
      assert.match(mockTg.requests[0].body.text, /¥87\.00 CNY/);
    } finally {
      db.close();
    }
  });

  it('2. catch-up window sends for 1-day and 0-day due servers, while strict mode only matches exact lead days', async () => {
    const { db, cal } = createSeededTestDb(apiBase, {
      remindDaysBefore: 2,
      catchUpWindow: true,
    });
    try {
      const now = new Date('2026-05-10T02:00:00.000Z'); // 2026-05-10 CST

      db.createServer({
        calendar_id: cal.id,
        name: 'Overdue-Server',
        amount: 50,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-09', // -1 day
        status: 'active',
        remind_enabled: 1,
      });
      db.createServer({
        calendar_id: cal.id,
        name: 'Due-Today',
        amount: 60,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-10', // 0 days
        status: 'active',
        remind_enabled: 1,
      });
      db.createServer({
        calendar_id: cal.id,
        name: 'Due-Tomorrow',
        amount: 70,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-11', // 1 day
        status: 'active',
        remind_enabled: 1,
      });
      db.createServer({
        calendar_id: cal.id,
        name: 'Due-In-2-Days',
        amount: 80,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12', // 2 days
        status: 'active',
        remind_enabled: 1,
      });

      // Catch-up mode ON: matches 0, 1, 2 days (not overdue -1)
      const catchUpMatches = await findDueServersForReminder(db, { now });
      assert.deepEqual(
        catchUpMatches.map((m) => [m.server.name, m.daysLeft]),
        [
          ['Due-Today', 0],
          ['Due-Tomorrow', 1],
          ['Due-In-2-Days', 2],
        ],
      );

      // Strict mode OFF: matches ONLY exact 2 days
      db.saveTelegramConfig({ catchUpWindow: false });
      const strictMatches = await findDueServersForReminder(db, { now });
      assert.deepEqual(
        strictMatches.map((m) => [m.server.name, m.daysLeft]),
        [['Due-In-2-Days', 2]],
      );

      // Re-enable catch-up and verify actual send includes urgent today badge
      db.saveTelegramConfig({ catchUpWindow: true });
      const summary = await checkAndSendReminders(db, { now });
      assert.equal(summary.sent, 3);
      assert.equal(mockTg.requests.length, 3);
      assert.match(mockTg.requests[0].body.text, /服务器今日到期/);
      assert.match(mockTg.requests[1].body.text, /提前 1 天续费提醒/);
      assert.match(mockTg.requests[2].body.text, /提前 2 天续费提醒/);
    } finally {
      db.close();
    }
  });

  it('3. strict deduplication prevents repeat sends in same cycle, then sends again after advancing cycle', async () => {
    const { db, cal } = createSeededTestDb(apiBase);
    try {
      const nowCycle1 = new Date('2026-05-10T02:00:00.000Z'); // 2026-05-10 CST

      const server = db.createServer({
        calendar_id: cal.id,
        name: 'Dedup-Node-01',
        amount: 100,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'active',
        remind_enabled: 1,
      });

      // Run 1: sends
      const run1 = await checkAndSendReminders(db, { now: nowCycle1 });
      assert.equal(run1.sent, 1);
      assert.equal(run1.skipped, 0);
      assert.equal(mockTg.requests.length, 1);

      // Run 2 (same day): deduplicated
      const run2 = await checkAndSendReminders(db, { now: nowCycle1 });
      assert.equal(run2.sent, 0);
      assert.equal(run2.skipped, 1);
      assert.equal(run2.results[0].action, 'skipped_already_sent');
      assert.equal(mockTg.requests.length, 1);

      // Run 3 (next day inside catch-up window, still same renewal cycle): still deduplicated!
      const nextDay = new Date('2026-05-11T02:00:00.000Z');
      const run3 = await checkAndSendReminders(db, { now: nextDay });
      assert.equal(run3.sent, 0);
      assert.equal(run3.skipped, 1);
      assert.equal(mockTg.requests.length, 1);

      // Force re-send should succeed without hitting UNIQUE constraint error and log 'resent'
      const forced = await checkAndSendReminders(db, {
        now: nextDay,
        force: true,
      });
      assert.equal(forced.ok, true);
      assert.equal(forced.sent, 1);
      assert.equal(mockTg.requests.length, 2);
      const forcedLogs = db.listNotificationLogs(10);
      assert.ok(forcedLogs.some((l) => l.status === 'sent'));
      assert.ok(forcedLogs.some((l) => l.status === 'resent'));

      // Advance renewal date by 1 cycle (2026-05-12 -> 2026-06-12)
      const nextRenewalDate = advanceRenewalDate(
        server.next_renewal_date,
        server.billing_cycle,
        server.custom_interval,
      );
      assert.equal(nextRenewalDate, '2026-06-12');
      db.updateServer(server.id, { next_renewal_date: nextRenewalDate });

      // 2 days before new cycle (2026-06-10 CST): triggers again!
      const nowCycle2 = new Date('2026-06-10T02:00:00.000Z');
      const runCycle2 = await checkAndSendReminders(db, { now: nowCycle2 });
      assert.equal(runCycle2.ok, true);
      assert.equal(runCycle2.sent, 1);
      assert.equal(runCycle2.skipped, 0);
      assert.equal(mockTg.requests.length, 3);
      assert.match(mockTg.requests[2].body.text, /2026-06-12/);
    } finally {
      db.close();
    }
  });

  it('4. respects per-server remind_days_override, remind_enabled = 0, and non-active statuses', async () => {
    const { db, cal } = createSeededTestDb(apiBase, {
      remindDaysBefore: 2,
      catchUpWindow: true,
    });
    try {
      const now = new Date('2026-05-10T02:00:00.000Z'); // 2026-05-10 CST

      // Override = 5 days, due in 4 days -> SHOULD trigger
      db.createServer({
        calendar_id: cal.id,
        name: 'Override-5-Days',
        amount: 300,
        currency: 'CNY',
        billing_cycle: 'yearly',
        next_renewal_date: '2026-05-14',
        status: 'active',
        remind_enabled: 1,
        remind_days_override: 5,
      });

      // Override = 0 days, due in 2 days -> should NOT trigger
      db.createServer({
        calendar_id: cal.id,
        name: 'Override-0-Days',
        amount: 50,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'active',
        remind_enabled: 1,
        remind_days_override: 0,
      });

      // remind_enabled = 0, due in 2 days -> should NOT trigger
      db.createServer({
        calendar_id: cal.id,
        name: 'Remind-Disabled',
        amount: 40,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'active',
        remind_enabled: 0,
      });

      // Paused server due in 2 days -> should NOT trigger
      db.createServer({
        calendar_id: cal.id,
        name: 'Paused-Server',
        amount: 40,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'paused',
        remind_enabled: 1,
      });

      const due = await findDueServersForReminder(db, { now });
      assert.equal(due.length, 1);
      assert.equal(due[0].server.name, 'Override-5-Days');
      assert.equal(due[0].daysLeft, 4);
      assert.equal(due[0].remindDaysBefore, 5);
    } finally {
      db.close();
    }
  });

  it('5. safely escapes HTML in default and custom templates and rejects unsafe URLs', () => {
    assert.equal(
      escapeHtml('<script>alert("xss")</script> & <b>bold</b>'),
      '&lt;script&gt;alert("xss")&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;',
    );

    const maliciousServer = {
      name: 'Prod <script>alert(1)</script> & Core',
      provider: 'AT&T <Cloud>',
      region: 'US-East',
      ip: '198.51.100.1',
      amount: 15.5,
      currency: 'USD',
      billing_cycle: 'custom_days',
      custom_interval: 45,
      next_renewal_date: '2026-05-12',
      auto_renew: 1,
      renewal_url: 'javascript:alert(1)',
      notes: '注意 <img src=x onerror=1> & 及时检查',
    };
    const maliciousCal = { name: 'A & B <Production>' };
    const fxConfig = {
      baseCurrency: 'CNY',
      rates: { CNY: 1, USD: 7.2 },
    };

    const defaultMsg = formatReminderMessage(maliciousServer, maliciousCal, {
      daysLeft: 2,
      fxConfig,
    });

    assert.ok(!defaultMsg.includes('<script>'));
    assert.ok(!defaultMsg.includes('<img'));
    assert.ok(!defaultMsg.includes('javascript:alert'));
    assert.ok(defaultMsg.includes('Prod &lt;script&gt;alert(1)&lt;/script&gt; &amp; Core'));
    assert.ok(defaultMsg.includes('A &amp; B &lt;Production&gt;'));
    assert.ok(defaultMsg.includes('AT&amp;T &lt;Cloud&gt;'));
    assert.ok(defaultMsg.includes('每 45 天'));
    assert.ok(defaultMsg.includes('已开启自动续费'));
    assert.ok(defaultMsg.includes('¥111.60 CNY'));

    // Valid HTTPS URL with query params should be safely included & escaped
    const safeUrlMsg = formatReminderMessage(
      {
        ...maliciousServer,
        renewal_url: 'https://panel.example.com/renew?id=1&ref="abc"',
      },
      maliciousCal,
      { daysLeft: 0, fxConfig },
    );
    assert.ok(safeUrlMsg.includes('服务器今日到期'));
    assert.ok(
      safeUrlMsg.includes(
        'href="https://panel.example.com/renew?id=1&amp;ref=&quot;abc&quot;"',
      ),
    );

    // Custom template preserves template HTML tags while escaping all interpolated values
    const customTemplate =
      '<b>[{{calendar_name}}]</b> {{server_name}} ({{provider}}) 到期 {{due_date}} 剩{{days_left}}天 费用 {{amount}} {{currency}} {{cycle}} 链接:{{url}} 备注:{{notes}}';
    const customMsg = formatReminderMessage(
      {
        ...maliciousServer,
        renewal_url: 'https://example.com/?a=1&b=2',
      },
      maliciousCal,
      { daysLeft: 2, fxConfig, template: customTemplate },
    );

    assert.ok(customMsg.startsWith('<b>[A &amp; B &lt;Production&gt;]</b>'));
    assert.ok(
      customMsg.includes('Prod &lt;script&gt;alert(1)&lt;/script&gt; &amp; Core'),
    );
    assert.ok(customMsg.includes('15.50 USD'));
    assert.ok(customMsg.includes('https://example.com/?a=1&amp;b=2'));
    assert.ok(customMsg.includes('&lt;img src=x onerror=1&gt; &amp; 及时检查'));
    assert.ok(!customMsg.includes('<script>'));
  });

  it('6. sendTestMessage handles success, Telegram API errors, and invalid config without throwing', async () => {
    const { db } = createSeededTestDb(apiBase);
    try {
      // Success path
      const okRes = await sendTestMessage(db);
      assert.equal(okRes.ok, true);
      assert.equal(okRes.error, null);
      assert.ok(Number.isInteger(okRes.messageId));
      assert.match(okRes.preview, /测试通知/);
      // Must NOT expose raw secret token in test message text
      assert.ok(!okRes.preview.includes('TEST_BOT_SECRET_TOKEN_XYZ'));

      let logs = db.listNotificationLogs(10);
      assert.equal(logs.length, 1);
      assert.equal(logs[0].server_id, '__test__');
      assert.equal(logs[0].status, 'test');
      assert.equal(logs[0].error_message, '');

      // Telegram API error path (400 Bad Request)
      mockTg.setNextResponse({
        status: 400,
        body: { ok: false, error_code: 400, description: 'Bad Request: chat not found' },
      });

      const errRes = await sendTestMessage(db);
      assert.equal(errRes.ok, false);
      assert.equal(errRes.error, 'Bad Request: chat not found');
      assert.equal(errRes.messageId, null);

      logs = db.listNotificationLogs(10);
      assert.equal(logs.length, 2);
      const failedLog = logs.find((l) => l.status === 'failed');
      assert.ok(failedLog);
      assert.equal(failedLog.server_id, '__test__');
      assert.equal(failedLog.error_message, 'Bad Request: chat not found');

      // Direct validation errors in sendTelegramMessage
      const noToken = await sendTelegramMessage({
        botToken: '',
        chatId: '123',
        text: 'hello',
      });
      assert.equal(noToken.ok, false);

      const badBase = await sendTelegramMessage({
        botToken: '123:abc',
        chatId: '123',
        apiBase: 'ftp://bad.example.com',
        text: 'hello',
      });
      assert.equal(badBase.ok, false);
    } finally {
      db.close();
    }
  });

  it('7. handles timezone boundaries accurately (17:00 UTC = next day 01:00 Asia/Shanghai)', async () => {
    const { db, cal } = createSeededTestDb(apiBase, {
      timezone: 'UTC',
      remindDaysBefore: 2,
      catchUpWindow: true,
    });
    try {
      // 2026-05-10 17:00 UTC === 2026-05-11 01:00 Asia/Shanghai
      const instant = new Date('2026-05-10T17:00:00.000Z');

      db.createServer({
        calendar_id: cal.id,
        name: 'TZ-Boundary-Server',
        amount: 99,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-13',
        status: 'active',
        remind_enabled: 1,
      });

      // In UTC (2026-05-10), 2026-05-13 is 3 days away -> NOT due
      const dueUtc = await findDueServersForReminder(db, { now: instant });
      assert.equal(dueUtc.length, 0);

      // Switch to Asia/Shanghai (2026-05-11), 2026-05-13 is 2 days away -> DUE!
      db.saveTelegramConfig({ timezone: 'Asia/Shanghai' });
      const dueCst = await findDueServersForReminder(db, { now: instant });
      assert.equal(dueCst.length, 1);
      assert.equal(dueCst[0].todayYmd, '2026-05-11');
      assert.equal(dueCst[0].daysLeft, 2);
    } finally {
      db.close();
    }
  });

  it('8. scheduler respects dailyCheckTime, disabled flag, and dryRun without sending', async () => {
    const { db, cal } = createSeededTestDb(apiBase, {
      enabled: true,
      dailyCheckTime: '09:00',
      timezone: 'Asia/Shanghai',
      remindDaysBefore: 2,
    });

    const scheduler = startReminderScheduler(db, {
      intervalMs: 60_000,
      startupDelayMs: -1, // disable automatic startup timer in unit test
      logger: { info() {}, error() {} },
    });

    try {
      db.createServer({
        calendar_id: cal.id,
        name: 'Scheduled-Server-01',
        amount: 59,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'active',
        remind_enabled: 1,
      });

      // 08:59 CST (00:59 UTC) -> before 09:00 check time
      const beforeCheck = await scheduler.tick(new Date('2026-05-10T00:59:00.000Z'));
      assert.equal(beforeCheck.ran, false);
      assert.equal(beforeCheck.skipped, true);
      assert.equal(beforeCheck.reason, 'before_check_time');
      assert.equal(mockTg.requests.length, 0);

      // Dry-run works without sending or writing logs even when disabled
      db.saveTelegramConfig({ enabled: false });
      const disabledRun = await checkAndSendReminders(db, {
        now: new Date('2026-05-10T01:05:00.000Z'),
      });
      assert.equal(disabledRun.disabled, true);
      assert.equal(disabledRun.sent, 0);
      assert.equal(disabledRun.skipped, 1);
      assert.equal(mockTg.requests.length, 0);

      const dryRun = await checkAndSendReminders(db, {
        dryRun: true,
        now: new Date('2026-05-10T01:05:00.000Z'),
      });
      assert.equal(dryRun.ok, true);
      assert.equal(dryRun.matched, 1);
      assert.equal(dryRun.sent, 0);
      assert.equal(dryRun.results[0].action, 'dry_run');
      assert.match(dryRun.results[0].preview, /Scheduled-Server-01/);
      assert.equal(mockTg.requests.length, 0);
      assert.equal(db.listNotificationLogs(10).length, 0);

      // Disabled scheduler tick skips cleanly
      const disabledTick = await scheduler.tick(new Date('2026-05-10T01:05:00.000Z'));
      assert.equal(disabledTick.ran, false);
      assert.equal(disabledTick.skipped, true);
      assert.equal(disabledTick.reason, 'disabled');

      // Re-enable and tick at 09:00 CST (01:00 UTC) -> sends!
      db.saveTelegramConfig({ enabled: true });
      const atCheck = await scheduler.tick(new Date('2026-05-10T01:00:00.000Z'));
      assert.equal(atCheck.ran, true);
      assert.equal(atCheck.summary.ok, true);
      assert.equal(atCheck.summary.sent, 1);
      assert.equal(mockTg.requests.length, 1);

      // Tick again at 09:05 CST -> deduplicated, 0 new sends
      const afterCheck = await scheduler.tick(new Date('2026-05-10T01:05:00.000Z'));
      assert.equal(afterCheck.ran, true);
      assert.equal(afterCheck.summary.ok, true);
      assert.equal(afterCheck.summary.sent, 0);
      assert.equal(afterCheck.summary.skipped, 1);
      assert.equal(mockTg.requests.length, 1);
    } finally {
      scheduler.stop();
      db.close();
    }
  });

  it('9. CLI script runs dry-run and real send cleanly, returning exit code 0 on success and 1 on failure', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'src-tg-cli-'));
    const dbPath = path.join(tmpDir, 'test.db');

    try {
      const db = createDb(dbPath);
      const cal = db.createCalendar({ name: 'CLI 测试日历', color: '#111111' });
      const today = getTodayInTimezone('Asia/Shanghai');
      db.saveTelegramConfig({
        enabled: true,
        botToken: '123456:CLI_TEST_TOKEN',
        chatId: '-10012345',
        apiBase,
        remindDaysBefore: 2,
        catchUpWindow: true,
        timezone: 'Asia/Shanghai',
      });
      db.createServer({
        calendar_id: cal.id,
        name: 'CLI-Due-Server',
        amount: 66,
        currency: 'CNY',
        billing_cycle: 'monthly',
        next_renewal_date: addDays(today, 2),
        status: 'active',
        remind_enabled: 1,
      });
      db.close();

      // Dry-run via CLI
      const dryOut = await execFileAsync(process.execPath, [
        CLI_SCRIPT,
        '--dry-run',
        '--db',
        dbPath,
      ]);
      const dryJson = JSON.parse(dryOut.stdout);
      assert.equal(dryJson.ok, true);
      assert.equal(dryJson.matched, 1);
      assert.equal(dryJson.sent, 0);
      assert.equal(dryJson.results[0].action, 'dry_run');
      assert.equal(mockTg.requests.length, 0);

      // Real send via CLI
      const sendOut = await execFileAsync(process.execPath, [
        CLI_SCRIPT,
        '--db',
        dbPath,
      ]);
      const sendJson = JSON.parse(sendOut.stdout);
      assert.equal(sendJson.ok, true);
      assert.equal(sendJson.sent, 1);
      assert.equal(mockTg.requests.length, 1);

      // Force send with mocked Telegram API failure -> exits non-zero (1)
      mockTg.setNextResponse({
        status: 500,
        body: { ok: false, description: 'Internal Server Error' },
      });

      await assert.rejects(
        () =>
          execFileAsync(process.execPath, [
            CLI_SCRIPT,
            '--force',
            '--db',
            dbPath,
          ]),
        (err) => {
          assert.equal(err.code, 1);
          const failJson = JSON.parse(err.stdout);
          assert.equal(failJson.ok, false);
          assert.equal(failJson.failed, 1);
          return true;
        },
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('10. works cleanly with an async Promise-returning DB adapter (Cloudflare D1 compatibility)', async () => {
    const { db: syncDb, cal } = createSeededTestDb(apiBase, {
      enabled: true,
      dailyCheckTime: '09:00',
      timezone: 'Asia/Shanghai',
      remindDaysBefore: 2,
      catchUpWindow: true,
    });

    // Wrap every DB method used by src/telegram.js in an async function that
    // resolves on a subsequent microtask so any missing `await` immediately breaks.
    const asyncTick = () => new Promise((resolve) => setTimeout(resolve, 1));
    const asyncDb = {
      async getTelegramConfig(includeSecret) {
        await asyncTick();
        return syncDb.getTelegramConfig(includeSecret);
      },
      async getFxConfig() {
        await asyncTick();
        return syncDb.getFxConfig();
      },
      async listCalendars() {
        await asyncTick();
        return syncDb.listCalendars();
      },
      async listServers(filters) {
        await asyncTick();
        return syncDb.listServers(filters);
      },
      async hasSentNotification(serverId, targetRenewalDate, remindDaysBefore) {
        await asyncTick();
        return syncDb.hasSentNotification(serverId, targetRenewalDate, remindDaysBefore);
      },
      async insertNotificationLog(entry) {
        await asyncTick();
        return syncDb.insertNotificationLog(entry);
      },
    };

    try {
      const server = syncDb.createServer({
        calendar_id: cal.id,
        name: 'Cloudflare-D1-Node & Edge',
        provider: 'Cloudflare',
        amount: 15,
        currency: 'USD',
        billing_cycle: 'monthly',
        next_renewal_date: '2026-05-12',
        status: 'active',
        remind_enabled: 1,
      });

      const silentLogger = { info() {}, error() {} };

      // 1) findDueServersForReminder awaits async DB
      const beforeTime = new Date('2026-05-10T00:45:00.000Z'); // 08:45 CST
      const due = await findDueServersForReminder(asyncDb, { now: beforeTime });
      assert.equal(due.length, 1);
      assert.equal(due[0].server.id, server.id);
      assert.equal(due[0].calendar.id, cal.id);
      assert.equal(due[0].daysLeft, 2);
      assert.equal(due[0].alreadySent, false);

      // 2) runScheduledReminderTick skips before dailyCheckTime
      const earlyTick = await runScheduledReminderTick(asyncDb, {
        now: beforeTime,
        logger: silentLogger,
      });
      assert.equal(earlyTick.ran, false);
      assert.equal(earlyTick.reason, 'before_check_time');
      assert.equal(mockTg.requests.length, 0);

      // 3) runScheduledReminderTick fires at 09:00 CST and writes to async DB
      const cronTime1 = new Date('2026-05-10T01:00:00.000Z'); // 09:00 CST
      const tick1 = await runScheduledReminderTick(asyncDb, {
        now: cronTime1,
        logger: silentLogger,
      });
      assert.equal(tick1.ran, true);
      assert.equal(tick1.summary.ok, true);
      assert.equal(tick1.summary.sent, 1);
      assert.equal(tick1.summary.skipped, 0);
      assert.equal(mockTg.requests.length, 1);
      assert.match(mockTg.requests[0].body.text, /Cloudflare-D1-Node &amp; Edge/);

      // DB message_preview decoded cleanly without double-escaped &amp;
      const logsAfterSend = syncDb.listNotificationLogs(10);
      assert.equal(logsAfterSend.length, 1);
      assert.equal(logsAfterSend[0].status, 'sent');
      assert.ok(logsAfterSend[0].message_preview.includes('Cloudflare-D1-Node & Edge'));
      assert.ok(!logsAfterSend[0].message_preview.includes('&amp;'));

      // 4) Next 15-minute cron tick at 09:15 CST deduplicates cleanly
      const cronTime2 = new Date('2026-05-10T01:15:00.000Z');
      const tick2 = await runScheduledReminderTick(asyncDb, {
        now: cronTime2,
        logger: silentLogger,
      });
      assert.equal(tick2.ran, true);
      assert.equal(tick2.summary.ok, true);
      assert.equal(tick2.summary.sent, 0);
      assert.equal(tick2.summary.skipped, 1);
      assert.equal(mockTg.requests.length, 1);

      // 5) sendTestMessage works against async DB
      const testRes = await sendTestMessage(asyncDb, { now: cronTime2 });
      assert.equal(testRes.ok, true);
      assert.equal(mockTg.requests.length, 2);

      // 6) force resend logs 'resent' via async insertNotificationLog
      const forcedRes = await checkAndSendReminders(asyncDb, {
        now: cronTime2,
        force: true,
      });
      assert.equal(forcedRes.ok, true);
      assert.equal(forcedRes.sent, 1);
      assert.equal(mockTg.requests.length, 3);
      assert.ok(syncDb.listNotificationLogs(10).some((l) => l.status === 'resent'));

      // 7) disabled config causes runScheduledReminderTick to skip
      syncDb.saveTelegramConfig({ enabled: false });
      const disabledTick = await runScheduledReminderTick(asyncDb, {
        now: cronTime2,
        logger: silentLogger,
      });
      assert.equal(disabledTick.ran, false);
      assert.equal(disabledTick.reason, 'disabled');
    } finally {
      syncDb.close();
    }
  });
});
