// Live “what can Jarvis do now” snapshot for HQ (P2 capability dashboard).
// HQ registry + runner/brain/AI status are live. Local PC / always-on wake /
// desktop control stay Workspace-only — labeled honestly, never pretended Ready.

export const DEFAULT_WORKSPACE_CAPABILITY_URL = 'http://127.0.0.1:3000/workspace';

/**
 * @typedef {'ready'|'needs_setup'|'paused'|'disabled'|'workspace_only'} CapabilityStatus
 */

/**
 * Build capability rows from HQ state + honest Workspace-only placeholders.
 * @param {object} input
 */
export function buildCapabilityDashboard({
  registry = {},
  runner = {},
  brain = {},
  ai = false,
  upgrade = {},
  workspaceUrl = DEFAULT_WORKSPACE_CAPABILITY_URL,
} = {}) {
  const tools = registry.tools || [];
  const packs = registry.packs || [];
  const connectors = registry.connectors || [];
  const counts = registry.counts || {};

  const rows = [];

  const push = (row) => rows.push({
    id: row.id,
    title: row.title,
    plane: row.plane || 'hq',
    status: row.status,
    detail: row.detail,
    go: row.go || null,
  });

  push({
    id: 'hq:chat-model',
    title: 'Chat & planning model',
    status: ai ? 'ready' : 'needs_setup',
    detail: ai
      ? 'Ollama Cloud (or configured provider) is connected for chat turns.'
      : 'Connect a model key in Settings → Models, or rely on Workers AI fallback if enabled.',
    go: { page: 'settings', settingsTab: 'models' },
  });

  push({
    id: 'hq:code-runner',
    title: 'Exact patch & code runner',
    status: upgrade?.paused
      ? 'paused'
      : !runner?.enabled
        ? 'paused'
        : runner?.connected
          ? 'ready'
          : 'needs_setup',
    detail: upgrade?.paused
      ? 'Upgrade execution is paused in Settings.'
      : !runner?.enabled
        ? 'Runner queue is paused.'
        : runner?.connected
          ? 'GitHub Actions runner heartbeat is live.'
          : 'Queue is enabled; waiting for runner heartbeat (or save a GitHub token to wake Actions).',
    go: { page: 'runner' },
  });

  push({
    id: 'hq:brain',
    title: 'Autonomous brain observer',
    status: brain?.enabled ? (brain?.running ? 'ready' : 'ready') : 'paused',
    detail: brain?.enabled
      ? (brain?.running
        ? 'A review is running now.'
        : `Scheduled observer · indexed ${brain.indexedFiles || 0}/${brain.eligibleFiles || 0} files.`)
      : 'Brain is paused — enable it under Code Runner → Autonomous Brain.',
    go: { page: 'brain' },
  });

  for (const tool of tools) {
    push({
      id: tool.id,
      title: tool.title,
      status: tool.enabled === false ? 'disabled' : 'ready',
      detail: tool.enabled === false
        ? 'Disabled in Skills & Plugins.'
        : (tool.description || tool.permissions || 'Core HQ tool.'),
      go: { page: 'skills' },
    });
  }

  for (const pack of packs) {
    push({
      id: pack.id,
      title: pack.title,
      status: pack.enabled === false ? 'disabled' : 'ready',
      detail: pack.enabled === false
        ? 'Pack disabled — dependent skills will not run.'
        : (pack.description || 'Capability pack enabled.'),
      go: { page: 'skills' },
    });
  }

  const connected = connectors.filter(c => c.connected && c.enabled !== false).length;
  const enabledConnectors = connectors.filter(c => c.enabled !== false).length;
  push({
    id: 'hq:connectors',
    title: 'Read-only business connectors',
    status: connected > 0 ? 'ready' : 'needs_setup',
    detail: `${connected} connected · ${enabledConnectors}/${connectors.length || counts.connectorsTotal || 0} enabled. Never spend money or send mail.`,
    go: { page: 'settings', settingsTab: 'connections' },
  });

  // Workspace-only surfaces — honest, not Ready on HQ.
  const wsGo = { href: workspaceUrl };
  push({
    id: 'ws:always-on-wake',
    title: 'Always-on wake / room mic',
    plane: 'workspace',
    status: 'workspace_only',
    detail: 'HQ wake is browser-tab only. Always-on wake lives in Jarvis Workspace on your machine.',
    go: wsGo,
  });
  push({
    id: 'ws:desktop-control',
    title: 'Desktop / screen / browser control',
    plane: 'workspace',
    status: 'workspace_only',
    detail: 'Local Computadora / Playwright / Xvfb tools are Workspace-only (not available inside this Worker).',
    go: wsGo,
  });
  push({
    id: 'ws:atencion-watches',
    title: 'Local attention watches (mail / page / agents)',
    plane: 'workspace',
    status: 'workspace_only',
    detail: 'Workspace atencion + vigilancias feed the unified inbox after the Workspace↔HQ bridge ships.',
    go: wsGo,
  });

  const summary = {
    ready: rows.filter(r => r.status === 'ready').length,
    needsSetup: rows.filter(r => r.status === 'needs_setup').length,
    paused: rows.filter(r => r.status === 'paused').length,
    disabled: rows.filter(r => r.status === 'disabled').length,
    workspaceOnly: rows.filter(r => r.status === 'workspace_only').length,
    total: rows.length,
  };

  return { rows, summary, workspaceUrl };
}

export function capabilityStatusLabel(status) {
  switch (status) {
    case 'ready': return 'Ready';
    case 'needs_setup': return 'Needs setup';
    case 'paused': return 'Paused';
    case 'disabled': return 'Off';
    case 'workspace_only': return 'Workspace only';
    default: return String(status || 'Unknown');
  }
}

export function capabilityBadgeClass(status) {
  switch (status) {
    case 'ready': return 'ok';
    case 'needs_setup': return 'warn';
    case 'paused': return 'warn';
    case 'disabled': return '';
    case 'workspace_only': return '';
    default: return '';
  }
}
