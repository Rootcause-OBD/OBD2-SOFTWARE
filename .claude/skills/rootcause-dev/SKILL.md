---
name: rootcause-dev
description: Run RootCause tests/lint/dev for the right package. Use when validating a change or choosing cargo/pnpm/pytest/just targets.
---

# RootCause dev loop

Prefer focused checks for the touched area, then widen:

```bash
just lint
just test
just e2e          # web Playwright; no infra required
cargo test -p edge-daemon
# cloud-api / ai-worker: follow services/*/ README or just recipes
```

Codegen drift: `just codegen` / `just codegen-check` after schema edits under `packages/schemas/`.

Plan order is law: do not start Phase 3 AI-copilot work until the data gate in `docs/PLAN.md` Rule 1 is met.
