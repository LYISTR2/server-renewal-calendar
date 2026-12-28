/**
 * Modals & Drawers Controller:
 * - Server Create / Edit / Renew / Delete Modal
 * - Calendar Create / Edit / Delete Modal
 * - Day Detail Modal
 * - Non-Blocking Live Custom CSS Studio Drawer
 * - Telegram Bot Configuration, Dry-Run & Logs Drawer
 * - Spend Analytics, 12-Month Forecast, FX Rates & Data Management Drawer
 */

import { api } from './api-client.js?v=20261228';
import {
  state,
  saveActiveCalendarId,
  escapeHtml,
  formatMoney,
  formatCycle,
  calcMonthlyEquivalent,
  convertCurrencyLocal,
  getActiveCalendar,
  getCalendarById,
  getServerById,
  isReadOnlyMode,
  matchesSearchFilter,
  applyStylesToDom,
  showToast
} from './state.js?v=20261228';

let presetsModuleCache = null;
let presetsModulePromise = null;

async function loadPresetsModule() {
  if (presetsModuleCache) return presetsModuleCache;
  if (!presetsModulePromise) {
    presetsModulePromise = import('../css/presets.js?v=20261228').then((mod) => {
      presetsModuleCache = mod;
      return mod;
    });
  }
  return presetsModulePromise;
}

let callbacks = {
  onRefreshAll: async () => {},
  onSelectCalendar: async () => {},
  onRequestAdminLogin: () => {},
  onAuthStateChanged: () => {}
};

let tgClearTokenRequested = false;
let pendingImportMode = 'merge';
let activeDayModalYmd = '';

function safeHexColor(color) {
  const str = String(color || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(str)) return str;
  return '#111111';
}

function getOverlayIds() {
  return [
    'modal-server',
    'modal-calendar',
    'modal-day',
    'drawer-css',
    'drawer-telegram',
    'drawer-analytics'
  ];
}

export function openOverlay(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = false;
  if (id === 'drawer-css') {
    document.getElementById('app-shell')?.classList.add('is-css-studio-open');
  }
}

export function closeOverlay(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const wasOpen = !el.hidden;
  el.hidden = true;
  if (id === 'drawer-css') {
    document.getElementById('app-shell')?.classList.remove('is-css-studio-open');
    if (wasOpen) {
      applyStylesToDom({ persistCache: false });
    }
  }
}

export function closeAllOverlays() {
  for (const id of getOverlayIds()) {
    closeOverlay(id);
  }
}

export function hasOpenOverlay() {
  return getOverlayIds().some((id) => {
    const el = document.getElementById(id);
    return el && !el.hidden;
  });
}

/* ==========================================================================
   1. Server Modal (Create / Edit / Renew / Delete)
   ========================================================================== */

function updateCustomIntervalField() {
  const cycle = document.getElementById('srv-billing-cycle')?.value || 'monthly';
  const wrap = document.getElementById('srv-custom-interval-wrap');
  const label = document.getElementById('srv-custom-interval-label');
  const input = document.getElementById('srv-custom-interval');
  if (!wrap || !label || !input) return;

  if (cycle === 'custom_days') {
    wrap.hidden = false;
    label.textContent = '自定义间隔天数 *';
    input.placeholder = '例如：30 或 90';
    input.required = true;
    if (!input.value) input.value = '30';
  } else if (cycle === 'custom_months') {
    wrap.hidden = false;
    label.textContent = '自定义间隔月数 *';
    input.placeholder = '例如：2 或 4';
    input.required = true;
    if (!input.value) input.value = '2';
  } else {
    wrap.hidden = true;
    input.required = false;
  }
}

function updateServerMonthlyPreview() {
  const badge = document.getElementById('srv-monthly-preview');
  if (!badge) return;

  const amount = Number(document.getElementById('srv-amount')?.value || 0);
  const currency = document.getElementById('srv-currency')?.value || 'CNY';
  const cycle = document.getElementById('srv-billing-cycle')?.value || 'monthly';
  const customInterval = Number(document.getElementById('srv-custom-interval')?.value || 0);

  if (!Number.isFinite(amount) || amount < 0) {
    badge.textContent = '折合月均: --';
    return;
  }

  const monthlyOrig = calcMonthlyEquivalent(amount, cycle, customInterval);
  const baseCurrency = state.fx.baseCurrency || 'CNY';
  const monthlyBase = convertCurrencyLocal(monthlyOrig, currency, state.fx);

  if (currency.toUpperCase() === baseCurrency.toUpperCase()) {
    badge.textContent = `折合月均: ${formatMoney(monthlyBase, baseCurrency)}/月`;
  } else {
    badge.textContent = `折合月均: ${formatMoney(monthlyOrig, currency)}/月 (≈ ${formatMoney(monthlyBase, baseCurrency)})`;
  }
}

export function openServerModal({ serverId = null, defaultDate = null } = {}) {
  const readOnly = isReadOnlyMode();
  if (readOnly && !serverId) {
    callbacks.onRequestAdminLogin();
    return;
  }

  const calSelect = document.getElementById('srv-calendar-id');
  if (calSelect) {
    if (state.calendars.length === 0) {
      calSelect.innerHTML = '<option value="__AUTO_DEFAULT__">默认日历 (自动创建)</option>';
    } else {
      calSelect.innerHTML = state.calendars
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join('');
    }
  }

  const srv = serverId ? getServerById(serverId) : null;
  if (readOnly && !srv) {
    return;
  }

  const titleEl = document.getElementById('server-modal-title');
  const renewBanner = document.getElementById('srv-renew-banner');
  const renewDesc = document.getElementById('srv-renew-desc');
  const deleteBtn = document.getElementById('btn-delete-server');
  const saveBtn = document.getElementById('btn-save-server');
  const loginEditBtn = document.getElementById('btn-srv-login-edit');
  const cancelBtn = document.getElementById('btn-cancel-server');

  document.getElementById('srv-id').value = srv ? srv.id : '';

  if (srv) {
    if (titleEl) {
      titleEl.textContent = readOnly ? `服务器详情 · ${srv.name}` : `编辑服务器 · ${srv.name}`;
    }
    if (renewBanner) renewBanner.hidden = readOnly;
    if (renewDesc) {
      renewDesc.textContent = `当前到期日 ${srv.next_renewal_date}（${formatCycle(srv.billing_cycle, srv.custom_interval)}），点击顺延一个周期`;
    }
    if (deleteBtn) deleteBtn.hidden = readOnly;

    document.getElementById('srv-calendar-id').value = srv.calendar_id;
    document.getElementById('srv-name').value = srv.name || '';
    document.getElementById('srv-provider').value = srv.provider || '';
    document.getElementById('srv-region').value = srv.region || '';
    document.getElementById('srv-ip').value = srv.ip || '';
    document.getElementById('srv-status').value = srv.status || 'active';
    document.getElementById('srv-amount').value = srv.amount ?? '';
    document.getElementById('srv-currency').value = srv.currency || 'CNY';
    document.getElementById('srv-billing-cycle').value = srv.billing_cycle || 'monthly';
    document.getElementById('srv-custom-interval').value = srv.custom_interval ?? '';
    document.getElementById('srv-next-renewal-date').value = srv.next_renewal_date || state.today;
    document.getElementById('srv-remind-days-override').value =
      srv.remind_days_override !== null && srv.remind_days_override !== undefined
        ? String(srv.remind_days_override)
        : '';
    document.getElementById('srv-remind-enabled').checked = Boolean(srv.remind_enabled);
    document.getElementById('srv-auto-renew').checked = Boolean(srv.auto_renew);
    document.getElementById('srv-renewal-url').value = srv.renewal_url || '';
    document.getElementById('srv-notes').value = srv.notes || '';
  } else {
    if (titleEl) titleEl.textContent = '添加服务器';
    if (renewBanner) renewBanner.hidden = true;
    if (deleteBtn) deleteBtn.hidden = true;

    const defaultCalId =
      state.calendars.length === 0
        ? '__AUTO_DEFAULT__'
        : state.activeCalendarId !== 'all' && getCalendarById(state.activeCalendarId)
          ? state.activeCalendarId
          : state.calendars[0].id;

    document.getElementById('srv-calendar-id').value = defaultCalId;
    document.getElementById('srv-name').value = '';
    document.getElementById('srv-provider').value = '';
    document.getElementById('srv-region').value = '';
    document.getElementById('srv-ip').value = '';
    document.getElementById('srv-status').value = 'active';
    document.getElementById('srv-amount').value = '';
    document.getElementById('srv-currency').value = state.fx.baseCurrency || 'CNY';
    document.getElementById('srv-billing-cycle').value = 'monthly';
    document.getElementById('srv-custom-interval').value = '';
    document.getElementById('srv-next-renewal-date').value = defaultDate || state.today;
    document.getElementById('srv-remind-days-override').value = '';
    document.getElementById('srv-remind-enabled').checked = true;
    document.getElementById('srv-auto-renew').checked = false;
    document.getElementById('srv-renewal-url').value = '';
    document.getElementById('srv-notes').value = '';
  }

  for (const privateId of [
    'srv-ip-field',
    'srv-remind-override-field',
    'srv-remind-check-wrap',
    'srv-private-extra-grid'
  ]) {
    const el = document.getElementById(privateId);
    if (el) el.hidden = readOnly;
  }

  if (saveBtn) saveBtn.hidden = readOnly;
  if (loginEditBtn) loginEditBtn.hidden = !readOnly;
  if (cancelBtn) cancelBtn.textContent = readOnly ? '关闭' : '取消';

  document
    .querySelectorAll('#form-server input, #form-server select, #form-server textarea')
    .forEach((ctrl) => {
      if (ctrl.id === 'srv-id') return;
      ctrl.disabled = readOnly;
    });

  updateCustomIntervalField();
  updateServerMonthlyPreview();
  openOverlay('modal-server');
  if (!readOnly) {
    window.setTimeout(() => document.getElementById('srv-name')?.focus(), 30);
  }
}

/* ==========================================================================
   2. Calendar Modal (Create / Edit / Delete)
   ========================================================================== */

function setSelectedSwatch(hex) {
  const normalized = safeHexColor(hex).toUpperCase();
  const colorInput = document.getElementById('cal-edit-color');
  const hexLabel = document.getElementById('cal-edit-color-hex');
  if (colorInput) colorInput.value = normalized;
  if (hexLabel) hexLabel.textContent = normalized;

  document.querySelectorAll('#cal-color-swatches .color-swatch').forEach((btn) => {
    const c = (btn.getAttribute('data-color') || '').toUpperCase();
    btn.classList.toggle('is-selected', c === normalized);
  });
}

export function openCalendarModal(calendarId = null) {
  if (isReadOnlyMode()) {
    callbacks.onRequestAdminLogin();
    return;
  }
  const cal = calendarId ? getCalendarById(calendarId) : null;
  const titleEl = document.getElementById('calendar-modal-title');
  const deleteBtn = document.getElementById('btn-delete-calendar');

  document.getElementById('cal-edit-id').value = cal ? cal.id : '';
  document.getElementById('cal-edit-name').value = cal ? cal.name || '' : '';
  document.getElementById('cal-edit-desc').value = cal ? cal.description || '' : '';
  setSelectedSwatch(cal ? cal.color : '#111111');

  if (titleEl) titleEl.textContent = cal ? `编辑日历表 · ${cal.name}` : '新建续费日历表';
  if (deleteBtn) deleteBtn.hidden = !cal;

  openOverlay('modal-calendar');
  window.setTimeout(() => document.getElementById('cal-edit-name')?.focus(), 30);
}

/* ==========================================================================
   3. Day Detail Modal (+N more)
   ========================================================================== */

export function openDayModal(ymd) {
  activeDayModalYmd = ymd;
  const rawEvents = state.eventsByDate[ymd] || [];
  const events = state.searchQuery.trim()
    ? rawEvents.filter((ev) => matchesSearchFilter(ev))
    : rawEvents;
  const baseCurrency = state.summary?.baseCurrency || state.fx.baseCurrency || 'CNY';

  const titleEl = document.getElementById('day-modal-title');
  const eyebrowEl = document.getElementById('day-modal-eyebrow');
  const summaryEl = document.getElementById('day-modal-summary');
  const listEl = document.getElementById('day-modal-list');

  if (titleEl) titleEl.textContent = ymd === state.today ? `${ymd} · 今天` : ymd;
  if (eyebrowEl) eyebrowEl.textContent = `DAILY RENEWAL SCHEDULE · ${events.length} 项`;

  let dailyTotal = 0;
  for (const ev of events) {
    if (ev.status === 'active' && !ev.isFutureAnchor) {
      dailyTotal += Number(ev.convertedAmount) || 0;
    }
  }

  if (summaryEl) {
    summaryEl.innerHTML = `
      <span>当日共 ${events.length} 台服务器</span>
      <span>当日应付合计：${escapeHtml(formatMoney(dailyTotal, baseCurrency))}</span>
    `;
  }

  const dayAddBtn = document.getElementById('btn-day-add-server');
  const readOnly = isReadOnlyMode();
  if (dayAddBtn) dayAddBtn.hidden = readOnly;

  if (listEl) {
    if (events.length === 0) {
      listEl.innerHTML = '<p class="field-hint">该日期暂无服务器续费安排。</p>';
    } else {
      listEl.innerHTML = events
        .map((ev) => {
          const color = safeHexColor(ev.calendarColor);
          const cycle = formatCycle(ev.billingCycle, ev.customInterval);
          const flags = [];
          const dl = Number(ev.daysLeft) || 0;
          if (ev.isFutureAnchor && ev.nextRenewalDate) {
            flags.push(`下次续费 ${ev.nextRenewalDate}`);
          }
          if (ev.status === 'paused') {
            flags.push('已暂停');
          } else if (ev.isOverdue) {
            flags.push(`已过期 ${Math.abs(dl)} 天`);
          } else if (dl === 0) {
            flags.push('今日到期');
          } else if (dl === 1) {
            flags.push('明日到期');
          } else {
            flags.push(`剩 ${dl} 天`);
          }
          if (!ev.isPrimary && !ev.isFutureAnchor) {
            flags.push('未来周期预计');
          }

          return `
            <div class="day-modal-item" style="--cal-color: ${color}">
              <div class="day-modal-item-main">
                <div class="day-modal-item-title">${escapeHtml(ev.name)}</div>
                <div class="day-modal-item-meta">
                  ${escapeHtml([ev.calendarName, ev.provider, cycle, ...flags].filter(Boolean).join(' · '))}
                </div>
              </div>
              <div class="day-modal-item-right">
                <div class="day-modal-price">
                  <div>${escapeHtml(formatMoney(ev.amount, ev.currency))}</div>
                  ${
                    ev.currency !== baseCurrency
                      ? `<div class="field-hint">≈ ${escapeHtml(formatMoney(ev.convertedAmount, baseCurrency))}</div>`
                      : ''
                  }
                </div>
                ${
                  !readOnly && ev.status === 'active'
                    ? `<button type="button" class="btn btn-accent btn-sm" data-day-renew-server="${escapeHtml(ev.serverId)}" title="顺延一个续费周期">+1续费</button>`
                    : ''
                }
                <button type="button" class="btn btn-outline btn-sm" data-day-edit-server="${escapeHtml(ev.serverId)}">${readOnly ? '查看' : '编辑'}</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  openOverlay('modal-day');
}

/* ==========================================================================
   4. Non-Blocking Live Custom CSS Studio Drawer
   ========================================================================== */

function renderCssPresets() {
  const grid = document.getElementById('css-preset-grid');
  if (!grid) return;

  if (!presetsModuleCache) {
    loadPresetsModule()
      .then(() => renderCssPresets())
      .catch(() => {});
    return;
  }

  const activePreset = state.cssDraft.preset;
  grid.innerHTML = presetsModuleCache.CSS_PRESETS.map((preset) => {
    const isActive = state.cssDraft.scope === 'global' && activePreset === preset.id;
    const dots = preset.swatches
      .map((hex) => `<span class="preset-dot" style="background:${escapeHtml(hex)}"></span>`)
      .join('');
    return `
      <button
        type="button"
        class="preset-card ${isActive ? 'preset-card--active' : ''}"
        data-preset-id="${escapeHtml(preset.id)}"
      >
        <div class="preset-swatches">${dots}</div>
        <div class="preset-name">${escapeHtml(preset.name)}</div>
        <div class="preset-desc">${escapeHtml(preset.description)}</div>
      </button>
    `;
  }).join('');
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) {
    throw new Error('浏览器拒绝访问剪贴板，请手动展开复制');
  }
}

function syncCssStudioUi() {
  const activeCal = getActiveCalendar();
  if (state.cssDraft.scope === 'calendar' && !activeCal) {
    state.cssDraft.scope = 'global';
  }

  const globalTab = document.getElementById('btn-css-scope-global');
  const calTab = document.getElementById('btn-css-scope-calendar');
  const scopeHint = document.getElementById('css-scope-hint');
  const presetsSection = document.getElementById('css-presets-section');
  const editorLabel = document.getElementById('css-editor-label');
  const editor = document.getElementById('css-editor');

  const isCalScope = state.cssDraft.scope === 'calendar' && Boolean(activeCal);

  if (globalTab) {
    globalTab.classList.toggle('seg-tab--active', !isCalScope);
  }
  if (calTab) {
    calTab.disabled = !activeCal;
    calTab.classList.toggle('seg-tab--active', isCalScope);
    calTab.textContent = activeCal ? `当前日历 (${activeCal.name})` : '当前日历专属 (需先选单日历)';
  }
  if (presetsSection) {
    presetsSection.hidden = isCalScope;
  }
  if (scopeHint) {
    scopeHint.textContent = isCalScope
      ? `正在编辑日历「${activeCal.name}」的专属样式，仅在切换到该日历时叠加生效。`
      : '修改全局样式即刻实时预览于左侧日历，点击「保存样式」后持久化。';
  }
  if (editorLabel) {
    editorLabel.textContent = isCalScope
      ? `「${activeCal.name}」专属 CSS 代码 (实时预览)`
      : '全局自定义 CSS 代码 (实时预览)';
  }
  if (editor) {
    editor.value = isCalScope ? state.cssDraft.calendarCss : state.cssDraft.globalCss;
  }
  renderCssPresets();
}

export async function openCssDrawer({ initialScope = 'global' } = {}) {
  if (isReadOnlyMode()) {
    callbacks.onRequestAdminLogin();
    return;
  }
  const activeCal = getActiveCalendar();
  const effectiveScope = initialScope === 'calendar' && activeCal ? 'calendar' : 'global';
  state.cssDraft = {
    scope: effectiveScope,
    preset: state.appearance?.preset || 'swiss-white',
    globalCss: state.appearance?.globalCss || '',
    calendarCss: activeCal?.custom_css || ''
  };
  openOverlay('drawer-css');
  syncCssStudioUi();
  try {
    await loadPresetsModule();
    renderCssPresets();
  } catch {
    // ignore preset load error
  }
}

/* ==========================================================================
   5. Telegram Bot Reminder Drawer & Logs
   ========================================================================== */

function setTgFeedback(message, type = 'ok') {
  const el = document.getElementById('tg-feedback');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.className = `inline-feedback ${type === 'error' ? 'inline-feedback--err' : 'inline-feedback--ok'}`;
  el.textContent = message;
}

function updateTelegramScheduleNote() {
  const noteEl = document.getElementById('tg-schedule-note');
  if (!noteEl) return;
  const checkTime = document.getElementById('tg-daily-time')?.value || '09:00';
  const timezone = document.getElementById('tg-timezone')?.value || 'Asia/Shanghai';
  noteEl.innerHTML =
    `调度说明：在 Cloudflare Workers 部署下，Cron Triggers (<code>*/15 * * * *</code>) 每 15 分钟自动巡检，` +
    `到达设定时间 <code>${escapeHtml(checkTime)}</code>（${escapeHtml(timezone)}）后自动发送提醒并按续费周期去重；Node.js 自托管部署每分钟检查。`;
}

function populateTelegramForm(tg) {
  tgClearTokenRequested = false;
  const cfg = tg || state.telegram || {};

  document.getElementById('tg-enabled').checked = Boolean(cfg.enabled);
  document.getElementById('tg-bot-token').value = '';
  document.getElementById('tg-chat-id').value = cfg.chatId || '';
  document.getElementById('tg-remind-days').value =
    cfg.remindDaysBefore !== undefined && cfg.remindDaysBefore !== null
      ? String(cfg.remindDaysBefore)
      : '2';
  document.getElementById('tg-daily-time').value = cfg.dailyCheckTime || '09:00';
  document.getElementById('tg-timezone').value = cfg.timezone || 'Asia/Shanghai';
  document.getElementById('tg-api-base').value = cfg.apiBase || 'https://api.telegram.org';
  document.getElementById('tg-catch-up').checked = cfg.catchUpWindow !== false;
  document.getElementById('tg-message-template').value = cfg.messageTemplate || '';
  updateTelegramScheduleNote();

  const tokenInput = document.getElementById('tg-bot-token');
  const tokenHint = document.getElementById('tg-token-hint');
  const clearBtn = document.getElementById('btn-tg-clear-token');
  const badge = document.getElementById('tg-config-badge');

  const hasToken = Boolean(cfg.hasBotToken);
  if (tokenInput) {
    tokenInput.placeholder = hasToken
      ? `已配置 (${cfg.botTokenMasked || '***'}) — 留空保持不变`
      : '123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
  }
  if (tokenHint) {
    tokenHint.textContent = hasToken
      ? `当前已安全保存 Bot Token (${cfg.botTokenMasked || '已掩码'})，留空保存将保留原 Token。`
      : '通过 Telegram @BotFather 创建机器人后填入 Token。';
  }
  if (clearBtn) {
    clearBtn.hidden = !hasToken;
  }
  if (badge) {
    badge.classList.remove('tg-config-badge--ok', 'tg-config-badge--warn');
    if (cfg.enabled && hasToken && cfg.chatId) {
      badge.textContent = '已启用并就绪';
      badge.classList.add('tg-config-badge--ok');
    } else if (cfg.enabled) {
      badge.textContent = '已开启 · 待补全凭据';
      badge.classList.add('tg-config-badge--warn');
    } else if (hasToken && cfg.chatId) {
      badge.textContent = '已配置 · 未开启';
    } else {
      badge.textContent = '未配置';
    }
  }
}

function renderReminderLogs(logs) {
  const tbody = document.getElementById('tg-logs-tbody');
  if (!tbody) return;

  const list = Array.isArray(logs) ? logs : [];
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="table-empty">暂无提醒发送记录</td></tr>';
    return;
  }

  const statusLabels = {
    sent: '已发送',
    resent: '已补发',
    test: '测试成功',
    failed: '失败'
  };

  tbody.innerHTML = list
    .map((row) => {
      const sentTime = row.sent_at
        ? String(row.sent_at).replace('T', ' ').slice(0, 16)
        : '--';
      const status = String(row.status || 'sent');
      const statusCls =
        status === 'failed'
          ? 'log-status--failed'
          : status === 'test'
            ? 'log-status--test'
            : 'log-status--sent';
      const errHtml = row.error_message
        ? `<div class="field-hint" style="color:var(--accent)">${escapeHtml(row.error_message)}</div>`
        : '';

      return `
        <tr>
          <td style="white-space:nowrap;font-family:var(--font-mono);font-size:11px">${escapeHtml(sentTime)}</td>
          <td>
            <strong>${escapeHtml(row.server_name || '--')}</strong>
            ${row.calendar_name ? `<div class="field-hint">${escapeHtml(row.calendar_name)}</div>` : ''}
            ${errHtml}
          </td>
          <td style="white-space:nowrap;font-family:var(--font-mono);font-size:11.5px">${escapeHtml(row.target_renewal_date || '--')}</td>
          <td><span class="log-status ${statusCls}">${escapeHtml(statusLabels[status] || status)}</span></td>
        </tr>
      `;
    })
    .join('');
}

function telegramHtmlToPlainText(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function renderDryRunResults(res) {
  const box = document.getElementById('tg-dryrun-results');
  if (!box) return;

  const results = Array.isArray(res?.results) ? res.results : [];
  box.hidden = false;

  if (results.length === 0) {
    box.innerHTML = `
      <div><strong>预览日期 (${escapeHtml(res?.todayYmd || state.today)})</strong>：当前检查 ${Number(res?.checked || 0)} 台运行中服务器，暂无命中提前提醒窗口的服务器。</div>
    `;
    return;
  }

  const actionText = {
    dry_run: '待发送',
    skipped_already_sent: '本周期已发送(跳过)',
    skipped_disabled: '提醒未开启(跳过)',
    sent: '已发送',
    failed: '发送失败'
  };

  const cards = results
    .map((item) => {
      const plainPreview = telegramHtmlToPlainText(item.preview);
      return `
        <div class="dryrun-card">
          <div class="dryrun-card-head">
            <span>${escapeHtml(item.serverName)} (${escapeHtml(item.calendarName || '未分类')})</span>
            <span>${escapeHtml(actionText[item.action] || item.action)} · 剩 ${Number(item.daysLeft)} 天</span>
          </div>
          <div class="field-hint">到期日：${escapeHtml(item.dueDate)} · 提前阈值：${Number(item.remindDaysBefore)} 天</div>
          ${plainPreview ? `<pre class="dryrun-preview">${escapeHtml(plainPreview)}</pre>` : ''}
          ${item.error ? `<div class="field-hint" style="color:var(--accent)">错误：${escapeHtml(item.error)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  box.innerHTML = `
    <div><strong>到期提醒名单 (${escapeHtml(res?.todayYmd || state.today)})</strong>：共检查 ${Number(res?.checked || 0)} 台，命中 ${Number(res?.matched || 0)} 台</div>
    ${cards}
  `;
}

export async function openTelegramDrawer() {
  if (isReadOnlyMode()) {
    callbacks.onRequestAdminLogin();
    return;
  }
  setTgFeedback('');
  const dryBox = document.getElementById('tg-dryrun-results');
  if (dryBox) dryBox.hidden = true;

  populateTelegramForm(state.telegram);
  openOverlay('drawer-telegram');

  try {
    const [tgRes, logsRes] = await Promise.all([
      api.getTelegram(),
      api.getReminderLogs(50)
    ]);
    if (tgRes) {
      state.telegram = { ...state.telegram, ...tgRes };
      populateTelegramForm(state.telegram);
    }
    const logs = Array.isArray(logsRes) ? logsRes : logsRes?.logs || [];
    state.reminderLogs = logs;
    renderReminderLogs(logs);
  } catch (err) {
    showToast(`加载 Telegram 配置失败: ${err.message}`, 'error');
  }
}

/* ==========================================================================
   6. Spend Analytics, 12-Month Forecast, FX Rates & Data Management Drawer
   ========================================================================== */

function formatFxTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function renderFxSyncStatus(fx) {
  const statusEl = document.getElementById('fx-sync-status');
  if (!statusEl) return;

  const lastError = String(fx?.lastError || '').trim();
  const lastUpdated = formatFxTimestamp(fx?.lastUpdatedAt);
  const source = String(fx?.source || '').trim();

  statusEl.classList.toggle('fx-sync-status--error', Boolean(lastError));

  if (lastError) {
    statusEl.textContent = lastUpdated
      ? `同步失败：${lastError}（上次成功：${lastUpdated}）`
      : `同步失败：${lastError}`;
  } else if (lastUpdated) {
    const sourceLabel = source === 'manual' ? '手动设置' : source || '实时接口';
    statusEl.textContent = `数据来源：${sourceLabel} · 更新于 ${lastUpdated}`;
  } else {
    statusEl.textContent = '尚未同步 · 点击立即刷新';
  }
}

export function renderAnalyticsDrawer() {
  const summary = state.summary;
  const base = summary?.baseCurrency || state.fx.baseCurrency || 'CNY';

  const baseLabel = document.getElementById('analytics-base-label');
  if (baseLabel) baseLabel.textContent = `基准币种: ${base}`;

  const kpiGrid = document.getElementById('analytics-kpi-grid');
  if (kpiGrid && summary) {
    kpiGrid.innerHTML = `
      <div class="analytics-kpi-card">
        <span class="kpi-label">折合月均消费</span>
        <strong>${escapeHtml(formatMoney(summary.monthlyAverage, base))}</strong>
        <span class="field-hint">${summary.activeServerCount || 0} 台运行中服务器</span>
      </div>
      <div class="analytics-kpi-card">
        <span class="kpi-label">年化预估总支出</span>
        <strong>${escapeHtml(formatMoney(summary.annualTotal, base))}</strong>
        <span class="field-hint">月均 × 12</span>
      </div>
      <div class="analytics-kpi-card">
        <span class="kpi-label">${state.year}-${String(state.month).padStart(2, '0')} 本月应付</span>
        <strong>${escapeHtml(formatMoney(summary.dueInMonthTotal, base))}</strong>
        <span class="field-hint">${summary.dueInMonthCount || 0} 笔账单</span>
      </div>
      <div class="analytics-kpi-card">
        <span class="kpi-label">7日内到期 / 临期提醒</span>
        <strong>${Number(summary.dueWithin7DaysCount || 0)} 台</strong>
        <span class="field-hint">临期 ${Number(summary.urgentCount || 0)} · 已过期 ${Number(summary.overdueCount || 0)}</span>
      </div>
    `;
  }

  // Per-Calendar Breakdown
  const byCalEl = document.getElementById('analytics-by-calendar');
  if (byCalEl) {
    const rows = Array.isArray(summary?.byCalendar) ? summary.byCalendar : [];
    const maxMonthly = Math.max(1, ...rows.map((r) => Number(r.monthlyAverage) || 0));
    if (rows.length === 0) {
      byCalEl.innerHTML = '<p class="field-hint">暂无日历表统计数据。</p>';
    } else {
      byCalEl.innerHTML = rows
        .map((r) => {
          const pct = Math.min(100, Math.round(((Number(r.monthlyAverage) || 0) / maxMonthly) * 100));
          const color = safeHexColor(r.color);
          return `
            <div class="breakdown-row">
              <div class="breakdown-top">
                <span class="breakdown-name">
                  <span class="cal-tab-swatch" style="--tab-color:${color}"></span>
                  <span>${escapeHtml(r.name)}</span>
                  <span class="field-hint">(${Number(r.activeServerCount || 0)}台)</span>
                </span>
                <span class="breakdown-nums">
                  <strong>${escapeHtml(formatMoney(r.monthlyAverage, base))}/月</strong>
                  · 年 ${escapeHtml(formatMoney(r.annualTotal, base))}
                </span>
              </div>
              <div class="breakdown-track">
                <div class="breakdown-fill" style="width:${pct}%;--bar-color:${color}"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // By Currency
  const byCurEl = document.getElementById('analytics-by-currency');
  if (byCurEl) {
    const curRows = Array.isArray(summary?.byCurrency) ? summary.byCurrency : [];
    if (curRows.length === 0) {
      byCurEl.innerHTML = '<p class="field-hint">暂无运行中服务器。</p>';
    } else {
      byCurEl.innerHTML = curRows
        .map(
          (c) => `
          <div class="currency-pill">
            <strong>${escapeHtml(formatMoney(c.monthlyOriginal, c.currency))}/月</strong>
            <span>${escapeHtml(c.currency)} · ${Number(c.serverCount)}台 · 折合 ${escapeHtml(formatMoney(c.monthlyConverted, base))}</span>
          </div>
        `
        )
        .join('');
    }
  }

  // 12-Month Forecast Bar Chart (Swiss Horizontal Bar Schedule)
  const chartEl = document.getElementById('analytics-forecast-chart');
  if (chartEl) {
    const forecast = Array.isArray(summary?.forecast12Months) ? summary.forecast12Months : [];
    const maxVal = Math.max(0, ...forecast.map((f) => Number(f.total) || 0));
    const scaleMax = maxVal > 0 ? maxVal : 1;
    const total12m = forecast.reduce((acc, f) => acc + (Number(f.total) || 0), 0);
    const count12m = forecast.reduce((acc, f) => acc + (Number(f.count) || 0), 0);
    let peakItem = null;
    for (const item of forecast) {
      const val = Number(item.total) || 0;
      if (val > 0 && (!peakItem || val > Number(peakItem.total))) {
        peakItem = item;
      }
    }

    if (forecast.length === 0) {
      chartEl.innerHTML = '<p class="field-hint" style="padding: 12px;">暂无预测数据。</p>';
    } else {
      const summaryHtml = `
        <div class="forecast-summary">
          <div class="forecast-stat">
            <span class="forecast-stat-label">12个月累计</span>
            <strong class="forecast-stat-val">${escapeHtml(formatMoney(total12m, base))}</strong>
            <span class="forecast-stat-sub">${count12m}笔</span>
          </div>
          <div class="forecast-stat forecast-stat--right">
            <span class="forecast-stat-label">单月峰值</span>
            <strong class="forecast-stat-val">${peakItem ? escapeHtml(formatMoney(peakItem.total, base)) : '—'}</strong>
            <span class="forecast-stat-sub">${peakItem ? escapeHtml(peakItem.label) : '无待付'}</span>
          </div>
        </div>
      `;

      const rowsHtml = forecast
        .map((item, idx) => {
          const val = Number(item.total) || 0;
          const count = Number(item.count) || 0;
          const isCurrent = idx === 0;
          const pct = val > 0 ? Math.max(3, Math.round((val / scaleMax) * 100)) : 0;
          const ymLabel = `${item.year}.${String(item.month).padStart(2, '0')}`;
          const valLabel = val > 0 ? formatMoney(val, base) : '—';
          const countLabel = count > 0 ? `${count}笔` : '';

          const rowClasses = ['forecast-row'];
          if (isCurrent) rowClasses.push('forecast-row--current');
          if (val === 0) rowClasses.push('forecast-row--empty');

          const barClasses = ['forecast-bar'];
          if (isCurrent) barClasses.push('forecast-bar--current');

          return `
            <div class="${rowClasses.join(' ')}" title="${escapeHtml(`${item.label}: ${formatMoney(val, base)} (${count}笔)`)}">
              <span class="forecast-month">${escapeHtml(ymLabel)}</span>
              <div class="forecast-bar-wrap">
                <div class="${barClasses.join(' ')}" style="width:${pct}%"></div>
              </div>
              <span class="forecast-count">${escapeHtml(countLabel)}</span>
              <span class="forecast-val">${escapeHtml(valLabel)}</span>
            </div>
          `;
        })
        .join('');

      chartEl.innerHTML = `${summaryHtml}<div class="forecast-list">${rowsHtml}</div>`;
    }
  }

  const readOnly = isReadOnlyMode();
  const drawerTitleEl = document.getElementById('analytics-drawer-title');
  if (drawerTitleEl) {
    drawerTitleEl.textContent = readOnly ? '消费统计与现金流预测' : '消费统计、汇率与安全管理';
  }
  for (const adminSectionId of [
    'analytics-fx-section',
    'analytics-security-section',
    'analytics-backup-section'
  ]) {
    const secEl = document.getElementById(adminSectionId);
    if (secEl) secEl.hidden = readOnly;
  }

  // Populate FX form
  const fx = state.fx || { baseCurrency: 'CNY', autoUpdate: true, rates: {} };
  const baseSelect = document.getElementById('fx-base-currency');
  if (baseSelect) baseSelect.value = fx.baseCurrency || 'CNY';
  for (const code of ['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY']) {
    const input = document.getElementById(`fx-rate-${code}`);
    if (input) {
      input.value = fx.rates?.[code] ?? (code === 'CNY' ? 1 : '');
    }
  }
  const autoUpdateCheckbox = document.getElementById('fx-auto-update');
  if (autoUpdateCheckbox) {
    autoUpdateCheckbox.checked = fx.autoUpdate !== false;
  }
  renderFxSyncStatus(fx);

  // Populate Security settings
  const modeSelect = document.getElementById('sec-access-mode');
  if (modeSelect) {
    modeSelect.value = state.auth.accessMode || 'private';
  }
  const isEnvPassword = state.auth.passwordSource === 'env';
  const sourceBadge = document.getElementById('sec-source-badge');
  if (sourceBadge) {
    sourceBadge.textContent = isEnvPassword ? 'APP_PASSWORD 环境变量托管' : '网页加密托管';
  }
  const envNote = document.getElementById('sec-env-note');
  if (envNote) envNote.hidden = !isEnvPassword;
  for (const pwWrapId of ['sec-pw-fields-current', 'sec-pw-fields-new', 'sec-pw-footer']) {
    const el = document.getElementById(pwWrapId);
    if (el) el.hidden = isEnvPassword;
  }
}

export function openAnalyticsDrawer({ scrollToSecurity = false } = {}) {
  renderAnalyticsDrawer();
  openOverlay('drawer-analytics');
  if (scrollToSecurity && !isReadOnlyMode()) {
    window.setTimeout(() => {
      document.getElementById('analytics-security-section')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    }, 40);
  }
  if (!isReadOnlyMode()) {
    api
      .getFx()
      .then((freshFx) => {
        if (!freshFx) return;
        const changed =
          freshFx.lastUpdatedAt !== state.fx?.lastUpdatedAt ||
          freshFx.lastError !== state.fx?.lastError ||
          freshFx.source !== state.fx?.source;
        state.fx = { ...state.fx, ...freshFx };
        if (changed) {
          renderAnalyticsDrawer();
        }
      })
      .catch(() => {
        // Ignore transient background fetch error on drawer open
      });
  }
}

/* ==========================================================================
   7. Bind All Modal & Drawer Form Listeners
   ========================================================================== */

export function initDrawers(cb) {
  callbacks = { ...callbacks, ...cb };

  // Close buttons & backdrop clicks
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) {
      closeOverlay(closeBtn.getAttribute('data-close'));
      return;
    }

    if (e.target.classList.contains('modal-backdrop') || e.target.classList.contains('drawer-backdrop')) {
      closeOverlay(e.target.id);
    }
  });

  // --- Server Form Listeners ---
  for (const id of ['srv-amount', 'srv-currency', 'srv-billing-cycle', 'srv-custom-interval']) {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        if (id === 'srv-billing-cycle') updateCustomIntervalField();
        updateServerMonthlyPreview();
      });
      el.addEventListener('change', () => {
        if (id === 'srv-billing-cycle') updateCustomIntervalField();
        updateServerMonthlyPreview();
      });
    }
  }

  document.getElementById('form-server')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('srv-id').value.trim();
    const billingCycle = document.getElementById('srv-billing-cycle').value;
    const customIntervalRaw = document.getElementById('srv-custom-interval').value.trim();
    const remindOverrideRaw = document.getElementById('srv-remind-days-override').value.trim();

    const payload = {
      calendar_id: document.getElementById('srv-calendar-id').value,
      name: document.getElementById('srv-name').value.trim(),
      provider: document.getElementById('srv-provider').value.trim(),
      region: document.getElementById('srv-region').value.trim(),
      ip: document.getElementById('srv-ip').value.trim(),
      status: document.getElementById('srv-status').value,
      amount: Number(document.getElementById('srv-amount').value),
      currency: document.getElementById('srv-currency').value,
      billing_cycle: billingCycle,
      custom_interval:
        billingCycle === 'custom_days' || billingCycle === 'custom_months'
          ? Math.max(1, Number(customIntervalRaw) || 1)
          : null,
      next_renewal_date: document.getElementById('srv-next-renewal-date').value,
      remind_days_override: remindOverrideRaw === '' ? null : Number(remindOverrideRaw),
      remind_enabled: document.getElementById('srv-remind-enabled').checked,
      auto_renew: document.getElementById('srv-auto-renew').checked,
      renewal_url: document.getElementById('srv-renewal-url').value.trim(),
      notes: document.getElementById('srv-notes').value.trim()
    };

    const saveBtn = document.getElementById('btn-save-server');
    if (saveBtn) saveBtn.disabled = true;
    try {
      if (payload.calendar_id === '__AUTO_DEFAULT__') {
        const createdCalRes = await api.createCalendar({
          name: '默认日历',
          description: '自动创建的默认续费日历',
          color: '#111111'
        });
        const createdCalId = createdCalRes?.calendar?.id || createdCalRes?.id;
        if (!createdCalId) {
          throw new Error('自动创建默认日历失败');
        }
        payload.calendar_id = createdCalId;
      }

      if (id) {
        await api.updateServer(id, payload);
        showToast('服务器信息已更新', 'success');
      } else {
        await api.createServer(payload);
        showToast('已添加服务器到续费日历', 'success');
      }
      closeOverlay('modal-server');
      await callbacks.onRefreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById('btn-mark-renewed')?.addEventListener('click', async () => {
    const id = document.getElementById('srv-id').value.trim();
    if (!id) return;
    const btn = document.getElementById('btn-mark-renewed');
    if (btn) btn.disabled = true;
    try {
      const res = await api.renewServer(id);
      const nextDate = res?.server?.next_renewal_date || res?.nextRenewalDate || res?.next_renewal_date || '';
      showToast(nextDate ? `已续费，下次到期日顺延至 ${nextDate}` : '已标记续费并顺延一个周期', 'success');
      closeOverlay('modal-server');
      await callbacks.onRefreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-srv-login-edit')?.addEventListener('click', () => {
    closeOverlay('modal-server');
    callbacks.onRequestAdminLogin();
  });

  document.getElementById('btn-delete-server')?.addEventListener('click', async () => {
    const id = document.getElementById('srv-id').value.trim();
    const name = document.getElementById('srv-name').value.trim();
    if (!id) return;
    if (!window.confirm(`确定要删除服务器「${name || id}」吗？此操作不可撤销。`)) return;
    try {
      await api.deleteServer(id);
      showToast('服务器已删除', 'success');
      closeOverlay('modal-server');
      await callbacks.onRefreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // --- Calendar Modal Listeners ---
  document.getElementById('cal-color-swatches')?.addEventListener('click', (e) => {
    const swatch = e.target.closest('.color-swatch[data-color]');
    if (swatch) {
      setSelectedSwatch(swatch.getAttribute('data-color'));
    }
  });

  document.getElementById('cal-edit-color')?.addEventListener('input', (e) => {
    setSelectedSwatch(e.target.value);
  });

  document.getElementById('form-calendar')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('cal-edit-id').value.trim();
    const existing = id ? getCalendarById(id) : null;
    const payload = {
      name: document.getElementById('cal-edit-name').value.trim(),
      description: document.getElementById('cal-edit-desc').value.trim(),
      color: safeHexColor(document.getElementById('cal-edit-color').value),
      custom_css: existing?.custom_css || ''
    };

    try {
      const cssDrawer = document.getElementById('drawer-css');
      const cssOpen = Boolean(cssDrawer && !cssDrawer.hidden);

      if (id) {
        await api.updateCalendar(id, payload);
        showToast('日历表已更新', 'success');
      } else {
        const res = await api.createCalendar(payload);
        const createdId = res?.calendar?.id || res?.id;
        showToast('已新建续费日历表', 'success');
        if (createdId) {
          saveActiveCalendarId(createdId);
        }
      }
      closeOverlay('modal-calendar');
      await callbacks.onRefreshAll();
      if (cssOpen) {
        openCssDrawer();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-delete-calendar')?.addEventListener('click', async () => {
    const id = document.getElementById('cal-edit-id').value.trim();
    const name = document.getElementById('cal-edit-name').value.trim();
    if (!id) return;
    if (!window.confirm(`确定删除日历表「${name}」吗？该日历下的所有服务器记录也会被一并删除！`)) {
      return;
    }
    try {
      const cssDrawer = document.getElementById('drawer-css');
      const cssOpen = Boolean(cssDrawer && !cssDrawer.hidden);

      await api.deleteCalendar(id);
      showToast('日历表已删除', 'success');
      closeOverlay('modal-calendar');
      if (state.activeCalendarId === id) {
        saveActiveCalendarId('all');
      }
      await callbacks.onRefreshAll();
      if (cssOpen) {
        openCssDrawer({ initialScope: state.cssDraft.scope });
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // --- Day Detail Modal Listeners ---
  document.getElementById('day-modal-list')?.addEventListener('click', async (e) => {
    const renewBtn = e.target.closest('[data-day-renew-server]');
    if (renewBtn) {
      const srvId = renewBtn.getAttribute('data-day-renew-server');
      if (!srvId) return;
      renewBtn.disabled = true;
      try {
        const res = await api.renewServer(srvId);
        const nextDate = res?.server?.next_renewal_date || res?.nextRenewalDate || '';
        showToast(nextDate ? `已续费，顺延至 ${nextDate}` : '已顺延一个周期', 'success');
        await callbacks.onRefreshAll();
        if (activeDayModalYmd && (state.eventsByDate[activeDayModalYmd] || []).length > 0) {
          openDayModal(activeDayModalYmd);
        } else {
          closeOverlay('modal-day');
        }
      } catch (err) {
        showToast(err.message, 'error');
        renewBtn.disabled = false;
      }
      return;
    }

    const btn = e.target.closest('[data-day-edit-server]');
    if (!btn) return;
    const srvId = btn.getAttribute('data-day-edit-server');
    closeOverlay('modal-day');
    openServerModal({ serverId: srvId });
  });

  document.getElementById('btn-day-add-server')?.addEventListener('click', () => {
    closeOverlay('modal-day');
    openServerModal({ defaultDate: activeDayModalYmd || state.today });
  });

  // --- Custom CSS Studio Listeners ---
  document.getElementById('css-scope-tabs')?.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-css-scope]');
    if (!tab || tab.disabled) return;
    const targetScope = tab.getAttribute('data-css-scope');
    if (targetScope === 'calendar' && !getActiveCalendar()) return;
    state.cssDraft.scope = targetScope === 'calendar' ? 'calendar' : 'global';
    syncCssStudioUi();
  });

  document.getElementById('css-preset-grid')?.addEventListener('click', async (e) => {
    const card = e.target.closest('[data-preset-id]');
    if (!card) return;
    const mod = await loadPresetsModule();
    const preset = mod.getPresetById(card.getAttribute('data-preset-id'));
    state.cssDraft.scope = 'global';
    state.cssDraft.preset = preset.id;
    state.cssDraft.globalCss = preset.css;
    syncCssStudioUi();
    applyStylesToDom({
      globalCss: state.cssDraft.globalCss,
      calendarCss: state.cssDraft.calendarCss,
      persistCache: false
    });
  });

  const cssEditor = document.getElementById('css-editor');
  cssEditor?.addEventListener('input', () => {
    if (state.cssDraft.scope === 'calendar' && getActiveCalendar()) {
      state.cssDraft.calendarCss = cssEditor.value;
    } else {
      state.cssDraft.globalCss = cssEditor.value;
      const presets = presetsModuleCache?.CSS_PRESETS || [];
      const matched = presets.find((p) => p.css.trim() === cssEditor.value.trim());
      state.cssDraft.preset = matched ? matched.id : 'custom';
      renderCssPresets();
    }
    applyStylesToDom({
      globalCss: state.cssDraft.globalCss,
      calendarCss: state.cssDraft.calendarCss,
      persistCache: false
    });
  });

  cssEditor?.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = cssEditor.selectionStart;
      const end = cssEditor.selectionEnd;
      cssEditor.value = `${cssEditor.value.slice(0, start)}  ${cssEditor.value.slice(end)}`;
      cssEditor.selectionStart = start + 2;
      cssEditor.selectionEnd = start + 2;
      cssEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  document.getElementById('btn-css-save')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-css-save');
    if (btn) btn.disabled = true;
    try {
      const activeCal = getActiveCalendar();
      if (state.cssDraft.scope === 'calendar' && activeCal) {
        const res = await api.updateCalendar(activeCal.id, {
          custom_css: state.cssDraft.calendarCss
        });
        const updatedCal = res?.calendar || res;
        if (updatedCal) {
          activeCal.custom_css = updatedCal.custom_css ?? state.cssDraft.calendarCss;
        }
        applyStylesToDom({
          globalCss: state.appearance.globalCss,
          calendarCss: activeCal.custom_css,
          persistCache: true
        });
        showToast(`日历「${activeCal.name}」专属样式已保存`, 'success');
      } else {
        const res = await api.saveAppearance({
          preset: state.cssDraft.preset,
          globalCss: state.cssDraft.globalCss
        });
        state.appearance = {
          preset: res?.preset || state.cssDraft.preset,
          globalCss: res?.globalCss ?? state.cssDraft.globalCss
        };
        applyStylesToDom({
          globalCss: state.appearance.globalCss,
          persistCache: true
        });
        showToast('全局自定义 CSS 已保存', 'success');
      }
    } catch (err) {
      showToast(`保存样式失败: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-css-reset')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-css-reset');
    if (btn) btn.disabled = true;
    try {
      const activeCal = getActiveCalendar();
      if (state.cssDraft.scope === 'calendar' && activeCal) {
        state.cssDraft.calendarCss = '';
        syncCssStudioUi();
        await api.updateCalendar(activeCal.id, { custom_css: '' });
        activeCal.custom_css = '';
        applyStylesToDom({ calendarCss: '', persistCache: true });
        showToast(`已清空日历「${activeCal.name}」的专属样式`, 'success');
      } else {
        state.cssDraft.preset = 'swiss-white';
        state.cssDraft.globalCss = '';
        syncCssStudioUi();
        await api.saveAppearance({ preset: 'swiss-white', globalCss: '' });
        state.appearance = { preset: 'swiss-white', globalCss: '' };
        applyStylesToDom({ globalCss: '', persistCache: true });
        showToast('已恢复白色瑞士国际主义默认风格', 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-css-insert-template')?.addEventListener('click', async () => {
    if (!cssEditor) return;
    const existing = cssEditor.value.trim();
    if (existing && !window.confirm('当前编辑器已有代码，确定替换为完整的注释示例模板吗？')) {
      return;
    }
    const mod = await loadPresetsModule();
    cssEditor.value = mod.CSS_STARTER_TEMPLATE;
    cssEditor.dispatchEvent(new Event('input', { bubbles: true }));
    cssEditor.focus();
    cssEditor.setSelectionRange(0, 0);
    showToast('已插入自定义 CSS 示例模板（可直接在下方改色实时预览）', 'success');
  });

  document.getElementById('btn-css-copy-ai-prompt')?.addEventListener('click', async () => {
    try {
      const mod = await loadPresetsModule();
      await copyTextToClipboard(mod.CSS_AI_PROMPT);
      showToast('已复制 AI 主题提示词，粘贴给任意 AI 并在末行描述风格即可生成 CSS', 'success');
    } catch (err) {
      showToast(err.message || '复制失败，可点右上角「写法说明」查看并复制', 'error');
    }
  });

  document.getElementById('btn-css-import')?.addEventListener('click', () => {
    document.getElementById('input-css-file')?.click();
  });

  document.getElementById('input-css-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !cssEditor) return;
    try {
      const text = await file.text();
      cssEditor.value = text;
      cssEditor.dispatchEvent(new Event('input', { bubbles: true }));
      showToast(`已载入 ${file.name}（预览中，请点击保存样式）`, 'success');
    } catch (err) {
      showToast(`读取 CSS 文件失败: ${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btn-css-export')?.addEventListener('click', () => {
    const content = cssEditor?.value || '';
    const activeCal = getActiveCalendar();
    const filename =
      state.cssDraft.scope === 'calendar' && activeCal
        ? `calendar-${activeCal.id}-theme.css`
        : `server-renewal-${state.cssDraft.preset || 'custom'}.css`;
    const blob = new Blob([content], { type: 'text/css;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  // --- Telegram Drawer Listeners ---
  document.getElementById('btn-tg-clear-token')?.addEventListener('click', () => {
    tgClearTokenRequested = true;
    const tokenInput = document.getElementById('tg-bot-token');
    const tokenHint = document.getElementById('tg-token-hint');
    if (tokenInput) {
      tokenInput.value = '';
      tokenInput.placeholder = '已标记清除 — 点击「保存配置」生效';
    }
    if (tokenHint) {
      tokenHint.textContent = '已标记清除现有 Bot Token，点击「保存配置」后正式移除。';
    }
  });

  document.getElementById('tg-bot-token')?.addEventListener('input', (e) => {
    if (e.target.value.trim()) {
      tgClearTokenRequested = false;
    }
  });

  document.getElementById('tg-daily-time')?.addEventListener('input', updateTelegramScheduleNote);
  document.getElementById('tg-timezone')?.addEventListener('change', updateTelegramScheduleNote);

  document.getElementById('form-telegram')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tokenVal = document.getElementById('tg-bot-token').value.trim();
    const payload = {
      enabled: document.getElementById('tg-enabled').checked,
      botToken: tokenVal ? tokenVal : tgClearTokenRequested ? '' : '__UNCHANGED__',
      chatId: document.getElementById('tg-chat-id').value.trim(),
      remindDaysBefore: Math.max(0, Number(document.getElementById('tg-remind-days').value || 2)),
      dailyCheckTime: document.getElementById('tg-daily-time').value || '09:00',
      timezone: document.getElementById('tg-timezone').value || 'Asia/Shanghai',
      apiBase: document.getElementById('tg-api-base').value.trim() || 'https://api.telegram.org',
      catchUpWindow: document.getElementById('tg-catch-up').checked,
      messageTemplate: document.getElementById('tg-message-template').value
    };

    try {
      const saved = await api.saveTelegram(payload);
      state.telegram = { ...state.telegram, ...(saved?.telegram || saved) };
      populateTelegramForm(state.telegram);
      setTgFeedback('Telegram 提醒配置已保存。', 'ok');
      showToast('Telegram 配置已保存', 'success');
      await callbacks.onRefreshAll();
    } catch (err) {
      setTgFeedback(`保存失败：${err.message}`, 'error');
    }
  });

  document.getElementById('btn-tg-test')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-tg-test');
    if (btn) btn.disabled = true;
    setTgFeedback('正在发送测试消息到 Telegram...', 'ok');
    try {
      const res = await api.testTelegram();
      if (res?.ok) {
        setTgFeedback(`测试消息发送成功${res.messageId ? ` (Message ID: ${res.messageId})` : ''}！请检查 Telegram 对话。`, 'ok');
      } else {
        setTgFeedback(`测试消息发送失败：${res?.error || '未知错误'}`, 'error');
      }
      const logsRes = await api.getReminderLogs(50);
      renderReminderLogs(Array.isArray(logsRes) ? logsRes : logsRes?.logs || []);
    } catch (err) {
      setTgFeedback(`测试消息发送失败：${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-tg-dryrun')?.addEventListener('click', async () => {
    try {
      const res = await api.checkReminders({ dryRun: true, force: false });
      renderDryRunResults(res);
      setTgFeedback(`预览完成：共检查 ${res.checked} 台服务器，命中 ${res.matched} 台。`, 'ok');
    } catch (err) {
      setTgFeedback(`预览失败：${err.message}`, 'error');
    }
  });

  document.getElementById('btn-tg-run-now')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-tg-run-now');
    if (btn) btn.disabled = true;
    try {
      const res = await api.checkReminders({ dryRun: false, force: false });
      renderDryRunResults(res);
      if (res.disabled) {
        setTgFeedback('当前未勾选「启用自动到期提醒」，未执行实际发送。请先启用并保存配置。', 'error');
      } else {
        const msg = `检查完成：共 ${res.checked} 台，命中 ${res.matched} 台，发送 ${res.sent} 条，跳过 ${res.skipped} 条，失败 ${res.failed} 条。`;
        setTgFeedback(msg, res.failed > 0 ? 'error' : 'ok');
      }
      const logsRes = await api.getReminderLogs(50);
      renderReminderLogs(Array.isArray(logsRes) ? logsRes : logsRes?.logs || []);
    } catch (err) {
      setTgFeedback(`执行提醒检查失败：${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-tg-refresh-logs')?.addEventListener('click', async () => {
    try {
      const logsRes = await api.getReminderLogs(50);
      renderReminderLogs(Array.isArray(logsRes) ? logsRes : logsRes?.logs || []);
      showToast('已刷新发送记录');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // --- Analytics, FX & Data Management Listeners ---
  document.getElementById('btn-fx-refresh')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-fx-refresh');
    const prevLabel = btn?.textContent || '立即刷新实时汇率';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '刷新中...';
    }
    try {
      const res = await api.refreshFx();
      if (res?.fx) {
        state.fx = { ...state.fx, ...res.fx };
      }
      renderAnalyticsDrawer();
      await callbacks.onRefreshAll();
      renderAnalyticsDrawer();
      const provider = res?.provider || res?.fx?.source || '实时汇率接口';
      showToast(`已从 ${provider} 刷新实时汇率`, 'success');
    } catch (err) {
      if (err.data?.fx) {
        state.fx = { ...state.fx, ...err.data.fx };
        renderAnalyticsDrawer();
      }
      showToast(`实时汇率刷新失败：${err.message}`, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevLabel;
      }
    }
  });

  document.getElementById('form-fx')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rates = { CNY: 1 };
    for (const code of ['USD', 'EUR', 'HKD', 'GBP', 'JPY']) {
      const v = Number(document.getElementById(`fx-rate-${code}`)?.value);
      if (!Number.isFinite(v) || v <= 0) {
        showToast(`${code} 汇率必须大于 0`, 'error');
        return;
      }
      rates[code] = v;
    }
    const baseCurrency = document.getElementById('fx-base-currency').value;
    const autoUpdate = Boolean(document.getElementById('fx-auto-update')?.checked);

    try {
      const saved = await api.saveFx({ baseCurrency, autoUpdate, rates });
      state.fx = {
        ...state.fx,
        ...(saved || {}),
        baseCurrency: saved?.baseCurrency || baseCurrency,
        autoUpdate: saved?.autoUpdate !== undefined ? Boolean(saved.autoUpdate) : autoUpdate,
        rates: saved?.rates || rates
      };
      showToast(`已更新基准币种 (${state.fx.baseCurrency}) 与汇率`, 'success');
      await callbacks.onRefreshAll();
      renderAnalyticsDrawer();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-export-json')?.addEventListener('click', async () => {
    try {
      const payload = await api.exportData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `server-renewal-backup-${state.today || 'export'}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('已导出 JSON 备份文件', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-import-merge')?.addEventListener('click', () => {
    pendingImportMode = 'merge';
    document.getElementById('input-import-json')?.click();
  });

  document.getElementById('btn-import-replace')?.addEventListener('click', () => {
    if (!window.confirm('覆盖导入将替换当前全部日历与服务器数据，确定继续选择文件吗？')) return;
    pendingImportMode = 'replace';
    document.getElementById('input-import-json')?.click();
  });

  document.getElementById('input-import-json')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      await api.importData({ data, mode: pendingImportMode });
      showToast(pendingImportMode === 'replace' ? '已完成覆盖导入' : '已完成合并导入', 'success');
      await callbacks.onRefreshAll();
      renderAnalyticsDrawer();
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btn-sec-save-mode')?.addEventListener('click', async () => {
    const accessMode = document.getElementById('sec-access-mode')?.value || 'private';
    const btn = document.getElementById('btn-sec-save-mode');
    if (btn) btn.disabled = true;
    try {
      const res = await api.updateAuthSettings({ accessMode });
      state.auth.accessMode = res?.accessMode || accessMode;
      callbacks.onAuthStateChanged();
      renderAnalyticsDrawer();
      showToast(
        state.auth.accessMode === 'public_readonly'
          ? '已切换为「访客只读浏览 · 管理员登录可编辑」模式'
          : '已切换为「全站私密锁屏」模式',
        'success'
      );
    } catch (err) {
      showToast(`保存访问模式失败：${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('form-sec-password')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const curInput = document.getElementById('sec-current-password');
    const newInput = document.getElementById('sec-new-password');
    const confirmInput = document.getElementById('sec-confirm-password');
    const currentPassword = curInput?.value || '';
    const newPassword = newInput?.value || '';
    const confirmPassword = confirmInput?.value || '';

    if (!currentPassword) {
      showToast('请输入当前管理员密码', 'error');
      curInput?.focus();
      return;
    }
    if (newPassword.length < 6) {
      showToast('新管理员密码长度至少需要 6 位', 'error');
      newInput?.focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('两次输入的新密码不一致，请核对', 'error');
      confirmInput?.focus();
      return;
    }

    const btn = document.getElementById('btn-sec-save-password');
    if (btn) btn.disabled = true;
    try {
      const res = await api.updateAuthSettings({
        currentPassword,
        newPassword
      });
      if (curInput) curInput.value = '';
      if (newInput) newInput.value = '';
      if (confirmInput) confirmInput.value = '';
      if (res?.passwordSource) state.auth.passwordSource = res.passwordSource;
      showToast('管理员密码已更新，其他已登录会话已自动失效', 'success');
    } catch (err) {
      showToast(`修改密码失败：${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btn-clear-all')?.addEventListener('click', async () => {
    if (!window.confirm('确定要清空全部日历表、服务器记录与提醒日志吗？此操作不可恢复（建议先导出 JSON 备份）。')) return;
    try {
      await api.clearAllData();
      saveActiveCalendarId('all');
      showToast('已清空全部日历与服务器数据', 'success');
      await callbacks.onRefreshAll();
      renderAnalyticsDrawer();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
