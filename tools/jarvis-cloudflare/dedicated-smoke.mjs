import {spawn, execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {realpath, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {DEDICATED_STAGING_ORIGIN, WORKSTATION_ORIGIN, dedicatedJobCommand, dedicatedLaneJob} from './dedicated-policy.mjs';
import {applyEdits} from './apply-edits.mjs';

const exec = promisify(execFile);

// The command is one of the allowlisted DEDICATED_CHECKS strings, resolved from the
// claimed job; it is never taken from untrusted input. The sandbox stays fully
// hardened (no network, read-only source, dropped caps, non-root, resource-limited).
// Unpack into a child directory owned by the sandbox user, not the root-owned mount point.
export const sandboxArguments = (image, name, command) => [
  'run', '--interactive', '--rm', '--name', name, '--pull', 'never',
  '--network', 'none', '--read-only', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges', '--user', '65532:65532',
  '--pids-limit', '128', '--memory', '768m', '--memory-swap', '768m', '--cpus', '2',
  '--tmpfs', '/work:rw,nosuid,nodev,mode=1777,size=512m',
  '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m',
  '--workdir', '/work', '--entrypoint', '/bin/sh', image, '-ec', 'mkdir -m 700 /work/project && cd /work/project && tar -xf - && exec ' + command,
];

export function config(env) {
  const {JARVIS_DEDICATED_SMOKE_TOKEN, JARVIS_WORKSTATION_TOKEN, JARVIS_SMOKE_IMAGE: image, JARVIS_SOURCE_MIRROR: mirror} = env;
  if(JARVIS_WORKSTATION_TOKEN && JARVIS_DEDICATED_SMOKE_TOKEN) throw new Error('Choose either the laptop workspace or staging runner.');
  const workstation = !!JARVIS_WORKSTATION_TOKEN;
  const token = workstation ? JARVIS_WORKSTATION_TOKEN : JARVIS_DEDICATED_SMOKE_TOKEN;
  const origin = workstation ? WORKSTATION_ORIGIN : DEDICATED_STAGING_ORIGIN;
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw new Error('Set the secret for the selected runner lane.');
  if (!/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image ?? '')) throw new Error('Pin JARVIS_SMOKE_IMAGE by digest.');
  if (!mirror?.startsWith('/')) throw new Error('Set JARVIS_SOURCE_MIRROR to an absolute local repository path.');
  return {token, image, mirror, origin};
}

export async function oneCheck({token, execute, request = fetch, runId = randomUUID(), origin = DEDICATED_STAGING_ORIGIN}) {
  if(![DEDICATED_STAGING_ORIGIN,WORKSTATION_ORIGIN].includes(origin))throw new Error('Unknown runner origin.');
  const rpc = async (operation, input) => {
    const response = await request(origin + '/api/runner/' + operation, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {authorization: 'JarvisDedicated ' + token, 'x-jarvis-run-id': runId, 'content-type': 'application/json'},
      body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error('Isolated runner ' + operation + ' returned HTTP ' + response.status);
    return response.json();
  };
  const {job} = await rpc('claim', {});
  if (!job) return null;
  const command = dedicatedJobCommand(job);
  // A verify job applies an approved proposal's edits before the check runs; a
  // check job runs the pristine source. The command is always allowlisted.
  const edits = job.kind === 'verify' ? job.edits : null;
  if (!/^[a-f0-9-]{36}$/.test(job.id) || !/^[a-f0-9]{40}$/.test(job.base_sha) ||
      !dedicatedLaneJob(job.kind, job.profile) || (origin===WORKSTATION_ORIGIN&&job.kind!=='verify') || !command ||
      (edits !== null && (!Array.isArray(edits) || !edits.length))) throw new Error('Unexpected dedicated runner job.');
  let result;
  try {
    const code = await execute(job.base_sha, command, edits);
    if (!Number.isInteger(code) || code < 0) throw new Error('Invalid check exit code.');
    result = {status: code === 0 ? 'passed' : 'failed', checks: [{name: command, exit_code: code}],
      summary: code === 0 ? 'Isolated check passed. Nothing was published.' : 'Isolated check failed with exit code ' + code + '. Nothing was published.'};
  } catch {
    result = {status: 'failed', checks: [{name: 'Dedicated runner setup or execution', exit_code: 1}],
      summary: 'Dedicated runner setup or execution failed; inspect the staging runner logs.'};
  }
  const response = await rpc('result', {id: job.id, ...result});
  if (response.ok !== true) throw new Error('Server did not acknowledge the result.');
  return result;
}

const status = child => new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('close', code => resolve(code ?? 1));
});

// Extract base_sha into dir on the host: git archive sha | tar -x -C dir.
async function extract(git, sha, dir) {
  const archive = spawn('git', [...git, 'archive', '--format=tar', sha], {stdio: ['ignore', 'pipe', 'inherit']});
  const untar = spawn('tar', ['-xf', '-', '-C', dir], {stdio: ['pipe', 'inherit', 'inherit']});
  untar.stdin.on('error', () => {});
  archive.stdout.pipe(untar.stdin);
  const [a, u] = await Promise.all([status(archive), status(untar)]);
  if (a !== 0 || u !== 0) throw new Error('Source extraction failed.');
}

// A tar stream of the source to feed the sandbox, plus a cleanup. Pristine source
// is streamed straight from git archive; for a verify job the approved edits are
// applied to a throwaway host extraction first (pure text find/replace — no project
// code runs on the host), then that patched tree is streamed in.
export async function sourceStream(cfg, git, sha, edits) {
  if (!edits) return {child: spawn('git', [...git, 'archive', '--format=tar', sha], {stdio: ['ignore', 'pipe', 'inherit']}), cleanup: async () => {}};
  const dir = await mkdtemp(join(tmpdir(), 'jarvis-verify-'));
  try {
    await extract(git, sha, dir);
    await applyEdits(dir, edits);
    return {child: spawn('tar', ['-cf', '-', '-C', dir, '.'], {stdio: ['ignore', 'pipe', 'inherit']}),
      cleanup: async () => { await rm(dir, {recursive: true, force: true}).catch(() => {}); }};
  } catch (e) { await rm(dir, {recursive: true, force: true}).catch(() => {}); throw e; }
}

async function executeCheck(sha, cfg, command, edits) {
  const git = ['-C', cfg.mirror, '-c', 'core.hooksPath=/dev/null'];
  await exec('git', [...git, 'fetch', '--no-tags', 'origin', 'refs/heads/main'], {timeout: 90_000});
  await exec('git', [...git, 'merge-base', '--is-ancestor', sha, 'FETCH_HEAD'], {timeout: 15_000});
  const name = 'jarvis-smoke-' + randomUUID();
  // Build the source stream (which, for a verify, extracts and patches a temp tree)
  // before spawning the container, so a failure there can never orphan a running
  // container that the try/finally below would otherwise clean up.
  const {child: source, cleanup} = await sourceStream(cfg, git, sha, edits);
  let container, timer;
  try {
    container = spawn('docker', sandboxArguments(cfg.image, name, command), {stdio: ['pipe', 'inherit', 'inherit']});
    container.stdin.on('error', () => {}); // Docker can exit before consuming stdin; exit codes still gate success.
    source.stdout.pipe(container.stdin);
    const [sourceCode, testCode] = await Promise.race([
      Promise.all([status(source), status(container)]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Smoke timeout.')), 300_000); }),
    ]);
    if (sourceCode !== 0) throw new Error('Source archive failed.');
    return testCode;
  } finally {
    clearTimeout(timer);
    source.kill('SIGKILL');
    container?.kill('SIGKILL');
    await exec('docker', ['rm', '-f', name], {timeout: 15_000}).catch(() => {});
    await cleanup();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = config(process.env);
  cfg.mirror = await realpath(cfg.mirror);
  const {stdout: engine} = await exec('docker', ['info', '--format', '{{json .SecurityOptions}}|{{.CgroupDriver}}|{{.CgroupVersion}}'], {timeout: 15_000});
  const [security, driver, version] = engine.trim().split('|');
  if (!JSON.parse(security)?.includes('name=rootless') || driver !== 'systemd' || version !== '2') {
    throw new Error('The staging runner requires rootless Docker with systemd and cgroup v2.');
  }
  await exec('docker', ['image', 'inspect', cfg.image], {timeout: 15_000});
  const {stdout: origin} = await exec('git', ['-C', cfg.mirror, 'remote', 'get-url', 'origin'], {timeout: 15_000});
  if (!['https://github.com/Rootcause-OBD/OBD2-SOFTWARE.git', 'git@github.com:Rootcause-OBD/OBD2-SOFTWARE.git'].includes(origin.trim())) {
    throw new Error('The source mirror must point to RootCause on GitHub.');
  }
  const once = process.argv.includes('--once');
  do {
    try {
      const result = await oneCheck({token: cfg.token, origin: cfg.origin, execute: (sha, command, edits) => executeCheck(sha, cfg, command, edits)});
      if (result) console.log(result.summary);
      if (once && result?.status !== 'passed') process.exitCode = result ? 1 : 2;
    } catch (e) {
      console.error(e.message);
      if (once) process.exitCode = 1;
    }
    if (!once) await sleep(3000);
  } while (!once);
}
