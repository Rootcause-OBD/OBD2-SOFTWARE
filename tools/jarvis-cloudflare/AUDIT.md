# JARVIS Control Plane — Architecture, Drift & Security Audit (2026-12-05)

## 1. Workspace Isolation Boundary
- **Workspace A (RootCause OBD-II Platform):** `apps/`, `services/`, `packages/`, `infra/` (PostgreSQL + RLS, Neo4j, Rust `edge-daemon`, web & mobile apps).
- **Workspace B (JARVIS Control Plane):** `tools/jarvis-cloudflare/` + `.github/workflows/jarvis-*.yml` + `.github/workflows/deploy-jarvis-rootcause.yml` (Cloudflare Worker `jarvis-rootcause`, D1 `rootcause-jarvis-v2` & `rootcause-jarvis-knowledge`, Ollama Cloud + Workers AI fallback).
- **Verdict:** Strictly separated at the runtime, database, and secret-store levels. Missions (`mission-api.mjs`) hard-bind `MISSION_WORKSPACE = 'rootcause'` server-side and never touch Workspace 002 or the staging pilot D1 database.

## 2. Security Controls Verified
- **Owner Session & CSRF:** `__Host-jarvis` (`HttpOnly; Secure; SameSite=Strict`) hashed with SHA-256 in D1 `sessions`; mutating routes enforce exact `Origin` match and `X-Jarvis-Request: 1` (`worker.mjs:90`).
- **Secret Storage:** Provider API keys (`ollama`, `github`, `stripe`, business connectors) are AES-GCM encrypted via `seal()`/`unseal()` (`credentials.mjs`) and never returned to the browser or runner.
- **Runner Authentication:** `/api/runner/*` verifies GitHub Actions RS256 OIDC tokens pinned to `Rootcause-OBD/OBD2-SOFTWARE` (`repository_id = 1463737570`, `repository_owner_id = 364338788`, `refs/heads/main`) (`runner.mjs:23–33`).
- **SSRF & File Traversal:** `web.mjs` blocks private/link-local/metadata IPs on every redirect hop; `project-path.mjs` and `apply-edits.mjs` block `.env`, keys, `.git`, traversal, and symlinks escaping checkout.

## 3. Audit Findings & Remediations

| # | Severity | Location | Finding | Remediation |
| --- | --- | --- | --- | --- |
| 1 | **High** | `worker.mjs:38` | `quota()` returned early unless key started with `login:` or `setup:`, making `brain-manual`, `connector-save:*`, `model-select`, `github`, `stripe`, and `connector:*` rate limits complete no-ops. | Removed the early-return bypass so all named rate-limit keys enforce sliding-window D1 counters. |
| 2 | **High** | `runner.mjs:37–47` | Production drift removed concurrent and daily job caps even though the UI still advertised *"8 runner jobs/day, 3 active or queued"*. | Restored configurable execution limits (`maxConcurrentJobs`, `maxDailyCodeJobs`, `maxDailyGstackRuns`) managed in Unified Settings and enforced in `queueJob()`. |
| 3 | **Medium** | `assets.mjs` & `worker.mjs` | Capabilities were split across 5 disconnected systems (`GSTACK`, `CATALOG`, `skills`, `connections`, `integrations`) with no enable/disable switches, search, or pack management; `Settings` was buried in a 22-page drawer and hardcoded `Kimi K2.7 Code`. | Added `registry.mjs` (Codex/Claude/Antigravity-style Skills & Plugins registry with D1-persisted toggles) and `settings.mjs` + Unified Settings & Skills/Plugins UI. |
| 4 | **Medium** | `MISSION-COMPLETION.md` | Autonomous Missions v1 had state machine + API + UI, but lacked the credential-free isolated executor, durable SHA-256 evidence verifier, scheduler lease recovery, and separate owner-gated draft-PR publisher. | Added `mission-runtime.mjs` implementing all four host components with strict candidate-digest binding and zero reuse of the privileged Bash runner. |
| 5 | **Low** | `project-tools.mjs:16,29` | Hard dependency on external `rg` binary caused `ENOENT` failures on Windows/minimal environments without `ripgrep`. | Added a pure-Node `fs` fallback honoring `safePath` and `projectPath` whenever `rg` is unavailable. |
| 6 | **Low** | `.github/workflows/jarvis-reconciliation-checks.yml` | Only ran on pushes to `jarvis/reconciliation-2026-12-03`, not `main`. | Added `main` to `push.branches` so every merge to `main` enforces syntax and regression suites. |
