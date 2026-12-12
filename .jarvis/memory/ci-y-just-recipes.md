---
titulo: just recipes and CI gates agents must use
tags: [just, ci, test, lint, entorno]
categoria: entorno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

| Recipe | Purpose |
| --- | --- |
| `just bootstrap` | pnpm + uv sync + cargo fetch; create `.env` from example |
| `just infra-gate` | Compose Postgres/Neo4j/Redis/S3 healthy (Task 0.1 gate) |
| `just dev` | infra + API `:8000` + web `:3000` — **conflicts with Jarvis on 3000** |
| `just test` | cargo + pytest + pnpm tests across workspace |
| `just e2e` | build daemon + web Playwright (no infra) |
| `just lint` | codegen-check + fmt + clippy + ruff + web deps |
| `just codegen` / `codegen-check` | schema drift |

CI workflows of note: `quickstart.yml`, `package.yml` (linux/windows). Prefer focused `cargo test -p edge-daemon …` then widen. No-Docker: `docs/dev/no-docker.md`.

Related: [[puertos-y-servicios]] · [[stack-y-comandos]] · [[testing-por-paquete]]
