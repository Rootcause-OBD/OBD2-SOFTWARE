---
titulo: Ports and local services — avoid collisions
tags: [puertos, localhost, docker, wsl, entorno]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-10
estado: vigente
---

**Jarvis Workspace itself owns port 3000** when running (`jarvis`). Do not start the RootCause Next.js app on 3000 while Jarvis is up — use another free port or stop Jarvis first.

| Service | Default | Notes |
| --- | --- | --- |
| Jarvis Workspace | 3000 | `127.0.0.1` only by default |
| RootCause web (`just dev`) | 3000 | Conflicts with Jarvis — pick free port if both needed |
| Cloud API | 8000 | FastAPI |
| Edge WebSocket | 8765 | Loopback; LAN TLS optional on 8766 |
| Postgres | 5432 | `diag` / `diag` |
| Neo4j bolt / browser | 7687 / 7474 | `neo4j` / `diag-dev-password` |
| Redis | 6379 | |
| S3 (SeaweedFS) | 8333 | bucket `automotive-traces-au` |

On WSL2: new listeners may not forward to Windows until the distro is warm; prefer `http://127.0.0.1:<port>` health checks. Keep long-lived servers inside tmux (closing the last Ubuntu window can kill the distro).

Related: [[stack-y-comandos]] · [[jarvis-workspace-wsl]]
