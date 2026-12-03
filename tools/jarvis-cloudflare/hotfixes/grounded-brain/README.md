# RootCause JARVIS evidence routing

RootCause only. This audited transform is meant for the live Cloudflare bundle after the Kimi switch. It is not a replacement for the older Git main Worker; do not deploy main over live or use this patch on Workspace 002. The transform refuses source drift and requires `evidence-routing.mjs` to be included as a Worker module.

Changes: pinned source selections that span web, Android, cloud billing and shared contracts; seven bounded repository audit areas and same-chat next-pass routing; topic-relevant memories and tasks; separation of cached evidence from live source; source provenance and exclusion of link-only library records. Read-only review intent blocks patch creation even if the UI sends an execute flag. A pass is not a complete audit. Existing databases, secrets, schedules, model and permission modes are unchanged.

Verification: `node --test evidence-routing.test.mjs`, plus the live-source integration harness used during release (actual RootCause tree metadata; mocked GitHub fetches). A production health response does not prove authenticated chat behavior.
