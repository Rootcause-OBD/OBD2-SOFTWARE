# Jarvis RootCause project access

This directory contains the source recovered from the deployed Jarvis Worker and
the GitHub Actions execution runner. The Worker remains owner-authenticated;
anonymous visitors cannot queue jobs, change permissions or use stored connections.

## What Jarvis can do

In **Settings → Upgrade control → Full project access**, owner requests can create,
edit and delete repository files without a second approval. Jarvis reads source,
prepares exact edits at a pinned revision and queues a job. GitHub Actions applies
the edits, runs the selected checks, commits to `jarvis/<job-id>` and creates a
draft pull request when GitHub permits it. A failed check prevents a patch push.

The scheduled observer still performs research and planning. Only owner requests
authorize implementation and project shell commands. Manual and semi-autonomous
modes remain available, as does the pause switch.

Examples in chat:

Type `/` in the chat composer (or click its `/` button) to browse every saved
skill, custom skills, project tools, workspaces and connected provider tools.
Keep typing to filter, use the arrow keys to move, Enter or Tab to choose, and
Escape to close. Selecting an execution tool fills the message; it does not
execute anything until you send it.

* `Fix the login error in apps/web/src/...`
* `Run the web tests`
* `run command: git status --short`
* `merge PR #123`
* `run workflow deploy.yml`

Project commands execute as shell commands in an ephemeral GitHub Actions checkout.
They have the runner's RootCause repository permissions and report their exit
status and Actions log. They do not run on the owner's PC. A command that changes
files must commit and push its own changes; ordinary code requests do that through
the patch pipeline automatically. Deployment workflow requests use the repository's
configured workflows and credentials. This setup does not create a production
deployment target or grant access to unconnected provider accounts.

## Execution identity and provider access

The workflow `.github/workflows/jarvis-code-runner.yml` uses short-lived GitHub OIDC
identity, verified against the exact repository ID, owner ID, workflow and main
branch. It polls about every five minutes; GitHub can delay scheduled runs. No
personal token is required for public reads or ordinary repository branch pushes.

The default `GITHUB_TOKEN` has repository contents, pull request and Actions write
permissions. GitHub repository settings may restrict PR creation or merges.
`GITHUB_TOKEN` pushes do not trigger most other workflows, and editing workflow
files may require additional permissions. For those operations, configure the
optional `JARVIS_GITHUB_TOKEN` repository secret with access only to this repository
and Contents, Pull requests, Actions and Workflows write permissions. The workflow
uses that token when present. Never paste its value into chat.

When a GitHub credential is connected in Jarvis's encrypted integration, new jobs
also dispatch the runner immediately. Without it, scheduled polling still works.
Result callbacks authenticate repository verification with the runner's
short-lived repository token; the callback does not store that token.

Cloudflare and other provider credentials belong in the deployment workflow's
secrets. Existing encrypted read-only business integrations remain read-only.
Local uncommitted changes are not available to a cloud runner until published.

## Checks

Run `node --test tools/jarvis-cloudflare/tests/project.test.mjs` from the repository
root. These tests cover owner authentication, execution policy, exact edit
application, deletion checks, path and symlink handling, queueing, runner identity,
and chat-to-execution behavior. Platform profiles run the relevant existing checks.

The eight-jobs-per-day and three-outstanding-jobs limits still apply. Queued work
can be cancelled in Jarvis. Stop a running job in GitHub Actions.
