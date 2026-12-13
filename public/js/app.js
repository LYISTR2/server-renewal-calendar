/**
 * Server Renewal Calendar — Application Bootstrap & Interaction Orchestrator
 */

import { api } from './api-client.js';
import {
  state,
  saveActiveCalendarId,
  hydrateFromBootstrap,
  hydrateFromCalendarView,
  isReadOnlyMode,
  applyStylesToDom,
  showToast
} from './state.js';
import {
  renderCalendarAll,
  renderCalendarGrid,
  renderMobileAgenda,
  bindCalendarInteractions
} from './calendar-view.js';
import {
  initDrawers,
  openServerModal,
  openCalendarModal,
  openDayModal,
  openCssDrawer,
  openTelegramDrawer,
  openAnalyticsDrawer,
  renderAnalyticsDrawer,
  closeOverlay,
  closeAllOverlays,
  hasOpenOverlay
} from './drawers.js';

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
  closeAllOverlays();
  const isSetup = Boolean(state.auth.setupRequired);
  const isPublicReadOnly = state.auth.accessMode === 'public_readonly' && !isSetup;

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
    hydrateFromBootstrap(data);
    syncAuthUi();
    applyStylesToDom({ persistCache: true });
    renderCalendarAll();

    const analyticsEl = document.getElementById('drawer-analytics');
    if (analyticsEl && !analyticsEl.hidden) {
      renderAnalyticsDrawer();
    }
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      if (err.data?.setupRequired) {
        state.auth.setupRequired = true;
      }
      state.auth.authenticated = false;
      syncAuthUi();
      showAuthOverlay();
      return;
    }
    showToast(`加载数据失败: ${err.message}`, 'error');
  }
}

async function refreshCalendarViewOnly() {
  try {
    const data = await api.getCalendarView({
      year: state.year,
      month: state.month,
      calendarId: state.activeCalendarId
    });
    hydrateFromCalendarView(data);
    applyStylesToDom({ persistCache: false });
    renderCalendarAll();

    const analyticsEl = document.getElementById('drawer-analytics');
    if (analyticsEl && !analyticsEl.hidden) {
      renderAnalyticsDrawer();
    }
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      if (err.data?.setupRequired) {
        state.auth.setupRequired = true;
      }
      state.auth.authenticated = false;
      syncAuthUi();
      showAuthOverlay();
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
    openCssDrawer({ initialScope: state.cssDraft.scope });
  }
}

function bindTopControls() {
  document.getElementById('btn-prev-month')?.addEventListener('click', () => changeMonth(-1));
  document.getElementById('btn-next-month')?.addEventListener('click', () => changeMonth(1));
  document.getElementById('btn-today')?.addEventListener('click', () => jumpToToday());

  document.getElementById('btn-add-server')?.addEventListener('click', () => {
    openServerModal();
  });

  document.getElementById('btn-add-calendar')?.addEventListener('click', () => {
    openCalendarModal(null);
  });

  document.getElementById('btn-open-analytics')?.addEventListener('click', () => {
    openAnalyticsDrawer();
  });

  document.getElementById('btn-open-security')?.addEventListener('click', () => {
    openAnalyticsDrawer({ scrollToSecurity: true });
  });

  const kpiBar = document.getElementById('kpi-bar');
  kpiBar?.addEventListener('click', () => openAnalyticsDrawer());
  kpiBar?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openAnalyticsDrawer();
    }
  });

  document.getElementById('btn-open-telegram')?.addEventListener('click', () => {
    openTelegramDrawer();
  });

  document.getElementById('btn-open-css')?.addEventListener('click', () => {
    const drawer = document.getElementById('drawer-css');
    if (drawer && !drawer.hidden) {
      closeOverlay('drawer-css');
    } else {
      openCssDrawer({ initialScope: 'global' });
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

    closeAllOverlays();

    if (!state.auth.setupRequired && state.auth.accessMode === 'public_readonly') {
      await refreshAll({ useServerDefaultMonth: false });
      showToast('已退出管理员模式，当前为访客只读视图');
    } else {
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
        showToast('管理员密码初始化完成，已进入管理模式', 'success');
      } else {
        const res = await api.login(password);
        applyAuthStatus(res);
        hideAuthOverlay();
        await refreshAll({ useServerDefaultMonth: false });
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
      if (hasOpenOverlay()) {
        e.preventDefault();
        closeAllOverlays();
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
      openServerModal();
    }
  });
}

async function boot() {
  bindTopControls();
  bindAuthControls();
  bindKeyboardShortcuts();

  bindCalendarInteractions({
    onSelectCalendar: (calId) => selectCalendar(calId),
    onEditCalendar: (calId) => openCalendarModal(calId),
    onAddServerOnDate: (ymd) => openServerModal({ defaultDate: ymd }),
    onEditServer: (serverId) => openServerModal({ serverId }),
    onOpenDayDetail: (ymd) => openDayModal(ymd)
  });

  initDrawers({
    onRefreshAll: refreshAll,
    onSelectCalendar: selectCalendar,
    onRequestAdminLogin: () => showAuthOverlay(),
    onAuthStateChanged: () => syncAuthUi()
  });

  try {
    const authStatus = await api.getAuthStatus();
    applyAuthStatus(authStatus);

    if (state.auth.setupRequired) {
      showAuthOverlay();
      return;
    }

    if (!state.auth.authenticated && state.auth.accessMode !== 'public_readonly') {
      showAuthOverlay();
      return;
    }
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      state.auth.authenticated = false;
      syncAuthUi();
      showAuthOverlay();
      return;
    }
  }

  await refreshAll({ useServerDefaultMonth: true });
}

boot();
