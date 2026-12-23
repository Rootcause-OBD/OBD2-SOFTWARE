---
titulo: Jarvis Workspace on Nitro / WSL2 (this machine)
tags: [wsl, jarvis-workspace, nitro, install, entorno]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-11
estado: vigente
---

Owner laptop: Acer Nitro V 16 (RTX 5060), Windows + WSL2 Ubuntu user `rootc`. Repo often at `~/projects/OBD2-SOFTWARE`.

- Jarvis install: `~/jarvis-workspace` (Linux FS, not `/mnt/c`).
- Start: `jarvis` → http://127.0.0.1:3000 — see [[puerto-3000-en-uso]] if bind fails.
- `HOME=/home/rootc` only. Desktop bat from **Windows PowerShell**, not Ubuntu.
- Agent computer extras: `playwright install chromium`; `sudo apt install xvfb openbox x11-utils xdotool imagemagick libnotify-bin`.
- Claude CLI: [[claude-cli-wsl-linux]]. Accounts: ⚙ → Accounts (BYOK).
- HQ brain ≠ this app: [[jarvis-hq-cloudflare]].

Related: [[puertos-y-servicios]] · [[rol-jarvis-rootcause]]
