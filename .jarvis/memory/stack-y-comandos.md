---
titulo: RootCause stack and how to run it
tags: [stack, just, bootstrap, monorepo, producto]
categoria: producto
creado: 2026-12-10
actualizado: 2026-12-11
estado: vigente
---

Monorepo for AI-assisted OBD2 diagnostics (Australian workshops).

**Layout:** see [[monorepo-layout]]. Day-one:

```bash
just bootstrap && just infra-gate && just test
just dev            # API :8000 + web :3000 — conflicts with Jarvis
cargo run -p edge-daemon             # ws://127.0.0.1:8765
cargo run -p edge-daemon -- pair     # 6-digit code
cargo run -p edge-daemon -- diagnostics
```

**gstack** required — `CLAUDE.md` / `bash .claude/hooks/gstack-bootstrap.sh`.  
**Plan:** [[plan-rule-1-orden]]. Recipes: [[ci-y-just-recipes]].

Related: [[arquitectura-rootcause]] · [[puertos-y-servicios]] · [[seguridad-edge-daemon]]
