// Unified Skills & Plugins Registry (Codex / Claude Code / Antigravity pattern).
// Normalizes capability packs, core agent tools, playbooks/gstack/custom skills,
// and read-only provider connectors into one inspectable, toggleable catalog.
import { CATALOG } from './catalog.mjs';
import { GSTACK } from './gstack-catalog.mjs';
import { IDS } from './connections.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const now = () => new Date().toISOString();

export const PLUGIN_PACKS = [
  {
    id: 'pack:gstack',
    kind: 'pack',
    title: 'gstack Engineering Suite',
    version: GSTACK.version,
    revision: GSTACK.revision.slice(0, 12),
    category: 'Engineering',
    description: `63 executable engineering workflows (/review, /qa, /autoplan, /ship, /agent) pinned to ${GSTACK.repository}@${GSTACK.revision.slice(0, 8)}.`,
  },
  {
    id: 'pack:playbooks',
    kind: 'pack',
    title: 'RootCause Domain Playbooks',
    version: '1.0.0',
    category: 'Operations',
    description: `${CATALOG.length} specialist playbooks across Engineering, Operations, Finance, Growth, Product, and Customer Support.`,
  },
];

export const BUILTIN_TOOLS = [
  {
    id: 'tool:repo-read',
    kind: 'tool',
    title: 'Repository Source Reader',
    category: 'Workspace Tools',
    permissions: 'read-only (pinned GitHub tree & blobs)',
    description: 'Opens relevant RootCause files at a pinned SHA during coding reviews and audits.',
  },
  {
    id: 'tool:code-patch',
    kind: 'tool',
    title: 'Exact Patch & Draft PR Runner',
    category: 'Workspace Tools',
    permissions: 'approval-gated write (jarvis/<job-id> branch)',
    description: 'Prepares exact search/replace edits, runs platform checks, and opens draft PRs.',
  },
  {
    id: 'tool:project-shell',
    kind: 'tool',
    title: 'Project Checks & Commands',
    category: 'Workspace Tools',
    permissions: 'Full project access only (ephemeral GitHub Actions)',
    description: 'Queues allow-listed named tasks (tests, lint, builds, git status) in read-only ephemeral CI. No shell, merges or workflow runs.',
  },
  {
    id: 'tool:web-fetch',
    kind: 'tool',
    title: 'Safe Public Web Fetch',
    category: 'Workspace Tools',
    permissions: 'public HTTPS GET only (SSRF & size bounded)',
    description: 'Fetches up to 3 public documentation/reference pages per turn as untrusted data.',
  },
  {
    id: 'tool:voice',
    kind: 'tool',
    title: 'Voice Dictation & Spoken Replies',
    category: 'Interface',
    permissions: 'browser Web Speech API (opt-in)',
    description: 'Dictate prompts and optionally hear spoken JARVIS replies in the browser.',
  },
];

const CONNECTOR_META = {
  github: ['GitHub Repository', 'Engineering', 'Source reads, open PR inspection, and runner wakeups for Rootcause-OBD/OBD2-SOFTWARE.'],
  stripe: ['Stripe SaaS (Test Mode)', 'Finance', 'Read-only test-mode subscription + product sample for SaaS ops; never charges, refunds, or reports live MRR.'],
  cloudflare: ['Cloudflare Workers', 'Engineering', 'Read-only recent deployments for the Workspace 001 JARVIS Worker.'],
  neon: ['Neon Postgres', 'Engineering', 'Read-only project metadata check.'],
  linear: ['Linear Issues', 'Engineering', 'Read-only team issue status snapshot.'],
  resend: ['Resend Email', 'Operations', 'Read-only domain verification status.'],
  xero: ['Xero Accounting', 'Finance', 'Scoped read-only invoice sample grouped by currency; never mutates ledger.'],
  'google-ads': ['Google Ads', 'Growth', 'Last-30-day campaign metrics sample; no ad spend changes.'],
  'meta-ads': ['Meta Ads', 'Growth', 'Last-30-day ad account insights sample.'],
  ga4: ['Google Analytics 4', 'Growth', 'Aggregate traffic & session metrics (no PII).'],
  'search-console': ['Google Search Console', 'Growth', 'Aggregate search clicks, impressions, and CTR.'],
  gmail: ['Google Workspace Mailbox', 'Operations', 'Aggregate message/thread counts only (no message bodies).'],
  calendar: ['Google Calendar', 'Operations', 'Next-7-day event count only (no titles or attendees).'],
  slack: ['Slack Channel', 'Operations', 'Channel membership and status check.'],
  hubspot: ['HubSpot CRM', 'Customer', 'Read-only deal stage counts sample.'],
  sentry: ['Sentry Error Monitoring', 'Engineering', 'Read-only project health and status.'],
  n8n: ['n8n Workflows', 'Operations', 'Read-only active workflow count; never triggers workflows.'],
  'brave-search': ['Brave Search API', 'Product', 'Scoped AU web search results treated as untrusted evidence.'],
};

export const CONNECTOR_IDS = ['github', 'stripe', ...IDS.filter(id => id !== 'ollama')];

export const PLUGIN_SCHEMA = `CREATE TABLE IF NOT EXISTS jarvis_plugin_state (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);`;

export async function ensurePluginTable(env) {
  if (!env?.DB) return;
  await env.DB.prepare(PLUGIN_SCHEMA).run();
}

export async function loadDisabledSet(env) {
  if (!env?.DB) return new Set();
  await ensurePluginTable(env);
  const res = await env.DB.prepare('SELECT id FROM jarvis_plugin_state WHERE enabled = 0').all();
  return new Set((res.results || []).map(r => r.id));
}

export function isCapabilityEnabled(disabledSet, id, origin = null) {
  const disabled = disabledSet instanceof Set ? disabledSet : new Set(disabledSet || []);
  if (disabled.has(id)) return false;
  if (origin === 'gstack' && disabled.has('pack:gstack')) return false;
  if (origin === 'playbook' && disabled.has('pack:playbooks')) return false;
  if (id.startsWith('skill:')) {
    const raw = id.slice(6);
    if (GSTACK.skills.some(s => s.id === raw) && disabled.has('pack:gstack')) return false;
    if (CATALOG.some(s => s.id === raw) && disabled.has('pack:playbooks')) return false;
  }
  return true;
}

export function validPluginId(id, customSkillIds = new Set()) {
  if (typeof id !== 'string' || !id || id.length > 120) return false;
  if (PLUGIN_PACKS.some(p => p.id === id)) return true;
  if (BUILTIN_TOOLS.some(t => t.id === id)) return true;
  if (id.startsWith('connector:')) return CONNECTOR_IDS.includes(id.slice(10));
  if (id.startsWith('skill:')) {
    const raw = id.slice(6);
    return CATALOG.some(s => s.id === raw) || GSTACK.skills.some(s => s.id === raw) || customSkillIds.has(raw);
  }
  return false;
}

export async function setPluginEnabled(env, id, enabled) {
  if (typeof enabled !== 'boolean') fail(400, 'Specify enabled as true or false.');
  await ensurePluginTable(env);
  const customRows = (await env.DB.prepare('SELECT id FROM skills').all()).results || [];
  const customIds = new Set(customRows.map(r => r.id));
  if (!validPluginId(id, customIds)) fail(400, 'Unknown skill or plugin identifier.');
  await env.DB.prepare(
    'INSERT INTO jarvis_plugin_state (id, enabled, updated_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at'
  ).bind(id, enabled ? 1 : 0, now()).run();
  return { id, enabled };
}

export async function deleteSkillOverride(env, skillId) {
  if (typeof skillId !== 'string' || !/^[a-z0-9-]+$/.test(skillId)) fail(400, 'Invalid skill ID.');
  if (GSTACK.skills.some(s => s.id === skillId)) {
    fail(400, 'Pinned gstack skills cannot be deleted; toggle them off in Skills & Plugins instead.');
  }
  const r = await env.DB.prepare('DELETE FROM skills WHERE id = ?').bind(skillId).run();
  if (!r.meta.changes) fail(404, 'Custom skill or override not found.');
  await ensurePluginTable(env);
  await env.DB.prepare('DELETE FROM jarvis_plugin_state WHERE id = ?').bind('skill:' + skillId).run();
  return { ok: true, id: skillId, restoredDefault: CATALOG.some(s => s.id === skillId) };
}

export async function buildRegistrySnapshot(env, { overrides = [], integrations = [] } = {}) {
  const disabled = await loadDisabledSet(env);
  const customMap = new Map(overrides.map(x => [x.id, x]));
  const intMap = new Map(integrations.map(x => [x.id, x]));

  const packs = PLUGIN_PACKS.map(p => ({ ...p, enabled: !disabled.has(p.id) }));
  const tools = BUILTIN_TOOLS.map(t => ({ ...t, enabled: !disabled.has(t.id) }));

  const playbooks = CATALOG.map(s => {
    const merged = customMap.get(s.id) || s;
    const pluginId = 'skill:' + s.id;
    return {
      ...merged,
      pluginId,
      origin: 'playbook',
      customized: customMap.has(s.id),
      enabled: isCapabilityEnabled(disabled, pluginId, 'playbook'),
      individualEnabled: !disabled.has(pluginId),
    };
  });

  const gstackSkills = GSTACK.skills.map(s => {
    const pluginId = 'skill:' + s.id;
    return {
      ...s,
      pluginId,
      origin: 'gstack',
      enabled: isCapabilityEnabled(disabled, pluginId, 'gstack'),
      individualEnabled: !disabled.has(pluginId),
    };
  });

  const customSkills = overrides
    .filter(s => !CATALOG.some(c => c.id === s.id) && !GSTACK.skills.some(c => c.id === s.id))
    .map(s => {
      const pluginId = 'skill:' + s.id;
      return {
        ...s,
        category: s.category || 'Custom',
        pluginId,
        origin: 'custom',
        enabled: !disabled.has(pluginId),
        individualEnabled: !disabled.has(pluginId),
      };
    });

  const skills = [...playbooks, ...gstackSkills, ...customSkills];

  const connectors = CONNECTOR_IDS.map(id => {
    const [title, category, description] = CONNECTOR_META[id] || [id, 'Integrations', 'Scoped read-only connector.'];
    const row = intMap.get(id);
    const pluginId = 'connector:' + id;
    return {
      id,
      pluginId,
      kind: 'connector',
      title,
      category,
      description,
      connected: Boolean(row?.has_secret),
      enabled: !disabled.has(pluginId),
      scope: row?.config || {},
      updatedAt: row?.updated_at || null,
      readOnly: true,
    };
  });

  return {
    packs,
    tools,
    skills,
    connectors,
    disabledIds: [...disabled],
    counts: {
      packsEnabled: packs.filter(p => p.enabled).length,
      packsTotal: packs.length,
      toolsEnabled: tools.filter(t => t.enabled).length,
      toolsTotal: tools.length,
      skillsEnabled: skills.filter(s => s.enabled).length,
      skillsTotal: skills.length,
      customSkills: customSkills.length,
      connectorsConnected: connectors.filter(c => c.connected).length,
      connectorsEnabled: connectors.filter(c => c.enabled).length,
      connectorsTotal: connectors.length,
    },
  };
}
