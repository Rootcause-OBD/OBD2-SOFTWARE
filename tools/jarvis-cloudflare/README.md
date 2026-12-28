# Jarvis RootCause project access

This directory is the reconciled build source for the RootCause Worker and its
execution runner. `deployed/` is an immutable historical export of v3.8.2, not
a deploy target. Production HQ currently serves the Linux workspace UI and
`LINUX_TERMINAL` binding from this tree (see `LINUX-WORKSPACE.md`). Do not
deploy a `main` tree that lacks that binding over production. After this
source is on `main`, deploy only through
`.github/workflows/deploy-jarvis-rootcause.yml`. That workflow packs
`assets.mjs` from `ui/` before Wrangler deploy and fails if the packed module
drifted. Confirm live `/app.js`, `/style.css` and `/preview.js` match `ui/` with
`scripts/check-live-assets.sh`. `/health` still reports `3.8.2` and is not a
release signal. Run the read-only reconciliation CI gate and verify staging
before considering release. The Worker remains owner-authenticated;
anonymous visitors cannot queue jobs, change permissions or use stored connections.

## What Jarvis can do

In **Settings → Upgrade control → Full project access**, owner requests can create,
edit and delete repository files without a second approval. Jarvis reads source,
prepares exact edits at a pinned revision and queues a job. GitHub Actions applies
the edits, runs the selected checks, commits to `jarvis/<job-id>` and creates a
draft pull request when GitHub permits it. A failed check prevents a patch push.

The scheduled observer still performs research and planning. Only owner requests
authorize implementation and project shell commands. Manual and semi-autonomous
modes remain available, as does the pause switch.

Examples in chat:

Type `/` in the chat composer (or click its `/` button) to browse every saved
skill, custom skills, project tools, workspaces and connected provider tools.
Keep typing to filter, use the arrow keys to move, Enter or Tab to choose, and
Escape to close. Selecting an execution tool fills the message; it does not
execute anything until you send it.

* `Fix the login error in apps/web/src/...`
* `Run the web tests`
* `run task: git-status` (allow-listed named tasks only; see `RUNNER-SECURITY.md`)
* `run task: api-test tests/test_billing.py`

Project tasks are allow-listed named tasks (`runner-tasks.mjs`), spawned without
a shell in a credential-free, read-only GitHub Actions checkout of a pinned main
revision. They report their exit status and Actions log, and they never run on the
owner's PC. JARVIS cannot run free-form shell, merge pull requests, start
workflows or push to `main`. Code changes publish only to a new `jarvis/<job id>`
branch with a draft pull request. See `RUNNER-SECURITY.md`.

## gstack in Jarvis

The integration imports all 63 skills from the same gstack revision as the
installed Claude setup: `1.101.0.0`, commit
`12bd33b648db98b981b480572bec1ac9eae34177` of
[garrytan/gstack](https://github.com/garrytan/gstack). The upstream MIT license is
included in `GSTACK-LICENSE.txt`.

Use `/review`, `/qa`, `/office-hours`, `/plan-eng-review`, `/ship`, or any other
listed skill directly in chat, or choose it from the `/` menu. `/gstack review`
and `/gstack-review` are accepted too. `/build-check` maps to this version's
`/verify` skill. Generic Jarvis playbooks remain separate from the gstack group.

These are executable workflows: GitHub Actions installs the pinned gstack runtime
and its CLIs, runs `gstack-skill-start`, and provides Read, Write, GitDiff, RunTask (allow-listed tasks, no shell), Skill,
AskUserQuestion and bounded specialist Agent tools. The runner reads the actual
upstream instructions and referenced sections. Kimi K2.7 Code drives chat, planning and
the gstack loop through Ollama Cloud's `https://ollama.com/v1/messages` endpoint.
In **Model API → Ollama Cloud**, create an API key at
<https://ollama.com/settings/keys> and use **Verify & save**. This makes one small
inference request to verify model access before encrypting the key in the existing
owner-only integration store. Keys are never returned to the browser or runner.
The optional `OLLAMA_API_KEY` Worker secret takes precedence over a saved key.

The active model is configurable. **Model API** lists the selectable Ollama Cloud
models (Kimi K2.7 Code is the default) and the current choice; **Verify & use this
model** POSTs `/api/model`, which runs one small connection check against the chosen
model with the saved key and only stores the selection if that check passes, so an
unavailable or mistyped model is rejected with the provider's own error and the
previous model stays active. The selection is kept in the `ollama` integration's
config and resolved per request; any custom model id is accepted subject to the same
live check. Assistant turns are tagged with the model that produced them, so signed
reasoning from a different model is never replayed after a switch (only visible text
carries over), matching the existing cross-model checkpoint behaviour.
Ollama account usage/credits apply; Cloudflare AI Gateway credits and Claude
subscriptions are not used. Ordinary permitted read-only chat can fall back to the existing labelled
Cloudflare Workers AI response; tools, code writes, and explicitly selected
business-connector answers do not silently fall back.
Browser work uses gstack's headless browser on the runner, with a fresh session.

Reports appear automatically in the same chat. A workflow question pauses the
task; reply in that chat to resume its saved transcript and text-file checkpoint
at the original source revision. Source changes run the corresponding platform
checks before the runner publishes a review branch. A run is limited to 24 model
calls, 40 changed text files and a 180KB checkpoint. Per-workflow bounds remain enforced; ordinary chat and new workflow requests
have no fixed daily request cap in the recovered Worker. Provider account,
capacity and cost limits still apply. Telemetry and automatic upstream updates are off.

The Ollama adapter translates parallel tool calls/results to Anthropic Messages
and preserves the current model's native blocks during ordinary tool round trips.
Legacy Sonnet checkpoints retain visible text/tool evidence and discard foreign
signed reasoning when moved to Ollama.
Compaction retains the original task and latest owner answer, keeps complete
tool exchanges, and clears stale signed reasoning when the conversation prefix
changes. Resumption rebuilds the host instructions and resets signed reasoning
while preserving source evidence and saved edits. Runner inference requests allow
up to two minutes. Billing/capacity failures pause tasks with the checkpoint saved;
truncated tool responses are never executed. Funding is required for a live
Ollama workflow verification. Missing keys, invalid credentials and capacity
failures have distinct setup/retry messages and preserve resumable tasks.

## Chat delivery

The owner's message is saved before any repository retrieval or model call. Every
turn then ends with a saved assistant entry: the reply, or an explicit note that no
reply was completed (provider outage, timeout, invalid patch, missing connection).
A conversation is never left with an unanswered message.

The chat client requests `POST /api/chat` with `stream: true` and receives
server-sent events: `saved`, then `status` (progress such as reading source),
`delta` (live text from Ollama's streamed Messages API), optional `reset` (an
output-limit retry replaced the preview), and finally `done` with the saved reply
or `error`. The `done` reply is authoritative. Clients that omit `stream` get the
previous JSON response unchanged.

Only visible text is streamed. Tool calls, structured code edits and patch JSON are
always read whole, validated, and never shown or executed when truncated. Streams
have a 30-second idle timeout (24 seconds on the fast chat path) within the
existing overall budget. If the provider drops mid-reply, the visible part is saved
with an "interrupted" marker; with no visible text, the existing labelled Workers AI
fallback applies to read-only chat only. After a browser disconnect the turn is
continued under `ctx.waitUntil` for up to ~30 seconds (a Cloudflare limit, not
indefinitely); a reply that lands in that window is saved. The server writes the
assistant row as pending before the turn and settles it on completion, so a
reply that never completes shows as interrupted rather than leaving the owner's
message unanswered, and the client polls the thread (matching the saved reply
id) to pick up a reply saved after the stream dropped. Live streaming against Ollama Cloud still needs verification with a funded
key in staging; a provider that ignores `stream: true` is handled as one delta.

## Coding agent tools and permissions

Use `/agent <task>` (also `/code <task>`) to run a multi-step project task with the
real gstack router and tool loop. The slash menu includes Coding agent. The runner
has ListFiles, SearchText, Read, Edit, Write, GitDiff, RunTask (allow-listed tasks, no shell), UpdatePlan, AskUserQuestion,
Skill and bounded specialist Agent tools. Search excludes secret paths, Edit
requires one exact unique match, and plans survive checkpoints/resumption and
appear in chat while the workflow runs. Plans alone do not count as execution
evidence. Existing test profiles and branch/PR publication rules still apply.

**Settings → Agent tools and permissions** describes the active project mode and
scope. Full project access covers the fixed Rootcause GitHub repository and its
runner's allow-listed tasks and draft pull requests. Merges and deployment workflows are done by Jack in GitHub.
Local PC files, native desktop control and Codex-connected apps require separate
connections; Codex's built-in product features are not inherited by this app.

iPhone/Xcode workflows, the owner's desktop cookies, authenticated Claude/Codex
CLI reviews, image generation and other provider integrations require their own
devices or credentials. Those requirements are shown in the menu. Listing a
skill does not claim that these external dependencies are connected.

Refresh the catalog deliberately with
`node tools/jarvis-cloudflare/import-gstack.mjs <installed-gstack-directory>`.
When changing the revision, update the pinned workflow checkout and cache key,
run the integration tests, and verify a live workflow before deploying.

## Execution identity and provider access

The workflow `.github/workflows/jarvis-code-runner.yml` is least-privilege and
separated into claim, execute, gstack and report jobs. It uses single-use GitHub
OIDC identity, verified against the exact repository ID, owner ID, workflow, main
branch, an actor allow-list and the `jarvis-runner` environment, plus an optional
HMAC request signature. It polls every 15 minutes, and the Worker can dispatch it
sooner. No personal access token is used. `JARVIS_GITHUB_TOKEN` is obsolete:
delete it and revoke the token. Full details, configuration and kill switches are
in `RUNNER-SECURITY.md`.

Cloudflare and other provider credentials belong in the deployment workflow's
secrets. Existing encrypted read-only business integrations remain read-only.
Local uncommitted changes are not available to a cloud runner until published.

## Business connectors & pulse automation

Settings → Connections lists GitHub, Stripe (test mode only), and 16 other
read-only SaaS connectors. Cards show **Connected** or **Disconnected** only —
Check / Review stay disabled until a scoped credential is verified and saved to
D1 (AES-GCM via `ENCRYPTION_KEY`). Slash-menu connection entries appear only for
connected providers.

**Business pulse** (opt-in in Settings → Execution) samples up to five already
connected connectors on the Worker cron (~6 hour cooldown), writes a bounded
memory + activity row, and never emails, charges, refunds, or triggers n8n.
Owner can also `POST /api/connections/pulse`. Status inventory:
`GET /api/connections/status`.

Jack pastes credentials in the HQ UI (not Worker `wrangler secret` for per-
provider SaaS keys). Short-lived OAuth tokens (Xero / Google / Meta) must be
re-pasted when Check fails — there is no automatic OAuth renewal.
Product `STRIPE_SECRET_KEY` / live Resend send keys are **not** reused here.

## Checks

Run `node --test tools/jarvis-cloudflare/tests/project.test.mjs` from the repository
root. These tests cover owner authentication, execution policy, exact edit
application, deletion checks, path and symlink handling, queueing, runner identity,
and chat-to-execution behavior. Platform profiles run the relevant existing checks.

The recovered Worker has no eight-jobs-per-day or three-outstanding-jobs cap.
Execution is serialized and lease-bound. Queued work can be cancelled in Jarvis.
Stop a running job in GitHub Actions.


## Autonomous mission controller

The existing mission state machine and coordinator from PRs #30–31 are included
with their regression tests. See `MISSIONS-V1.md` and `MISSION-COMPLETION.md`.
Do not run unattended missions in the privileged GitHub Actions runner.

`mission-api.mjs` adds the owner-authenticated routes the spec left open, over
the existing `missions-v1.mjs` engine and its `jarvis_missions_v1` D1 table
(created lazily and idempotently):

- `GET /api/missions` — list the owner's missions.
- `POST /api/missions` — create a mission `{objective, steps, baseSha?, hours?, maxSlices?, maxRepairs?}`.
- `GET /api/missions/:id` — read one mission.
- `POST /api/missions/:id/control` — owner lifecycle `{action: "pause"|"resume"|"cancel"}`.

The scope (owner + workspace, fixed to `rootcause` — never Workspace 002) is
derived server-side from the authenticated session and injected; any owner or
workspace in the request body is ignored. The API exposes only these owner-safe
operations and a projection that omits the active slice's lease key. The
executor-facing coordinator (`advanceMission`/`resultEvent`) is deliberately
**not** routed, so creating or controlling a mission records state only: it does
not start an executor, call a model, publish code, or deploy.

The owner dashboard over this API lives in the signed-in web app at
`/dashboard/missions` (the **Missions** workspace in the sidebar). It lists the
owner's missions with their step progress, budgets and recent transitions,
creates a mission from a guided step builder (objective + ordered steps, with
optional budget overrides), and offers the pause/resume/cancel controls — each
shown only when the mission's state allows it. It renders the API's projection
only and performs no privileged action itself.

Activating unattended execution (isolated executor, scheduler, trusted result
adapter, checkpoint storage) remains the open work in `MISSION-COMPLETION.md`.

## Dedicated Linux smoke runner (staging pilot)

The opt-in separate staging pilot sends **smoke checks**
to a dedicated Linux host without dispatching or waiting for GitHub Actions.
The host polls every three seconds while idle. Other checks, coding sessions,
edits and PR publication still use the existing Actions lane. Do not use this
pilot as a production deployment or enable it in Workspace 002.

The isolated lane runs an **allowlisted** set of checks, defined by
`DEDICATED_CHECKS` in `dedicated-policy.mjs` (currently node-only: `smoke` runs
the core test file, `tests` runs the full `tools/jarvis-cloudflare/tests` suite).
A `kind:'check'`, `profile:'smoke'` job may carry `[{check:'<id>'}]` to select one;
an absent selector means `smoke`, so existing jobs are unchanged. The server
validates the selector at queue time and verifies the runner's reported command
matches the job's selection, and every check runs in the same hardened sandbox
(no network, read-only source, dropped capabilities, non-root, resource-limited),
so this is not a privilege change — only more allowlisted read-only checks in the
same envelope. Adding a non-node check requires the pinned `JARVIS_SMOKE_IMAGE`
to include that toolchain; do not add a command the image cannot run.

The lane also runs **isolated verification** (`kind:'verify'`): it applies an
approved, still-pending proposal's edits to the extracted checkout and runs the
full jarvis suite, so the owner can confirm a change passes before publishing it.
`POST /api/runner/verify {id}` loads that proposal server-side (the client never
supplies the edits), accepts only **agent-profile** proposals — the only ones the
offline, node-only sandbox can run — and queues a fresh verify job without
consuming the proposal. The edits are applied on the host as pure text
find/replace (no project code runs there, via the shared `apply-edits.mjs`), then
the patched tree is streamed into the same hardened sandbox. A verify job is
reserved for the isolated lane: Actions never claims it (it cannot apply the
edits), and the lane **never commits, pushes or opens a PR** — publication stays
in the Actions lane with its safeguards.

1. Use a **new** RootCause test Worker named `jarvis-dev-runner-pilot` with
   its own synthetic database and workers.dev hostname. Do not repurpose the
   existing release-gate sandbox or deploy this branch over production.
   When ready, enable `JARVIS_DEDICATED_SMOKE=1` and set a new
   `JARVIS_DEDICATED_SMOKE_TOKEN` (64 lowercase hex characters from a secure
   generator) as a secret on the `jarvis-dev-runner-pilot` Worker only.
2. On a dedicated Linux host, install Node 24, Git and rootless Docker. Keep a
   local clone/mirror of the fixed RootCause repo using a **read-only**
   credential or deploy key. Use a pre-pulled, reviewed Node 24 image with
   `/bin/sh`, `bash`, `tar` and `rg` (ripgrep). Pin either its registry digest or
   its immutable local image ID. No registry upload is required. Keep service configuration,
   runner source and the mirror outside any container. Do not colocate
   production credentials or workloads.
3. Run `node tools/jarvis-cloudflare/dedicated-smoke.mjs` from the trusted
   runner installation, with the staging secret plus
   `JARVIS_SOURCE_MIRROR=/absolute/path/to/rootcause` and
   `JARVIS_SMOKE_IMAGE=...@sha256:...` (registry) or `JARVIS_SMOKE_IMAGE=sha256:...` (local) in service configuration. Set no GitHub
   write credentials. Check rootless Docker's resource-limit support before
   testing. Use a service manager for restart and logs.
4. Queue a smoke check through the separate pilot's approved staging administration path. Check Code
   runner for the result and exit code and the host service logs for detailed
   output. Confirm a deliberately failing smoke test reports failure before
   expanding scope. There is no billing, merge, deployment or PR capability
   on this lane.

The service verifies the requested commit is in GitHub main's fetched history.
It sends a Git archive into a fresh, non-root container with no network,
host mount, inherited credentials or writable image filesystem. Smoke output
goes to host logs; the app receives the check name and exit code. Removing the
staging flag disables the pilot's claims; production GitHub Actions is independent. Pause the app runner
and let any claimed smoke job finish before removing the flag.

### Reproduce the verified Cloudflare pilot

This repository includes the deployed staging entry point in `pilot.mjs`, a
fresh-database initializer in `pilot-schema.sql`, and an intentionally disabled
`wrangler.pilot.example.toml` template with no credentials or live binding IDs.
The initializer is safe to rerun on the **pilot** database: it does not delete
data, seed jobs, or change an existing enable/disable flag. Never point this
configuration at production or Workspace 002.

The pilot Worker exposes only health, authenticated smoke-job claims, and
authenticated results. It does not expose the full JARVIS UI, production
routes, or write access to Git. Enqueue the single check through the approved
staging administration path, with kind `check`, profile `smoke`, and a pinned
commit from RootCause main. Before starting, verify the dedicated D1 binding,
set a **new staging-only** `JARVIS_DEDICATED_SMOKE_TOKEN` as a Worker secret,
then explicitly enable the staging hostname, Worker flag, and staging queue.
Use the runner's `--once` option for verification. After the result is
recorded, pause staging job intake and stop the temporary laptop service.

Live proof: a job queued in the pilot D1 database was claimed by the laptop's
rootless Docker runner, ran 44/44 passing tests at RootCause main `329c2d4`,
and recorded exit code 0 back in the pilot database. Unauthenticated claims
returned HTTP 401. The cloud job intake is paused after that proof; regular
coding jobs have not moved over. See [draft PR #32](https://github.com/Rootcause-OBD/OBD2-SOFTWARE/pull/32).


## Unified Skills & Plugins Registry & Settings Hub (Codex / Claude / Antigravity Architecture)

JARVIS organizes capabilities and controls into clean, modular boundaries while remaining strictly isolated from **Workspace A (RootCause OBD-II Platform)** and **Workspace 002**:

- **Skills & Plugins Registry (`registry.mjs`, `/api/plugins`, `/api/plugins/toggle`, `hub-ui.mjs`):**
  - Unifies capability packs (`pack:gstack`, `pack:playbooks`), core agent tools (`tool:repo-read`, `tool:code-patch`, `tool:project-shell`, `tool:web-fetch`, `tool:voice`), all 106+ playbooks/gstack/custom skills, and 18 read-only connectors.
  - Persists enable/disable state in D1 (`jarvis_plugin_state`, lazy idempotent init) and enforces toggles across `/api/chat` and the `/` command palette (`slash-menu.mjs`).
- **Unified 5-Tab Settings Hub (`settings.mjs`, `/api/settings`, `/dashboard/settings`):**
  - **General & Workspace** · **Models & Providers** · **Skills & Plugins** · **Execution & Safety** · **Connections & Secrets**.
  - Enforces configurable queue & daily job guardrails (`maxConcurrentJobs`, `maxDailyCodeJobs`, `maxDailyGstackRuns`) in `runner.mjs` and Workers AI read-only fallback policy.
- **Autonomous Missions v1 Runtime (`mission-runtime.mjs`):**
  - Implements SHA-256 verified durable evidence storage (`d1EvidenceStore`), candidate path/diff verification (`verifyCandidateChanges`), credential-free isolated slice execution (`createIsolatedMissionExecutor`), scheduler lease recovery (`tickMissionScheduler`), and owner-gated draft-PR publication (`publishReviewedMissionCandidate`).
