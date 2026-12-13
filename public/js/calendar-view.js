/**
 * Full-Viewport Swiss Calendar Renderer (Masthead, Multi-Calendar Tabs, KPI Ribbon, 7-Col Grid & Mobile Agenda)
 */

import {
  state,
  MONTH_NAMES_CN,
  escapeHtml,
  formatMoney,
  formatCycle
} from './state.js';

const MAX_CHIPS_PER_CELL = 3;

function safeHexColor(color) {
  const str = String(color || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(str)) return str;
  return '#111111';
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function ymdFromUtc(year, month1, day) {
  const d = new Date(Date.UTC(year, month1 - 1, day));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function buildMonthCells(year, month) {
  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1));
  const mondayOffset = (firstDayUtc.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = Math.ceil((mondayOffset + daysInMonth) / 7) * 7;

  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - mondayOffset + 1;
    const d = new Date(Date.UTC(year, month - 1, dayOffset));
    const cy = d.getUTCFullYear();
    const cm = d.getUTCMonth() + 1;
    const cd = d.getUTCDate();
    cells.push({
      ymd: ymdFromUtc(cy, cm, cd),
      year: cy,
      month: cm,
      day: cd,
      isOutside: cy !== year || cm !== month,
      isWeekend: i % 7 >= 5
    });
  }
  return cells;
}

function renderChipHtml(ev, { showCalendarHint = false } = {}) {
  const classes = ['renewal-chip'];
  if (ev.isOverdue) classes.push('renewal-chip--overdue');
  else if (ev.isUrgent) classes.push('renewal-chip--urgent');
  if (!ev.isPrimary) classes.push('renewal-chip--projected');
  if (ev.status === 'paused') classes.push('renewal-chip--paused');

  const color = safeHexColor(ev.calendarColor);
  const origPrice = formatMoney(ev.amount, ev.currency, { compact: true });
  const basePrice = formatMoney(ev.convertedAmount, ev.baseCurrency || state.fx.baseCurrency);
  const cycleText = formatCycle(ev.billingCycle, ev.customInterval);

  const tooltipLines = [
    `${ev.name}`,
    ev.calendarName ? `日历：${ev.calendarName}` : '',
    ev.provider ? `服务商：${ev.provider}${ev.region ? ` (${ev.region})` : ''}` : '',
    `到期日：${ev.date}${ev.isPrimary ? '' : '（周期预计）'}`,
    `费用：${formatMoney(ev.amount, ev.currency)} · ${cycleText}${ev.currency !== (ev.baseCurrency || state.fx.baseCurrency) ? ` (≈ ${basePrice})` : ''}`,
    ev.autoRenew ? '自动续费：已开启' : '自动续费：手动续费'
  ].filter(Boolean);

  const badges = [];
  if (ev.isOverdue) {
    const overdueDays = Math.abs(Number(ev.daysLeft) || 0);
    badges.push(`<span class="chip-badge chip-badge--urgent">过期${overdueDays}天</span>`);
  } else if (ev.isUrgent) {
    const dl = Number(ev.daysLeft) || 0;
    const label = dl === 0 ? '今日' : dl === 1 ? '明日' : `${dl}天内`;
    badges.push(`<span class="chip-badge chip-badge--urgent">${label}</span>`);
  }
  if (!ev.isPrimary) {
    badges.push('<span class="chip-badge chip-badge--projected">预计</span>');
  }
  if (ev.status === 'paused') {
    badges.push('<span class="chip-badge chip-badge--paused">暂停</span>');
  }

  const subLeft = showCalendarHint
    ? (ev.calendarName || ev.provider || cycleText)
    : (ev.provider || cycleText);

  return `
    <button
      type="button"
      class="${classes.join(' ')}"
      style="--cal-color: ${color}"
      data-server-id="${escapeHtml(ev.serverId)}"
      title="${escapeHtml(tooltipLines.join('\n'))}"
    >
      <span class="chip-top">
        <span class="chip-name">${escapeHtml(ev.name)}</span>
        <span class="chip-price">${escapeHtml(origPrice)}</span>
      </span>
      <span class="chip-bottom">
        <span class="chip-provider">${escapeHtml(subLeft)}</span>
        <span class="chip-badges">${badges.join('')}</span>
      </span>
    </button>
  `;
}

export function renderHeader() {
  const monthNumEl = document.getElementById('cal-month-num');
  const yearLabelEl = document.getElementById('cal-year-label');
  const tgDotEl = document.getElementById('tg-status-dot');

  if (monthNumEl) {
    monthNumEl.textContent = pad2(state.month);
  }
  if (yearLabelEl) {
    const cnMonth = MONTH_NAMES_CN[state.month - 1] || `${state.month}月`;
    yearLabelEl.textContent = `${state.year} / ${cnMonth}`;
  }
  if (tgDotEl) {
    const tg = state.telegram || {};
    const configured = Boolean(tg.hasBotToken && tg.chatId);
    tgDotEl.classList.remove('status-dot--on', 'status-dot--warn', 'status-dot--off');
    if (tg.enabled && configured) {
      tgDotEl.classList.add('status-dot--on');
      tgDotEl.title = 'Telegram 提醒已启用';
    } else if (tg.enabled && !configured) {
      tgDotEl.classList.add('status-dot--warn');
      tgDotEl.title = 'Telegram 提醒已开启，但尚未填全 Bot Token 或 Chat ID';
    } else {
      tgDotEl.classList.add('status-dot--off');
      tgDotEl.title = 'Telegram 提醒未启用';
    }
  }
}

export function renderCalendarTabs() {
  const container = document.getElementById('cal-tabs');
  if (!container) return;

  // Build server counts per calendar from state.servers
  const countByCal = new Map();
  let totalCount = 0;
  for (const srv of state.servers) {
    if (!srv || srv.status === 'cancelled') continue;
    totalCount += 1;
    countByCal.set(srv.calendar_id, (countByCal.get(srv.calendar_id) || 0) + 1);
  }

  const allActive = state.activeCalendarId === 'all';
  const parts = [
    `
      <div
        class="cal-tab ${allActive ? 'cal-tab--active' : ''}"
        role="tab"
        tabindex="0"
        aria-selected="${allActive ? 'true' : 'false'}"
        data-calendar-id="all"
        style="--tab-color: var(--border-strong)"
      >
        <span>全部日历</span>
        <span class="cal-tab-count">${totalCount}</span>
      </div>
    `
  ];

  for (const cal of state.calendars) {
    const isActive = state.activeCalendarId === cal.id;
    const count = countByCal.get(cal.id) || 0;
    const color = safeHexColor(cal.color);
    parts.push(`
      <div
        class="cal-tab ${isActive ? 'cal-tab--active' : ''}"
        role="tab"
        tabindex="0"
        aria-selected="${isActive ? 'true' : 'false'}"
        data-calendar-id="${escapeHtml(cal.id)}"
        style="--tab-color: ${color}"
        title="${escapeHtml(cal.description || cal.name)}"
      >
        <span class="cal-tab-swatch" aria-hidden="true"></span>
        <span>${escapeHtml(cal.name)}</span>
        <span class="cal-tab-count">${count}</span>
        <button
          type="button"
          class="cal-tab-edit"
          data-edit-calendar="${escapeHtml(cal.id)}"
          title="编辑日历表「${escapeHtml(cal.name)}」"
          aria-label="编辑日历表 ${escapeHtml(cal.name)}"
        >✎</button>
      </div>
    `);
  }

  container.innerHTML = parts.join('');
}

export function renderKpis() {
  const summary = state.summary || {
    baseCurrency: state.fx.baseCurrency || 'CNY',
    monthlyAverage: 0,
    annualTotal: 0,
    dueInMonthTotal: 0,
    dueInMonthCount: 0,
    activeServerCount: 0,
    overdueCount: 0,
    urgentCount: 0
  };
  const base = summary.baseCurrency || state.fx.baseCurrency || 'CNY';

  const monthlyEl = document.getElementById('kpi-monthly-avg');
  const monthDueEl = document.getElementById('kpi-month-due');
  const monthCountEl = document.getElementById('kpi-month-count');
  const annualEl = document.getElementById('kpi-annual');
  const urgentWrap = document.getElementById('kpi-urgent-wrap');
  const urgentLabel = document.getElementById('kpi-urgent-label');
  const urgentCountEl = document.getElementById('kpi-urgent-count');
  const urgentSubEl = document.getElementById('kpi-urgent-sub');
  const footerCountEl = document.getElementById('cal-active-count-text');

  if (monthlyEl) monthlyEl.textContent = formatMoney(summary.monthlyAverage, base);
  if (monthDueEl) monthDueEl.textContent = formatMoney(summary.dueInMonthTotal, base);
  if (monthCountEl) monthCountEl.textContent = `${summary.dueInMonthCount || 0}笔`;
  if (annualEl) annualEl.textContent = formatMoney(summary.annualTotal, base);

  const urgentCount = Number(summary.urgentCount) || 0;
  const overdueCount = Number(summary.overdueCount) || 0;
  const alertTotal = urgentCount + overdueCount;
  const leadDays = Number(state.telegram?.remindDaysBefore ?? 2);

  if (urgentWrap) {
    urgentWrap.classList.toggle('is-urgent', alertTotal > 0);
  }
  if (urgentLabel && urgentCountEl && urgentSubEl) {
    if (overdueCount > 0 && urgentCount > 0) {
      urgentLabel.textContent = '临期 / 过期';
      urgentCountEl.textContent = `${alertTotal}台`;
      urgentSubEl.textContent = `含${overdueCount}过期`;
    } else if (overdueCount > 0) {
      urgentLabel.textContent = '已过期';
      urgentCountEl.textContent = `${overdueCount}台`;
      urgentSubEl.textContent = '请及时处理';
    } else {
      urgentLabel.textContent = '即将到期';
      urgentCountEl.textContent = `${urgentCount}台`;
      urgentSubEl.textContent = `提前${leadDays}天`;
    }
  }

  if (footerCountEl) {
    footerCountEl.textContent = `共 ${summary.activeServerCount || 0} 台运行中服务器`;
  }
}

export function renderCalendarGrid() {
  const gridEl = document.getElementById('cal-grid');
  if (!gridEl) return;

  const cells = buildMonthCells(state.year, state.month);
  const baseCurrency = state.summary?.baseCurrency || state.fx.baseCurrency || 'CNY';
  const showCalendarHint = state.activeCalendarId === 'all';

  const html = cells
    .map((cell) => {
      const events = state.eventsByDate[cell.ymd] || [];
      const isToday = cell.ymd === state.today;

      const cellClasses = ['cal-cell'];
      if (cell.isOutside) cellClasses.push('cal-cell--outside');
      if (cell.isWeekend) cellClasses.push('cal-cell--weekend');
      if (isToday) cellClasses.push('cal-cell--today');
      if (events.length > 0) cellClasses.push('cal-cell--has-events');

      // Sum daily spend for active servers in base currency
      let dailyTotal = 0;
      for (const ev of events) {
        if (ev.status === 'active') {
          dailyTotal += Number(ev.convertedAmount) || 0;
        }
      }

      const dayText = cell.isOutside && cell.day === 1 ? `${cell.month}/${cell.day}` : String(cell.day);
      const visible = events.slice(0, MAX_CHIPS_PER_CELL);
      const overflowCount = Math.max(0, events.length - MAX_CHIPS_PER_CELL);

      const chipsHtml = visible
        .map((ev) => renderChipHtml(ev, { showCalendarHint }))
        .join('');

      const moreHtml =
        overflowCount > 0
          ? `<button type="button" class="cal-more-btn" data-open-day="${escapeHtml(cell.ymd)}">+${overflowCount} 更多 (${events.length}台)</button>`
          : '';

      return `
        <div class="${cellClasses.join(' ')}" data-date="${escapeHtml(cell.ymd)}" role="gridcell">
          <div class="cal-cell-head">
            <div class="cal-day-left">
              <span class="cal-day-num">${escapeHtml(dayText)}</span>
              ${isToday ? '<span class="cal-today-tag">今天</span>' : ''}
            </div>
            <div class="cal-day-meta">
              ${dailyTotal > 0 ? `<span class="cal-day-total" title="当日续费合计 (折算${escapeHtml(baseCurrency)})">${escapeHtml(formatMoney(dailyTotal, baseCurrency, { compact: true }))}</span>` : ''}
              <button
                type="button"
                class="cal-cell-add"
                data-add-date="${escapeHtml(cell.ymd)}"
                title="在 ${escapeHtml(cell.ymd)} 添加服务器"
                aria-label="在 ${escapeHtml(cell.ymd)} 添加服务器"
              >+</button>
            </div>
          </div>
          <div class="cal-cell-events">
            ${chipsHtml}
            ${moreHtml}
          </div>
        </div>
      `;
    })
    .join('');

  gridEl.innerHTML = html;
}

export function renderMobileAgenda() {
  const agendaEl = document.getElementById('cal-agenda');
  if (!agendaEl) return;

  const baseCurrency = state.summary?.baseCurrency || state.fx.baseCurrency || 'CNY';
  const showCalendarHint = state.activeCalendarId === 'all';
  const prefix = `${state.year}-${pad2(state.month)}-`;

  const datesWithEvents = Object.keys(state.eventsByDate)
    .filter((d) => d.startsWith(prefix) && (state.eventsByDate[d] || []).length > 0)
    .sort();

  if (datesWithEvents.length === 0) {
    agendaEl.innerHTML = `
      <div class="agenda-empty">
        本月暂无待续费服务器记录，点击顶部「+ 添加服务器」开始管理。
      </div>
    `;
    return;
  }

  agendaEl.innerHTML = datesWithEvents
    .map((ymd) => {
      const events = state.eventsByDate[ymd] || [];
      const isToday = ymd === state.today;
      let dailyTotal = 0;
      for (const ev of events) {
        if (ev.status === 'active') dailyTotal += Number(ev.convertedAmount) || 0;
      }

      return `
        <div class="agenda-day ${isToday ? 'agenda-day--today' : ''}">
          <div class="agenda-day-head">
            <span>${escapeHtml(ymd)} ${isToday ? '· 今天' : ''}</span>
            <span>${dailyTotal > 0 ? escapeHtml(formatMoney(dailyTotal, baseCurrency)) : ''}</span>
          </div>
          <div class="cal-cell-events">
            ${events.map((ev) => renderChipHtml(ev, { showCalendarHint })).join('')}
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderCalendarAll() {
  renderHeader();
  renderCalendarTabs();
  renderKpis();
  renderCalendarGrid();
  renderMobileAgenda();
}

export function bindCalendarInteractions({
  onSelectCalendar,
  onEditCalendar,
  onAddServerOnDate,
  onEditServer,
  onOpenDayDetail
}) {
  const tabsEl = document.getElementById('cal-tabs');
  if (tabsEl) {
    tabsEl.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-calendar]');
      if (editBtn) {
        e.stopPropagation();
        onEditCalendar(editBtn.getAttribute('data-edit-calendar'));
        return;
      }
      const tab = e.target.closest('[data-calendar-id]');
      if (tab) {
        onSelectCalendar(tab.getAttribute('data-calendar-id'));
      }
    });

    tabsEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const tab = e.target.closest('[data-calendar-id]');
        if (tab && !e.target.closest('[data-edit-calendar]')) {
          e.preventDefault();
          onSelectCalendar(tab.getAttribute('data-calendar-id'));
        }
      }
    });
  }

  const canvasEl = document.getElementById('cal-canvas');
  if (canvasEl) {
    canvasEl.addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-add-date]');
      if (addBtn) {
        e.stopPropagation();
        onAddServerOnDate(addBtn.getAttribute('data-add-date'));
        return;
      }

      const moreBtn = e.target.closest('[data-open-day]');
      if (moreBtn) {
        e.stopPropagation();
        onOpenDayDetail(moreBtn.getAttribute('data-open-day'));
        return;
      }

      const chip = e.target.closest('[data-server-id]');
      if (chip) {
        e.stopPropagation();
        onEditServer(chip.getAttribute('data-server-id'));
      }
    });

    canvasEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      const cell = e.target.closest('.cal-cell[data-date]');
      if (cell) {
        onAddServerOnDate(cell.getAttribute('data-date'));
      }
    });
  }
}
