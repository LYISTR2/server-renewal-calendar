/**
 * Curated Custom CSS Presets & Reference Tokens
 * All presets target semantic variables and .cal-* selectors in swiss-default.css
 */

export const CSS_PRESETS = [
  {
    id: 'swiss-white',
    name: '白色瑞士国际主义 (默认)',
    description: '纯白纸面、1px 网格细线、碳黑排印与瑞士信号红',
    swatches: ['#FFFFFF', '#F7F7F5', '#0A0A0A', '#E1251B'],
    css: ''
  },
  {
    id: 'swiss-poster',
    name: '瑞士海报 · 粗黑构成',
    description: '高反差粗黑页头、强化网格骨线与海报级构成感',
    swatches: ['#FFFFFF', '#0A0A0A', '#0A0A0A', '#E1251B'],
    css: `/* 瑞士海报 · 粗黑构成 (Swiss Poster) */
:root {
  --bg-page: #FAF9F5;
  --bg-surface: #FFFFFF;
  --bg-outside: #F0EFE9;
  --bg-header: #F0EFE9;
  --border-strong: #0A0A0A;
  --border-grid: #0A0A0A;
  --chip-border: #0A0A0A;
  --today-bar-height: 5px;
}

.cal-header {
  background: #0A0A0A;
  color: #FFFFFF;
  padding: 22px 24px 18px;
  margin: 0 -24px;
  border-bottom: 4px solid #E1251B;
}

.cal-header .cal-month-num,
.cal-header .cal-year-label {
  color: #FFFFFF;
}

.cal-header .cal-eyebrow {
  color: #A8A8A0;
}

.cal-header .btn-outline,
.cal-header .cal-nav .btn {
  background: #1A1A1A;
  color: #FFFFFF;
  border-color: #3D3D3A;
}

.cal-header .btn-outline:hover,
.cal-header .cal-nav .btn:hover {
  background: #2C2C29;
  border-color: #FFFFFF;
}

.cal-header .btn-primary {
  background: #E1251B;
  border-color: #E1251B;
  color: #FFFFFF;
}

.cal-grid {
  gap: 2px;
  border-left: 2px solid #0A0A0A;
  border-right: 2px solid #0A0A0A;
}

.cal-day-num {
  font-size: 16px;
  font-weight: 800;
}
`
  },
  {
    id: 'blueprint',
    name: '建筑蓝图网格',
    description: '制图纸白底、钴蓝架构线条与等宽工程编号',
    swatches: ['#F4F7FB', '#E8EFF8', '#0047AB', '#D92D20'],
    css: `/* 建筑蓝图网格 (Architectural Blueprint) */
:root {
  --bg-page: #F4F7FB;
  --bg-surface: #FAFCFF;
  --bg-outside: #EBF1F9;
  --bg-header: #EDF3FB;
  --ink-primary: #0B2A5B;
  --ink-secondary: #37588C;
  --ink-muted: #6C86B0;
  --accent: #0047AB;
  --accent-ink: #FFFFFF;
  --border-strong: #0047AB;
  --border-grid: #C5D6EC;
  --chip-bg: #FFFFFF;
  --chip-border: #B5CBE6;
  --chip-hover: #EBF2FC;
  --chip-urgent-bg: #FFF1F0;
  --chip-urgent-border: #D92D20;
  --today-bar-height: 4px;
}

.cal-month-num,
.cal-day-num,
.kpi-value {
  font-family: var(--font-mono);
}

.cal-cell--today .cal-day-num {
  background: #0047AB;
  color: #FFFFFF;
}

.renewal-chip--urgent,
.renewal-chip--overdue {
  border-color: #D92D20;
  border-left-color: #D92D20;
}

.chip-badge--urgent,
.kpi-item--alert.is-urgent .kpi-value,
.kpi-item--alert.is-urgent .kpi-label {
  color: #D92D20;
}

.chip-badge--urgent {
  background: #D92D20;
  color: #FFFFFF;
}
`
  },
  {
    id: 'noir-mono',
    name: '暗夜极简终端',
    description: '哑光炭黑界面、纯白等宽数字与荧光信号红警示',
    swatches: ['#0D0E10', '#16181C', '#F2F2EE', '#FF3B30'],
    css: `/* 暗夜极简终端 (Noir Monochrome) */
:root {
  --bg-page: #0D0E10;
  --bg-surface: #131518;
  --bg-outside: #0A0B0D;
  --bg-header: #181A1F;
  --ink-primary: #F2F2EE;
  --ink-secondary: #A6A8B0;
  --ink-muted: #6C707A;
  --accent: #FF3B30;
  --accent-ink: #FFFFFF;
  --border-strong: #F2F2EE;
  --border-grid: #272A31;
  --chip-bg: #1B1E24;
  --chip-border: #2F333C;
  --chip-hover: #252932;
  --chip-urgent-bg: #2D1517;
  --chip-urgent-border: #FF3B30;
  --today-bar-height: 3px;
}

.cal-month-num {
  letter-spacing: -0.04em;
}

.inline-feedback--ok {
  background: #10261C;
  color: #6EE7B7;
  border-color: #10B981;
}
`
  }
];

export function getPresetById(id) {
  return CSS_PRESETS.find((p) => p.id === id) || CSS_PRESETS[0];
}

export const CSS_VARIABLES_REF = [
  { token: '--bg-page', sample: '--bg-page: #FFFFFF;', desc: '页面主底色' },
  { token: '--bg-surface', sample: '--bg-surface: #FFFFFF;', desc: '日期格与面板背景' },
  { token: '--bg-outside', sample: '--bg-outside: #F7F7F5;', desc: '非本月日期格背景' },
  { token: '--bg-header', sample: '--bg-header: #F7F7F5;', desc: '副栏与表头背景' },
  { token: '--ink-primary', sample: '--ink-primary: #0A0A0A;', desc: '主文字颜色' },
  { token: '--ink-secondary', sample: '--ink-secondary: #555550;', desc: '次要文字颜色' },
  { token: '--ink-muted', sample: '--ink-muted: #8E8E87;', desc: '辅助弱文字' },
  { token: '--accent', sample: '--accent: #E1251B;', desc: '瑞士红/强调色' },
  { token: '--accent-ink', sample: '--accent-ink: #FFFFFF;', desc: '强调色文字' },
  { token: '--border-strong', sample: '--border-strong: #0A0A0A;', desc: '主结构分割线' },
  { token: '--border-grid', sample: '--border-grid: #E2E2DC;', desc: '1px 日历网格线' },
  { token: '--radius', sample: '--radius: 0px;', desc: '全局圆角 (默认0px)' },
  { token: '--font-sans', sample: '--font-sans: "Helvetica Neue", sans-serif;', desc: '无衬线字体' },
  { token: '--font-mono', sample: '--font-mono: Menlo, monospace;', desc: '等宽数字字体' },
  { token: '--cell-min-height', sample: '--cell-min-height: 148px;', desc: '日历格最小高度' },
  { token: '--chip-bg', sample: '--chip-bg: #FFFFFF;', desc: '续费卡片背景' },
  { token: '--chip-border', sample: '--chip-border: #DADAD3;', desc: '续费卡片边框' },
  { token: '--chip-hover', sample: '--chip-hover: #F2F2EC;', desc: '续费卡片悬停态' },
  { token: '--chip-urgent-bg', sample: '--chip-urgent-bg: #FFF2F1;', desc: '临期卡片背景' },
  { token: '--chip-urgent-border', sample: '--chip-urgent-border: #E1251B;', desc: '临期卡片边框' },
  { token: '--today-bar-height', sample: '--today-bar-height: 3px;', desc: '今日顶部色条厚度' }
];

export const CSS_SELECTORS_REF = [
  { selector: '.app-shell', snippet: '.app-shell {\n  \n}' },
  { selector: '.cal-header', snippet: '.cal-header {\n  \n}' },
  { selector: '.cal-month-num', snippet: '.cal-month-num {\n  \n}' },
  { selector: '.cal-tabs', snippet: '.cal-tabs {\n  \n}' },
  { selector: '.cal-tab', snippet: '.cal-tab {\n  \n}' },
  { selector: '.kpi-bar', snippet: '.kpi-bar {\n  \n}' },
  { selector: '.kpi-item', snippet: '.kpi-item {\n  \n}' },
  { selector: '.cal-weekdays', snippet: '.cal-weekdays {\n  \n}' },
  { selector: '.cal-grid', snippet: '.cal-grid {\n  \n}' },
  { selector: '.cal-cell', snippet: '.cal-cell {\n  \n}' },
  { selector: '.cal-cell--today', snippet: '.cal-cell--today {\n  \n}' },
  { selector: '.cal-cell--outside', snippet: '.cal-cell--outside {\n  \n}' },
  { selector: '.cal-day-num', snippet: '.cal-day-num {\n  \n}' },
  { selector: '.renewal-chip', snippet: '.renewal-chip {\n  \n}' },
  { selector: '.renewal-chip--urgent', snippet: '.renewal-chip--urgent {\n  \n}' },
  { selector: '.renewal-chip--projected', snippet: '.renewal-chip--projected {\n  \n}' }
];

/**
 * Commented starter CSS template users can insert with one click and tweak live.
 */
export const CSS_STARTER_TEMPLATE = `/* ==========================================================================
   服务器续费日历 · 自定义 CSS 参考示例模板
   提示：直接修改下方色值、圆角或选择器即可实时预览，确认后点击「保存样式」
   ========================================================================== */

/* 1. 核心设计变量（先改这里即可完成整站换色） */
:root {
  --bg-page: #FFFFFF;           /* 页面主底色 */
  --bg-surface: #FFFFFF;        /* 本月日期格、抽屉、弹窗背景 */
  --bg-outside: #F7F7F5;        /* 非本月补位日期格底色 */
  --bg-header: #F7F7F5;         /* 星期表头与副栏浅底色 */
  --ink-primary: #0A0A0A;       /* 主文字、大号月份、重要金额 */
  --ink-secondary: #555550;     /* 次要文字、服务商名 */
  --ink-muted: #8E8E87;         /* 弱提示、非本月日期数字 */
  --accent: #E1251B;            /* 强调色（今日角标、2天内临期警示） */
  --accent-ink: #FFFFFF;        /* 强调色底上的文字（亮强调色请改深色） */
  --border-strong: #0A0A0A;     /* 顶栏 2px 主结构分隔线 */
  --border-grid: #E2E2DC;       /* 日历 1px 网格线颜色 */
  --radius: 0px;                /* 全局圆角（想柔和圆角可改为 8px） */
  --cell-min-height: 132px;     /* 单个日期格最小高度（紧凑可改 98px） */
  --today-bar-height: 3px;      /* 今日格子顶部色条厚度 */
  --chip-bg: #FFFFFF;           /* 服务器续费卡片背景 */
  --chip-border: #DADAD3;       /* 服务器续费卡片边框 */
  --chip-hover: #F2F2EC;        /* 悬停卡片底色 */
  --chip-urgent-bg: #FFF2F1;    /* 临期/过期卡片底色 */
  --chip-urgent-border: #E1251B;/* 临期/过期卡片边框 */
}

/* 2. 顶部月份标题与导航 */
.cal-month-num {
  letter-spacing: -0.05em;
}

/* 3. 周末与有续费的日期格区分 */
.cal-cell--weekend:not(.cal-cell--outside) {
  background: #FAFAF7;
}

.cal-cell--has-events:not(.cal-cell--outside) {
  background: #FFFEFC;
}

/* 4. 续费票据卡片（自带行内变量 var(--cal-color) 为所属日历色） */
.renewal-chip {
  border-radius: var(--radius);
  border-left: 3px solid var(--cal-color, var(--border-strong));
}

/* 5. 未来周期推算条目（虚线柔和呈现） */
.renewal-chip--projected {
  opacity: 0.85;
}
`;

/**
 * Click-to-append reusable CSS snippets (DStatus-style snippet library).
 */
export const CSS_SNIPPETS_LIBRARY = [
  {
    id: 'soft-rounded',
    title: '柔和圆角卡片',
    desc: '8px 圆角 + 轻阴影网格',
    code: `/* 柔和圆角卡片 */
:root {
  --radius: 8px;
}
.cal-grid {
  border: 1px solid var(--border-grid);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: 0 4px 20px rgba(10, 10, 10, 0.04);
}
.renewal-chip,
.btn {
  border-radius: 6px;
}`
  },
  {
    id: 'warm-paper',
    title: '暖纸书刊配色',
    desc: '米白纸张 + 衬线月份 + 复古红',
    code: `/* 暖纸书刊配色 */
:root {
  --bg-page: #F6F1E7;
  --bg-surface: #FCF9F2;
  --bg-outside: #EFE8DA;
  --bg-header: #EDE5D5;
  --ink-primary: #1F1B16;
  --ink-secondary: #62584C;
  --ink-muted: #9A8F80;
  --accent: #B83A2D;
  --border-strong: #2C261F;
  --border-grid: #DDD3C2;
  --chip-bg: #FFFDF8;
  --chip-border: #D9CEBC;
  --chip-hover: #F3EBDC;
  --chip-urgent-bg: #FCECE9;
  --chip-urgent-border: #B83A2D;
}
.cal-month-num,
.cal-year-label {
  font-family: Georgia, "Songti SC", "Noto Serif SC", serif;
}`
  },
  {
    id: 'weekend-tint',
    title: '周末浅底区分',
    desc: '周六日日期格自动淡底色',
    code: `/* 周末日期格浅底区分 */
.cal-cell--weekend:not(.cal-cell--outside) {
  background: color-mix(in srgb, var(--bg-outside) 65%, var(--bg-surface));
}
.cal-weekday--weekend {
  color: var(--accent);
}`
  },
  {
    id: 'compact-grid',
    title: '紧凑高密度格',
    desc: '适合 30+ 台服务器一屏浏览',
    code: `/* 紧凑高密度视图 */
:root {
  --cell-min-height: 96px;
}
.cal-cell {
  padding: 6px;
}
.renewal-chip {
  padding: 4px 6px;
  font-size: 11px;
}
.chip-bottom {
  display: none;
}`
  },
  {
    id: 'events-highlight',
    title: '续费日期高亮',
    desc: '有待续费服务器的日期格突出底色',
    code: `/* 高亮存在待续费条目的日期格 */
.cal-cell--has-events:not(.cal-cell--outside) {
  background: color-mix(in srgb, var(--accent) 4%, var(--bg-surface));
}
.cal-day-total {
  font-weight: 700;
  color: var(--ink-primary);
}`
  },
  {
    id: 'calendar-red-bar',
    title: '单日历红边警示',
    desc: '推荐用于「当前日历专属 CSS」',
    code: `/* 单日历专属警示顶边（切换回其他日历自动恢复） */
.cal-header {
  border-top: 4px solid var(--accent);
  padding-top: 16px;
}
.cal-eyebrow::after {
  content: " · PRIORITY";
  color: var(--accent);
  font-weight: 700;
}`
  }
];

/**
 * Ready-to-copy AI Theme Designer prompt (inspired by DStatus custom CSS docs).
 */
export const CSS_AI_PROMPT = `你是 CSS 主题师。请为我的「服务器续费日历（Server Renewal Calendar）」写一份自定义 CSS，严格遵守下面规则和清单。

【八条硬性规则】
1. 只使用下面【可改清单】里的 CSS 变量名和【稳定区域选择器】，不要编造清单以外的内部变量名。
2. 优先在 :root { } 中修改颜色、字体、圆角与格子尺寸变量，再用区域选择器做精细外观修饰。
3. 底色、表面、文字、次要文字、网格线是一组配套关系：正文对底色对比度 >= 7:1；次要文字、按钮、标签与日期数字 >= 4.5:1；网格线（--border-grid）和卡片边框（--chip-border）在页面上清晰可见。
4. 实心强调色文字由 --accent-ink 控制（默认 #FFFFFF）：若 --accent 偏亮（如柠檬黄、亮青、荧光绿），必须把 --accent-ink 改为深色，确保按钮、今日数字与临期徽章清晰可读。
5. 若做深色主题，需同步兼顾 .inline-feedback--ok / .inline-feedback--err、.btn-outline、.cal-header 按钮和 .modal-panel / .drawer 的文字对比度。
6. 禁止隐藏或破坏交互结构：不要对顶部按钮、日历标签、KPI 条、抽屉、弹窗、日期格或续费卡片使用 display: none、visibility: hidden 或移出屏幕（除非用户明确要求隐藏次要信息如 .chip-bottom）。
7. 不使用 expression(...)、javascript: 或高风险外部脚本；若需背景图案，优先使用纯 CSS 渐变或内联 SVG（data:image/svg+xml）。
8. 【禁止名单】里的选择器或状态类禁止破坏性覆盖；若需求中有无法仅靠 CSS 实现的部分，在代码最顶部用注释说明 /* 无法实现：xxx，原因 */，再完成其余部分。

【当前默认白色瑞士国际主义色值】（未改项会保持以下默认值，新色请与之协调）
- --bg-page: #FFFFFF；--bg-surface: #FFFFFF；--bg-outside: #F7F7F5；--bg-header: #F7F7F5
- --ink-primary: #0A0A0A；--ink-secondary: #555550；--ink-muted: #8E8E87
- --accent: #E1251B；--accent-ink: #FFFFFF
- --border-strong: #0A0A0A；--border-grid: #E2E2DC；--radius: 0px
- --cell-min-height: 132px；--today-bar-height: 3px
- --chip-bg: #FFFFFF；--chip-border: #DADAD3；--chip-hover: #F2F2EC
- --chip-urgent-bg: #FFF2F1；--chip-urgent-border: #E1251B

【可改清单】（全部 21 个 :root 变量 + 2 个内置行内变量）
- 画布与表面：--bg-page / --bg-surface / --bg-outside / --bg-header
- 文字与强调：--ink-primary / --ink-secondary / --ink-muted / --accent / --accent-ink
- 边框与布局：--border-strong / --border-grid / --radius / --cell-min-height / --today-bar-height
- 字体栈：--font-sans / --font-mono（建议配合 font-variant-numeric: tabular-nums 保持数字对齐）
- 续费票据：--chip-bg / --chip-border / --chip-hover / --chip-urgent-bg / --chip-urgent-border
- 内置行内动态变量（只读引用，勿在 :root 覆写）：.renewal-chip 自带 var(--cal-color)，.cal-tab 自带 var(--tab-color)

【稳定区域选择器】（只改颜色/圆角/边框/阴影/字体/内边距）
- 整体壳层：.app-shell
- 顶部栏：.cal-header、.cal-month-num（超大月份数字）、.cal-year-label、.cal-eyebrow、.cal-nav、.cal-actions
- 多日历标签：.cal-subbar、.cal-tabs、.cal-tab、.cal-tab--active、.cal-tab-swatch、.cal-tab-count、.cal-tab-add
- KPI 指标条：.kpi-bar、.kpi-item、.kpi-item--primary、.kpi-value、.kpi-label、.kpi-item--alert.is-urgent
- 7 列月历网格：.cal-weekdays、.cal-weekday、.cal-weekday--weekend、.cal-grid（网格线由 gap + background: var(--border-grid) 绘制）
- 日期格：.cal-cell、.cal-cell--today、.cal-cell--outside、.cal-cell--weekend、.cal-cell--has-events、.cal-day-num、.cal-today-tag、.cal-day-total、.cal-cell-add、.cal-more-btn
- 续费票据：.renewal-chip、.renewal-chip--urgent、.renewal-chip--overdue、.renewal-chip--projected、.renewal-chip--paused、.chip-name、.chip-price、.chip-provider、.chip-badge--urgent、.chip-badge--projected、.chip-badge--paused
- 按钮与弹层：.btn、.btn-primary、.btn-outline、.btn-ghost、.btn-accent、.drawer、.modal-panel、.auth-overlay、.auth-card、.cal-footer、.cal-agenda

【禁止名单】（不要覆盖这些布局开关或脚本锚点）
- [hidden]（控制抽屉/弹窗/锁屏显隐，禁止覆盖 display）
- .app-shell.is-css-studio-open 的右侧让位 padding-right（否则右侧 CSS 编辑器会遮挡日历）
- #user-global-css、#user-calendar-css（动态样式注入标签）
- .drawer-backdrop、.modal-backdrop、.toast-region 的固定定位与 z-index 层级
- 不要改写或隐藏 data-date、data-calendar-id、data-server-id 对应交互按钮

【输出要求】只输出可直接粘贴进「自定义 CSS」编辑器的完整 CSS 代码，不要附带多余解释文字。

我的需求：（在这里描述你想要的风格，例如“整体偏温暖米白纸张风，卡片 8px 圆角带轻微阴影，强调色用森林绿”）`;

