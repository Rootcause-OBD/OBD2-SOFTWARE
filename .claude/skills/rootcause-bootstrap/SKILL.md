---
name: rootcause-bootstrap
description: Bring up RootCause local deps and verify infra. Use when setting up a fresh clone, fixing just bootstrap/infra-gate, or onboarding an agent to the monorepo.
---

# RootCause bootstrap

1. Confirm gstack per root `CLAUDE.md` (run `.claude/hooks/gstack-bootstrap.sh` if missing).
2. From repo root:
   ```bash
   just bootstrap
   just infra-gate
   ```
3. If Docker is unavailable, follow `docs/dev/no-docker.md` — do not invent alternate stacks.
4. Read `.jarvis/memory/INDEX.md` then open [[stack-y-comandos]] and [[puertos-y-servicios]] before starting servers.
5. Reminder: Jarvis Workspace uses port **3000**. Do not collide with `just dev` web without an explicit free port.
