import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp, writeFile, readFile, mkdir, symlink, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import worker, {route, digest, seal} from '../worker.mjs';
import {automaticAllowed} from '../upgrade-policy.mjs';
import {projectPath} from '../project-path.mjs';
import {validateEdits, queueJob, claimJob, finishJob, verifyRunnerToken, AUDIENCE, WORKFLOW} from '../runner.mjs';
import {applyText, applyEdits, safePath, run} from '../action-runner.mjs';
import {sourceAllowed, codingRequest} from '../coding.mjs';
import {ASSETS} from '../assets.mjs';
import {menuEntries,filterEntries,slashQuery} from '../slash-menu.mjs';

const SHA = 'a'.repeat(40);
const base = 'https://jarvis-rootcause.rootcause669.workers.dev';

async function environment(t, {mode = 'autonomous', paused = 0} = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE upgrade_control(id INTEGER PRIMARY KEY,mode TEXT,paused INTEGER,updated_at TEXT);
    CREATE TABLE runner_config(id INTEGER PRIMARY KEY,enabled INTEGER,last_seen TEXT,last_run_id TEXT,last_workflow_sha TEXT);
    CREATE TABLE code_jobs(id TEXT PRIMARY KEY,title TEXT,kind TEXT,profile TEXT,base_sha TEXT,edits TEXT,status TEXT DEFAULT 'queued',created_at TEXT,started_at TEXT,completed_at TEXT,run_id TEXT,run_attempt TEXT,lease_until INTEGER,summary TEXT DEFAULT '',branch TEXT,pr_url TEXT,commit_sha TEXT,checks TEXT DEFAULT '[]');
    CREATE TABLE upgrade_proposals(id TEXT PRIMARY KEY,title TEXT,payload TEXT,status TEXT,created_at TEXT);
    CREATE TABLE activity(id TEXT,kind TEXT,detail TEXT,created_at TEXT);
    CREATE TABLE sessions(hash TEXT,expires INTEGER);
    CREATE TABLE limits(key TEXT PRIMARY KEY,count INTEGER,expires INTEGER);
    CREATE TABLE messages(id TEXT,role TEXT,content TEXT,created_at TEXT);
    CREATE TABLE tasks(id TEXT,title TEXT,status TEXT,priority TEXT,created_at TEXT);
    CREATE TABLE memories(id TEXT,title TEXT,content TEXT,created_at TEXT);
    CREATE TABLE integrations(id TEXT,config TEXT,secret TEXT,updated_at TEXT);
    CREATE TABLE repo_snapshot(id INTEGER PRIMARY KEY,repo TEXT,head_sha TEXT,snapshot TEXT,captured_at TEXT);
    CREATE TABLE repo_documents(path TEXT PRIMARY KEY,sha TEXT,commit_sha TEXT,url TEXT,content TEXT,captured_at TEXT);
    INSERT INTO runner_config VALUES(1,1,NULL,NULL,NULL);
  `);
  db.prepare('INSERT INTO upgrade_control VALUES(1,?,?,?)').run(mode, paused, new Date().toISOString());
  db.prepare('INSERT INTO sessions VALUES(?,?)').run(await digest('owner-session'), Date.now() + 60000);
  const wrap = (sql, params = []) => ({
    bind(...values) { return wrap(sql, values); },
    async first() { return db.prepare(sql).get(...params) || null; },
    async all() { return {results: db.prepare(sql).all(...params)}; },
    async run() { return {meta: {changes: Number(db.prepare(sql).run(...params).changes)}}; },
  });
  const env = {DB: {prepare: sql => wrap(sql), async batch(statements) {
    db.exec('BEGIN');
    try { const results = []; for (const statement of statements) results.push(await statement.run()); db.exec('COMMIT'); return results; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }}};
  return {env, db};
}

function request(message, {authenticated = true, origin = base} = {}) {
  return new Request(base + '/api/chat', {method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: origin, 'X-Jarvis-Request': '1',
    ...(authenticated ? {Cookie: '__Host-jarvis=owner-session'} : {}),
  }, body: JSON.stringify({message})});
}

function github(t) {
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  globalThis.fetch = async url => {
    assert.ok(String(url).startsWith('https://api.github.com/repos/fadedyouth987/OBD2-SOFTWARE/'));
    if (String(url).includes('/commits/')) return Response.json({sha: SHA});
    if (String(url).includes('/git/trees/')) return Response.json({tree: [{type: 'blob', path: 'docs/example.md', sha: 'b'.repeat(40), size: 14}]});
    if (String(url).includes('/git/blobs/')) return Response.json({encoding: 'base64', content: btoa('Original text\n')});
    throw Error('Unexpected GitHub request: ' + url);
  };
}

test('full project access covers owner code requests; other modes preserve their limits', () => {
  const job = {profile: 'web', edits: [{path: 'apps/web/a.ts', find: 'a', replace: 'b'}]};
  assert.equal(automaticAllowed({mode: 'autonomous', paused: 0}, job), true);
  assert.equal(automaticAllowed({mode: 'manual', paused: 0}, job), false);
  assert.equal(automaticAllowed({mode: 'semi', paused: 0}, job), false);
  assert.equal(automaticAllowed({mode: 'autonomous', paused: 1}, job), false);
  assert.equal(automaticAllowed({mode: 'semi', paused: 0}, {profile: 'docs', edits: [{path: 'docs/a.md', find: 'a', replace: 'b'}]}), true);
});

test('project file policy includes infrastructure, workflows, lockfiles and styles', () => {
  for (const path of ['package.json', 'pnpm-lock.yaml', '.github/workflows/deploy.yml', 'infra/docker-compose.yml', 'scripts/setup.ps1', 'services/cloud-api/alembic/versions/change.py', 'tools/jarvis-cloudflare/worker.mjs', 'apps/web/src/app/(dashboard)/page.tsx', 'apps/web/src/app/globals.css', '.env.example']) {
    assert.equal(projectPath(path), true, path);
    assert.equal(sourceAllowed(path, 100), true, path);
  }
});

test('file policy blocks traversal, secret files, Git internals and local runtime data', () => {
  for (const path of ['../a', '/a', 'a/../../b', 'a\\..\\b', '.git/config', '.env', '.env.production', '.aws/credentials', '.ssh/id_rsa', 'keys/private-key.pem', '.dev.vars', 'secrets.json', 'node_modules/a.js', '.workshop-dev/token.json', 'a//b', 'a/./b', 'a\nfile', 'https://evil/a']) assert.equal(projectPath(path), false, path);
});

test('exact edits support create, replace and complete-file delete', () => {
  assert.equal(applyText(null, {create: true, find: '', replace: 'new'}), 'new');
  assert.equal(applyText('before abc after', {find: 'abc', replace: 'XYZ'}), 'before XYZ after');
  assert.equal(applyText('old', {find: 'old', replace: '', delete: true}), null);
  assert.throws(() => applyText('old', {find: 'ol', replace: '', delete: true}));
  assert.throws(() => applyText('abc abc', {find: 'abc', replace: 'XYZ'}));
  assert.throws(() => applyText('existing', {create: true, find: '', replace: 'new'}));
  assert.throws(() => applyText('original', {find: 'missing', replace: 'new'}));
});

test('server validates deletion shape and edit size before queueing', () => {
  assert.deepEqual(validateEdits([{path: 'docs/a.md', find: 'old', replace: '', delete: true}]), [{path: 'docs/a.md', find: 'old', replace: '', delete: true}]);
  assert.throws(() => validateEdits([{path: 'docs/a.md', find: '', replace: '', delete: true}]));
  assert.throws(() => validateEdits([{path: '.env', find: 'a', replace: 'b'}]));
  assert.throws(() => validateEdits([{path: 'docs/a.md', find: 'a', replace: 'x'.repeat(16001)}]));
});

test('runner validates every edit before any filesystem mutation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'jarvis-edit-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await writeFile(join(root, 'a.txt'), 'one');
  await assert.rejects(applyEdits(root, [{path: 'a.txt', find: 'one', replace: 'two'}, {path: 'b.txt', find: 'missing', replace: 'three'}]));
  assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'one');
  await applyEdits(root, [{path: 'a.txt', find: 'one', replace: 'two'}, {path: 'new/sub.txt', find: '', replace: 'created', create: true}]);
  assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'two');
  assert.equal(await readFile(join(root, 'new/sub.txt'), 'utf8'), 'created');
  await applyEdits(root, [{path: 'a.txt', find: 'two', replace: '', delete: true}]);
  await assert.rejects(readFile(join(root, 'a.txt')), {code: 'ENOENT'});
});

test('runner refuses symlinks that lead out of the checkout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'jarvis-path-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const inside = join(root, 'checkout'), outside = join(root, 'outside');
  await mkdir(inside); await mkdir(outside);
  await symlink(outside, join(inside, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(safePath(inside, 'linked/code.ts'), /symlink/);
  await assert.rejects(safePath(inside, '../outside/code.ts'));
});

test('queued work can wait for a heartbeat without pretending it ran', async t => {
  const {env, db} = await environment(t);
  const job = await queueJob(env, {title: 'Self-check', kind: 'check', profile: 'smoke', base_sha: SHA});
  assert.equal(job.status, 'queued');
  assert.equal(db.prepare('SELECT status FROM code_jobs').get().status, 'queued');
  const claims = {run_id: '42', run_attempt: '1', workflow_sha: SHA};
  const claimed = await claimJob(env, claims);
  assert.equal(claimed.job.id, job.id);
  assert.equal((await claimJob(env, {...claims, run_id: '43'})).job, null);
  await assert.rejects(finishJob(env, {...claims, run_id: '43'}, {id: job.id, status: 'passed', summary: 'done', checks: [{name: 'test', exit_code: 0}]}), /does not own/);
  await finishJob(env, claims, {id: job.id, status: 'passed', summary: 'done', checks: [{name: 'test', exit_code: 0}]});
  assert.equal(db.prepare('SELECT status FROM code_jobs').get().status, 'passed');
});

test('manual mode cannot execute project commands and pause stops new jobs', async t => {
  const {env, db} = await environment(t, {mode: 'manual'});
  await assert.rejects(queueJob(env, {title: 'command', kind: 'command', profile: 'project', base_sha: SHA, edits: [{command: 'git status'}]}), /Full project access/);
  db.exec('UPDATE upgrade_control SET paused=1');
  await assert.rejects(queueJob(env, {title: 'check', kind: 'check', base_sha: SHA}), /paused/);
});

test('code patches still require an exact stored proposal and matching platform checks', async t => {
  const {env, db} = await environment(t);
  const patch = {title: 'code', profile: 'web', base_sha: SHA, edits: [{path: 'apps/web/a.ts', find: 'a', replace: 'b'}]};
  await assert.rejects(queueJob(env, patch), /proposal/);
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO upgrade_proposals VALUES(?,?,?,?,?)').run(id, patch.title, JSON.stringify(patch), 'pending', new Date().toISOString());
  await assert.rejects(queueJob(env, {...patch, profile: 'docs', proposalId: id}), /Documentation checks/);
  await queueJob(env, {...patch, proposalId: id, automatic: true});
  assert.equal(db.prepare('SELECT status FROM upgrade_proposals').get().status, 'queued');
  await assert.rejects(queueJob(env, {...patch, proposalId: id, automatic: true}));
});

test('anonymous and cross-origin requests cannot invoke project commands', async t => {
  const {env, db} = await environment(t);
  assert.equal((await worker.fetch(request('run command: git status', {authenticated: false}), env)).status, 401);
  assert.equal((await worker.fetch(request('run command: git status', {origin: 'https://other.example'}), env)).status, 403);
  assert.equal(db.prepare('SELECT count(*) AS n FROM code_jobs').get().n, 0);
});

test('owner explicit project commands queue without requiring the AI provider', async t => {
  const {env, db} = await environment(t); github(t);
  const response = await route(request('run command: git status --short'), env);
  const data = await response.json();
  assert.equal(data.job.status, 'queued');
  const job = db.prepare('SELECT * FROM code_jobs').get();
  assert.equal(job.kind, 'command');
  assert.deepEqual(JSON.parse(job.edits), [{command: 'git status --short'}]);
  assert.match(data.reply, /has not run yet/);
});

test('merge requests translate only explicit owner PR numbers into commands', async t => {
  const {env, db} = await environment(t); github(t);
  await route(request('merge PR #123'), env);
  assert.equal(JSON.parse(db.prepare('SELECT edits FROM code_jobs').get().edits)[0].command, 'gh pr merge 123 --squash');
});

test('implementation chat reads current source and queues concrete edits in full mode', async t => {
  const {env, db} = await environment(t); github(t);
  env.AI = {async run(model, args) {
    assert.match(args.messages[0].content, /CAN queue your concrete edits/);
    assert.match(args.messages[0].content, /Original text/);
    return {response: JSON.stringify({reply: 'Prepared the requested change.', title: 'Correct example', profile: 'docs', edits: [{path: 'docs/example.md', find: 'Original text', replace: 'Corrected text'}]})};
  }};
  const data = await (await route(request('Fix docs/example.md'), env)).json();
  assert.equal(data.job.status, 'queued');
  assert.equal(db.prepare('SELECT status FROM upgrade_proposals').get().status, 'queued');
  assert.equal(data.source.capabilities.applyChanges, true);
  assert.match(data.reply, /Project change queued/);
});

test('manual implementation still saves a reviewable proposal', async t => {
  const {env, db} = await environment(t, {mode: 'manual'}); github(t);
  env.AI = {async run() { return {response: JSON.stringify({reply: 'Prepared.', title: 'Correct example', profile: 'docs', edits: [{path: 'docs/example.md', find: 'Original text', replace: 'Corrected text'}]})}; }};
  const data = await (await route(request('Fix docs/example.md'), env)).json();
  assert.equal(data.job, null);
  assert.equal(db.prepare('SELECT status FROM upgrade_proposals').get().status, 'pending');
});

test('coding followups retain source request context', () => {
  assert.match(codingRequest('fix it', [{role: 'user', content: 'Review docs/example.md'}]), /docs\/example.md/);
  assert.equal(codingRequest('What is the weather?', []), null);
});

test('invalid or forged runner tokens cannot claim privileged jobs', async () => {
  await assert.rejects(verifyRunnerToken('invalid'), /Invalid runner identity/);
  const {publicKey, privateKey} = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign', 'verify']);
  const jwk = {...await crypto.subtle.exportKey('jwk', publicKey), kid: 'test', alg: 'RS256', use: 'sig'};
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = {iss: 'https://token.actions.githubusercontent.com', aud: AUDIENCE, iat: now, nbf: now, exp: now + 300, repository: 'fadedyouth987/OBD2-SOFTWARE', repository_id: '1463737570', repository_owner_id: '208262000', ref: 'refs/heads/main', workflow_ref: WORKFLOW, event_name: 'schedule', run_id: '42', run_attempt: '1', workflow_sha: SHA};
  async function sign(payload) {
    const input = encode({alg: 'RS256', kid: 'test'}) + '.' + encode(payload);
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(input));
    return input + '.' + Buffer.from(signature).toString('base64url');
  }
  assert.equal((await verifyRunnerToken(await sign(claims), {getKeys: async () => [jwk]})).run_id, '42');
  await assert.rejects(verifyRunnerToken(await sign({...claims, repository_id: '1'}), {getKeys: async () => [jwk]}), /not authorized/);
  await assert.rejects(verifyRunnerToken(await sign({...claims, ref: 'refs/heads/untrusted'}), {getKeys: async () => [jwk]}), /not authorized/);
  await assert.rejects(verifyRunnerToken(await sign({...claims, exp: now - 1}), {getKeys: async () => [jwk]}), /expired/);
});

test('runner records real nonzero command exits', async () => {
  const result = await run(process.execPath, ['-e', 'process.exit(7)'], {cwd: resolve('.')});
  assert.equal(result.code, 7);
});

test('UI exposes accurate full-access controls and allows queueing while offline', () => {
  const app = ASSETS['/app.js'].body;
  assert.match(app, /Full project access/);
  assert.doesNotMatch(app, /Autonomous \(bounded preview\)|!r.enabled\|\|!r.connected\|\|busy/);
});

test('slash menu includes every saved skill, custom skills and supported tools', () => {
  const entries=menuEntries([{id:'custom-check',title:'My custom check',category:'Engineering'}],[{id:'cloudflare',has_secret:1},{id:'sentry',has_secret:0}]);
  assert.equal(entries.find(e=>e.skill==='custom-check').title,'My custom check');
  assert.equal(entries.find(e=>e.id==='tool-command').prefix,'run command: ');
  assert.ok(entries.some(e=>e.id==='tool-merge'));
  assert.ok(entries.some(e=>e.connection==='cloudflare'));
  assert.ok(!entries.some(e=>e.connection==='sentry'));
  assert.deepEqual(filterEntries(entries,'custom-check').map(e=>e.skill),['custom-check']);
  assert.equal(filterEntries(entries,'no-such-tool').length,0);
});

test('slash query detects typing at a word boundary without mistaking repository paths', () => {
  assert.deepEqual(slashQuery('/'),{query:'',start:0,end:1});
  assert.deepEqual(slashQuery('Please /debug'),{query:'debug',start:7,end:13});
  assert.equal(slashQuery('apps/web/src/page.tsx'),null);
  assert.equal(slashQuery('https://example.com'),null);
  assert.equal(slashQuery('/debug\n'),null);
  assert.deepEqual(slashQuery('/debug after',6),{query:'debug',start:0,end:6});
});

test('authenticated repository reads verify a published branch result', async t => {
  const {env,db}=await environment(t);
  const id=crypto.randomUUID(),patch={title:'Published docs',profile:'docs',base_sha:SHA,edits:[{path:'docs/a.md',find:'a',replace:'b'}]};
  db.prepare('INSERT INTO upgrade_proposals VALUES(?,?,?,?,?)').run(id,patch.title,JSON.stringify(patch),'pending',new Date().toISOString());
  await queueJob(env,{...patch,proposalId:id,automatic:true});
  const claims={run_id:'42',run_attempt:'1',workflow_sha:SHA};
  await claimJob(env,claims);
  const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});
  globalThis.fetch=async(url,options)=>{assert.match(String(url),/git\/ref\/heads\/jarvis\//);assert.equal(options.headers.Authorization,'Bearer scoped-runner-token');return Response.json({object:{sha:'c'.repeat(40)}});};
  await finishJob(env,claims,{id,status:'published',summary:'Pushed after passing checks.',branch:'jarvis/'+id,commit_sha:'c'.repeat(40),checks:[{name:'git diff --check',exit_code:0}]},{token:'scoped-runner-token'});
  assert.equal(db.prepare('SELECT status FROM code_jobs').get().status,'published');
});

test('a connected GitHub integration wakes the runner without exposing its token', async t => {
  const {env,db}=await environment(t);
  env.ENCRYPTION_KEY='12'.repeat(32);
  db.prepare('INSERT INTO integrations VALUES(?,?,?,?)').run('github','{}',await seal('test-repository-token',env.ENCRYPTION_KEY),new Date().toISOString());
  const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});let dispatched=false;
  globalThis.fetch=async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer test-repository-token');
    if(String(url).endsWith('/commits/main'))return Response.json({sha:SHA});
    assert.ok(String(url).endsWith('/actions/workflows/jarvis-code-runner.yml/dispatches'));
    assert.equal(options.method,'POST');dispatched=true;return new Response(null,{status:204});
  };
  const data=await(await route(request('run command: git status'),env)).json();
  assert.equal(dispatched,true);
  assert.ok(!JSON.stringify(data).includes('test-repository-token'));
});
