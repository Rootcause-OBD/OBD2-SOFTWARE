---
titulo: Monorepo paths — what lives where
tags: [layout, monorepo, apps, services, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

| Path | Stack | Role |
| --- | --- | --- |
| `apps/edge-daemon/` | Rust 1.97 | Vehicle HAL, safety, WS `:8765`, LAN TLS `:8766` |
| `apps/j2534-bridge/` | Rust i686 | 32-bit PassThru DLL host (A-ENG-1) |
| `apps/web/` | Next.js 15 | Technician UI |
| `apps/mobile/` | Kotlin/RN | Phone LAN pair client |
| `services/cloud-api/` | FastAPI 3.12 | Auth, sync, diagnose, billing |
| `services/ai-worker/` | Celery | Schematic ingest / ML |
| `packages/schemas/` | JSON Schema | Wire + safety + module catalogue |
| `packages/core/` | TS | Shared web/core helpers |
| `infra/` | Compose | Local Postgres/Neo4j/Redis/S3 |
| `tools/codegen/` | Rust | Schema → Rust types |
| `tools/jarvis-cloudflare/` | Worker | HQ brain / missions (≠ Workspace) |
| `tools/gstack/` | Vendored | Agent skills pack |

Related: [[arquitectura-rootcause]] · [[stack-y-comandos]]
