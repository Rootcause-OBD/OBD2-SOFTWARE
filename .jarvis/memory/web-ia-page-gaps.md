---
titulo: Web IA vs scan-tool pages
tags: [ia, pages, readiness, freeze-frame, vin, wiring]
categoria: ui
resumen: Web ships 6 nav items and 7 job tabs; COMMUNITY scan surfaces (readiness, freeze frame, VIN) exist on Android only.
creado: 2026-12-13
actualizado: 2026-12-13
autor: grok
estado: vigente
---

Shipped web: `/home` `/jobs` `/devices` `/key-programming` `/knowledge` `/workshop` (+ billing, admin). Job tabs: Overview, Live, Modules, Service, Copilot, CAN, Closeout.

`plan_features.json` COMMUNITY keys with no web page: `READINESS`, `FREEZE_FRAME`, `VIN` (header only). Android `dongle/scan.tsx` already reads them.

PLAN 4.3 `WiringTopologyViewer` has no file. Team/sites live inside Workshop cards. No `/settings`, vehicle garage, fleet dashboard, session history, or audit-log UI.
