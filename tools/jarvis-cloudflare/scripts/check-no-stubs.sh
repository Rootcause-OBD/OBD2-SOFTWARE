#!/usr/bin/env bash
# Fail if product UI/source still advertises hollow "coming soon" / planned stubs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PATTERN='coming soon|not implemented|Planned integrations|PLANNED_UI'

# Source of truth for the workstation UI (assets.mjs is generated from these).
TARGETS=(
  "$ROOT/ui"
  "$ROOT/slash-menu.mjs"
  "$ROOT/hub-ui.mjs"
)

matches="$(rg -n -i -e "$PATTERN" "${TARGETS[@]}" --glob '!**/vendor/**' || true)"
if [[ -n "$matches" ]]; then
  echo "Stub/placeholder language found in Jarvis HQ product UI:"
  echo "$matches"
  exit 1
fi

echo "OK: no hollow stub phrases in Jarvis HQ UI sources."
