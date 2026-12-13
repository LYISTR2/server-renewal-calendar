# 服务器续费日历 · Server Renewal Calendar

一个**以日历本身为主界面**、同时支持 **Cloudflare Workers（免费版 + D1）一键部署** 与 **本地 Node.js / Docker 零依赖自托管** 的轻量级服务器续费管理与提醒工具。默认采用**白色瑞士国际主义（Swiss International Typographic Style）**网格排版，内置实时自定义 CSS 样式工坊，并支持提前 2 天通过 Telegram Bot 自动发送续费提醒。

---

## 快速一键部署

### 方式一：Cloudflare Workers 一键部署（推荐 · 免费版可用）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LYISTR2/server-renewal-calendar)

点击上方按钮后，Cloudflare 会自动完成以下全部流程：

1. **免费计划友好**：基于 Cloudflare Workers Free Plan + D1 + Static Assets + Cron Triggers，个人日常使用零费用。
2. **自动创建并初始化 D1 数据库**：`wrangler.jsonc` 故意省略 `database_id`，点击 Deploy 按钮时 Cloudflare 会自动创建 `server-renewal-calendar-db` 并运行 `migrations/0001_init.sql`（Worker 启动时还具备幂等 `ensureInitialized()` 兜底初始化，绝不因建表遗漏报错）。
3. **托管前端静态资源与 API**：自动部署 `./public` 下的瑞士极简日历前端，并将 `/api/*` 路由至 Worker。
4. **自动开启 15 分钟定时检查（Cron Triggers）**：按 `*/15 * * * *` 自动唤醒 Worker 检查到期服务器并每 24 小时自动同步免费实时汇率，严格遵循你在网页中设置的**每日检查时间与时区**，提前 2 天通过 Telegram Bot 发送提醒，并借助 D1 唯一索引防重复。
5. **管理员密码与双访问模式保护（开箱防篡改）**：
   - **网页端首次访问强制设密（免配环境变量）**：首次打开部署好的网页时，系统会强制要求初始化管理员密码（基于 Web Crypto PBKDF2-SHA256 10 万次迭代加盐哈希存储于 D1 / SQLite，并签发 `HttpOnly` HMAC 会话 Cookie）。
   - **双模式随时切换**：登录后可在顶部 **「安全」** 面板一键切换 **「全站私密锁屏」**（未验证密码禁止查看任何内容）或 **「访客只读浏览 · 管理员登录可编辑」**（访客可看排期与消费统计，后端自动脱敏 IP、备注、续费链接与 TG 配置，拦截一切未授权增删改），并支持网页在线改密。
   - **环境变量密码覆盖（可选）**：若在 Cloudflare Secret 或 `.env` 中配置了 `APP_PASSWORD`，则优先以 `APP_PASSWORD` 作为主管理员密码（也适合忘记网页密码时应急重置）。
   - **企业级零信任（Cloudflare Access）**：也可在 Cloudflare Zero Trust 中为绑定域名叠加 Access 策略保护。

---

### 方式二：Linux 服务器 Docker 一键部署脚本

在任意安装了（或允许自动安装）Docker 的 Linux 服务器上执行一行命令即可完成拉取代码、交互式配置端口/密码、构建镜像并后台启动（数据自动持久化至 `/opt/server-renewal-calendar/data/renewals.db`）：

```bash
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | bash
```

**无交互自定义参数部署 / 升级示例**：

```bash
# 指定端口与访问密码（免交互直接部署）
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | \
  NON_INTERACTIVE=1 PORT=3847 APP_PASSWORD="your-strong-password" INSTALL_DIR=/opt/server-renewal-calendar bash

# 一键拉取最新代码并重建更新（自动保留原有 .env 配置与 SQLite 数据）
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | \
  NON_INTERACTIVE=1 bash
```

**常用容器管理命令**：

```bash
cd /opt/server-renewal-calendar
docker compose logs -f      # 查看运行日志
docker compose restart      # 重启服务
docker compose down         # 停止并移除容器（数据保留在 ./data）
```

---

### 通过 Wrangler CLI 或 GitHub Actions 部署 Cloudflare Workers

```bash
# 1. 安装 Wrangler 开发依赖（仅 Cloudflare CLI 需要；纯 Node 本地运行零依赖）
npm install

# 2. 本地模拟 Cloudflare Workers + D1 运行
cp .dev.vars.example .dev.vars   # 可选：取消注释设置本地测试密钥
npm run cf:migrate:local
npm run cf:dev

# 3. 推送迁移并部署到线上 Cloudflare Workers
npm run deploy

# 4. 可选：为线上 Worker 设置访问密码或 Telegram 兜底环境变量
npx wrangler secret put APP_PASSWORD
npx wrangler secret put CRON_SECRET

# 5. 查看实时结构化日志
npm run cf:tail
```

> **GitHub Actions 部署**：本仓库已内置 [.github/workflows/ci.yml](.github/workflows/ci.yml)（每次 push/PR 自动语法检查与测试）和 [.github/workflows/deploy-cloudflare.yml](.github/workflows/deploy-cloudflare.yml)。在 GitHub 仓库 Settings → Secrets 中配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 后，可在 Actions 中手动触发或推送 `v*` 标签自动部署。

---

## 核心功能特性

- **多日历表管理**：支持创建多个独立日历（如「生产集群」「个人与节点」「域名与云服务」），自定义标识色与描述，一键在「全部日历」与单个日历视图之间切换；删除日历自动级联清理其下条目。
- **自定义续费时间、金额与周期**：
  - 支持月付、季付、半年付、年付、两年付、三年付，以及**自定义间隔天数 / 自定义间隔月数**。
  - 月末日期智能钳位（例如 `1月31日` 月付自动顺延至 `2月28日` / 闰年 `2月29日`）。
  - 日历网格同时展示**当前精确到期日**与**未来周期预测（虚线标记）**，支持一键「标记已续费 (+1 周期)」。
- **月均消费与 12 个月现金流预测**：
  - 顶部内联瑞士 KPI 条实时呈现**月均消费、本月应付、年化预估、即将到期数量**。
  - 支持多币种（CNY / USD / EUR / HKD / GBP / JPY）汇率自定义、基准币种一键切换与**免 API Key 免费实时汇率自动同步**（主源 `open.er-api.com` + 欧洲央行 `api.frankfurter.dev` 自动回退，支持每 24 小时 Cron / 本地定时器自动更新及抽屉内一键手动刷新），自动折算月均成本与各日历占比，并生成未来 12 个月现金流柱状预测。
- **提前 2 天 Telegram Bot 自动提醒**：
  - 默认提前 2 天检查到期服务器（支持按单台服务器覆盖提前天数或单独关闭提醒）。
  - 支持补发窗口（Catch-up Window）与 SQLite / D1 唯一索引防重复机制，同一续费周期不会重复轰炸。
  - 云端由 Cloudflare Cron Triggers 驱动，本地自托管由内置后台定时器、CLI 脚本或 HTTP Cron 端点驱动。
- **白色瑞士国际主义默认风格 + 实时自定义 CSS 编辑器**：
  - 默认极简白底、1px 建筑网格线、高对比碳黑排版与瑞士朱红（`#E1251B`）提醒色。
  - 内置 4 套预设主题（白色瑞士国际主义、瑞士海报 · 粗黑构成、建筑蓝图网格、暗夜极简终端）。
  - 支持**全局 CSS** 与**单日历专属 CSS** 实时编辑预览，支持 `.css` 文件导入导出与样式持久化。
- **纯净空部署与数据备份**：首次部署默认保持空白日历（零预置垃圾数据），支持 `APP_PASSWORD` 锁屏保护、JSON 全量导出、合并/覆盖导入，以及一键清空全部数据。

---

## 本地 Node.js / Docker 自托管

### 环境要求

- **Node.js >= 22.5**（推荐 Node.js 22.13+ / 24+ / 26，使用内置 `node:sqlite`，**无需 `npm install`**）

### 1. 本地直接运行

```bash
git clone https://github.com/LYISTR2/server-renewal-calendar.git
cd server-renewal-calendar

# 可选：复制环境变量模板
cp .env.example .env

# 启动服务（默认监听 http://0.0.0.0:3847）
node src/server.js
```

开发模式热重载与自动化测试：

```bash
npm run dev
npm test
```

### 2. 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 本地 Node 模式 HTTP 监听地址 |
| `PORT` | `3847` | 本地 Node 模式 HTTP 监听端口 |
| `DB_PATH` | `./data/renewals.db` | 本地 Node 模式 SQLite 数据库文件路径 |
| `APP_PASSWORD` | _(空)_ | 可选，设置后启用瑞士风访问密码锁屏（支持 Node 与 Cloudflare Workers） |
| `TG_BOT_TOKEN` | _(空)_ | 可选，Telegram Bot Token 环境变量兜底 |
| `TG_CHAT_ID` | _(空)_ | 可选，Telegram Chat ID 环境变量兜底 |
| `TG_API_BASE` | `https://api.telegram.org` | 可选，Telegram Bot API 反代地址 |
| `CRON_SECRET` | _(空)_ | 可选，调用 `POST /api/cron/check-reminders` 时的鉴权密钥 |

> 提示：通过网页端「TG 提醒」抽屉保存的配置会持久化在 SQLite / D1 数据库中，且接口层自动对 Bot Token 进行脱敏（绝不回传明文）。

### 3. 手动 Docker / Docker Compose 部署

```bash
git clone https://github.com/LYISTR2/server-renewal-calendar.git
cd server-renewal-calendar
cp .env.example .env   # 可选：修改 PORT 或设置 APP_PASSWORD

# 推荐：使用 Docker Compose 一键构建并后台运行
docker compose up -d --build
```

或使用原生 `docker run`：

```bash
# 构建镜像
docker build -t server-renewal-calendar .

# 运行容器并挂载 SQLite 数据卷
docker run -d \
  --name server-renewal-calendar \
  --restart unless-stopped \
  -p 3847:3847 \
  -v $(pwd)/data:/app/data \
  -e TZ=Asia/Shanghai \
  server-renewal-calendar
```

### 4. 使用 systemd / Cron 配合独立检查脚本

本地模式启动后已默认开启内置提醒调度器；若希望由系统计划任务独立触发，可使用 `src/cli-check-reminders.js`：

```bash
# 仅演练预览，不实际发送消息
node src/cli-check-reminders.js --dry-run

# 立即执行到期检查并发送 Telegram 提醒
node src/cli-check-reminders.js

# 强制忽略已发送去重记录重新发送（谨慎使用）
node src/cli-check-reminders.js --force
```

**Crontab 示例**（每天 09:00 执行检查）：

```cron
0 9 * * * cd /opt/server-renewal-calendar && /usr/bin/node src/cli-check-reminders.js >> /var/log/renewal-reminders.log 2>&1
```

**systemd service 示例** (`/etc/systemd/system/renewal-calendar.service`)：

```ini
[Unit]
Description=Server Renewal Calendar
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/server-renewal-calendar
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
Environment=PORT=3847
Environment=DB_PATH=/opt/server-renewal-calendar/data/renewals.db

[Install]
WantedBy=multi-user.target
```

---

## Telegram Bot 绑定指南

### 第一步：通过 `@BotFather` 创建 Bot 并获取 Token

1. 在 Telegram 搜索并打开官方机器人 `@BotFather`。
2. 发送 `/newbot`，按提示输入机器人显示名称与用户名（必须以 `bot` 结尾）。
3. 创建成功后，复制形如 `123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx` 的 **HTTP API Token**。

### 第二步：获取目标 `Chat ID`

- **个人私聊**：先给你的新 Bot 发送任意一条消息（如 `/start`），然后访问：
  `https://api.telegram.org/bot<你的TOKEN>/getUpdates`
  在返回的 JSON 中找到 `message.chat.id`（一串正整数）；也可直接向 `@userinfobot` 发送消息获取你的数字 ID。
- **群组 / 频道**：将 Bot 拉入群组并设为管理员后发送一条消息，同样通过 `getUpdates` 获取负数群组 ID（通常形如 `-100xxxxxxxxxx`）。

### 第三步：在国内服务器配置 API 反代 (`apiBase`)

若本地部署环境无法直连 `https://api.telegram.org`（注：部署在 Cloudflare Workers 上默认可直接连通，无需反代），可通过 Cloudflare Workers 或 Nginx 搭建反向代理，然后在网页「TG 提醒」抽屉的 **Telegram API 代理地址**（或环境变量 `TG_API_BASE`）中填入你的反代域名（如 `https://tg-proxy.example.com`，无需尾部斜杠），程序会自动请求：

```text
<apiBase>/bot<BotToken>/sendMessage
```

### 第四步：测试发送、预览与防重复机制

1. 在页面右上角点击 **TG 提醒**，填入 Bot Token、Chat ID、提前提醒天数（默认 `2` 天）、每日检查时间与时区（默认 `Asia/Shanghai`），勾选「启用自动提醒」后保存。
2. 点击 **发送测试消息** 验证链路是否通畅；点击 **预览到期名单** 查看当前哪些服务器命中提醒规则。
3. **防重复机制**：每条成功发送的提醒都会以 `(server_id, target_renewal_date, remind_days_before)` 唯一索引记录在 `notification_logs` 表中。
   - 开启 **补发窗口 (`catchUpWindow`)** 后，若错过精确第 2 天（例如服务短时离线），在第 1 天或当天仍会自动补发，但同一续费周期只会成功发送一次。
   - 当你在日历中点击「标记已续费 (+1 周期)」后，服务器的 `next_renewal_date` 推进到下一周期，到期前 2 天将再次触发新一轮提醒。

---

## 自定义 CSS 主题编写说明

点击页面右上角 **「自定义 CSS」** 可打开右侧极简实时样式工坊，内置：
- **4 套精选预设**（白色瑞士国际主义 / 瑞士海报 · 粗黑构成 / 建筑蓝图网格 / 暗夜极简终端）
- **一键「插入示例模板」**（自动填充带完整中文注释的变量与选择器示例，改色即实时预览）
- **一键「复制 AI 生成提示词」**（内置规范、全部变量、稳定选择器与禁区名单，贴给任意 AI 描述风格即可直接产出不翻车的主题代码）
- 支持 `.css` 导入/导出分享与「写法说明 ↗」直达文档

> 👉 **完整说明、禁止覆盖清单、常用片段库与 AI 生成提示词**：[《自定义 CSS 文档》(`docs/CUSTOM_CSS.md`)](docs/CUSTOM_CSS.md)（可直接将该文档网址发给联网 AI 帮你写主题！）

### 样式加载优先级

```text
默认瑞士白 (swiss-default.css)  →  自定义 CSS (#user-global-css)
```

### 核心 CSS 变量 (`:root`)

| 变量名 | 默认值（瑞士白） | 作用说明 |
| --- | --- | --- |
| `--bg-page` | `#FFFFFF` | 页面整体画布背景 |
| `--bg-surface` | `#FFFFFF` | 日历单元格、弹窗与抽屉主表面背景 |
| `--bg-outside` | `#F7F7F5` | 非本月日期格与辅助底纹背景 |
| `--bg-header` | `#F7F7F5` | 副栏与表头辅助背景 |
| `--ink-primary` | `#0A0A0A` | 主文字与高对比数字（碳黑） |
| `--ink-secondary` | `#555550` | 次级文字与标签说明 |
| `--ink-muted` | `#8E8E87` | 弱化辅助文字与周末/非本月数字 |
| `--accent` | `#E1251B` | 强调色（瑞士信号朱红：今日、≤2天紧急预警） |
| `--accent-ink` | `#FFFFFF` | 强调色背景上的前景色 |
| `--border-strong` | `#0A0A0A` | 主结构粗分隔线（2px） |
| `--border-grid` | `#E2E2DC` | 日历网格 1px 建筑细线 |
| `--radius` | `0px` | 统一圆角半径（默认 0px 锐利直角） |
| `--font-sans` | `"Helvetica Neue", "Inter", "PingFang SC", ...` | 主无衬线字体栈 |
| `--font-mono` | `"SFMono-Regular", "JetBrains Mono", "Fira Code", Menlo, Consolas, monospace` | 代码编辑器与等宽数据字体 |
| `--cell-min-height` | `132px` | 单个日历日期格的最小高度 |
| `--chip-bg` | `#FFFFFF` | 服务器续费条目背景 |
| `--chip-border` | `#DADAD3` | 服务器续费条目边框 |
| `--chip-hover` | `#F2F2EC` | 服务器续费条目悬停背景 |
| `--chip-urgent-bg` | `#FFF2F1` | 即将到期 / 已过期条目背景 |
| `--chip-urgent-border` | `#E1251B` | 即将到期 / 已过期条目边框 |
| `--today-bar-height` | `3px` | 今日日期格顶部强调色指示条高度 |

### 核心语义类名

| 类名 | 说明 |
| --- | --- |
| `.app-shell` | 应用最外层容器 |
| `.cal-header` | 顶部瑞士网格标题栏（大号月份数字 + 操作按钮） |
| `.cal-month-num` | 顶部超大号等宽月份数字 |
| `.cal-subbar` | 日历标签页与内联 KPI 统计条所在的次级栏 |
| `.cal-tabs` / `.cal-tab` | 顶部多日历切换标签组与单个标签 |
| `.kpi-bar` / `.kpi-item` | 右侧内联瑞士 KPI 指标条与单个指标单元 |
| `.cal-weekdays` | 周一至周日（MON–SUN）表头行 |
| `.cal-grid` | 7 列日历主网格容器 |
| `.cal-cell` | 单个日期格 |
| `.cal-cell--today` | 今日所在日期格 |
| `.cal-cell--outside` | 属于上月或下月的补位日期格 |
| `.cal-day-num` | 单元格左上角日期数字 |
| `.renewal-chip` | 日期格内的单条服务器续费票据 |
| `.renewal-chip--urgent` | 处于提前提醒窗口内（默认 ≤2 天）的紧急条目 |
| `.renewal-chip--overdue` | 已超过续费日期的逾期条目 |
| `.renewal-chip--projected` | 未来周期的自动推算条目（默认虚线样式） |

### 自定义 CSS 示例

```css
/* 示例：为日历增加柔和圆角与高对比克莱因蓝主题 */
:root {
  --bg-page: #F4F7FB;
  --bg-outside: #E8EEF7;
  --ink-primary: #0F2557;
  --accent: #0047AB;
  --border-strong: #0047AB;
  --border-grid: #C5D4EC;
  --radius: 4px;
}

.cal-month-num {
  letter-spacing: -0.05em;
}
```

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
