# RootCause review: 7 December 2026

Base revision: `3243862` (main after PR #70).

## Scope

This review covers the RootCause product only: `apps/` (edge daemon, J2534 bridge, web,
mobile), `services/` (cloud API, AI worker), `packages/`, `infra/`, `scripts/`,
`tools/codegen`, `tools/dev-oidc-provider`, `tools/e2e-real-daemon`, and the
`quickstart`, `package` and `mobile` workflows.

JARVIS is out of scope and was not reviewed: `tools/jarvis-cloudflare/`, the three
`jarvis-*` / `deploy-jarvis-rootcause` workflows, and `docs/jarvis-project-access.md`.
The only JARVIS item here is where the two projects touch (see "Separation").

## Checks run

All in this container. No Docker or PostgreSQL was available, so database-backed
tests were skipped, not run.

| Check | Result |
| --- | --- |
| Rust workspace tests | 195 passed, 2 ignored (hardware) |
| Rust clippy (all targets, `-D warnings`) and rustfmt | Passed |
| Generated-code drift (`codegen-check`) | Passed |
| Cloud API tests | 222 passed, **158 skipped** (need PostgreSQL) |
| AI worker tests | 11 passed |
| Ruff lint and format (both services) | Passed |
| Web typecheck and vitest | 194 passed |
| Web eslint, web dependency check | Passed |
| Mobile typecheck and jest | 213 passed |
| Shared core typecheck and tests | 23 passed |
| Playwright e2e, `infra-gate` | Not run (no Docker or browser here) |

## Findings, most severe first

### 1. Critical: relabelling the protocol gets gated services past the interlock in SILENT

`SafetyInterlock::check()` decides gating with
`policy::classify(req.protocol, req.payload)`, and `req.protocol` is whatever the
client puts in `DiagCommandRequest.protocol`. The channel ignores that label: an
ISO-TP channel sends the payload bytes to the ECU as they are
(`apps/edge-daemon/src/server/ws.rs`, `diag()`; `apps/edge-daemon/src/safety/policy.rs`, `classify()`).
So a gated service labelled with a protocol that does not list it counts as
**Ungated**. It is sent in SILENT mode, with no token, no speed check and **no
audit entry**.

Reproduced against the virtual generic UDS vehicle, in SILENT, with no token:

| Request | Label sent | Result |
| --- | --- | --- |
| OBD mode 0x04 (clear DTCs) | `UDS` or `KWP2000` | Sent; ECU replied `44` (codes cleared) |
| UDS 0x14 ClearDiagnosticInformation | `OBD` | Sent; ECU replied `54` (codes cleared) |
| UDS 0x11 ECUReset | `OBD` | Sent; ECU replied `51 01` (reset) |
| UDS 0x2E, 0x31 | `OBD` | Sent (the simulator refused them with NRC 0x7F; a real ECU in the right session may not) |
| UDS 0x10 0x02, 0x29, 0x87 | `KWP2000` | Sent |

This breaks Rule 3, Rule 5 and A-ENG-4. Any paired client can do it, including a
phone over the LAN listener, and so can a COMMUNITY-tier session that should never
leave SILENT. The existing gate test (`every_gated_service_refused_in_silent_on_every_transport`)
pairs each payload only with its own protocol, so it cannot catch this. The probe
is in `docs/reviews/evidence/2026-12-07-relabel-probe.rs` (an integration test
against the public `DiagChannel` API).

Suggested fix: classify every request against all the protocols its transport can
carry (UDS + OBD on ISO-TP; KWP2000 + OBD on K-line) and apply the strictest
result, instead of trusting the label. Add a gate test that sends every gated
payload under every label on every transport.

### 2. Medium: no Content-Security-Policy or anti-framing headers on the web app

`apps/web/next.config.ts` sets no security headers. The app keeps the 12-hour
session JWT in `localStorage` and drives the daemon's hold-to-confirm actions, so
script injection means token theft plus vehicle actions (within the interlock). A
framed page could also trick someone into a hold-to-confirm. Add a CSP with
`frame-ancestors 'none'` (or `X-Frame-Options: DENY`) and a `connect-src` limited
to the API and `ws://127.0.0.1:8765` / `ws://localhost:8765`.

### 3. Medium: deleting any subscription downgrades the workshop

`apply_stripe_event` (`services/cloud-api/app/services/billing.py`) handles
`customer.subscription.deleted` by moving the tenant to COMMUNITY. It never checks
that the deleted subscription is the tenant's current `stripe_subscription_id`.
The 409 "subscription exists" guard in `create_checkout_session` cannot stop two
Checkout sessions started before either completes. If the second one completes,
cancelling the first later downgrades a paying workshop. Ignore deletions, and
`invoice.payment_failed`, for subscription IDs that are not the current one.

### 4. Medium: concurrent password guesses can get past the lockout

`identity.authenticate` reads `failed_logins`, adds one in Python, and writes the
value back. Parallel wrong guesses all read the same count, so a batch of N only
adds one, and the 5-try lockout does not limit a parallel attacker. There is also
no per-IP limit. The `423` for locked accounts also shows that an account exists,
though sign-up's `409` already does that. Use
`UPDATE ... SET failed_logins = failed_logins + 1 ... RETURNING`, and add
per-IP/per-email rate limiting at the edge.

### 5. Low: the app role can rewrite any user row it shares a workshop with, including `platform_admin`

`diag_app` has full `UPDATE` on `users`. The `users_member_update` policy lets any
workshop update a user who is a member, and users are global. `users_signup` is
`WITH CHECK (true)`. Today only application code stops a workshop from changing
another member's email, password hash or `platform_admin`. As defence in depth,
grant column-level `UPDATE` (display name, last login and similar) to the app role,
and keep `platform_admin`, `password_hash` and the OIDC columns owner-only.

### 6. Low: other hardening

- `/dev-session` with dev login on issues a session for **any existing email**
  (followed by `/switch-workspace`, that is account takeover), and `/dev-grant-plan`
  grants paid plans. Both depend only on `AUTH_ALLOW_DEV_LOGIN`. Refuse to start
  when it is on and `PUBLIC_APP_URL` is not a localhost URL.
- `verify_session_jwt` assumes the decoded header and payload are JSON objects. A
  token whose header is `[]` raises `AttributeError`, which `get_principal` does
  not catch, so a 500 is returned instead of a 401. Check `isinstance(..., dict)`.
- `GET /metrics` is unauthenticated. Restrict it to the scrape network or add a token.
- `quickstart.yml` and `mobile.yml` have no `permissions:` block, so they get the
  repository's default token scope. Add `permissions: contents: read`.
- Dependabot covers GitHub Actions, npm and cargo but not the two Python services
  (`uv.lock`). Add a `uv` (or `pip`) entry for `services/cloud-api` and
  `services/ai-worker`.
- Leases and pairing tokens: `check_times` computes `exp + SKEW_SECS` without
  `saturating_add`. A signed token with `exp` near `u64::MAX` would panic a debug
  build. It is only reachable with a valid signature.

## What looked solid

- Daemon WebSocket handshake: exact Host match, Origin allow-list, Hello-first
  within 5 s, single-use pairing codes, origin-bound cloud pairing tokens, version
  checks, and a 1 MiB message limit.
- Ed25519-only JWS verifier: pinned keys by `kid`, `alg` other than EdDSA refused,
  `crit` refused, `verify_strict`, and audiences separated for lease, pairing and
  immobiliser tokens.
- LAN listener: device secrets stored hashed and compared in constant time; Origin
  and Host checks; per-IP failure guard.
- Cloud API: tenant from the signed session plus a database lookup, never the body;
  ENABLE + FORCE RLS on every tenant table; transaction-scoped tenant setting;
  Stripe signature verification and event idempotency; open-redirect-safe Checkout
  URLs; gzip inflation only after the session verifies, with compressed and
  inflated caps; LLM citations filtered to the evidence the model was given.

## Separation of RootCause and JARVIS

RootCause code has no dependency on JARVIS. Nothing in `apps/`, `services/`,
`packages/`, `infra/`, `scripts/` or the justfile references it, and the pnpm and
cargo workspaces do not include it. They are coupled in three places only:

- **Same repository.** `tools/jarvis-cloudflare` (about 1.7 MB) and three JARVIS
  workflows live in this repo. 18 of the last 20 non-merge commits on `main` touch
  only JARVIS files, so RootCause's history and CI runs are mostly JARVIS activity.
- **Write access to RootCause.** `jarvis-code-runner.yml` runs every 5 minutes with
  `contents: write`, `pull-requests: write`, `actions: write` and `id-token: write`.
  An optional `JARVIS_GITHUB_TOKEN` can also edit workflow files and trigger
  downstream workflows. JARVIS can therefore change RootCause's CI and release
  pipeline, including `package.yml`, which reads the signing secrets.
- **Shared status docs.** `docs/status.md` tracks JARVIS deployment drift next to
  RootCause build status.

For full separation: move JARVIS to its own repository. Give it a fine-grained
token for this repo with pull-request rights only (no workflow-file or `actions`
scope). Protect `main` and the release environment so its changes need human
review. Move JARVIS status out of `docs/status.md`.

## Not covered

- Database-backed tests (RLS, sync, billing persistence), Playwright e2e and the
  infrastructure gate: these need Docker or PostgreSQL. CI runs them.
- Line-by-line reading of every module. This review prioritised the safety
  interlock, daemon authentication, cloud authentication and tenancy, billing and
  the CI configuration. The HAL adapters, simulators, heuristics, mobile native
  module and most UI screens were only spot-checked.
- Hardware and real-vehicle behaviour (A-ENG-10) remains open, as `docs/status.md` says.
