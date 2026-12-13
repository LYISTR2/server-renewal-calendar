import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getTodayInTimezone,
  getTimeInTimezone,
  diffDays,
  addDays,
  addMonthsClamped,
  advanceRenewalDate,
  projectRenewalsInMonth,
  monthlyEquivalentInOriginalCurrency,
  convertCurrency,
  computeSummary,
  buildEventsByDate,
  rollForwardRenewalDate,
  rollForwardAutoRenewServers,
} from '../src/renewal-math.js';

const DEFAULT_FX = {
  baseCurrency: 'CNY',
  rates: {
    CNY: 1,
    USD: 7.25,
    EUR: 7.85,
    HKD: 0.93,
    GBP: 9.15,
    JPY: 0.048,
  },
};

describe('timezone helpers', () => {
  it('computes today and clock time accurately across timezones', () => {
    // 2026-06-15 17:30:00 UTC -> 2026-06-16 01:30 in Asia/Shanghai (+08:00)
    const instant = new Date('2026-06-15T17:30:00Z');
    assert.equal(getTodayInTimezone('UTC', instant), '2026-06-15');
    assert.equal(getTodayInTimezone('Asia/Shanghai', instant), '2026-06-16');

    const shTime = getTimeInTimezone('Asia/Shanghai', instant);
    assert.equal(shTime.date, '2026-06-16');
    assert.equal(shTime.hhmm, '01:30');
    assert.equal(shTime.hour, 1);
    assert.equal(shTime.minute, 30);
  });

  it('falls back to UTC cleanly when given an invalid timezone', () => {
    const instant = new Date('2026-06-15T17:30:00Z');
    assert.equal(getTodayInTimezone('Invalid/Timezone_XYZ', instant), '2026-06-15');
    const t = getTimeInTimezone('Invalid/Timezone_XYZ', instant);
    assert.equal(t.date, '2026-06-15');
    assert.equal(t.hhmm, '17:30');
  });
});

describe('date arithmetic: diffDays, addDays, addMonthsClamped', () => {
  it('diffDays handles same day, positive, negative, leap years, and DST transitions', () => {
    assert.equal(diffDays('2026-03-10', '2026-03-10'), 0);
    assert.equal(diffDays('2026-03-10', '2026-03-12'), 2);
    assert.equal(diffDays('2026-03-10', '2026-03-05'), -5);
    // Non-leap year vs leap year February
    assert.equal(diffDays('2026-02-28', '2026-03-01'), 1);
    assert.equal(diffDays('2028-02-28', '2028-03-01'), 2);
    // Across US/EU DST transition dates
    assert.equal(diffDays('2026-03-07', '2026-03-09'), 2);
    assert.equal(diffDays('2026-10-31', '2026-11-02'), 2);
    // Across year boundary
    assert.equal(diffDays('2026-12-30', '2027-01-02'), 3);
  });

  it('addDays adds positive, zero, and negative day offsets across month/year boundaries', () => {
    assert.equal(addDays('2026-03-10', 0), '2026-03-10');
    assert.equal(addDays('2026-12-30', 5), '2027-01-04');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2028-03-01', -1), '2028-02-29');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2028-02-28', 2), '2028-03-01');
  });

  it('addMonthsClamped clamps month-end dates properly for leap & non-leap years', () => {
    // Jan 31 -> Feb 28 (non-leap) and Feb 29 (leap)
    assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonthsClamped('2028-01-31', 1), '2028-02-29');
    // Mar 31 -> Apr 30
    assert.equal(addMonthsClamped('2026-03-31', 1), '2026-04-30');
    // May 31 -> Jun 30
    assert.equal(addMonthsClamped('2026-05-31', 1), '2026-06-30');
    // Multi-month rollover into next year Feb
    assert.equal(addMonthsClamped('2026-10-31', 4), '2027-02-28');
    // Leap day + 12 months -> Feb 28; + 48 months -> Feb 29
    assert.equal(addMonthsClamped('2024-02-29', 12), '2025-02-28');
    assert.equal(addMonthsClamped('2024-02-29', 48), '2028-02-29');
    // Regular mid-month date
    assert.equal(addMonthsClamped('2026-01-15', 3), '2026-04-15');
    assert.equal(addMonthsClamped('2026-11-15', 3), '2027-02-15');
  });
});

describe('advanceRenewalDate across all billing cycles', () => {
  it('advances standard cycles accurately', () => {
    assert.equal(advanceRenewalDate('2026-01-31', 'monthly'), '2026-02-28');
    assert.equal(advanceRenewalDate('2028-01-31', 'monthly'), '2028-02-29');
    assert.equal(advanceRenewalDate('2026-01-15', 'quarterly'), '2026-04-15');
    assert.equal(advanceRenewalDate('2026-11-30', 'quarterly'), '2027-02-28');
    assert.equal(advanceRenewalDate('2026-01-15', 'semiannual'), '2026-07-15');
    assert.equal(advanceRenewalDate('2026-05-10', 'yearly'), '2027-05-10');
    assert.equal(advanceRenewalDate('2024-02-29', 'yearly'), '2025-02-28');
    assert.equal(advanceRenewalDate('2026-05-10', 'biennial'), '2028-05-10');
    assert.equal(advanceRenewalDate('2026-05-10', 'triennial'), '2029-05-10');
  });

  it('advances custom_days and custom_months cycles with safe minimums', () => {
    assert.equal(advanceRenewalDate('2026-03-01', 'custom_days', 10), '2026-03-11');
    assert.equal(advanceRenewalDate('2026-03-01', 'custom_days', 45), '2026-04-15');
    // Default fallback when interval missing/zero for custom_days is 30
    assert.equal(advanceRenewalDate('2026-03-01', 'custom_days', null), '2026-03-31');

    assert.equal(advanceRenewalDate('2026-01-31', 'custom_months', 4), '2026-05-31');
    assert.equal(advanceRenewalDate('2026-01-31', 'custom_months', 3), '2026-04-30');
    // Fallback minimum 1 month
    assert.equal(advanceRenewalDate('2026-03-15', 'custom_months', 0), '2026-04-15');
  });
});

describe('projectRenewalsInMonth', () => {
  it('marks exact next_renewal_date as primary and future cycles as projected', () => {
    const server = {
      id: 'srv-1',
      status: 'active',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-15',
    };

    // Before next_renewal_date -> no events
    assert.deepEqual(projectRenewalsInMonth(server, 2026, 2), []);

    // Primary month
    const mar = projectRenewalsInMonth(server, 2026, 3);
    assert.equal(mar.length, 1);
    assert.equal(mar[0].date, '2026-03-15');
    assert.equal(mar[0].isPrimary, true);
    assert.equal(mar[0].occurrenceIndex, 0);

    // Projected future month
    const jun = projectRenewalsInMonth(server, 2026, 6);
    assert.equal(jun.length, 1);
    assert.equal(jun[0].date, '2026-06-15');
    assert.equal(jun[0].isPrimary, false);
    assert.equal(jun[0].occurrenceIndex, 3);
  });

  it('projects multiple occurrences within a single month for custom_days: 10', () => {
    const server = {
      id: 'srv-fast',
      status: 'active',
      billing_cycle: 'custom_days',
      custom_interval: 10,
      next_renewal_date: '2026-03-02',
    };

    const mar = projectRenewalsInMonth(server, 2026, 3);
    assert.deepEqual(
      mar.map((e) => ({ date: e.date, isPrimary: e.isPrimary, occurrenceIndex: e.occurrenceIndex })),
      [
        { date: '2026-03-02', isPrimary: true, occurrenceIndex: 0 },
        { date: '2026-03-12', isPrimary: false, occurrenceIndex: 1 },
        { date: '2026-03-22', isPrimary: false, occurrenceIndex: 2 },
      ],
    );

    const apr = projectRenewalsInMonth(server, 2026, 4);
    assert.deepEqual(
      apr.map((e) => e.date),
      ['2026-04-01', '2026-04-11', '2026-04-21'],
    );
    assert.ok(apr.every((e) => e.isPrimary === false));
  });

  it('shows overdue renewal in its past month and projects forward into later months', () => {
    const overdue = {
      id: 'srv-overdue',
      status: 'active',
      billing_cycle: 'quarterly',
      next_renewal_date: '2026-01-10',
    };

    const jan = projectRenewalsInMonth(overdue, 2026, 1);
    assert.equal(jan.length, 1);
    assert.equal(jan[0].date, '2026-01-10');
    assert.equal(jan[0].isPrimary, true);

    assert.deepEqual(projectRenewalsInMonth(overdue, 2026, 2), []);

    const apr = projectRenewalsInMonth(overdue, 2026, 4);
    assert.equal(apr.length, 1);
    assert.equal(apr[0].date, '2026-04-10');
    assert.equal(apr[0].isPrimary, false);
  });

  it('excludes cancelled servers by default while still projecting paused servers', () => {
    const cancelled = {
      id: 'srv-cancel',
      status: 'cancelled',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-10',
    };
    const paused = {
      id: 'srv-pause',
      status: 'paused',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-10',
    };

    assert.deepEqual(projectRenewalsInMonth(cancelled, 2026, 3), []);
    const pausedRes = projectRenewalsInMonth(paused, 2026, 3);
    assert.equal(pausedRes.length, 1);
    assert.equal(pausedRes[0].date, '2026-03-10');
  });
});

describe('monthlyEquivalentInOriginalCurrency & convertCurrency', () => {
  it('calculates monthly equivalent across all billing cycles', () => {
    assert.equal(monthlyEquivalentInOriginalCurrency(100, 'monthly'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(300, 'quarterly'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(600, 'semiannual'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(1200, 'yearly'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(2400, 'biennial'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(3600, 'triennial'), 100);
    assert.equal(monthlyEquivalentInOriginalCurrency(400, 'custom_months', 4), 100);

    const customDaysMonthly = monthlyEquivalentInOriginalCurrency(30, 'custom_days', 30);
    assert.ok(Math.abs(customDaysMonthly - 365.25 / 12) < 1e-9);
  });

  it('converts accurately when switching baseCurrency between CNY, USD, and EUR', () => {
    // Base CNY
    assert.equal(convertCurrency(100, 'CNY', DEFAULT_FX), 100);
    assert.equal(convertCurrency(10, 'USD', DEFAULT_FX), 72.5);
    assert.equal(convertCurrency(10, 'EUR', DEFAULT_FX), 78.5);

    // Base USD
    const usdFx = { ...DEFAULT_FX, baseCurrency: 'USD' };
    assert.equal(convertCurrency(10, 'USD', usdFx), 10);
    assert.ok(Math.abs(convertCurrency(72.5, 'CNY', usdFx) - 10) < 1e-9);
    assert.ok(Math.abs(convertCurrency(10, 'EUR', usdFx) - (10 * 7.85) / 7.25) < 1e-9);

    // Base EUR
    const eurFx = { ...DEFAULT_FX, baseCurrency: 'EUR' };
    assert.equal(convertCurrency(10, 'EUR', eurFx), 10);
    assert.ok(Math.abs(convertCurrency(78.5, 'CNY', eurFx) - 10) < 1e-9);
    assert.ok(Math.abs(convertCurrency(10, 'USD', eurFx) - (10 * 7.25) / 7.85) < 1e-9);
  });
});

describe('computeSummary', () => {
  const calendars = [
    { id: 'cal-prod', name: '生产集群', color: '#111111' },
    { id: 'cal-node', name: '个人节点', color: '#E1251B' },
  ];

  const servers = [
    // Active monthly CNY, due in 2 days (urgent!)
    {
      id: 's1',
      calendar_id: 'cal-prod',
      name: 'HK-Prod-01',
      amount: 100,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-12',
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
    },
    // Active yearly USD ($120/yr -> $10/mo -> 72.5 CNY/mo), due in 5 days (not urgent for default 2d, within 7d)
    {
      id: 's2',
      calendar_id: 'cal-prod',
      name: 'US-Yearly-02',
      amount: 120,
      currency: 'USD',
      billing_cycle: 'yearly',
      next_renewal_date: '2026-03-15',
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
    },
    // Active quarterly EUR (€30/qtr -> €10/mo -> 78.5 CNY/mo), OVERDUE (yesterday)
    {
      id: 's3',
      calendar_id: 'cal-node',
      name: 'DE-Overdue-03',
      amount: 30,
      currency: 'EUR',
      billing_cycle: 'quarterly',
      next_renewal_date: '2026-03-09',
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
    },
    // Active monthly CNY, due in 4 days, but custom remind_days_override = 5 -> counts as urgent!
    {
      id: 's4',
      calendar_id: 'cal-node',
      name: 'JP-Override-04',
      amount: 50,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-14',
      status: 'active',
      remind_enabled: 1,
      remind_days_override: 5,
    },
    // Paused & cancelled servers should NOT count toward spend totals or activeServerCount
    {
      id: 's5',
      calendar_id: 'cal-node',
      name: 'Paused-05',
      amount: 999,
      currency: 'CNY',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-11',
      status: 'paused',
      remind_enabled: 1,
    },
    {
      id: 's6',
      calendar_id: 'cal-prod',
      name: 'Cancelled-06',
      amount: 888,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_renewal_date: '2026-03-11',
      status: 'cancelled',
      remind_enabled: 1,
    },
  ];

  it('computes monthlyAverage, annualTotal, dueInMonth, urgentCount, overdueCount, byCalendar, and 12-month forecast', () => {
    const summary = computeSummary({
      servers,
      calendars,
      year: 2026,
      month: 3,
      fxConfig: DEFAULT_FX,
      todayYmd: '2026-03-10',
      remindDaysBefore: 2,
    });

    assert.equal(summary.baseCurrency, 'CNY');
    assert.equal(summary.activeServerCount, 4);

    // Monthly average:
    // s1: 100 CNY
    // s2: 120/12 * 7.25 = 72.5 CNY
    // s3: 30/3 * 7.85 = 78.5 CNY
    // s4: 50 CNY
    // Total = 301.00 CNY
    assert.equal(summary.monthlyAverage, 301);
    assert.equal(summary.annualTotal, 3612);

    // Due in 2026-03 (active only):
    // s1: 100 CNY (Mar 12)
    // s2: 120 * 7.25 = 870 CNY (Mar 15)
    // s3: 30 * 7.85 = 235.5 CNY (Mar 9)
    // s4: 50 CNY (Mar 14)
    // Total = 1255.50 CNY, count = 4
    assert.equal(summary.dueInMonthTotal, 1255.5);
    assert.equal(summary.dueInMonthCount, 4);

    // Counts relative to todayYmd = 2026-03-10:
    // s3: -1 day (overdue)
    // s1: +2 days (urgent, <= 2)
    // s4: +4 days (urgent because remind_days_override = 5)
    // s2: +5 days (dueWithin7Days, not urgent)
    assert.equal(summary.overdueCount, 1);
    assert.equal(summary.urgentCount, 2);
    assert.equal(summary.dueWithin7DaysCount, 3);

    // byCalendar breakdown
    assert.ok(Array.isArray(summary.byCalendar));
    const prodCal = summary.byCalendar.find((c) => c.calendarId === 'cal-prod' || c.id === 'cal-prod');
    const nodeCal = summary.byCalendar.find((c) => c.calendarId === 'cal-node' || c.id === 'cal-node');
    assert.ok(prodCal, 'cal-prod present in byCalendar');
    assert.ok(nodeCal, 'cal-node present in byCalendar');
    assert.equal(prodCal.monthlyAverage, 172.5);
    assert.equal(nodeCal.monthlyAverage, 128.5);

    // 12-month forecast
    assert.equal(summary.forecast12Months.length, 12);
    assert.equal(summary.forecast12Months[0].label, '2026-03');
    assert.equal(summary.forecast12Months[0].total, 1255.5);
    assert.equal(summary.forecast12Months[0].count, 4);

    // 2026-04: s1 (100) + s4 (50) = 150 CNY, count 2
    assert.equal(summary.forecast12Months[1].label, '2026-04');
    assert.equal(summary.forecast12Months[1].total, 150);
    assert.equal(summary.forecast12Months[1].count, 2);

    // 2026-06: s1 (100) + s4 (50) + s3 quarterly (235.5) = 385.5 CNY, count 3
    assert.equal(summary.forecast12Months[3].label, '2026-06');
    assert.equal(summary.forecast12Months[3].total, 385.5);
    assert.equal(summary.forecast12Months[3].count, 3);

    // 2027-02 is the 12th month
    assert.equal(summary.forecast12Months[11].label, '2027-02');
  });

  it('recalculates summary totals accurately when baseCurrency switches to USD', () => {
    const usdSummary = computeSummary({
      servers,
      calendars,
      year: 2026,
      month: 3,
      fxConfig: { ...DEFAULT_FX, baseCurrency: 'USD' },
      todayYmd: '2026-03-10',
      remindDaysBefore: 2,
    });

    assert.equal(usdSummary.baseCurrency, 'USD');
    const expectedMonthlyUsd = Math.round((301 / 7.25) * 100) / 100;
    assert.equal(usdSummary.monthlyAverage, expectedMonthlyUsd);
    const expectedAnnualUsd = Math.round((301 / 7.25) * 12 * 100) / 100;
    assert.ok(Math.abs(usdSummary.annualTotal - expectedAnnualUsd) <= 0.02);
  });
});

describe('buildEventsByDate current-month future server display & countdowns', () => {
  const calendars = [{ id: 'cal-1', name: '服务器', color: '#0A7A4B' }];

  it('displays future-month servers on their clamped day-of-month in the current month with exact daysLeft countdown', () => {
    const servers = [
      {
        id: 'srv-jan',
        calendar_id: 'cal-1',
        name: 'Next-Month-VPS',
        amount: 20,
        currency: 'USD',
        billing_cycle: 'monthly',
        next_renewal_date: '2027-01-05', // 23 days after 2026-12-13
        status: 'active',
        remind_enabled: 1,
      },
      {
        id: 'srv-aug-end',
        calendar_id: 'cal-1',
        name: 'Annual-31st',
        amount: 199,
        currency: 'CNY',
        billing_cycle: 'yearly',
        next_renewal_date: '2026-08-31',
        status: 'active',
        remind_enabled: 1,
      },
      {
        id: 'srv-cancelled',
        calendar_id: 'cal-1',
        name: 'Cancelled-Box',
        amount: 50,
        currency: 'CNY',
        billing_cycle: 'yearly',
        next_renewal_date: '2027-05-10',
        status: 'cancelled',
      },
    ];

    // 1. Viewing current month 2026-12 (today = 2026-12-13):
    // srv-jan (due 2027-01-05) appears on 2026-12-05 as isFutureAnchor with daysLeft = 23!
    const decEvents = buildEventsByDate({
      servers: [servers[0], servers[2]],
      calendars,
      year: 2026,
      month: 12,
      todayYmd: '2026-12-13',
    });
    assert.ok(decEvents['2026-12-05'], 'future server should anchor onto day 05 of current month');
    assert.equal(decEvents['2026-12-05'].length, 1);
    const evJan = decEvents['2026-12-05'][0];
    assert.equal(evJan.serverId, 'srv-jan');
    assert.equal(evJan.isFutureAnchor, true);
    assert.equal(evJan.isPrimary, false);
    assert.equal(evJan.isOverdue, false);
    assert.equal(evJan.daysLeft, 23);
    assert.equal(evJan.nextRenewalDate, '2027-01-05');
    assert.equal(decEvents['2026-12-10'], undefined, 'cancelled servers must remain hidden');

    // 2. Month-end clamping in February current month (2026-02-10, non-leap -> day 31 clamps to 2026-02-28)
    const febEvents = buildEventsByDate({
      servers: [servers[1]],
      calendars,
      year: 2026,
      month: 2,
      todayYmd: '2026-02-10',
    });
    assert.ok(febEvents['2026-02-28'], '31st due date must clamp to Feb 28 in current month');
    assert.equal(febEvents['2026-02-28'][0].daysLeft, diffDays('2026-02-10', '2026-08-31'));
    assert.equal(febEvents['2026-02-28'][0].isFutureAnchor, true);

    // 3. Viewing a non-current month (e.g. 2026-05 when today is 2026-02-10) only shows May renewals
    const mayEvents = buildEventsByDate({
      servers: [servers[1]],
      calendars,
      year: 2026,
      month: 5,
      todayYmd: '2026-02-10',
    });
    assert.deepEqual(mayEvents, {});
  });
});

describe('rollForwardRenewalDate & rollForwardAutoRenewServers', () => {
  it('advances past-due auto-renew dates while preserving month-end anchors and leaving today/future untouched', async () => {
    // Jan 31 monthly rolled forward on Mar 15 must preserve 31st anchor -> 2026-03-31 (not Mar 28!)
    assert.equal(rollForwardRenewalDate('2026-01-31', 'monthly', null, '2026-03-15'), '2026-03-31');
    // Same day (>= todayYmd) stays untouched
    assert.equal(rollForwardRenewalDate('2026-03-15', 'monthly', null, '2026-03-15'), '2026-03-15');
    // Custom 15-day interval
    assert.equal(rollForwardRenewalDate('2026-03-01', 'custom_days', 15, '2026-03-17'), '2026-03-31');

    const rows = [
      {
        id: 'auto-past',
        status: 'active',
        auto_renew: 1,
        billing_cycle: 'monthly',
        custom_interval: null,
        next_renewal_date: '2026-01-31',
      },
      {
        id: 'manual-past',
        status: 'active',
        auto_renew: 0,
        billing_cycle: 'monthly',
        custom_interval: null,
        next_renewal_date: '2026-02-10',
      },
      {
        id: 'auto-today',
        status: 'active',
        auto_renew: 1,
        billing_cycle: 'monthly',
        custom_interval: null,
        next_renewal_date: '2026-03-15',
      },
    ];

    const mockDb = {
      listServers: async () => rows,
      updateServer: async (id, patch) => {
        const target = rows.find((r) => r.id === id);
        Object.assign(target, patch);
        return target;
      },
    };

    const advanced = await rollForwardAutoRenewServers(mockDb, '2026-03-15');
    assert.equal(advanced.length, 1);
    assert.equal(advanced[0].id, 'auto-past');
    assert.equal(advanced[0].nextDate, '2026-03-31');
    assert.equal(rows[1].next_renewal_date, '2026-02-10', 'manual-renew server must stay overdue');
    assert.equal(rows[2].next_renewal_date, '2026-03-15', 'due-today server must not advance early');
  });
});
