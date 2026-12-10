---
titulo: Safety confirm token lifecycle
tags: [safety, token, interlock, edge, seguridad]
categoria: entorno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

From `docs/architecture.md`:

```
NONE ──SafetyConfirmRequest (preconditions OK, lease OK)──▶ ISSUED(60s, bound)
ISSUED ──DiagCommandRequest w/ matching binding──▶ CONSUMED (single use)
ISSUED ──expiry / disconnect / mode→SILENT──▶ REVOKED
ISSUED ──binding mismatch──▶ TOKEN_INVALID; stays ISSUED until expiry
CONSUMED ──reuse──▶ TOKEN_INVALID
```

UI: 1.5s hold-to-confirm naming action, ECU, consequence (A-DES-3). Preconditions include Tier A speed≈0 and Tier B RPM/battery when required.

Related: [[seguridad-edge-daemon]] · [[protocolo-edge-ws]]
