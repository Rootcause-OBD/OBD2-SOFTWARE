# RootCause — agent notes

AI-assisted OBD2 diagnostics monorepo. Full rules: `CLAUDE.md` + `docs/PLAN.md` (Rule 1 order).

## Before coding

1. Install/verify **gstack** (SessionStart hook or `bash .claude/hooks/gstack-bootstrap.sh`).
2. Skim `.jarvis/memory/INDEX.md` (Jarvis Workspace shared brain for this repo).
3. Use project skills under `.claude/skills/` (`rootcause-bootstrap`, `rootcause-safety`, `rootcause-dev`).

## Commands

- `just bootstrap` · `just infra-gate` · `just test` · `just lint` · `just dev`
- Edge: `cargo run -p edge-daemon` → `ws://127.0.0.1:8765`

## Hard constraints

- Safety modes: `SILENT` | `ACTIVE_CONFIRMED` only; policy from `packages/schemas/safety_policy.json`.
- Do not mock hardware inside production adapters.
- Jarvis Workspace binds **:3000** — avoid colliding with the Next.js app while Jarvis is running.
- Commit with **explicit paths** only when other agents share the tree.

## Jarvis HQ vs Workspace

- **Jarvis Workspace** (local): terminals, `.jarvis/memory/`, Extensions.
- **Jarvis HQ** (`tools/jarvis-cloudflare`): Cloudflare Worker brain/plugins for RootCause missions — separate runtime.
