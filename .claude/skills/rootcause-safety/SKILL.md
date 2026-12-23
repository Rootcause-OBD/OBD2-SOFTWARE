---
name: rootcause-safety
description: Enforce RootCause edge safety contracts (SILENT, SafetyInterlock, safety_policy.json). Use before any vehicle/daemon write path, safety UI, or protocol change.
---

# RootCause safety

- Only modes: `SILENT` | `ACTIVE_CONFIRMED`.
- Gated services come **only** from `packages/schemas/safety_policy.json`.
- Every transport must call `SafetyInterlock::check()` once — no per-transport copies.
- Fail closed if speed/battery/token unknown.
- Unsupported checks → `INFO: not supported` (never Pass).
- Read `.jarvis/memory/seguridad-edge-daemon.md` and `docs/PLAN.md` Rule 2–7 before editing adapters.
