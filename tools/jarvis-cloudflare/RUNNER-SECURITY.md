# JARVIS runner security model

This describes the locked-down GitHub Actions runner
(`.github/workflows/jarvis-code-runner.yml` + `action-runner.mjs`) and the Worker
endpoints it calls (`/api/runner/*` in `worker.mjs`, `runner.mjs`,
`runner-auth.mjs`). It replaces the earlier runner, which could run any
`bash -c` command with repository write access (audit finding H4, 2026-12-09).

## What the runner can do

| Job kind | What runs | Can it write? |
|---|---|---|
| `check` | One fixed check profile (`web`, `api`, `rust`, `mobile`, `docs`, `agent`, `smoke`, `full`) on a pinned main revision | No |
| `command` | One **allow-listed named task** from `runner-tasks.mjs` | No |
| `patch` | Validated exact edits + the matching check profile | Only a new `jarvis/<job id>` branch and a draft PR into `main` |
| `gstack` | A pinned gstack skill with ListFiles/SearchText/Read/Edit/Write/GitDiff/RunTask tools (no shell) | Only a new `jarvis/<job id>` branch and a draft PR into `main` |

Not possible any more: free-form shell, `gh pr merge`, `gh workflow run`,
pushing to `main`, force-pushing, editing anything under `.github/`, reading
the Worker's or the repository's secrets from project code.

### Allow-listed tasks

`git-status`, `git-log [1-100]`, `git-diff-check`, `bootstrap`, `lint`, `test`,
`build`, `infra-gate`, `web-typecheck`, `web-test`, `web-lint`, `web-build`,
`core-test`, `mobile-test`, `api-test [tests/file.py[::test]]`,
`ai-worker-test [tests/file.py[::test]]`, `cargo-test [package]`,
`cargo-fmt-check`, `jarvis-test`.

Each task expands to fixed argv arrays spawned without a shell. Arguments are
checked against strict patterns, may not start with `-`, and may not contain
`..`. The Worker validates the task when it is queued, and the runner checks it
again before it runs. These legacy spellings still work: `git status`,
`git status --short`, `git diff --check`, `just lint|test|build|bootstrap|infra-gate`,
`cargo test --workspace --locked`, `cargo fmt --all -- --check`. Add a task by
editing `runner-tasks.mjs` in a reviewed PR.

## Privilege separation in the workflow

`permissions: {}` at the top; each job gets only what it needs:

| Job | Token | OIDC | Secrets | Runs project code? |
|---|---|---|---|---|
| `claim` (environment `jarvis-runner`) | contents: read | yes | `JARVIS_RUNNER_HMAC_SECRET` | No |
| `execute` | contents: read, not persisted | **no** | **none** | Yes |
| `gstack` | contents: read, not persisted | yes (model/progress/context only) | **none** | Yes |
| `report` (environment `jarvis-runner`) | contents + pull-requests write | yes | `JARVIS_RUNNER_HMAC_SECRET`, optional App key | No: it re-applies the validated edits itself |

* Trusted triggers only: `schedule` (every 15 minutes) and `workflow_dispatch`
  on `main`. There are no `push`, `pull_request` or comment triggers.
* Before anything runs, the claimed job's `base_sha` must already be on `main`,
  so only reviewed code is executed.
* Child processes get an environment with every `*TOKEN`, `*SECRET`,
  `*PASSWORD`, `*PRIVATE_KEY`, `*API_KEY`, `ACTIONS_*` runtime/OIDC variable and
  `JARVIS_*` variable removed.
* The `report` job rejects any result from `execute` or `gstack` that fails
  validation. A "passed" result without passing checks becomes "failed", and
  `.github/` or secret paths are rejected.
* Actions are pinned to commit SHAs. Concurrency is one run at a time
  (`cancel-in-progress: false`). Job timeouts are 5/35/35/10 minutes, each task
  step times out after 25 minutes, and the Worker lease is 50 minutes.

## Request authentication (Worker side)

Every `/api/runner/*` request must carry a fresh GitHub OIDC token that is:

* signed by GitHub (RS256, JWKS), with `aud` set to the Worker runner audience,
  and at most 15 minutes old;
* from repository `Rootcause-OBD/OBD2-SOFTWARE` (ID-pinned), workflow
  `jarvis-code-runner.yml@refs/heads/main`, event `schedule` or
  `workflow_dispatch`, on a GitHub-hosted runner;
* from an allow-listed `actor` (Worker var `RUNNER_ALLOWED_ACTORS`, a
  comma-separated list; default `fadedyouth987`);
* **single-use**: each token's `jti` is recorded in D1 (`runner_replay`) and a
  second use is rejected.

`claim` and `result` also require:

* the OIDC `environment` claim `jarvis-runner`, so only the `claim` and
  `report` jobs qualify (never the jobs that run project code);
* when the Worker secret `RUNNER_HMAC_SECRET` is set, the headers
  `X-Jarvis-Timestamp`, `X-Jarvis-Nonce` and `X-Jarvis-Signature`. The signature
  is `v1=` + hex HMAC-SHA256 over
  `jarvis-runner-v1\n<ms timestamp>\n<uuid nonce>\n<path>\n<sha256(body)>`. It
  must be within ±5 minutes and the nonce is single-use.

gstack model, progress and context calls only work for the run that owns the
active gstack job. The runner no longer sends any GitHub token to the Worker.
The Worker checks published branches with its own read token.

## Audit log

* The Worker writes `runner` entries to the activity log for every claim,
  every result and every rejected request (status, reason, run ID, actor). It
  also logs declined merge and workflow requests.
* Each Actions run writes an audit line per phase to the job summary and log:
  job ID, kind, profile, base SHA, task, status, branch, commit and PR. Job
  titles and chat text are kept out of the public logs.

## Kill switches (any one stops it)

1. GitHub repository variable `JARVIS_RUNNER_DISABLED` = `true`. The claim job
   skips, so nothing reaches the Worker.
2. Worker variable or secret `RUNNER_KILL_SWITCH` = `on`. Every runner endpoint
   returns 503 and nothing new can be queued.
3. JARVIS → Code runner → disable (`runner_config.enabled`), or pause upgrades.
4. GitHub → Actions → "Jarvis RootCause code runner" → Disable workflow.

## Configuration

GitHub (Settings → Environments → `jarvis-runner`, deployment branches: `main` only):

* `JARVIS_RUNNER_HMAC_SECRET` (environment secret, optional but recommended): a
  random 32+ byte value that matches the Worker's `RUNNER_HMAC_SECRET`.
* `JARVIS_APP_ID` (repository variable) and `JARVIS_APP_PRIVATE_KEY`
  (environment secret), both optional: a GitHub App with only Contents and Pull
  requests write. With it, JARVIS PRs trigger CI. Without it, PRs are opened by
  `GITHUB_TOKEN`, and GitHub does not start CI for those, so re-run CI or push
  an empty commit from your own account.
* `JARVIS_RUNNER_ACTORS` (repository variable, optional): a JSON array of logins
  allowed to trigger the runner, default `["fadedyouth987"]`. Scheduled runs use
  the actor who last changed the cron line. Dispatches from the Worker use the
  owner of JARVIS's GitHub token.
* `JARVIS_GITHUB_TOKEN` is **no longer used**. Delete the secret and revoke the
  token.

Worker (`wrangler secret put` / dashboard):

* `RUNNER_HMAC_SECRET`: the same value as the GitHub environment secret. Turn
  it on in this order: first add the GitHub secret, then the Worker secret. If
  only the Worker has it, claims fail with 401.
* `RUNNER_ALLOWED_ACTORS` (optional), `RUNNER_KILL_SWITCH` (optional).

## How JARVIS must call it now

* `run task: <task> [args]`, e.g. `run task: api-test tests/test_billing.py`.
  `run command: …` is still accepted, but only for task names and the legacy
  spellings above. Anything else is declined with the list of tasks.
* `merge PR #N` and `run workflow X.yml` are declined, and nothing is queued.
  Jack merges and runs workflows in GitHub.
* gstack skills use `RunTask` and `GitDiff` instead of `Bash`. Browser, `curl`,
  `gh`, deploy and push are unavailable inside the runner.
* JARVIS cannot propose or publish edits to `.github/`.
