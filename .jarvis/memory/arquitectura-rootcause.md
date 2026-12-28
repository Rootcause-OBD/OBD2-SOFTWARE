---
titulo: Architecture map — edge, web, cloud, Jarvis HQ
tags: [architecture, edge, web, cloud, jarvis, producto]
categoria: producto
creado: 2026-12-10
actualizado: 2026-12-11
estado: vigente
---

Three runtime planes (do not mix secrets or DBs):

1. **Edge** — HAL (SLCAN/STN/FTDI/SocketCAN/J2534 bridge), SafetyInterlock, SQLite WAL ring + audit, WS `:8765`, optional LAN TLS `:8766`.
2. **Product** — Next.js ↔ FastAPI ↔ Celery; plain Postgres+pgvector (ADR-001; RDS in production), Neo4j and Redis local only, S3 traces; Stripe; AASRA gateways.
3. **Jarvis HQ** — Cloudflare Worker only; see [[jarvis-hq-cloudflare]].

Diagram: `docs/architecture.md`. Wire: [[protocolo-edge-ws]]. Safety token: [[safety-token-lifecycle]]. Cloud: [[cloud-api-rls-billing]].

Related: [[stack-y-comandos]] · [[seguridad-edge-daemon]] · [[monorepo-layout]]
