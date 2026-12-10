---
titulo: Codegen — packages/schemas is the only wire source
tags: [codegen, schemas, typify, zod, swarm]
categoria: swarm
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

After editing any file under `packages/schemas/` (especially `edge_ws.schema.json`, `safety_policy.json`, `error_hints.json`, `module_catalog.json`):

```bash
just codegen          # regenerate Rust + Zod + docs/protocol.md
just codegen-check    # must be clean before commit
```

Never hand-edit `docs/protocol.md` or generated type files. Safety gated list lives only in `safety_policy.json` — UI/daemon/tests load it; do not copy the list into code.

Related: [[protocolo-edge-ws]] · [[seguridad-edge-daemon]]
