import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  connectorInventory,
  runBusinessPulse,
  BUSINESS_PULSE_COOLDOWN_MS,
  MANUAL_OAUTH_IDS,
  PULSE_PROVIDER_ORDER,
} from '../business-automations.mjs';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA } from '../settings.mjs';
import { PLUGIN_SCHEMA } from '../registry.mjs';

function wrapDb(db) {
  const wrap = (sql, params = []) => ({
    bind(...values) { return wrap(sql, values); },
    async first() { return db.prepare(sql).get(...params) || null; },
    async all() { return { results: db.prepare(sql).all(...params) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...params).changes) } }; },
  });
  return {
    prepare: sql => wrap(sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec('COMMIT');
        return results;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

function fixtureEnv(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE upgrade_control(id INTEGER PRIMARY KEY, mode TEXT, paused INTEGER, updated_at TEXT);
    CREATE TABLE integrations(id TEXT PRIMARY KEY, config TEXT, secret TEXT, updated_at TEXT);
    CREATE TABLE memories(id TEXT, title TEXT, content TEXT, created_at TEXT);
    CREATE TABLE activity(id TEXT, kind TEXT, detail TEXT, created_at TEXT);
    ${SETTINGS_SCHEMA}
    ${PLUGIN_SCHEMA}
  `);
  db.prepare('INSERT INTO upgrade_control VALUES(1,?,?,?)').run('manual', 0, new Date().toISOString());
  return { env: { DB: wrapDb(db) }, db };
}

test('connector inventory marks missing secrets as disconnected and GitHub as public', () => {
  const inv = connectorInventory(
    [
      { id: 'stripe', has_secret: 1, updated_at: '2026-12-13T00:00:00.000Z' },
      { id: 'github', has_secret: 0, updated_at: null },
    ],
    ['connector:n8n']
  );
  assert.equal(inv.items.find(i => i.id === 'stripe').state, 'connected');
  assert.equal(inv.items.find(i => i.id === 'github').state, 'public');
  assert.equal(inv.items.find(i => i.id === 'xero').state, 'disconnected');
  assert.equal(inv.items.find(i => i.id === 'n8n').state, 'disabled');
  assert.ok(inv.items.find(i => i.id === 'gmail').oauthManual);
  assert.ok(MANUAL_OAUTH_IDS.has('xero'));
  assert.ok(PULSE_PROVIDER_ORDER.includes('stripe'));
});

test('business pulse skips when disabled and respects cooldown', async t => {
  const { env, db } = fixtureEnv(t);
  db.prepare('INSERT INTO integrations VALUES(?,?,?,?)').run(
    'stripe', '{}', 'sealed-secret', new Date().toISOString()
  );

  const disabled = await runBusinessPulse(env, {
    trigger: 'cron',
    readConnection: async () => { throw new Error('should not run'); },
  });
  assert.equal(disabled.skipped, true);
  assert.equal(disabled.reason, 'disabled');

  db.prepare('INSERT INTO jarvis_settings VALUES(?,?,?)').run(
    'businessPulseEnabled', JSON.stringify(true), new Date().toISOString()
  );

  let reads = 0;
  const first = await runBusinessPulse(env, {
    force: true,
    trigger: 'owner',
    readConnection: async (_env, id) => {
      reads++;
      assert.equal(id, 'stripe');
      return { provider: 'stripe', testMode: true, sampleSize: 2, statuses: { active: 2 }, note: 'Test-mode samples only.' };
    },
  });
  assert.equal(first.skipped, false);
  assert.equal(reads, 1);
  assert.equal(first.samples[0].ok, true);
  assert.equal(first.inventory.connected, 1);
  assert.ok(first.disconnected.includes('xero'));

  // Cooldown should skip cron without force
  const cooled = await runBusinessPulse(env, {
    trigger: 'cron',
    nowMs: Date.now(),
    readConnection: async () => { throw new Error('cooldown must not read'); },
  });
  assert.equal(cooled.skipped, true);
  assert.equal(cooled.reason, 'cooldown');

  const afterCooldown = await runBusinessPulse(env, {
    trigger: 'cron',
    nowMs: Date.now() + BUSINESS_PULSE_COOLDOWN_MS + 1000,
    readConnection: async () => ({ provider: 'stripe', testMode: true, sampleSize: 1, statuses: { active: 1 } }),
  });
  assert.equal(afterCooldown.skipped, false);
});

test('business pulse records failed OAuth sample without inventing success', async t => {
  const { env, db } = fixtureEnv(t);
  db.prepare('INSERT INTO jarvis_settings VALUES(?,?,?)').run(
    'businessPulseEnabled', JSON.stringify(true), new Date().toISOString()
  );
  db.prepare('INSERT INTO integrations VALUES(?,?,?,?)').run(
    'xero', JSON.stringify({ resource: 'a2345678-1234-1234-1234-123456789abc' }), 'sealed', new Date().toISOString()
  );

  const result = await runBusinessPulse(env, {
    force: true,
    trigger: 'owner',
    readConnection: async () => {
      throw Object.assign(new Error('Provider HTTP 401. Check credential, scope and resource.'), { status: 401 });
    },
  });
  assert.equal(result.skipped, false);
  assert.equal(result.samples[0].ok, false);
  assert.equal(result.samples[0].needsReauth, true);
  assert.match(result.samples[0].error, /401/);
  assert.equal(DEFAULT_SETTINGS.businessPulseEnabled, false);
});

test('business pulse keeps a single rolling memory and respects pause even when forced', async t => {
  const { env, db } = fixtureEnv(t);
  db.prepare('INSERT INTO jarvis_settings VALUES(?,?,?)').run(
    'businessPulseEnabled', JSON.stringify(true), new Date().toISOString()
  );
  db.prepare('INSERT INTO integrations VALUES(?,?,?,?)').run(
    'stripe', '{}', 'sealed', new Date().toISOString()
  );
  db.prepare('INSERT INTO memories VALUES(?,?,?,?)').run(
    'owner-note',
    'Business pulse planning notes',
    'Owner context that must survive pulse runs.',
    new Date().toISOString()
  );

  const read = async () => ({ provider: 'stripe', testMode: true, sampleSize: 1, statuses: { active: 1 } });
  await runBusinessPulse(env, { force: true, trigger: 'owner', readConnection: read });
  await runBusinessPulse(env, { force: true, trigger: 'owner', readConnection: read });
  const memories = db.prepare('SELECT id, title FROM memories ORDER BY id').all();
  assert.equal(memories.length, 2);
  assert.ok(memories.some(m => m.id === 'business-pulse-latest' && m.title === 'Business pulse (latest)'));
  assert.ok(memories.some(m => m.id === 'owner-note' && m.title === 'Business pulse planning notes'));

  db.prepare('UPDATE upgrade_control SET paused = 1 WHERE id = 1').run();
  const paused = await runBusinessPulse(env, {
    force: true,
    trigger: 'owner',
    readConnection: async () => { throw new Error('must not call providers while paused'); },
  });
  assert.equal(paused.skipped, true);
  assert.equal(paused.reason, 'paused');
});

test('packed /app.js asset stays in sync with ui/app.js pulse UI', async () => {
  const { readFile } = await import('node:fs/promises');
  const { ASSETS } = await import('../assets.mjs');
  const src = await readFile(new URL('../ui/app.js', import.meta.url), 'utf8');
  assert.equal(ASSETS['/app.js'].body, src);
  assert.match(ASSETS['/app.js'].body, /pulseResultView/);
  assert.match(ASSETS['/app.js'].body, /Disabled · credential saved/);
});
