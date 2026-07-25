#!/bin/bash
set -Eeuo pipefail

APP_DIR="${OPENCODE_APP_DIR:-/opt/opencode-console}"
ENV_FILE="${OPENCODE_ENV_FILE:-/etc/opencode-console.env}"
SOURCE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
NODE_REQUIREMENT='20.19+ or 22.12+'

[[ "$(id -u)" == 0 ]] || { echo "Run as root" >&2; exit 1; }
[[ -x "$(command -v node || true)" ]] || { echo "Node.js is required" >&2; exit 1; }
NODE_BIN="$(command -v node)"
"$NODE_BIN" -e '
const [major, minor] = process.versions.node.split(".").map(Number);
process.exit((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major > 22 ? 0 : 1);
' || { echo "Node.js $NODE_REQUIREMENT is required; found $($NODE_BIN --version)" >&2; exit 1; }

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

OPENCODE_APP_DIR="$APP_DIR" OPENCODE_ENV_FILE="$ENV_FILE" \
  bash "$SOURCE_DIR/backup-vds.sh" "${OPENCODE_BACKUP_DIR:-/var/backups/opencode-console}"
mkdir -p "$APP_DIR"
if [[ "$SOURCE_DIR" != "$APP_DIR" ]]; then
  cp -a "$SOURCE_DIR"/. "$APP_DIR"/
fi
cd "$APP_DIR"
npm ci --omit=dev
npm run build
chmod 750 start-dashboard.sh build-release.sh install-vds.sh update-vds.sh backup-vds.sh ttyd-menu.sh ttyd-run.sh ttyd-run-mobile.sh

install -m 0644 "$APP_DIR/deploy/opencode-dashboard.service" /etc/systemd/system/opencode-dashboard.service
install -m 0644 "$APP_DIR/deploy/opencode-terminal.service" /etc/systemd/system/opencode-terminal.service
install -m 0644 "$APP_DIR/deploy/opencode-mobile.service" /etc/systemd/system/opencode-mobile.service
AUTH_FILE="${OPENCODE_AUTH_FILE:-/etc/opencode-console-auth.json}"
STATE_DIR="${OPENCODE_STATE_DIR:-/var/lib/opencode-console}"
VAULT_DIR="${OPENCODE_VAULT_DIR:-$STATE_DIR/vault}"
sed -i \
  -e "s|^WorkingDirectory=.*|WorkingDirectory=$APP_DIR|" \
  -e "s|^EnvironmentFile=.*|EnvironmentFile=$ENV_FILE|" \
  -e "s|^ExecStart=.*|ExecStart=$APP_DIR/start-dashboard.sh|" \
  -e "s|^ReadWritePaths=.*|ReadWritePaths=-$AUTH_FILE -$STATE_DIR -$VAULT_DIR -/root/.config/opencode -/root/.local/share/opencode -/root/.local/state/opencode|" \
  /etc/systemd/system/opencode-dashboard.service
sed -i -e "s|^ExecStart=.*|ExecStart=$APP_DIR/ttyd-run.sh|" /etc/systemd/system/opencode-terminal.service
sed -i -e "s|^ExecStart=.*|ExecStart=$APP_DIR/ttyd-run-mobile.sh|" /etc/systemd/system/opencode-mobile.service
systemctl daemon-reload
systemctl restart opencode-dashboard.service opencode-terminal.service opencode-mobile.service
systemctl --no-pager --full status opencode-dashboard.service opencode-terminal.service opencode-mobile.service
