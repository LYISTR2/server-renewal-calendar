/**
 * Server Renewal Calendar — Application Bootstrap & Interaction Orchestrator
 */

import { api } from './api-client.js';
import {
  state,
  saveActiveCalendarId,
  hydrateFromBootstrap,
  hydrateFromCalendarView,
  applyStylesToDom,
  showToast
} from './state.js';
import {
  renderCalendarAll,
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

let authEnabled = false;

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

function updateLogoutButton() {
  const logoutBtn = document.getElementById('btn-logout');
  if (logoutBtn) {
    logoutBtn.hidden = !authEnabled;
  }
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
  const overlay = document.getElementById('auth-overlay');
  const input = document.getElementById('auth-password-input');
  setAuthError(errorMessage);
  if (input) input.value = '';
  if (overlay) overlay.hidden = false;
  window.setTimeout(() => input?.focus(), 30);
}

function hideAuthOverlay() {
  const overlay = document.getElementById('auth-overlay');
  const input = document.getElementById('auth-password-input');
  setAuthError('');
  if (input) input.value = '';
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
    applyStylesToDom({ persistCache: true });
    renderCalendarAll();

    const analyticsEl = document.getElementById('drawer-analytics');
    if (analyticsEl && !analyticsEl.hidden) {
      renderAnalyticsDrawer();
    }
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      authEnabled = true;
      updateLogoutButton();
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
      authEnabled = true;
      updateLogoutButton();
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
  // Re-sync CSS studio if currently docked open
  const cssDrawer = document.getElementById('drawer-css');
  const cssOpen = cssDrawer && !cssDrawer.hidden;

  await refreshCalendarViewOnly();
  if (cssOpen) {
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

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await api.logout();
    } catch {
      // Even if network fails, lock local view immediately
    }
    showAuthOverlay();
  });
}

function bindAuthControls() {
  const form = document.getElementById('form-auth-login');
  const input = document.getElementById('auth-password-input');
  const submitBtn = document.getElementById('btn-auth-submit');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = input?.value || '';
    setAuthError('');
    if (submitBtn) submitBtn.disabled = true;

    try {
      await api.login(password);
      authEnabled = true;
      updateLogoutButton();
      hideAuthOverlay();
      await refreshAll({ useServerDefaultMonth: true });
      showToast('验证通过，已解锁日历', 'success');
    } catch (err) {
      setAuthError(err.message || '密码错误，请重试');
      if (input) {
        input.focus();
        input.select();
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  window.addEventListener('srcal:auth-required', () => {
    authEnabled = true;
    updateLogoutButton();
    if (!isAuthOverlayVisible()) {
      showAuthOverlay('访问会话已过期，请重新验证密码');
    }
  });
}

function bindKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (isAuthOverlayVisible()) return;

    if (e.key === 'Escape') {
      if (hasOpenOverlay()) {
        e.preventDefault();
        closeAllOverlays();
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;

    // Allow shortcuts when no blocking modal is open (non-blocking CSS studio is ok except arrows? better check modals)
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
    } else if (e.key === 'n' || e.key === 'N') {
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
    onSelectCalendar: selectCalendar
  });

  try {
    const authStatus = await api.getAuthStatus();
    authEnabled = Boolean(authStatus?.enabled);
    updateLogoutButton();
    if (authEnabled && !authStatus?.authenticated) {
      showAuthOverlay();
      return;
    }
  } catch (err) {
    if (err.status === 401 || err.authRequired) {
      authEnabled = true;
      updateLogoutButton();
      showAuthOverlay();
      return;
    }
    // Gracefully fall through if auth status endpoint is unavailable
  }

  await refreshAll({ useServerDefaultMonth: true });
}

boot();
