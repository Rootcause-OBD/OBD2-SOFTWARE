---
titulo: DESIGN.md — Night Cab industrial UI rules
tags: [design, ui, a11y, night-cab, diseno]
categoria: diseno
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Source: `DESIGN.md`. Night Cab default: bg `#0C0F14`, Autel red `#E0242F`, diagnostic blue `#2B7FFF`. Daylight Glare mode for yards. Touch ≥44px; WCAG AA; severity by icon+text+color; keyboard operable (A-DES-6).

Session flow (A-DES-1): Connect → Identify → Auto-scan → Session overview → Live / CAN / Copilot. Safety confirm: name action+ECU+consequence, 1.5s hold (A-DES-3). Copilot: HIGH/MEDIUM/LOW bands with evidence IDs, not raw % (A-DES-4). CAN studio supports 11-bit and 29-bit (A-DES-7).

Brand assets: `apps/web/public/brand/rootcause-*.svg`.

Related: [[arquitectura-rootcause]]
