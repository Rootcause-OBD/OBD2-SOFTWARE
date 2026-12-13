// Modular Chat Workstation Hubs for JARVIS:
//  - Unified Skills & Plugins Hub (`renderSkillsHubHTML`)
//  - Unified 5-Tab Settings Hub (`renderSettingsHubHTML`)
//  - Awareness hub: Attention Inbox + Capability dashboard (`renderAwarenessHubHTML`)
// Zero inline styles (strict CSP `style-src 'self'` compliant).
// Works identically in the browser (served as `/hub-ui.mjs`) and Node.js tests.

import {
  buildAttentionItems,
  attentionBadgeCount,
} from './attention.mjs';
import {
  buildCapabilityDashboard,
  capabilityStatusLabel,
  capabilityBadgeClass,
} from './capability-status.mjs';

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export const AWARENESS_TABS = [
  ['inbox', 'Attention Inbox'],
  ['capabilities', 'Capabilities'],
];

export const SETTINGS_TABS = [
  ['general', 'General & Workspace'],
  ['models', 'Models & Providers'],
  ['plugins', 'Skills & Plugins'],
  ['execution', 'Execution & Safety'],
  ['connections', 'Connections & Secrets'],
];

export const PLUGIN_FILTERS = [
  ['all', 'All'],
  ['packs', 'Packs'],
  ['tools', 'Core Tools'],
  ['gstack', 'gstack (63)'],
  ['playbooks', 'Playbooks'],
  ['custom', 'Custom'],
  ['connectors', 'Connectors'],
];

function toggleButton(id, enabled, label = '') {
  return `<button type="button" class="toggle-pill ${enabled ? 'is-on' : 'is-off'}" ` +
    `data-plugin-toggle="${escHtml(id)}" data-plugin-next="${enabled ? '0' : '1'}" ` +
    `aria-pressed="${enabled ? 'true' : 'false'}" ` +
    `aria-label="${escHtml((enabled ? 'Disable ' : 'Enable ') + (label || id))}">` +
    `<span class="toggle-dot" aria-hidden="true"></span>` +
    `<span>${enabled ? 'On' : 'Off'}</span></button>`;
}

export function renderSkillsHubHTML(data, uiState = {}) {
  const reg = data?.registry || { packs: [], tools: [], skills: data?.skills || [], connectors: [], counts: {} };
  const tab = uiState.pluginTab || 'all';
  const q = String(uiState.pluginQuery || '').trim().toLowerCase();
  const c = reg.counts || {};

  const match = (...fields) => !q || fields.some(f => String(f || '').toLowerCase().includes(q));

  const packs = (tab === 'all' || tab === 'packs')
    ? (reg.packs || []).filter(p => match(p.id, p.title, p.category, p.description))
    : [];
  const tools = (tab === 'all' || tab === 'tools')
    ? (reg.tools || []).filter(t => match(t.id, t.title, t.category, t.description, t.permissions))
    : [];
  const skills = (reg.skills || []).filter(s => {
    if (tab === 'packs' || tab === 'tools' || tab === 'connectors') return false;
    if (tab === 'gstack' && s.origin !== 'gstack') return false;
    if (tab === 'playbooks' && s.origin !== 'playbook') return false;
    if (tab === 'custom' && s.origin !== 'custom') return false;
    return match(s.id, s.command, s.title, s.category, s.description, s.content);
  });
  const connectors = (tab === 'all' || tab === 'connectors')
    ? (reg.connectors || []).filter(x => match(x.id, x.title, x.category, x.description))
    : [];

  const summaryLine = `${c.packsEnabled ?? 2}/${c.packsTotal ?? 2} packs · ` +
    `${c.toolsEnabled ?? 5}/${c.toolsTotal ?? 5} core tools · ` +
    `${c.skillsEnabled ?? skills.length}/${c.skillsTotal ?? skills.length} skills active · ` +
    `${c.connectorsConnected ?? 0} connectors linked`;

  const searchBar = `<div class="hub-toolbar">` +
    `<input id="plugin-search-input" class="search-field" type="search" value="${escHtml(uiState.pluginQuery || '')}" ` +
    `aria-label="Search skills, slash commands, tools and connectors" ` +
    `placeholder="Search /review, gstack, playbooks, tools, or connectors…">` +
    `<button type="button" class="btn primary" data-action="new-skill">＋ New skill</button>` +
    `</div>`;

  const filterBar = `<div class="pill-tabs" role="tablist" aria-label="Skills and plugins categories">` +
    PLUGIN_FILTERS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${tab === id}" ` +
      `class="pill-tab ${tab === id ? 'is-active' : ''}" data-plugin-tab="${escHtml(id)}">${escHtml(label)}</button>`
    ).join('') + `</div>`;

  const packCards = packs.length
    ? `<section class="ws-section"><div class="ws-section-head"><h3>Capability Packs</h3></div><div class="card-grid">` +
      packs.map(p =>
        `<article class="card ${p.enabled ? '' : 'is-disabled'}"><div class="card-top"><span class="badge">${escHtml(p.category)} · v${escHtml(p.version)}</span>` +
        `${toggleButton(p.id, p.enabled, p.title)}</div>` +
        `<h4 class="card-title">${escHtml(p.title)}</h4><p class="card-desc">${escHtml(p.description)}</p></article>`
      ).join('') + `</div></section>`
    : '';

  const toolCards = tools.length
    ? `<section class="ws-section"><div class="ws-section-head"><h3>Core Agent Tools</h3></div><div class="card-grid">` +
      tools.map(t =>
        `<article class="card ${t.enabled ? '' : 'is-disabled'}"><div class="card-top"><span class="badge">${escHtml(t.category)}</span>` +
        `${toggleButton(t.id, t.enabled, t.title)}</div>` +
        `<h4 class="card-title">${escHtml(t.title)}</h4><p class="card-desc">${escHtml(t.description)}</p>` +
        `<p class="card-meta">Scope: ${escHtml(t.permissions)}</p></article>`
      ).join('') + `</div></section>`
    : '';

  const connectorCards = connectors.length
    ? `<section class="ws-section"><div class="ws-section-head"><h3>Read-Only Connectors</h3>` +
      `<button type="button" class="btn ghost sm" data-page="settings" data-open-settings-tab="connections">Configure keys →</button></div>` +
      `<div class="card-grid">` + connectors.map(cn =>
        `<article class="card ${cn.enabled ? '' : 'is-disabled'}"><div class="card-top">` +
        `<span class="badge ${cn.connected ? 'ok' : ''}">${cn.connected ? 'Connected' : 'Not connected'} · ${escHtml(cn.category)}</span>` +
        `${toggleButton(cn.pluginId, cn.enabled, cn.title)}</div>` +
        `<h4 class="card-title">${escHtml(cn.title)}</h4><p class="card-desc">${escHtml(cn.description)}</p></article>`
      ).join('') + `</div></section>`
    : '';

  const skillCards = skills.length
    ? `<section class="ws-section"><div class="ws-section-head"><h3>Skills (${skills.length})</h3></div><div class="card-grid">` +
      skills.map(s => {
        const badge = s.origin === 'gstack'
          ? `/${s.command}`
          : s.origin === 'custom'
            ? `Custom · ${s.category || 'Skill'}`
            : `${s.category || 'Playbook'}${s.customized ? ' · Edited' : ''}`;
        const promptAction = s.origin === 'gstack'
          ? `<button type="button" class="btn secondary sm" data-slash-fill="/${escHtml(s.command)} " ${s.enabled ? '' : 'disabled'}>Run /${escHtml(s.command)}</button>`
          : `<button type="button" class="btn secondary sm" data-use="${escHtml(s.id)}" ${s.enabled ? '' : 'disabled'}>Use in chat</button>`;
        const editBtn = s.origin !== 'gstack'
          ? `<button type="button" class="icon-btn sm" data-edit="${escHtml(s.id)}" aria-label="Edit ${escHtml(s.title)}" title="Edit skill">✎</button>`
          : '';
        const delBtn = (s.origin === 'custom' || s.customized)
          ? `<button type="button" class="btn ghost sm" data-delete-skill="${escHtml(s.id)}">${s.origin === 'custom' ? 'Delete' : 'Reset'}</button>`
          : '';
        return `<article class="card skill-card ${s.enabled === false ? 'is-disabled' : ''}">` +
          `<div class="card-top"><span class="badge ${s.origin === 'gstack' ? 'mono accent' : ''}">${escHtml(badge)}</span>` +
          `<div class="btn-row">${editBtn}${toggleButton(s.pluginId || ('skill:' + s.id), s.enabled !== false, s.title)}</div></div>` +
          `<h4 class="card-title">${escHtml(s.title)}</h4>` +
          `<p class="card-desc line-clamp-3">${escHtml(s.description || s.content || '')}</p>` +
          `<div class="card-foot">${promptAction}${delBtn}</div></article>`;
      }).join('') + `</div></section>`
    : '';

  const empty = (!packs.length && !tools.length && !connectors.length && !skills.length)
    ? `<div class="empty-state"><strong>No matching skills or plugins</strong><p>Clear your search query or switch to another category tab.</p></div>`
    : '';

  return `<div class="ws-head"><div><h1>Skills &amp; Plugins</h1><p class="ws-sub">${escHtml(summaryLine)}</p></div>` +
    `<div class="btn-row"><button type="button" class="btn secondary sm" data-page="settings">Settings</button></div></div>` +
    `<div class="ws-body">${searchBar}${filterBar}<div class="ws-stack">${packCards}${toolCards}${connectorCards}${skillCards}${empty}</div></div>`;
}

export function renderSettingsHubHTML(data, {
  tab = 'general',
  upgradePanelHTML = '',
  capabilitiesPanelHTML = '',
  voiceSettingsHTML = '',
  modelsPanelHTML = '',
  connectionsPanelHTML = '',
} = {}) {
  const s = data?.settings || {};
  const ws = s.workspace || {
    id: 'rootcause',
    label: 'JARVIS Control Plane (Workspace B)',
    repository: 'Rootcause-OBD/OBD2-SOFTWARE',
    owner: data?.owner || 'Owner',
    timezone: 'Australia/Adelaide',
    currency: 'AUD',
    isolatedFrom: ['RootCause OBD-II SaaS Runtime (Workspace A)', 'Workspace 002', 'Staging Pilot DB'],
  };
  const ex = s.execution || {
    mode: data?.upgrade?.mode || 'manual',
    paused: Boolean(data?.upgrade?.paused),
    runnerEnabled: Boolean(data?.runner?.enabled ?? true),
    brainEnabled: Boolean(data?.brain?.enabled ?? false),
    limitsEnabled: true,
    maxConcurrentJobs: 3,
    maxDailyCodeJobs: 8,
    maxDailyGstackRuns: 5,
  };
  const ms = s.missions || { defaultHours: 12, defaultMaxSlices: 24, defaultMaxRepairs: 2 };
  const md = s.models || {
    activeModel: data?.model || 'kimi-k2.7-code',
    activeModelLabel: (data?.models || []).find(m => m.id === data?.model)?.label || data?.model || 'Kimi K2.7 Code',
    keyConnected: Boolean(data?.ai),
    allowWorkersAiFallback: true,
  };
  const reg = data?.registry || { packs: [], tools: [], connectors: [] };

  const tabsBar = `<div class="pill-tabs" role="tablist" aria-label="Settings sections">` +
    SETTINGS_TABS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${tab === id}" ` +
      `class="pill-tab ${tab === id ? 'is-active' : ''}" data-settings-tab="${escHtml(id)}">${escHtml(label)}</button>`
    ).join('') + `</div>`;

  let body = '';
  if (tab === 'general') {
    const personal = data?.personalization || { assistantName: 'JARVIS', yourName: 'Jack', replyStyle: 'balanced' };
    body = `<div class="ws-stack">` +
      `<article class="card"><h3 class="card-title">Personalise your assistant</h3>` +
      `<form id="chat-personalization-form" class="ws-stack">` +
      `<div class="form-grid-3">` +
      `<label class="field"><span>Assistant display name</span><input name="assistantName" type="text" required maxlength="36" value="${escHtml(personal.assistantName)}"></label>` +
      `<label class="field"><span>What should it call you?</span><input name="yourName" type="text" required maxlength="36" value="${escHtml(personal.yourName)}"></label>` +
      `<label class="field"><span>Reply style</span><select name="replyStyle">${[['balanced', 'Balanced'], ['brief', 'Brief'], ['detailed', 'Detailed']].map(([v, l]) => `<option value="${v}" ${v === personal.replyStyle ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` +
      `</div>` +
      `<p class="card-meta">Changes display name and regular chat style, not the voice wake word, model, or permissions.</p>` +
      `<div class="card-foot"><button type="submit" class="btn primary sm">Save personal preferences</button></div></form></article>` +
      `<article class="card"><div class="card-top"><h3 class="card-title">Workspace Isolation Boundary</h3><span class="badge ok">Strict isolation</span></div>` +
      `<p class="card-desc"><strong>${escHtml(ws.label)}</strong> · Scope <code class="inline-code">${escHtml(ws.id)}</code> · Repository <code class="inline-code">${escHtml(ws.repository)}</code></p>` +
      `<p class="card-meta">Isolated from: ${(ws.isolatedFrom || []).map(escHtml).join(' · ')}. Settings, D1 databases, and encrypted secrets never cross into the RootCause OBD-II customer database or Workspace 002.</p></article>` +
      `<article class="card"><div class="card-top"><h3 class="card-title">Owner &amp; Runtime</h3><span class="badge">${escHtml(ws.timezone)} · ${escHtml(ws.currency)}</span></div>` +
      `<p class="card-desc">Signed in as <strong>${escHtml(ws.owner)}</strong></p>` +
      `<p class="card-meta">Active model: <strong>${escHtml(md.activeModelLabel)}</strong> (${md.keyConnected ? 'Ollama Cloud key connected' : 'Workers AI read-only fallback only'}) · ${Number(data?.aiUsed || 0)} manual AI turns today.</p>` +
      `<div class="card-foot"><button type="button" class="btn secondary sm" data-settings-tab="models">Models &amp; API key</button>` +
      `<button type="button" class="btn secondary sm" data-settings-tab="execution">Execution &amp; safety</button>` +
      `<button type="button" class="btn ghost sm" data-page="activity">Audit activity log</button></div></article>` +
      `${voiceSettingsHTML}` +
      `<article class="card"><h3 class="card-title">Backup &amp; Session</h3>` +
      `<p class="card-desc">Download chat history (including Trash), chat organisation, tasks, memories, custom skills, plugin states, and workspace settings as JSON. Credentials and mission records are not included.</p>` +
      `<div class="card-foot"><a href="/api/export" class="btn secondary sm" download="jarvis-backup.json">Download backup JSON</a>` +
      `<button type="button" class="btn ghost sm" data-action="logout">Sign out of JARVIS</button></div></article>` +
      `</div>`;
  } else if (tab === 'models') {
    body = `<div class="ws-stack">` +
      `${modelsPanelHTML}` +
      `<article class="card"><form id="jarvis-fallback-form" class="ws-stack">` +
      `<div class="card-top"><h3 class="card-title">Read-Only Fallback Policy</h3><span class="badge ${md.allowWorkersAiFallback ? 'ok' : ''}">${md.allowWorkersAiFallback ? 'Fallback on' : 'Primary only'}</span></div>` +
      `<p class="card-desc">When enabled, ordinary read-only chat can fall back to Cloudflare Workers AI (Llama 3.3 70B) if Ollama Cloud is unconfigured or rate-limited. Code edits, tool loops, and business connectors never fall back.</p>` +
      `<label class="check-row"><input type="checkbox" name="allowWorkersAiFallback" ${md.allowWorkersAiFallback ? 'checked' : ''}><span>Allow Cloudflare Workers AI fallback for read-only manual chat</span></label>` +
      `<div class="card-foot"><button class="btn primary sm" type="submit">Save fallback policy</button></div>` +
      `</form></article></div>`;
  } else if (tab === 'plugins') {
    body = `<div class="ws-stack">` +
      `<div class="callout">Toggle capability packs and core tools here, or open the full Skills &amp; Plugins hub to search all 106+ skills and 18 connectors.</div>` +
      `<div class="card-grid">` +
      [...(reg.packs || []), ...(reg.tools || [])].map(item =>
        `<article class="card ${item.enabled === false ? 'is-disabled' : ''}"><div class="card-top"><span class="badge">${escHtml(item.kind.toUpperCase())}</span>` +
        `${toggleButton(item.id, item.enabled !== false, item.title)}</div>` +
        `<h4 class="card-title">${escHtml(item.title)}</h4><p class="card-desc">${escHtml(item.description)}</p></article>`
      ).join('') +
      `</div>` +
      `<div><button type="button" class="btn primary" data-page="skills">Open full Skills &amp; Plugins manager</button></div>` +
      `${capabilitiesPanelHTML}</div>`;
  } else if (tab === 'execution') {
    body = `<div class="ws-stack">` +
      `${upgradePanelHTML}` +
      `<article class="card"><h3 class="card-title">Runner, Brain &amp; Queue Guardrails</h3>` +
      `<p class="card-desc">Enforced server-side before queueing jobs in D1 to protect GitHub Actions minutes and Ollama Cloud credits.</p>` +
      `<form id="jarvis-limits-form" class="ws-stack">` +
      `<div class="check-stack">` +
      `<label class="check-row"><input type="checkbox" name="runnerEnabled" ${ex.runnerEnabled ? 'checked' : ''}><span>Enable Code &amp; gstack Runner queue</span></label>` +
      `<label class="check-row"><input type="checkbox" name="brainEnabled" ${ex.brainEnabled ? 'checked' : ''}><span>Enable 5-minute scheduled Autonomous Brain observer</span></label>` +
      `<label class="check-row"><input type="checkbox" name="businessPulseEnabled" ${ex.businessPulseEnabled ? 'checked' : ''}><span>Enable business connector pulse (read-only sample of connected providers every ~6 hours)</span></label>` +
      `<label class="check-row"><input type="checkbox" name="limitsEnabled" ${ex.limitsEnabled ? 'checked' : ''}><span>Enforce concurrent &amp; daily job rate limits</span></label>` +
      `</div>` +
      `<div class="form-grid-3">` +
      `<label class="field"><span>Max concurrent jobs (1–20)</span><input type="number" name="maxConcurrentJobs" min="1" max="20" required value="${Number(ex.maxConcurrentJobs || 3)}"></label>` +
      `<label class="field"><span>Max daily code jobs (1–100)</span><input type="number" name="maxDailyCodeJobs" min="1" max="100" required value="${Number(ex.maxDailyCodeJobs || 8)}"></label>` +
      `<label class="field"><span>Max daily gstack runs (1–50)</span><input type="number" name="maxDailyGstackRuns" min="1" max="50" required value="${Number(ex.maxDailyGstackRuns || 5)}"></label>` +
      `</div>` +
      `<h4 class="subhead">Mission draft default budgets</h4>` +
      `<div class="form-grid-3">` +
      `<label class="field"><span>Deadline hours (1–24)</span><input type="number" name="missionDefaultHours" min="1" max="24" required value="${Number(ms.defaultHours || 12)}"></label>` +
      `<label class="field"><span>Max slices (1–48)</span><input type="number" name="missionDefaultMaxSlices" min="1" max="48" required value="${Number(ms.defaultMaxSlices || 24)}"></label>` +
      `<label class="field"><span>Safe repairs (0–3)</span><input type="number" name="missionDefaultMaxRepairs" min="0" max="3" required value="${Number(ms.defaultMaxRepairs ?? 2)}"></label>` +
      `</div>` +
      `<div class="card-foot"><button class="btn primary" type="submit">Save execution guardrails</button></div>` +
      `</form></article></div>`;
  } else if (tab === 'connections') {
    if (connectionsPanelHTML) {
      body = `<div class="ws-stack">${connectionsPanelHTML}</div>`;
    } else {
      const conns = reg.connectors || [];
      body = `<div class="ws-stack">` +
        `<div class="callout">All secrets are AES-GCM encrypted in D1 with <code class="inline-code">ENCRYPTION_KEY</code> and are never sent back to the browser or exposed to untrusted mission sandboxes.</div>` +
        `<article class="card"><div class="card-top"><h3 class="card-title">Model Provider Key (Ollama Cloud)</h3>` +
        `<span class="badge ${md.keyConnected ? 'ok' : 'warn'}">${md.keyConnected ? 'Connected' : 'Not configured'}</span></div>` +
        `<p class="card-desc">Used for chat, coding patches, and gstack workflows.</p>` +
        `<div class="card-foot"><button type="button" class="btn secondary sm" data-settings-tab="models">Manage Ollama key &amp; model</button></div></article>` +
        `<div class="card-grid">` +
        conns.map(cn =>
          `<article class="card"><div class="card-top"><strong>${escHtml(cn.title)}</strong>` +
          `<span class="badge ${cn.connected ? 'ok' : 'warn'}">${cn.connected ? 'Connected' : 'Disconnected'}</span></div>` +
          `<p class="card-desc">${escHtml(cn.description)}</p>` +
          `<div class="card-foot">${toggleButton(cn.pluginId, cn.enabled, cn.title)}` +
          `<button type="button" class="btn secondary sm" data-page="plugins">Configure</button></div></article>`
        ).join('') +
        `</div></div>`;
    }
  }

  return `<div class="ws-head"><div><h1>Settings</h1>` +
    `<p class="ws-sub">Workspace isolation, models, skills &amp; plugins, execution guardrails, and encrypted connections.</p></div></div>` +
    `<div class="ws-body">${tabsBar}${body}</div>`;
}

function goButton(go, label = 'Go') {
  if (!go) return '';
  if (go.href) {
    return `<a class="btn primary sm" href="${escHtml(go.href)}" target="_blank" rel="noopener noreferrer">${escHtml(label)}</a>`;
  }
  const attrs = [
    `data-page="${escHtml(go.page || 'chat')}"`,
    go.settingsTab ? `data-open-settings-tab="${escHtml(go.settingsTab)}"` : '',
    go.workTab ? `data-work-tab="${escHtml(go.workTab)}"` : '',
    go.runnerTab ? `data-runner-tab="${escHtml(go.runnerTab)}"` : '',
  ].filter(Boolean).join(' ');
  return `<button type="button" class="btn primary sm" ${attrs}>${escHtml(label)}</button>`;
}

/** Attention Inbox + live capability dashboard (HQ P2 foundations). */
export function renderAwarenessHubHTML(data, uiState = {}) {
  const tab = uiState.awarenessTab === 'capabilities' ? 'capabilities' : 'inbox';
  const mutedIds = data?.attentionMutedIds || [];
  const items = buildAttentionItems({
    approvals: data?.approvals || [],
    upgradeProposals: data?.upgradeProposals || [],
    tasks: data?.tasks || [],
    runner: data?.runner || {},
    brain: data?.brain || {},
    mutedIds,
  });
  const openCount = attentionBadgeCount(items);
  const caps = buildCapabilityDashboard({
    registry: data?.registry || {},
    runner: data?.runner || {},
    brain: data?.brain || {},
    ai: Boolean(data?.ai),
    upgrade: data?.upgrade || {},
    workspaceUrl: uiState.workspaceUrl,
  });

  const tabsBar = `<div class="pill-tabs" role="tablist" aria-label="Awareness sections">` +
    AWARENESS_TABS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${tab === id}" ` +
      `class="pill-tab ${tab === id ? 'is-active' : ''}" data-awareness-tab="${escHtml(id)}">` +
      `${escHtml(label)}${id === 'inbox' && openCount ? ` (${openCount})` : ''}</button>`
    ).join('') + `</div>`;

  let body = '';
  if (tab === 'inbox') {
    body =
      `<div class="callout">HQ Attention Inbox aggregates live owner actions from approvals, exact code proposals, high-priority tasks, and failed runner/brain signals. Local Workspace watches (mail/page/atencion) join after the Workspace↔HQ bridge — they are not mocked here.</div>` +
      (items.length
        ? `<div class="ws-stack">` + items.map(item =>
          `<article class="card">` +
            `<div class="card-top"><h3 class="card-title">${escHtml(item.title)}</h3>` +
            `<span class="badge ${escHtml(item.severity)}">${escHtml(item.source)}</span></div>` +
            `<p class="card-desc">${escHtml(item.detail)}</p>` +
            `<div class="card-foot">` +
              goButton(item.go, 'Go') +
              `<button type="button" class="btn secondary sm" data-attention-mute="${escHtml(item.id)}">Mute</button>` +
            `</div></article>`
        ).join('') + `</div>`
        : `<div class="empty-state"><strong>Inbox clear</strong><p>No unmuted HQ attention items. Muted items stay hidden until the underlying signal resolves or you clear mutes from export/DB.</p></div>`);
  } else {
    const s = caps.summary;
    body =
      `<div class="callout">Live HQ readiness from the Skills &amp; Plugins registry, runner, brain, and model connection. Desktop control and always-on wake stay <strong>Workspace only</strong> — open Workspace when those are required.</div>` +
      `<div class="stat-grid">` +
        `<div class="stat-card"><span>Ready</span><strong>${s.ready}</strong><small>Live on HQ</small></div>` +
        `<div class="stat-card"><span>Needs setup</span><strong>${s.needsSetup}</strong><small>Keys / heartbeat</small></div>` +
        `<div class="stat-card"><span>Paused / off</span><strong>${s.paused + s.disabled}</strong><small>Owner toggles</small></div>` +
        `<div class="stat-card"><span>Workspace only</span><strong>${s.workspaceOnly}</strong><small>Not in this Worker</small></div>` +
      `</div>` +
      `<div class="ws-stack">` + caps.rows.map(row =>
        `<article class="card">` +
          `<div class="card-top"><h3 class="card-title">${escHtml(row.title)}</h3>` +
          `<span class="badge ${capabilityBadgeClass(row.status)}">${escHtml(capabilityStatusLabel(row.status))}</span></div>` +
          `<p class="card-desc">${escHtml(row.detail)}</p>` +
          `<div class="card-foot">${goButton(row.go, row.plane === 'workspace' ? 'Open Workspace' : 'Open')}</div>` +
        `</article>`
      ).join('') + `</div>`;
  }

  return `<div class="ws-head"><div><h1>Awareness</h1>` +
    `<p class="ws-sub">Attention inbox with Go/Mute, plus a live “what can Jarvis do now” capability dashboard.</p></div>` +
    `<button type="button" class="btn secondary sm" data-page="overview">Overview</button></div>` +
    `<div class="ws-body">${tabsBar}${body}</div>`;
}

export { buildAttentionItems, attentionBadgeCount, buildCapabilityDashboard };

