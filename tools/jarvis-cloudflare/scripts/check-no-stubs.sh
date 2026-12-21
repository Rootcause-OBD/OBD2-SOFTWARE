#!/usr/bin/env bash
# Fail if product UI/source still advertises hollow "coming soon" / planned stubs.
# Also fail if the Linux terminal starter is present without a wired backend.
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

# The live welcome card fills `/terminal status`. That control is honest only
# when chat routes it to the private Linux workspace instead of a missing task.
if rg -q -F 'Linux terminal' "$ROOT/ui" || rg -q -F '/terminal status' "$ROOT/ui"; then
  missing=0
  for f in linux-terminal.mjs linux-workspace.mjs worker.mjs wrangler.toml; do
    if [[ ! -f "$ROOT/$f" ]]; then
      echo "Linux terminal UI is present but $f is missing."
      missing=1
    fi
  done
  if ! rg -q 'linuxChat' "$ROOT/worker.mjs"; then
    echo "Linux terminal UI is present but worker.mjs does not route linuxChat."
    missing=1
  fi
  if ! rg -q 'binding = "LINUX_TERMINAL"' "$ROOT/wrangler.toml"; then
    echo "Linux terminal UI is present but wrangler.toml has no LINUX_TERMINAL binding."
    missing=1
  fi
  if [[ "$missing" -ne 0 ]]; then
    exit 1
  fi
  echo "OK: Linux terminal starter is wired to the private workspace backend."
fi

echo "OK: no hollow stub phrases in Jarvis HQ UI sources."
