/**
 * Central client state, formatting utilities, currency math & live CSS injection
 */

const now = new Date();

export const CURRENCY_SYMBOLS = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  HKD: 'HK$',
  GBP: '£',
  JPY: '¥'
};

export const MONTH_NAMES_CN = [
  '一月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '十一月', '十二月'
];

export const CYCLE_LABELS = {
  monthly: '按月',
  quarterly: '按季',
  semiannual: '半年',
  yearly: '按年',
  biennial: '两年',
  triennial: '三年',
  custom_days: '自定义天数',
  custom_months: '自定义月数'
};

export const DEFAULT_FX = {
  baseCurrency: 'CNY',
  autoUpdate: true,
  updateIntervalHours: 24,
  source: 'default',
  lastUpdatedAt: '',
  lastError: '',
  rates: {
    CNY: 1,
    USD: 7.25,
    EUR: 7.85,
    HKD: 0.93,
    GBP: 9.15,
    JPY: 0.048
  }
};

export const state = {
  year: now.getFullYear(),
  month: now.getMonth() + 1,
  today: formatLocalYmd(now),
  activeCalendarId: loadSavedCalendarId(),
  searchQuery: '',
  calendars: [],
  servers: [],
  eventsByDate: {},
  summary: null,
  appearance: {
    preset: 'swiss-white',
    globalCss: ''
  },
  fx: { ...DEFAULT_FX, rates: { ...DEFAULT_FX.rates } },
  telegram: {
    enabled: false,
    hasBotToken: false,
    botTokenMasked: '',
    chatId: '',
    apiBase: 'https://api.telegram.org',
    remindDaysBefore: 2,
    catchUpWindow: true,
    dailyCheckTime: '09:00',
    timezone: 'Asia/Shanghai',
    messageTemplate: ''
  },
  reminderLogs: [],
  auth: {
    enabled: true,
    setupRequired: false,
    authenticated: false,
    accessMode: 'private',
    passwordSource: 'db'
  },
  // Track live unsaved CSS studio draft
  cssDraft: {
    scope: 'global', // 'global' | 'calendar'
    preset: 'swiss-white',
    globalCss: '',
    calendarCss: ''
  }
};

function loadSavedCalendarId() {
  try {
    return localStorage.getItem('srcal_active_calendar') || 'all';
  } catch {
    return 'all';
  }
}

export function saveActiveCalendarId(calendarId) {
  state.activeCalendarId = calendarId || 'all';
  try {
    localStorage.setItem('srcal_active_calendar', state.activeCalendarId);
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof document !== 'undefined') {
      document.cookie = `srcal_cal=${encodeURIComponent(state.activeCalendarId)}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
  } catch {
    // ignore cookie errors
  }
}

export function formatLocalYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMoney(amount, currency = 'CNY', { compact = false } = {}) {
  const num = Number(amount);
  const safe = Number.isFinite(num) ? num : 0;
  const code = String(currency || 'CNY').toUpperCase();
  const sym = CURRENCY_SYMBOLS[code] ?? `${code} `;

  if (compact) {
    if (Math.abs(safe) >= 10000) {
      return `${sym}${(safe / 1000).toFixed(1)}k`;
    }
    const isWhole = Math.abs(safe - Math.round(safe)) < 0.005;
    if (code === 'JPY' || isWhole) {
      return `${sym}${Math.round(safe).toLocaleString('en-US')}`;
    }
    return `${sym}${safe.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  const digits = code === 'JPY' ? 0 : 2;
  return `${sym}${safe.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })}`;
}

export function formatCycle(cycle, customInterval) {
  if (cycle === 'custom_days') {
    const n = Math.max(1, Number(customInterval) || 30);
    return `每 ${n} 天`;
  }
  if (cycle === 'custom_months') {
    const n = Math.max(1, Number(customInterval) || 1);
    return `每 ${n} 个月`;
  }
  return CYCLE_LABELS[cycle] || cycle || '按月';
}

export function calcMonthlyEquivalent(amount, billingCycle, customInterval) {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt < 0) return 0;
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

export function convertCurrencyLocal(amount, fromCurrency, fxConfig = state.fx) {
  const amt = Number(amount);
  if (!Number.isFinite(amt)) return 0;
  const base = String(fxConfig?.baseCurrency || 'CNY').toUpperCase();
  const from = String(fromCurrency || base).toUpperCase();
  if (from === base) return amt;
  const rates = { ...DEFAULT_FX.rates, ...(fxConfig?.rates || {}) };
  const fromRate = Number(rates[from]);
  const baseRate = Number(rates[base]);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(baseRate) || baseRate <= 0) {
    return amt;
  }
  return amt * (fromRate / baseRate);
}

export function getActiveCalendar() {
  if (!state.activeCalendarId || state.activeCalendarId === 'all') return null;
  return state.calendars.find((c) => c.id === state.activeCalendarId) || null;
}

export function getCalendarById(id) {
  return state.calendars.find((c) => c.id === id) || null;
}

export function getServerById(id) {
  return state.servers.find((s) => s.id === id) || null;
}

export function isReadOnlyMode() {
  return !state.auth.authenticated;
}

export function matchesSearchFilter(item, query = state.searchQuery) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  if (!item || typeof item !== 'object') return false;

  const fields = [
    item.name,
    item.provider,
    item.region,
    item.calendarName,
    item.currency
  ];
  if (!isReadOnlyMode()) {
    fields.push(item.ip, item.notes);
  }
  return fields.some((val) => val && String(val).toLowerCase().includes(q));
}

/**
 * Apply global + active calendar CSS to DOM <style> nodes and mirror to localStorage
 */
export function applyStylesToDom({ globalCss, calendarCss, persistCache = true } = {}) {
  const globalStyleEl = document.getElementById('user-global-css');
  const calStyleEl = document.getElementById('user-calendar-css');

  const resolvedGlobal =
    globalCss !== undefined ? String(globalCss || '') : String(state.appearance?.globalCss || '');
  const activeCal = getActiveCalendar();
  const resolvedCal =
    calendarCss !== undefined
      ? String(calendarCss || '')
      : String(activeCal?.custom_css || '');

  if (globalStyleEl) {
    globalStyleEl.textContent = resolvedGlobal;
  }
  if (calStyleEl) {
    calStyleEl.textContent = resolvedCal;
  }

  const indicator = document.getElementById('css-active-indicator');
  if (indicator) {
    const hasCustom = Boolean(resolvedGlobal.trim() || resolvedCal.trim());
    indicator.hidden = !hasCustom;
  }

  if (persistCache) {
    try {
      localStorage.setItem('srcal_global_css', resolvedGlobal);
      const map = {};
      for (const cal of state.calendars) {
        if (cal.custom_css && cal.custom_css.trim()) {
          map[cal.id] = cal.custom_css;
        }
      }
      localStorage.setItem('srcal_calendar_css_map', JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
  }
}

/**
 * Update state from /api/bootstrap response
 */
export function hydrateFromBootstrap(data) {
  if (!data) return;
  if (Number.isFinite(Number(data.year))) state.year = Number(data.year);
  if (Number.isFinite(Number(data.month))) state.month = Number(data.month);
  if (data.today) state.today = data.today;
  if (Array.isArray(data.calendars)) state.calendars = data.calendars;
  if (Array.isArray(data.servers)) state.servers = data.servers;
  if (data.eventsByDate && typeof data.eventsByDate === 'object') {
    state.eventsByDate = data.eventsByDate;
  } else {
    state.eventsByDate = {};
  }
  if (data.summary) state.summary = data.summary;
  if (data.appearance) {
    state.appearance = {
      preset: data.appearance.preset || 'swiss-white',
      globalCss: data.appearance.globalCss || ''
    };
  }
  if (data.fx) {
    state.fx = {
      ...DEFAULT_FX,
      ...data.fx,
      baseCurrency: data.fx.baseCurrency || 'CNY',
      autoUpdate: data.fx.autoUpdate !== undefined ? Boolean(data.fx.autoUpdate) : true,
      updateIntervalHours: Number(data.fx.updateIntervalHours) || 24,
      source: data.fx.source || '',
      lastUpdatedAt: data.fx.lastUpdatedAt || '',
      lastError: data.fx.lastError || '',
      rates: { ...DEFAULT_FX.rates, ...(data.fx.rates || {}) }
    };
  }
  if (data.telegram) {
    state.telegram = { ...state.telegram, ...data.telegram };
  }

  // Ensure activeCalendarId still exists
  if (
    state.activeCalendarId !== 'all' &&
    !state.calendars.some((c) => c.id === state.activeCalendarId)
  ) {
    saveActiveCalendarId('all');
  }
}

export function hydrateFromCalendarView(data) {
  if (!data) return;
  if (Number.isFinite(Number(data.year))) state.year = Number(data.year);
  if (Number.isFinite(Number(data.month))) state.month = Number(data.month);
  if (data.today) state.today = data.today;
  state.eventsByDate =
    data.eventsByDate && typeof data.eventsByDate === 'object' ? data.eventsByDate : {};
  if (data.summary) state.summary = data.summary;
}

/**
 * Crisp Swiss toast notifications
 */
export function showToast(message, type = 'info', durationMs = 3200) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast--error' : type === 'success' ? 'toast--success' : ''}`;
  el.textContent = String(message || '');
  region.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, durationMs);
}
