#!/bin/bash
set -Eeuo pipefail

APP_DIR="${OPENCODE_APP_DIR:-/opt/opencode-console}"
ENV_FILE="${OPENCODE_ENV_FILE:-/etc/opencode-console.env}"
AUTH_FILE="${OPENCODE_AUTH_FILE:-/etc/opencode-console-auth.json}"
STATE_DIR="${OPENCODE_STATE_DIR:-/var/lib/opencode-console}"
VAULT_DIR="${OPENCODE_VAULT_DIR:-$STATE_DIR/vault}"
BACKUP_DIR="${OPENCODE_BACKUP_DIR:-/var/backups/opencode-console}"
SOURCE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
MODE="guided"
PANEL_PIN="${OPENCODE_PIN:-}"
PUBLIC_HOST="${PUBLIC_HOST:-}"
PIN_FROM_STDIN=0
SETUP_CODE=""
NODE_REQUIREMENT='20.19+ or 22.12+'

log() { printf '\033[1;32m[OpenCode]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[OpenCode]\033[0m %s\n' "$*" >&2; exit 1; }
trap 'fail "Установка прервана на строке $LINENO"' ERR

[[ "$(id -u)" == 0 ]] || fail "Запусти установщик от root: sudo bash install-vds.sh"
command -v apt-get >/dev/null || fail "Поддерживается Debian/Ubuntu с apt"

usage() {
  printf 'Usage: sudo bash install-vds.sh [--guided|--unattended] [--pin-stdin] [--host HOST]\n'
  printf 'Unattended mode reads OPENCODE_PIN from the environment or a single line from --pin-stdin. PIN is never accepted in argv.\n'
}

[[ -f "$ENV_FILE" ]] && {
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  AUTH_FILE="${OPENCODE_AUTH_FILE:-$AUTH_FILE}"
  STATE_DIR="${OPENCODE_STATE_DIR:-$STATE_DIR}"
  VAULT_DIR="${OPENCODE_VAULT_DIR:-$VAULT_DIR}"
  BACKUP_DIR="${OPENCODE_BACKUP_DIR:-$BACKUP_DIR}"
  PANEL_PIN="${OPENCODE_PIN:-$PANEL_PIN}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --guided) MODE="guided"; shift ;;
    --unattended) MODE="unattended"; shift ;;
    --pin-stdin) PIN_FROM_STDIN=1; shift ;;
    --pin) fail "PIN не должен находиться в argv; используй OPENCODE_PIN или --pin-stdin" ;;
    --host) PUBLIC_HOST="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Неизвестный параметр: $1" ;;
  esac
done

DEFAULT_HOST="127.0.0.1"
PANEL_PIN="${PANEL_PIN:-${OPENCODE_PIN:-}}"
unset OPENCODE_PIN
PUBLIC_HOST="${PUBLIC_HOST:-$DEFAULT_HOST}"

if [[ ! -f "$AUTH_FILE" && "$PIN_FROM_STDIN" == 1 ]]; then
  IFS= read -r PANEL_PIN
fi

backup_existing_state() {
  local stamp backup path
  local -a paths=()
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup="$BACKUP_DIR/opencode-console-preinstall-$stamp.tgz"
  for path in "$APP_DIR" "$ENV_FILE" "$AUTH_FILE" "$STATE_DIR" "$VAULT_DIR" \
    /root/.config/opencode /root/.local/share/opencode /root/.local/state/opencode \
    /etc/systemd/system/opencode-dashboard.service /etc/systemd/system/opencode-terminal.service \
    /etc/systemd/system/opencode-mobile.service; do
    [[ -e "$path" ]] && paths+=("$path")
  done
  ((${#paths[@]})) || return 0
  install -d -m 700 "$BACKUP_DIR"
  tar --ignore-failed-read --warning=no-file-changed --absolute-names -czf "$backup" "${paths[@]}"
  chmod 600 "$backup"
  log "Предыдущие application/auth/vault state сохранены в $backup"
}

backup_existing_state

log "Проверяю и устанавливаю зависимости"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git nodejs npm tmux ttyd unzip zip openssl openssh-client sshpass

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
[[ -x "$NODE_BIN" ]] || fail "Node.js не найден"
"$NODE_BIN" -e '
const [major, minor] = process.versions.node.split(".").map(Number);
process.exit((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major > 22 ? 0 : 1);
' || fail "Требуется Node.js $NODE_REQUIREMENT, найден $("$NODE_BIN" --version)"

if [[ -f "$AUTH_FILE" ]]; then
  "$NODE_BIN" -e '
const fs = require("fs");
const state = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const secret = state.pin || state.setup;
if (state.version !== 1 || !secret || !secret.hash || !secret.salt) process.exit(1);
' "$AUTH_FILE" || fail "Существующий auth state некорректен; backup сохранён, файл не изменён: $AUTH_FILE"
fi

if [[ "$SOURCE_DIR" != "$APP_DIR" ]]; then
  log "Копирую проект в $APP_DIR"
  mkdir -p "$APP_DIR"
  cp -a "$SOURCE_DIR"/. "$APP_DIR"/
fi
cd "$APP_DIR"

DEFAULT_HOST="127.0.0.1"
if [[ -f "$AUTH_FILE" ]]; then
  log "Использую существующий auth state, текущий PIN не перезаписывается"
elif [[ "$MODE" == guided ]]; then
  SETUP_CODE="$(openssl rand -hex 12)"
else
  PANEL_PIN="${PANEL_PIN:-}"
fi

if [[ ! -f "$ENV_FILE" && "$MODE" == guided ]]; then
  read -r -p "Host для reverse proxy [$DEFAULT_HOST]: " entered_host
  PUBLIC_HOST="${entered_host:-$PUBLIC_HOST}"
fi

if [[ ! -f "$AUTH_FILE" && "$MODE" == unattended ]]; then
  [[ -n "${PANEL_PIN:-}" ]] || fail "Для нового auth state задай OPENCODE_PIN, --pin-stdin или используй guided mode"
  [[ "$PANEL_PIN" =~ ^[0-9]{4,32}$ ]] || fail "PIN должен содержать только 4-32 цифры"
fi
[[ -n "$PUBLIC_HOST" && "$PUBLIC_HOST" != *$'\n'* ]] || fail "Некорректный host"

install -d -m 700 "$STATE_DIR" "$VAULT_DIR"

if [[ ! -f "$ENV_FILE" ]]; then
  umask 077
  cat > "$ENV_FILE" <<EOF
PUBLIC_HOST=$PUBLIC_HOST
PORT=8082
TERMINAL_PORT=8081
MOBILE_PORT=8083
TERMINAL_URL=/terminal/
MOBILE_URL=/mobile/
OPENCODE_AUTH_FILE=$AUTH_FILE
OPENCODE_STATE_DIR=$STATE_DIR
OPENCODE_VAULT_DIR=$VAULT_DIR
OPENCODE_VAULT_KEY_FILE=$VAULT_DIR/vault.key
EOF
  chmod 600 "$ENV_FILE"
  log "Конфигурация сохранена в $ENV_FILE"
else
  chmod 600 "$ENV_FILE"
fi

if [[ ! -f "$AUTH_FILE" && "$MODE" == unattended ]]; then
  log "Создаю scrypt PIN hash (plaintext PIN в env не сохраняется)"
  printf '%s\n' "$PANEL_PIN" | OPENCODE_AUTH_FILE="$AUTH_FILE" "$NODE_BIN" -e '
let value = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { value += chunk; });
process.stdin.on("end", () => {
  try {
    const initialized = require(process.argv[1]).initPin(value.trim());
    if (!initialized) throw new Error("auth state already exists");
    console.log("Initialized PIN hash");
  } catch (error) { console.error(error.message); process.exit(1); }
});
' "$APP_DIR/web-server.cjs"
  chmod 600 "$AUTH_FILE"
elif [[ ! -f "$AUTH_FILE" ]]; then
  log "Создаю одноразовый first-run code (PIN задается в веб-мастере)"
  printf '%s\n' "$SETUP_CODE" | OPENCODE_AUTH_FILE="$AUTH_FILE" "$NODE_BIN" "$APP_DIR/web-server.cjs" --init-setup
  chmod 600 "$AUTH_FILE"
fi

if grep -q '^OPENCODE_PIN=' "$ENV_FILE" 2>/dev/null; then
  sed -i '/^OPENCODE_PIN=/d' "$ENV_FILE"
  log "Удалил plaintext OPENCODE_PIN из env после проверки auth state"
fi

if ! grep -q '^OPENCODE_AUTH_FILE=' "$ENV_FILE"; then printf 'OPENCODE_AUTH_FILE=%s\n' "$AUTH_FILE" >> "$ENV_FILE"; fi
if ! grep -q '^OPENCODE_STATE_DIR=' "$ENV_FILE"; then printf 'OPENCODE_STATE_DIR=%s\n' "$STATE_DIR" >> "$ENV_FILE"; fi
if ! grep -q '^OPENCODE_VAULT_DIR=' "$ENV_FILE"; then printf 'OPENCODE_VAULT_DIR=%s\n' "$VAULT_DIR" >> "$ENV_FILE"; fi
if ! grep -q '^OPENCODE_VAULT_KEY_FILE=' "$ENV_FILE"; then printf 'OPENCODE_VAULT_KEY_FILE=%s/vault.key\n' "$VAULT_DIR" >> "$ENV_FILE"; fi
if ! grep -q '^TERMINAL_URL=' "$ENV_FILE"; then printf 'TERMINAL_URL=/terminal/\n' >> "$ENV_FILE"; fi
if ! grep -q '^MOBILE_URL=' "$ENV_FILE"; then printf 'MOBILE_URL=/mobile/\n' >> "$ENV_FILE"; fi

npm ci --omit=dev
npm run build
chmod 750 start-dashboard.sh build-release.sh install-vds.sh update-vds.sh backup-vds.sh ttyd-menu.sh
chmod 750 ttyd-run.sh ttyd-run-mobile.sh

install -m 0644 "$APP_DIR/deploy/opencode-dashboard.service" /etc/systemd/system/opencode-dashboard.service
install -m 0644 "$APP_DIR/deploy/opencode-terminal.service" /etc/systemd/system/opencode-terminal.service
install -m 0644 "$APP_DIR/deploy/opencode-mobile.service" /etc/systemd/system/opencode-mobile.service
sed -i \
  -e "s|^WorkingDirectory=.*|WorkingDirectory=$APP_DIR|" \
  -e "s|^EnvironmentFile=.*|EnvironmentFile=$ENV_FILE|" \
  -e "s|^ExecStart=.*|ExecStart=$APP_DIR/start-dashboard.sh|" \
  -e "s|^ReadWritePaths=.*|ReadWritePaths=-$AUTH_FILE -$STATE_DIR -$VAULT_DIR -/root/.config/opencode -/root/.local/share/opencode -/root/.local/state/opencode|" \
  /etc/systemd/system/opencode-dashboard.service
sed -i -e "s|^ExecStart=.*|ExecStart=$APP_DIR/ttyd-run.sh|" /etc/systemd/system/opencode-terminal.service
sed -i -e "s|^ExecStart=.*|ExecStart=$APP_DIR/ttyd-run-mobile.sh|" /etc/systemd/system/opencode-mobile.service
systemctl daemon-reload
systemctl enable --now opencode-dashboard.service opencode-terminal.service opencode-mobile.service

if ! tmux has-session -t opencode 2>/dev/null; then
  tmux new-session -d -s opencode -n main "cd ~ && exec bash"
fi

log "Готово; firewall rules не изменялись и terminal ports слушают только loopback"
printf '\nDashboard: http://%s:8082\nDesktop terminal: http://%s:8082/terminal/\nMobile terminal: http://%s:8082/mobile/\nDownload: http://%s:8082/download/opencode-console-v3.zip\n\n' "$PUBLIC_HOST" "$PUBLIC_HOST" "$PUBLIC_HOST" "$PUBLIC_HOST"
if [[ -n "$SETUP_CODE" ]]; then
  printf 'One-time setup code: %s\nOpen Dashboard, create PIN, then destroy this terminal history if it is recorded.\n\n' "$SETUP_CODE"
fi
log "Для внешнего доступа используй VPN или HTTPS reverse proxy с явными firewall rules"
