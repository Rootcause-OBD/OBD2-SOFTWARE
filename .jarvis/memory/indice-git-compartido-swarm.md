---
titulo: Índice de git COMPARTIDO: nunca git add -A / commit -am
tags: [git, commit, swarm, entorno]
categoria: entorno
creado: 2026-12-10
actualizado: 2026-12-10
autor: semilla-global
estado: vigente
origen: semilla-global
---

Todos los agentes comparten el MISMO árbol de trabajo. Un `git add -A` o `git commit -am` se lleva puesto el trabajo sin commitear de OTROS agentes dentro de tu commit. Commiteá SIEMPRE con rutas EXPLÍCITAS: `git add <ruta1> <ruta2> && git commit -m "..."`. Si al stagear ves archivos que no son tuyos, dejalos afuera. Mensaje en Conventional Commits.
