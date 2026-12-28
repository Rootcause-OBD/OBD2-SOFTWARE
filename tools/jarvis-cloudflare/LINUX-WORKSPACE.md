# RootCause Linux workspace (Workspace 001)

The `jarvis-linux-workspace` Worker exposes a private service entrypoint
`TerminalService` only. The JARVIS HQ Worker binds it as `LINUX_TERMINAL`.
There is no public shell or VPS. The isolated Debian checkout starts at
`/workspace/OBD2-SOFTWARE`, with Git, Node 22+, pnpm, just, uv, cargo, Python and Bun.
Named tasks that need those binaries fail closed if a tool is missing; they do
not fall back to GitHub Actions. The terminal
uses a dedicated non-root user, outbound package/repository allowlist,
per-command deadline and durable filesystem snapshots. The runtime TLS CA must
be refreshed at every container start, including snapshot restoration.

## Chat usage

In Workspace 001, switch to Full project access in upgrade settings and ensure
Project Shell and Code Patch are enabled. Use:

- `/terminal status` — check checkout and checkpoint status.
- `/terminal git status --short` — run a direct shell command.
- `run task: jarvis-test` — run a predefined task inside Linux.
- `/terminal-agent fix the failing test` — bounded model-driven inspect/edit/test loop.
- `/agent` remains the gstack coding agent. Linux coding uses `/terminal-agent`.
- `/terminal backup` — export supported exact UTF-8 source changes into durable
  request storage; if a private R2 binding named LINUX_BACKUPS exists, also
  store a versioned object. Snapshots alone have a finite retention period.
- `/terminal publish` — export changes as a held exact-edit proposal. Review
  and approve in the existing proposal UI; its GitHub publisher opens a branch
  and pull request. It never pushes to main or merges. Changes are compared with
  the commit where the workspace branched from main, so a `git fetch` alone does
  not put newer upstream work into the proposal.

Outside Full project access, or while execution is paused, plain-language requests
such as "fix docs/example.md" or "run web tests" keep the existing proposal and
runner paths. The explicit `/terminal` execution commands and `run task:` still
refuse to run.

The terminal intentionally holds no write token. Current exports are limited
to small text edits (up to eight files, 18,000 JSON characters), reject unsafe
paths, binary files, symlinks and mode changes, and use the same exact-edit
validation as the existing publisher. Larger work needs smaller separately
reviewed changes or a future bulk-publishing implementation.

## Release and recovery

This source is the Linux workspace bundle production HQ already serves. Land it
on `main` before any production deploy. Do not deploy a tree that lacks
`LINUX_TERMINAL` over the live Worker. After merge, deploy HQ only through
`.github/workflows/deploy-jarvis-rootcause.yml`. That workflow packs
`assets.mjs` from `ui/` and fails if the packed module drifted. Confirm live
public assets with `scripts/check-live-assets.sh`. Changes in
`linux-workspace.mjs` apply only after the private `jarvis-linux-workspace`
Worker is redeployed with `.github/workflows/deploy-jarvis-linux-workspace.yml`
(config: `wrangler.linux-workspace.toml`). Run either deploy workflow with
`check` first. It compares live bindings, compatibility settings, Durable Object
storage and Container links with the config, prints names but no values, and
changes nothing. `deploy` repeats that comparison and stops on any difference.
Do not deploy while a terminal command is running. Test in an
isolated staging environment first; do not attach Workspace 002 or production
secrets to staging. Test with
`node --test tools/jarvis-cloudflare/tests/linux-terminal.test.mjs tools/jarvis-cloudflare/tests/project.test.mjs`.
For an offline terminal, report the failure; do not dispatch a runner fallback
when LINUX_TERMINAL is configured.

R2 must be activated on the Cloudflare account before adding the optional binding.
Do not claim permanent full-filesystem backups without restoring and testing them.
