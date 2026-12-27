// HQ Attention Inbox foundations (P2).
// Aggregates live HQ signals that need owner action. Workspace atencion /
// vigilancias join via the P3 bridge — not mocked here.

export const ATTENTION_MUTE_SCHEMA = `CREATE TABLE IF NOT EXISTS attention_mutes (
  id TEXT PRIMARY KEY,
  muted_at TEXT NOT NULL
)`;

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const now = () => new Date().toISOString();

/** Stable attention item id: source:key */
export function attentionId(source, key) {
  return `${source}:${key}`;
}

export async function ensureAttentionMuteTable(env) {
  if (!env?.DB) return;
  await env.DB.prepare(ATTENTION_MUTE_SCHEMA).run();
}

export async function listMutedAttentionIds(env) {
  if (!env?.DB) return [];
  await ensureAttentionMuteTable(env);
  const res = await env.DB.prepare('SELECT id FROM attention_mutes').all();
  return (res.results || []).map(r => r.id);
}

export async function muteAttentionItem(env, id) {
  if (typeof id !== 'string' || !id || id.length > 160) fail(400, 'Invalid attention item id.');
  if (!/^[a-z]+:[a-zA-Z0-9_.:-]+$/.test(id)) fail(400, 'Invalid attention item id.');
  await ensureAttentionMuteTable(env);
  await env.DB.prepare(
    'INSERT INTO attention_mutes (id, muted_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET muted_at = excluded.muted_at'
  ).bind(id, now()).run();
  return { ok: true, id, muted: true };
}

export async function unmuteAttentionItem(env, id) {
  if (typeof id !== 'string' || !id || id.length > 160) fail(400, 'Invalid attention item id.');
  await ensureAttentionMuteTable(env);
  await env.DB.prepare('DELETE FROM attention_mutes WHERE id = ?').bind(id).run();
  return { ok: true, id, muted: false };
}

/**
 * Build attention inbox items from HQ state.
 * @param {object} input
 * @param {Array} input.approvals
 * @param {Array} input.upgradeProposals
 * @param {Array} input.tasks
 * @param {object} [input.runner]
 * @param {object} [input.brain]
 * @param {Iterable<string>} [input.mutedIds]
 * @param {boolean} [input.includeMuted=false]
 */
export function buildAttentionItems({
  approvals = [],
  upgradeProposals = [],
  tasks = [],
  runner = {},
  brain = {},
  mutedIds = [],
  includeMuted = false,
} = {}) {
  const muted = new Set(mutedIds);
  const items = [];

  for (const a of approvals) {
    if (a?.status !== 'pending' || !a.id) continue;
    items.push({
      id: attentionId('approval', a.id),
      source: 'approval',
      title: a.title || 'Review proposal',
      detail: String(a.content || 'Owner sign-off required.').slice(0, 280),
      severity: 'warn',
      createdAt: a.created_at || null,
      go: { page: 'approvals' },
    });
  }

  for (const p of upgradeProposals) {
    if (p?.status !== 'pending' || !p.id) continue;
    items.push({
      id: attentionId('upgrade', p.id),
      source: 'upgrade',
      title: p.title || 'Exact code proposal',
      detail: 'Pending exact patch proposal — review before queueing a draft PR.',
      severity: 'warn',
      createdAt: p.created_at || null,
      go: { page: 'settings', settingsTab: 'execution' },
    });
  }

  for (const t of tasks) {
    if (!t?.id || t.status === 'done' || t.priority !== 'high') continue;
    items.push({
      id: attentionId('task', t.id),
      source: 'task',
      title: t.title || 'High-priority task',
      detail: `Status: ${t.status || 'open'}`,
      severity: 'warn',
      createdAt: t.created_at || null,
      go: { page: 'tasks' },
    });
  }

  for (const job of runner?.jobs || []) {
    if (!job?.id || !['failed', 'error'].includes(job.status)) continue;
    items.push({
      id: attentionId('runner', job.id),
      source: 'runner',
      title: job.title || 'Code runner job failed',
      detail: String(job.summary || 'Runner reported a failure.').slice(0, 280),
      severity: 'danger',
      createdAt: job.completed_at || job.created_at || null,
      go: { page: 'runner' },
    });
  }

  const lastBrainRun = Array.isArray(brain?.runs) ? brain.runs[0] : null;
  const brainFailed = lastBrainRun
    && (lastBrainRun.status === 'error' || lastBrainRun.status === 'failed');
  if (brainFailed) {
    // Per-run id so muting one failure does not hide a later failed run.
    const runKey = String(lastBrainRun.id || lastBrainRun.finished_at || lastBrainRun.started_at || 'unknown')
      .replace(/[^a-zA-Z0-9_.:-]/g, '')
      .slice(0, 80) || 'unknown';
    items.push({
      id: attentionId('brain', runKey),
      source: 'brain',
      title: 'Autonomous brain review failed',
      detail: String(lastBrainRun.summary || lastBrainRun.error || 'Last scheduled review ended in error.').slice(0, 280),
      severity: 'danger',
      createdAt: lastBrainRun.finished_at || lastBrainRun.started_at || null,
      go: { page: 'brain' },
    });
  }

  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return items
    .map(item => ({ ...item, muted: muted.has(item.id) }))
    .filter(item => includeMuted || !item.muted);
}

export function attentionBadgeCount(items) {
  return (items || []).filter(i => !i.muted).length;
}
