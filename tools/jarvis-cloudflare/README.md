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

## gstack in Jarvis

The integration imports all 63 skills from the same gstack revision as the
installed Claude setup: `1.101.0.0`, commit
`12bd33b648db98b981b480572bec1ac9eae34177` of
[garrytan/gstack](https://github.com/garrytan/gstack). The upstream MIT license is
included in `GSTACK-LICENSE.txt`.

Use `/review`, `/qa`, `/office-hours`, `/plan-eng-review`, `/ship`, or any other
listed skill directly in chat, or choose it from the `/` menu. `/gstack review`
and `/gstack-review` are accepted too. `/build-check` maps to this version's
`/verify` skill. Generic Jarvis playbooks remain separate from the gstack group.

These are executable workflows: GitHub Actions installs the pinned gstack runtime
and its CLIs, runs `gstack-skill-start`, and provides real Bash, Read, Write, Skill,
AskUserQuestion and bounded specialist Agent tools. The runner reads the actual
upstream instructions and referenced sections. Claude Sonnet 5.5 drives chat,
planning and the gstack loop through the existing Cloudflare AI binding using
`anthropic/claude-sonnet-5.5`. This uses Cloudflare AI Gateway credits, separately
from a Claude subscription. Add credits to the Rootcause account's AI Gateway
dashboard before use; the integration does not purchase credits or enable top-ups.
There is no fallback to Llama when Sonnet is unavailable.
Browser work uses gstack's headless browser on the runner, with a fresh session.

Reports appear automatically in the same chat. A workflow question pauses the
task; reply in that chat to resume its saved transcript and text-file checkpoint
at the original source revision. Source changes run the corresponding platform
checks before the runner publishes a review branch. A run is limited to 24 model
calls, 40 changed text files and a 180KB checkpoint. The separate gstack daily
model budget is 96 calls across up to four new workflows; answers and continuations
do not consume another new-workflow allowance. Cloudflare platform quotas also apply. Normal chat's
30-request limit is unchanged. Telemetry and automatic upstream updates are off.

The Sonnet adapter translates parallel tool calls/results to Anthropic Messages
and preserves native signed progress blocks during ordinary tool round trips.
Compaction retains the original task and latest owner answer, keeps complete
tool exchanges, and clears stale signed reasoning when the conversation prefix
changes. Resumption rebuilds the host instructions and resets signed reasoning
while preserving source evidence and saved edits. Runner inference requests allow
up to two minutes. Billing/capacity failures pause tasks with the checkpoint saved;
truncated tool responses are never executed. Funding is required for a live
Sonnet workflow verification.

iPhone/Xcode workflows, the owner's desktop cookies, authenticated Claude/Codex
CLI reviews, image generation and other provider integrations require their own
devices or credentials. Those requirements are shown in the menu. Listing a
skill does not claim that these external dependencies are connected.

Refresh the catalog deliberately with
`node tools/jarvis-cloudflare/import-gstack.mjs <installed-gstack-directory>`.
When changing the revision, update the pinned workflow checkout and cache key,
run the integration tests, and verify a live workflow before deploying.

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
