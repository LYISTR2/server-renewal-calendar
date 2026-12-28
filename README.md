# 服务器续费日历 · Server Renewal Calendar

轻量级、以日历本身为主界面的服务器续费管理与到期提醒工具。默认采用**白色瑞士国际主义**网格排版，零运行时外部依赖，支持 **Cloudflare Workers（免费版 + D1）一键部署** 与 **Linux Docker / Node.js 自托管**。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LYISTR2/server-renewal-calendar)

<p align="center">
  <img src="docs/screenshots/calendar-main.png" alt="服务器续费日历主界面（白色瑞士国际主义风格）" width="100%" />
</p>

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/analytics-drawer.png" alt="消费统计、多币种汇率与未来 12 个月现金流预测" width="100%" />
      <br />
      <sub><strong>消费统计与 12 个月现金流预测</strong> · 多日历拆解与实时汇率</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/telegram-drawer.png" alt="Telegram 到期提醒配置与到期名单演练预览" width="100%" />
      <br />
      <sub><strong>Telegram 自动提醒</strong> · 提前天数、反代与到期名单预览</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/css-studio-noir.png" alt="实时自定义 CSS 样式工坊（内置暗夜极简终端实时预览）" width="100%" />
  <br />
  <sub><strong>实时自定义 CSS 样式工坊</strong> · 内置 4 套预设（图示「暗夜极简终端」），支持实时预览与 AI 提示词生成</sub>
</p>

---

## 核心特性

- **极速秒开**：首屏 HTML 直出数据（单次 D1 批处理读取、零首屏 API 往返）、关键资源预加载与抽屉懒加载，翻月与切换日历本地即时渲染。
- **多日历与灵活周期**：支持多日历表色标分类；支持月/季/半年/年/两年/三年及自定义天数/月数，月末日期自动钳位、自动续费顺延、一键标记已续费。
- **多币种统计与现金流预测**：内联 KPI 展示月均消费、本月应付、年化预估与临期告警；支持 CNY / USD / EUR / HKD / GBP / JPY 免费实时汇率每日自动同步，以及未来 12 个月现金流预测。
- **Telegram 自动提醒**：默认提前 2 天推送到期提醒，支持单台提前天数覆盖、补发窗口、自定义反代地址与周期唯一索引防重复。
- **安全与双访问模式**：首次打开网页强制设置管理员密码（PBKDF2-SHA256 哈希 + `HttpOnly` HMAC Cookie），支持随时切换「全站私密锁屏」与「访客只读浏览（自动脱敏 IP/备注/链接/TG）」。
- **实时自定义 CSS 工坊**：内置 4 套主题预设、示例模板、AI 主题生成提示词与 `.css` 导入/导出，所见即所得；同时支持 JSON 全量备份与恢复。

---

## 快速部署

### 1. Cloudflare Workers 一键部署（推荐 · 免费版可用）

点击顶部 **Deploy to Cloudflare** 按钮即可自动完成全套配置：

- 自动创建 D1 数据库 `server-renewal-calendar-db` 并初始化表结构；
- 自动托管前端静态资源与 `/api/*` 边缘接口；
- 自动开启 15 分钟 Cron Triggers（`*/15 * * * *`），按设定时区与时间发送 TG 提醒并每日同步汇率；
- 首次访问页面直接设置管理员密码，无需预先配置环境变量。

<details>
<summary>使用 Wrangler CLI 或 GitHub Actions 部署</summary>

```bash
npm install                            # 仅 Wrangler CLI 需要
cp .dev.vars.example .dev.vars         # 可选：本地测试变量
npm run cf:migrate:local               # 本地初始化 D1
npm run cf:dev                         # 本地模拟 Workers + D1

npm run deploy                         # 迁移并部署到线上
npx wrangler secret put APP_PASSWORD   # 可选：覆盖管理员密码
npx wrangler secret put CRON_SECRET    # 可选：保护 HTTP Cron 接口
```

> **GitHub Actions**：在仓库 Secrets 配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 后，可手动触发 [deploy-cloudflare.yml](.github/workflows/deploy-cloudflare.yml) 或推送 `v*` 标签自动部署。

</details>

### 2. Linux Docker 一键部署

在 Linux 服务器执行一行命令即可完成拉取、配置、构建与后台启动（数据持久化在 `/opt/server-renewal-calendar/data/renewals.db`）：

```bash
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | bash
```

<details>
<summary>无交互部署、升级更新与手动 Docker Compose</summary>

```bash
# 无交互指定端口与密码部署
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | \
  NON_INTERACTIVE=1 PORT=3847 APP_PASSWORD="your-strong-password" bash

# 拉取最新代码并重建更新（保留 .env 与数据库）
curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | \
  NON_INTERACTIVE=1 bash

# 手动 Docker Compose 部署
git clone https://github.com/LYISTR2/server-renewal-calendar.git && cd server-renewal-calendar
cp .env.example .env
docker compose up -d --build
```

常用运维命令（在 `/opt/server-renewal-calendar` 下执行）：`docker compose logs -f` / `docker compose restart` / `docker compose down`。

</details>

### 3. 本地 Node.js 零依赖运行

需要 **Node.js >= 22.5**（使用内置 `node:sqlite`，无需 `npm install`）：

```bash
git clone https://github.com/LYISTR2/server-renewal-calendar.git && cd server-renewal-calendar
node src/server.js    # 默认监听 http://0.0.0.0:3847
```

<details>
<summary>开发模式、测试与独立 CLI 提醒脚本</summary>

```bash
npm run dev                                  # 热重载开发模式
npm test                                     # 运行自动化测试
node src/cli-check-reminders.js --dry-run    # 仅预览到期提醒，不发送
node src/cli-check-reminders.js              # 手动执行一次提醒检查
```

</details>

---

## 环境变量（均可选）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `0.0.0.0` / `3847` | Node.js 监听地址与端口 |
| `DB_PATH` | `./data/renewals.db` | Node.js SQLite 数据库路径 |
| `APP_PASSWORD` | _(空)_ | 环境变量管理员密码（设置后优先覆盖网页密码，可用于应急重置） |
| `ACCESS_MODE` | `private` | 初始未登录访问模式：`private`（锁屏）或 `public_readonly`（访客只读） |
| `TG_BOT_TOKEN` / `TG_CHAT_ID` | _(空)_ | Telegram Bot Token 与 Chat ID 兜底配置（也可直接在网页配置） |
| `TG_API_BASE` | `https://api.telegram.org` | Telegram API 反代地址（国内直连失败时使用） |
| `CRON_SECRET` | _(空)_ | 调用 `POST /api/cron/check-reminders` 时的鉴权密钥 |

---

## Telegram 提醒配置

1. 在 Telegram 搜索 `@BotFather` 发送 `/newbot` 创建机器人并获取 **Bot Token**。
2. 给新机器人发一条消息后，访问 `https://api.telegram.org/bot<TOKEN>/getUpdates`（或向 `@userinfobot` 发消息）获取个人/群组 **Chat ID**（群组通常为 `-100xxxx`）。
3. 点击页面右上角 **「TG 提醒」**，填写 Token、Chat ID、提前天数与每日检查时间并开启；若国内机器无法直连，填写自建反代域名至 **API 代理地址**（Cloudflare Workers 部署可直连）。
4. 点击 **「发送测试消息」** 和 **「预览到期名单」** 确认链路正常。同一续费周期内置唯一索引去重，不会重复轰炸。

---

## 自定义 CSS 主题

点击顶部 **「自定义 CSS」** 可打开右侧实时样式工坊，支持 4 套预设一键切换、示例模板插入、`.css` 导入/导出以及一键复制 **AI 主题生成提示词**。

完整 CSS 变量表、语义选择器清单、禁区说明与片段库请参阅：[docs/CUSTOM_CSS.md](docs/CUSTOM_CSS.md)。

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
