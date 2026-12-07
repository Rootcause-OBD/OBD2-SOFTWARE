// Modular Codex / Claude / Antigravity-style UI views for JARVIS:
//  - Unified Skills & Plugins Hub (`renderSkillsHub`)
//  - Unified 5-Tab Settings Hub (`renderSettingsHub`)
// Works identically in the browser (served as `/hub-ui.mjs` under strict CSP `script-src 'self'`)
// and in Node.js unit tests.

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export const SETTINGS_TABS = [
  ['general', 'General & Workspace'],
  ['models', 'Models & Providers'],
  ['plugins', 'Skills & Plugins'],
  ['execution', 'Execution & Safety'],
  ['connections', 'Connections & Secrets'],
];

export const PLUGIN_FILTERS = [
  ['all', 'All'],
  ['packs', 'Skill Packs'],
  ['tools', 'Core Tools'],
  ['gstack', 'gstack (63)'],
  ['playbooks', 'Playbooks'],
  ['custom', 'Custom Skills'],
  ['connectors', 'Connectors'],
];

function toggleButton(id, enabled, label = '') {
  return `<button type="button" class="button small ${enabled ? 'primary' : 'secondary'}" ` +
    `data-plugin-toggle="${escHtml(id)}" data-plugin-next="${enabled ? '0' : '1'}" ` +
    `aria-pressed="${enabled ? 'true' : 'false'}" ` +
    `aria-label="${escHtml((enabled ? 'Disable ' : 'Enable ') + (label || id))}">` +
    `${enabled ? 'Enabled ✓' : 'Disabled'}</button>`;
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
    `${c.connectorsConnected ?? 0} connectors configured`;

  const filterBar = `<div class="tabs" role="tablist" aria-label="Skills and plugins categories">` +
    PLUGIN_FILTERS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${tab === id}" ` +
      `class="tab ${tab === id ? 'active' : ''}" data-plugin-tab="${escHtml(id)}">${escHtml(label)}</button>`
    ).join('') + `</div>`;

  const searchBar = `<div class="form-inline" style="margin-bottom:14px">` +
    `<input id="plugin-search-input" type="search" value="${escHtml(uiState.pluginQuery || '')}" ` +
    `aria-label="Search skills, slash commands, tools and connectors" ` +
    `placeholder="Search /review, gstack, playbooks, tools, or connectors…">` +
    `<button type="button" class="button secondary" data-action="new-skill">＋ New custom skill</button>` +
    `</div>`;

  const packCards = packs.length
    ? `<h3>Capability Packs</h3><div class="skills-grid">` + packs.map(p =>
      `<article class="plugin"><div class="row spread"><span class="tag">${escHtml(p.category)} · v${escHtml(p.version)}</span>` +
      `${toggleButton(p.id, p.enabled, p.title)}</div>` +
      `<h3>${escHtml(p.title)}</h3><p>${escHtml(p.description)}</p></article>`
    ).join('') + `</div>`
    : '';

  const toolCards = tools.length
    ? `<h3>Core Agent Tools</h3><div class="skills-grid">` + tools.map(t =>
      `<article class="plugin"><div class="row spread"><span class="tag">${escHtml(t.category)}</span>` +
      `${toggleButton(t.id, t.enabled, t.title)}</div>` +
      `<h3>${escHtml(t.title)}</h3><p>${escHtml(t.description)}</p>` +
      `<p class="small muted">Permissions: ${escHtml(t.permissions)}</p></article>`
    ).join('') + `</div>`
    : '';

  const connectorCards = connectors.length
    ? `<div class="row spread"><h3>Provider Connectors (Read-Only Scoped)</h3>` +
      `<button type="button" class="button small secondary" data-page="plugins">Configure credentials →</button></div>` +
      `<div class="skills-grid">` + connectors.map(cn =>
        `<article class="plugin"><div class="row spread">` +
        `<span class="tag">${cn.connected ? 'CONNECTED' : 'SETUP REQUIRED'} · ${escHtml(cn.category)}</span>` +
        `${toggleButton(cn.pluginId, cn.enabled, cn.title)}</div>` +
        `<h3>${escHtml(cn.title)}</h3><p>${escHtml(cn.description)}</p></article>`
      ).join('') + `</div>`
    : '';

  const skillCards = skills.length
    ? `<h3>Skills (${skills.length})</h3><div class="skills-grid">` + skills.map(s => {
      const badge = s.origin === 'gstack'
        ? `gstack · /${s.command}`
        : s.origin === 'custom'
          ? `Custom · ${s.category || 'Skill'}`
          : `${s.category || 'Playbook'}${s.customized ? ' · Edited' : ''}`;
      const promptAction = s.origin === 'gstack'
        ? `<button type="button" class="button small secondary" data-slash-fill="/${escHtml(s.command)} " ${s.enabled ? '' : 'disabled'}>Run /${escHtml(s.command)} →</button>`
        : `<button type="button" class="button small secondary" data-use="${escHtml(s.id)}" ${s.enabled ? '' : 'disabled'}>Use skill →</button>`;
      const editBtn = s.origin !== 'gstack'
        ? `<button type="button" class="icon-button" data-edit="${escHtml(s.id)}" aria-label="Edit ${escHtml(s.title)}">✎</button>`
        : '';
      const delBtn = (s.origin === 'custom' || s.customized)
        ? `<button type="button" class="button small secondary" data-delete-skill="${escHtml(s.id)}">${s.origin === 'custom' ? 'Delete' : 'Reset'}</button>`
        : '';
      return `<article class="skill-card" style="${s.enabled ? '' : 'opacity:0.62'}">` +
        `<div class="row spread"><span class="tag">${escHtml(badge)}</span><div class="row">${editBtn}${toggleButton(s.pluginId || ('skill:' + s.id), s.enabled !== false, s.title)}</div></div>` +
        `<h3>${escHtml(s.title)}</h3><p>${escHtml(s.description || s.content || '')}</p>` +
        `<div class="row spread">${promptAction}${delBtn}</div></article>`;
    }).join('') + `</div>`
    : '';

  const empty = (!packs.length && !tools.length && !connectors.length && !skills.length)
    ? `<div class="empty"><strong>No matching skills or plugins.</strong>Try clearing your search or switching category tabs.</div>`
    : '';

  return `<div class="panel-heading"><div><h2>Skills &amp; Plugins</h2><p>${escHtml(summaryLine)}</p></div>` +
    `<button type="button" class="button small secondary" data-page="settings">⚙ Settings</button></div>` +
    `<div class="panel-body">${searchBar}${filterBar}<div class="stack">${packCards}${toolCards}${connectorCards}${skillCards}${empty}</div></div>`;
}

export function renderSettingsHubHTML(data, {
  tab = 'general',
  upgradePanelHTML = '',
  capabilitiesPanelHTML = '',
  voiceSettingsHTML = '',
  modelsPanelHTML = '',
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

  const tabsBar = `<div class="tabs" role="tablist" aria-label="Settings sections">` +
    SETTINGS_TABS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${tab === id}" ` +
      `class="tab ${tab === id ? 'active' : ''}" data-settings-tab="${escHtml(id)}">${escHtml(label)}</button>`
    ).join('') + `</div>`;

  let body = '';
  if (tab === 'general') {
    const personal=data?.personalization||{assistantName:'JARVIS',yourName:'Jack',replyStyle:'balanced'};
    body = `<div class="stack">` +
      `<article class="plugin"><h3>Personalise your assistant</h3>` +
      `<form id="chat-personalization-form" class="stack">` +
      `<label>Assistant display name<input name="assistantName" required maxlength="36" value="${escHtml(personal.assistantName)}"></label>` +
      `<label>What should it call you?<input name="yourName" required maxlength="36" value="${escHtml(personal.yourName)}"></label>` +
      `<label>Reply style<select name="replyStyle">${[['balanced','Balanced'],['brief','Brief'],['detailed','Detailed']].map(([v,l])=>`<option value="${v}" ${v===personal.replyStyle?'selected':''}>${l}</option>`).join('')}</select></label>` +
      `<p class="small muted">Changes the display name and regular chat style, not the voice wake word, model or permissions.</p>` +
      `<button type="submit" class="button small primary">Save personal preferences</button></form></article>` +
      `<article class="plugin"><div class="row spread"><h3>Workspace Isolation Boundary</h3><span class="tag">STRICT ISOLATION</span></div>` +
      `<p><strong>${escHtml(ws.label)}</strong> · Scope: <code>${escHtml(ws.id)}</code> · Repo: <code>${escHtml(ws.repository)}</code></p>` +
      `<p class="small muted">Isolated from: ${(ws.isolatedFrom || []).map(escHtml).join(' · ')}. JARVIS settings, D1 databases, and encrypted secrets never cross into the RootCause OBD-II customer database or Workspace 002.</p></article>` +
      `<article class="plugin"><div class="row spread"><h3>Owner &amp; Active Runtime</h3><span class="tag">${escHtml(ws.timezone)} · ${escHtml(ws.currency)}</span></div>` +
      `<p>Signed in as <strong>${escHtml(ws.owner)}</strong></p>` +
      `<p class="small muted">Active model: <strong>${escHtml(md.activeModelLabel)}</strong> (${md.keyConnected ? 'Ollama Cloud key connected' : 'Workers AI read-only fallback only'}) · ${Number(data?.aiUsed || 0)} manual AI turns today.</p>` +
      `<div class="suggestions"><button type="button" class="button small secondary" data-settings-tab="models">Configure models →</button>` +
      `<button type="button" class="button small secondary" data-settings-tab="execution">Execution &amp; safety →</button>` +
      `<button type="button" class="button small secondary" data-page="activity">Audit activity log →</button></div></article>` +
      `${voiceSettingsHTML}` +
      `<article class="plugin"><h3>Workspace Backup &amp; Session</h3>` +
      `<p class="small muted">Download chat history (including Trash), chat organisation, tasks, memories, custom skills, plugin states and workspace settings as JSON. This is not a full restore package; credentials and mission records are not included.</p>` +
      `<div class="suggestions"><a href="/api/export" class="button small secondary" download="jarvis-backup.json">↓ Download workspace backup</a>` +
      `<button type="button" class="button small secondary" data-action="logout">Sign out of JARVIS →</button></div></article>` +
      `</div>`;
  } else if (tab === 'models') {
    body = `<div class="stack">` +
      `<article class="plugin"><form id="jarvis-fallback-form"><div class="row spread"><h3>Read-Only Fallback Policy</h3>` +
      `<span class="tag">${md.allowWorkersAiFallback ? 'FALLBACK ON' : 'PRIMARY ONLY'}</span></div>` +
      `<p class="small muted">When enabled, ordinary read-only chat can fall back to Cloudflare Workers AI (Llama 3.3 70B) if Ollama Cloud is unconfigured or rate-limited. Code edits, tool loops, and business connectors never fall back.</p>` +
      `<label class="upgrade-pause"><input type="checkbox" name="allowWorkersAiFallback" ${md.allowWorkersAiFallback ? 'checked' : ''}> Allow Cloudflare Workers AI fallback for read-only manual chat</label>` +
      `<button class="button small primary" type="submit">Save fallback policy</button></form></article>` +
      `<div id="embedded-models-panel">${modelsPanelHTML}</div></div>`;
  } else if (tab === 'plugins') {
    body = `<div class="stack">` +
      `<div class="notice">Enable or disable capability packs and core agent tools here, or open the full Skills &amp; Plugins browser to search all 106+ skills and 18 connectors.</div>` +
      `<div class="skills-grid">` +
      [...(reg.packs || []), ...(reg.tools || [])].map(item =>
        `<article class="plugin"><div class="row spread"><span class="tag">${escHtml(item.kind.toUpperCase())}</span>` +
        `${toggleButton(item.id, item.enabled !== false, item.title)}</div>` +
        `<h3>${escHtml(item.title)}</h3><p>${escHtml(item.description)}</p></article>`
      ).join('') +
      `</div>` +
      `<div><button type="button" class="button primary" data-page="skills">Open full Skills &amp; Plugins manager →</button></div>` +
      `${capabilitiesPanelHTML}</div>`;
  } else if (tab === 'execution') {
    body = `<div class="stack">` +
      `${upgradePanelHTML}` +
      `<article class="plugin"><h3>Runner, Brain &amp; Queue Guardrails</h3>` +
      `<p class="small muted">Enforced server-side before queueing jobs in D1. Protects your GitHub Actions minutes and Ollama Cloud credits from runaway queues.</p>` +
      `<form id="jarvis-limits-form" class="stack">` +
      `<label class="upgrade-pause"><input type="checkbox" name="runnerEnabled" ${ex.runnerEnabled ? 'checked' : ''}> Enable Code &amp; gstack Runner queue</label>` +
      `<label class="upgrade-pause"><input type="checkbox" name="brainEnabled" ${ex.brainEnabled ? 'checked' : ''}> Enable 5-minute scheduled Autonomous Brain observer</label>` +
      `<label class="upgrade-pause"><input type="checkbox" name="limitsEnabled" ${ex.limitsEnabled ? 'checked' : ''}> Enforce concurrent &amp; daily job rate limits</label>` +
      `<div class="skills-grid">` +
      `<label>Max concurrent / queued jobs (1–20)<input type="number" name="maxConcurrentJobs" min="1" max="20" required value="${Number(ex.maxConcurrentJobs || 3)}"></label>` +
      `<label>Max daily code &amp; check jobs (1–100)<input type="number" name="maxDailyCodeJobs" min="1" max="100" required value="${Number(ex.maxDailyCodeJobs || 8)}"></label>` +
      `<label>Max daily gstack workflows (1–50)<input type="number" name="maxDailyGstackRuns" min="1" max="50" required value="${Number(ex.maxDailyGstackRuns || 5)}"></label>` +
      `</div>` +
      `<h4>Autonomous Missions v1 Default Budgets</h4>` +
      `<div class="skills-grid">` +
      `<label>Default deadline hours (1–24)<input type="number" name="missionDefaultHours" min="1" max="24" required value="${Number(ms.defaultHours || 12)}"></label>` +
      `<label>Default max slices (1–48)<input type="number" name="missionDefaultMaxSlices" min="1" max="48" required value="${Number(ms.defaultMaxSlices || 24)}"></label>` +
      `<label>Default safe repairs (0–3)<input type="number" name="missionDefaultMaxRepairs" min="0" max="3" required value="${Number(ms.defaultMaxRepairs ?? 2)}"></label>` +
      `</div>` +
      `<div><button class="button primary" type="submit">Save execution &amp; mission guardrails</button></div>` +
      `</form></article></div>`;
  } else if (tab === 'connections') {
    const conns = reg.connectors || [];
    body = `<div class="stack">` +
      `<div class="notice">All secrets are AES-GCM encrypted in D1 with <code>ENCRYPTION_KEY</code> and are never sent back to the browser or exposed to untrusted mission sandboxes.</div>` +
      `<article class="plugin"><div class="row spread"><h3>Model Provider Key (Ollama Cloud)</h3>` +
      `<span class="tag">${md.keyConnected ? 'CONNECTED' : 'NOT CONFIGURED'}</span></div>` +
      `<p class="small muted">Used for chat, coding patches, and gstack workflows.</p>` +
      `<button type="button" class="button small secondary" data-settings-tab="models">Manage Ollama key &amp; model →</button></article>` +
      `<div class="skills-grid">` +
      conns.map(cn =>
        `<article class="plugin"><div class="row spread"><strong>${escHtml(cn.title)}</strong>` +
        `<span class="tag">${cn.connected ? 'SECRET SAVED' : 'UNCONNECTED'}</span></div>` +
        `<p class="small muted">${escHtml(cn.description)}</p>` +
        `<div class="row spread">${toggleButton(cn.pluginId, cn.enabled, cn.title)}` +
        `<button type="button" class="button small secondary" data-page="plugins">Configure →</button></div></article>`
      ).join('') +
      `</div></div>`;
  }

  return `<div class="panel-heading"><div><h2>Settings</h2>` +
    `<p>Workspace isolation, models, skills &amp; plugins, execution guardrails, and encrypted connections.</p></div></div>` +
    `<div class="panel-body">${tabsBar}${body}</div>`;
}
