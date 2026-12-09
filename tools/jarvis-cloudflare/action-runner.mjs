// JARVIS GitHub Actions runner (see RUNNER-SECURITY.md).
//
// The workflow runs this file in separate jobs with separate privileges:
//   stage   copy these trusted runner files out of the checkout before it changes
//   claim   [jarvis-runner environment, OIDC, read-only] claim one queued job,
//           validate it and hand it to the execute job
//   execute [no credentials at all, read-only] check out the pinned main revision,
//           apply edits and run fixed check profiles or one allow-listed task
//   gstack  [OIDC for model calls only, read-only] run a gstack skill with
//           repository tools and allow-listed tasks (no shell)
//   report  [jarvis-runner environment, OIDC, contents/PR write] re-apply the
//           validated edits itself, push ONLY jarvis/<job id>, open a draft PR
//           into main, and report the result
// Nothing here runs a shell or free-form command. Child processes never inherit
// tokens or secrets.
import {spawn} from 'node:child_process';
import {readFile, writeFile, copyFile, mkdir, unlink, appendFile} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runGstack} from './gstack-agent.mjs';
import {GSTACK} from './gstack-catalog.mjs';
import {applyText, applyEdits, safePath} from './apply-edits.mjs';
import {parseTask} from './runner-tasks.mjs';
import {signRunnerRequest} from './runner-auth.mjs';
import {projectPath} from './project-path.mjs';
// Re-exported so existing importers (and tests) keep a single entry point.
export {applyText, applyEdits, safePath};

const ORIGIN = 'https://jarvis-rootcause.rootcause669.workers.dev';
const REPO = 'Rootcause-OBD/OBD2-SOFTWARE';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{40}$/;
export const KINDS = ['patch', 'check', 'command', 'gstack'];
export const profiles = {
  smoke: [['node', ['--test', 'tools/jarvis-cloudflare/tests/project.test.mjs']]],
  agent: [['node', ['--test', 'tools/jarvis-cloudflare/tests/project.test.mjs']]],
  docs: [['git', ['diff', '--check']]],
  web: [
    ['pnpm', ['install', '--frozen-lockfile']],
    ['pnpm', ['--dir', 'apps/web', 'typecheck']],
    ['pnpm', ['--dir', 'apps/web', 'test']],
    ['pnpm', ['--dir', 'apps/web', 'lint']],
    ['pnpm', ['--dir', 'apps/web', 'build']],
  ],
  api: [
    ['uv', ['sync', '--frozen'], 'services/cloud-api'],
    ['uv', ['sync', '--frozen'], 'services/ai-worker'],
    ['just', ['infra-gate']],
    ['uv', ['run', 'pytest', '-q'], 'services/cloud-api'],
    ['uv', ['run', 'pytest', '-q'], 'services/ai-worker'],
  ],
  rust: [['cargo', ['test', '--workspace', '--locked']]],
  mobile: [
    ['pnpm', ['install', '--frozen-lockfile']],
    ['pnpm', ['typecheck'], 'packages/core'],
    ['pnpm', ['test'], 'packages/core'],
    ['pnpm', ['typecheck'], 'apps/mobile'],
    ['pnpm', ['test', '--runInBand'], 'apps/mobile'],
    ['pnpm', ['exec', 'expo', 'export', '--platform', 'android', '--output-dir', 'dist'], 'apps/mobile'],
  ],
  full: [
    ['just', ['bootstrap']], ['just', ['infra-gate']], ['just', ['lint']],
    ['just', ['test']], ['just', ['build']],
    ['node', ['--test', 'tools/jarvis-cloudflare/tests/project.test.mjs']],
  ],
};

// Credentials and runner internals that project code must never see.
const SENSITIVE = /^(?:ACTIONS_ID_TOKEN_REQUEST_(?:TOKEN|URL)|ACTIONS_RUNTIME_(?:TOKEN|URL)|ACTIONS_CACHE_URL|ACTIONS_RESULTS_URL|GH_TOKEN|GITHUB_TOKEN|JARVIS_[A-Z0-9_]+)$|(?:TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY)$/i;
export function childEnv(base = process.env) {
  return Object.fromEntries(Object.entries(base).filter(([k]) => !SENSITIVE.test(k)));
}

export function run(command, args, {cwd, capture = false, captureError = false, timeout = 25 * 60 * 1000, env} = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, {cwd, env: env || childEnv(), shell: false, stdio: capture ? ['ignore', 'pipe', captureError ? 'pipe' : 'inherit'] : ['ignore', 'inherit', 'inherit'], detached: process.platform !== 'win32'});
    let output = '', expired = false;
    if (capture) child.stdout.on('data', b => { output = (output + b).slice(-100000); });
    if (capture && captureError) child.stderr.on('data', b => { output = (output + b).slice(-100000); });
    const timer = setTimeout(() => {
      expired = true;
      try { if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch {}
    }, timeout);
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); accept({code: expired ? 124 : code ?? 1, output: output.trim()}); });
  });
}

async function must(command, args, options) {
  const result = await run(command, args, options);
  if (result.code !== 0) throw Error(command + ' failed with exit code ' + result.code + '. See the Actions log.');
  return result.output;
}

export const publishablePath = path => projectPath(path) && !/^\.github(?:\/|$)/i.test(path);

// Strictly validate a claimed job before anything acts on it.
export function validateJob(job) {
  if (!job || typeof job !== 'object' || !UUID.test(job.id) || !SHA.test(job.base_sha) || !KINDS.includes(job.kind)) throw Error('Invalid claimed job.');
  if (typeof job.title !== 'string' || !job.title.trim() || job.title.length > 200) throw Error('Invalid job title.');
  const edits = Array.isArray(job.edits) ? job.edits : [];
  if (job.kind === 'gstack' ? job.profile !== 'gstack' : job.profile === 'gstack') throw Error('Invalid gstack job.');
  if (job.kind === 'command') {
    if (job.profile !== 'project' || edits.length !== 1) throw Error('Invalid project task.');
    return {...job, edits: [{command: parseTask(edits[0].command).canonical}]};
  }
  if (job.kind === 'patch') {
    if (!Object.hasOwn(profiles, job.profile) || !edits.length || edits.length > 8) throw Error('Invalid patch job.');
    for (const e of edits) if (!publishablePath(e?.path) || typeof e.find !== 'string' || typeof e.replace !== 'string') throw Error('Patch edits an unsupported path. JARVIS cannot change .github/ or secret files.');
  }
  if (job.kind === 'check' && !Object.hasOwn(profiles, job.profile)) throw Error('Invalid check profile.');
  if (job.kind === 'gstack' && (edits.length !== 1 || typeof edits[0]?.skill !== 'string' || typeof edits[0]?.message !== 'string')) throw Error('Invalid gstack job.');
  return job;
}

export const encodeJson = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
export function decodeJson(text) {
  if (typeof text !== 'string' || !text || text.length > 900000 || !/^[A-Za-z0-9+/=]+$/.test(text)) throw Error('Missing or invalid runner hand-off data.');
  return JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
}
async function output(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  await appendFile(process.env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => k + '=' + String(v).replace(/[\r\n]/g, '') + '\n').join(''));
}
// Per-run audit trail in the Actions run summary. No titles, messages or file contents.
async function audit(lines) {
  const at = new Date().toISOString();
  console.log(lines.map(l => '[jarvis-audit ' + at + '] ' + l).join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.map(l => '- ' + at + ' ' + l.replace(/[<>`|]/g, '')).join('\n') + '\n');
}

async function identity() {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set('audience', ORIGIN + '/runner');
  const r = await fetch(url, {headers: {Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}, signal: AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('GitHub identity request failed: HTTP ' + r.status);
  const {value} = await r.json();
  if (typeof value !== 'string') throw Error('GitHub did not return an identity token.');
  console.log('::add-mask::' + value);
  return value;
}

// Every call uses a fresh single-use OIDC token. Claim/result are also
// HMAC-signed when JARVIS_RUNNER_HMAC_SECRET is configured. No GitHub token is
// ever sent to the Worker.
export async function api(path, body, {sign = false} = {}) {
  const text = JSON.stringify(body);
  const headers = {Authorization: 'Bearer ' + await identity(), 'Content-Type': 'application/json'};
  const secret = process.env.JARVIS_RUNNER_HMAC_SECRET;
  if (sign && secret) Object.assign(headers, await signRunnerRequest(secret, '/api/runner/' + path, text));
  const r = await fetch(ORIGIN + '/api/runner/' + path, {method: 'POST', headers, body: text, redirect: 'error', signal: AbortSignal.timeout(path === 'gstack/ai' ? 120000 : 30000)});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error('Jarvis runner: HTTP ' + r.status + ' ' + (data.error || 'Request failed.'));
  return data;
}

// The base revision must already be on main, so only reviewed code ever runs.
async function assertOnMain(sha) {
  const r = await fetch('https://api.github.com/repos/' + REPO + '/compare/' + sha + '...main', {headers: {Accept: 'application/vnd.github+json', 'User-Agent': 'RootCause-Jarvis-Runner', ...(process.env.GH_TOKEN ? {Authorization: 'Bearer ' + process.env.GH_TOKEN} : {})}, signal: AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('Could not confirm the base revision is on main (HTTP ' + r.status + ').');
  const {status} = await r.json();
  if (!['identical', 'ahead'].includes(status)) throw Error('The base revision is not on main.');
}

function failureBody(job, summary, extra = {}) {
  return {id: job.id, status: 'failed', summary: String(summary).slice(0, 2000), checks: extra.checks?.length ? extra.checks : [{name: 'Runner', exit_code: 1}],
    ...(job.kind === 'gstack' ? {report: extra.report || 'gstack stopped: ' + summary, messages: extra.messages || [{role: 'user', content: String(job.edits?.[0]?.message || '')}], files: extra.files || []} : {})};
}

async function stage() {
  const own = dirname(fileURLToPath(import.meta.url)), target = resolve(process.env.RUNNER_TEMP, 'jarvis-trusted');
  await mkdir(target, {recursive: true});
  // Keep the trusted runner separate from the revision and files it will change.
  for (const name of ['action-runner.mjs', 'apply-edits.mjs', 'project-path.mjs', 'gstack-agent.mjs', 'project-tools.mjs', 'gstack-protocol.mjs', 'gstack-catalog.mjs', 'runner-tasks.mjs', 'runner-auth.mjs']) await copyFile(resolve(own, name), resolve(target, name));
}

async function claim() {
  const {job: raw} = await api('claim', {}, {sign: true});
  if (!raw) { await output({has_job: 'false'}); await audit(['No queued JARVIS job.']); return; }
  let job;
  try { job = validateJob(raw); await assertOnMain(job.base_sha); }
  catch (e) {
    await audit(['Refused job ' + String(raw.id).slice(0, 36) + ': ' + e.message.slice(0, 200)]);
    await api('result', failureBody(raw, 'Runner refused the job: ' + e.message, {checks: [{name: 'Runner job validation', exit_code: 1}]}), {sign: true});
    await output({has_job: 'false'});
    return;
  }
  await output({has_job: 'true', kind: job.kind, profile: job.profile, job_id: job.id, job_b64: encodeJson(job)});
  await audit(['Claimed job ' + job.id + ' kind=' + job.kind + ' profile=' + job.profile + ' base=' + job.base_sha + (job.kind === 'command' ? ' task=' + job.edits[0].command : '') + ' actor=' + process.env.GITHUB_ACTOR + ' event=' + process.env.GITHUB_EVENT_NAME]);
}

function chooseProfile(paths) {
  return paths.every(p => /\.(md|mdx|txt)$/.test(p)) ? 'docs' : paths.every(p => p.startsWith('tools/jarvis-cloudflare/')) ? 'agent' : paths.every(p => p.startsWith('apps/web/')) ? 'web' : paths.every(p => p.startsWith('services/')) ? 'api' : paths.every(p => p.startsWith('apps/mobile/') || p.startsWith('packages/core/')) ? 'mobile' : paths.every(p => p.startsWith('apps/edge-daemon/') || p.endsWith('.rs')) ? 'rust' : 'full';
}

async function runSteps(steps, root, checks) {
  for (const [command, args, subdir] of steps) {
    const check = await run(command, args, {cwd: subdir ? resolve(root, subdir) : root});
    checks.push({name: [command, ...args].join(' ').slice(0, 180), exit_code: check.code});
    if (check.code !== 0) throw Error('Checks failed: ' + checks.at(-1).name + '. See the Actions log.');
  }
}

async function checkout(root, sha) {
  await must('git', ['fetch', '--no-tags', '--depth=1', 'origin', sha], {cwd: root});
  await must('git', ['checkout', '--detach', sha], {cwd: root});
  if (await must('git', ['rev-parse', 'HEAD'], {cwd: root, capture: true}) !== sha) throw Error('Checkout does not match the requested revision.');
}

// Runs in the credential-free execute job, or the gstack job (OIDC for model calls only).
async function execute() {
  const job = validateJob(decodeJson(process.env.JARVIS_JOB_B64));
  const root = process.env.GITHUB_WORKSPACE, checks = [];
  let result = {status: 'failed', summary: 'Runner did not complete.', checks};
  try {
    await checkout(root, job.base_sha);
    if (job.kind === 'gstack') {
      await must('git', ['switch', '-c', 'jarvis/' + job.id], {cwd: root});
      const skill = await runGstack({job, root, api: (path, body) => api(path, body), run, safePath});
      checks.push({name: 'Installed gstack revision ' + GSTACK.revision, exit_code: 0});
      const files = (skill.files || []).filter(f => publishablePath(f.path));
      if ((skill.files || []).length !== files.length) throw Error('gstack changed .github/ or unsupported files; JARVIS cannot publish those.');
      if (skill.status === 'passed' && files.length) {
        const profile = chooseProfile(files.map(f => f.path));
        if (profile === 'api') { try { await copyFile(resolve(root, '.env.example'), resolve(root, '.env'), 1); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
        await runSteps(profiles[profile], root, checks);
      }
      result = {status: skill.status, summary: 'gstack /' + job.edits[0].skill + ' ' + skill.status + '. See the report in chat.', checks, report: skill.report, messages: skill.messages, files};
    } else if (job.kind === 'command') {
      const task = parseTask(job.edits[0].command);
      await runSteps(task.steps, root, checks);
      result = {status: 'passed', summary: 'Task ' + task.canonical + ' exited successfully. See the Actions log for output.', checks};
    } else {
      if (job.kind === 'patch') await applyEdits(root, job.edits);
      if (job.profile === 'api') { try { await copyFile(resolve(root, '.env.example'), resolve(root, '.env'), 1); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
      await runSteps(profiles[job.profile] || [], root, checks);
      if (!checks.length) throw Error('No check profile was run.');
      result = {status: 'passed', summary: 'All selected checks passed.', checks};
    }
  } catch (e) {
    if (!checks.length) checks.push({name: 'Runner setup or edit validation', exit_code: 1});
    result = {...result, status: 'failed', summary: e.message.slice(0, 2000), checks};
    console.error(result.summary);
  }
  await output({result_b64: encodeJson(result)});
  await audit(['Executed job ' + job.id + ' kind=' + job.kind + ' status=' + result.status + ' checks=' + checks.map(c => c.name + ':' + c.exit_code).join(', ').slice(0, 600)]);
}

// The execute/gstack job runs untrusted code, so its hand-off is re-validated.
export function sanitizeResult(job, r) {
  if (!r || typeof r !== 'object') throw Error('Missing result.');
  const statuses = job.kind === 'gstack' ? ['passed', 'failed', 'needs_input'] : ['passed', 'failed'];
  if (!statuses.includes(r.status) || !Array.isArray(r.checks) || r.checks.length > 40) throw Error('Invalid result.');
  const checks = r.checks.map(c => ({name: String(c?.name ?? '').slice(0, 180), exit_code: Number.isInteger(c?.exit_code) ? c.exit_code : -1}));
  const status = r.status === 'passed' && !(checks.length && checks.every(c => c.exit_code === 0)) ? 'failed' : r.status;
  const clean = {status, summary: String(r.summary ?? '').slice(0, 2000) || 'No summary.', checks};
  if (job.kind === 'gstack') {
    const files = Array.isArray(r.files) ? r.files : [];
    if (files.length > 40 || files.some(f => !publishablePath(f?.path) || !(f.content === null || typeof f.content === 'string'))) throw Error('Invalid gstack files.');
    Object.assign(clean, {report: String(r.report ?? '').slice(0, 20000), messages: Array.isArray(r.messages) ? r.messages : [], files: files.map(f => ({path: f.path, content: f.content}))});
  }
  return clean;
}

async function publish(job, files) {
  const root = process.env.GITHUB_WORKSPACE, branch = 'jarvis/' + job.id;
  if (!/^jarvis\/[a-f0-9-]{36}$/.test(branch)) throw Error('Invalid branch.');
  await checkout(root, job.base_sha);
  await must('git', ['switch', '-c', branch], {cwd: root});
  let paths;
  if (job.kind === 'patch') { await applyEdits(root, job.edits); paths = job.edits.map(e => e.path); }
  else {
    for (const file of files) {
      const target = await safePath(root, file.path);
      if (file.content === null) { try { await unlink(target); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
      else { await mkdir(dirname(target), {recursive: true}); await writeFile(target, file.content, 'utf8'); }
    }
    paths = files.map(f => f.path);
  }
  paths = [...new Set(paths)];
  if (!paths.length || paths.some(p => !publishablePath(p))) throw Error('Nothing publishable, or a path under .github/ was changed.');
  await must('git', ['config', 'user.name', 'RootCause Jarvis'], {cwd: root});
  await must('git', ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], {cwd: root});
  await must('git', ['add', '--all', '--', ...paths], {cwd: root});
  await must('git', ['diff', '--cached', '--check'], {cwd: root});
  if ((await run('git', ['diff', '--cached', '--quiet'], {cwd: root})).code === 0) throw Error('The edits produced no change.');
  await must('git', ['commit', '--no-verify', '-m', job.title], {cwd: root});
  // Push only the job's own new branch. Never main, never a force push.
  await must('git', ['push', 'origin', 'HEAD:refs/heads/' + branch], {cwd: root});
  const commit_sha = await must('git', ['rev-parse', 'HEAD'], {cwd: root, capture: true});
  const pr = await run('gh', ['pr', 'create', '--repo', REPO, '--base', 'main', '--head', branch, '--draft', '--title', job.title, '--body', 'Owner-requested JARVIS job ' + job.id + '. Runner checks are recorded in the linked Actions run; review the diff and CI before merging.'], {cwd: root, capture: true, env: {...childEnv(), GH_TOKEN: process.env.GH_TOKEN || ''}});
  const pr_url = pr.code === 0 && /^https:\/\/github\.com\/Rootcause-OBD\/OBD2-SOFTWARE\/pull\/\d+$/.test(pr.output) ? pr.output : undefined;
  return {branch, commit_sha, ...(pr_url ? {pr_url} : {})};
}

async function report() {
  const job = validateJob(decodeJson(process.env.JARVIS_JOB_B64));
  let body;
  try { body = {id: job.id, ...sanitizeResult(job, decodeJson(process.env.JARVIS_RESULT_B64 || ''))}; }
  catch { body = failureBody(job, 'Runner execution did not finish (it failed, was cancelled or timed out). Inspect the linked Actions run.'); }
  const wantsPublish = body.status === 'passed' && (job.kind === 'patch' || job.kind === 'gstack' && body.files.length);
  if (wantsPublish) {
    try {
      const published = await publish(job, body.files || []);
      body = {...body, status: 'published', ...published, summary: 'Changes committed and pushed to ' + published.branch + '. All selected checks passed.' + (published.pr_url ? ' Draft pull request created.' : ' Pull request creation was unavailable; the branch is ready to review.')};
    } catch (e) { body = {...body, status: 'failed', summary: 'Publishing failed: ' + e.message.slice(0, 1800), checks: [...body.checks, {name: 'Publish jarvis branch', exit_code: 1}]}; }
  }
  if (job.kind === 'patch' && body.status === 'passed') body = {...body, status: 'failed', summary: 'A code change needs a published branch.'};
  try { await api('result', body, {sign: true}); }
  catch (e) { if (!e.message.includes('HTTP 409')) throw e; }
  await audit(['Reported job ' + job.id + ' status=' + body.status + (body.branch ? ' branch=' + body.branch + ' commit=' + body.commit_sha : '') + (body.pr_url ? ' pr=' + body.pr_url : '')]);
  if (body.status === 'failed') process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const phase = process.argv[2];
  if (phase === 'stage') await stage();
  else if (phase === 'claim') await claim();
  else if (phase === 'execute' || phase === 'gstack') await execute();
  else if (phase === 'report') await report();
  else throw Error('Use stage, claim, execute, gstack or report.');
}
