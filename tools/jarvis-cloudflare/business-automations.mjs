// Scheduled read-only business pulse for Jarvis HQ.
// Samples only connectors that already have encrypted credentials saved.
// Never writes to external providers, never invents live MRR, never auto-renews OAuth.
import { CONNECTOR_IDS, loadDisabledSet } from './registry.mjs';
import { loadSettingsMap, ensureSettingsTable } from './settings.mjs';
import { control } from './upgrade-policy.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const nowIso = () => new Date().toISOString();

/** Providers sampled by the scheduled pulse (read-only inspect paths only). */
export const PULSE_PROVIDER_ORDER = [
  'stripe', 'resend', 'linear', 'sentry', 'xero', 'ga4', 'gmail', 'hubspot',
  'cloudflare', 'neon', 'n8n', 'search-console', 'google-ads', 'meta-ads',
  'calendar', 'slack',
];

/** OAuth / short-lived tokens — Jack must re-paste when Check fails. No auto-renewal. */
export const MANUAL_OAUTH_IDS = new Set([
  'xero', 'google-ads', 'meta-ads', 'ga4', 'search-console', 'gmail', 'calendar',
]);

export const BUSINESS_PULSE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const BUSINESS_PULSE_MAX_SAMPLES = 5;

export function connectorInventory(integrations = [], disabledIds = []) {
  const disabled = disabledIds instanceof Set ? disabledIds : new Set(disabledIds || []);
  const byId = new Map((integrations || []).map(row => [row.id, row]));
  const items = CONNECTOR_IDS.map(id => {
    const row = byId.get(id);
    const hasSecret = Boolean(row?.has_secret);
    const pluginDisabled = disabled.has('connector:' + id);
    let state = 'disconnected';
    if (pluginDisabled) state = 'disabled';
    else if (hasSecret) state = 'connected';
    else if (id === 'github') state = 'public'; // works without a saved token (rate-limited)
    return {
      id,
      state,
      connected: state === 'connected' || state === 'public',
      hasSecret,
      disabled: pluginDisabled,
      oauthManual: MANUAL_OAUTH_IDS.has(id),
      updatedAt: row?.updated_at || null,
    };
  });
  return {
    items,
    counts: {
      total: items.length,
      connected: items.filter(i => i.state === 'connected').length,
      public: items.filter(i => i.state === 'public').length,
      disconnected: items.filter(i => i.state === 'disconnected').length,
      disabled: items.filter(i => i.state === 'disabled').length,
      oauthManual: items.filter(i => i.oauthManual).length,
    },
  };
}

function summarizeSample(id, facts) {
  if (!facts || typeof facts !== 'object') return { provider: id, note: 'empty sample' };
  const result = facts.result || {};
  if (id === 'stripe') {
    return {
      provider: 'stripe',
      testMode: !!facts.testMode,
      sampleSize: facts.sampleSize ?? null,
      statuses: facts.statuses || {},
      productsUnavailable: !!facts.productsUnavailable,
      note: facts.note || 'Test-mode sample only.',
    };
  }
  if (id === 'resend') return { provider: id, domain: result.domain || null, status: result.status || null };
  if (id === 'linear') return { provider: id, team: result.team || null, issueSample: (result.issues || []).length, more: !!result.more };
  if (id === 'sentry') return { provider: id, project: result.project || null, status: result.status || null };
  if (id === 'xero') return { provider: id, sampleSize: result.sampleSize ?? null, sampleOnly: !!result.sampleOnly, groups: (result.groups || []).length };
  if (id === 'gmail') return { provider: id, messagesTotal: result.messagesTotal ?? null, threadsTotal: result.threadsTotal ?? null, note: result.note || null };
  if (id === 'ga4') return { provider: id, period: result.period || null, rows: result.rows || [] };
  if (id === 'hubspot') return { provider: id, sampleSize: result.sampleSize ?? null, stages: result.stages || {}, note: result.note || null };
  if (id === 'n8n') return { provider: id, sampleSize: result.sampleSize ?? null, active: result.active ?? null, note: result.note || null };
  if (id === 'cloudflare') return { provider: id, worker: result.worker || null, deploymentsSample: (result.deploymentsSample || []).length };
  if (id === 'neon') return { provider: id, project: result.project || null, region: result.region || null };
  if (id === 'calendar') return { provider: id, eventCount: result.eventCount ?? null, nextSevenDays: !!result.nextSevenDays };
  if (id === 'slack') return { provider: id, channel: result.channel || null, archived: !!result.archived };
  if (id === 'search-console' || id === 'google-ads' || id === 'meta-ads') {
    return { provider: id, period: result.period || facts.scope || null, rows: Array.isArray(result.rows) ? result.rows.length : 0 };
  }
  return { provider: id, fetchedAt: facts.fetchedAt || null };
}

async function savePulseSetting(env, key, value) {
  await ensureSettingsTable(env);
  await env.DB.prepare(
    'INSERT INTO jarvis_settings (key, value, updated_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).bind(key, JSON.stringify(value), nowIso()).run();
}

export async function businessPulseState(env) {
  const cfg = await loadSettingsMap(env);
  return {
    enabled: Boolean(cfg.businessPulseEnabled),
    lastAt: cfg.businessPulseLastAt || null,
    lastResult: cfg.businessPulseLastResult || null,
    cooldownMs: BUSINESS_PULSE_COOLDOWN_MS,
    maxSamples: BUSINESS_PULSE_MAX_SAMPLES,
  };
}

/**
 * Read-only pulse over connected business connectors.
 * @param {object} env Worker env
 * @param {object} opts
 * @param {boolean} [opts.force] Skip enabled/cooldown gates (owner manual run still respects pause)
 * @param {string} [opts.trigger] cron|owner|test
 * @param {(env: object, id: string) => Promise<object>} opts.readConnection Worker read helper
 */
export async function runBusinessPulse(env, {
  force = false,
  trigger = 'cron',
  readConnection,
  nowMs = Date.now(),
} = {}) {
  if (typeof readConnection !== 'function') fail(500, 'Business pulse requires readConnection.');
  const cfg = await loadSettingsMap(env);
  if (!force && !cfg.businessPulseEnabled) {
    return { skipped: true, reason: 'disabled', enabled: false, trigger };
  }
  try {
    const policy = await control(env);
    // Pause always wins — even owner "Run pulse now" (force) must not call providers while paused.
    if (policy.paused) {
      return { skipped: true, reason: 'paused', enabled: Boolean(cfg.businessPulseEnabled), trigger };
    }
  } catch {
    // Missing upgrade_control in unit fixtures: allow pulse when explicitly forced/tested.
    if (!force && trigger === 'cron') return { skipped: true, reason: 'policy_unavailable', trigger };
  }

  const lastAt = cfg.businessPulseLastAt;
  if (!force && lastAt) {
    const elapsed = nowMs - Date.parse(lastAt);
    if (Number.isFinite(elapsed) && elapsed < BUSINESS_PULSE_COOLDOWN_MS) {
      return {
        skipped: true,
        reason: 'cooldown',
        enabled: true,
        trigger,
        lastAt,
        retryAfterMs: BUSINESS_PULSE_COOLDOWN_MS - elapsed,
      };
    }
  }

  const disabled = await loadDisabledSet(env);
  const integrationRows = (
    await env.DB.prepare('SELECT id, config, updated_at, length(secret) > 0 AS has_secret FROM integrations').all()
  ).results || [];
  const inventory = connectorInventory(integrationRows, disabled);
  const connectedIds = new Set(
    inventory.items.filter(i => i.state === 'connected' && PULSE_PROVIDER_ORDER.includes(i.id)).map(i => i.id)
  );
  const targets = PULSE_PROVIDER_ORDER.filter(id => connectedIds.has(id)).slice(0, BUSINESS_PULSE_MAX_SAMPLES);

  const samples = [];
  for (const id of targets) {
    try {
      const facts = await readConnection(env, id);
      samples.push({ id, ok: true, summary: summarizeSample(id, facts) });
    } catch (error) {
      const status = error?.status || 502;
      samples.push({
        id,
        ok: false,
        status,
        error: String(error?.message || 'Unavailable').slice(0, 200),
        needsReauth: MANUAL_OAUTH_IDS.has(id) && status >= 400,
      });
    }
  }

  const result = {
    skipped: false,
    trigger,
    fetchedAt: nowIso(),
    samples,
    inventory: inventory.counts,
    disconnected: inventory.items.filter(i => i.state === 'disconnected').map(i => i.id),
    note: 'Read-only samples only. Test Stripe data is not live MRR. OAuth connectors need manual re-verify when Check fails.',
  };

  await savePulseSetting(env, 'businessPulseLastAt', result.fetchedAt);
  await savePulseSetting(env, 'businessPulseLastResult', {
    trigger: result.trigger,
    fetchedAt: result.fetchedAt,
    sampleIds: samples.map(s => s.id),
    okCount: samples.filter(s => s.ok).length,
    failCount: samples.filter(s => !s.ok).length,
    inventory: result.inventory,
    samples,
    note: result.note,
  });

  // Single rolling memory slot — never pile pulse JSON on top of owner notes.
  try {
    const memoryId = 'business-pulse-latest';
    const title = 'Business pulse (latest)';
    const content = JSON.stringify({
      fetchedAt: result.fetchedAt,
      ok: samples.filter(s => s.ok).map(s => s.summary),
      failed: samples.filter(s => !s.ok).map(s => ({ id: s.id, error: s.error, needsReauth: s.needsReauth })),
      disconnectedCount: result.inventory.disconnected,
      note: result.note,
    }).slice(0, 5500);
    // Only the fixed pulse id — never LIKE-match titles (owners may name notes similarly).
    await env.DB.prepare('DELETE FROM memories WHERE id = ?').bind(memoryId).run();
    await env.DB.prepare(
      'INSERT INTO memories (id, title, content, created_at) VALUES (?, ?, ?, ?)'
    ).bind(memoryId, title, content, result.fetchedAt).run();
  } catch {
    // memories table may be absent in narrow fixtures
  }

  try {
    await env.DB.prepare(
      'INSERT INTO activity (id, kind, detail, created_at) VALUES (?, ?, ?, ?)'
    ).bind(
      crypto.randomUUID(),
      'business_pulse',
      'Business pulse (' + trigger + '): ' + samples.filter(s => s.ok).length + ' ok, ' +
        samples.filter(s => !s.ok).length + ' failed, ' + result.inventory.disconnected + ' disconnected.',
      result.fetchedAt
    ).run();
  } catch {}

  return result;
}
