---
titulo: Stack y comandos del proyecto (auto-detectado)
tags: [stack, comandos, arranque]
categoria: entorno
resumen: Stack Node/Rust/Python — arrancar con just bootstrap / just dev / just test
creado: 2026-12-10
actualizado: 2026-12-10
autor: Cursor #2
estado: vigente
origen: scan-automatico
---

Auto-detectado de los manifiestos del repo — corregido contra `justfile` / `README.md` (el scan genérico de `cargo run` estaba mal).

**Stack:** Node.js (pnpm workspaces), Rust (Cargo workspace), Python (uv: `cloud-api`, `ai-worker`)
**Instalar:** `just bootstrap` (`pnpm install --frozen-lockfile`, `uv sync`, `cargo fetch`)
**Correr:** `just dev` → infra + API `:8000` + web (`WEB_PORT`, default `3000`)
**Tests:** `just test` (cargo + uv pytest + pnpm typecheck/test)
**Otros:** `just lint`, `just infra-gate`, `just codegen`
**Estructura:** `apps/` `docs/` `infra/` `packages/` `scripts/` `services/` `tools/`

No uses `cargo run` a pelo en la raíz: el workspace Rust tiene varios crates. Bajo Jarvis el **3000 está ocupado** — arrancá con `WEB_PORT=<libre>` (5000–5999 u 8081–8999) y sumá ese origin a `EDGE_ALLOWED_ORIGINS` / `PUBLIC_APP_URL` si necesitás pairing/CORS. Ver [[regla-de-puertos]].
