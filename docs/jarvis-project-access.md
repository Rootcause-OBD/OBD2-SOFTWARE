# JARVIS project access

This guide is for Workspace 001 only. RootCause is the project it operates on; Workspace 002 is separate.

- Say `review code` for a read-only repository review, or `next audit pass` to continue in the same chat. JARVIS lists the files and revision it opened; this is not a claim it tested the whole project.
- Type `/` to view available workflows. Explicit gstack workflows can still run through GitHub Actions. To resume a paused run, use `Continue <workflow>: <answer>` in its original chat. Ordinary messages do not answer a paused run.
- When JARVIS drafts an exact edit, review the proposal in the same chat. With the Workspace 001 laptop connected, **Test on laptop** runs the supported isolated checks. **Approve & open PR** is separate and does not merge or deploy your change.
- Do not dispatch the old production deployment workflow while the repository’s Wrangler entry point differs from the active Worker. Reconcile the tested source with the active Workspace 001 bundle and verify the existing bindings, laptop and workflow routes before promotion.

See the [project guide](../tools/jarvis-cloudflare/README.md) and [laptop setup](../tools/jarvis-cloudflare/WORKSTATION.md).
