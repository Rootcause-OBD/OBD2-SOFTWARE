#!/usr/bin/env bash
# SessionStart hook: install gstack from the copy vendored in tools/gstack
# when no gstack install exists on this machine (fresh cloud sessions,
# new laptops). Machines that already have gstack installed are left alone.
#
# Always exits 0: a failed bootstrap must never block a session. If it fails,
# check-gstack.cjs still blocks skills and the log says why.

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
VENDORED="$PROJECT_DIR/tools/gstack"
LINK="$HOME/.claude/skills/gstack"
LOG_DIR="$HOME/.gstack"
LOG="$LOG_DIR/bootstrap.log"

# Same resolution order as check-gstack.cjs.
for d in "${GSTACK_ROOT:-}" "$HOME/.claude/skills/gstack" "$HOME/.codex/skills/gstack" \
  "$HOME/.factory/skills/gstack" "$HOME/.kiro/skills/gstack" "$HOME/.config/opencode/skills/gstack" \
  "$HOME/.slate/skills/gstack" "$HOME/.cursor/skills/gstack" "$HOME/.openclaw/skills/gstack" \
  "$HOME/.hermes/skills/gstack" "$HOME/.gbrain/skills/gstack" "$HOME/.copilot/skills/gstack" \
  "$HOME/.gemini/antigravity-cli/skills/gstack" "$HOME/.gemini/skills/gstack" "$HOME/.gstack/repos/gstack"; do
  if [ -n "$d" ] && [ -d "$d/bin" ]; then
    exit 0  # already installed
  fi
done

[ -x "$VENDORED/setup" ] || { echo "gstack bootstrap: $VENDORED/setup not found" >&2; exit 0; }

mkdir -p "$HOME/.claude/skills" "$LOG_DIR"
# Only replace a dangling symlink; never touch a real directory.
if [ -L "$LINK" ] && [ ! -e "$LINK" ]; then rm -f "$LINK"; fi
[ -e "$LINK" ] || ln -s "$VENDORED" "$LINK"

export PATH="$HOME/.bun/bin:$PATH"
if (cd "$LINK" && ./setup --team --no-plan-tune-hooks </dev/null >"$LOG" 2>&1); then
  echo "gstack installed from tools/gstack ($(cat "$VENDORED/VERSION" 2>/dev/null)). Log: $LOG"
else
  echo "gstack bootstrap: setup failed, see $LOG" >&2
fi
exit 0
