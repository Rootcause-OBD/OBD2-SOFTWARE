import {spawn, execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {DEDICATED_STAGING_ORIGIN, dedicatedCheckCommand} from './dedicated-policy.mjs';

const exec = promisify(execFile);

// The command is one of the allowlisted DEDICATED_CHECKS strings, resolved from the
// claimed job; it is never taken from untrusted input. The sandbox stays fully
// hardened (no network, read-only source, dropped caps, non-root, resource-limited).
export const sandboxArguments = (image, name, command) => [
  'run', '--interactive', '--rm', '--name', name, '--pull', 'never',
  '--network', 'none', '--read-only', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges', '--user', '65532:65532',
  '--pids-limit', '128', '--memory', '768m', '--memory-swap', '768m', '--cpus', '2',
  '--tmpfs', '/work:rw,nosuid,nodev,mode=1777,size=512m',
  '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m',
  '--workdir', '/work', '--entrypoint', '/bin/sh', image, '-ec', 'tar -xf - && exec ' + command,
];

export function config(env) {
  const {JARVIS_DEDICATED_SMOKE_TOKEN: token, JARVIS_SMOKE_IMAGE: image, JARVIS_SOURCE_MIRROR: mirror} = env;
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw new Error('Set JARVIS_DEDICATED_SMOKE_TOKEN to the staging runner secret.');
  if (!/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image ?? '')) throw new Error('Pin JARVIS_SMOKE_IMAGE by digest.');
  if (!mirror?.startsWith('/')) throw new Error('Set JARVIS_SOURCE_MIRROR to an absolute local repository path.');
  return {token, image, mirror};
}

export async function oneCheck({token, execute, request = fetch, runId = randomUUID()}) {
  const rpc = async (operation, input) => {
    const response = await request(DEDICATED_STAGING_ORIGIN + '/api/runner/' + operation, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {authorization: 'JarvisDedicated ' + token, 'x-jarvis-run-id': runId, 'content-type': 'application/json'},
      body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error('Staging runner ' + operation + ' returned HTTP ' + response.status);
    return response.json();
  };
  const {job} = await rpc('claim', {});
  if (!job) return null;
  const command = dedicatedCheckCommand(job.edits);
  if (!/^[a-f0-9-]{36}$/.test(job.id) || !/^[a-f0-9]{40}$/.test(job.base_sha) ||
      job.kind !== 'check' || job.profile !== 'smoke' || !command) throw new Error('Unexpected dedicated runner job.');
  let result;
  try {
    const code = await execute(job.base_sha, command);
    if (!Number.isInteger(code) || code < 0) throw new Error('Invalid check exit code.');
    result = {status: code === 0 ? 'passed' : 'failed', checks: [{name: command, exit_code: code}],
      summary: code === 0 ? 'Isolated staging check passed.' : 'Isolated staging check failed with exit code ' + code + '.'};
  } catch {
    result = {status: 'failed', checks: [{name: 'Dedicated runner setup or execution', exit_code: 1}],
      summary: 'Dedicated runner setup or execution failed; inspect the staging runner logs.'};
  }
  const response = await rpc('result', {id: job.id, ...result});
  if (response.ok !== true) throw new Error('Staging did not acknowledge the result.');
  return result;
}

const status = child => new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('close', code => resolve(code ?? 1));
});

async function executeCheck(sha, cfg, command) {
  const git = ['-C', cfg.mirror, '-c', 'core.hooksPath=/dev/null'];
  await exec('git', [...git, 'fetch', '--no-tags', 'origin', 'refs/heads/main'], {timeout: 90_000});
  await exec('git', [...git, 'merge-base', '--is-ancestor', sha, 'FETCH_HEAD'], {timeout: 15_000});
  const name = 'jarvis-smoke-' + randomUUID();
  const container = spawn('docker', sandboxArguments(cfg.image, name, command), {stdio: ['pipe', 'inherit', 'inherit']});
  const archive = spawn('git', [...git, 'archive', '--format=tar', sha], {stdio: ['ignore', 'pipe', 'inherit']});
  container.stdin.on('error', () => {}); // Docker can exit before consuming stdin; exit codes still gate success.
  archive.stdout.pipe(container.stdin);
  let timer;
  try {
    const [archiveCode, testCode] = await Promise.race([
      Promise.all([status(archive), status(container)]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Smoke timeout.')), 300_000); }),
    ]);
    if (archiveCode !== 0) throw new Error('Source archive failed.');
    return testCode;
  } finally {
    clearTimeout(timer);
    archive.kill('SIGKILL');
    container.kill('SIGKILL');
    await exec('docker', ['rm', '-f', name], {timeout: 15_000}).catch(() => {});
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
      const result = await oneCheck({token: cfg.token, execute: (sha, command) => executeCheck(sha, cfg, command)});
      if (result) console.log(result.summary);
      if (once && result?.status !== 'passed') process.exitCode = result ? 1 : 2;
    } catch (e) {
      console.error(e.message);
      if (once) process.exitCode = 1;
    }
    if (!once) await sleep(3000);
  } while (!once);
}
