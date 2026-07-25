#!/bin/bash
set -Eeuo pipefail
APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec /usr/bin/ttyd -i 127.0.0.1 -p "${MOBILE_PORT:-8083}" -H X-OpenCode-Auth -b /mobile -a -W -O -t fontSize=16 -t 'theme={"background":"#0d1117","foreground":"#c9d1d9","cursor":"#d5ff5f"}' -I "$APP_DIR/mobile-terminal.html" "$APP_DIR/ttyd-menu.sh"
