#!/usr/bin/env bash
# Compare public Jarvis HQ assets with the UI source that wrangler packs.
# Usage: bash tools/jarvis-cloudflare/scripts/check-live-assets.sh [base-url]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${1:-https://jarvis-rootcause.rootcause669.workers.dev}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail=0
check() {
  local remote="$1" local_path="$2"
  curl -fsS "$BASE$remote" -o "$TMP/live"
  if ! cmp -s "$TMP/live" "$ROOT/$local_path"; then
    echo "DIFF $remote live=$(wc -c < "$TMP/live") source=$(wc -c < "$ROOT/$local_path")"
    fail=1
  else
    echo "MATCH $remote"
  fi
}

check /app.js ui/app.js
check /style.css ui/style.css
check /preview.js ui/preview.js
check /index.html ui/index.html
check /voice.js ui/voice.js
check /hub-ui.mjs hub-ui.mjs
check /slash-menu.mjs slash-menu.mjs
check /attention.mjs attention.mjs
check /capability-status.mjs capability-status.mjs
check /gstack-catalog.mjs gstack-catalog.mjs
check /preview.html ui/preview.html

if [[ "$fail" -ne 0 ]]; then
  echo "Live Jarvis HQ assets do not match this source tree."
  exit 1
fi
echo "OK: live Jarvis HQ public assets match this source tree."
