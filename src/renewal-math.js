export const VALID_BILLING_CYCLES = Object.freeze([
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
  'biennial',
  'triennial',
  'custom_months',
  'custom_days',
]);

export const VALID_STATUSES = Object.freeze(['active', 'paused', 'cancelled']);

export const DEFAULT_FX_CONFIG = Object.freeze({
  baseCurrency: 'CNY',
  rates: Object.freeze({
    CNY: 1,
    USD: 7.25,
    EUR: 7.85,
    HKD: 0.93,
    GBP: 9.15,
    JPY: 0.048,
  }),
});

const MONTH_CYCLE_LENGTHS = Object.freeze({
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  biennial: 24,
  triennial: 36,
});

const MS_PER_DAY = 86_400_000;
const MAX_PROJECTION_ITERATIONS = 400;

export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatYmd(year, month, day) {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidYmd(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return false;
  }
  const y = Number(str.slice(0, 4));
  const m = Number(str.slice(5, 7));
  const d = Number(str.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseYmd(ymd) {
  if (!isValidYmd(ymd)) {
    throw new Error(`Invalid YYYY-MM-DD date: ${ymd}`);
  }
  return {
    year: Number(ymd.slice(0, 4)),
    month: Number(ymd.slice(5, 7)),
    day: Number(ymd.slice(8, 10)),
  };
}

function createFormatterWithFallback(timezone, options) {
  const tz = typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'Asia/Shanghai';
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: tz });
  } catch {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
  }
}

export function isValidTimezone(timezone) {
  if (typeof timezone !== 'string' || !timezone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone.trim() });
    return true;
  } catch {
    return false;
  }
}

export function getTodayInTimezone(timezone = 'Asia/Shanghai', now = new Date()) {
  const dateObj = now instanceof Date ? now : new Date(now);
  const formatter = createFormatterWithFallback(timezone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(dateObj);
  const map = Object.create(null);
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function getTimeInTimezone(timezone = 'Asia/Shanghai', now = new Date()) {
  const dateObj = now instanceof Date ? now : new Date(now);
  const formatter = createFormatterWithFallback(timezone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(dateObj);
  const map = Object.create(null);
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute);
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hhmm: `${hh}:${mm}`,
    hour,
    minute,
  };
}

export function diffDays(fromYmd, toYmd) {
  const from = parseYmd(fromYmd);
  const to = parseYmd(toYmd);
  const fromUtc = Date.UTC(from.year, from.month - 1, from.day);
  const toUtc = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtc - fromUtc) / MS_PER_DAY);
}

export function addDays(ymd, days) {
  const { year, month, day } = parseYmd(ymd);
  const delta = Math.trunc(Number(days) || 0);
  const dt = new Date(Date.UTC(year, month - 1, day + delta));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addMonthsClamped(ymd, months) {
  const { year, month, day } = parseYmd(ymd);
  const delta = Math.trunc(Number(months) || 0);
  const totalMonths = year * 12 + (month - 1) + delta;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = daysInMonth(targetYear, targetMonth);
  const targetDay = Math.min(day, maxDay);
  return formatYmd(targetYear, targetMonth, targetDay);
}

function getCycleStepSpec(billingCycle, customInterval) {
  if (billingCycle === 'custom_days') {
    const days = Math.max(1, Math.trunc(Number(customInterval)) || 30);
    return { unit: 'days', step: days };
  }
  if (billingCycle === 'custom_months') {
    const months = Math.max(1, Math.trunc(Number(customInterval)) || 1);
    return { unit: 'months', step: months };
  }
  const months = MONTH_CYCLE_LENGTHS[billingCycle] ?? 1;
  return { unit: 'months', step: months };
}

export function advanceRenewalDate(ymd, billingCycle, customInterval) {
  const spec = getCycleStepSpec(billingCycle, customInterval);
  if (spec.unit === 'days') {
    return addDays(ymd, spec.step);
  }
  return addMonthsClamped(ymd, spec.step);
}

function dateAtOccurrence(anchorYmd, billingCycle, customInterval, k) {
  if (k <= 0) return anchorYmd;
  const spec = getCycleStepSpec(billingCycle, customInterval);
  if (spec.unit === 'days') {
    return addDays(anchorYmd, spec.step * k);
  }
  return addMonthsClamped(anchorYmd, spec.step * k);
}

/**
 * Compute the next valid renewal date >= todayYmd for an auto-renewing server
 * whose stored next_renewal_date has already passed (< todayYmd).
 * Preserves original month-end anchors (e.g. Jan 31 -> Feb 28 -> Mar 31).
 */
export function rollForwardRenewalDate(anchorYmd, billingCycle, customInterval, todayYmd) {
  if (!isValidYmd(anchorYmd) || !isValidYmd(todayYmd)) return anchorYmd;
  if (anchorYmd >= todayYmd) return anchorYmd;

  const spec = getCycleStepSpec(billingCycle, customInterval);
  let k = 1;
  if (spec.unit === 'days') {
    const gapDays = diffDays(anchorYmd, todayYmd);
    k = Math.max(1, Math.floor(gapDays / spec.step));
  } else {
    const a = parseYmd(anchorYmd);
    const t = parseYmd(todayYmd);
    const gapMonths = (t.year * 12 + (t.month - 1)) - (a.year * 12 + (a.month - 1));
    k = Math.max(1, Math.floor(gapMonths / spec.step));
  }

  let candidate = dateAtOccurrence(anchorYmd, billingCycle, customInterval, k);
  let guard = 0;
  while (candidate < todayYmd && guard < MAX_PROJECTION_ITERATIONS) {
    k += 1;
    candidate = dateAtOccurrence(anchorYmd, billingCycle, customInterval, k);
    guard += 1;
  }
  return candidate;
}

/**
 * Automatically advance active auto_renew servers whose due date has already passed (< todayYmd).
 */
export async function rollForwardAutoRenewServers(db, todayYmd) {
  if (!db || typeof db.listServers !== 'function' || typeof db.updateServer !== 'function') {
    return [];
  }
  if (!isValidYmd(todayYmd)) return [];

  const servers = await db.listServers({ status: 'active' });
  const advanced = [];

  for (const srv of servers) {
    if (!srv || srv.status !== 'active' || !srv.auto_renew) continue;
    if (!isValidYmd(srv.next_renewal_date) || srv.next_renewal_date >= todayYmd) continue;

    const nextDate = rollForwardRenewalDate(
      srv.next_renewal_date,
      srv.billing_cycle,
      srv.custom_interval,
      todayYmd
    );
    if (nextDate && nextDate > srv.next_renewal_date) {
      const updated = await db.updateServer(srv.id, { next_renewal_date: nextDate });
      advanced.push({
        id: srv.id,
        previousDate: srv.next_renewal_date,
        nextDate: updated?.next_renewal_date || nextDate,
      });
    }
  }

  return advanced;
}

export function projectRenewalsInMonth(server, year, month, options = {}) {
  if (!server || !isValidYmd(server.next_renewal_date)) {
    return [];
  }
  const { includeAllStatuses = false, onlyActive = false } = options;
  const status = server.status || 'active';
  if (!includeAllStatuses) {
    if (status === 'cancelled') return [];
    if (onlyActive && status !== 'active') return [];
  }

  const targetYear = Math.trunc(Number(year));
  const targetMonth = Math.trunc(Number(month));
  if (!Number.isFinite(targetYear) || !Number.isFinite(targetMonth) || targetMonth < 1 || targetMonth > 12) {
    return [];
  }

  const monthStart = formatYmd(targetYear, targetMonth, 1);
  const monthEnd = formatYmd(targetYear, targetMonth, daysInMonth(targetYear, targetMonth));
  const anchor = server.next_renewal_date;

  if (anchor > monthEnd) {
    return [];
  }

  const spec = getCycleStepSpec(server.billing_cycle, server.custom_interval);
  let k = 0;

  // Fast-forward k when anchor is far before monthStart, while preserving exact occurrenceIndex
  if (anchor < monthStart) {
    if (spec.unit === 'days') {
      const gapDays = diffDays(anchor, monthStart);
      k = Math.max(1, Math.floor(gapDays / spec.step) - 1);
    } else {
      const a = parseYmd(anchor);
      const gapMonths = (targetYear * 12 + (targetMonth - 1)) - (a.year * 12 + (a.month - 1));
      k = Math.max(1, Math.floor(gapMonths / spec.step) - 1);
    }
  }

  const results = [];
  let iterations = 0;

  while (iterations < MAX_PROJECTION_ITERATIONS) {
    const occDate = dateAtOccurrence(anchor, server.billing_cycle, server.custom_interval, k);
    if (occDate > monthEnd) break;
    if (occDate >= monthStart) {
      results.push({
        date: occDate,
        isPrimary: k === 0,
        occurrenceIndex: k,
      });
    }
    k += 1;
    iterations += 1;
  }

  return results;
}

export function monthlyEquivalentInOriginalCurrency(amount, billingCycle, customInterval) {
  const amt = Number(amount);
  if (!Number.isFinite(amt)) return 0;
  switch (billingCycle) {
    case 'monthly':
      return amt;
    case 'quarterly':
      return amt / 3;
    case 'semiannual':
      return amt / 6;
    case 'yearly':
      return amt / 12;
    case 'biennial':
      return amt / 24;
    case 'triennial':
      return amt / 36;
    case 'custom_months':
      return amt / Math.max(1, Number(customInterval) || 1);
    case 'custom_days':
      return (amt * (365.25 / 12)) / Math.max(1, Number(customInterval) || 30);
    default:
      return amt;
  }
}

export function convertCurrency(amount, fromCurrency, fxConfig = DEFAULT_FX_CONFIG) {
  const amt = Number(amount);
  if (!Number.isFinite(amt)) return 0;
  const base = String(fxConfig?.baseCurrency || DEFAULT_FX_CONFIG.baseCurrency).toUpperCase();
  const from = String(fromCurrency || base).toUpperCase();
  if (from === base) return amt;

  const rates = {
    ...DEFAULT_FX_CONFIG.rates,
    ...(fxConfig?.rates || {}),
  };
  const fromRate = Number(rates[from]);
  const baseRate = Number(rates[base]);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(baseRate) || baseRate <= 0) {
    return amt;
  }
  return amt * (fromRate / baseRate);
}

export function getEffectiveRemindDays(server, defaultRemindDays = 2) {
  if (server && server.remind_days_override !== null && server.remind_days_override !== undefined && server.remind_days_override !== '') {
    const n = Number(server.remind_days_override);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  const def = Number(defaultRemindDays);
  return Number.isFinite(def) && def >= 0 ? Math.trunc(def) : 2;
}

export function computeSummary({
  servers = [],
  calendars = [],
  year,
  month,
  fxConfig = DEFAULT_FX_CONFIG,
  todayYmd,
  remindDaysBefore = 2,
} = {}) {
  const effectiveToday = isValidYmd(todayYmd) ? todayYmd : getTodayInTimezone('Asia/Shanghai');
  const todayParsed = parseYmd(effectiveToday);
  const targetYear = Number.isFinite(Number(year)) ? Math.trunc(Number(year)) : todayParsed.year;
  const targetMonth = Number.isFinite(Number(month)) ? Math.trunc(Number(month)) : todayParsed.month;
  const baseCurrency = String(fxConfig?.baseCurrency || DEFAULT_FX_CONFIG.baseCurrency).toUpperCase();

  const activeServers = servers.filter((s) => s && (s.status || 'active') === 'active');

  let monthlyAverageRaw = 0;
  let dueInMonthTotalRaw = 0;
  let dueInMonthCount = 0;
  let overdueCount = 0;
  let urgentCount = 0;
  let dueWithin7DaysCount = 0;

  const currencyBuckets = new Map();
  const calendarBuckets = new Map();

  for (const cal of calendars) {
    calendarBuckets.set(cal.id, {
      calendarId: cal.id,
      name: cal.name,
      color: cal.color || '#111111',
      serverCount: 0,
      activeServerCount: 0,
      monthlyAverageRaw: 0,
      dueInMonthTotalRaw: 0,
      dueInMonthCount: 0,
    });
  }

  for (const srv of servers) {
    if (!srv) continue;
    if (!calendarBuckets.has(srv.calendar_id)) {
      calendarBuckets.set(srv.calendar_id, {
        calendarId: srv.calendar_id,
        name: srv.calendar_id,
        color: '#111111',
        serverCount: 0,
        activeServerCount: 0,
        monthlyAverageRaw: 0,
        dueInMonthTotalRaw: 0,
        dueInMonthCount: 0,
      });
    }
    calendarBuckets.get(srv.calendar_id).serverCount += 1;
  }

  for (const srv of activeServers) {
    const currency = String(srv.currency || baseCurrency).toUpperCase();
    const monthlyOrig = monthlyEquivalentInOriginalCurrency(
      srv.amount,
      srv.billing_cycle,
      srv.custom_interval
    );
    const monthlyConv = convertCurrency(monthlyOrig, currency, fxConfig);
    monthlyAverageRaw += monthlyConv;

    const occs = projectRenewalsInMonth(srv, targetYear, targetMonth, { onlyActive: true });
    const occAmountOrig = (Number(srv.amount) || 0) * occs.length;
    const occAmountConv = convertCurrency(occAmountOrig, currency, fxConfig);
    dueInMonthCount += occs.length;
    dueInMonthTotalRaw += occAmountConv;

    if (isValidYmd(srv.next_renewal_date)) {
      const daysLeft = diffDays(effectiveToday, srv.next_renewal_date);
      const effectiveLead = getEffectiveRemindDays(srv, remindDaysBefore);
      if (daysLeft < 0) {
        overdueCount += 1;
      } else {
        if (daysLeft <= effectiveLead) {
          urgentCount += 1;
        }
        if (daysLeft <= 7) {
          dueWithin7DaysCount += 1;
        }
      }
    }

    if (!currencyBuckets.has(currency)) {
      currencyBuckets.set(currency, {
        currency,
        serverCount: 0,
        monthlyOriginalRaw: 0,
        monthlyConvertedRaw: 0,
        dueInMonthOriginalRaw: 0,
        dueInMonthConvertedRaw: 0,
      });
    }
    const curBucket = currencyBuckets.get(currency);
    curBucket.serverCount += 1;
    curBucket.monthlyOriginalRaw += monthlyOrig;
    curBucket.monthlyConvertedRaw += monthlyConv;
    curBucket.dueInMonthOriginalRaw += occAmountOrig;
    curBucket.dueInMonthConvertedRaw += occAmountConv;

    const calBucket = calendarBuckets.get(srv.calendar_id);
    if (calBucket) {
      calBucket.activeServerCount += 1;
      calBucket.monthlyAverageRaw += monthlyConv;
      calBucket.dueInMonthTotalRaw += occAmountConv;
      calBucket.dueInMonthCount += occs.length;
    }
  }

  const byCurrency = Array.from(currencyBuckets.values())
    .map((b) => ({
      currency: b.currency,
      serverCount: b.serverCount,
      monthlyOriginal: roundMoney(b.monthlyOriginalRaw),
      monthlyConverted: roundMoney(b.monthlyConvertedRaw),
      annualConverted: roundMoney(b.monthlyConvertedRaw * 12),
      dueInMonthOriginal: roundMoney(b.dueInMonthOriginalRaw),
      dueInMonthConverted: roundMoney(b.dueInMonthConvertedRaw),
    }))
    .sort((a, b) => b.monthlyConverted - a.monthlyConverted);

  const byCalendar = Array.from(calendarBuckets.values()).map((b) => ({
    calendarId: b.calendarId,
    name: b.name,
    color: b.color,
    serverCount: b.serverCount,
    activeServerCount: b.activeServerCount,
    monthlyAverage: roundMoney(b.monthlyAverageRaw),
    annualTotal: roundMoney(b.monthlyAverageRaw * 12),
    dueInMonthTotal: roundMoney(b.dueInMonthTotalRaw),
    dueInMonthCount: b.dueInMonthCount,
  }));

  const forecast12Months = [];
  for (let offset = 0; offset < 12; offset += 1) {
    const totalM = targetYear * 12 + (targetMonth - 1) + offset;
    const fy = Math.floor(totalM / 12);
    const fm = (totalM % 12) + 1;
    let monthTotalRaw = 0;
    let count = 0;

    for (const srv of activeServers) {
      const occs = projectRenewalsInMonth(srv, fy, fm, { onlyActive: true });
      if (occs.length > 0) {
        count += occs.length;
        monthTotalRaw += convertCurrency((Number(srv.amount) || 0) * occs.length, srv.currency, fxConfig);
      }
    }

    forecast12Months.push({
      year: fy,
      month: fm,
      label: `${String(fy).padStart(4, '0')}-${String(fm).padStart(2, '0')}`,
      total: roundMoney(monthTotalRaw),
      count,
    });
  }

  return {
    baseCurrency,
    monthlyAverage: roundMoney(monthlyAverageRaw),
    annualTotal: roundMoney(monthlyAverageRaw * 12),
    dueInMonthTotal: roundMoney(dueInMonthTotalRaw),
    dueInMonthCount,
    activeServerCount: activeServers.length,
    totalServerCount: servers.length,
    overdueCount,
    urgentCount,
    dueWithin7DaysCount,
    byCurrency,
    byCalendar,
    forecast12Months,
  };
}

export function buildEventsByDate({
  servers = [],
  calendars = [],
  year,
  month,
  fxConfig = DEFAULT_FX_CONFIG,
  todayYmd,
  remindDaysBefore = 2,
} = {}) {
  const effectiveToday = isValidYmd(todayYmd) ? todayYmd : getTodayInTimezone('Asia/Shanghai');
  const todayParsed = parseYmd(effectiveToday);
  const targetYear = Number.isFinite(Number(year)) ? Math.trunc(Number(year)) : todayParsed.year;
  const targetMonth = Number.isFinite(Number(month)) ? Math.trunc(Number(month)) : todayParsed.month;
  const isCurrentMonth =
    targetYear === todayParsed.year && targetMonth === todayParsed.month;
  const baseCurrency = String(fxConfig?.baseCurrency || DEFAULT_FX_CONFIG.baseCurrency).toUpperCase();
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const eventsByDate = {};

  for (const srv of servers) {
    if (!srv || !isValidYmd(srv.next_renewal_date)) continue;
    const status = srv.status || 'active';
    if (status === 'cancelled') continue;

    let occs = projectRenewalsInMonth(srv, targetYear, targetMonth);

    // When viewing the current month (当月), also display servers whose next renewal
    // falls in another month on their corresponding day-of-month (clamped to month end),
    // showing the exact remaining time to next_renewal_date so the current month is never blank.
    if (occs.length === 0 && isCurrentMonth) {
      const anchorParsed = parseYmd(srv.next_renewal_date);
      const displayDay = Math.min(anchorParsed.day, daysInMonth(targetYear, targetMonth));
      const displayDate = formatYmd(targetYear, targetMonth, displayDay);
      occs = [
        {
          date: displayDate,
          actualDueDate: srv.next_renewal_date,
          isPrimary: false,
          isFutureAnchor: true,
          occurrenceIndex: -1,
        },
      ];
    }

    if (occs.length === 0) continue;

    const cal = calMap.get(srv.calendar_id);
    const effectiveLead = getEffectiveRemindDays(srv, remindDaysBefore);
    const convertedAmount = roundMoney(convertCurrency(srv.amount, srv.currency, fxConfig));

    for (const occ of occs) {
      const dueDateForCountdown = occ.actualDueDate || occ.date;
      const daysLeft = diffDays(effectiveToday, dueDateForCountdown);
      const isFutureAnchor = Boolean(occ.isFutureAnchor);
      const countsForUrgency = occ.isPrimary || isFutureAnchor;
      const isOverdue = countsForUrgency && status === 'active' && daysLeft < 0;
      const isUrgent = countsForUrgency && status === 'active' && daysLeft >= 0 && daysLeft <= effectiveLead;

      const event = {
        date: occ.date,
        isPrimary: occ.isPrimary,
        isFutureAnchor,
        occurrenceIndex: occ.occurrenceIndex,
        serverId: srv.id,
        calendarId: srv.calendar_id,
        calendarName: cal?.name || '',
        calendarColor: cal?.color || '#111111',
        name: srv.name,
        provider: srv.provider || '',
        region: srv.region || '',
        ip: srv.ip || '',
        amount: Number(srv.amount) || 0,
        currency: String(srv.currency || baseCurrency).toUpperCase(),
        convertedAmount,
        baseCurrency,
        billingCycle: srv.billing_cycle,
        customInterval: srv.custom_interval ?? null,
        autoRenew: Boolean(srv.auto_renew),
        status,
        remindEnabled: Boolean(srv.remind_enabled),
        remindDaysOverride: srv.remind_days_override ?? null,
        nextRenewalDate: srv.next_renewal_date,
        renewalUrl: srv.renewal_url || '',
        notes: srv.notes || '',
        daysLeft,
        isOverdue,
        isUrgent,
      };

      if (!eventsByDate[occ.date]) {
        eventsByDate[occ.date] = [];
      }
      eventsByDate[occ.date].push(event);
    }
  }

  for (const dateKey of Object.keys(eventsByDate)) {
    eventsByDate[dateKey].sort((a, b) => {
      const prioA = a.isOverdue ? 0 : a.isUrgent ? 1 : a.isPrimary ? 2 : a.isFutureAnchor ? 4 : 3;
      const prioB = b.isOverdue ? 0 : b.isUrgent ? 1 : b.isPrimary ? 2 : b.isFutureAnchor ? 4 : 3;
      if (prioA !== prioB) return prioA - prioB;
      if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
      if (b.convertedAmount !== a.convertedAmount) return b.convertedAmount - a.convertedAmount;
      return a.name.localeCompare(b.name);
    });
  }

  return eventsByDate;
}
