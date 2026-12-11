---
titulo: Índice de git COMPARTIDO: nunca git add -A / commit -am
tags: [git, commit, swarm, entorno]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-11
autor: semilla-global
estado: vigente
origen: semilla-global
---

Todos los agentes comparten el MISMO árbol de trabajo. Un `git add -A` o `git commit -am` se lleva puesto el trabajo sin commitear de OTROS agentes dentro de tu commit. Commiteá SIEMPRE con rutas EXPLÍCITAS: `git add <ruta1> <ruta2> && git commit -m "..."`. Si al stagear ves archivos que no son tuyos, dejalos afuera. Mensaje en Conventional Commits.

**Gotcha (2026-12-11, admin):** `git commit -- <path>` commits the *working-tree* file, not what you staged. If another agent has uncommitted edits in the same file, they go into your commit. For a shared file, commit only your hunk with a temporary index: `GIT_INDEX_FILE=$(mktemp -u) git read-tree HEAD`, `git update-index --cacheinfo 100644,<blob of HEAD+your hunk>,<path>`, `git commit`.
