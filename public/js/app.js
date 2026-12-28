/**
 * Server Renewal Calendar — Application Bootstrap & Interaction Orchestrator
 * Optimized for 1-RTT instant hydration, lazy-loaded modals/drawers, and 0ms local month/tab switching.
 */

import { api } from './api-client.js?v=20261228';
import {
  state,
  saveActiveCalendarId,
  hydrateFromBootstrap,
  hydrateFromCalendarView,
  isReadOnlyMode,
  applyStylesToDom,
  showToast
} from './state.js?v=20261228';
import {
  renderCalendarAll,
  renderCalendarGrid,
  renderMobileAgenda,
  bindCalendarInteractions
} from './calendar-view.js?v=20261228';

const OVERLAY_IDS = [
  'modal-server',
  'modal-calendar',
  'modal-day',
  'drawer-css',
  'drawer-telegram',
  'drawer-analytics'
];

let drawersModule = null;
let drawersPromise = null;
let mathModule = null;
let mathPromise = null;
let hasHydratedSnapshot = false;

function closeOverlayLocal(id) {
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

function closeAllOverlaysLocal() {
  for (const id of OVERLAY_IDS) {
    closeOverlayLocal(id);
  }
}

function hasOpenOverlayLocal() {
  return OVERLAY_IDS.some((id) => {
    const el = document.getElementById(id);
    return el && !el.hidden;
  });
}

async function ensureDrawers() {
  if (drawersModule) return drawersModule;
  if (!drawersPromise) {
    drawersPromise = import('./drawers.js?v=20261228')
      .then((mod) => {
        mod.initDrawers({
          onRefreshAll: refreshAll,
          onSelectCalendar: selectCalendar,
          onRequestAdminLogin: () => showAuthOverlay(),
          onAuthStateChanged: () => syncAuthUi()
        });
        drawersModule = mod;
        return mod;
      })
      .catch((err) => {
        drawersPromise = null;
        throw err;
      });
  }
  return drawersPromise;
}

async function ensureMath() {
  if (mathModule) return mathModule;
  if (!mathPromise) {
    mathPromise = import('./renewal-math.js?v=20261228')
      .then((mod) => {
        mathModule = mod;
        return mod;
      })
      .catch((err) => {
        mathPromise = null;
        throw err;
      });
  }
  return mathPromise;
}

function scheduleIdlePrefetch() {
  const prefetch = () => {
    void ensureMath().catch(() => {});
    void ensureDrawers().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(prefetch, { timeout: 1200 });
  } else {
    window.setTimeout(prefetch, 600);
  }
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = (target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

function isAuthOverlayVisible() {
  const overlay = document.getElementById('auth-overlay');
  return Boolean(overlay && !overlay.hidden);
}

function canDismissAuthOverlay() {
  return (
    !state.auth.setupRequired &&
    !state.auth.authenticated &&
    state.auth.accessMode === 'public_readonly'
  );
}

function applyAuthStatus(status) {
  if (!status || typeof status !== 'object') return;
  state.auth = {
    ...state.auth,
    enabled: status.enabled !== undefined ? Boolean(status.enabled) : true,
    setupRequired: Boolean(status.setupRequired),
    authenticated: Boolean(status.authenticated),
    accessMode: status.accessMode === 'public_readonly' ? 'public_readonly' : 'private',
    passwordSource: status.passwordSource || state.auth.passwordSource || 'db'
  };
  syncAuthUi();
}

function syncAuthUi() {
  const authed = Boolean(state.auth.authenticated);
  const isVisitorReadOnly =
    !authed && !state.auth.setupRequired && state.auth.accessMode === 'public_readonly';

  document.body.classList.toggle('is-readonly', !authed);

  for (const adminBtnId of [
    'btn-add-server',
    'btn-add-calendar',
    'btn-open-telegram',
    'btn-open-css',
    'btn-open-security',
    'btn-logout'
  ]) {
    const el = document.getElementById(adminBtnId);
    if (el) el.hidden = !authed;
  }

  const readonlyBadge = document.getElementById('readonly-badge');
  if (readonlyBadge) readonlyBadge.hidden = !isVisitorReadOnly;

  const adminLoginBtn = document.getElementById('btn-admin-login');
  if (adminLoginBtn) adminLoginBtn.hidden = !isVisitorReadOnly;
}

function setAuthError(message) {
  const errEl = document.getElementById('auth-error');
  if (!errEl) return;
  if (!message) {
    errEl.hidden = true;
    errEl.textContent = '';
  } else {
    errEl.hidden = false;
    errEl.textContent = message;
  }
}

function showAuthOverlay(errorMessage = '') {
  closeAllOverlaysLocal();
  const isSetup = Boolean(state.auth.setupRequired);
  const isPublicReadOnly = state.auth.accessMode === 'public_readonly' && !isSetup;

  if (!isPublicReadOnly) {
    document.documentElement.classList.add('srcal-auth-locked');
  } else {
    document.documentElement.classList.remove('srcal-auth-locked');
  }

  const overlay = document.getElementById('auth-overlay');
  const eyebrow = document.getElementById('auth-overlay-eyebrow');
  const closeBtn = document.getElementById('btn-auth-close');
  const titleEl = document.getElementById('auth-overlay-title');
  const subtitleEl = document.getElementById('auth-overlay-subtitle');
  const pwLabel = document.getElementById('auth-password-label');
  const pwInput = document.getElementById('auth-password-input');
  const confirmWrap = document.getElementById('auth-confirm-wrap');
  const confirmInput = document.getElementById('auth-password-confirm');
  const modeWrap = document.getElementById('auth-mode-wrap');
  const modeSelect = document.getElementById('auth-setup-mode');
  const submitBtn = document.getElementById('btn-auth-submit');

  setAuthError(errorMessage);
  if (overlay) {
    overlay.classList.toggle('auth-overlay--modal', isPublicReadOnly);
  }
  if (closeBtn) {
    closeBtn.hidden = !isPublicReadOnly;
  }

  if (isSetup) {
    if (eyebrow) eyebrow.textContent = 'INITIAL SECURITY SETUP';
    if (titleEl) titleEl.textContent = '初始化管理员密码';
    if (subtitleEl) {
      subtitleEl.textContent =
        '首次使用请设置管理员密码（PBKDF2-SHA256 加密存储），防止他人随意编辑日历。';
    }
    if (pwLabel) pwLabel.textContent = '管理员密码 (至少 6 位) *';
    if (pwInput) {
      pwInput.value = '';
      pwInput.minLength = 6;
      pwInput.autocomplete = 'new-password';
      pwInput.placeholder = '请设置至少 6 位管理员密码';
    }
    if (confirmWrap) confirmWrap.hidden = false;
    if (confirmInput) {
      confirmInput.value = '';
      confirmInput.required = true;
    }
    if (modeWrap) modeWrap.hidden = false;
    if (modeSelect) modeSelect.value = state.auth.accessMode || 'private';
    if (submitBtn) submitBtn.textContent = '完成设置并进入日历';
  } else {
    if (eyebrow) eyebrow.textContent = 'SERVER RENEWAL CALENDAR';
    if (titleEl) {
      titleEl.textContent = isPublicReadOnly ? '管理员登录' : '访问验证';
    }
    if (subtitleEl) {
      subtitleEl.textContent = isPublicReadOnly
        ? '输入管理员密码以解锁添加、编辑、提醒与安全管理权限。'
        : '当前日历已启用全站私密锁屏，请输入管理员密码解锁。';
    }
    if (pwLabel) pwLabel.textContent = '管理员密码';
    if (pwInput) {
      pwInput.value = '';
      pwInput.removeAttribute('minlength');
      pwInput.autocomplete = 'current-password';
      pwInput.placeholder = '请输入管理员密码';
    }
    if (confirmWrap) confirmWrap.hidden = true;
    if (confirmInput) {
      confirmInput.value = '';
      confirmInput.required = false;
    }
    if (modeWrap) modeWrap.hidden = true;
    if (submitBtn) {
      submitBtn.textContent = isPublicReadOnly ? '登录管理模式' : '解锁日历';
    }
  }

  if (overlay) overlay.hidden = false;
  window.setTimeout(() => pwInput?.focus(), 30);
}

function hideAuthOverlay() {
  const overlay = document.getElementById('auth-overlay');
  const pwInput = document.getElementById('auth-password-input');
  const confirmInput = document.getElementById('auth-password-confirm');
  setAuthError('');
  if (pwInput) pwInput.value = '';
  if (confirmInput) confirmInput.value = '';
  if (overlay) overlay.hidden = true;
  document.documentElement.classList.remove('srcal-auth-locked');
}

function renderOpenAnalyticsIfLoaded() {
  const analyticsEl = document.getElementById('drawer-analytics');
  if (analyticsEl && !analyticsEl.hidden && drawersModule) {
    drawersModule.renderAnalyticsDrawer();
  }
}

function applyBootstrapPayload(data) {
  if (data.auth) {
    applyAuthStatus(data.auth);
  }
  hydrateFromBootstrap(data);
  hasHydratedSnapshot = true;
  document.documentElement.classList.remove('srcal-auth-locked');
  syncAuthUi();
  applyStylesToDom({ persistCache: true });
  renderCalendarAll();
  renderOpenAnalyticsIfLoaded();
}

function handleAuthError(err) {
  if (err?.data?.auth) {
    applyAuthStatus(err.data.auth);
  } else {
    if (err?.data?.setupRequired !== undefined) {
      state.auth.setupRequired = Boolean(err.data.setupRequired);
    }
    if (err?.data?.accessMode) {
      state.auth.accessMode =
        err.data.accessMode === 'public_readonly' ? 'public_readonly' : 'private';
    }
    if (err?.data?.passwordSource) {
      state.auth.passwordSource = err.data.passwordSource;
    }
    state.auth.authenticated = false;
    syncAuthUi();
  }
  showAuthOverlay();
}

async function refreshAll({ useServerDefaultMonth = false } = {}) {
  try {
    const query = useServerDefaultMonth
      ? { calendarId: state.activeCalendarId }
      : {
          year: state.year,
          month: state.month,
          calendarId: state.activeCalendarId
        };
    const data = await api.getBootstrap(query);
    applyBootstrapPayload(data);
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      handleAuthError(err);
      return;
    }
    showToast(`加载数据失败: ${err.message}`, 'error');
  }
}

async function recomputeLocalCalendarView() {
  const math = await ensureMath();
  const calendarId = state.activeCalendarId || 'all';
  const scopedServers =
    calendarId === 'all'
      ? state.servers
      : state.servers.filter((srv) => srv.calendar_id === calendarId);
  const scopedCalendars =
    calendarId === 'all'
      ? state.calendars
      : state.calendars.filter((cal) => cal.id === calendarId);

  const remindDaysBefore = state.telegram?.remindDaysBefore ?? 2;
  state.eventsByDate = math.buildEventsByDate({
    servers: scopedServers,
    calendars: state.calendars,
    year: state.year,
    month: state.month,
    fxConfig: state.fx,
    todayYmd: state.today,
    remindDaysBefore
  });
  state.summary = math.computeSummary({
    servers: scopedServers,
    calendars: scopedCalendars,
    year: state.year,
    month: state.month,
    fxConfig: state.fx,
    todayYmd: state.today,
    remindDaysBefore
  });

  applyStylesToDom({ persistCache: false });
  renderCalendarAll();
  renderOpenAnalyticsIfLoaded();
}

async function refreshCalendarViewOnly() {
  if (hasHydratedSnapshot) {
    try {
      await recomputeLocalCalendarView();
      return;
    } catch {
      // Fall back to server endpoint if client math module fails to load
    }
  }

  try {
    const data = await api.getCalendarView({
      year: state.year,
      month: state.month,
      calendarId: state.activeCalendarId
    });
    hydrateFromCalendarView(data);
    applyStylesToDom({ persistCache: false });
    renderCalendarAll();
    renderOpenAnalyticsIfLoaded();
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      handleAuthError(err);
      return;
    }
    showToast(`刷新日历视图失败: ${err.message}`, 'error');
  }
}

async function changeMonth(delta) {
  const totalMonths = state.year * 12 + (state.month - 1) + delta;
  state.year = Math.floor(totalMonths / 12);
  state.month = ((totalMonths % 12) + 12) % 12 + 1;
  await refreshCalendarViewOnly();
}

async function jumpToToday() {
  const parts = String(state.today || '').split('-').map(Number);
  if (parts.length === 3 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    state.year = parts[0];
    state.month = parts[1];
  } else {
    const d = new Date();
    state.year = d.getFullYear();
    state.month = d.getMonth() + 1;
  }
  await refreshCalendarViewOnly();
}

async function selectCalendar(calendarId) {
  saveActiveCalendarId(calendarId || 'all');
  const cssDrawer = document.getElementById('drawer-css');
  const cssOpen = cssDrawer && !cssDrawer.hidden;

  await refreshCalendarViewOnly();
  if (cssOpen && !isReadOnlyMode()) {
    const mod = await ensureDrawers();
    await mod.openCssDrawer({ initialScope: state.cssDraft.scope });
  }
}

function bindTopControls() {
  document.getElementById('btn-prev-month')?.addEventListener('click', () => changeMonth(-1));
  document.getElementById('btn-next-month')?.addEventListener('click', () => changeMonth(1));
  document.getElementById('btn-today')?.addEventListener('click', () => jumpToToday());

  document.getElementById('btn-add-server')?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    mod.openServerModal();
  });

  document.getElementById('btn-add-calendar')?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    mod.openCalendarModal(null);
  });

  document.getElementById('btn-open-analytics')?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    mod.openAnalyticsDrawer();
  });

  document.getElementById('btn-open-security')?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    mod.openAnalyticsDrawer({ scrollToSecurity: true });
  });

  const kpiBar = document.getElementById('kpi-bar');
  kpiBar?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    mod.openAnalyticsDrawer();
  });
  kpiBar?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const mod = await ensureDrawers();
      mod.openAnalyticsDrawer();
    }
  });

  document.getElementById('btn-open-telegram')?.addEventListener('click', async () => {
    const mod = await ensureDrawers();
    await mod.openTelegramDrawer();
  });

  document.getElementById('btn-open-css')?.addEventListener('click', async () => {
    const drawer = document.getElementById('drawer-css');
    if (drawer && !drawer.hidden) {
      closeOverlayLocal('drawer-css');
    } else {
      const mod = await ensureDrawers();
      await mod.openCssDrawer({ initialScope: 'global' });
    }
  });

  document.getElementById('btn-admin-login')?.addEventListener('click', () => {
    showAuthOverlay();
  });

  const searchInput = document.getElementById('cal-search-input');
  const searchClearBtn = document.getElementById('btn-search-clear');
  const applySearch = (val) => {
    state.searchQuery = String(val || '');
    if (searchClearBtn) {
      searchClearBtn.hidden = !state.searchQuery.trim();
    }
    renderCalendarGrid();
    renderMobileAgenda();
  };

  searchInput?.addEventListener('input', (e) => {
    applySearch(e.target.value);
  });

  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      searchInput.value = '';
      applySearch('');
      searchInput.blur();
    }
  });

  searchClearBtn?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    applySearch('');
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await api.logout();
    } catch {
      // Even if network fails, drop local admin session immediately
    }

    try {
      const freshStatus = await api.getAuthStatus();
      applyAuthStatus(freshStatus);
    } catch {
      state.auth.authenticated = false;
      syncAuthUi();
    }

    closeAllOverlaysLocal();

    if (!state.auth.setupRequired && state.auth.accessMode === 'public_readonly') {
      await refreshAll({ useServerDefaultMonth: false });
      showToast('已退出管理员模式，当前为访客只读视图');
    } else {
      hasHydratedSnapshot = false;
      state.calendars = [];
      state.servers = [];
      state.eventsByDate = {};
      renderCalendarAll();
      showAuthOverlay();
    }
  });
}

function bindAuthControls() {
  const form = document.getElementById('form-auth-login');
  const pwInput = document.getElementById('auth-password-input');
  const confirmInput = document.getElementById('auth-password-confirm');
  const modeSelect = document.getElementById('auth-setup-mode');
  const submitBtn = document.getElementById('btn-auth-submit');
  const closeBtn = document.getElementById('btn-auth-close');
  const overlay = document.getElementById('auth-overlay');

  closeBtn?.addEventListener('click', () => {
    if (canDismissAuthOverlay()) {
      hideAuthOverlay();
    }
  });

  overlay?.addEventListener('click', (e) => {
    if (e.target === overlay && canDismissAuthOverlay()) {
      hideAuthOverlay();
    }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = pwInput?.value || '';
    setAuthError('');

    if (state.auth.setupRequired) {
      if (password.trim().length < 6) {
        setAuthError('管理员密码长度至少需要 6 位');
        pwInput?.focus();
        return;
      }
      const confirmPw = confirmInput?.value || '';
      if (password !== confirmPw) {
        setAuthError('两次输入的管理员密码不一致，请核对');
        confirmInput?.focus();
        return;
      }
    }

    if (submitBtn) submitBtn.disabled = true;

    try {
      if (state.auth.setupRequired) {
        const accessMode = modeSelect?.value || 'private';
        const res = await api.setupAdmin({ password, accessMode });
        applyAuthStatus(res);
        hideAuthOverlay();
        await refreshAll({ useServerDefaultMonth: true });
        scheduleIdlePrefetch();
        showToast('管理员密码初始化完成，已进入管理模式', 'success');
      } else {
        const res = await api.login(password);
        applyAuthStatus(res);
        hideAuthOverlay();
        await refreshAll({ useServerDefaultMonth: !hasHydratedSnapshot });
        scheduleIdlePrefetch();
        showToast('验证通过，已解锁管理员编辑权限', 'success');
      }
    } catch (err) {
      if (err.status === 409) {
        state.auth.setupRequired = false;
        showAuthOverlay('管理员密码已完成初始化，请直接输入密码登录');
        return;
      }
      setAuthError(err.message || '验证失败，请重试');
      if (pwInput) {
        pwInput.focus();
        pwInput.select();
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  window.addEventListener('srcal:auth-required', (e) => {
    if (e.detail?.setupRequired) {
      state.auth.setupRequired = true;
    }
    state.auth.authenticated = false;
    syncAuthUi();
    if (!isAuthOverlayVisible()) {
      showAuthOverlay(
        state.auth.accessMode === 'public_readonly'
          ? '请登录管理员账号后再执行此操作'
          : '访问会话已过期，请重新验证管理员密码'
      );
    }
  });
}

function bindKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (isAuthOverlayVisible()) {
      if (e.key === 'Escape' && canDismissAuthOverlay()) {
        e.preventDefault();
        hideAuthOverlay();
      }
      return;
    }

    if (e.key === 'Escape') {
      if (hasOpenOverlayLocal()) {
        e.preventDefault();
        closeAllOverlaysLocal();
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;

    const blockingModalOpen = [
      'modal-server',
      'modal-calendar',
      'modal-day',
      'drawer-telegram',
      'drawer-analytics'
    ].some((id) => {
      const el = document.getElementById(id);
      return el && !el.hidden;
    });
    if (blockingModalOpen) return;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      changeMonth(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      changeMonth(1);
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      jumpToToday();
    } else if (e.key === '/') {
      const searchInput = document.getElementById('cal-search-input');
      if (searchInput) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    } else if ((e.key === 'n' || e.key === 'N') && !isReadOnlyMode()) {
      e.preventDefault();
      ensureDrawers().then((mod) => mod.openServerModal()).catch(() => {});
    }
  });
}

function readInjectedBootstrap() {
  if (window.__SRCAL_BOOTSTRAP__ && typeof window.__SRCAL_BOOTSTRAP__ === 'object') {
    const val = window.__SRCAL_BOOTSTRAP__;
    delete window.__SRCAL_BOOTSTRAP__;
    return val;
  }
  const el = document.getElementById('__srcal_bootstrap__');
  if (!el || !el.textContent) return null;
  try {
    return JSON.parse(el.textContent);
  } catch {
    return null;
  }
}

async function consumeEarlyBootResponse() {
  const pending = window.__SRCAL_EARLY_BOOT__;
  if (!pending) return null;
  delete window.__SRCAL_EARLY_BOOT__;
  try {
    const res = await pending;
    if (!res) return null;
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return null;
  }
}

async function boot() {
  bindTopControls();
  bindAuthControls();
  bindKeyboardShortcuts();

  bindCalendarInteractions({
    onSelectCalendar: (calId) => selectCalendar(calId),
    onEditCalendar: async (calId) => {
      const mod = await ensureDrawers();
      mod.openCalendarModal(calId);
    },
    onAddServerOnDate: async (ymd) => {
      const mod = await ensureDrawers();
      mod.openServerModal({ defaultDate: ymd });
    },
    onEditServer: async (serverId) => {
      const mod = await ensureDrawers();
      mod.openServerModal({ serverId });
    },
    onOpenDayDetail: async (ymd) => {
      const mod = await ensureDrawers();
      mod.openDayModal(ymd);
    }
  });

  // Fast Path 1: 0-API-call hydration directly from server/Worker HTML-injected bootstrap
  const injected = readInjectedBootstrap();
  if (injected) {
    if (injected.auth) {
      applyAuthStatus(injected.auth);
    }

    if (injected.authRequired || !injected.ok || !injected.data) {
      showAuthOverlay();
      return;
    }

    const desiredCalId = state.activeCalendarId;
    applyBootstrapPayload(injected.data);

    // If localStorage had a specific calendar tab before cookie synced, reconcile locally in 0ms
    if (
      desiredCalId &&
      desiredCalId !== 'all' &&
      desiredCalId !== injected.data.calendarId &&
      state.calendars.some((c) => c.id === desiredCalId)
    ) {
      saveActiveCalendarId(desiredCalId);
      await refreshCalendarViewOnly();
    } else if (state.activeCalendarId) {
      saveActiveCalendarId(state.activeCalendarId);
    }

    scheduleIdlePrefetch();
    return;
  }

  // Fast Path 2: Consume early parallel /api/bootstrap fetch kicked off in <head> (1 request, no /api/auth/status hop)
  const early = await consumeEarlyBootResponse();
  if (early) {
    if (early.ok && early.data) {
      applyBootstrapPayload(early.data);
      scheduleIdlePrefetch();
      return;
    }
    if (early.status === 401) {
      handleAuthError({ status: 401, authRequired: true, data: early.data });
      return;
    }
  }

  // Fallback Path: Single /api/bootstrap request (carries auth state on both 200 and 401)
  await refreshAll({ useServerDefaultMonth: true });
  if (hasHydratedSnapshot) {
    scheduleIdlePrefetch();
  }
}

boot();
