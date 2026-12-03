import {spawn} from 'node:child_process';
import {readFile, writeFile, mkdir, lstat, realpath, unlink, copyFile} from 'node:fs/promises';
import {resolve, dirname, relative, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {projectPath} from './project-path.mjs';
import {runGstack} from './gstack-agent.mjs';
import {GSTACK} from './gstack-catalog.mjs';

const ORIGIN = 'https://jarvis-rootcause.rootcause669.workers.dev';
const REPO = 'Rootcause-OBD/OBD2-SOFTWARE';
const profiles = {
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

export function applyText(original, edit) {
  if (edit.create) {
    if (original !== null || edit.find !== '' || edit.delete) throw Error('New file already exists or invalid creation.');
    return edit.replace;
  }
  if (original === null || !edit.find) throw Error('File or original text is missing.');
  if (edit.delete) {
    if (edit.find !== original || edit.replace !== '') throw Error('Deletion must match the entire current file.');
    return null;
  }
  const at = original.indexOf(edit.find);
  if (at < 0 || original.indexOf(edit.find, at + 1) !== -1) throw Error('Original text must occur exactly once.');
  return original.slice(0, at) + edit.replace + original.slice(at + edit.find.length);
}

export async function safePath(root, path) {
  if (!projectPath(path)) throw Error('Unsupported repository path.');
  const base = await realpath(root), target = resolve(base, path);
  const rel = relative(base, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('Path escapes the repository.');
  let part = base;
  for (const segment of path.split('/')) {
    part = resolve(part, segment);
    let info;
    try { info = await lstat(part); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (info.isSymbolicLink()) throw Error('Repository symlinks cannot be edited.');
  }
  return target;
}

export async function applyEdits(root, edits) {
  // Validate every edit before writing any file, including repeated edits to one file.
  const planned = new Map();
  for (const edit of edits) {
    const target = await safePath(root, edit.path);
    let original = planned.get(target);
    if (!planned.has(target)) {
      try { original = await readFile(target, 'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; original = null; }
    }
    planned.set(target, applyText(original, edit));
  }
  for (const [target, content] of planned) {
    if (content === null) await unlink(target);
    else { await mkdir(dirname(target), {recursive: true}); await writeFile(target, content, 'utf8'); }
  }
}

export function run(command, args, {cwd, capture = false, captureError = false, timeout = 35 * 60 * 1000} = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, {cwd, env: process.env, stdio: capture ? ['ignore', 'pipe', captureError?'pipe':'inherit'] : 'inherit', detached: process.platform !== 'win32'});
    let output = '', expired = false;
    if (capture) child.stdout.on('data', b => { output = (output + b).slice(-100000); });
    if (capture&&captureError) child.stderr.on('data', b => { output = (output + b).slice(-100000); });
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

async function api(path, body) {
  const r = await fetch(ORIGIN + '/api/runner/' + path, {
    method: 'POST', headers: {Authorization: 'Bearer ' + await identity(), 'Content-Type': 'application/json', ...(process.env.GH_TOKEN ? {'X-Jarvis-Github-Token': process.env.GH_TOKEN} : {})},
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(path === 'gstack/ai' ? 120000 : 30000),
  });
  const data = await r.json();
  if (!r.ok) throw Error('Jarvis runner: HTTP ' + r.status + ' ' + (data.error || 'Request failed.'));
  return data;
}

async function claim() {
  const {job} = await api('claim', {});
  if (!job) { await writeFile(process.env.GITHUB_OUTPUT, 'has_job=false\n', {flag: 'a'}); return; }
  if (!/^[a-f0-9-]{36}$/.test(job.id) || !/^[a-f0-9]{40}$/.test(job.base_sha) || !['patch', 'check', 'command','gstack'].includes(job.kind) || ![...Object.keys(profiles), 'project','gstack'].includes(job.profile)) throw Error('Invalid claimed job.');
  await writeFile(resolve(process.env.RUNNER_TEMP, 'jarvis-job.json'), JSON.stringify(job), {mode: 0o600});
  // Keep the trusted runner separate from the revision and files it will change.
  const own = dirname(fileURLToPath(import.meta.url));
  for (const name of ['action-runner.mjs', 'project-path.mjs','gstack-agent.mjs','project-tools.mjs','gstack-protocol.mjs','gstack-catalog.mjs']) await copyFile(resolve(own, name), resolve(process.env.RUNNER_TEMP, name));
  await writeFile(process.env.GITHUB_OUTPUT, 'has_job=true\nprofile=' + job.profile + '\n', {flag: 'a'});
  console.log('Claimed RootCause job ' + job.id + ' (' + job.kind + ', ' + job.profile + ').');
}

async function execute() {
  const job = JSON.parse(await readFile(resolve(process.env.RUNNER_TEMP, 'jarvis-job.json'), 'utf8'));
  const root = process.env.GITHUB_WORKSPACE, checks = [];
  let skillResult=null,skillPaths=[];
  let result = {id: job.id, status: 'failed', summary: 'Runner did not complete.', checks};
  try {
    await must('git', ['fetch', '--no-tags', 'origin', job.base_sha], {cwd: root});
    await must('git', ['checkout', '--detach', job.base_sha], {cwd: root});
    const actual = await must('git', ['rev-parse', 'HEAD'], {cwd: root, capture: true});
    if (actual !== job.base_sha) throw Error('Checkout does not match the requested revision.');
    const branch = 'jarvis/' + job.id;
    if (['patch','gstack'].includes(job.kind)) {
      await must('git', ['switch', '-c', branch], {cwd: root});
      if(job.kind==='patch')await applyEdits(root, job.edits);
      await must('git', ['config', 'user.name', 'RootCause Jarvis'], {cwd: root});
      await must('git', ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], {cwd: root});
    }
    if(job.kind==='gstack'){
      skillResult=await runGstack({job,root,api,run,safePath});
      const {report,messages,files,status}=skillResult;
      result={...result,status,report,messages,files,summary:'gstack /'+job.edits[0].skill+' '+status+'. See the report in chat.'};
      checks.push({name:'Installed gstack revision '+GSTACK.revision,exit_code:0});
      skillPaths=files.map(f=>f.path);
      if(status==='passed'&&skillPaths.length){
        const profile=skillPaths.every(p=>/\.(md|mdx|txt)$/.test(p))?'docs':skillPaths.every(p=>p.startsWith('tools/jarvis-cloudflare/'))?'agent':skillPaths.every(p=>p.startsWith('apps/web/'))?'web':skillPaths.every(p=>p.startsWith('services/'))?'api':skillPaths.every(p=>p.startsWith('apps/mobile/')||p.startsWith('packages/core/'))?'mobile':skillPaths.every(p=>p.startsWith('apps/edge-daemon/')||p.endsWith('.rs'))?'rust':'full';
        for(const [command,args,subdir] of profiles[profile]){
          const check=await run(command,args,{cwd:subdir?resolve(root,subdir):root});checks.push({name:[command,...args].join(' '),exit_code:check.code});if(check.code!==0)throw Error('Required checks failed after gstack edits: '+checks.at(-1).name);
        }
      }
    }else if (job.kind === 'command') {
      if (job.profile !== 'project' || job.edits.length !== 1 || typeof job.edits[0].command !== 'string') throw Error('Invalid project command.');
      const commandResult = await run('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', job.edits[0].command], {cwd: root});
      checks.push({name: 'Owner project command', exit_code: commandResult.code});
      if (commandResult.code !== 0) throw Error('Project command failed with exit code ' + commandResult.code + '. See the Actions log.');
    } else {
      if (job.profile === 'api') {
        try { await copyFile(resolve(root, '.env.example'), resolve(root, '.env'), 1); }
        catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      for (const [command, args, subdir] of profiles[job.profile] || []) {
        const check = await run(command, args, {cwd: subdir ? resolve(root, subdir) : root});
        checks.push({name: [command, ...args].join(' '), exit_code: check.code});
        if (check.code !== 0) throw Error('Checks failed: ' + checks.at(-1).name + '. See the Actions log.');
      }
      if (!checks.length) throw Error('No check profile was run.');
    }
    if (job.kind === 'patch'||job.kind==='gstack'&&skillResult.status==='passed'&&skillPaths.length) {
      const paths = [...new Set(job.kind==='gstack'?skillPaths:job.edits.map(e => e.path))];
      await must('git', ['config', 'user.name', 'RootCause Jarvis'], {cwd: root});
      await must('git', ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], {cwd: root});
      await must('git', ['add', '--', ...paths], {cwd: root});
      await must('git', ['diff', '--cached', '--check'], {cwd: root});
      const staged=await run('git',['diff','--cached','--quiet'],{cwd:root});
      if(staged.code!==0)await must('git', ['commit', '-m', job.title], {cwd: root});
      await must('git', ['push', 'origin', 'HEAD:refs/heads/' + branch], {cwd: root});
      const commit_sha = await must('git', ['rev-parse', 'HEAD'], {cwd: root, capture: true});
      const pr = await run('gh', ['pr', 'create', '--repo', REPO, '--base', 'main', '--head', branch, '--draft', '--title', job.title, '--body', 'Owner-requested Jarvis job ' + job.id + '. Checks passed in the linked Actions run.'], {cwd: root, capture: true});
      const pr_url = pr.code === 0 && /^https:\/\/github\.com\/Rootcause-OBD\/OBD2-SOFTWARE\/pull\/\d+$/.test(pr.output) ? pr.output : undefined;
      result = {...result, status: 'published', branch, commit_sha, ...(pr_url ? {pr_url} : {}), summary: 'Changes committed and pushed to ' + branch + '. All selected checks passed.' + (pr_url ? ' Draft pull request created.' : ' Pull request creation was unavailable; the branch is ready to review.')};
    } else if(job.kind!=='gstack')result = {...result, status: 'passed', summary: job.kind === 'command' ? 'Owner project command exited successfully. See Actions logs for output.' : 'All selected checks passed.'};
  } catch (e) {
    if (!checks.length) checks.push({name: 'Runner setup or edit validation', exit_code: 1});
    result.status='failed';result.summary = e.message.slice(0, 2000);
    if(job.kind==='gstack'){result.report=(result.report?result.report+'\n\n':'')+'Execution stopped: '+result.summary;result.messages=result.messages||[{role:'user',content:job.edits[0].message}];result.files=result.files||[];}
    console.error(result.summary);
  }
  await api('result', result);
  if (result.status === 'failed') process.exitCode = 1;
}

async function failSetup(){
 const job=JSON.parse(await readFile(resolve(process.env.RUNNER_TEMP,'jarvis-job.json'),'utf8'));
 const body={id:job.id,status:'failed',summary:'Runner setup failed; inspect the linked Actions log.',checks:[{name:'Runner setup',exit_code:1}],...(job.kind==='gstack'?{report:'gstack setup failed before the workflow could complete. The Actions log contains the failing prerequisite.',messages:[{role:'user',content:job.edits[0].message}],files:[]}:{})};
 try{await api('result',body);}catch(e){if(!e.message.includes('HTTP 409'))throw e;}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const phase = process.argv[2];
  if (phase === 'claim') await claim();
  else if (phase === 'execute') await execute();
  else if(phase==='fail')await failSetup();
  else throw Error('Use claim, execute or fail.');
}
