#!/bin/bash
set -Eeuo pipefail

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$ROOT"

command -v npm >/dev/null || { printf 'npm is required\n' >&2; exit 1; }
command -v zip >/dev/null || { printf 'zip is required\n' >&2; exit 1; }
command -v sha256sum >/dev/null || { printf 'sha256sum is required\n' >&2; exit 1; }

npm test
npm run build

RELEASE_DIR="$ROOT/releases"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/opencode-release.XXXXXX")"
ARCHIVE="$RELEASE_DIR/opencode-console-v3.zip"
trap 'rm -rf "$STAGE"' EXIT

rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR"

# Keep the archive limited to files used by the installers/runtime.
RELEASE_PATHS=(
  .env.example
  README.md
  README-TELEGRAM.md
  TELEGRAM-POST.md
  VDS-INSTALL.md
  VDS-INSTALL.html
  SECURITY.md
  CONTRIBUTING.md
  CHANGELOG.md
  LICENSE
  .gitignore
  package.json
  package-lock.json
  vite.config.js
  index.html
  opencode.json
  dist
  public
  src
  screenshots
  test
  web-server.cjs
  lib
  start-dashboard.sh
  mobile-terminal.html
  ttyd-terminal.html
  ttyd-menu.sh
  ttyd-run.sh
  ttyd-run-mobile.sh
  build-release.sh
  install-vds.sh
  update-vds.sh
  backup-vds.sh
  uninstall-vds.sh
  install-windows.ps1
  deploy
)

for path in "${RELEASE_PATHS[@]}"; do
  [[ -e "$path" ]] || { printf 'Required release path is missing: %s\n' "$path" >&2; exit 1; }
  mkdir -p "$STAGE/$(dirname -- "$path")"
  cp -a "$path" "$STAGE/$path"
done

STAGE="$STAGE" node <<'NODE'
const fs = require('fs');
const path = require('path');
const root = process.env.STAGE;
const excluded = new Set(['.env.example', 'package-lock.json', 'RELEASE-MANIFEST.sha256', 'build-release.sh']);
const patterns = [
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:sk-[A-Za-z0-9]{20,}|gh[oprsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /^(?:OPENCODE_PIN|TERMINAL_PASSWORD|A6API_API_KEY)=[^$<\s][^\r\n]*$/m,
  /admin:admin|nexus2024|const\s+PIN\s*=\s*["'][0-9]+["']/i,
];
const findings = [];
function scan(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { scan(file); continue; }
    if (!entry.isFile() || excluded.has(entry.name)) continue;
    const data = fs.readFileSync(file);
    if (data.includes(0)) continue;
    const text = data.toString('utf8');
    for (const pattern of patterns) {
      if (pattern.test(text)) findings.push(path.relative(root, file));
    }
  }
}
scan(root);
if (findings.length) {
  console.error(`Release secret scan failed:\n${[...new Set(findings)].join('\n')}`);
  process.exit(1);
}
NODE

manifest() {
  (cd "$STAGE" && find . -type f ! -name RELEASE-MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum) \
    > "$STAGE/RELEASE-MANIFEST.sha256"
}

manifest
PAYLOAD="$RELEASE_DIR/.opencode-console-v3-payload.zip"
(cd "$STAGE" && zip -qr "$PAYLOAD" .)
mkdir -p "$STAGE/releases"
cp "$PAYLOAD" "$STAGE/releases/opencode-console-v3.zip"
manifest
(cd "$STAGE" && zip -qr "$ARCHIVE" .)
rm -f "$PAYLOAD"
sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
printf 'Created %s (%s bytes)\n' "$ARCHIVE" "$(wc -c < "$ARCHIVE")"
