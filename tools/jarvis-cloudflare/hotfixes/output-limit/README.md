# RootCause JARVIS output-length hotfix

For the RootCause Worker only. Production includes modules not yet on GitHub main; do not redeploy main over production or apply to Workspace 002. `apply-output-limit.mjs` requires the exact existing `model.mjs`, `worker.mjs`, and `assets.mjs` anchors and rejects drift. Add `output-budget.mjs` to the same bundle. Other modules and all bindings stay unchanged. No credentials, production data, or Cloudflare binding IDs are in this folder.

There is no app-level daily chat cap on the live RootCause Worker. This patch gives completed text a bit more output budget, retries a provider `max_tokens` response once with bounded time and output, and preserves useful partial plain text only where it cannot drive execution. Truncated tool calls and structured coding edits fail closed. Actual provider 402/429 responses still follow existing provider handling. No new provider or billable plan is enabled.

Run `node --test output-budget.test.mjs` here. Validate the deployed baseline and preserve its exact bindings and runtime before releasing. Roll back to the immediately prior Worker version if verification fails.
