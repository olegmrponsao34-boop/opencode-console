#!/bin/bash
set -Eeuo pipefail
[[ "$(id -u)" == 0 ]] || { echo "Run as root" >&2; exit 1; }
systemctl disable --now opencode-dashboard.service opencode-terminal.service opencode-mobile.service 2>/dev/null || true
rm -f /etc/systemd/system/opencode-dashboard.service /etc/systemd/system/opencode-terminal.service /etc/systemd/system/opencode-mobile.service
systemctl daemon-reload
echo "Services removed. Project, env, auth state and encrypted VDS vault were intentionally kept for backup or manual removal."
