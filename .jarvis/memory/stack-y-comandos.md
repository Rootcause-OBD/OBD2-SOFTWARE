---
titulo: RootCause stack and how to run it
tags: [stack, just, bootstrap, monorepo, producto]
categoria: producto
creado: 2026-12-10
actualizado: 2026-12-10
estado: vigente
---

Monorepo for AI-assisted OBD2 diagnostics (Australian workshops).

**Layout:** `apps/edge-daemon` (Rust), `apps/web` (Next.js 15), `services/cloud-api` (FastAPI), `services/ai-worker` (Celery), `packages/schemas`, `infra/` (Compose), `tools/jarvis-cloudflare` (HQ Worker — separate from this app).

**Day-one commands (never invent ports):**
```bash
just bootstrap      # deps + .env from .env.example
just infra-gate     # Postgres, Neo4j, Redis, S3 → healthy
just test           # all suites
just dev            # API :8000 + web :3000 in normal Docker/native setup
```

**Edge daemon:** `cargo run -p edge-daemon` → `ws://127.0.0.1:8765` (loopback only). Pair with `cargo run -p edge-daemon -- pair`.

**gstack** is required for agent work — see root `CLAUDE.md`. Bootstrap: `bash .claude/hooks/gstack-bootstrap.sh`.

**Plan:** execute `docs/PLAN.md` tasks strictly in Rule 1 order; a task is done only when its Verification Gate and review amendments pass.

Related: [[arquitectura-rootcause]] · [[puertos-y-servicios]] · [[seguridad-edge-daemon]]
