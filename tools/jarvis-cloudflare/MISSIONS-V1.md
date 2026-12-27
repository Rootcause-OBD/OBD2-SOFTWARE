# RootCause autonomous missions (v1 prototype)

This module is an orchestration foundation, not an activated agent. It does not run model calls, schedule jobs, publish code, or deploy infrastructure.

**UI honesty (P0 2026-12-12):** the workstation page is labelled **Mission drafts** (“Executor not armed”). Create/list/pause/resume/cancel only mutate the draft state machine. Do not restore “Autonomous Missions” copy until the isolated executor in `MISSION-COMPLETION.md` is live.

## Integration contract
- Derive owner and workspace from a verified server-side session; never accept these from model output or request payload.
- Use only the RootCause database; initialize the new mission table through a reviewed additive migration.
- Persist each transition using the revision compare-and-swap store. Claims are single-slice leases with deterministic keys. An expired lease must be reconciled against the actual executor before any retry.
- Separate unprivileged candidate execution from publishing. Do not use the existing privileged Bash runner for unattended missions. Use a credential-free, network-restricted executor with resource limits; validate candidate paths, diffs, and acceptance tests outside it. Publish only reviewed changes using a separate scoped credential.
- Derive verified result, retry safety, and no-external-effects evidence from trusted executor records, not client/model assertions. Store opaque checkpoint references only.
- Pause prevents new slices; cancellation of an active slice requires executor termination and acknowledgement. No automatic production deployment, merge, financial action, permission change or destructive external action.
- Default 12-hour deadline, 24 slices, two safe repairs. Maximum 24 hours, 48 slices, three repairs. A deadline is a ceiling, not a guarantee of uninterrupted work.
- Run the tests with node --test tools/jarvis-cloudflare/tests/missions-v1.test.mjs.

Done: owner-authenticated routes over this engine (`mission-api.mjs`; create/list/get and pause/resume/cancel, scope derived server-side, lazy idempotent table init) and the owner dashboard over them (the **Missions** workspace at `/dashboard/missions` in `assets.mjs`; list, guided create, and state-gated pause/resume/cancel). Remaining: isolated executor, trusted result adapter, scheduler, checkpoint storage and model budget enforcement, reviewed rollout. The routed API exposes only owner-safe controls and never the executor-facing coordinator; the dashboard renders only that projection and performs no privileged action; the engine's scope check stays defence in depth, not the authorization boundary (the owner session is).

## First paying customer (tracking-only pilot)

In Workspace 001, say **Get us ready for our first paying customer** (or
**Get us ready for our first paying workshop**) in chat. **First paying customer
status** opens the existing checklist and names the earliest unverified/blocked
stage. Each workspace owner has one durable, idempotent checklist in the existing
owner-scoped mission store, visible in Missions. It is not dispatched to the
mission executor and has no capability to charge, publish, deploy, or contact
anyone. The profile is a generic SaaS checklist; the existing deployed Worker
scope, not a chat message or API body, decides which workspace it can access.

Stages: demonstrate a real user job, sign up a fresh user, verify the test-mode
purchase and payment event, verify purchased entitlement, and verify renewals
and cancellation. Log a non-sensitive observation with **Record first customer
payment blocked: missing test price** or **Record first customer signup observed:
fresh test account signed in**. The preset and evidence action are also available
through the existing owner-only Missions API. Evidence records carry the owner's
reported status, time and note. Do not put any customer details or credentials
in these notes. An owner observation never certifies a stage or completes the
pilot, even if every stage has an observation. Authenticated provider/CI
reconciliation, sourcing actual independent verification, and scheduling are
separate work; test-mode observations do not establish live readiness.
