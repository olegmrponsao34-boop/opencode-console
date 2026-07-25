#!/bin/bash
set -Eeuo pipefail
APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec /usr/bin/ttyd -i 127.0.0.1 -p "${TERMINAL_PORT:-8081}" -H X-OpenCode-Auth -b /terminal -a -W -O -I "$APP_DIR/ttyd-terminal.html" "$APP_DIR/ttyd-menu.sh"
