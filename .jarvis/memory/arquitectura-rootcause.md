---
titulo: Architecture map — edge, web, cloud, Jarvis HQ
tags: [architecture, edge, web, cloud, jarvis, producto]
categoria: producto
creado: 2026-12-10
actualizado: 2026-12-10
estado: vigente
---

Three runtime planes (do not mix secrets or DBs across them):

1. **Edge** — `apps/edge-daemon`: vehicle adapters, safety interlock, local WebSocket. Starts in `SILENT`; gated writes need `ACTIVE_CONFIRMED` via `SafetyInterlock`.
2. **Product app** — `apps/web` + `services/cloud-api` + `services/ai-worker`: technician UI, leases, sync, diagnosis, billing (ap-southeast-2 residency).
3. **Jarvis HQ** — `tools/jarvis-cloudflare`: Cloudflare Worker `jarvis-rootcause` with D1 memory/knowledge, autonomous **brain**, skills/plugins registry. Hard-scoped to RootCause; never Workspace 002.

Wire protocol source of truth: `packages/schemas/edge_ws.schema.json` (generated Rust/Zod). Safety list: `packages/schemas/safety_policy.json` only.

Docs: `docs/architecture.md`, `docs/protocol.md`, `docs/jarvis-project-access.md`.

Related: [[stack-y-comandos]] · [[seguridad-edge-daemon]]
