---
titulo: Jarvis HQ Cloudflare Worker — brain, missions, plugins
tags: [jarvis, cloudflare, brain, missions, swarm]
categoria: swarm
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Code: `tools/jarvis-cloudflare/`. Worker `jarvis-rootcause`; D1 `rootcause-jarvis-v2` + knowledge DB. Hard-bound `MISSION_WORKSPACE = 'rootcause'` — never Workspace 002.

**Brain:** indexes eligible repo files via GitHub API when `brain_config.enabled`. **Plugins:** `registry.mjs` / `/api/plugins` toggle packs, skills, connectors in D1. **Missions v1:** owner-gated draft PRs only.

This is **not** Jarvis Workspace (local `jarvis` on :3000). Laptop runner + HMAC: see `RUNNER-SECURITY.md`, `WORKSTATION.md`. Do not deploy production while Wrangler entry ≠ live bundle (`docs/jarvis-project-access.md`).

Related: [[rol-jarvis-rootcause]] · [[arquitectura-rootcause]]
