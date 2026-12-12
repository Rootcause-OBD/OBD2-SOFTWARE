---
titulo: Edge safety rules — fail closed
tags: [safety, SILENT, interlock, edge, seguridad]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-10
estado: vigente
---

Non-negotiable for any agent touching the daemon or vehicle path:

- Adapters start in **`SILENT`** (read-only). Never invent a third safety mode spelling.
- Any request matching `packages/schemas/safety_policy.json` must pass **`SafetyInterlock::check()`** — one entry for every transport.
- If speed, battery voltage, or token state cannot be read → **refuse** gated requests.
- Unsupported diagnostic → report `INFO: not supported`, never Pass.
- Local WS is privileged: process nothing except `HelloRequest` until Origin, Host, and pairing checks pass (Task 1.4).
- Never mock hardware protocols inside production adapters; use `VirtualBusAdapter` / virtual vehicles for CI.

Related: [[arquitectura-rootcause]]
