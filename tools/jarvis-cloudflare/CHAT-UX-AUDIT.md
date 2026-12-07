# JARVIS everyday chat and programming audit

Scope: JARVIS Workspace 001 draft. RootCause product and Workspace 002 are out of scope.

| What was checked | Finding and change |
| --- | --- |
| Chat history, header and mobile actions | Chat history originally only opened threads. The header now offers Pin/Unpin, Rename and Move to Trash. Chat Trash is in the history sidebar; Restore returns the chat with prior pin/title. Trash neither deletes stored messages nor cancels attached work. |
| Branching | Branch from a completed reply into a new chat. Latest visible thread window is the eligible anchor range, and up to 40 preceding text messages are copied. No jobs, approvals, permissions, drafts, files or work links transfer. |
| Composer and accessibility | Enter used a shortcut that skipped the form's attachment handling. Voice toggling rebuilt the entire composer and lost a draft. Both now preserve the expected flow. Mobile send and header targets remain reachable with model and skill pickers present. Browser Back restores a chat without adding a new history entry. |
| Personal settings | General Settings starts with assistant display name, preferred form of address and brief/balanced/detailed replies. These values persist in workspace settings. Voice wake word, model, external actions and access permissions do not change. |
| Data and permissions | Thread organisation uses a separate metadata table; existing messages and job references are retained. Owner session, same-origin request checks, input validation and explicit Trash confirmation are enforced server-side. Trashed history cannot be opened, continued or branched until restored. Backup wording now matches the supported export. |

Validation: local Node tests for chat lifecycle, legacy history, branch isolation, presentation preferences, authentication and cross-origin writes, plus desktop code and Chromium mobile-width (320 and 390 pixels) fixtures. Fixture verification is not an authenticated production smoke test.

Release blocker found in the programming audit: `.github/workflows/deploy-jarvis-rootcause.yml` asks for confirmation to deploy main but checks out the dispatched ref, and it has no check against live Worker drift. A successful test on this branch does not make that workflow a safe rollout path. Reconcile against the exact live Workspace 001 Worker, preserve live-only changes and verify the database binding before release. Workflow configuration and production were left unchanged.
