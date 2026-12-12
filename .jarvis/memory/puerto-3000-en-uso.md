---
titulo: Jarvis bind fails — address already in use on :3000
tags: [puertos, jarvis, errno-98, entorno]
categoria: entorno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

`[Errno 98] address already in use` on `127.0.0.1:3000` = a previous Jarvis/uvicorn still holds the port.

```bash
ss -tlnp | grep 3000
pkill -f 'plotspace.main|uvicorn.*plotspace|bin/jarvis' || true
fuser -k 3000/tcp
jarvis
# or: jarvis --puerto 3100
```

Never kill a listener you did not start without checking (`ss`/`lsof` first). RootCause `just dev` web also wants 3000 — stop Jarvis or move one of them.

Related: [[puertos-y-servicios]] · [[jarvis-workspace-wsl]]
