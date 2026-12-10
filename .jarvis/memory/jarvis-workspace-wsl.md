---
titulo: Jarvis Workspace on Nitro / WSL2 (this machine)
tags: [wsl, jarvis-workspace, nitro, install, entorno]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-10
estado: vigente
---

Owner laptop: Acer Nitro V 16 (RTX 5060), Windows + WSL2 Ubuntu user `rootc`.

- Install tree: `~/jarvis-workspace` (Linux home — **not** `/mnt/c/...`).
- Start: `jarvis` or `~/jarvis-workspace/venv/bin/jarvis` → http://127.0.0.1:3000
- Keep `HOME=/home/rootc`. Never set HOME to a placeholder path.
- Desktop `Jarvis.bat` is created from **Windows PowerShell**, not from inside Ubuntu.
- Link agent CLIs in ⚙ → Accounts (BYOK). Jarvis does not ship Claude/Codex/Grok.
- Project memory lives in `.jarvis/memory/`; Extensions lists `.claude/skills/` and friends.
- Cloudflare **Jarvis HQ brain** (`tools/jarvis-cloudflare`) is separate — enable via HQ Settings → brain, not this local app.

Related: [[puertos-y-servicios]] · [[stack-y-comandos]]
