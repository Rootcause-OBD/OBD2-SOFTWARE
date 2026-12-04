# RootCause mission dispatch: staged integration

This follow-up extends the v1 draft with a host-only coordinator and a pinned base SHA, durable claims, evidence digests, candidate-bound test/review checks and cancellation reconciliation. It does **not** activate unattended execution. The existing privileged owner-operated GitHub Actions runner must not be injected into this coordinator.

## Required host wiring (still open)

1. Owner/workspace authenticated mission API: done in `mission-api.mjs` (create/list/get and pause/resume/cancel, RootCause scope derived server-side, `jarvis_missions_v1` created lazily and idempotently; no Workspace 002 changes). The owner dashboard over it is also done: the **Missions** workspace at `/dashboard/missions` (in `assets.mjs`) lists missions with step/budget/history detail, creates a mission from a guided step builder, and offers state-gated pause/resume/cancel. It renders the API projection only and performs no privileged action.
2. Implement a credential-free isolated executor with resource, model-spend and network bounds. Its authoritative lookup must return authenticated evidence and immutable candidate references. An ambiguous start is not retried; lookup and confirmed stop reconcile it.
3. Verify candidate path/diff, named acceptance checks and independent review outside candidate execution. Store full evidence by digest in durable storage, and verify the digest before returning trusted reports. Do not accept evidence flags from models or clients. Test/review must refer to the same immutable candidate. Inspection-only missions are not a software release.
4. Wire the scheduler and owner pause/cancel controls with durable leases, and prove restart/recovery on staging.
5. Keep publication separate, using scoped credentials and an owner-approved draft PR. Production merging and deployment remain approval-gated; prove rollback independently.
6. Run RootCause's release checklist: reconcile PRs 15/25/26/28, full platform CI, hardware-in-loop bench, signed release, staging smoke/rollback, live billing and first workshop beta. Hardware and commercial gates require human evidence.

## Tests

`node --test tools/jarvis-cloudflare/tests/missions-v1.test.mjs tools/jarvis-cloudflare/tests/mission-coordinator.test.mjs`

The coordinator tests use synthetic stores/executors, not a live sandbox, D1 or model provider. No production state changes are authorized by this module.
