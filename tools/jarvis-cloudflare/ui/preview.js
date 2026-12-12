// Interactive preview runtime for JARVIS Chat Workstation (demo data only).
import { GSTACK } from '/gstack-catalog.mjs';
import { attachSlashMenu, menuEntries } from '/slash-menu.mjs';
import { renderSkillsHubHTML, renderSettingsHubHTML } from '/hub-ui.mjs';
import { createVoiceAssistant } from '/voice.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const nowIso = new Date().toISOString();
const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
const dayAgo = new Date(Date.now() - 95_000_000).toISOString();

const demoSkills = [
  { id: 'daily-brief', title: 'Daily Business Brief', category: 'Operations', origin: 'playbook', enabled: true, content: 'Summarize open priorities, pending owner approvals, and recent repository evidence.' },
  { id: 'review', title: 'Code Review', category: 'Engineering', origin: 'playbook', enabled: true, content: 'Inspect pinned repository files and report concrete risks with exact line citations.' },
  { id: 'gst-bas', title: 'GST & BAS Preparation', category: 'Finance', origin: 'playbook', enabled: true, content: 'Prepare an AUD BAS checklist using verified read-only accounting exports.' },
  ...GSTACK.skills.slice(0, 12).map(s => ({ ...s, pluginId: 'skill:' + s.id, origin: 'gstack', enabled: true })),
];

const demoThreads = {
  'demo-1': [
    { role: 'user', content: 'Review our RootCause web release checklist and flag anything missing before Friday.', created_at: hourAgo },
    {
      role: 'assistant',
      content: '## Release Readiness Review\n\nChecked the pinned RootCause workspace snapshot:\n\n- **Web build & tests**: Queued checks pass against `apps/web`.\n- **Security gates**: Owner session cookies remain `HttpOnly; Secure; SameSite=Strict`.\n- **Open item**: Confirm Stripe webhook secret is rotated in staging before switching billing live.\n\n```bash\nnode --test tools/jarvis-cloudflare/tests/*.test.mjs\n```\n\n> Reply with `/ship` or ask me to queue the `web` check profile when ready.',
      created_at: nowIso,
    },
  ],
  'demo-2': [
    { role: 'user', content: 'Summarize open tasks and pending owner approvals.', created_at: dayAgo },
    { role: 'assistant', content: 'You currently have **2 open tasks** (1 high priority) and **1 pending approval** waiting for review in **Tasks & Approvals**.', created_at: dayAgo },
  ],
};

const data = {
  owner: 'jack@rootcauseobd.com.au',
  model: 'kimi-k2.7-code',
  models: [
    { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', note: 'Default coding & operations model.' },
    { id: 'qwen3-coder', label: 'Qwen3 Coder', note: 'Fast alternative coding model.' },
  ],
  ai: true,
  aiUsed: 4,
  threads: [
    { id: 'demo-1', title: 'Web release readiness review', updated_at: nowIso },
    { id: 'demo-2', title: 'Weekly tasks & approvals summary', updated_at: dayAgo },
  ],
  messages: [...demoThreads['demo-1']],
  tasks: [
    { id: 't1', title: 'Verify staging Stripe webhook rotation before launch', status: 'doing', priority: 'high', created_at: hourAgo },
    { id: 't2', title: 'Review Android BLE adapter reconnect logs', status: 'open', priority: 'normal', created_at: dayAgo },
  ],
  approvals: [
    { id: 'a1', title: 'Publish updated onboarding checklist to docs/', content: 'Adds verified OBD-II adapter pairing steps for workshop onboarding.', status: 'pending', created_at: hourAgo },
  ],
  memories: [
    { id: 'm1', title: 'RootCause Diagnostics HQ', content: 'Australian automotive diagnostics SaaS based in Adelaide (AUD / Australia/Adelaide).', created_at: dayAgo },
  ],
  activity: [
    { id: 'act1', kind: 'code_job', detail: 'Queued smoke checks on main', created_at: hourAgo },
    { id: 'act2', kind: 'settings', detail: 'Verified Ollama Cloud model Kimi K2.7 Code', created_at: dayAgo },
  ],
  integrations: [
    { id: 'github', config: { repo: 'Rootcause-OBD/OBD2-SOFTWARE' }, has_secret: 1 },
    { id: 'stripe', config: {}, has_secret: 0 },
  ],
  upgrade: { mode: 'manual', paused: 0 },
  upgradeProposals: [],
  runner: { enabled: true, connected: true, last_seen: nowIso, jobs: [] },
  brain: { enabled: true, running: false, checkMinutes: 60, planHours: 6, indexedFiles: 42, eligibleFiles: 120, lastChecked: hourAgo, runs: [] },
  skills: demoSkills,
  registry: {
    packs: [
      { id: 'pack:gstack', kind: 'pack', title: 'gstack Engineering Suite', version: GSTACK.version, category: 'Engineering', description: '63 executable engineering workflows.', enabled: true },
      { id: 'pack:playbooks', kind: 'pack', title: 'RootCause Domain Playbooks', version: '1.0.0', category: 'Operations', description: 'Specialist playbooks across operations, engineering, and finance.', enabled: true },
    ],
    tools: [
      { id: 'tool:repo-read', kind: 'tool', title: 'Repository Source Reader', category: 'Workspace Tools', permissions: 'read-only', description: 'Opens pinned GitHub files during reviews.', enabled: true },
      { id: 'tool:voice', kind: 'tool', title: 'Voice Dictation & Spoken Replies', category: 'Interface', permissions: 'Web Speech API', description: 'Optional dictation and spoken replies.', enabled: true },
    ],
    skills: demoSkills,
    connectors: [
      { id: 'github', pluginId: 'connector:github', kind: 'connector', title: 'GitHub Repository', category: 'Engineering', description: 'Pinned source reads & PR inspection.', connected: true, enabled: true },
      { id: 'xero', pluginId: 'connector:xero', kind: 'connector', title: 'Xero Accounting', category: 'Finance', description: 'Scoped read-only invoice sample (AUD).', connected: false, enabled: true },
    ],
    disabledIds: [],
    counts: { packsEnabled: 2, packsTotal: 2, toolsEnabled: 2, toolsTotal: 2, skillsEnabled: demoSkills.length, skillsTotal: demoSkills.length, connectorsConnected: 1 },
  },
  settings: {
    workspace: { id: 'rootcause', label: 'JARVIS Control Plane (Preview)', repository: 'Rootcause-OBD/OBD2-SOFTWARE', owner: 'jack@rootcauseobd.com.au', timezone: 'Australia/Adelaide', currency: 'AUD', isolatedFrom: ['RootCause OBD-II SaaS Runtime (Workspace A)', 'Workspace 002'] },
    models: { activeModel: 'kimi-k2.7-code', activeModelLabel: 'Kimi K2.7 Code', keyConnected: true, allowWorkersAiFallback: true },
    execution: { mode: 'manual', paused: false, runnerEnabled: true, brainEnabled: true, limitsEnabled: true, maxConcurrentJobs: 3, maxDailyCodeJobs: 8, maxDailyGstackRuns: 5 },
    missions: { defaultHours: 12, defaultMaxSlices: 24, defaultMaxRepairs: 2 },
  },
  missions: [
    { id: 'demo-mission-1', objective: 'Verify OBD-II diagnostics documentation and regression suite', status: 'paused', baseSha: '329c2d4000000000000000000000000000000000', steps: [{ kind: 'inspect', task: 'Audit docs and tests', status: 'passed', attempts: 1 }, { kind: 'test', task: 'Run JARVIS test suite', status: 'pending', attempts: 0 }], cursor: 1, slices: 1, maxSlices: 24, repairs: 0, maxRepairs: 2, deadline: new Date(Date.now() + 36_000_000).toISOString(), history: [] },
  ],
};

let page = location.hash.slice(1) || 'chat';
let activeThread = 'demo-1';
let threadSearch = '';
let selectedSkill = '';
let drawerOpen = false;
let sidebarCollapsed = false;
let inspectorOpen = false;
let pluginTab = 'all';
let pluginQuery = '';
let settingsTab = 'general';
let toastTimer;

function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 4000);
}

function formatReply(value) {
  return String(value ?? '').split(/(```[\s\S]*?(?:```|$))/g).map((part, i) => {
    if (i % 2 === 1) {
      const lang = part.match(/^```([a-zA-Z0-9_+-]*)\n?/)?.[1] || 'text';
      const code = part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
      return `<div class="code-block"><div class="code-block-head"><span>${esc(lang)}</span><button type="button" class="msg-action-btn" data-copy-code="1">Copy code</button></div><pre><code>${esc(code)}</code></pre></div>`;
    }
    return '<p>' + esc(part).replace(/\*\*([^\n*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>') + '</p>';
  }).join('');
}

function renderSidebar() {
  const navBtn = (id, label) => `<button type="button" class="nav-item ${page === id ? 'is-active' : ''}" data-page="${id}"><span>${esc(label)}</span></button>`;
  const q = threadSearch.trim().toLowerCase();
  const threads = data.threads.filter(t => !q || t.title.toLowerCase().includes(q));
  $('#desktop-nav').innerHTML =
    `<div class="nav-section"><span class="nav-section-label">Workspace</span>` +
      navBtn('tasks', 'Tasks & Approvals') +
      navBtn('missions', 'Missions') +
      navBtn('skills', 'Skills & Plugins') +
      navBtn('settings', 'Settings') +
    `</div>` +
    `<div class="nav-section"><span class="nav-section-label">Demo chats</span>` +
      threads.map(t => `<div class="thread-item ${activeThread === t.id && page === 'chat' ? 'is-active' : ''}"><button type="button" class="thread-open" data-thread="${esc(t.id)}">${esc(t.title)}</button></div>`).join('') +
    `</div>`;
}

function render() {
  renderSidebar();
  $('#page-name').textContent = page === 'chat' ? (data.threads.find(t => t.id === activeThread)?.title || 'New chat') : page[0].toUpperCase() + page.slice(1);
  $('#inspector-toggle').hidden = page !== 'chat';
  $('#inspector').hidden = !(page === 'chat' && inspectorOpen);
  if (page === 'chat' && inspectorOpen) {
    $('#inspector').innerHTML = `<div class="inspector-head"><h2>Workspace Context</h2><button type="button" class="icon-btn sm" id="inspector-close">×</button></div>` +
      `<section class="inspector-block"><h3>Preview Snapshot</h3><div class="kv-row"><span>Mode</span><strong>Manual (Demo)</strong></div><div class="kv-row"><span>Model</span><strong>Kimi K2.7 Code</strong></div><div class="kv-row"><span>Open tasks</span><strong>2</strong></div></section>`;
  }

  const v = $('#view');
  if (page === 'chat') {
    v.className = 'canvas is-chat';
    const empty = !data.messages.length;
    v.innerHTML =
      `<div class="chat-log ${empty ? 'is-empty' : ''}" id="chat-log">` +
        (empty
          ? `<div class="chat-welcome"><h1>JARVIS Chat Workstation.</h1><p>Interactive preview with sample threads, skills, and settings.</p></div>`
          : data.messages.map((m, i) => m.role === 'user'
            ? `<article class="message user"><div class="message-body">${esc(m.content)}</div></article>`
            : `<article class="message assistant"><span class="message-avatar">J</span><div class="message-body"><div class="message-head"><span>JARVIS</span></div><div class="message-prose">${formatReply(m.content)}</div><div class="message-actions"><button type="button" class="msg-action-btn" data-copy-reply="${i}">Copy</button></div></div></article>`
          ).join('')) +
      `</div>` +
      `<div class="composer-dock"><form id="chat-form"><div class="composer-shell"><div id="slash-menu" class="slash-menu" hidden></div><textarea id="chat-input" rows="1" placeholder="Preview mode — try typing / for tools & skills…"></textarea><div class="composer-bar"><div class="composer-left"><button type="button" id="slash-trigger" class="icon-btn sm">/</button></div><div class="composer-right"><button type="submit" class="send-btn">↑</button></div></div></div><p class="composer-disclaimer">Preview only. Sign in to the live workspace to send messages.</p></form></div>`;
    attachSlashMenu({
      input: $('#chat-input'),
      menu: $('#slash-menu'),
      trigger: $('#slash-trigger'),
      getEntries: () => menuEntries(data.skills, data.integrations, []),
      onSelect: entry => { if (entry.kind === 'workspace') { page = entry.page; render(); } },
    });
  } else if (page === 'skills') {
    v.className = 'canvas';
    v.innerHTML = `<div class="ws-page">${renderSkillsHubHTML(data, { pluginTab, pluginQuery })}</div>`;
  } else if (page === 'settings') {
    v.className = 'canvas';
    v.innerHTML = `<div class="ws-page">${renderSettingsHubHTML(data, { tab: settingsTab, voiceSettingsHTML: voice.settingsHTML() })}</div>`;
  } else if (page === 'missions') {
    v.className = 'canvas';
    v.innerHTML = `<div class="ws-page"><div class="ws-head"><div><h1>Mission drafts</h1><p class="ws-sub">Preview of orchestration draft records (executor not armed).</p></div></div><div class="ws-body"><div class="callout"><strong>Executor not armed.</strong> Preview only.</div><div class="mission-list">${data.missions.map(m => `<article class="card"><div class="card-top"><h3 class="card-title">${esc(m.objective)}</h3><span class="badge warn">${esc(m.status)}</span></div><p class="card-meta">Slices ${m.slices}/${m.maxSlices} · Repairs ${m.repairs}/${m.maxRepairs}</p></article>`).join('')}</div></div></div>`;
  } else {
    v.className = 'canvas';
    v.innerHTML = `<div class="ws-page"><div class="ws-head"><div><h1>Tasks &amp; Approvals</h1><p class="ws-sub">Preview tasks and pending owner decisions.</p></div></div><div class="ws-body"><div class="ws-stack">${data.tasks.map(t => `<div class="task-row"><span class="badge ${t.priority === 'high' ? 'warn' : ''}">${esc(t.priority)}</span><span class="task-title">${esc(t.title)}</span><span class="badge">${esc(t.status)}</span></div>`).join('')}</div></div></div>`;
  }
}

document.addEventListener('click', async e => {
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.id === 'drawer-toggle' || t.id === 'sidebar-collapse') {
    if (matchMedia('(max-width:760px)').matches) { drawerOpen = !drawerOpen; document.body.classList.toggle('drawer-open', drawerOpen); }
    else { sidebarCollapsed = !sidebarCollapsed; document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed); }
    return;
  }
  if (t.id === 'drawer-backdrop') { drawerOpen = false; document.body.classList.remove('drawer-open'); return; }
  if (t.id === 'inspector-toggle' || t.id === 'inspector-close') { inspectorOpen = t.id === 'inspector-toggle' ? !inspectorOpen : false; render(); return; }
  if (t.dataset.action === 'new-chat') { activeThread = 'new'; data.messages = []; page = 'chat'; render(); return; }
  if (t.dataset.thread) { activeThread = t.dataset.thread; data.messages = [...(demoThreads[activeThread] || [])]; page = 'chat'; render(); return; }
  if (t.dataset.page) { e.preventDefault(); page = t.dataset.page === 'plugins' ? 'settings' : t.dataset.page; if (t.dataset.openSettingsTab) settingsTab = t.dataset.openSettingsTab; location.hash = page; render(); return; }
  if (t.dataset.pluginTab) { pluginTab = t.dataset.pluginTab; render(); return; }
  if (t.dataset.settingsTab) { settingsTab = t.dataset.settingsTab; render(); return; }
  if (t.dataset.copyReply !== undefined) { const m = data.messages[Number(t.dataset.copyReply)]; if (m) { await navigator.clipboard.writeText(m.content); toast('Reply copied.'); } return; }
  if (t.dataset.copyCode) { const c = t.closest('.code-block')?.querySelector('pre code')?.textContent || ''; await navigator.clipboard.writeText(c); toast('Code copied.'); return; }
  if (t.dataset.pluginToggle || t.dataset.action === 'new-skill') { toast('Preview only — sign in to save changes.'); }
});

document.addEventListener('submit', e => {
  e.preventDefault();
  toast('Preview only — sign in to send messages or save changes.');
});

document.addEventListener('input', e => {
  if (e.target.id === 'thread-search') { threadSearch = e.target.value; renderSidebar(); }
  if (e.target.id === 'plugin-search-input') { pluginQuery = e.target.value; render(); }
});

const voice = createVoiceAssistant({
  send: () => toast('Preview only.'),
  toast,
  onState: () => {},
  onReplies: () => {},
  onTranscript: () => {},
  openChat: () => { page = 'chat'; render(); },
});
voice.setAuthenticated(true);

const clockEl = $('#clock');
if (clockEl) {
  clockEl.textContent = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()) + ' ADL';
}
render();
