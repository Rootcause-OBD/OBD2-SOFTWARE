// Unified Settings Hub & Configurable Execution Limits (Codex / Claude / Antigravity style).
// Keeps Workspace B (JARVIS) settings consolidated, validated, and strictly isolated
// from Workspace A (RootCause OBD-II platform) and Workspace 002.
import { CATALOG, MODELS, modelLabel } from './catalog.mjs';
import { MODES, control } from './upgrade-policy.mjs';
import { resolveModel, modelConfigured } from './model.mjs';
import { REPO } from './brain.mjs';
import { MISSION_WORKSPACE } from './mission-api.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const now = () => new Date().toISOString();

export const SETTINGS_SCHEMA = `CREATE TABLE IF NOT EXISTS jarvis_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`;

export const DEFAULT_SETTINGS = {
  limitsEnabled: true,
  maxConcurrentJobs: 3,
  maxDailyCodeJobs: 8,
  maxDailyGstackRuns: 5,
  allowWorkersAiFallback: true,
  missionDefaultHours: 12,
  missionDefaultMaxSlices: 24,
  missionDefaultMaxRepairs: 2,
  /** Opt-in scheduled read-only sample of connected business connectors (6h cooldown). */
  businessPulseEnabled: false,
  businessPulseLastAt: null,
  businessPulseLastResult: null,
};

export async function ensureSettingsTable(env) {
  if (!env?.DB) return;
  await env.DB.prepare(SETTINGS_SCHEMA).run();
}

export async function loadSettingsMap(env) {
  if (!env?.DB) return { ...DEFAULT_SETTINGS };
  await ensureSettingsTable(env);
  const rows = (await env.DB.prepare('SELECT key, value FROM jarvis_settings').all()).results || [];
  const merged = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, r.key)) {
      try { merged[r.key] = JSON.parse(r.value); } catch {}
    }
  }
  return merged;
}

async function saveSetting(env, key, val) {
  await ensureSettingsTable(env);
  await env.DB.prepare(
    'INSERT INTO jarvis_settings (key, value, updated_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).bind(key, JSON.stringify(val), now()).run();
}

export async function checkJobLimits(env, kind) {
  const cfg = await loadSettingsMap(env);
  if (!cfg.limitsEnabled) return;

  const activeRow = await env.DB.prepare(
    "SELECT count(*) AS n FROM code_jobs WHERE status IN ('queued', 'running')"
  ).first();
  const activeCount = Number(activeRow?.n || 0);
  if (activeCount >= cfg.maxConcurrentJobs) {
    fail(429, `Queue limit reached (${cfg.maxConcurrentJobs} active or queued jobs). Wait for running work to finish or adjust limits in Settings.`);
  }

  const todayPrefix = now().slice(0, 10);
  if (kind === 'gstack') {
    const gstackRow = await env.DB.prepare(
      "SELECT count(*) AS n FROM code_jobs WHERE kind = 'gstack' AND substr(created_at, 1, 10) = ?"
    ).bind(todayPrefix).first();
    if (Number(gstackRow?.n || 0) >= cfg.maxDailyGstackRuns) {
      fail(429, `Daily gstack workflow limit reached (${cfg.maxDailyGstackRuns}/day). Adjust limits in Settings → Execution & Safety.`);
    }
  } else {
    const dailyRow = await env.DB.prepare(
      "SELECT count(*) AS n FROM code_jobs WHERE kind <> 'gstack' AND substr(created_at, 1, 10) = ?"
    ).bind(todayPrefix).first();
    if (Number(dailyRow?.n || 0) >= cfg.maxDailyCodeJobs) {
      fail(429, `Daily runner job limit reached (${cfg.maxDailyCodeJobs}/day). Adjust limits in Settings → Execution & Safety.`);
    }
  }
}

export async function getUnifiedSettings(env, { ownerEmail = 'owner' } = {}) {
  const [policy, cfg, activeModel, keyOk, runnerRow] = await Promise.all([
    control(env),
    loadSettingsMap(env),
    resolveModel(env),
    modelConfigured(env),
    env.DB.prepare('SELECT enabled, last_seen FROM runner_config WHERE id = 1').first(),
  ]);
  let brainEnabled = false;
  try {
    const brainRow = await env.DB.prepare('SELECT enabled FROM brain_config WHERE id = 1').first();
    brainEnabled = Boolean(brainRow?.enabled);
  } catch {}
  const integrations = (
    await env.DB.prepare('SELECT id, updated_at, length(secret) > 0 AS has_secret FROM integrations').all()
  ).results || [];

  return {
    workspace: {
      id: MISSION_WORKSPACE,
      label: 'JARVIS Control Plane (Workspace B)',
      repository: REPO,
      owner: ownerEmail,
      timezone: 'Australia/Adelaide',
      currency: 'AUD',
      isolatedFrom: ['RootCause OBD-II SaaS Runtime (Workspace A)', 'Workspace 002', 'Staging Pilot DB'],
    },
    models: {
      provider: 'ollama',
      activeModel,
      activeModelLabel: modelLabel(activeModel),
      availableModels: MODELS,
      keyConnected: keyOk,
      allowWorkersAiFallback: Boolean(cfg.allowWorkersAiFallback),
    },
    execution: {
      mode: policy.mode,
      paused: Boolean(policy.paused),
      runnerEnabled: Boolean(runnerRow?.enabled),
      runnerLastSeen: runnerRow?.last_seen || null,
      brainEnabled,
      businessPulseEnabled: Boolean(cfg.businessPulseEnabled),
      businessPulseLastAt: cfg.businessPulseLastAt || null,
      businessPulseLastResult: cfg.businessPulseLastResult || null,
      limitsEnabled: Boolean(cfg.limitsEnabled),
      maxConcurrentJobs: cfg.maxConcurrentJobs,
      maxDailyCodeJobs: cfg.maxDailyCodeJobs,
      maxDailyGstackRuns: cfg.maxDailyGstackRuns,
    },
    missions: {
      defaultHours: cfg.missionDefaultHours,
      defaultMaxSlices: cfg.missionDefaultMaxSlices,
      defaultMaxRepairs: cfg.missionDefaultMaxRepairs,
      ceilings: { maxHours: 24, maxSlices: 48, maxRepairs: 3 },
    },
    connections: integrations.map(i => ({
      id: i.id,
      connected: Boolean(i.has_secret),
      updatedAt: i.updated_at || null,
    })),
    catalogSize: CATALOG.length,
  };
}

function intRange(val, min, max, label) {
  if (!Number.isInteger(val) || val < min || val > max) {
    fail(400, `${label} must be an integer between ${min} and ${max}.`);
  }
  return val;
}

export async function updateUnifiedSettings(env, body = {}) {
  if (!body || typeof body !== 'object') fail(400, 'Settings payload required.');
  const changes = [];

  if (body.mode !== undefined || body.paused !== undefined) {
    if (body.confirm !== true) fail(400, 'Confirm execution mode or pause changes.');
    const current = await control(env);
    const nextMode = body.mode !== undefined ? body.mode : current.mode;
    const nextPaused = body.paused !== undefined ? body.paused : Boolean(current.paused);
    if (!MODES.includes(nextMode) || typeof nextPaused !== 'boolean') {
      fail(400, 'Confirm a valid control mode.');
    }
    await env.DB.prepare('UPDATE upgrade_control SET mode = ?, paused = ?, updated_at = ? WHERE id = 1')
      .bind(nextMode, nextPaused ? 1 : 0, now()).run();
    changes.push(`mode=${nextMode}`, `paused=${nextPaused}`);
  }

  if (body.runnerEnabled !== undefined) {
    if (typeof body.runnerEnabled !== 'boolean') fail(400, 'runnerEnabled must be boolean.');
    await env.DB.prepare('UPDATE runner_config SET enabled = ? WHERE id = 1')
      .bind(body.runnerEnabled ? 1 : 0).run();
    changes.push(`runnerEnabled=${body.runnerEnabled}`);
  }

  if (body.brainEnabled !== undefined) {
    if (typeof body.brainEnabled !== 'boolean') fail(400, 'brainEnabled must be boolean.');
    try {
      await env.DB.prepare('UPDATE brain_config SET enabled = ?, updated_at = ? WHERE id = 1')
        .bind(body.brainEnabled ? 1 : 0, now()).run();
      changes.push(`brainEnabled=${body.brainEnabled}`);
    } catch {}
  }

  const boolKeys = ['limitsEnabled', 'allowWorkersAiFallback', 'businessPulseEnabled'];
  for (const k of boolKeys) {
    if (body[k] !== undefined) {
      if (typeof body[k] !== 'boolean') fail(400, `${k} must be boolean.`);
      await saveSetting(env, k, body[k]);
      changes.push(`${k}=${body[k]}`);
    }
  }

  const intSpecs = [
    ['maxConcurrentJobs', 1, 20, 'Max concurrent jobs'],
    ['maxDailyCodeJobs', 1, 100, 'Max daily code jobs'],
    ['maxDailyGstackRuns', 1, 50, 'Max daily gstack runs'],
    ['missionDefaultHours', 1, 24, 'Default mission hours'],
    ['missionDefaultMaxSlices', 1, 48, 'Default mission slices'],
    ['missionDefaultMaxRepairs', 0, 3, 'Default mission repairs'],
  ];
  for (const [k, min, max, label] of intSpecs) {
    if (body[k] !== undefined) {
      const v = intRange(body[k], min, max, label);
      await saveSetting(env, k, v);
      changes.push(`${k}=${v}`);
    }
  }

  if (!changes.length) fail(400, 'No valid settings fields provided.');
  return { ok: true, updated: changes };
}
