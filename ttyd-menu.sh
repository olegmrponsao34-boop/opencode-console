#!/bin/bash
set -Eeuo pipefail
export TERM=xterm-256color
APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SESSION="${1:-}"
if [[ -z "$SESSION" ]]; then
  SESSION="web-terminal"
fi
if tmux has-session -t "$SESSION" 2>/dev/null; then
  exec tmux attach -t "$SESSION"
else
  tmux new-session -d -s "$SESSION" -n main -c "$APP_DIR"
  exec tmux attach -t "$SESSION"
fi
