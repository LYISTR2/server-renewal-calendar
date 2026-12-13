/**
 * REST API Client for Server Renewal Calendar
 * Zero external dependencies — native fetch + clean JSON error handling
 */

async function request(url, { method = 'GET', body } = {}) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json'
    }
  };

  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const message =
      (data && (data.error || data.message)) ||
      `请求失败 (HTTP ${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.authRequired = Boolean(data?.authRequired);
    err.data = data;

    if (
      res.status === 401 &&
      err.authRequired &&
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function'
    ) {
      window.dispatchEvent(
        new CustomEvent('srcal:auth-required', {
          detail: {
            status: res.status,
            message,
            setupRequired: Boolean(data?.setupRequired)
          }
        })
      );
    }

    throw err;
  }

  return data;
}

function buildQuery(params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const api = {
  getAuthStatus() {
    return request('/api/auth/status');
  },

  setupAdmin({ password, accessMode = 'private' }) {
    return request('/api/auth/setup', {
      method: 'POST',
      body: { password, accessMode }
    });
  },

  login(password) {
    return request('/api/auth/login', {
      method: 'POST',
      body: { password }
    });
  },

  updateAuthSettings(payload) {
    return request('/api/auth/settings', {
      method: 'PUT',
      body: payload
    });
  },

  logout() {
    return request('/api/auth/logout', {
      method: 'POST',
      body: {}
    });
  },

  getBootstrap({ year, month, calendarId = 'all' } = {}) {
    return request(`/api/bootstrap${buildQuery({ year, month, calendarId })}`);
  },

  getCalendarView({ year, month, calendarId = 'all' } = {}) {
    return request(`/api/calendar-view${buildQuery({ year, month, calendarId })}`);
  },

  createCalendar(payload) {
    return request('/api/calendars', { method: 'POST', body: payload });
  },

  updateCalendar(id, payload) {
    return request(`/api/calendars/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload
    });
  },

  deleteCalendar(id) {
    return request(`/api/calendars/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },

  createServer(payload) {
    return request('/api/servers', { method: 'POST', body: payload });
  },

  updateServer(id, payload) {
    return request(`/api/servers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload
    });
  },

  deleteServer(id) {
    return request(`/api/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },

  renewServer(id) {
    return request(`/api/servers/${encodeURIComponent(id)}/renew`, {
      method: 'POST',
      body: {}
    });
  },

  getAppearance() {
    return request('/api/settings/appearance');
  },

  saveAppearance(payload) {
    return request('/api/settings/appearance', { method: 'PUT', body: payload });
  },

  getFx() {
    return request('/api/settings/fx');
  },

  saveFx(payload) {
    return request('/api/settings/fx', { method: 'PUT', body: payload });
  },

  refreshFx() {
    return request('/api/settings/fx/refresh', { method: 'POST', body: {} });
  },

  getTelegram() {
    return request('/api/settings/telegram');
  },

  saveTelegram(payload) {
    return request('/api/settings/telegram', { method: 'PUT', body: payload });
  },

  testTelegram() {
    return request('/api/settings/telegram/test', { method: 'POST', body: {} });
  },

  checkReminders({ dryRun = false, force = false } = {}) {
    return request('/api/reminders/check', {
      method: 'POST',
      body: { dryRun, force }
    });
  },

  getReminderLogs(limit = 50) {
    return request(`/api/reminders/logs${buildQuery({ limit })}`);
  },

  exportData() {
    return request('/api/export');
  },

  importData({ data, mode = 'merge' }) {
    return request('/api/import', {
      method: 'POST',
      body: { data, mode }
    });
  },

  clearAllData() {
    return request('/api/data/clear', { method: 'POST', body: {} });
  },

  resetDemo() {
    return request('/api/demo/reset', { method: 'POST', body: {} });
  }
};
