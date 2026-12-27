---
titulo: Edge WebSocket protocol v1.2.0 — edit schema not docs
tags: [protocol, websocket, codegen, edge, swarm]
categoria: swarm
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Source of truth: `packages/schemas/edge_ws.schema.json`. Generated: Rust types, Zod, `docs/protocol.md` via `just codegen`. Drift fails CI (`just codegen-check`).

Local URL: `ws://127.0.0.1:8765`. Tagged union on `type`. Every request has `request_id`; responses echo it.

**First message:** `HelloRequest` with `client_token` (cloud JWT aud=edge-ws or 6-digit `edge-daemon pair` code), `client_version`, `protocol_version`, `policy_version`. Daemon refuses unsupported majors.

Key pairs: AdapterList/Connect/Disconnect → AdapterStatus; SafetyConfirm → token; DiagCommand; Lease*; Lan* for phone TLS path.

Errors: `ErrorResponse` + hints from `packages/schemas/error_hints.json` (one fix-it line per code).

Related: [[seguridad-edge-daemon]] · [[codegen-schemas]] · [[arquitectura-rootcause]]
