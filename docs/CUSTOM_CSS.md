# 自定义 CSS

用样式代码自由定制服务器续费日历的配色、圆角、网格线、字体、卡片与单日历专属视觉。**也可以直接把本页网址或文末提示词发给任意 AI，让它按你的风格描述直接生成可粘贴的代码。**

---

## 在哪打开

进入日历首页后，点击右上角 **「自定义 CSS」** 按钮，页面右侧会展开停靠式 **实时样式工坊（Live Style Studio）**，左侧日历会自动向左让位，方便一边改代码一边实时查看效果。

---

## 怎么用

### 粘贴并启用样式

1. 在右侧抽屉顶部选择作用范围：**全局 CSS**（全部日历共用）或 **当前日历专属 CSS**（仅对当前选中的单个日历表生效）。
2. 可以选择以下任意一种方式快速上手：
   - 直接点击 **4 套内置风格预设**（白色瑞士国际主义 / 瑞士海报 · 粗黑构成 / 建筑蓝图网格 / 暗夜极简终端）查看完整源码并二次修改；
   - 点击代码框上方的 **「插入示例模板」**，直接载入带完整中文注释的变量与选择器模板；
   - 点击下方 **「常用样式片段库」** 的任意卡片，一键追加到编辑器实时预览；
   - 点击 **「复制 AI 生成提示词」** 发给 AI 生成整套主题后粘贴进编辑器。
3. 编辑过程中左侧日历**逐字实时预览**；满意后点击底部 **「保存样式」** 持久化到 SQLite / Cloudflare D1 数据库（同时缓存到浏览器 `localStorage` 防止刷新闪烁）。

| 功能 | 作用 | 默认 |
| --- | --- | --- |
| 顶部切换「全局 CSS / 当前日历专属 CSS」 | 决定当前编辑的是全站样式还是单个日历的叠加样式 | 全局 CSS |
| 「插入示例模板」 | 一键填入完整带注释的 `:root` 与区域选择器参考代码 | 空（纯白瑞士风） |
| 「复制 AI 生成提示词」 | 复制完整规则 + 变量清单 + 禁区提示词发给 AI | — |
| 「常用样式片段库」 | 点击任意片段直接追加到编辑器末尾并实时预览 | 6 套常用片段 |
| 「导入 .css / 导出 .css」 | 本地备份或与他人分享主题文件 | — |
| 「保存样式」 | 持久化到数据库并写入本地缓存 | — |
| 「恢复默认」 | 清空当前作用域自定义 CSS 并恢复白色瑞士国际主义默认风格 | — |

> **注意**：
> - 未点击「保存样式」直接点击关闭抽屉时，临时预览会自动还原回上次已保存的样式，不会污染页面。
> - 样式加载顺序固定为：`swiss-default.css`（默认瑞士白） → `<style id="user-global-css">`（全局 CSS） → `<style id="user-calendar-css">`（当前日历专属 CSS），**后者优先覆盖前者**。

---

## 颜色变量与写法规则

页面默认以**白色瑞士国际主义风格**为基底，所有核心色彩与尺寸均通过 `:root` 变量驱动。编写样式时建议遵守以下三条规则：

1. **优先改 `:root` 变量，再写局部选择器**：90% 的换色、换圆角、调格子高度只需覆写 `:root` 变量，能自动联动顶栏、网格、抽屉、弹窗与锁屏页。
2. **亮强调色必须配套改 `--accent-ink`**：`--accent`（默认瑞士红 `#E1251B`）用于今日角标、临期徽章与强调按钮底色，文字色由 `--accent-ink`（默认 `#FFFFFF`）控制；若改用明黄、亮青等浅色强调色，必须把 `--accent-ink` 改为深色（对比度 ≥ 4.5:1）。
3. **做暗色主题时同步检查反馈与按钮对比度**：把 `--bg-page` / `--bg-surface` 改为深色后，建议参考内置预设「暗夜极简终端」，一并调整 `--chip-hover`、`--chip-urgent-bg` 与 `.inline-feedback--ok`。

```css
/* 基础换色示例：先改变量，再做局部修饰 */
:root {
  --bg-page: #F6F1E7;
  --bg-surface: #FCF9F2;
  --bg-outside: #EFE8DA;
  --bg-header: #EDE5D5;
  --ink-primary: #1F1B16;
  --ink-secondary: #62584C;
  --ink-muted: #9A8F80;
  --accent: #B83A2D;
  --accent-ink: #FFFDF8;
  --border-strong: #2C261F;
  --border-grid: #DDD3C2;
  --radius: 4px;
}
```

---

## 稳定变量与区域选择器

优先使用下表中的变量和类名，便于长期兼容。

### 稳定 CSS 变量（21 个 `:root` 变量 + 2 个内置行内变量）

| 变量名 | 默认值 | 作用与影响范围 |
| --- | --- | --- |
| `--bg-page` | `#FFFFFF` | 页面整体画布背景色 |
| `--bg-surface` | `#FFFFFF` | 本月日期格、抽屉、弹窗与锁屏卡片主表面背景 |
| `--bg-outside` | `#F7F7F5` | 上/下月补位日期格背景色 |
| `--bg-header` | `#F7F7F5` | 星期表头行、标签栏与辅助底块背景 |
| `--ink-primary` | `#0A0A0A` | 主文字、巨型月份数字、KPI 主金额与强对比文字 |
| `--ink-secondary` | `#555550` | 次级标签、服务商名、星期表头与常规按钮文字 |
| `--ink-muted` | `#8E8E87` | 辅助说明文字、非本月日期数字与底部快捷键提示 |
| `--accent` | `#E1251B` | 全站强调色（今日角标、顶部红条、≤2天临期告警） |
| `--accent-ink` | `#FFFFFF` | 实心强调色底上的前景色（今日数字、紧急徽章、强调按钮字） |
| `--border-strong` | `#0A0A0A` | 顶栏 2px 主结构分隔线、主按钮边框与选中强调框 |
| `--border-grid` | `#E2E2DC` | 日历主网格 1px 发丝线（作用于 `.cal-grid` 的背景与 `gap`） |
| `--radius` | `0px` | 全局统一圆角（默认瑞士锐利直角；可改 `6px` / `10px`） |
| `--font-sans` | `"Helvetica Neue", "Inter", "PingFang SC", ...` | 全局无衬线主字体栈 |
| `--font-mono` | `"SFMono-Regular", "JetBrains Mono", ...` | 等宽字体栈（编辑器与可覆写的数字字体） |
| `--cell-min-height` | `132px` | 单个日期格最小高度（紧凑模式可改 `96px`，宽敞可改 `160px`） |
| `--today-bar-height` | `3px` | 今日日期格顶部强调色色条厚度 |
| `--chip-bg` | `#FFFFFF` | 普通服务器续费票据背景色 |
| `--chip-border` | `#DADAD3` | 普通服务器续费票据边框色 |
| `--chip-hover` | `#F2F2EC` | 鼠标悬停续费票据时的背景色 |
| `--chip-urgent-bg` | `#FFF2F1` | 临期（≤2天）/ 已过期票据背景色 |
| `--chip-urgent-border` | `#E1251B` | 临期（≤2天）/ 已过期票据边框色 |
| `var(--cal-color)` | _(行内动态注入)_ | 只读引用：每张 `.renewal-chip` 自带所属日历的标识色 |
| `var(--tab-color)` | _(行内动态注入)_ | 只读引用：每个 `.cal-tab` 自带对应日历的标识色 |

### 稳定区域选择器示例

只改某一块区域的外观时，使用下列语义类名，**只改外观（颜色/圆角/边框/字体/阴影/内边距），不隐藏交互结构**：

```css
/* 1. 顶部栏：大号月份数字、年份标题、英文副标与操作按钮 */
.cal-header { border-bottom-width: 2px; }
.cal-month-num { font-family: var(--font-mono); letter-spacing: -0.04em; }
.cal-year-label { font-weight: 700; }
.cal-eyebrow { letter-spacing: 0.14em; }

/* 2. 副栏：多日历切换标签与内联 KPI 消费指标 */
.cal-tab { border-radius: var(--radius); }
.cal-tab--active { border-color: var(--tab-color, var(--border-strong)); }
.kpi-item--primary .kpi-value { color: var(--accent); }
.kpi-item--alert.is-urgent .kpi-value { color: var(--accent); }

/* 3. 日历主体：星期表头与 7 列网格（gap 决定网格线粗细） */
.cal-weekday--weekend { color: var(--accent); }
.cal-grid { gap: 1px; background: var(--border-grid); }

/* 4. 日期单元格：今日、非本月、周末、有续费的日期格 */
.cal-cell--today .cal-day-num { background: var(--accent); color: var(--accent-ink); }
.cal-cell--weekend:not(.cal-cell--outside) { background: #FAFAF7; }
.cal-cell--has-events:not(.cal-cell--outside) { background: #FFFEFC; }
.cal-day-total { font-weight: 700; }

/* 5. 服务器续费票据及状态 */
.renewal-chip { border-left: 3px solid var(--cal-color, var(--border-strong)); }
.renewal-chip--urgent, .renewal-chip--overdue { border-color: var(--chip-urgent-border); }
.renewal-chip--projected { border-style: dashed; opacity: 0.85; }
.renewal-chip--paused { opacity: 0.6; }
.chip-price { font-family: var(--font-mono); }

/* 6. 弹层、抽屉、密码锁屏与移动端议程 */
.drawer, .modal-panel, .auth-card { border-radius: var(--radius); }
.cal-agenda { border-radius: var(--radius); }

/* 7. 精准定位（按具体日期或特定日历 ID） */
.cal-cell[data-date="2026-12-25"] { outline: 2px solid var(--accent); outline-offset: -2px; }
```

---

## 禁止覆盖的内部标识与结构

下表中的类名、属性或元素由页面脚本控制布局让位、抽屉显隐或数据绑定，**请勿覆盖其关键定位/显隐属性或隐藏结构**：

| 名称 | 覆盖后果 |
| --- | --- |
| `[hidden]` | 抽屉、弹窗、锁屏、报错条无法正常隐藏（禁止对 `[hidden]` 覆写 `display`） |
| `.app-shell.is-css-studio-open` 的 `padding-right` | 打开右侧自定义 CSS 编辑器时，左侧日历不再让位而被抽屉遮挡 |
| `#user-global-css` / `#user-calendar-css` | 动态样式注入 `<style>` 节点，脚本直接读写其 `textContent` |
| `.drawer-backdrop` / `.modal-backdrop` / `.toast-region` 的 `position` 与 `z-index` | 弹窗层级错乱、遮罩无法覆盖日历或 Toast 提示不可见 |
| `data-date` / `data-calendar-id` / `data-server-id` 对应元素使用 `display: none` | 日期点击新增、日历切换、服务器编辑与续费交互失效 |
| `.cal-actions` / `.cal-nav` / `.cal-tab-add` 隐藏 | 无法切换月份、添加服务器、打开 TG 提醒或回到 CSS 编辑器 |

---

## 常用样式片段库

以下片段均可**单独复制**贴入编辑框生效，也可在网页端「自定义 CSS → 常用样式片段库」里一键点选追加。

### 1. 柔和圆角 + 轻阴影日历外框

```css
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
}
```

### 2. 暖纸书刊编辑风（整站配色）

```css
:root {
  --bg-page: #F6F1E7;
  --bg-surface: #FCF9F2;
  --bg-outside: #EFE8DA;
  --bg-header: #EDE5D5;
  --ink-primary: #1F1B16;
  --ink-secondary: #62584C;
  --ink-muted: #9A8F80;
  --accent: #B83A2D;
  --accent-ink: #FFFDF8;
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
}
```

### 3. 周末日期格浅底区分

```css
.cal-cell--weekend:not(.cal-cell--outside) {
  background: color-mix(in srgb, var(--bg-outside) 65%, var(--bg-surface));
}
.cal-weekday--weekend {
  color: var(--accent);
}
```

### 4. 紧凑高密度视图（适合 30+ 台服务器）

```css
:root {
  --cell-min-height: 96px;
}
.app-shell {
  padding: 0 14px 18px;
}
.cal-cell {
  padding: 6px;
}
.renewal-chip {
  padding: 4px 6px;
  font-size: 11px;
}
.chip-bottom {
  display: none; /* 仅保留名称与价格一行 */
}
```

### 5. 高亮有待续费条目的日期格

```css
.cal-cell--has-events:not(.cal-cell--outside) {
  background: color-mix(in srgb, var(--accent) 4%, var(--bg-surface));
}
.cal-day-total {
  font-weight: 700;
  color: var(--ink-primary);
}
```

### 6. 单日历专属红色顶边警示（放入「当前日历专属 CSS」）

```css
/* 仅在选中对应日历表（如「生产集群」）时显示，切回其他日历自动恢复 */
.cal-header {
  border-top: 4px solid var(--accent);
  padding-top: 16px;
}
.cal-eyebrow::after {
  content: " · PRODUCTION";
  color: var(--accent);
  font-weight: 700;
}
```

### 7. 纯 CSS 几何底纹（不依赖外部图床）

```css
.cal-canvas {
  background-image: radial-gradient(var(--border-grid) 1px, transparent 1px);
  background-size: 16px 16px;
}
```

---

## 用 AI 生成自定义样式

复制下方提示词，**在最后一行写上你想要的风格**发给任意 AI（ChatGPT / Claude / Gemini / DeepSeek 等），即可直接得到零报错、可直接粘贴使用的 CSS 代码。支持联网的 AI 也可以直接把本页链接发给它并附上你的风格需求。

> 在网页端「自定义 CSS」抽屉里也可以直接点击 **「复制 AI 生成提示词」** 一键复制同款提示词。

```text
你是 CSS 主题师。请为我的「服务器续费日历（Server Renewal Calendar）」写一份自定义 CSS，严格遵守下面规则和清单。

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

我的需求：（在这里描述你想要的风格，例如“整体偏温暖米白纸张风，卡片 8px 圆角带轻微阴影，强调色用森林绿”）
```

---

## 常见问题

### 粘贴了 CSS 但页面没有变化？
- 检查是否忘了点击底部的 **「保存样式」**（刷新前未保存的草稿不会持久化）。
- 检查当前是否选中了某个具体日历，且该日历的 **「当前日历专属 CSS」** 覆盖了全局 CSS。
- 检查浏览器控制台是否存在未闭合的大括号 `{ }` 或分号缺失导致后续规则被忽略。

### 为什么改了 `.cal-cell` 的 `border` 网格线看起来变双线？
`.cal-grid` 默认使用 `gap: 1px` + `background: var(--border-grid)` 来画出精准的 1px 单线网格。改线条颜色请改 `--border-grid`，改粗细请改 `.cal-grid { gap: 2px; }`，不要给每个 `.cal-cell` 单独加四周边框。

### 样式改乱了或者把按钮藏住了怎么恢复？
- **还没点保存**：直接点右上角 `×` 或按 `Esc` 关闭抽屉即可自动还原。
- **已经点过保存**：重新打开「自定义 CSS」，点击左下角 **「恢复默认」** 即可清空并立即还原白色瑞士国际主义默认主题。
- **极端情况（按钮被误隐藏）**：打开浏览器开发者工具清空 `localStorage` 中的 `srcal_global_css` / `srcal_calendar_css_map`，或直接调用 `PUT /api/settings/appearance` 传入 `{"preset":"swiss-white","globalCss":""}` 即可复位。
