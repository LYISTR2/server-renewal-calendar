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
