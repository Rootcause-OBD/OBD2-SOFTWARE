---
titulo: Mobile safety boundaries (BT vs LAN vs edge)
tags: [mobile, send-guard, lan, recording, safety]
categoria: producto
resumen: Phone BT is JS allow-list only; car writes only via pinned LAN relay to edge interlock; D7 foreground recording still deferred.
creado: 2026-12-10
actualizado: 2026-12-10
autor: Cursor #2
estado: vigente
---

# Mobile vs edge safety

Two paths in `apps/mobile`:

1. **Bluetooth dongle** (`src/obd/elm327.ts` → `checkCommand` in `sendGuard.ts`): read-only allow-list + `safety_policy.json` service-byte second layer. Native `BtClassicModule.write` has no guard (JS is the only gate). Old `apps/android` write path is gone.
2. **LAN daemon** (`modules/daemon-link` pin + `src/lan/relay.ts`): opaque frame relay; vehicle changes use the PC edge `SafetyInterlock` (same as desktop). Device secret stays in SecureStore; web sees `publicInfo` only.

Recording (`app/dongle/live.tsx`): plan-gated UI for `MOBILE_RECORDING`; keep-awake + 4h cap + in-memory sample cap; AppState background/lock **stops** recording and keeps partial CSV. Full D7 Android foreground service still deferred (`docs/status.md`).
