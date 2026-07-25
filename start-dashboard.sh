#!/bin/sh
set -eu
APP_DIR="${OPENCODE_APP_DIR:-$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)}"
if [ -f /etc/opencode-console.env ]; then
  set -a
  . /etc/opencode-console.env
  set +a
fi
exec /usr/bin/node "$APP_DIR/web-server.cjs"
