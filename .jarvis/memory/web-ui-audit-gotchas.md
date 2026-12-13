---
titulo: Web UI audit gotchas (fixed positioning, phone top bar, headless Chromium)
tags: [ui, phone, drawer, backdrop-blur, playwright, chromium, audit]
categoria: ui
resumen: position:fixed inside the blurred sticky header is clipped to it; the phone top bar has ~0 px to spare; headless Chromium needs ~/.cache/rc-chromelibs on LD_LIBRARY_PATH.
creado: 2026-12-13
actualizado: 2026-12-13
autor: Claude Code #1
estado: vigente
---

- The app header is `sticky … backdrop-blur`. `backdrop-filter` makes it the containing block for `position: fixed`, so any overlay rendered inside it (the phone menu was) is clipped to the header's height. Portal overlays to `document.body`.
- At 360–390 px the top bar (menu, workshop, device chip, safety badge, account) fits with only a few px to spare. Anything new there must be checked at 360 px; `e2e/phone-layout.spec.ts` guards it. Plan/usage and lease live in the phone menu and, below xl, the sidebar (`ShellStatus` in `AppShell.tsx`).
- `cx` only joins class names (no tailwind-merge), and `Badge`'s own `inline-flex` beats `hidden`: put breakpoints on a wrapper span.
- Headless Chromium here lacks system libs (`libnspr4.so`). Run Playwright with `LD_LIBRARY_PATH=$HOME/.cache/rc-chromelibs/root/usr/lib/x86_64-linux-gnu:$HOME/.cache/rc-chromelibs/root/lib/x86_64-linux-gnu`.
- `.env` (and `.env.example`) point `VIN_HMAC_KEY_REF`/`LEASE_SIGNING_KEY_REF` at `secretsmanager://`, which local dev can't resolve: POST /jobs returns 500. Locally use `VIN_HMAC_KEY_REF=env://VIN_HMAC_KEY` with a dev key.
- Next 15 shares `.next` between `next dev` and `next build`: stop a dev server before building for e2e.
