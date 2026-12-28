---
titulo: Deep-review remediations 2026-12-10
tags: [safety, auth, mobile, schematics, review]
categoria: producto
resumen: f1bc7e8 shipped unbuilt — daemon didn't compile, schematic enqueue was dead; fixed/reverted 2026-12-11
creado: 2026-12-10
actualizado: 2026-12-11
autor: Cursor #2
estado: vigente
---

See `docs/status.md` § Deep-review remediations (2026-12-10).

**Still deferred:** schematic→Neo4j READY drain (worker sandbox), interactive wiring topology viewer, full D7 Android foreground service.

**2026-12-11 audit (admin):** f1bc7e8 was never compiled or run against a DB.
- Daemon didn't build (`TokenRecord` not `Clone`) — fixed in cb0d767.
- Schematic enqueue was dead (`celery` not a cloud-api dep; catch-all hid the ImportError) and parsed untrusted PDFs in the API — reverted; uploads stay `UPLOADED` until ADR-B.
- Dev sessions ignored `token_version` — fixed. Session kid could collide with the edge kid — fixed in 14dcaa5.

Lesson: on this machine Rust needs a C compiler (none installed; see [[toolchain-sin-cc-wsl]]). Never mark a change done without running the suite it touches.
