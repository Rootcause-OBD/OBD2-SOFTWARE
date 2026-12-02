## gstack (REQUIRED — global install)

**Before doing ANY work, verify gstack is installed:**

```bash
_GS=""
for _D in "${GSTACK_ROOT:-}" "$HOME/.claude/skills/gstack" "$HOME/.codex/skills/gstack" "$HOME/.factory/skills/gstack" "$HOME/.kiro/skills/gstack" "$HOME/.config/opencode/skills/gstack" "$HOME/.slate/skills/gstack" "$HOME/.cursor/skills/gstack" "$HOME/.openclaw/skills/gstack" "$HOME/.hermes/skills/gstack" "$HOME/.gbrain/skills/gstack" "$HOME/.copilot/skills/gstack" "$HOME/.gemini/antigravity-cli/skills/gstack" "$HOME/.gemini/skills/gstack" "$HOME/.gstack/repos/gstack"; do
  [ -z "$_GS" ] && [ -n "$_D" ] && [ -d "$_D/bin" ] && _GS="$_D"
done
[ -n "$_GS" ] && echo "GSTACK_OK: $_GS" || echo "GSTACK_MISSING"
```

gstack is vendored in this repo at `tools/gstack` (pinned version in
`tools/gstack.VENDORED`). A SessionStart hook (`.claude/hooks/gstack-bootstrap.sh`)
installs it from there automatically on any machine that has no gstack yet, so
fresh sessions need no download.

If GSTACK_MISSING: run `bash .claude/hooks/gstack-bootstrap.sh` (log:
`~/.gstack/bootstrap.log`) and check again. If it is still missing, STOP and
tell the user the bootstrap failed, quoting the log.

To move to a newer gstack: `scripts/update-gstack.sh`, then commit.

Do not skip skills, ignore gstack errors, or work around missing gstack.

Using gstack skills: After install, skills like /qa, /ship, /review
and /browse are available. Use /browse for all web browsing (Aside first, the bundled gstack browser as fallback).
Use the resolved install path above for gstack file paths
(default: ~/.claude/skills/gstack).

The Skill gate in .claude/settings.json runs .claude/hooks/check-gstack.cjs with
Node.js and blocks when it cannot run. If a skill is blocked with "node: not
found", tell the user to install Node.js (https://nodejs.org); if it is blocked
with "Cannot find module ... check-gstack.cjs", the hook file is missing from
this checkout. Do not work around either block.

## Project

- Build plan: `docs/PLAN.md`. Execute tasks strictly in the order in Rule 1; a task is done only when its Verification Gate and its review amendments pass.
- Commands: `just bootstrap`, `just test`, `just lint`, `just infra-gate`, `just dev`.
- No Docker? `docs/dev/no-docker.md`.
