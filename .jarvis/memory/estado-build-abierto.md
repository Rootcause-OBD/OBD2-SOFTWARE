---
titulo: Build status snapshot — Done vs still open
tags: [status, backlog, hil, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

From `docs/status.md` (read the file for evidence; this is a map):

**Done (software):** 0.1–0.2, Phase 1 (1.1–1.4), 2.1–2.3, 3.1–3.3, 4.1–4.3, 5.1–5.2, phone LAN pairing stack, module discovery software path (6.2 built).

**Still open / hardware:**
- A-ENG-10 HIL: real STN2120 / K+DCAN / J2534 on cars; real-car catalogue confirmation.
- Ford HS-CAN2 pins 3/11; Toyota sub-addressed ECUs; GM SW-CAN; some VW 29-bit schemes.
- Physical Android phone Wi-Fi camera pair not verified in sandbox.
- Session-flow “reload keeps vehicle connected” e2e can flake on main.

Agents: prefer fixing verified software gaps; do not claim real-car coverage without hardware evidence.

Related: [[plan-rule-1-orden]] · [[module-discovery]] · [[lan-phone-access]]
