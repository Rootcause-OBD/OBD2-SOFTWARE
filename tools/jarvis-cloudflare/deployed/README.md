# Snapshot of the live `jarvis-rootcause` Worker

These 25 modules are an exact copy of the code running on the `jarvis-rootcause`
Cloudflare Worker, exported on 2026-12-03 from the deployment modified at
04:01:30 UTC (worker version string `3.8.2`). They are a record, not the build
source: nothing deploys from this folder.

## Why this folder exists

Production and this repository have drifted apart. Hotfixes have been applied
to the live Worker by transform scripts on the `codex/*` branches (none merged),
and other edits were made directly in Cloudflare. The parent folder
(`tools/jarvis-cloudflare/`, version `3.8.1`) is older than production:

| | Parent folder (repo) | Live (this folder) |
| --- | --- | --- |
| Modules only here | `action-runner.mjs`, `gstack-agent.mjs`, `import-gstack.mjs`, `project-tools.mjs`, `slash-menu.mjs` (the first four run on GitHub Actions, not the Worker) | `account-access`, `brain-planning`, `chat-work`, `domain-import`, `evidence-routing`, `knowledge`, `llm-control`, `local-attachments`, `output-budget`, `release-gate` |
| Modules that differ | | `assets`, `brain`, `catalog`, `coding`, `gstack-protocol`, `gstack-service`, `model`, `runner`, `worker` |
| Repo test suite (`tests/project.test.mjs`) | 44 of 44 pass | 34 of 44 pass |

**Job limits are gone in production.** The repo's `runner.mjs` refuses a fourth
concurrent job, a ninth code job per day and a fifth new gstack workflow per
day. The live `runner.mjs` has none of these checks, while Upgrade control is
set to full (autonomous) access. Restoring them is a decision for the owner.

## Do not

- Deploy the parent folder over production: it would roll back every hotfix and
  drop the live-only modules (the `codex/*` READMEs say the same).
- Treat this folder as reviewed code. It is copied as-is.

## Closing the gap

Make one source of truth: port the live modules into the parent folder, update
`tests/project.test.mjs` for the live schema and behaviour, then deploy from git
only. Until then, export a fresh snapshot after every production change.
