# JARVIS project access

This guide is for Workspace 001 only. RootCause is the project it operates on; Workspace 002 is separate.

There are **two** Jarvis surfaces — do not conflate them:

| Surface | What it is | Memory / “brain” | Plugins |
| --- | --- | --- | --- |
| **Jarvis Workspace** (local app on the Nitro / WSL) | `jarvis` → http://127.0.0.1:3000 | `.jarvis/memory/` in this repo (constellation graph) | ⚙ → Extensions: `.claude/skills/`, commands, `AGENTS.md`, gstack |
| **Jarvis HQ** (Cloudflare Worker) | `tools/jarvis-cloudflare` | D1 knowledge + autonomous **brain** index | Skills/plugins registry in HQ Settings |

- Say `review code` for a read-only repository review, or `next audit pass` to continue in the same chat. JARVIS lists the files and revision it opened; this is not a claim it tested the whole project.
- Type `/` to view available workflows. Explicit gstack workflows can still run through GitHub Actions. To resume a paused run, use `Continue <workflow>: <answer>` in its original chat. Ordinary messages do not answer a paused run.
- When JARVIS drafts an exact edit, review the proposal in the same chat. With the Workspace 001 laptop connected, **Test on laptop** runs the supported isolated checks. **Approve & open PR** is separate and does not merge or deploy your change.
- Production HQ serves the Linux workspace bundle (`/terminal status`, `LINUX_TERMINAL`). Do not deploy a `main` tree that lacks that binding over the live Worker. After `tools/jarvis-cloudflare` on `main` includes the Linux source, deploy only through `.github/workflows/deploy-jarvis-rootcause.yml`. That workflow packs `assets.mjs` from `ui/` before Wrangler deploy. Confirm live public assets match `ui/` with `tools/jarvis-cloudflare/scripts/check-live-assets.sh`. `/health` `3.8.2` is not a release signal.

**Local Workspace first open:** add this checkout as a project in Jarvis Workspace; Memory auto-loads `.jarvis/memory/`. Enable HQ brain separately under HQ Settings (`brainEnabled`) after the Worker is up.

**Role and standing orders:** [`docs/jarvis-role.md`](jarvis-role.md) — paste the Standing orders block into new agent panes.

See the [project guide](../tools/jarvis-cloudflare/README.md) and [laptop setup](../tools/jarvis-cloudflare/WORKSTATION.md).
