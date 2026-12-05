// Local zero-dependency development server for JARVIS (`tools/jarvis-cloudflare`).
// Runs the real Cloudflare Worker (`worker.mjs`) against an isolated local SQLite
// D1 stand-in (`node:sqlite` DatabaseSync) on http://localhost:8787 — completely
// separated from RootCause OBD-II's Postgres/API/Web stack and production D1.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import worker, { digest } from './worker.mjs';
import { GSTACK_SCHEMA } from './gstack-service.mjs';

const PORT = Number(process.env.JARVIS_PORT || 8787);
const HOST = process.env.JARVIS_HOST || '127.0.0.1';
const DB_PATH = process.env.JARVIS_DEV_DB || join(tmpdir(), 'jarvis-local-dev.sqlite');
const DEV_SESSION_TOKEN = 'jarvis-local-dev-session';

const db = new DatabaseSync(DB_PATH);
const knowledgeDb = new DatabaseSync(join(tmpdir(), 'jarvis-local-knowledge.sqlite'));

db.exec(`
  CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY, salt TEXT, password_hash TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS upgrade_control(id INTEGER PRIMARY KEY, mode TEXT, paused INTEGER, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS runner_config(id INTEGER PRIMARY KEY, enabled INTEGER, last_seen TEXT, last_run_id TEXT, last_workflow_sha TEXT);
  CREATE TABLE IF NOT EXISTS brain_config(id INTEGER PRIMARY KEY, enabled INTEGER, check_minutes INTEGER DEFAULT 60, plan_hours INTEGER DEFAULT 6, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS brain_control(id INTEGER PRIMARY KEY, lease_token TEXT DEFAULT '', lease_until INTEGER DEFAULT 0, next_check INTEGER, last_plan INTEGER);
  CREATE TABLE IF NOT EXISTS brain_budget(day TEXT PRIMARY KEY, used INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS brain_runs(id TEXT PRIMARY KEY, trigger TEXT, status TEXT, head_sha TEXT, summary TEXT, report TEXT DEFAULT '{}', error TEXT, started_at TEXT, finished_at TEXT);
  CREATE TABLE IF NOT EXISTS brain_artifacts(fingerprint TEXT PRIMARY KEY, kind TEXT, entity_id TEXT, run_id TEXT);
  CREATE TABLE IF NOT EXISTS code_jobs(id TEXT PRIMARY KEY, title TEXT, kind TEXT, profile TEXT, base_sha TEXT, edits TEXT, status TEXT DEFAULT 'queued', created_at TEXT, started_at TEXT, completed_at TEXT, run_id TEXT, run_attempt TEXT, lease_until INTEGER, summary TEXT DEFAULT '', branch TEXT, pr_url TEXT, commit_sha TEXT, checks TEXT DEFAULT '[]');
  CREATE TABLE IF NOT EXISTS upgrade_proposals(id TEXT PRIMARY KEY, title TEXT, payload TEXT, status TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS activity(id TEXT, kind TEXT, detail TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER, email TEXT);
  CREATE TABLE IF NOT EXISTS chat_threads(id TEXT PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS chat_thread_messages(id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, content TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS chat_work_links(ref TEXT PRIMARY KEY, thread_id TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS llm_daily(day TEXT, kind TEXT, count INTEGER, PRIMARY KEY(day, kind));
  CREATE TABLE IF NOT EXISTS llm_control(key TEXT PRIMARY KEY, value INTEGER);
  CREATE TABLE IF NOT EXISTS skills(id TEXT PRIMARY KEY, title TEXT, category TEXT, content TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY, title TEXT, content TEXT, status TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY, count INTEGER, expires INTEGER);
  CREATE TABLE IF NOT EXISTS messages(id TEXT, role TEXT, content TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS tasks(id TEXT, title TEXT, status TEXT, priority TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS memories(id TEXT, title TEXT, content TEXT, created_at TEXT);
  CREATE TABLE IF NOT EXISTS integrations(id TEXT PRIMARY KEY, config TEXT, secret TEXT, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS repo_snapshot(id INTEGER PRIMARY KEY, repo TEXT, head_sha TEXT, snapshot TEXT, captured_at TEXT);
  CREATE TABLE IF NOT EXISTS repo_documents(path TEXT PRIMARY KEY, sha TEXT, commit_sha TEXT, url TEXT, content TEXT, captured_at TEXT);
  INSERT OR IGNORE INTO owner VALUES(1, 'local-salt', 'local-hash', '2026-12-05T00:00:00Z');
  INSERT OR IGNORE INTO upgrade_control VALUES(1, 'manual', 0, '2026-12-05T00:00:00Z');
  INSERT OR IGNORE INTO runner_config VALUES(1, 1, NULL, NULL, NULL);
  INSERT OR IGNORE INTO brain_config VALUES(1, 0, 60, 6, '2026-12-05T00:00:00Z');
  INSERT OR IGNORE INTO brain_control(id, lease_token, lease_until) VALUES(1, '', 0);
`);
db.exec(GSTACK_SCHEMA);

knowledgeDb.exec(`
  CREATE TABLE IF NOT EXISTS knowledge_notes(
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    source_url TEXT DEFAULT '',
    content TEXT NOT NULL,
    curated INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function wrapSqlite(sqlite) {
  const wrap = (sql, params = []) => ({
    bind(...values) { return wrap(sql, values); },
    async first() { return sqlite.prepare(sql).get(...params) || null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
    async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; },
  });
  return {
    prepare: sql => wrap(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const st of statements) out.push(await st.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const sessionHash = await digest(DEV_SESSION_TOKEN);
db.prepare('INSERT OR REPLACE INTO sessions(hash, expires, email) VALUES(?, ?, ?)').run(
  sessionHash,
  Date.now() + 30 * 86_400_000,
  process.env.JARVIS_DEV_EMAIL || 'jack@rootcauseobd.com.au'
);

const env = {
  DB: wrapSqlite(db),
  KNOWLEDGE_DB: wrapSqlite(knowledgeDb),
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || 'ab'.repeat(32),
  ...(process.env.OLLAMA_API_KEY ? { OLLAMA_API_KEY: process.env.OLLAMA_API_KEY } : {}),
};

const server = createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const url = `http://${host}${req.url || '/'}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach(item => headers.append(k, item));
      else if (v !== undefined) headers.set(k, v);
    }
    if (!(headers.get('cookie') || '').includes('__Host-jarvis=')) {
      const existing = headers.get('cookie');
      headers.set('cookie', (existing ? existing + '; ' : '') + `__Host-jarvis=${DEV_SESSION_TOKEN}`);
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuf = chunks.length ? Buffer.concat(chunks) : undefined;

    const webReq = new Request(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyBuf,
    });
    const ctx = { waitUntil(p) { Promise.resolve(p).catch(() => {}); } };
    const webRes = await worker.fetch(webReq, env, ctx);

    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      // Never send HSTS on plain http://localhost dev servers.
      if (key.toLowerCase() === 'strict-transport-security') return;
      res.setHeader(key, value);
    });
    if (!webRes.body) {
      res.end();
      return;
    }
    const reader = webRes.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: err?.message || 'Dev server error' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`JARVIS local dev server listening on http://localhost:${PORT}/dashboard`);
  console.log(`  - Skills & Plugins: http://localhost:${PORT}/dashboard/skills`);
  console.log(`  - Unified Settings: http://localhost:${PORT}/dashboard/settings`);
  console.log(`  - Missions:         http://localhost:${PORT}/dashboard/missions`);
  console.log(`  - Isolated SQLite:  ${DB_PATH}`);
});
