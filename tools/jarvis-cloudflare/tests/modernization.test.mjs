import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import { route, digest, seal } from '../worker.mjs';
import { GSTACK_SCHEMA } from '../gstack-service.mjs';
import { ASSETS } from '../assets.mjs';
import { menuEntries } from '../slash-menu.mjs';
import { renderSkillsHubHTML, renderSettingsHubHTML } from '../hub-ui.mjs';
import { queueJob } from '../runner.mjs';
import { createMissionRoute, missionScope } from '../mission-api.mjs';
import {
  sanitizeIsolatedEnv,
  verifyCandidateChanges,
  d1EvidenceStore,
  createIsolatedMissionExecutor,
  tickMissionScheduler,
  publishReviewedMissionCandidate,
} from '../mission-runtime.mjs';

const SHA = 'b'.repeat(40);
const BASE = 'https://jarvis-rootcause.rootcause669.workers.dev';

async function makeTestEnv(t, { mode = 'autonomous', paused = 0 } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE upgrade_control(id INTEGER PRIMARY KEY,mode TEXT,paused INTEGER,updated_at TEXT);
    CREATE TABLE runner_config(id INTEGER PRIMARY KEY,enabled INTEGER,last_seen TEXT,last_run_id TEXT,last_workflow_sha TEXT);
    CREATE TABLE brain_config(id INTEGER PRIMARY KEY,enabled INTEGER,interval_minutes INTEGER DEFAULT 5,last_run_at TEXT,last_status TEXT,last_summary TEXT,updated_at TEXT);
    CREATE TABLE brain_control(id INTEGER PRIMARY KEY,lease_until INTEGER);
    CREATE TABLE brain_budget(day TEXT PRIMARY KEY,used INTEGER);
    CREATE TABLE brain_runs(id TEXT PRIMARY KEY,trigger TEXT,status TEXT,head_sha TEXT,summary TEXT,report TEXT DEFAULT '{}',error TEXT,started_at TEXT,finished_at TEXT);
    CREATE TABLE brain_artifacts(id TEXT PRIMARY KEY,run_id TEXT,kind TEXT,title TEXT,content TEXT,created_at TEXT);
    CREATE TABLE code_jobs(id TEXT PRIMARY KEY,title TEXT,kind TEXT,profile TEXT,base_sha TEXT,edits TEXT,status TEXT DEFAULT 'queued',created_at TEXT,started_at TEXT,completed_at TEXT,run_id TEXT,run_attempt TEXT,lease_until INTEGER,summary TEXT DEFAULT '',branch TEXT,pr_url TEXT,commit_sha TEXT,checks TEXT DEFAULT '[]');
    CREATE TABLE upgrade_proposals(id TEXT PRIMARY KEY,title TEXT,payload TEXT,status TEXT,created_at TEXT);
    CREATE TABLE activity(id TEXT,kind TEXT,detail TEXT,created_at TEXT);
    CREATE TABLE sessions(hash TEXT,expires INTEGER,email TEXT);
    CREATE TABLE chat_threads(id TEXT PRIMARY KEY,title TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE chat_thread_messages(id TEXT PRIMARY KEY,thread_id TEXT,role TEXT,content TEXT,created_at TEXT);
    CREATE TABLE chat_work_links(ref TEXT PRIMARY KEY,thread_id TEXT,created_at TEXT);
    CREATE TABLE llm_daily(day TEXT,kind TEXT,count INTEGER,PRIMARY KEY(day,kind));
    CREATE TABLE llm_control(key TEXT PRIMARY KEY,value INTEGER);
    CREATE TABLE skills(id TEXT PRIMARY KEY,title TEXT,category TEXT,content TEXT,created_at TEXT);
    CREATE TABLE approvals(id TEXT PRIMARY KEY,title TEXT,content TEXT,status TEXT,created_at TEXT);
    CREATE TABLE limits(key TEXT PRIMARY KEY,count INTEGER,expires INTEGER);
    CREATE TABLE messages(id TEXT,role TEXT,content TEXT,created_at TEXT);
    CREATE TABLE tasks(id TEXT,title TEXT,status TEXT,priority TEXT,created_at TEXT);
    CREATE TABLE memories(id TEXT,title TEXT,content TEXT,created_at TEXT);
    CREATE TABLE integrations(id TEXT PRIMARY KEY,config TEXT,secret TEXT,updated_at TEXT);
    CREATE TABLE repo_snapshot(id INTEGER PRIMARY KEY,repo TEXT,head_sha TEXT,snapshot TEXT,captured_at TEXT);
    CREATE TABLE repo_documents(path TEXT PRIMARY KEY,sha TEXT,commit_sha TEXT,url TEXT,content TEXT,captured_at TEXT);
    INSERT INTO runner_config VALUES(1,1,NULL,NULL,NULL);
    INSERT INTO brain_config(id,enabled,updated_at) VALUES(1,1,'2026-12-05T00:00:00Z');
    INSERT INTO brain_control VALUES(1,0);
  `);
  db.prepare('INSERT INTO upgrade_control VALUES(1,?,?,?)').run(mode, paused, new Date().toISOString());
  db.exec(GSTACK_SCHEMA);
  db.prepare('INSERT INTO sessions(hash,expires,email) VALUES(?,?,?)').run(
    await digest('owner-session'),
    Date.now() + 60_000,
    'jack@rootcauseobd.com.au'
  );
  const wrap = (sql, params = []) => ({
    bind(...values) { return wrap(sql, values); },
    async first() { return db.prepare(sql).get(...params) || null; },
    async all() { return { results: db.prepare(sql).all(...params) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...params).changes) } }; },
  });
  const env = {
    ENCRYPTION_KEY: 'cd'.repeat(32),
    DB: {
      prepare: sql => wrap(sql),
      async batch(statements) {
        db.exec('BEGIN');
        try {
          const results = [];
          for (const st of statements) results.push(await st.run());
          db.exec('COMMIT');
          return results;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      },
    },
    KNOWLEDGE_DB: {
      prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }), first: async () => null, run: async () => ({ meta: { changes: 0 } }) }) }),
    },
  };
  return { env, db };
}

function apiReq(path, { method = 'GET', body, auth = true } = {}) {
  return new Request(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { Origin: BASE, 'X-Jarvis-Request': '1' } : {}),
      ...(auth ? { Cookie: '__Host-jarvis=owner-session' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test('embedded browser /app.js and /hub-ui.mjs pass Node ESM syntax check and expose Codex/Claude/Antigravity hubs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jarvis-ui-syntax-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ['/app.js', '/hub-ui.mjs', '/slash-menu.mjs']) {
    assert.ok(ASSETS[name]?.body, `missing asset ${name}`);
    const file = join(dir, name.slice(1).replace(/\//g, '_'));
    await writeFile(file, ASSETS[name].body, 'utf8');
    const code = await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['--check', file], { stdio: 'ignore' });
      p.on('error', reject);
      p.on('close', resolve);
    });
    assert.equal(code, 0, `${name} failed ESM syntax check`);
  }
  assert.match(ASSETS['/app.js'].body, /Skills & Plugins/);
  assert.match(ASSETS['/app.js'].body, /renderSettingsHubHTML/);
  for (const tab of ['General &amp; Workspace', 'Models &amp; Providers', 'Skills &amp; Plugins', 'Execution &amp; Safety', 'Connections &amp; Secrets']) {
    const html = renderSettingsHubHTML({ owner: 'jack@rootcauseobd.com.au' }, { tab: 'general' });
    assert.ok(html.includes(tab), `missing Settings tab ${tab}`);
  }
  const skillsHtml = renderSkillsHubHTML({
    registry: {
      packs: [{ id: 'pack:gstack', kind: 'pack', title: 'gstack Engineering Suite', version: '1.101.0.0', category: 'Engineering', description: 'desc', enabled: true }],
      tools: [],
      skills: [],
      connectors: [],
      counts: { packsEnabled: 1, packsTotal: 1, toolsEnabled: 5, toolsTotal: 5, skillsEnabled: 106, skillsTotal: 106, connectorsConnected: 0 },
    },
  });
  assert.match(skillsHtml, /data-plugin-toggle="pack:gstack"/);
});

test('unified Skills & Plugins registry toggles gate slash-menu entries and /api/chat execution', async t => {
  const { env } = await makeTestEnv(t);

  // Initial state: gstack pack & tools enabled
  const reg0 = await (await route(apiReq('/api/plugins'), env)).json();
  assert.equal(reg0.counts.packsEnabled, 2);
  assert.equal(reg0.counts.toolsEnabled, 5);

  // Disable pack:gstack -> removes gstack skills & /agent from slash menu and blocks /review in chat
  const toggleOff = await (await route(apiReq('/api/plugins/toggle', {
    method: 'POST',
    body: { id: 'pack:gstack', enabled: false },
  }), env)).json();
  assert.equal(toggleOff.enabled, false);

  const stateAfter = await (await route(apiReq('/api/state'), env)).json();
  assert.ok(stateAfter.registry.disabledIds.includes('pack:gstack'));
  const entries = menuEntries(stateAfter.skills, stateAfter.integrations, stateAfter.registry.disabledIds);
  assert.ok(!entries.some(e => e.group === 'gstack'), 'gstack skills hidden when pack:gstack disabled');
  assert.ok(!entries.some(e => e.id === 'tool-agent'), '/agent hidden when pack:gstack disabled');

  await assert.rejects(
    () => route(apiReq('/api/chat', { method: 'POST', body: { message: '/review check auth' } }), env),
    err => err.status === 409 && /disabled/i.test(err.message)
  );

  // Disable tool:project-shell -> blocks project test/shell commands in chat
  await route(apiReq('/api/plugins/toggle', {
    method: 'POST',
    body: { id: 'tool:project-shell', enabled: false },
  }), env);
  await assert.rejects(
    () => route(apiReq('/api/chat', { method: 'POST', body: { message: 'run command: git status' } }), env),
    err => err.status === 409 && /disabled/i.test(err.message)
  );

  // Create and delete a custom skill; pinned gstack deletion is refused
  const created = await (await route(apiReq('/api/skills', {
    method: 'POST',
    body: { id: 'custom-au-audit', title: 'AU Tax Check', category: 'Finance', content: 'Check ABN & GST.' },
  }), env)).json();
  assert.equal(created.id, 'custom-au-audit');

  await assert.rejects(
    () => route(apiReq('/api/skills/gstack-autoplan', { method: 'DELETE', body: {} }), env),
    err => err.status === 400 && /gstack/i.test(err.message)
  );

  const deleted = await (await route(apiReq('/api/skills/custom-au-audit', { method: 'DELETE', body: {} }), env)).json();
  assert.equal(deleted.ok, true);
});

test('Unified Settings enforces workspace isolation metadata, fallback policy, and restored job queue limits', async t => {
  const { env, db } = await makeTestEnv(t);
  await db.prepare('INSERT INTO integrations VALUES(?,?,?,?)').run(
    'github',
    '{}',
    await seal('secret-gh-token-never-expose', env.ENCRYPTION_KEY),
    new Date().toISOString()
  );

  const settings = await (await route(apiReq('/api/settings'), env)).json();
  assert.equal(settings.workspace.id, 'rootcause');
  assert.ok(settings.workspace.isolatedFrom.some(s => /Workspace A/i.test(s)));
  assert.ok(!JSON.stringify(settings).includes('secret-gh-token-never-expose'));
  assert.equal(settings.connections.find(c => c.id === 'github').connected, true);

  // Update maxConcurrentJobs to 2 and allowWorkersAiFallback to false
  const updated = await (await route(apiReq('/api/settings', {
    method: 'POST',
    body: { maxConcurrentJobs: 2, allowWorkersAiFallback: false },
  }), env)).json();
  assert.equal(updated.ok, true);

  // Queueing 2 jobs succeeds; 3rd concurrent job is blocked with 429
  await queueJob(env, { title: 'Check 1', kind: 'check', profile: 'smoke', base_sha: SHA });
  await queueJob(env, { title: 'Check 2', kind: 'check', profile: 'smoke', base_sha: SHA });
  await assert.rejects(
    () => queueJob(env, { title: 'Check 3', kind: 'check', profile: 'smoke', base_sha: SHA }),
    err => err.status === 429 && /Queue limit reached/i.test(err.message)
  );

  // With allowWorkersAiFallback=false and no Ollama key, read-only chat does NOT silently use Workers AI
  let fallbackUsed = false;
  env.AI = { run: async () => { fallbackUsed = true; return { response: 'Should not run' }; } };
  await assert.rejects(
    () => route(apiReq('/api/chat', { method: 'POST', body: { message: 'Hello there' } }), env),
    err => err.status === 503
  );
  assert.equal(fallbackUsed, false);
});

test('Autonomous Missions v1 isolated runtime executes patch -> test -> review and gates draft PR publication', async t => {
  const { env } = await makeTestEnv(t);
  const scope = missionScope('jack@rootcauseobd.com.au');
  const evidenceStore = d1EvidenceStore(env.DB);

  // Environment sanitizer strips secrets
  const cleanEnv = sanitizeIsolatedEnv({
    CI: '1',
    GH_TOKEN: 'secret',
    OLLAMA_API_KEY: 'secret',
    STRIPE_SECRET_KEY: 'sk_test_123',
    CLOUDFLARE_API_TOKEN: 'cf_123',
    SAFE_FLAG: 'yes',
  });
  assert.deepEqual(cleanEnv, { CI: '1', SAFE_FLAG: 'yes' });

  // Candidate verifier blocks .env and accepts valid project paths
  await assert.rejects(() => verifyCandidateChanges(SHA, [{ path: '.env', content: 'BAD=1' }]), /disallowed/);

  const mission = await createMissionRoute(env, scope, {
    objective: 'Harden JARVIS settings validation',
    baseSha: SHA,
    steps: [
      { kind: 'patch', task: 'Add validation check' },
      { kind: 'test', task: 'Run JARVIS regression tests' },
      { kind: 'review', task: 'Independent security review' },
    ],
  }, 1_000_000);

  let sandboxSpecs = [];
  const executor = createIsolatedMissionExecutor({
    evidenceStore,
    async runSandboxSlice(slice, spec) {
      sandboxSpecs.push(spec);
      assert.equal(spec.network, 'none');
      assert.equal(spec.credentials, 'none');
      if (slice.kind === 'patch') {
        return {
          outcome: 'passed',
          changes: [{ path: 'tools/jarvis-cloudflare/README.md', content: '# Updated\n' }],
          checks: [{ name: 'apply-candidate', exitCode: 0 }],
        };
      }
      if (slice.kind === 'test') {
        return {
          outcome: 'passed',
          checks: [{ name: 'node --test', exitCode: 0 }],
        };
      }
      return {
        outcome: 'passed',
        independentReview: true,
        checks: [{ name: 'independent-review', exitCode: 0 }],
      };
    },
  });

  // Drive all 3 stages (claim+start, then settle result on next scheduler tick)
  let now = 1_001_000;
  for (let i = 0; i < 6; i++) {
    await tickMissionScheduler(env, { executor, now });
    now += 1_000;
  }

  const finalView = await (await route(apiReq('/api/missions/' + mission.id), env)).json();
  assert.equal(finalView.status, 'completed');
  assert.match(finalView.checkpoint, /^candidate:[a-f0-9]{64}$/);
  assert.equal(sandboxSpecs.length, 3);

  // Publishing without explicit ownerApproved=true is refused (403)
  await assert.rejects(
    () => publishReviewedMissionCandidate(env, {
      missionId: mission.id,
      scope,
      evidenceStore,
      ownerApproved: false,
      githubPublish: async () => ({ commitSha: 'c'.repeat(40), prUrl: 'https://github.com/Rootcause-OBD/OBD2-SOFTWARE/pull/99' }),
    }),
    err => err.status === 403
  );

  // Publishing with ownerApproved=true verifies SHA-256 test+review digests and opens a draft PR
  let publishedCall = null;
  const pub = await publishReviewedMissionCandidate(env, {
    missionId: mission.id,
    scope,
    evidenceStore,
    ownerApproved: true,
    async githubPublish(args) {
      publishedCall = args;
      return { commitSha: 'c'.repeat(40), prUrl: 'https://github.com/Rootcause-OBD/OBD2-SOFTWARE/pull/99' };
    },
  });
  assert.equal(pub.ok, true);
  assert.equal(pub.rollbackRef, SHA);
  assert.equal(publishedCall.draft, true);
  assert.equal(publishedCall.branch, 'jarvis/mission-' + mission.id);
});

test('chat workstation assets satisfy strict CSP and expose personalization + external model UI', () => {
  for (const name of ['/index.html', '/preview.html', '/app.js', '/preview.js', '/hub-ui.mjs']) {
    const body = ASSETS[name]?.body || '';
    assert.ok(body.length > 0, `missing asset ${name}`);
    assert.doesNotMatch(body, /<style[\s>]/i, `${name} must not inject inline style tags`);
    assert.doesNotMatch(body, /\sstyle="/i, `${name} must not inject inline style attributes`);
  }
  assert.match(ASSETS['/app.js'].body, /chat-personalization-form/);
  assert.match(ASSETS['/app.js'].body, /model-providers/);
  assert.match(ASSETS['/app.js'].body, /data-pin-thread/);
  assert.match(ASSETS['/app.js'].body, /data-branch-reply/);
  assert.match(ASSETS['/app.js'].body, /data-work-verify/);
});
