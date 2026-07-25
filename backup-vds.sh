#!/bin/bash
set -Eeuo pipefail

APP_DIR="${OPENCODE_APP_DIR:-/opt/opencode-console}"
ENV_FILE="${OPENCODE_ENV_FILE:-/etc/opencode-console.env}"
AUTH_FILE="${OPENCODE_AUTH_FILE:-/etc/opencode-console-auth.json}"
STATE_DIR="${OPENCODE_STATE_DIR:-/var/lib/opencode-console}"
VAULT_DIR="${OPENCODE_VAULT_DIR:-$STATE_DIR/vault}"
BACKUP_DIR="${1:-${OPENCODE_BACKUP_DIR:-/var/backups/opencode-console}}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP="$BACKUP_DIR/opencode-console-$STAMP.tgz"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  AUTH_FILE="${OPENCODE_AUTH_FILE:-$AUTH_FILE}"
  STATE_DIR="${OPENCODE_STATE_DIR:-$STATE_DIR}"
  VAULT_DIR="${OPENCODE_VAULT_DIR:-$VAULT_DIR}"
fi

paths=()
for path in "$APP_DIR" "$ENV_FILE" "$AUTH_FILE" "$STATE_DIR" "$VAULT_DIR" \
  /root/.config/opencode /root/.local/share/opencode /root/.local/state/opencode \
  /etc/systemd/system/opencode-dashboard.service /etc/systemd/system/opencode-terminal.service \
  /etc/systemd/system/opencode-mobile.service; do
  [[ -e "$path" ]] && paths+=("$path")
done
((${#paths[@]} > 0)) || { echo "Nothing to back up" >&2; exit 1; }

install -d -m 700 "$BACKUP_DIR"
tar --ignore-failed-read --warning=no-file-changed --absolute-names -czf "$BACKUP" "${paths[@]}"
chmod 600 "$BACKUP"

find "$BACKUP_DIR" -type f -name 'opencode-console-*.tgz' -printf '%T@ %p\n' \
  | sort -nr | awk 'NR > 5 { sub(/^[^ ]+ /, ""); print }' \
  | while IFS= read -r old_backup; do rm -f -- "$old_backup"; done
printf 'Backup: %s\n' "$BACKUP"
