# Audit and remediation: open findings across the repo, 11 December 2026

- **Scope:** every open item in `docs/status.md` and `docs/reviews/*`, plus a full run of every suite on `main` at `f1bc7e8`.
- **Rule followed:** fix the cause. Where the honest fix was to remove something that only looked done, it was removed, and the docs now say so.

## What the baseline run found on `main`

| Check | Result on `f1bc7e8` |
| --- | --- |
| Rust workspace | **Didn't compile**: `TokenRecord` isn't `Clone` (`safety/interlock.rs`). The commit was never built: this WSL has no C toolchain. |
| Cloud API | 1 failure: the signing fixture drifted (see below). |
| Cloud API lint | `ruff format` failed on `app/api/deps.py`. That's the same failure that kept CI red for days in November. |
| Mobile | 1 failure: a stale wording assertion. |
| Web, core, ai-worker | Green. |
| Web e2e | 1 failure: `/devices` overflows a phone screen (442 px on 412 px). |

## Fixed

| Commit | Finding | Fix |
| --- | --- | --- |
| 14dcaa5 | The session kid was copied at import, so it drifted from the edge kid. A dedicated session key with no `SESSION_SIGNING_KID` put two different keys under one kid in the JWKS. Kid-less session tokens were accepted. The key split had no tests. | The kid is resolved at call time. A dedicated key needs its own distinct kid, otherwise signing and verifying fail closed. Only the current kid is accepted. Tests added; fixture regenerated for the `tv` claim. |
| 14dcaa5 | `deps.py` failed the lint gate. | Formatted. |
| cb0d767 | The daemon didn't compile. | Fixed without the clone. `token_lifecycle` now pins the documented semantics: a mismatch keeps the token for its own request and it stays single-use, and a matched token whose preconditions fail is spent. 214 Rust tests pass; clippy and fmt are clean. |
| d242492 | **The schematic enqueue never ran.** `celery` isn't a cloud-api dependency, and a catch-all hid the ImportError. It also parsed untrusted PDFs in the API request (against A-ENG-8), and a queued row would have stayed `PROCESSING` forever. | Reverted. Uploads stay `UPLOADED` until ADR-B. `status.md` corrected. |
| d242492 | `/auth/dev-session` ignored `token_version`, so after a sign-out dev sessions were revoked the moment they were issued. Logout had no tests. | Goes through `_issue`. Revoke tests added (these need Postgres, see below). |
| fd4ddfd | The Kotlin Bluetooth `SendGuard` is a hand copy of the policy (against Rule 3). | A parity test fails if the copy drifts from `safety_policy.json` or `sendGuard.ts`. Mutation-checked. |
| afeafdb | The audit `seq` (`Date.now()*10`) collided across tabs. The server then rejects the whole batch (409) and the recorder only logged a warning, so **gated-action audit rows were lost** (A-CEO-4). | Seqs come from a high-water mark shared across tabs under a Web Lock. On a seq-conflict 409 the client re-stamps and resends. |
| 95c403f | The rules engine computed and discarded an embedding on every diagnosis (architecture audit #11). | Removed. Tests forbid the rules engine from embedding. |
| 9ac0ba7 | The diagnosis reported `bge-small` while running on the hash fallback. | Reports the configured model. |
| c16441e | The Linux installer assumed `dialout` (Arch uses `uucp`). | The serial group is detected (or set with `OBD2_SERIAL_GROUP`). The install fails if there's none. |
| b26eaef | `architecture.md` still said "Task 0.1" and drew unconnected parts as connected (#3, #4, #14). | Redrawn as built. |
| d4650b6 | No security headers (#7). | CSP (connect-src limited to self, the API and the loopback daemon), `frame-ancestors 'none'`, `nosniff`, referrer and permissions policies. An e2e spec proves cross-origin exfiltration is blocked and the app runs with zero violations. |
| f8b6bd3 | `/devices` overflowed on phones. The safety badge's `hidden` class lost to `Badge`'s own `inline-flex`. | A compact badge on phones, always visible. |

**Verification:**
- Rust: 214 tests passed, plus clippy and fmt.
- Cloud API: 241 passed, 176 database tests skipped (Docker was down).
- Web: 210 tests passed; e2e 39/39 against a production build and the real debug daemon.
- Mobile: 226 passed.
- `just lint` is green.

## Still open: needs the owner, hardware or infrastructure

| Item | Why it isn't fixed here |
| --- | --- |
| Database tests, including the new logout tests | Docker Desktop's WSL integration broke after a restart (`ubuntu.sock` missing). Restart Docker Desktop, then run `just infra-up` and `cd services/cloud-api && uv run pytest`. |
| No C toolchain in this WSL | `sudo apt install build-essential`. A user-level zig workaround is in `.jarvis/memory/toolchain-sin-cc-wsl.md`. |
| ADR-B: the schematic → graph store (Neo4j or Postgres) | A product decision; the pipeline stays unconnected until it's made. |
| Device-bound leases | The web never sends `dongle_id`, so leases carry no `rcid` and are portable for their life (≤ 12 h paid). Binding needs a daemon-generated ID in the protocol, and a per-tenant device limit, which is a pricing decision. |
| Deployable cloud (#4) | Choosing images and infrastructure as code for AWS ap-southeast-2 is an owner call. |
| Production signing key, code-signing certificates, release environment | Owner secrets. |
| A-ENG-10 bench run, staging alert drill, physical phone, real-car catalogue checks | Need hardware or staging. |
| Public repository (#5) | Owner decision. |
| `ws.rs` split (#8), daemon-side discovery (#10), HS-CAN2 and Toyota sub-addressing | Planned protocol work, not defects. |
| Uncommitted same-origin proxy (`next.config.ts` rewrite and `config.ts` default `""`, another agent's work) | When it lands, the e2e stand-ins that intercept `127.0.0.1:8000` must move to same-origin `/api/v1`, or the e2e suite fails. |
| `car_diag.py` at the repo root (staged, not committed) | Someone's LM Studio experiment. It doesn't belong in the product tree. |
