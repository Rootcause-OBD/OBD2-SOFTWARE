---
titulo: Module discovery — sweep finds modules, catalogue names them
tags: [modules, discovery, can, uds, producto]
categoria: producto
creado: 2026-12-11
actualizado: 2026-12-11
estado: vigente
---

Detail: `docs/dev/module-discovery.md`. Plan in `apps/web/src/lib/module-discovery.ts`; catalogue `packages/schemas/module_catalog.json`.

Scan **finds** modules (TesterPresent `3E 00` / `3E 01`) — read-only, not gated. Registry + family sweeps (11-bit, 29-bit, GM ranges, BMW extended). Other-network modules reported as Other network, never “didn’t respond”.

**Gaps:** Ford HS-CAN2 pins 3/11; Toyota 0x750 sub-address; GM SW-CAN pin 1; some VW 29-bit; older J1850/ALDL. Virtual vehicles use fixed lists for deterministic tests.

Related: [[protocolo-edge-ws]] · [[estado-build-abierto]]
