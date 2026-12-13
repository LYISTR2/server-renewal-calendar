#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Server Renewal Calendar — One-Click Linux Server Docker Deploy Script
# Repo: https://github.com/LYISTR2/server-renewal-calendar
#
# Quick start:
#   curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | bash
#
# Non-interactive custom options:
#   curl -fsSL https://raw.githubusercontent.com/LYISTR2/server-renewal-calendar/main/scripts/docker-install.sh | \
#     PORT=3847 APP_PASSWORD="your-password" INSTALL_DIR=/opt/server-renewal-calendar bash
# ==============================================================================

REPO_SLUG="${REPO_SLUG:-LYISTR2/server-renewal-calendar}"
BRANCH="${BRANCH:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/server-renewal-calendar}"
DEFAULT_PORT="3847"
DEFAULT_TZ="Asia/Shanghai"
NON_INTERACTIVE="${NON_INTERACTIVE:-0}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BOLD='\033[1m'
NC='\033[0m'

info()  { printf "${BOLD}[INFO]${NC} %s\n" "$*"; }
ok()    { printf "${GREEN}[ OK ]${NC} %s\n" "$*"; }
warn()  { printf "${YELLOW}[WARN]${NC} %s\n" "$*"; }
error() { printf "${RED}[ERR ]${NC} %s\n" "$*" >&2; exit 1; }

can_prompt() {
  [ "$NON_INTERACTIVE" != "1" ] && [ -r /dev/tty ] && [ -w /dev/tty ]
}

prompt_value() {
  local prompt_text="$1"
  local default_val="$2"
  local input=""
  if can_prompt; then
    printf "%s [%s]: " "$prompt_text" "$default_val" > /dev/tty
    IFS= read -r input < /dev/tty || true
  fi
  if [ -n "$input" ]; then
    printf "%s" "$input"
  else
    printf "%s" "$default_val"
  fi
}

prompt_secret() {
  local prompt_text="$1"
  local input=""
  if can_prompt; then
    printf "%s: " "$prompt_text" > /dev/tty
    IFS= read -r -s input < /dev/tty || true
    printf "\n" > /dev/tty
  fi
  printf "%s" "$input"
}

check_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    warn "未检测到 Docker。"
    if can_prompt; then
      printf "是否使用官方脚本自动安装 Docker (curl -fsSL https://get.docker.com | sh)? [y/N]: " > /dev/tty
      local ans=""
      IFS= read -r ans < /dev/tty || true
      case "$ans" in
        [yY]|[yY][eE][sS])
          info "正在安装 Docker..."
          curl -fsSL https://get.docker.com | sh
          if command -v systemctl >/dev/null 2>&1; then
            systemctl enable --now docker || true
          fi
          ;;
        *)
          error "请先安装 Docker 后重试：curl -fsSL https://get.docker.com | sh"
          ;;
      esac
    else
      error "未检测到 Docker，请先安装：curl -fsSL https://get.docker.com | sh"
    fi
  fi

  if ! docker info >/dev/null 2>&1; then
    error "Docker 守护进程未运行或当前用户无权限。请先启动 Docker (systemctl start docker) 或使用 sudo 运行。"
  fi
}

detect_compose() {
  if docker compose version >/dev/null 2>&1; then
    echo "docker compose"
  elif command -v docker-compose >/dev/null 2>&1; then
    echo "docker-compose"
  else
    echo ""
  fi
}

fetch_source() {
  local repo_url="https://github.com/${REPO_SLUG}.git"
  local tar_url="https://github.com/${REPO_SLUG}/archive/refs/heads/${BRANCH}.tar.gz"

  if [ -d "$INSTALL_DIR/.git" ] && command -v git >/dev/null 2>&1; then
    info "检测到已有仓库，正在拉取最新代码 ($BRANCH)..."
    git -C "$INSTALL_DIR" fetch origin "$BRANCH"
    git -C "$INSTALL_DIR" checkout "$BRANCH"
    git -C "$INSTALL_DIR" pull --ff-only origin "$BRANCH"
    return
  fi

  mkdir -p "$INSTALL_DIR"

  if command -v git >/dev/null 2>&1 && [ -z "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    info "正在克隆仓库 ${repo_url} -> ${INSTALL_DIR}..."
    git clone --depth 1 --branch "$BRANCH" "$repo_url" "$INSTALL_DIR"
    return
  fi

  info "正在下载源码压缩包 ${tar_url}..."
  local tmp_dir
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' RETURN
  curl -fsSL "$tar_url" -o "$tmp_dir/src.tar.gz"
  tar -xzf "$tmp_dir/src.tar.gz" -C "$tmp_dir"
  local extracted
  extracted="$(find "$tmp_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -n "$extracted" ] || error "解压源码失败。"

  # Copy application files while preserving existing data/ and .env
  for item in Dockerfile docker-compose.yml .dockerignore package.json src public migrations wrangler.jsonc .env.example .dev.vars.example README.md LICENSE scripts; do
    if [ -e "$extracted/$item" ]; then
      rm -rf "${INSTALL_DIR:?}/$item"
      cp -a "$extracted/$item" "$INSTALL_DIR/$item"
    fi
  done
}

configure_env() {
  local env_file="$INSTALL_DIR/.env"
  mkdir -p "$INSTALL_DIR/data"

  if [ -f "$env_file" ]; then
    info "检测到已有配置文件 ${env_file}，将保留原配置（如需修改请编辑该文件后重启）。"
    # Read PORT from existing .env for healthcheck display
    if [ -z "${PORT:-}" ]; then
      PORT="$(grep -E '^PORT=' "$env_file" | tail -n 1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" || true)"
    fi
    PORT="${PORT:-$DEFAULT_PORT}"
    return
  fi

  if [ -z "${PORT:-}" ]; then
    PORT="$(prompt_value "请输入监听端口" "$DEFAULT_PORT")"
  fi
  if ! printf '%s' "$PORT" | grep -Eq '^[0-9]+$' || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
    error "无效端口号: $PORT"
  fi

  if [ -z "${TZ:-}" ]; then
    TZ="$(prompt_value "请输入时区" "$DEFAULT_TZ")"
  fi

  if [ "${APP_PASSWORD+x}" != "x" ]; then
    APP_PASSWORD="$(prompt_secret "可选：设置访问密码（留空则免密直接访问，输入不回显）")"
  fi

  cat > "$env_file" <<EOF
# Server Renewal Calendar Docker Environment
HOST=0.0.0.0
PORT=${PORT}
DB_PATH=/app/data/renewals.db
TZ=${TZ}
APP_PASSWORD=${APP_PASSWORD:-}
TG_BOT_TOKEN=${TG_BOT_TOKEN:-}
TG_CHAT_ID=${TG_CHAT_ID:-}
TG_API_BASE=${TG_API_BASE:-}
CRON_SECRET=${CRON_SECRET:-}
EOF
  chmod 600 "$env_file"
  ok "已生成配置文件：${env_file}"
}

start_container() {
  local compose_cmd
  compose_cmd="$(detect_compose)"

  cd "$INSTALL_DIR"
  if [ -n "$compose_cmd" ]; then
    info "正在构建并启动 Docker 容器 (${compose_cmd})..."
    $compose_cmd up -d --build
  else
    warn "未检测到 docker compose，使用 docker build + docker run 启动..."
    docker build -t server-renewal-calendar:latest .
    docker rm -f server-renewal-calendar >/dev/null 2>&1 || true
    docker run -d \
      --name server-renewal-calendar \
      --restart unless-stopped \
      --env-file "$INSTALL_DIR/.env" \
      -p "${PORT}:${PORT}" \
      -v "$INSTALL_DIR/data:/app/data" \
      server-renewal-calendar:latest
  fi
}

wait_healthy() {
  info "正在等待服务就绪 (http://127.0.0.1:${PORT}/api/health)..."
  local i=0
  while [ "$i" -lt 30 ]; do
    if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      ok "服务健康检查通过！"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  warn "30 秒内未收到健康检查响应，请查看容器日志：docker logs server-renewal-calendar"
}

detect_public_ip() {
  curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null \
    || curl -fsS --max-time 3 https://ifconfig.me 2>/dev/null \
    || hostname -I 2>/dev/null | awk '{print $1}' \
    || echo "YOUR_SERVER_IP"
}

main() {
  printf "\n${BOLD}=== 服务器续费日历 · Docker 一键部署 ===${NC}\n\n"
  check_docker
  fetch_source
  configure_env
  start_container
  wait_healthy

  local pub_ip
  pub_ip="$(detect_public_ip)"

  printf "\n${GREEN}${BOLD}部署完成！${NC}\n"
  printf "  本地访问 : http://127.0.0.1:%s\n" "$PORT"
  printf "  公网访问 : http://%s:%s\n" "$pub_ip" "$PORT"
  printf "  安装目录 : %s\n" "$INSTALL_DIR"
  printf "  数据目录 : %s/data/renewals.db\n\n" "$INSTALL_DIR"
  printf "${BOLD}常用管理命令：${NC}\n"
  printf "  查看日志 : cd %s && docker compose logs -f\n" "$INSTALL_DIR"
  printf "  重启服务 : cd %s && docker compose restart\n" "$INSTALL_DIR"
  printf "  更新版本 : curl -fsSL https://raw.githubusercontent.com/%s/%s/scripts/docker-install.sh | NON_INTERACTIVE=1 bash\n" "$REPO_SLUG" "$BRANCH"
  printf "  停止卸载 : cd %s && docker compose down\n\n" "$INSTALL_DIR"
  printf "${YELLOW}提示：${NC}如无法从公网访问，请在云服务器安全组/防火墙放行 TCP %s 端口，或使用 Nginx / Caddy 反向代理绑定 HTTPS 域名。\n\n" "$PORT"
}

main "$@"
