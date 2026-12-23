---
titulo: RootCause stack and how to run it
tags: [stack, just, bootstrap, monorepo, comandos, arranque]
categoria: entorno
resumen: Stack Node/Rust/Python — just bootstrap / just dev / just test; WEB_PORT off 3000 under Jarvis
creado: 2026-12-10
actualizado: 2026-12-22
autor: merge
estado: vigente
---

Monorepo for AI-assisted OBD2 diagnostics (Australian workshops).

**Stack:** Node.js (pnpm workspaces), Rust (Cargo workspace), Python (uv: `cloud-api`, `ai-worker`).

```bash
just bootstrap      # pnpm install --frozen-lockfile, uv sync, cargo fetch
just infra-gate
just test           # cargo + uv pytest + pnpm typecheck/test
just lint
just codegen
just dev            # infra + API :8000 + web (WEB_PORT, default 3000)
cargo run -p edge-daemon             # ws://127.0.0.1:8765
cargo run -p edge-daemon -- pair     # 6-digit code
cargo run -p edge-daemon -- diagnostics
```

Do not run bare `cargo run` at the repo root: the Rust workspace has several crates.

Under Jarvis, **port 3000 is taken**. Start with `WEB_PORT=<free>` (5000–5999 or 8081–8999) and add that origin to `EDGE_ALLOWED_ORIGINS` / `PUBLIC_APP_URL` for pairing. See [[regla-de-puertos]] and [[puertos-y-servicios]].

**gstack** is required — `CLAUDE.md` / `bash .claude/hooks/gstack-bootstrap.sh`.  
**Plan:** [[plan-rule-1-orden]]. Recipes: [[ci-y-just-recipes]]. Layout: [[monorepo-layout]].

Related: [[arquitectura-rootcause]] · [[seguridad-edge-daemon]]
