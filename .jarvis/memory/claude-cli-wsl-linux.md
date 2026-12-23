---
titulo: Claude CLI on WSL must be Linux ELF — not claude.exe
tags: [claude, wsl, npm, nvm, gotcha, entorno]
categoria: entorno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Jarvis chat/orchestrator runs `claude -p`. **Errno 8 Exec format error** = PATH’s `claude` is Windows (`…/bin/claude.exe` symlink) or a broken postinstall.

Fix on Nitro/WSL user `rootc`:
1. `nvm install 22 && nvm use 22 && nvm alias default 22` (avoid Node 26 if optional deps mis-resolve).
2. `npm uninstall -g @anthropic-ai/claude-code && npm install -g @anthropic-ai/claude-code` (scripts + optional deps on).
3. `file "$(which claude)"` must be ELF/script for Linux, not PE32/`.exe`.
4. `claude auth login` then restart Jarvis.

Related: [[jarvis-workspace-wsl]] · [[puerto-3000-en-uso]]
