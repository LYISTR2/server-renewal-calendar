import {
  DEFAULT_FX_CONFIG as BASE_FX_CONFIG,
  addDays,
  getTodayInTimezone,
} from './renewal-math.js';

export const DEFAULT_FX_CONFIG = Object.freeze({
  baseCurrency: BASE_FX_CONFIG.baseCurrency,
  autoUpdate: true,
  updateIntervalHours: 24,
  source: 'default',
  lastUpdatedAt: '',
  lastError: '',
  rates: Object.freeze({ ...BASE_FX_CONFIG.rates }),
});

export function normalizeFxConfig(stored) {
  const rates = { ...DEFAULT_FX_CONFIG.rates };
  if (stored?.rates && typeof stored.rates === 'object') {
    for (const [k, v] of Object.entries(stored.rates)) {
      const code = String(k).trim().toUpperCase();
      const num = Number(v);
      if (code && Number.isFinite(num) && num > 0) {
        rates[code] = num;
      }
    }
  }
  const baseCurrency =
    typeof stored?.baseCurrency === 'string' && stored.baseCurrency.trim()
      ? stored.baseCurrency.trim().toUpperCase()
      : DEFAULT_FX_CONFIG.baseCurrency;
  const rawHours = Number(stored?.updateIntervalHours);
  const updateIntervalHours = Number.isFinite(rawHours)
    ? Math.min(168, Math.max(1, Math.trunc(rawHours)))
    : DEFAULT_FX_CONFIG.updateIntervalHours;

  return {
    baseCurrency,
    autoUpdate:
      stored?.autoUpdate !== undefined
        ? Boolean(stored.autoUpdate)
        : DEFAULT_FX_CONFIG.autoUpdate,
    updateIntervalHours,
    source:
      typeof stored?.source === 'string' && stored.source.trim()
        ? stored.source.trim()
        : DEFAULT_FX_CONFIG.source,
    lastUpdatedAt: typeof stored?.lastUpdatedAt === 'string' ? stored.lastUpdatedAt : '',
    lastError: typeof stored?.lastError === 'string' ? stored.lastError : '',
    rates,
  };
}

export function mergeFxPatch(current, patch = {}) {
  const base = normalizeFxConfig(current);
  const nextRates = { ...base.rates };
  if (patch.rates && typeof patch.rates === 'object') {
    for (const [k, v] of Object.entries(patch.rates)) {
      const code = String(k).trim().toUpperCase();
      const num = Number(v);
      if (code && Number.isFinite(num) && num > 0) {
        nextRates[code] = num;
      }
    }
  }
  const nextBase =
    typeof patch.baseCurrency === 'string' && patch.baseCurrency.trim()
      ? patch.baseCurrency.trim().toUpperCase()
      : base.baseCurrency;
  const rawHours =
    patch.updateIntervalHours !== undefined
      ? Number(patch.updateIntervalHours)
      : base.updateIntervalHours;
  const nextHours = Number.isFinite(rawHours)
    ? Math.min(168, Math.max(1, Math.trunc(rawHours)))
    : base.updateIntervalHours;

  return {
    baseCurrency: nextBase,
    autoUpdate: patch.autoUpdate !== undefined ? Boolean(patch.autoUpdate) : base.autoUpdate,
    updateIntervalHours: nextHours,
    source:
      patch.source !== undefined && typeof patch.source === 'string' && patch.source.trim()
        ? patch.source.trim()
        : base.source,
    lastUpdatedAt:
      patch.lastUpdatedAt !== undefined
        ? String(patch.lastUpdatedAt ?? '')
        : base.lastUpdatedAt,
    lastError: patch.lastError !== undefined ? String(patch.lastError ?? '') : base.lastError,
    rates: nextRates,
  };
}

export const DEFAULT_APPEARANCE_CONFIG = Object.freeze({
  preset: 'swiss-white',
  globalCss: '',
});

export const VALID_ACCESS_MODES = Object.freeze(['private', 'public_readonly']);

export const DEFAULT_SECURITY_CONFIG = Object.freeze({
  accessMode: 'private',
  passwordHash: '',
  passwordSalt: '',
  iterations: 100000,
  sessionVersion: 1,
  updatedAt: '',
});

export function normalizeSecurityConfig(stored) {
  const rawMode = typeof stored?.accessMode === 'string' ? stored.accessMode.trim() : '';
  const accessMode = VALID_ACCESS_MODES.includes(rawMode)
    ? rawMode
    : DEFAULT_SECURITY_CONFIG.accessMode;
  const passwordHash = typeof stored?.passwordHash === 'string' ? stored.passwordHash.trim() : '';
  const passwordSalt = typeof stored?.passwordSalt === 'string' ? stored.passwordSalt.trim() : '';
  const rawIter = Number(stored?.iterations);
  const iterations =
    Number.isInteger(rawIter) && rawIter >= 10000 && rawIter <= 100000
      ? rawIter
      : DEFAULT_SECURITY_CONFIG.iterations;
  const rawVer = Number(stored?.sessionVersion);
  const sessionVersion =
    Number.isInteger(rawVer) && rawVer >= 1 ? rawVer : DEFAULT_SECURITY_CONFIG.sessionVersion;
  const updatedAt = typeof stored?.updatedAt === 'string' ? stored.updatedAt : '';

  return {
    accessMode,
    passwordHash,
    passwordSalt,
    iterations,
    sessionVersion,
    updatedAt,
  };
}

export function mergeSecurityPatch(current, patch = {}) {
  const base = normalizeSecurityConfig(current);
  const next = { ...base };

  if (patch.accessMode !== undefined) {
    const mode = String(patch.accessMode || '').trim();
    if (VALID_ACCESS_MODES.includes(mode)) {
      next.accessMode = mode;
    }
  }
  if (patch.passwordHash !== undefined) {
    next.passwordHash = String(patch.passwordHash || '').trim();
  }
  if (patch.passwordSalt !== undefined) {
    next.passwordSalt = String(patch.passwordSalt || '').trim();
  }
  if (patch.iterations !== undefined) {
    const iter = Number(patch.iterations);
    if (Number.isInteger(iter) && iter >= 10000 && iter <= 100000) {
      next.iterations = iter;
    }
  }
  if (patch.sessionVersion !== undefined) {
    const ver = Number(patch.sessionVersion);
    if (Number.isInteger(ver) && ver >= 1) {
      next.sessionVersion = ver;
    }
  }
  if (patch.updatedAt !== undefined) {
    next.updatedAt = String(patch.updatedAt || '');
  }

  return next;
}

export function redactServerForPublic(server) {
  if (!server || typeof server !== 'object') return server;
  return {
    ...server,
    ip: '',
    renewal_url: '',
    notes: '',
  };
}

export function redactTelegramForPublic(tg) {
  return {
    enabled: false,
    hasBotToken: false,
    botTokenMasked: '',
    chatId: '',
    apiBase: '',
    remindDaysBefore:
      tg?.remindDaysBefore !== undefined && Number.isFinite(Number(tg.remindDaysBefore))
        ? Number(tg.remindDaysBefore)
        : 2,
    catchUpWindow: true,
    dailyCheckTime: '09:00',
    timezone: typeof tg?.timezone === 'string' && tg.timezone ? tg.timezone : 'Asia/Shanghai',
    messageTemplate: '',
  };
}

export const DEFAULT_TELEGRAM_CONFIG = Object.freeze({
  enabled: false,
  botToken: '',
  chatId: '',
  apiBase: 'https://api.telegram.org',
  remindDaysBefore: 2,
  catchUpWindow: true,
  dailyCheckTime: '09:00',
  timezone: 'Asia/Shanghai',
  messageTemplate: '',
});

export const SCHEMA_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS calendars (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#111111',
    custom_css TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    amount REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'CNY',
    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
    custom_interval INTEGER,
    next_renewal_date TEXT NOT NULL,
    auto_renew INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    remind_enabled INTEGER NOT NULL DEFAULT 1,
    remind_days_override INTEGER,
    renewal_url TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS notification_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL,
    server_name TEXT NOT NULL,
    calendar_name TEXT NOT NULL DEFAULT '',
    target_renewal_date TEXT NOT NULL,
    remind_days_before INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'telegram',
    status TEXT NOT NULL,
    message_preview TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    sent_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_dedup
    ON notification_logs(server_id, target_renewal_date, remind_days_before)
    WHERE status = 'sent';`,
  `CREATE INDEX IF NOT EXISTS idx_servers_calendar ON servers(calendar_id);`,
  `CREATE INDEX IF NOT EXISTS idx_servers_renewal ON servers(next_renewal_date);`,
]);

export function generateId(prefix) {
  return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

export function maskBotToken(token) {
  const raw = typeof token === 'string' ? token.trim() : '';
  if (!raw) return '';
  if (raw.length <= 8) {
    return `${raw.slice(0, 2)}***${raw.slice(-2)}`;
  }
  const colonIdx = raw.indexOf(':');
  const prefix = colonIdx > 0 ? raw.slice(0, Math.min(colonIdx + 1, 12)) : raw.slice(0, 4);
  return `${prefix}***${raw.slice(-4)}`;
}

export function normalizeBoolInt(val, fallback) {
  if (val === undefined) return fallback;
  return val ? 1 : 0;
}

export function normalizeNullableInt(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function normalizeApiBase(apiBase) {
  const s = typeof apiBase === 'string' ? apiBase.trim().replace(/\/+$/, '') : '';
  return s || 'https://api.telegram.org';
}

export function isUniqueConstraintError(err) {
  if (!err) return false;
  const msg = String(err.message || err);
  return /UNIQUE constraint failed/i.test(msg);
}

export function normalizeServerInput(data, existing = null) {
  const pick = (snake, camel, fallback) => {
    if (data[snake] !== undefined) return data[snake];
    if (data[camel] !== undefined) return data[camel];
    return fallback;
  };

  const billingCycle = String(pick('billing_cycle', 'billingCycle', existing?.billing_cycle ?? 'monthly'));
  const rawCustomInterval = pick('custom_interval', 'customInterval', existing?.custom_interval ?? null);
  const customInterval =
    billingCycle === 'custom_days' || billingCycle === 'custom_months'
      ? normalizeNullableInt(rawCustomInterval)
      : null;

  const rawRemindOverride = pick(
    'remind_days_override',
    'remindDaysOverride',
    existing?.remind_days_override ?? null
  );

  return {
    calendar_id: String(pick('calendar_id', 'calendarId', existing?.calendar_id ?? '')).trim(),
    name: String(pick('name', 'name', existing?.name ?? '')).trim(),
    provider: String(pick('provider', 'provider', existing?.provider ?? '')).trim(),
    region: String(pick('region', 'region', existing?.region ?? '')).trim(),
    ip: String(pick('ip', 'ip', existing?.ip ?? '')).trim(),
    amount: Number(pick('amount', 'amount', existing?.amount ?? 0)),
    currency:
      String(pick('currency', 'currency', existing?.currency ?? 'CNY')).trim().toUpperCase() || 'CNY',
    billing_cycle: billingCycle,
    custom_interval: customInterval,
    next_renewal_date: String(
      pick('next_renewal_date', 'nextRenewalDate', existing?.next_renewal_date ?? '')
    ).trim(),
    auto_renew: normalizeBoolInt(
      pick('auto_renew', 'autoRenew', undefined),
      existing ? existing.auto_renew : 0
    ),
    status: String(pick('status', 'status', existing?.status ?? 'active')).trim(),
    remind_enabled: normalizeBoolInt(
      pick('remind_enabled', 'remindEnabled', undefined),
      existing ? existing.remind_enabled : 1
    ),
    remind_days_override: normalizeNullableInt(rawRemindOverride),
    renewal_url: String(pick('renewal_url', 'renewalUrl', existing?.renewal_url ?? '')).trim(),
    notes: String(pick('notes', 'notes', existing?.notes ?? '')),
  };
}

export function buildSeedData(todayStr) {
  const today = todayStr || getTodayInTimezone('Asia/Shanghai');

  const calendars = [
    {
      id: 'cal_prod',
      name: '生产集群',
      description: '核心业务生产环境、数据库与负载均衡节点',
      color: '#111111',
      custom_css: '',
      sort_order: 0,
    },
    {
      id: 'cal_personal',
      name: '个人与节点',
      description: '个人开发机、跨境节点与压测沙箱',
      color: '#E1251B',
      custom_css: '',
      sort_order: 1,
    },
    {
      id: 'cal_domains',
      name: '域名与云服务',
      description: '域名续费、托管 DNS 与对象存储订阅',
      color: '#0047AB',
      custom_css: '',
      sort_order: 2,
    },
  ];

  const servers = [
    {
      id: 'srv_tokyo_db',
      calendar_id: 'cal_prod',
      name: '生产主库 · Tokyo-01',
      provider: 'Vultr',
      region: 'Tokyo, JP',
      ip: '45.76.192.14',
      amount: 24,
      currency: 'USD',
      billing_cycle: 'monthly',
      custom_interval: null,
      next_renewal_date: addDays(today, 2),
      auto_renew: 0,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://my.vultr.com/',
      notes: 'PostgreSQL 主节点，务必提前 2 天核对账户余额',
    },
    {
      id: 'srv_sg_app',
      calendar_id: 'cal_prod',
      name: '应用集群 · SG-Core',
      provider: '阿里云',
      region: '新加坡',
      ip: '47.241.88.102',
      amount: 299,
      currency: 'CNY',
      billing_cycle: 'monthly',
      custom_interval: null,
      next_renewal_date: addDays(today, 1),
      auto_renew: 0,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://ecs.console.aliyun.com/',
      notes: '4C8G 核心 API 集群，即将到期',
    },
    {
      id: 'srv_fra_eu',
      calendar_id: 'cal_prod',
      name: '欧洲节点 · FRA-01',
      provider: 'Hetzner',
      region: 'Falkenstein, DE',
      ip: '138.201.44.91',
      amount: 16.9,
      currency: 'EUR',
      billing_cycle: 'monthly',
      custom_interval: null,
      next_renewal_date: addDays(today, 6),
      auto_renew: 1,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://console.hetzner.cloud/',
      notes: 'CPX31 欧洲流量入口，已绑信用卡自动扣费',
    },
    {
      id: 'srv_sh_bgp',
      calendar_id: 'cal_prod',
      name: '华东 BGP 网关',
      provider: '腾讯云',
      region: '上海',
      ip: '119.29.62.18',
      amount: 540,
      currency: 'CNY',
      billing_cycle: 'quarterly',
      custom_interval: null,
      next_renewal_date: addDays(today, 11),
      auto_renew: 0,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://console.cloud.tencent.com/cvm',
      notes: '季度续费更划算，支持优惠券抵扣',
    },
    {
      id: 'srv_hk_cn2',
      calendar_id: 'cal_personal',
      name: '香港 CN2 个人节点',
      provider: 'BandwagonHost',
      region: 'Hong Kong',
      ip: '104.224.155.8',
      amount: 49.99,
      currency: 'USD',
      billing_cycle: 'quarterly',
      custom_interval: null,
      next_renewal_date: addDays(today, 4),
      auto_renew: 0,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://bwh81.net/clientarea.php',
      notes: 'CN2 GIA-E 线路，到期前手动支付宝续费',
    },
    {
      id: 'srv_jp_dev',
      calendar_id: 'cal_personal',
      name: '日本轻量开发机',
      provider: 'DigitalOcean',
      region: 'Tokyo, JP',
      ip: '159.65.134.22',
      amount: 12,
      currency: 'USD',
      billing_cycle: 'monthly',
      custom_interval: null,
      next_renewal_date: addDays(today, 14),
      auto_renew: 1,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: 'https://cloud.digitalocean.com/',
      notes: 'CI Runner 与容器镜像构建机',
    },
    {
      id: 'srv_la_bench',
      calendar_id: 'cal_personal',
      name: '压测沙箱 · 15天周期',
      provider: 'RackNerd',
      region: 'Los Angeles, US',
      ip: '192.3.188.45',
      amount: 38,
      currency: 'CNY',
      billing_cycle: 'custom_days',
      custom_interval: 15,
      next_renewal_date: addDays(today, 7),
      auto_renew: 0,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: null,
      renewal_url: '',
      notes: '每 15 天按周期评估是否继续保留',
    },
    {
      id: 'srv_domain_dns',
      calendar_id: 'cal_domains',
      name: '主域名 & 托管 DNS',
      provider: 'Cloudflare Registrar',
      region: 'Global',
      ip: '',
      amount: 128,
      currency: 'CNY',
      billing_cycle: 'yearly',
      custom_interval: null,
      next_renewal_date: addDays(today, 18),
      auto_renew: 1,
      status: 'active',
      remind_enabled: 1,
      remind_days_override: 7,
      renewal_url: 'https://dash.cloudflare.com/',
      notes: '核心业务域名，提前 7 天提醒确认自动续费状态',
    },
  ];

  return { today, calendars, servers };
}
