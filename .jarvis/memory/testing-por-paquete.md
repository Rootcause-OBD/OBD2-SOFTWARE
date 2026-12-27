---
titulo: Where tests live — pick the right suite
tags: [test, cargo, pytest, playwright, entorno]
categoria: entorno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

| Area | How |
| --- | --- |
| Edge daemon | `cargo test -p edge-daemon` (hal::, ws_gate, lan_gate, …) |
| J2534 bridge | `apps/j2534-bridge`; Windows CI job `j2534-bridge-windows` |
| Cloud API | `cd services/cloud-api && uv run pytest -q` |
| AI worker | `cd services/ai-worker && uv run pytest -q` |
| Web unit | `cd apps/web && pnpm test` + `pnpm typecheck` |
| Web e2e | `just e2e` (real debug daemon) |
| Mobile | `cd apps/mobile && pnpm test` |
| Jarvis HQ | `node --test tools/jarvis-cloudflare/tests/…` |

Prove repairs with the smallest failing test first; do not claim “pre-existing flake” without a main-branch receipt.

Related: [[ci-y-just-recipes]] · [[estado-build-abierto]]
