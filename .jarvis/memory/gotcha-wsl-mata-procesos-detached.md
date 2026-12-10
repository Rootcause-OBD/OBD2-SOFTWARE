---
titulo: WSL apaga el distro al cerrar la última consola — los detached NO sobreviven
tags: [wsl, entorno, gotcha]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-10
autor: semilla-global
estado: vigente
origen: semilla-global
---

Cerrar la última consola de WSL apaga el distro entero a los pocos segundos, matando cualquier proceso 'detached' (`&`, `nohup`, `setsid`) y el tmux server con él. Para procesos que deben sobrevivir, corrélos dentro de una sesión tmux persistente, no como huérfanos de la shell.
