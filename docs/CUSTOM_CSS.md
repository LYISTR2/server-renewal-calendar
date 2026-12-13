# 自定义 CSS 主题编写指南

本系统默认采用**白色瑞士国际主义（Swiss International Typographic Style）**设计，并将所有核心视觉令牌与语义类名完整暴露，方便任何人无需修改源码即可在网页端实时定制主题，并导出 `.css` 文件分享给他人。

---

## 一、样式生效机制与优先级

页面按以下固定顺序加载样式，**后者优先覆盖前者**：

```text
1. /css/swiss-default.css        默认白色瑞士国际主义基础样式
2. <style id="user-global-css">  全局自定义 CSS（所有日历共享）
3. <style id="user-calendar-css"> 当前日历专属 CSS（仅选中对应日历表时生效）
```

- **实时预览**：在页面右上角点击 **「自定义 CSS」** 打开右侧停靠式编辑器，输入任意 CSS 会立即生效于左侧日历；若未点击「保存样式」直接关闭抽屉，预览会自动回滚到已保存的样式。
- **持久化与防闪烁**：点击「保存样式」后，CSS 会同时持久化到后端数据库（SQLite / Cloudflare D1）并缓存到浏览器 `localStorage`，下次刷新页面零闪烁（无 FOUC）。
- **导入导出分享**：支持在编辑器右上角一键 **导出 `.css`** 或 **导入 `.css`**，方便直接分享或套用社区主题。

---

## 二、快速入门：21 个 `:root` 设计变量

绝大多数换肤需求只需要在 `:root { ... }` 中覆写下方变量即可完成，无需逐个改写组件选择器：

### 1. 画布与表面色

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `--bg-page` | `#FFFFFF` | 整个页面的底色 |
| `--bg-surface` | `#FFFFFF` | 本月日期格、弹窗、抽屉主表面背景 |
| `--bg-outside` | `#F7F7F5` | 上/下月补位日期格与辅助浅底色 |
| `--bg-header` | `#F7F7F5` | 星期表头行与副栏标签底色 |

### 2. 文字与强调色

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `--ink-primary` | `#0A0A0A` | 主文字、大号月份数字与重要金额 |
| `--ink-secondary` | `#555550` | 次级标签、服务商名称与表头文字 |
| `--ink-muted` | `#8E8E87` | 辅助说明、非本月日期数字与占位符 |
| `--accent` | `#E1251B` | 强调色（默认瑞士信号红：今日标识、≤2天临期警告） |
| `--accent-ink` | `#FFFFFF` | 强调色底上的文字颜色 |

### 3. 边框、圆角与排版

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `--border-strong` | `#0A0A0A` | 主结构 2px 粗分隔线（顶栏底部、外框） |
| `--border-grid` | `#E2E2DC` | 日历主网格 1px 发丝线（通过 `.cal-grid` 的背景与 `gap` 实现） |
| `--radius` | `0px` | 全局圆角半径（默认 `0px` 瑞士直角；可改为 `6px` / `10px`） |
| `--font-sans` | `"Helvetica Neue", "Inter", "PingFang SC", ...` | 全局无衬线主字体栈 |
| `--font-mono` | `"SFMono-Regular", "JetBrains Mono", ...` | 等宽字体（用于代码编辑器、日期/数字覆写） |
| `--cell-min-height` | `132px` | 单个日期格的最小高度（紧凑模式可改为 `96px`） |
| `--today-bar-height` | `3px` | 今日日期格顶部强调色色条厚度 |

### 4. 续费条目票据（Chip）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `--chip-bg` | `#FFFFFF` | 普通服务器续费卡片背景 |
| `--chip-border` | `#DADAD3` | 普通服务器续费卡片边框 |
| `--chip-hover` | `#F2F2EC` | 鼠标悬停续费卡片时的背景 |
| `--chip-urgent-bg` | `#FFF2F1` | 即将到期 / 已过期卡片背景 |
| `--chip-urgent-border` | `#E1251B` | 即将到期 / 已过期卡片边框 |

> **内置行内动态变量**：
> - 每个 `.renewal-chip` 上都自带 `style="--cal-color: <日历色>"`，可用于自由控制左侧色条、边框或阴影色。
> - 每个 `.cal-tab` 上都自带 `style="--tab-color: <日历色>"`，可用于定制选中标签的高亮色。

---

## 三、页面 DOM 结构与完整选择器参考

### 结构示意

```text
body
└── .app-shell (编辑 CSS 时附加 .is-css-studio-open)
    ├── header.cal-header                  顶部标题栏
    │   ├── .cal-masthead-left
    │   │   ├── .cal-month-num             巨型等宽月份数字（如 12）
    │   │   └── .cal-month-meta
    │   │       ├── .cal-eyebrow           英文副标 (SERVER RENEWAL CALENDAR)
    │   │       └── .cal-year-row
    │   │           ├── .cal-year-label    年份 / 中文月份（如 2026 / 十二月）
    │   │           └── .cal-nav           上月 / 今天 / 下月 按钮组
    │   └── .cal-actions                   添加服务器 / 统计 / TG 提醒 / 自定义 CSS / 锁定
    │
    ├── section.cal-subbar                 多日历切换与内联 KPI 带
    │   ├── .cal-tabs-wrap
    │   │   ├── .cal-tabs > .cal-tab       每个日历标签（当前选中为 .cal-tab--active）
    │   │   └── .cal-tab-add               + 新建日历按钮
    │   └── .kpi-bar                       右侧 KPI 条（月均 / 本月 / 年化 / 即将到期）
    │       └── .kpi-item                  单个指标（首项 .kpi-item--primary；告警 .kpi-item--alert.is-urgent）
    │
    ├── main.cal-canvas                    日历主体
    │   ├── .cal-weekdays > .cal-weekday   周一~周日表头（周末为 .cal-weekday--weekend）
    │   ├── .cal-grid                      7 列网格容器（PC 端）
    │   │   └── .cal-cell                  单个日期格（带 data-date="YYYY-MM-DD"）
    │   │       ├── .cal-cell-head         日期数字 .cal-day-num / .cal-today-tag / 当日合计 .cal-day-total / + 按钮
    │   │       └── .cal-cell-events
    │   │           ├── .renewal-chip      单台服务器续费票据（带 data-server-id & --cal-color）
    │   │           │   ├── .chip-top      .chip-name + .chip-price
    │   │           │   └── .chip-bottom   .chip-provider + .chip-badges
    │   │           └── .cal-more-btn      超过 3 台时的 "+N 更多" 按钮
    │   └── .cal-agenda                    移动端（<768px）列表议程视图
    │
    └── footer.cal-footer                  底部图例（.cal-legend）与快捷键提示（.cal-shortcuts）
```

### 高频选择器速查表

| 区域 | 选择器 | 常见用途 |
| --- | --- | --- |
| 外层容器 | `.app-shell` | 调整最大宽度、居中、页面左右内边距或添加背景图 |
| 顶栏 | `.cal-header`, `.cal-month-num`, `.cal-year-label`, `.cal-eyebrow` | 制作黑底反白海报顶栏、放大/换衬线月份字号 |
| 多日历标签 | `.cal-tabs`, `.cal-tab`, `.cal-tab--active`, `.cal-tab-swatch`, `.cal-tab-count` | 修改标签圆角、胶囊样式、激活下划线或色块 |
| 消费指标 | `.kpi-bar`, `.kpi-item`, `.kpi-item--primary`, `.kpi-value`, `.kpi-label`, `.kpi-item--alert.is-urgent` | 突出月均消费字号、修改临期告警色 |
| 日历网格 | `.cal-weekdays`, `.cal-weekday--weekend`, `.cal-grid` | 调整网格线粗细（`gap`）、增加外边框或圆角 |
| 日期单元格 | `.cal-cell`, `.cal-cell--today`, `.cal-cell--outside`, `.cal-cell--weekend`, `.cal-cell--has-events` | 区分周末底色、突出有续费的日期格、定制今日高亮 |
| 日期格细节 | `.cal-day-num`, `.cal-today-tag`, `.cal-day-total`, `.cal-cell-add`, `.cal-more-btn` | 定制日期数字角标、当日汇总金额样式 |
| 续费票据 | `.renewal-chip`, `.chip-name`, `.chip-price`, `.chip-provider` | 调整卡片内边距、圆角、阴影、字体与左边框宽度 |
| 票据状态 | `.renewal-chip--urgent`, `.renewal-chip--overdue`, `.renewal-chip--projected`, `.renewal-chip--paused` | 分别控制 2 天内临期、已过期、未来周期推算、已暂停条目 |
| 票据角标 | `.chip-badge--urgent`, `.chip-badge--projected`, `.chip-badge--paused` | 定制「今日 / 2天内 / 预计 / 暂停」小徽章配色 |
| 按钮体系 | `.btn`, `.btn-primary`, `.btn-outline`, `.btn-ghost`, `.btn-accent` | 统一修改按钮圆角、底色与悬停动效 |
| 抽屉与弹窗 | `.drawer`, `.modal-panel`, `.auth-overlay`, `.auth-card` | 同步美化侧边抽屉、编辑弹窗与密码锁屏界面 |
| 精准定位 | `.cal-cell[data-date="2026-12-25"]`, `.cal-tab[data-calendar-id="cal_prod"]` | 按具体日期或特定日历 ID 做精细化样式 |

---

## 四、实用主题范例（可直接复制粘贴）

### 范例 1：暖纸书刊编辑风（Editorial Warm Paper）

温润米白纸张底色 + 衬线月份排版 + 复古陶红强调色，适合长时间柔和阅读：

```css
/* 暖纸书刊编辑风 */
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

.cal-cell--weekend:not(.cal-cell--outside) {
  background: #F7F2E8;
}
```

---

### 范例 2：柔和圆角卡片风（Soft Minimal Rounded）

将默认锐利直角切换为柔和圆角，并为续费卡片与网格增加轻微留白与层次感：

```css
/* 柔和圆角卡片风 */
:root {
  --bg-page: #F5F6F8;
  --bg-surface: #FFFFFF;
  --bg-outside: #F9FAFB;
  --bg-header: #FFFFFF;
  --ink-primary: #111827;
  --ink-secondary: #4B5563;
  --ink-muted: #9CA3AF;
  --accent: #2563EB;
  --border-strong: #E5E7EB;
  --border-grid: #E5E7EB;
  --radius: 10px;
  --chip-bg: #F9FAFB;
  --chip-border: #E5E7EB;
  --chip-hover: #EFF6FF;
  --chip-urgent-bg: #FEF2F2;
  --chip-urgent-border: #EF4444;
}

.cal-header {
  border-bottom-width: 1px;
}

.cal-grid {
  border: 1px solid var(--border-grid);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: 0 4px 20px rgba(17, 24, 39, 0.04);
}

.renewal-chip {
  border-radius: 6px;
  border-left-width: 3px;
}

.btn {
  border-radius: 8px;
}
```

---

### 范例 3：紧凑高密度排布（适合 30+ 台服务器）

缩小日期格高度、内边距与票据字号，在一屏内容纳更多到期条目：

```css
/* 紧凑高密度视图 */
:root {
  --cell-min-height: 98px;
}

.app-shell {
  padding: 0 14px 18px;
}

.cal-header {
  padding: 12px 0 10px;
}

.cal-month-num {
  font-size: 2.8rem;
}

.cal-cell {
  padding: 6px;
}

.renewal-chip {
  padding: 4px 6px;
  font-size: 11px;
}

.chip-bottom {
  display: none; /* 隐藏第二行服务商/徽章，只保留名称与价格 */
}
```

---

### 范例 4：引入自定义网页字体（Google Fonts）

> 注意：`@import` 规则必须写在 CSS 代码的**最顶部**才会生效。

```css
@import url("https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=JetBrains+Mono:wght@500;700&display=swap");

:root {
  --font-sans: "Space Grotesk", "PingFang SC", "Noto Sans SC", sans-serif;
  --font-mono: "JetBrains Mono", monospace;
}

.cal-month-num,
.kpi-value,
.chip-price,
.cal-day-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
```

---

### 范例 5：半透明背景图风格（壁纸 + 磨砂日历）

```css
/* 半透明背景图 + 磨砂质感 */
:root {
  --bg-page: transparent;
  --bg-surface: rgba(255, 255, 255, 0.84);
  --bg-outside: rgba(247, 247, 245, 0.68);
  --bg-header: rgba(255, 255, 255, 0.88);
  --chip-bg: rgba(255, 255, 255, 0.94);
}

body {
  background:
    linear-gradient(rgba(255, 255, 255, 0.35), rgba(255, 255, 255, 0.35)),
    url("https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=1920&q=80")
      center / cover fixed no-repeat;
}

.cal-header,
.cal-subbar,
.cal-canvas {
  backdrop-filter: blur(8px);
}
```

---

### 范例 6：单日历专属警示风（配合「当前日历专属 CSS」）

切换到某一个重要日历（例如「生产集群」）后，在自定义 CSS 编辑器顶部切到 **「当前日历专属 CSS」**，粘贴下方代码即可让该日历拥有专属红色顶边警示，切回其他日历时自动恢复默认外观：

```css
/* 仅在当前选中的日历表生效 */
.cal-header {
  border-top: 4px solid #E1251B;
  padding-top: 16px;
}

.cal-eyebrow::after {
  content: " · PRODUCTION CRITICAL";
  color: #E1251B;
  font-weight: 700;
}

.cal-cell--has-events:not(.cal-cell--outside) {
  background: #FFFCFB;
}
```

---

## 五、编写与排错建议

1. **网格线如何变粗或隐藏？**
   `.cal-grid` 采用 CSS Grid `gap: 1px` 搭配 `background: var(--border-grid)` 绘制 1px 细线。想改粗细请改 `.cal-grid { gap: 2px; }`；想改颜色请改 `--border-grid`。
2. **暗色主题注意事项**
   覆写深色 `--bg-page` / `--bg-surface` 时，建议同时检查 `--chip-hover`、`--chip-urgent-bg`、`.inline-feedback--ok` 的对比度，可参考内置预设 **「暗夜极简终端」** 的写法（选中预设后其完整源码会直接显示在编辑器中供二次修改）。
3. **选择器不生效怎么办？**
   - 检查是否被更具体的选择器（如 `.cal-cell--today .cal-day-num`）覆盖，适当提高选择器权重。
   - 若正在查看某个具体日历，确认是否同时填写了「当前日历专属 CSS」覆盖了全局样式。
4. **改乱了如何一键还原？**
   打开右侧「自定义 CSS」，点击左下角 **「恢复默认」** 再点 **「保存样式」** 即可立刻恢复纯白瑞士国际主义默认风格。
