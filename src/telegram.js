import {
  getTodayInTimezone,
  getTimeInTimezone,
  diffDays,
  convertCurrency,
  rollForwardAutoRenewServers,
} from './renewal-math.js';

const DEFAULT_API_BASE = 'https://api.telegram.org';
const DEFAULT_TIMEZONE = 'Asia/Shanghai';
const DEFAULT_REMIND_DAYS = 2;
const DEFAULT_DAILY_CHECK_TIME = '09:00';
const DEFAULT_TIMEOUT_MS = 15_000;

const CURRENCY_SYMBOLS = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  HKD: 'HK$',
  GBP: '£',
  JPY: '¥',
  TWD: 'NT$',
  SGD: 'S$',
  CAD: 'CA$',
  AUD: 'A$',
};

/**
 * Safely escape &, <, > for Telegram parse_mode: 'HTML'.
 */
export function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeHtmlAttr(text) {
  return escapeHtml(text).replaceAll('"', '&quot;');
}

function isValidHttpUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeApiBase(apiBase) {
  const raw =
    apiBase === null || apiBase === undefined || String(apiBase).trim() === ''
      ? DEFAULT_API_BASE
      : String(apiBase).trim();
  const normalized = raw.replace(/\/+$/, '');
  if (!isValidHttpUrl(normalized)) {
    return null;
  }
  return normalized;
}

function formatAmountNumber(amount) {
  const num = Number(amount);
  return Number.isFinite(num) ? num.toFixed(2) : '0.00';
}

function formatMoney(amount, currency) {
  const code = String(currency || 'CNY').trim().toUpperCase() || 'CNY';
  const sym = CURRENCY_SYMBOLS[code] || '';
  const numStr = formatAmountNumber(amount);
  return sym ? `${sym}${numStr} ${code}` : `${numStr} ${code}`;
}

function formatBillingCycle(billingCycle, customInterval) {
  switch (billingCycle) {
    case 'monthly':
      return '按月续费';
    case 'quarterly':
      return '按季续费 (3个月)';
    case 'semiannual':
      return '半年续费 (6个月)';
    case 'yearly':
      return '按年续费';
    case 'biennial':
      return '两年续费 (24个月)';
    case 'triennial':
      return '三年续费 (36个月)';
    case 'custom_days': {
      const days = Math.max(1, Number(customInterval) || 30);
      return `自定义周期 (每 ${days} 天)`;
    }
    case 'custom_months': {
      const months = Math.max(1, Number(customInterval) || 1);
      return `自定义周期 (每 ${months} 个月)`;
    }
    default:
      return billingCycle ? String(billingCycle) : '未设置';
  }
}

function normalizeDailyCheckTime(value) {
  const raw = String(value || DEFAULT_DAILY_CHECK_TIME).trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return DEFAULT_DAILY_CHECK_TIME;
  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function stripHtmlForPreview(htmlText, maxLen = 500) {
  if (!htmlText) return '';
  const plain = String(htmlText)
    .replace(/<[^>]+>/g, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen - 1)}…` : plain;
}

function maskTokenForDisplay(token) {
  if (!token) return '未配置';
  const str = String(token);
  if (str.length <= 8) return '***';
  const colonIdx = str.indexOf(':');
  const prefix = colonIdx > 0 ? str.slice(0, Math.min(colonIdx + 1, 10)) : str.slice(0, 4);
  return `${prefix}***${str.slice(-4)}`;
}

function isUniqueConstraintError(err) {
  const msg = String(err?.message || '');
  return /UNIQUE constraint/i.test(msg) || err?.errcode === 2067;
}

/**
 * Format a Telegram HTML reminder message for a due server.
 */
export function formatReminderMessage(
  server,
  calendar,
  { daysLeft = 0, fxConfig = null, template = '' } = {},
) {
  const safeServer = server || {};
  const safeCalendar = calendar || {};
  const numericDays = Number.isFinite(Number(daysLeft)) ? Number(daysLeft) : 0;

  const fromCurrency = String(safeServer.currency || 'CNY').trim().toUpperCase() || 'CNY';
  const rawAmount = Number(safeServer.amount);
  const safeAmount = Number.isFinite(rawAmount) ? rawAmount : 0;
  const originalMoney = formatMoney(safeAmount, fromCurrency);

  let convertedSuffix = '';
  if (fxConfig && fxConfig.baseCurrency) {
    const baseCurrency = String(fxConfig.baseCurrency).trim().toUpperCase();
    if (baseCurrency && baseCurrency !== fromCurrency) {
      const converted = convertCurrency(safeAmount, fromCurrency, fxConfig);
      if (Number.isFinite(converted)) {
        convertedSuffix = ` (≈ ${formatMoney(converted, baseCurrency)})`;
      }
    }
  }

  const cycleLabel = formatBillingCycle(safeServer.billing_cycle, safeServer.custom_interval);
  const validUrl = isValidHttpUrl(safeServer.renewal_url) ? safeServer.renewal_url.trim() : '';

  if (typeof template === 'string' && template.trim().length > 0) {
    const vars = {
      server_name: escapeHtml(safeServer.name ?? ''),
      calendar_name: escapeHtml(safeCalendar.name ?? ''),
      provider: escapeHtml(safeServer.provider ?? ''),
      region: escapeHtml(safeServer.region ?? ''),
      ip: escapeHtml(safeServer.ip ?? ''),
      due_date: escapeHtml(safeServer.next_renewal_date ?? ''),
      days_left: escapeHtml(String(numericDays)),
      amount: escapeHtml(formatAmountNumber(safeAmount)),
      amount_formatted: escapeHtml(`${originalMoney}${convertedSuffix}`),
      currency: escapeHtml(fromCurrency),
      cycle: escapeHtml(cycleLabel),
      auto_renew: escapeHtml(safeServer.auto_renew ? '已开启自动续费' : '需手动续费'),
      url: validUrl ? escapeHtmlAttr(validUrl) : '',
      notes: escapeHtml(safeServer.notes ?? ''),
    };

    return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match,
    );
  }

  let header;
  let countdownText;
  if (numericDays < 0) {
    const overdueDays = Math.abs(numericDays);
    header = `🚨 <b>服务器已逾期 ${overdueDays} 天</b>`;
    countdownText = `已逾期 ${overdueDays} 天`;
  } else if (numericDays === 0) {
    header = '🚨 <b>服务器今日到期</b>';
    countdownText = '今日到期 (0 天)';
  } else {
    header = `⏳ <b>提前 ${numericDays} 天续费提醒</b>`;
    countdownText = `剩余 ${numericDays} 天`;
  }

  const lines = [
    header,
    '────────────────────',
    `<b>服务器：</b>${escapeHtml(safeServer.name || '未命名服务器')}`,
    `<b>所属日历：</b>${escapeHtml(safeCalendar.name || '未分类日历')}`,
  ];

  const providerParts = [];
  if (safeServer.provider) providerParts.push(String(safeServer.provider).trim());
  const metaParts = [];
  if (safeServer.region) metaParts.push(String(safeServer.region).trim());
  if (safeServer.ip) metaParts.push(String(safeServer.ip).trim());
  if (providerParts.length > 0 || metaParts.length > 0) {
    const providerMain = providerParts.join(' ');
    const metaSuffix = metaParts.length > 0 ? `（${metaParts.join(' · ')}）` : '';
    const providerText = providerMain ? `${providerMain}${metaSuffix}` : metaParts.join(' · ');
    lines.push(`<b>服务商：</b>${escapeHtml(providerText)}`);
  }

  lines.push(
    `<b>到期日期：</b><code>${escapeHtml(safeServer.next_renewal_date || '—')}</code>（${escapeHtml(countdownText)}）`,
    `<b>续费金额：</b><code>${escapeHtml(originalMoney)}</code>${escapeHtml(convertedSuffix)}`,
    `<b>续费周期：</b>${escapeHtml(cycleLabel)}`,
    `<b>自动续费：</b>${safeServer.auto_renew ? '已开启自动续费' : '需手动续费'}`,
  );

  if (safeServer.notes && String(safeServer.notes).trim()) {
    lines.push(`<b>备注：</b>${escapeHtml(String(safeServer.notes).trim())}`);
  }

  if (validUrl) {
    lines.push(
      `<b>续费链接：</b><a href="${escapeHtmlAttr(validUrl)}">前往续费页面</a>`,
    );
  }

  return lines.join('\n');
}

/**
 * Send a message via Telegram Bot API sendMessage endpoint.
 */
export async function sendTelegramMessage({
  botToken,
  chatId,
  apiBase = DEFAULT_API_BASE,
  text,
  parseMode = 'HTML',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const token = typeof botToken === 'string' ? botToken.trim() : '';
  if (!token) {
    return { ok: false, error: '未配置 Telegram Bot Token', status: 0 };
  }
  if (/[\s/?#\\]/.test(token)) {
    return { ok: false, error: 'Telegram Bot Token 格式无效', status: 0 };
  }

  const normalizedChatId =
    chatId === null || chatId === undefined ? '' : String(chatId).trim();
  if (!normalizedChatId) {
    return { ok: false, error: '未配置 Telegram Chat ID', status: 0 };
  }

  const messageText = text === null || text === undefined ? '' : String(text);
  if (!messageText.trim()) {
    return { ok: false, error: '发送消息内容不能为空', status: 0 };
  }

  const base = normalizeApiBase(apiBase);
  if (!base) {
    return {
      ok: false,
      error: '无效的 Telegram API 地址，仅支持 http:// 或 https://',
      status: 0,
    };
  }

  const endpoint = `${base}/bot${token}/sendMessage`;
  const payload = {
    chat_id: normalizedChatId,
    text: messageText,
    disable_web_page_preview: true,
  };
  if (parseMode) {
    payload.parse_mode = parseMode;
  }

  const effectiveTimeout =
    Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : DEFAULT_TIMEOUT_MS;

  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(effectiveTimeout)
      : undefined;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    });

    const status = typeof response.status === 'number' ? response.status : 0;
    const rawText = await response.text();

    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    if (data && data.ok === true) {
      return {
        ok: true,
        messageId: data.result?.message_id ?? null,
        status,
      };
    }

    const description =
      data?.description ||
      (rawText ? `HTTP ${status}: ${rawText.slice(0, 200)}` : `HTTP ${status}`);
    return {
      ok: false,
      error: description,
      status,
    };
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      return {
        ok: false,
        error: `请求 Telegram API 超时 (${effectiveTimeout}ms)`,
        status: 0,
      };
    }
    return {
      ok: false,
      error: err?.message || String(err),
      status: 0,
    };
  }
}

/**
 * Send a Swiss-formatted Telegram test notification and record it in notification_logs.
 */
export async function sendTestMessage(db, { fetchImpl = fetch, now = new Date() } = {}) {
  const tgConfig = (await db.getTelegramConfig(true)) || {};
  const fxConfig = (await db.getFxConfig()) || {};
  const timezone = tgConfig.timezone || DEFAULT_TIMEZONE;
  const leadDays = Number.isFinite(Number(tgConfig.remindDaysBefore))
    ? Math.max(0, Math.floor(Number(tgConfig.remindDaysBefore)))
    : DEFAULT_REMIND_DAYS;
  const dailyCheckTime = normalizeDailyCheckTime(tgConfig.dailyCheckTime);
  const currentTime = getTimeInTimezone(timezone, now);
  const baseCurrency = String(fxConfig.baseCurrency || 'CNY').toUpperCase();

  const text = [
    '🔔 <b>服务器续费日历 · 测试通知</b>',
    '────────────────────',
    `<b>Bot Token：</b><code>${escapeHtml(maskTokenForDisplay(tgConfig.botToken))}</code>`,
    `<b>Chat ID：</b><code>${escapeHtml(tgConfig.chatId || '未配置')}</code>`,
    `<b>提醒策略：</b>提前 ${leadDays} 天（补发窗口：${tgConfig.catchUpWindow !== false ? '开启' : '关闭'}）`,
    `<b>每日检查：</b>${escapeHtml(dailyCheckTime)}（${escapeHtml(timezone)}）`,
    `<b>基准币种：</b>${escapeHtml(baseCurrency)}`,
    `<b>当前时间：</b><code>${escapeHtml(`${currentTime.date} ${currentTime.hhmm}`)}</code>`,
    '────────────────────',
    'Telegram Bot 连接正常，续费到期提醒已就绪。',
  ].join('\n');

  const result = await sendTelegramMessage({
    botToken: tgConfig.botToken,
    chatId: tgConfig.chatId,
    apiBase: tgConfig.apiBase || DEFAULT_API_BASE,
    text,
    parseMode: 'HTML',
    fetchImpl,
  });

  const sentAt = (now instanceof Date ? now : new Date(now)).toISOString();
  try {
    await db.insertNotificationLog({
      server_id: '__test__',
      server_name: '测试消息',
      calendar_name: '系统测试',
      target_renewal_date: currentTime.date,
      remind_days_before: leadDays,
      channel: 'telegram',
      status: result.ok ? 'test' : 'failed',
      message_preview: stripHtmlForPreview(text),
      error_message: result.ok ? '' : result.error || '发送失败',
      sent_at: sentAt,
    });
  } catch {
    // Logging failure should not obscure the test send result.
  }

  return {
    ok: Boolean(result.ok),
    error: result.ok ? null : result.error || '发送失败',
    preview: text,
    messageId: result.messageId ?? null,
    status: result.status,
  };
}

async function findDueServersWithData(db, { tgConfig, calendars, activeServers, todayYmd }) {
  const defaultLeadDays = Number.isFinite(Number(tgConfig.remindDaysBefore))
    ? Math.max(0, Math.floor(Number(tgConfig.remindDaysBefore)))
    : DEFAULT_REMIND_DAYS;
  const catchUpWindow = tgConfig.catchUpWindow !== false;

  const calendarMap = new Map((calendars || []).map((c) => [c.id, c]));
  const matches = [];

  for (const server of activeServers || []) {
    if (!server || server.status !== 'active') continue;
    if (!server.remind_enabled) continue;
    if (!server.next_renewal_date) continue;

    const hasOverride =
      server.remind_days_override !== null &&
      server.remind_days_override !== undefined &&
      server.remind_days_override !== '';
    const effectiveLeadDays = hasOverride
      ? Math.max(0, Math.floor(Number(server.remind_days_override)))
      : defaultLeadDays;

    if (!Number.isFinite(effectiveLeadDays)) continue;

    let daysLeft;
    try {
      daysLeft = diffDays(todayYmd, server.next_renewal_date);
    } catch {
      continue;
    }
    if (!Number.isFinite(daysLeft)) continue;

    const isDue = catchUpWindow
      ? daysLeft >= 0 && daysLeft <= effectiveLeadDays
      : daysLeft === effectiveLeadDays;

    if (!isDue) continue;

    const alreadySent = Boolean(
      await db.hasSentNotification(server.id, server.next_renewal_date, effectiveLeadDays),
    );

    matches.push({
      server,
      calendar: calendarMap.get(server.calendar_id) || null,
      daysLeft,
      remindDaysBefore: effectiveLeadDays,
      alreadySent,
      todayYmd,
    });
  }

  matches.sort((a, b) => {
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    return String(a.server.name || '').localeCompare(String(b.server.name || ''));
  });

  return matches;
}

/**
 * Identify active servers that match the current reminder window.
 */
export async function findDueServersForReminder(db, { now = new Date() } = {}) {
  const tgConfig = (await db.getTelegramConfig(true)) || {};
  const timezone = tgConfig.timezone || DEFAULT_TIMEZONE;
  const todayYmd = getTodayInTimezone(timezone, now);
  const calendars = (await db.listCalendars()) || [];
  const activeServers = (await db.listServers({ status: 'active' })) || [];

  return findDueServersWithData(db, {
    tgConfig,
    calendars,
    activeServers,
    todayYmd,
  });
}

/**
 * Check due servers and send Telegram reminder notifications (with dedup and dry-run support).
 */
export async function checkAndSendReminders(
  db,
  { dryRun = false, force = false, now = new Date(), fetchImpl = fetch } = {},
) {
  const tgConfig = (await db.getTelegramConfig(true)) || {};
  const fxConfig = (await db.getFxConfig()) || {};
  const timezone = tgConfig.timezone || DEFAULT_TIMEZONE;
  const todayYmd = getTodayInTimezone(timezone, now);

  if (!dryRun) {
    await rollForwardAutoRenewServers(db, todayYmd);
  }

  const calendars = (await db.listCalendars()) || [];
  const activeServers = (await db.listServers({ status: 'active' })) || [];
  const checked = activeServers.length;
  const candidates = await findDueServersWithData(db, {
    tgConfig,
    calendars,
    activeServers,
    todayYmd,
  });
  const matched = candidates.length;

  if (!dryRun && !force && !tgConfig.enabled) {
    const results = candidates.map((item) => ({
      serverId: item.server.id,
      serverName: item.server.name,
      calendarName: item.calendar?.name || '',
      dueDate: item.server.next_renewal_date,
      daysLeft: item.daysLeft,
      remindDaysBefore: item.remindDaysBefore,
      alreadySent: item.alreadySent,
      action: 'skipped_disabled',
    }));

    return {
      ok: true,
      todayYmd,
      checked,
      matched,
      sent: 0,
      skipped: matched,
      failed: 0,
      disabled: true,
      results,
    };
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const results = [];
  const sentAt = (now instanceof Date ? now : new Date(now)).toISOString();

  for (const item of candidates) {
    const { server, calendar, daysLeft, remindDaysBefore, alreadySent } = item;
    const baseResult = {
      serverId: server.id,
      serverName: server.name,
      calendarName: calendar?.name || '',
      dueDate: server.next_renewal_date,
      daysLeft,
      remindDaysBefore,
      alreadySent,
    };

    if (alreadySent && !force) {
      skipped += 1;
      results.push({
        ...baseResult,
        action: 'skipped_already_sent',
      });
      continue;
    }

    const text = formatReminderMessage(server, calendar, {
      daysLeft,
      fxConfig,
      template: tgConfig.messageTemplate,
    });

    if (dryRun) {
      results.push({
        ...baseResult,
        action: 'dry_run',
        preview: text,
      });
      continue;
    }

    const res = await sendTelegramMessage({
      botToken: tgConfig.botToken,
      chatId: tgConfig.chatId,
      apiBase: tgConfig.apiBase || DEFAULT_API_BASE,
      text,
      parseMode: 'HTML',
      fetchImpl,
    });

    const logEntry = {
      server_id: server.id,
      server_name: server.name,
      calendar_name: calendar?.name || '',
      target_renewal_date: server.next_renewal_date,
      remind_days_before: remindDaysBefore,
      channel: 'telegram',
      status: res.ok ? 'sent' : 'failed',
      message_preview: stripHtmlForPreview(text),
      error_message: res.ok ? '' : res.error || '发送失败',
      sent_at: sentAt,
    };

    let racedDuplicate = false;
    let isDuplicate = false;
    try {
      const insertResult = await db.insertNotificationLog(logEntry);
      if (insertResult && insertResult.duplicate === true) {
        isDuplicate = true;
      }
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        isDuplicate = true;
      } else {
        throw err;
      }
    }

    if (isDuplicate) {
      if (force && res.ok) {
        try {
          await db.insertNotificationLog({
            ...logEntry,
            status: 'resent',
          });
        } catch {
          // Ignore secondary audit logging errors.
        }
      } else {
        racedDuplicate = true;
      }
    }

    if (res.ok) {
      if (racedDuplicate) {
        skipped += 1;
        results.push({
          ...baseResult,
          action: 'skipped_already_sent',
          messageId: res.messageId ?? null,
        });
      } else {
        sent += 1;
        results.push({
          ...baseResult,
          action: 'sent',
          messageId: res.messageId ?? null,
          preview: text,
        });
      }
    } else {
      failed += 1;
      results.push({
        ...baseResult,
        action: 'failed',
        error: res.error || '发送失败',
        status: res.status,
        preview: text,
      });
    }
  }

  return {
    ok: failed === 0,
    todayYmd,
    checked,
    matched,
    sent,
    skipped,
    failed,
    disabled: false,
    results,
  };
}

/**
 * Execute a single scheduled reminder check tick.
 * Shared by both Cloudflare Workers Cron Triggers and the Node interval scheduler.
 */
export async function runScheduledReminderTick(
  db,
  { now = new Date(), fetchImpl = fetch, logger = console } = {},
) {
  const tgConfig = (await db.getTelegramConfig(true)) || {};
  if (!tgConfig.enabled) {
    return {
      ran: false,
      skipped: true,
      reason: 'disabled',
    };
  }

  const timezone = tgConfig.timezone || DEFAULT_TIMEZONE;
  const dailyCheckTime = normalizeDailyCheckTime(tgConfig.dailyCheckTime);
  const currentTime = getTimeInTimezone(timezone, now);

  if (currentTime.hhmm < dailyCheckTime) {
    return {
      ran: false,
      skipped: true,
      reason: 'before_check_time',
      currentTime: currentTime.hhmm,
      dailyCheckTime,
      todayYmd: currentTime.date,
    };
  }

  const summary = await checkAndSendReminders(db, {
    dryRun: false,
    force: false,
    now,
    fetchImpl,
  });

  if (summary.sent > 0) {
    logger?.info?.(
      `[reminders] ${summary.todayYmd}: sent=${summary.sent}, skipped=${summary.skipped}, failed=${summary.failed}`,
    );
  } else if (summary.failed > 0) {
    logger?.error?.(
      `[reminders] ${summary.todayYmd}: failed=${summary.failed}, matched=${summary.matched}`,
    );
  }

  return {
    ran: true,
    skipped: false,
    summary,
  };
}

/**
 * Start a background interval scheduler that triggers daily Telegram reminder checks.
 */
export function startReminderScheduler(
  db,
  {
    intervalMs = 60_000,
    startupDelayMs = 3_000,
    fetchImpl = fetch,
    logger = console,
    nowFn = () => new Date(),
  } = {},
) {
  let stopped = false;
  let inFlight = false;

  async function tick(overrideNow) {
    if (stopped || inFlight) {
      return {
        ran: false,
        skipped: true,
        reason: stopped ? 'stopped' : 'in_flight',
      };
    }

    inFlight = true;
    try {
      const now = overrideNow ?? nowFn();
      return await runScheduledReminderTick(db, { now, fetchImpl, logger });
    } catch (err) {
      logger?.error?.('[reminders] scheduler tick error:', err);
      return {
        ran: false,
        ok: false,
        reason: 'error',
        error: err?.message || String(err),
      };
    } finally {
      inFlight = false;
    }
  }

  const effectiveInterval =
    Number.isFinite(Number(intervalMs)) && Number(intervalMs) > 0
      ? Number(intervalMs)
      : 60_000;

  const intervalId = setInterval(() => {
    void tick();
  }, effectiveInterval);
  intervalId.unref?.();

  let startupTimerId = null;
  if (Number.isFinite(Number(startupDelayMs)) && Number(startupDelayMs) >= 0) {
    startupTimerId = setTimeout(() => {
      startupTimerId = null;
      void tick();
    }, Number(startupDelayMs));
    startupTimerId.unref?.();
  }

  function stop() {
    stopped = true;
    clearInterval(intervalId);
    if (startupTimerId !== null) {
      clearTimeout(startupTimerId);
      startupTimerId = null;
    }
  }

  return { stop, tick };
}
