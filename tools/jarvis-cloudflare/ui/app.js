import { attachSlashMenu, menuEntries } from '/slash-menu.mjs';
import { renderSkillsHubHTML, renderSettingsHubHTML, renderAwarenessHubHTML, buildAttentionItems, attentionBadgeCount, buildCapabilityDashboard } from '/hub-ui.mjs';
import { DEFAULT_WORKSPACE_VOICE_URL } from '/voice.js';
import { createVoiceAssistant } from '/voice.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** Format Stripe Settings “Check test subs” from readStripeTestSnapshot (no per-sub id list). */
function formatStripeCheck(r) {
  if (!r || r.provider !== 'stripe') return 'Connected to Stripe test mode.';
  const lines = [];
  const sampleSize = Number.isFinite(Number(r.sampleSize)) ? Number(r.sampleSize) : null;
  const sampleLabel = sampleSize === null
    ? 'Subscription sample'
    : `Subscription sample (${sampleSize}${r.more ? '+; more exist' : ''} shown)`;
  lines.push(sampleLabel + '.');
  const statuses = r.statuses && typeof r.statuses === 'object' ? Object.entries(r.statuses) : [];
  if (statuses.length) lines.push('Statuses: ' + statuses.map(([k, n]) => `${k}×${n}`).join(', '));
  else lines.push('No subscriptions in sample.');
  const currencies = r.currencies && typeof r.currencies === 'object' ? Object.entries(r.currencies) : [];
  if (currencies.length) lines.push('Currencies: ' + currencies.map(([k, n]) => `${k.toUpperCase()}×${n}`).join(', '));
  if (Array.isArray(r.products) && r.products.length) {
    const productCap = Number.isFinite(Number(r.productSampleSize)) ? Number(r.productSampleSize) : r.products.length;
    lines.push(`Products (${productCap}${r.productsMore ? '+' : ''} shown): ` + r.products.map(p => `${p.name || p.id}${p.active === false ? ' (inactive)' : ''}`).join(', '));
  } else if (r.productsUnavailable) {
    lines.push('Products: unavailable for this credential (subscription sample still OK).');
  }
  lines.push('Test mode only — not live MRR.');
  return lines.join('\n');
}

const REPO_URL = 'https://github.com/Rootcause-OBD/OBD2-SOFTWARE';

const PAGES = [
  ['chat', 'Chat'],
  ['tasks', 'Tasks & Approvals'],
  ['approvals', 'Tasks & Approvals'],
  ['activity', 'Tasks & Approvals'],
  ['attention', 'Awareness'],
  ['capabilities', 'Awareness'],
  ['runner', 'Code Runner'],
  ['brain', 'Code Runner'],
  ['missions', 'Missions'],
  ['knowledge', 'Knowledge'],
  ['memory', 'Knowledge'],
  ['skills', 'Skills & Plugins'],
  ['settings', 'Settings'],
  ['models', 'Settings'],
  ['plugins', 'Settings'],
  ['command', 'Overview'],
  ['overview', 'Overview'],
  ['engineering', 'Development'],
  ['finance', 'Finance & Accounting'],
  ['growth', 'Marketing'],
  ['advertising', 'Advertising'],
  ['customers', 'Sales & Support'],
  ['product', 'Product & Diagnostics'],
  ['operations', 'Operations & Security'],
  ['more', 'Overview'],
];

const DEPARTMENTS = [
  ['engineering', 'Development', 'Repository, code review, testing, and release management.', ['review', 'debug', 'qa', 'release', 'mobile', 'release-gate', 'api-contract'], ['runner', 'brain']],
  ['finance', 'Finance & Accounting', 'Bookkeeping, cash flow, invoices, subscriptions, and reconciliation.', ['accounting', 'finance', 'billing', 'refunds', 'reconciliation', 'gst-bas', 'unit-economics'], ['plugins', 'approvals']],
  ['growth', 'Marketing', 'Campaign strategy, content, SEO, launch, and growth measurement.', ['marketing', 'seo', 'analytics', 'fundraising', 'launch'], ['approvals', 'tasks']],
  ['advertising', 'Advertising', 'Paid campaign briefs, audience research, creative, and spend proposals.', ['advertising', 'marketing', 'analytics', 'ad-creative', 'ad-optimization'], ['approvals', 'plugins']],
  ['customers', 'Sales & Support', 'Customer onboarding, support, sales, and feedback.', ['sales', 'support', 'onboarding', 'crm'], ['tasks', 'plugins']],
  ['product', 'Product & Diagnostics', 'Compatibility, product roadmap, and evidence-led research.', ['hardware', 'roadmap', 'research', 'subscription-qa', 'diagnostic-qa'], ['brain', 'runner']],
  ['operations', 'Operations & Security', 'Business planning, incidents, privacy, backups, and security.', ['daily-brief', 'business', 'incident', 'security', 'backup', 'privacy', 'automation', 'chief-of-staff', 'tool-health', 'migration', 'access-review'], ['activity', 'approvals']],
];

const CONNECTOR_UI = [
  ['cloudflare', 'Cloudflare Infrastructure', 'Fixed account', 'Workers Scripts Read token', 'https://dash.cloudflare.com/profile/api-tokens'],
  ['neon', 'Neon Postgres', 'Project ID', 'Project-scoped key', 'https://console.neon.tech/'],
  ['linear', 'Linear', 'Team UUID', 'Read-only team-scoped key', 'https://linear.app/settings/api'],
  ['resend', 'Resend', 'Domain UUID', 'Scoped domain-read key if available', 'https://resend.com/api-keys'],
  ['xero', 'Xero Accounting', 'Tenant UUID', 'Short-lived OAuth access token with read-only invoice scope (sample of up to 20 invoices, no changes).', 'https://developer.xero.com/'],
  ['google-ads', 'Google Ads', '10-digit customer ID', 'OAuth read-only token (or JSON with accessToken, developerToken, loginCustomerId). Last 30 days only.', 'https://developers.google.com/google-ads/api/'],
  ['meta-ads', 'Meta Ads', 'Ad account ID (digits)', 'ads_read token for the selected account. Last 30 days of spend, clicks, and impressions.', 'https://developers.facebook.com/'],
  ['ga4', 'Google Analytics 4', 'Numeric property ID', 'OAuth token with analytics.readonly. Last 30 complete days of aggregate metrics.', 'https://analytics.google.com/'],
  ['search-console', 'Google Search Console', 'Site property (https://… or sc-domain:…)', 'OAuth token with webmasters.readonly. Last 30 complete days of aggregate search traffic.', 'https://search.google.com/search-console/'],
  ['gmail', 'Business Gmail', 'Authorized business email address', 'OAuth token with gmail.metadata scope. Message/thread counts only; no message contents.', 'https://developers.google.com/workspace/gmail/api/'],
  ['calendar', 'Google Calendar', 'Business calendar ID', 'Calendar read-only token. Event count for next 7 days only (no titles or attendees).', 'https://developers.google.com/workspace/calendar/api/'],
  ['slack', 'Slack', 'Business channel ID', 'Scoped read token for the selected channel. Channel metadata only; no messages.', 'https://api.slack.com/apps'],
  ['hubspot', 'HubSpot CRM', 'Numeric business portal ID', 'Read-only private app/OAuth credential. Bounded aggregate deal sample without contacts.', 'https://developers.hubspot.com/'],
  ['sentry', 'Sentry', 'Organization/project slug', 'Project-read token. Checks project identity and metadata only.', 'https://sentry.io/settings/'],
  ['n8n', 'n8n Cloud', 'Cloud instance slug (without .app.n8n.cloud)', 'Workflow read API key. Reads up to 10 workflow statuses; never triggers workflows.', 'https://docs.n8n.io/api/'],
  ['brave-search', 'Brave Web Research', 'Fixed RootCause research topic', 'Search API key. Runs scoped AU vehicle diagnostics searches as untrusted data.', 'https://api.search.brave.com/'],
];

// ── State ────────────────────────────────────────────────────────────────────
let data = null;
let page = 'chat';
let activeThread = 'new';
let threadSearch = '';
let selectedSkill = '';
let slashConnection = null;
let chatExternalModel = '';
let pendingFiles = [];
let busy = false;
let threadLoading = false;
let setup = false;
let voiceEnabled = false;
let liveReply = '';
let liveStatus = '';
let drawerOpen = false;
let sidebarCollapsed = false;
let inspectorOpen = false;
let modelMenuOpen = false;
let settingsTab = 'general';
let pluginTab = 'all';
let pluginQuery = '';
let workTab = 'tasks';
let runnerTab = 'queue';
let knowledgeTab = 'library';
let awarenessTab = 'inbox';
let connQuery = '';
/** Last successful local pulse payload (never a skipped run — those are toast-only). */
let pulseResultView = null;
/** One-shot skip reason shown above the last successful detail, then cleared. */
let pulseSkipNote = null;
let missionsLoading = false;
let toastTimer;

// ── Utilities ────────────────────────────────────────────────────────────────
function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = String(message || '');
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 4800);
}

async function api(path, options = {}) {
  const res = await fetch('/api/' + path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-jarvis-request': '1', ...options.headers },
  });
  let payload;
  try { payload = await res.json(); } catch { throw Error('Connection interrupted. Please refresh.'); }
  if (!res.ok) {
    if (res.status === 401 && path !== 'login' && path !== 'setup') await session();
    throw Error(payload.error || 'Request failed.');
  }
  return payload;
}

const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) });
const patch = (p, b) => api(p, { method: 'PATCH', body: JSON.stringify(b) });
const del = p => api(p, { method: 'DELETE', body: '{}' });

const formatDate = s => {
  const d = new Date(s);
  if (isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Adelaide',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
};

const safeDate = x => (x ? formatDate(x) : 'Not recorded');

function assistantName() {
  return data?.personalization?.assistantName || 'JARVIS';
}

function ownerCallName() {
  return data?.personalization?.yourName || 'Jack';
}

function greeting() {
  const hour = Number(new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Adelaide',
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(new Date()));
  return `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${ownerCallName()}`;
}

function externalProviders() {
  return ['openai', 'anthropic'].map(id => {
    const row = (data?.integrations || []).find(x => x.id === id);
    return {
      id,
      label: id === 'openai' ? 'OpenAI' : 'Anthropic',
      connected: Boolean(row?.has_secret),
      model: row?.config?.model || (id === 'openai' ? 'gpt-5-mini' : 'claude-sonnet-4-5'),
    };
  });
}

function credentialCount() {
  return (data?.integrations || []).filter(x => x.has_secret).length;
}

function isVoiceToolEnabled() {
  return !(data?.registry?.disabledIds || []).includes('tool:voice');
}

function enabledSkills() {
  // Exclude gstack skills that need device/provider extras HQ cannot satisfy.
  return (data?.skills || []).filter(s => s.enabled !== false && !s.requires);
}

function iconSvg(id) {
  const paths = {
    chat: 'M4 5h16v11H9l-5 4z',
    tasks: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
    runner: 'M4 5h16v14H4z M8 9l3 3-3 3 M13 15h4',
    missions: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
    knowledge: 'M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2V5z M8 7h6 M8 11h6',
    skills: 'M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6L12 2z',
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    attention: 'M12 3a6 6 0 0 1 6 6c0 4-6 10-6 10S6 13 6 9a6 6 0 0 1 6-6z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    brain: 'M12 4v16 M7 5a4 4 0 0 0-3 6.5A4 4 0 0 0 8 19h4 M17 5a4 4 0 0 1 3 6.5A4 4 0 0 1 16 19h-4',
    code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M13.5 4l-3 16',
    finance: 'M4 3h16v18H4z M8 8h8 M8 12h2 M14 12h2 M8 16h2 M14 16h2',
    shield: 'M12 3l8 4v6c0 4.5-3.5 7.5-8 8.5-4.5-1-8-4-8-8.5V7l8-4z',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[id] || paths.chat}"/></svg>`;
}

// ── Routing & Drawer Sync ────────────────────────────────────────────────────
function routePage() {
  const path = location.pathname.replace(/\/$/, '');
  let id = 'chat';
  if (path === '' || path === '/' || path === '/chat' || path === '/dashboard') id = 'chat';
  else if (path.startsWith('/dashboard/')) id = path.slice(11);
  else if (location.hash.slice(1)) id = location.hash.slice(1);
  if (!PAGES.some(p => p[0] === id)) id = 'chat';
  applyCanonicalRoute(id);
  return page;
}

function applyCanonicalRoute(id) {
  if (id === 'approvals') { page = 'tasks'; workTab = 'approvals'; return; }
  if (id === 'activity') { page = 'tasks'; workTab = 'activity'; return; }
  if (id === 'brain') { page = 'runner'; runnerTab = 'brain'; return; }
  if (id === 'memory') { page = 'knowledge'; knowledgeTab = 'memory'; return; }
  if (id === 'models') { page = 'settings'; settingsTab = 'models'; return; }
  if (id === 'plugins') { page = 'settings'; settingsTab = 'connections'; return; }
  if (id === 'command' || id === 'more') { page = 'overview'; return; }
  if (id === 'capabilities') { page = 'attention'; awarenessTab = 'capabilities'; return; }
  if (id === 'attention') { page = 'attention'; awarenessTab = 'inbox'; return; }
  page = id;
}

function threadFromURL() {
  const id = new URLSearchParams(location.search).get('thread');
  return id === 'legacy' || /^[a-f0-9-]{36}$/.test(id || '') ? id : 'new';
}

function urlFor(targetId) {
  if (targetId === 'chat') return activeThread === 'new' ? '/chat' : '/chat?thread=' + encodeURIComponent(activeThread);
  if (targetId === 'tasks' && workTab === 'approvals') return '/dashboard/approvals';
  if (targetId === 'tasks' && workTab === 'activity') return '/dashboard/activity';
  if (targetId === 'runner' && runnerTab === 'brain') return '/dashboard/brain';
  if (targetId === 'knowledge' && knowledgeTab === 'memory') return '/dashboard/memory';
  if (targetId === 'settings' && settingsTab === 'models') return '/dashboard/models';
  if (targetId === 'settings' && settingsTab === 'connections') return '/dashboard/plugins';
  if (targetId === 'attention' && awarenessTab === 'capabilities') return '/dashboard/capabilities';
  return '/dashboard/' + targetId;
}

function navigate(id, { replace = false } = {}) {
  if (!PAGES.some(p => p[0] === id)) return;
  applyCanonicalRoute(id);
  closeDrawer();
  closeModelPopover();
  const nextUrl = urlFor(page);
  if (replace) history.replaceState({}, '', nextUrl);
  else history.pushState({}, '', nextUrl);
  render();
}

function syncDrawer() {
  const mobile = matchMedia('(max-width:760px)').matches;
  const shown = mobile ? drawerOpen : !sidebarCollapsed;
  const sidebar = $('#sidebar');
  if (sidebar) sidebar.inert = !shown;
  $('#drawer-toggle')?.setAttribute('aria-expanded', String(shown));
}

function closeDrawer() {
  drawerOpen = false;
  document.body.classList.remove('drawer-open');
  syncDrawer();
}

function toggleDrawer() {
  if (matchMedia('(max-width:760px)').matches) {
    drawerOpen = !drawerOpen;
    document.body.classList.toggle('drawer-open', drawerOpen);
    syncDrawer();
    if (drawerOpen) $('#desktop-nav button')?.focus();
  } else {
    sidebarCollapsed = !sidebarCollapsed;
    document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);
    syncDrawer();
  }
}

function closeModelPopover() {
  modelMenuOpen = false;
  const pop = $('#model-popover');
  if (pop) pop.hidden = true;
  $('#model-pill-btn')?.setAttribute('aria-expanded', 'false');
}

// ── Safe Markdown Renderer ───────────────────────────────────────────────────
function formatInline(raw) {
  let s = esc(raw);
  // Safe https:// markdown links [label](https://...)
  s = s.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,
    (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  // Inline code
  s = s.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
  // Bold & italic
  s = s.replace(/\*\*([^\n*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^\n*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return s;
}

function formatTextBlock(block) {
  const lines = block.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;
  let para = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push('<p>' + para.map(formatInline).join('\n') + '</p>');
    para = [];
  };
  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      closeLists();
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushPara();
      closeLists();
      out.push('<hr>');
      continue;
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      flushPara();
      closeLists();
      const level = Math.min(4, Math.max(2, h[1].length + 1));
      out.push(`<h${level}>${formatInline(h[2])}</h${level}>`);
      continue;
    }
    const bq = trimmed.match(/^>\s?(.*)$/);
    if (bq) {
      flushPara();
      closeLists();
      out.push(`<blockquote>${formatInline(bq[1])}</blockquote>`);
      continue;
    }
    const ul = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ul) {
      flushPara();
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${formatInline(ul[1])}</li>`);
      continue;
    }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      flushPara();
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${formatInline(ol[1])}</li>`);
      continue;
    }
    closeLists();
    para.push(line);
  }
  flushPara();
  closeLists();
  return out.join('');
}

function formatReply(value) {
  const src = String(value ?? '');
  const parts = src.split(/(```[\s\S]*?(?:```|$))/g);
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      const firstLine = part.match(/^```([a-zA-Z0-9_+-]*)\n?/);
      const lang = firstLine?.[1] || 'text';
      const code = part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
      return `<div class="code-block"><div class="code-block-head"><span>${esc(lang)}</span><button type="button" class="msg-action-btn" data-copy-code="1">Copy code</button></div><pre><code>${esc(code)}</code></pre></div>`;
    }
    return formatTextBlock(part);
  }).join('');
}

// ── Sidebar & Thread Grouping ────────────────────────────────────────────────
function threadBucket(iso) {
  const ts = Date.parse(iso || '');
  if (!Number.isFinite(ts)) return 'Older';
  const diffDays = (Date.now() - ts) / 86_400_000;
  if (diffDays < 1) return 'Today';
  if (diffDays < 2) return 'Yesterday';
  if (diffDays < 7) return 'Previous 7 days';
  return 'Older';
}

function renderThreadRow(t) {
  const active = activeThread === t.id && page === 'chat';
  return `<div class="thread-item ${active ? 'is-active' : ''}">` +
    `<button type="button" class="thread-open" data-thread="${esc(t.id)}" title="${esc(t.title)}" ${active ? 'aria-current="page"' : ''}>${t.pinned ? '★ ' : ''}${esc(t.title)}</button>` +
    `<div class="thread-actions">` +
      `<button type="button" class="thread-act-btn" data-pin-thread="${esc(t.id)}" data-pin-next="${t.pinned ? '0' : '1'}" aria-label="${t.pinned ? 'Unpin' : 'Pin'} chat" title="${t.pinned ? 'Unpin' : 'Pin'}">${t.pinned ? '★' : '☆'}</button>` +
      `<button type="button" class="thread-act-btn" data-rename-thread="${esc(t.id)}" aria-label="Rename chat" title="Rename">✎</button>` +
      `<button type="button" class="thread-act-btn danger" data-trash-thread="${esc(t.id)}" aria-label="Move chat to Trash" title="Move to Trash">×</button>` +
    `</div>` +
  `</div>`;
}

function historyRowsHTML() {
  const q = threadSearch.trim().toLowerCase();
  const list = (data?.threads || []).filter(t => !q || String(t.title || '').toLowerCase().includes(q));
  const trashed = (data?.trashed || []).filter(t => !q || String(t.title || '').toLowerCase().includes(q));

  const pinned = list.filter(t => t.pinned);
  const regular = list.filter(t => !t.pinned);
  const order = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];
  const groups = new Map(order.map(k => [k, []]));
  for (const t of regular) groups.get(threadBucket(t.updated_at)).push(t);

  let html = '';
  if (pinned.length) {
    html += `<span class="thread-group-label">Pinned</span>` + pinned.map(renderThreadRow).join('');
  }
  html += order.filter(k => groups.get(k).length).map(label =>
    `<span class="thread-group-label">${label}</span>` + groups.get(label).map(renderThreadRow).join('')
  ).join('');

  if (!html) {
    html = `<p class="sidebar-empty">${q ? 'No matching chats.' : 'Your conversations will appear here.'}</p>`;
  }

  if (trashed.length) {
    html += `<details class="trash-details"><summary>Trash (${trashed.length})</summary>` +
      trashed.map(t =>
        `<div class="thread-item"><span class="thread-open muted" title="${esc(t.title)}">${esc(t.title)}</span>` +
        `<button type="button" class="btn ghost sm" data-restore-thread="${esc(t.id)}">Restore</button></div>`
      ).join('') +
      `</details>`;
  }
  return html;
}

function renderSidebar() {
  const openTasks = (data?.tasks || []).filter(t => t.status !== 'done').length;
  const pendingApprovals = (data?.approvals || []).filter(a => a.status === 'pending').length;
  const workBadge = openTasks + pendingApprovals;
  const activeJobs = (data?.runner?.jobs || []).filter(j => ['queued', 'running'].includes(j.status)).length;
  const attentionCount = attentionBadgeCount(buildAttentionItems({
    approvals: data?.approvals || [],
    upgradeProposals: data?.upgradeProposals || [],
    tasks: data?.tasks || [],
    runner: data?.runner || {},
    brain: data?.brain || {},
    mutedIds: data?.attentionMutedIds || [],
  }));

  const navBtn = (id, label, icon, count = 0, warn = false) =>
    `<button type="button" class="nav-item ${page === id ? 'is-active' : ''}" data-page="${id}" ${page === id ? 'aria-current="page"' : ''}>` +
      `<span class="nav-icon">${iconSvg(icon)}</span>` +
      `<span>${esc(label)}</span>` +
      (count > 0 ? `<span class="nav-count ${warn ? 'warn' : ''}">${count}</span>` : '') +
    `</button>`;

  const navEl = $('#desktop-nav');
  if (!navEl) return;
  navEl.innerHTML =
    `<div class="nav-section">` +
      `<span class="nav-section-label">Workspace</span>` +
      navBtn('attention', 'Awareness', 'attention', attentionCount, attentionCount > 0) +
      navBtn('tasks', 'Tasks & Approvals', 'tasks', workBadge, pendingApprovals > 0) +
      navBtn('runner', 'Code Runner', 'runner', activeJobs, activeJobs > 0) +
      navBtn('missions', 'Missions', 'missions') +
      navBtn('knowledge', 'Knowledge', 'knowledge') +
      navBtn('skills', 'Skills & Plugins', 'skills') +
      navBtn('overview', 'Overview', 'overview') +
    `</div>` +
    `<div class="nav-section">` +
      `<span class="nav-section-label">Recent chats</span>` +
      `<div id="thread-list">${historyRowsHTML()}</div>` +
    `</div>`;
}

// ── Topbar & Model Switcher ──────────────────────────────────────────────────
function renderTopbar() {
  const models = data?.models?.length ? data.models : [{ id: data?.model || 'kimi-k2.7-code', label: 'Kimi K2.7 Code', note: 'Default coding model.' }];
  const active = models.find(m => m.id === data?.model) || models[0];
  const ext = externalProviders();
  const activeExt = chatExternalModel ? ext.find(x => x.id === chatExternalModel && x.connected) : null;
  if (chatExternalModel && !activeExt) chatExternalModel = '';
  const label = activeExt ? `${activeExt.label} · ${activeExt.model}` : (active?.label || data?.model || 'Kimi K2.7 Code');

  const pillLabel = $('#model-pill-label');
  if (pillLabel) pillLabel.textContent = label;
  const dot = $('#model-dot');
  if (dot) dot.className = 'status-dot ' + (activeExt || data?.ai ? 'ok' : 'warn');

  const pageTitle = page === 'chat'
    ? (activeThread === 'legacy' ? 'Previous conversation' : data?.threads?.find(t => t.id === activeThread)?.title || 'New chat')
    : (PAGES.find(p => p[0] === page)?.[1] || 'Workstation');
  const titleEl = $('#page-name');
  if (titleEl) titleEl.textContent = pageTitle;

  const connLabel = $('#connection-label');
  const connBadge = $('#connection-badge');
  if (connLabel) connLabel.textContent = data ? 'Signed in' : 'Offline';
  if (connBadge) connBadge.className = 'connection-badge' + (data ? '' : ' is-offline');

  const ownerSub = $('#sidebar-owner-sub');
  if (ownerSub && data?.owner) ownerSub.textContent = data.owner;

  const inspBtn = $('#inspector-toggle');
  if (inspBtn) {
    inspBtn.hidden = page !== 'chat';
    inspBtn.classList.toggle('is-active', inspectorOpen && page === 'chat');
    inspBtn.setAttribute('aria-expanded', String(inspectorOpen && page === 'chat'));
  }

  const pop = $('#model-popover');
  if (pop) {
    const extItems = ext.filter(x => x.connected).map(x =>
      `<button type="button" role="menuitemradio" aria-checked="${chatExternalModel === x.id}" class="popover-item ${chatExternalModel === x.id ? 'is-selected' : ''}" data-external-model="${esc(x.id)}">` +
        `<span class="popover-item-top"><span>${esc(x.label)} · ${esc(x.model)}</span>${chatExternalModel === x.id ? '<span class="badge accent">Text only</span>' : '<span class="badge">Opt-in</span>'}</span>` +
        `<small>Single-turn text chat only (no repo/tools/connectors).</small>` +
      `</button>`
    ).join('');
    pop.innerHTML =
      `<div class="popover-head"><strong>Ollama Cloud (Workspace)</strong><span>${data?.ai ? 'Key connected' : 'Fallback only'}</span></div>` +
      models.map(m =>
        `<button type="button" role="menuitemradio" aria-checked="${!chatExternalModel && m.id === active.id}" class="popover-item ${!chatExternalModel && m.id === active.id ? 'is-selected' : ''}" data-quick-model="${esc(m.id)}" ${data?.ai ? '' : 'disabled'}>` +
          `<span class="popover-item-top"><span>${esc(m.label)}</span>${!chatExternalModel && m.id === active.id ? '<span class="badge accent">Active</span>' : ''}</span>` +
          `<small>${esc(m.note || m.id)}</small>` +
        `</button>`
      ).join('') +
      (extItems ? `<div class="popover-head"><strong>External Text Providers</strong><span>Opt-in</span></div>${extItems}` : '') +
      `<div class="popover-foot"><button type="button" class="btn ghost sm full" data-page="settings" data-open-settings-tab="models">Manage API keys &amp; models →</button></div>`;
  }
}

// ── Inline Chat Work & Agent Progress Cards ──────────────────────────────────
function editPreviewText(e) {
  if (e.delete) return 'DELETE FILE';
  if (e.create) return 'CREATE FILE:\n' + (e.replace || '');
  return 'FIND:\n' + (e.find || '') + '\n\nREPLACE:\n' + (e.replace || '');
}

function chatWorkHTML() {
  const records = data?.chatWork || [];
  if (!records.length) return '<div id="chat-work" class="inline-work-stack" aria-live="polite"></div>';
  const labels = {
    queued: 'Queued',
    running: 'Running',
    pending: 'Approval needed',
    rejected: 'Rejected',
    passed: 'Checks passed',
    published: 'Published for review',
    failed: 'Failed',
    needs_input: 'Needs your input',
  };
  const tone = s => (s === 'passed' || s === 'published' ? 'ok' : s === 'failed' ? 'danger' : s === 'pending' || s === 'needs_input' ? 'warn' : '');

  return '<div id="chat-work" class="inline-work-stack" aria-live="polite">' + records.map(x => {
    const safeRun = /^https:\/\/github\.com\/Rootcause-OBD\/OBD2-SOFTWARE\/actions\/runs\/\d+$/.test(x.runUrl || '');
    const safePR = /^https:\/\/github\.com\/Rootcause-OBD\/OBD2-SOFTWARE\/pull\/\d+$/.test(x.prUrl || '');
    const edits = Array.isArray(x.edits) && x.edits.length
      ? `<details class="ws-details"><summary>Review exact edits (${x.edits.length})</summary><div class="ws-stack">` +
        x.edits.map(e => `<div><p class="card-meta"><strong>${esc(e.path)}</strong></p><pre class="output-pre">${esc(editPreviewText(e))}</pre></div>`).join('') +
        `</div></details>`
      : '';
    const decisions = x.status === 'pending' && edits
      ? `<div class="card-foot">` +
        (x.workstation
          ? (x.laptopPassed
            ? `<span class="badge ok">Laptop checks passed ✓</span>`
            : `<button type="button" class="btn secondary sm" data-work-verify="${esc(x.id)}">Run laptop checks</button>`)
          : '') +
        `<button type="button" class="btn primary sm" data-upgrade-decision="approve" data-id="${esc(x.id)}" ${data.upgrade?.paused || (x.workstation && !x.laptopPassed) ? 'disabled' : ''}>Approve &amp; queue</button>` +
        `<button type="button" class="btn secondary sm" data-upgrade-decision="reject" data-id="${esc(x.id)}">Reject</button></div>`
      : '';
    const info = x.summary || ({
      queued: 'Waiting for the GitHub Actions runner.',
      running: 'The runner is executing this job.',
      pending: 'Review the exact edits below before approving.',
    }[x.status] || '');
    const checks = x.checks?.length
      ? `<details class="ws-details"><summary>Check results (${x.checks.length})</summary><ul>` +
        x.checks.map(c => `<li>${esc(c.name)} · <strong>${esc(c.status)}</strong></li>`).join('') + `</ul></details>`
      : '';
    return `<article class="card"><div class="card-top"><strong class="card-title">${esc(x.title)}</strong><span class="badge ${tone(x.status)}">${esc(labels[x.status] || x.status)}</span></div>` +
      (x.revision ? `<p class="card-meta">Pinned revision <code class="inline-code">${esc(x.revision.slice(0, 12))}</code></p>` : '') +
      (info ? `<p class="card-desc">${esc(info)}</p>` : '') +
      edits + decisions + checks +
      (safePR || safeRun
        ? `<div class="card-foot">${safePR ? `<a class="btn primary sm" href="${esc(x.prUrl)}" target="_blank" rel="noopener noreferrer">Review PR ↗</a>` : ''}${safeRun ? `<a class="btn secondary sm" href="${esc(x.runUrl)}" target="_blank" rel="noopener noreferrer">Actions run ↗</a>` : ''}</div>`
        : '') +
      `</article>`;
  }).join('') + '</div>';
}

function agentProgressHTML() {
  const run = data?.gstack?.runs?.[0];
  if (!run) return '<div id="agent-progress"></div>';
  const tone = run.status === 'passed' || run.status === 'published' ? 'ok' : run.status === 'failed' ? 'danger' : 'warn';
  return `<article class="card" id="agent-progress" aria-live="polite"><div class="card-top"><strong class="card-title">Workflow · /${esc(run.skill)}</strong><span class="badge ${tone}">${esc(run.status)}</span></div>` +
    ((run.plan || []).length
      ? `<ol class="mission-steps">${run.plan.map(s => `<li class="mission-step">${esc(s.step)} <span class="badge">${esc(s.status.replace('_', ' '))}</span></li>`).join('')}</ol>`
      : `<p class="card-meta">${['queued', 'running'].includes(run.status) ? 'Waiting for verified runner progress…' : 'See the report in chat for verified results.'}</p>`) +
    `</article>`;
}

// ── Chat Workstation Canvas ──────────────────────────────────────────────────
function messagesHTML() {
  const canSpeak = isVoiceToolEnabled() && !!window.speechSynthesis;
  const label = assistantName();
  const mark = label.slice(0, 1).toUpperCase() || 'J';
  return (data?.messages || []).map((m, i) => {
    if (m.role === 'user') {
      return `<article class="message user"><div class="message-body">${esc(m.content)}</div></article>`;
    }
    const canBranch = Boolean(m.id && activeThread !== 'new' && !String(m.content || '').includes('no reply was completed'));
    return `<article class="message assistant">` +
      `<span class="message-avatar" aria-hidden="true">${esc(mark)}</span>` +
      `<div class="message-body">` +
        `<div class="message-head"><span>${esc(label)}</span>${m.created_at ? `<small>${esc(formatDate(m.created_at))}</small>` : ''}</div>` +
        `<div class="message-prose">${formatReply(m.content)}</div>` +
        `<div class="message-actions">` +
          `<button type="button" class="msg-action-btn" data-copy-reply="${i}">Copy</button>` +
          (canBranch ? `<button type="button" class="msg-action-btn" data-branch-reply="${esc(m.id)}">Branch</button>` : '') +
          (canSpeak ? `<button type="button" class="msg-action-btn" data-speak-reply="${i}">Read aloud</button>` : '') +
        `</div>` +
      `</div></article>`;
  }).join('');
}

function liveReplyHTML() {
  if (!liveReply) {
    return `<div class="thinking-row" role="status"><span class="pulse-dot" aria-hidden="true"></span><span>${esc(liveStatus || 'JARVIS is thinking…')}</span></div>`;
  }
  return `<article class="message assistant" id="live-reply" aria-busy="true">` +
    `<span class="message-avatar" aria-hidden="true">J</span>` +
    `<div class="message-body">` +
      `<div class="message-head"><span>JARVIS</span>${liveStatus ? `<small>${esc(liveStatus)}</small>` : ''}</div>` +
      `<div class="message-prose">${formatReply(liveReply)}</div>` +
    `</div></article>`;
}

function composerChipsHTML() {
  const chips = [];
  if (chatExternalModel) {
    const ext = externalProviders().find(x => x.id === chatExternalModel);
    if (ext) {
      chips.push(`<span class="chip accent"><span>Text-only external: ${esc(ext.label)} (${esc(ext.model)})</span><button type="button" data-clear-external="1" aria-label="Switch back to JARVIS model">×</button></span>`);
    }
  }
  if (selectedSkill) {
    const sk = enabledSkills().find(s => s.id === selectedSkill);
    if (sk) {
      chips.push(`<span class="chip accent"><span>Skill: ${esc(sk.origin === 'gstack' ? '/' + sk.command : sk.title)}</span><button type="button" data-clear-skill="1" aria-label="Clear skill">×</button></span>`);
    }
  }
  if (slashConnection) {
    chips.push(`<span class="chip accent"><span>Connector: ${esc(slashConnection)}</span><button type="button" data-clear-conn="1" aria-label="Clear connector">×</button></span>`);
  }
  pendingFiles.forEach((f, idx) => {
    const kb = Math.max(1, Math.round(f.size / 1024));
    chips.push(`<span class="chip"><span>📎 ${esc(f.name)} (${kb} KB)</span><button type="button" data-remove-file="${idx}" aria-label="Remove ${esc(f.name)}">×</button></span>`);
  });
  return chips.join('');
}

function groupedSkillOptionsHTML() {
  const skills = enabledSkills();
  const gstack = skills.filter(s => s.origin === 'gstack');
  const playbooks = skills.filter(s => s.origin === 'playbook');
  const custom = skills.filter(s => s.origin === 'custom');
  const opt = s => `<option value="${esc(s.id)}" ${selectedSkill === s.id ? 'selected' : ''}>${esc(s.origin === 'gstack' ? '/' + s.command + ' — ' + s.title : s.title)}</option>`;
  return `<option value="">General assistant</option>` +
    (custom.length ? `<optgroup label="Custom skills">${custom.map(opt).join('')}</optgroup>` : '') +
    (playbooks.length ? `<optgroup label="RootCause playbooks">${playbooks.map(opt).join('')}</optgroup>` : '') +
    (gstack.length ? `<optgroup label="gstack workflows">${gstack.map(opt).join('')}</optgroup>` : '');
}

function autoResizeTextarea(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(180, Math.max(44, el.scrollHeight)) + 'px';
}

function renderChat(v) {
  v.className = 'canvas is-chat';
  const empty = !(data?.messages || []).length && !busy;
  const mode = data?.upgrade?.mode || 'manual';
  const modeLabel = data?.upgrade?.paused ? 'Execution paused' : mode === 'autonomous' ? 'Full project access' : mode === 'semi' ? 'Semi-autonomous' : 'Manual approval';
  const voiceOn = isVoiceToolEnabled();

  const welcomeHTML =
    `<div class="chat-welcome">` +
      `<div class="welcome-badge"><span class="status-dot ${data?.ai ? 'ok' : 'warn'}"></span><span>Rootcause-OBD/OBD2-SOFTWARE · ${esc(modeLabel)}</span></div>` +
      `<h1>${esc(greeting())}.</h1>` +
      `<p>Ask about RootCause code, run checks, launch a <code class="inline-code">/gstack</code> workflow, or plan operations.</p>` +
      `<div class="starter-grid">` +
        `<button type="button" class="starter-card" data-prompt="Give me a concise daily business briefing using verified workspace context and any connected read-only business connectors (Stripe test, Resend, etc.). Say which connectors are disconnected.">${iconSvg('overview')}<div><strong>Daily briefing</strong><small>Tasks, approvals, repo activity, and connected SaaS samples.</small></div></button>` +
        `<button type="button" class="starter-card" data-prompt="Review RootCause subscription tiers across web and Android using actual repository evidence.">${iconSvg('code')}<div><strong>Review source code</strong><small>Inspect pinned repository files with exact citations.</small></div></button>` +
        `<button type="button" class="starter-card" data-slash-fill="/review ">${iconSvg('runner')}<div><strong>Run /review workflow</strong><small>Launch an executable gstack code review in CI.</small></div></button>` +
        `<button type="button" class="starter-card" data-page="skills">${iconSvg('skills')}<div><strong>Browse Skills &amp; Plugins</strong><small>Search 106+ skills, core tools, and 18 connectors.</small></div></button>` +
      `</div>` +
    `</div>`;

  v.innerHTML =
    `<div class="chat-log ${empty ? 'is-empty' : ''}" id="chat-log" role="log" aria-label="Conversation">` +
      (empty ? welcomeHTML : messagesHTML()) +
      agentProgressHTML() +
      chatWorkHTML() +
      (busy ? liveReplyHTML() : '') +
    `</div>` +
    `<div class="composer-dock">` +
      `<form id="chat-form">` +
        `<div class="composer-shell">` +
          `<div id="slash-menu" class="slash-menu" hidden></div>` +
          `<div id="composer-chips" class="composer-chips">${composerChipsHTML()}</div>` +
          `<textarea id="chat-input" aria-label="Message JARVIS" rows="1" maxlength="4000" placeholder="Message JARVIS, or type / for tools and skills…" required></textarea>` +
          `<input id="chat-files" type="file" multiple accept=".txt,.md,.csv,.json,.xml,.log,.yaml,.yml,.js,.mjs,.cjs,.jsx,.ts,.tsx,.py,.rs,.go,.html,.css,.sql,.toml,.java,.kt,.c,.cpp,.h,.sh,.ini,.cfg" class="sr-only" aria-label="Attach local files">` +
          `<div class="composer-bar">` +
            `<div class="composer-left">` +
              `<label for="chat-files" class="icon-btn sm" aria-label="Attach local files" title="Attach up to 3 text/code files (24 KB total)">` +
                `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a5 5 0 0 1-7.07-7.07l9.19-9.19a3.5 3.5 0 0 1 4.95 4.95L9.64 18.66a1.5 1.5 0 0 1-2.12-2.12l8.49-8.49"/></svg>` +
              `</label>` +
              `<button type="button" id="slash-trigger" class="icon-btn sm" aria-label="Open slash commands" title="Tools &amp; skills (/)">/</button>` +
              `<select id="chat-skill" class="skill-select" aria-label="Active skill">${groupedSkillOptionsHTML()}</select>` +
            `</div>` +
            `<div class="composer-right">` +
              (voiceOn
                ? `<button type="button" id="voice-input" class="icon-btn sm" aria-label="Voice dictation" title="Dictate message"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg></button>`
                : '') +
              `<button type="submit" class="send-btn" id="send" aria-label="Send message" ${busy ? 'disabled' : ''}>${busy ? '…' : '↑'}</button>` +
            `</div>` +
          `</div>` +
        `</div>` +
        `<p class="composer-disclaimer">JARVIS can make mistakes. Verify critical changes; external actions remain owner-controlled.</p>` +
      `</form>` +
    `</div>`;

  const input = $('#chat-input');
  if (input) {
    attachSlashMenu({
      input,
      menu: $('#slash-menu'),
      trigger: $('#slash-trigger'),
      getEntries: () => menuEntries(data.skills, data.integrations, data.registry?.disabledIds || []),
      onSelect: entry => {
        slashConnection = null;
        if (entry.runnable === false) {
          selectedSkill = '';
          const sel = $('#chat-skill');
          if (sel) sel.value = '';
          toast(entry.requires
            ? `“${entry.title}” needs: ${entry.requires}. Not available in this HQ workspace.`
            : `“${entry.title}” is not available to run here.`);
          const chips = $('#composer-chips');
          if (chips) chips.innerHTML = composerChipsHTML();
          return;
        }
        if (entry.kind === 'skill') {
          selectedSkill = entry.skill;
          const sel = $('#chat-skill');
          if (sel) sel.value = entry.skill;
        } else if (entry.kind === 'workspace') {
          navigate(entry.page);
          return;
        } else if (entry.kind === 'connection') {
          slashConnection = entry.connection;
        }
        const chips = $('#composer-chips');
        if (chips) chips.innerHTML = composerChipsHTML();
      },
    });
    input.addEventListener('input', () => autoResizeTextarea(input));
  }

  if (!empty) {
    const log = $('#chat-log');
    if (log) log.scrollTop = log.scrollHeight;
  }
}

// ── Collapsible Right Context Inspector (Chat view) ──────────────────────────
function renderInspector() {
  const el = $('#inspector');
  if (!el) return;
  const show = page === 'chat' && inspectorOpen && !!data;
  el.hidden = !show;
  if (!show) return;

  const r = data.runner || {};
  const b = data.brain || {};
  const u = data.upgrade || {};
  const modeText = u.paused ? 'Paused' : u.mode === 'autonomous' ? 'Full project access' : u.mode === 'semi' ? 'Semi-autonomous' : 'Manual';
  const openTasks = (data.tasks || []).filter(t => t.status !== 'done').slice(0, 5);
  const pendingCount = (data.approvals || []).filter(a => a.status === 'pending').length;

  el.innerHTML =
    `<div class="inspector-head"><h2>Workspace Context</h2><button type="button" class="icon-btn sm" id="inspector-close" aria-label="Close inspector">×</button></div>` +
    `<section class="inspector-block">` +
      `<h3>System Status</h3>` +
      `<div class="kv-row"><span>Execution mode</span><strong>${esc(modeText)}</strong></div>` +
      `<div class="kv-row"><span>Model provider</span><strong>${data.ai ? 'Ollama Cloud' : 'Workers AI fallback'}</strong></div>` +
      `<div class="kv-row"><span>Code runner</span><strong>${r.connected ? 'Connected' : r.enabled ? 'Queue ready' : 'Paused'}</strong></div>` +
      `<div class="kv-row"><span>Autonomous brain</span><strong>${b.running ? 'Running' : b.enabled ? 'Scheduled' : 'Paused'}</strong></div>` +
      `<div class="kv-row"><span>Connected keys</span><strong>${credentialCount()} / 18</strong></div>` +
      `<div class="kv-row"><span>Manual turns today</span><strong>${Number(data.aiUsed || 0)}</strong></div>` +
    `</section>` +
    `<section class="inspector-block">` +
      `<h3>Open Tasks (${openTasks.length})</h3>` +
      (openTasks.length
        ? openTasks.map(t => `<div class="inspector-task"><span class="badge ${t.priority === 'high' ? 'warn' : ''}">${esc(t.priority)}</span><span>${esc(t.title)}</span></div>`).join('')
        : `<p class="card-meta">No open tasks.</p>`) +
      `<div class="card-foot"><button type="button" class="btn secondary sm" data-page="tasks">Manage tasks</button>${pendingCount ? `<button type="button" class="btn secondary sm" data-page="approvals">${pendingCount} approvals</button>` : ''}</div>` +
    `</section>` +
    `<section class="inspector-block">` +
      `<h3>Quick Navigation</h3>` +
      `<div class="btn-row">` +
        `<button type="button" class="btn secondary sm" data-page="runner">Code Runner</button>` +
        `<button type="button" class="btn secondary sm" data-page="missions">Missions</button>` +
        `<button type="button" class="btn secondary sm" data-page="skills">Skills &amp; Plugins</button>` +
        `<button type="button" class="btn secondary sm" data-page="settings">Settings</button>` +
      `</div>` +
    `</section>`;
}

// ── Consolidated Workstation Views ───────────────────────────────────────────
function renderTasksHub(v) {
  const openCount = (data.tasks || []).filter(t => t.status !== 'done').length;
  const pendingCount = (data.approvals || []).filter(a => a.status === 'pending').length;

  const tabs =
    `<div class="pill-tabs" role="tablist" aria-label="Work sections">` +
      `<button type="button" role="tab" aria-selected="${workTab === 'tasks'}" class="pill-tab ${workTab === 'tasks' ? 'is-active' : ''}" data-work-tab="tasks">Tasks (${openCount})</button>` +
      `<button type="button" role="tab" aria-selected="${workTab === 'approvals'}" class="pill-tab ${workTab === 'approvals' ? 'is-active' : ''}" data-work-tab="approvals">Approvals (${pendingCount})</button>` +
      `<button type="button" role="tab" aria-selected="${workTab === 'activity'}" class="pill-tab ${workTab === 'activity' ? 'is-active' : ''}" data-work-tab="activity">Activity Log</button>` +
    `</div>`;

  let body = '';
  if (workTab === 'tasks') {
    body =
      `<form id="task-form" class="form-inline">` +
        `<input name="title" type="text" required maxlength="250" aria-label="New task" placeholder="Add a task for RootCause…">` +
        `<select name="priority" aria-label="Priority"><option value="normal">Normal</option><option value="high">High priority</option></select>` +
        `<button class="btn primary" type="submit">Add task</button>` +
      `</form>` +
      `<div class="ws-stack">` +
        (data.tasks.length
          ? data.tasks.map(t =>
            `<div class="task-row ${esc(t.status)}">` +
              `<span class="badge ${t.priority === 'high' ? 'warn' : ''}">${esc(t.priority)}</span>` +
              `<span class="task-title">${esc(t.title)}</span>` +
              `<select data-task="${esc(t.id)}" aria-label="Status for ${esc(t.title)}">` +
                [['open', 'To do'], ['doing', 'In progress'], ['done', 'Done']].map(([id, lbl]) =>
                  `<option value="${id}" ${t.status === id ? 'selected' : ''}>${lbl}</option>`
                ).join('') +
              `</select>` +
            `</div>`
          ).join('')
          : `<div class="empty-state"><strong>Clear runway</strong><p>Add a task above to track your next move.</p></div>`) +
      `</div>`;
  } else if (workTab === 'approvals') {
    body =
      `<div class="callout">Approving a proposal records your owner decision. Proposals never send emails, spend money, or deploy code automatically.</div>` +
      `<article class="card"><h3 class="card-title">Create review proposal</h3>` +
        `<form id="proposal-form" class="ws-stack">` +
          `<label class="field"><span>Title</span><input name="title" type="text" maxlength="200" required placeholder="e.g. Review next week's launch checklist"></label>` +
          `<label class="field"><span>Details</span><textarea name="content" rows="3" maxlength="8000" required placeholder="What is proposed, why, and what needs reviewing?"></textarea></label>` +
          `<div class="card-foot"><button class="btn primary" type="submit">Create proposal</button></div>` +
        `</form></article>` +
      `<div class="ws-stack">` +
        (data.approvals.length
          ? data.approvals.map(a =>
            `<article class="card">` +
              `<div class="card-top"><h3 class="card-title">${esc(a.title)}</h3><span class="badge ${a.status === 'approved' ? 'ok' : a.status === 'rejected' ? 'danger' : 'warn'}">${esc(a.status)}</span></div>` +
              `<p class="card-desc">${esc(a.content)}</p>` +
              (a.status === 'pending'
                ? `<div class="card-foot"><button type="button" class="btn primary sm" data-decision="approved" data-id="${esc(a.id)}">Approve</button><button type="button" class="btn secondary sm" data-decision="rejected" data-id="${esc(a.id)}">Reject</button></div>`
                : '') +
            `</article>`
          ).join('')
          : `<div class="empty-state"><strong>No proposals yet</strong><p>Draft proposals from you or the autonomous brain appear here for sign-off.</p></div>`) +
      `</div>`;
  } else {
    body =
      `<article class="card">` +
        (data.activity.length
          ? data.activity.map(a => `<div class="activity-item"><div><span class="badge">${esc(a.kind)}</span> <span>${esc(a.detail)}</span></div><time>${esc(formatDate(a.created_at))}</time></div>`).join('')
          : `<div class="empty-state"><strong>No activity recorded yet</strong><p>Workspace actions, runs, and settings changes are audited here.</p></div>`) +
      `</article>`;
  }

  v.innerHTML = `<div class="ws-page"><div class="ws-head"><div><h1>Tasks &amp; Approvals</h1><p class="ws-sub">Track operational work, owner sign-offs, and workspace audit events.</p></div></div><div class="ws-body">${tabs}${body}</div></div>`;
}

function renderRunnerHub(v) {
  const draft = $('#runner-code-form textarea')?.value || '';
  const selected = $('#runner-profile')?.value || 'smoke';
  const r = data.runner || { jobs: [] };
  const b = data.brain || { repo: 'Rootcause-OBD/OBD2-SOFTWARE', runs: [] };
  const ex = data.settings?.execution || { limitsEnabled: true, maxConcurrentJobs: 3, maxDailyCodeJobs: 8 };

  const tabs =
    `<div class="pill-tabs" role="tablist" aria-label="Runner and Brain sections">` +
      `<button type="button" role="tab" aria-selected="${runnerTab === 'queue'}" class="pill-tab ${runnerTab === 'queue' ? 'is-active' : ''}" data-runner-tab="queue">Code Runner Queue</button>` +
      `<button type="button" role="tab" aria-selected="${runnerTab === 'brain'}" class="pill-tab ${runnerTab === 'brain' ? 'is-active' : ''}" data-runner-tab="brain">Autonomous Brain</button>` +
    `</div>`;

  let body = '';
  if (runnerTab === 'queue') {
    const limitNote = ex.limitsEnabled
      ? `Active guardrails: up to ${ex.maxConcurrentJobs} active/queued jobs and ${ex.maxDailyCodeJobs} code jobs/day.`
      : 'Queue rate limits are currently turned off in Settings.';
    body =
      `<article class="card">` +
        `<div class="card-top"><h3 class="card-title">${r.enabled ? 'Runner queue enabled' : 'Runner queue paused'}</h3>` +
        `<span class="badge ${r.connected ? 'ok' : 'warn'}">${r.connected ? 'Workflow connected' : r.last_seen ? 'Waiting for heartbeat' : 'Awaiting first heartbeat'}</span></div>` +
        `<p class="card-desc">GitHub Actions polls about every 5 minutes (or wakes immediately when a GitHub token is saved). ${r.last_seen ? 'Last contact: ' + esc(formatDate(r.last_seen)) + '.' : 'You can queue work now even while waiting for the first heartbeat.'}</p>` +
        `<p class="card-meta">${esc(limitNote)}</p>` +
        `<div class="card-foot">` +
          `<a class="btn secondary sm" href="${REPO_URL}/actions/workflows/jarvis-code-runner.yml" target="_blank" rel="noopener noreferrer">Open GitHub Actions ↗</a>` +
          `<button type="button" class="btn secondary sm" data-runner="${r.enabled ? 'pause' : 'enable'}">${r.enabled ? 'Pause queue' : 'Enable queue'}</button>` +
          `<button type="button" class="btn ghost sm" data-runner="refresh">Refresh</button>` +
        `</div>` +
      `</article>` +
      `<div class="card-grid">` +
        `<article class="card"><h3 class="card-title">Request a code change</h3>` +
          `<p class="card-meta">Specify the file or module and desired behavior. JARVIS opens pinned source and prepares exact edits.</p>` +
          `<form id="runner-code-form" class="ws-stack">` +
            `<textarea name="message" rows="3" maxlength="4000" required placeholder="Fix the error in apps/web/… so that …"></textarea>` +
            `<div class="card-foot"><button class="btn primary sm" type="submit" ${!r.enabled || busy ? 'disabled' : ''}>Prepare &amp; queue change</button></div>` +
          `</form></article>` +
        `<article class="card"><h3 class="card-title">Run repository checks</h3>` +
          `<p class="card-meta">Run test profiles cleanly against <code class="inline-code">main</code> without modifying source files.</p>` +
          `<div class="ws-stack">` +
            `<select id="runner-profile" aria-label="Check profile">` +
              `<option value="smoke">Runner self-check (smoke)</option>` +
              `<option value="agent">JARVIS test suite (agent)</option>` +
              `<option value="docs">Documentation checks (docs)</option>` +
              `<option value="web">Web: types, tests &amp; build</option>` +
              `<option value="mobile">Mobile: types, tests &amp; bundle</option>` +
              `<option value="api">Backend: database &amp; Python tests</option>` +
              `<option value="rust">Rust: workspace tests</option>` +
              `<option value="full">Full: lint, tests &amp; build</option>` +
            `</select>` +
            `<div class="card-foot"><button type="button" class="btn secondary sm" data-runner="check" ${r.enabled ? '' : 'disabled'}>Queue checks</button></div>` +
          `</div></article>` +
      `</div>` +
      `<section class="ws-section"><div class="ws-section-head"><h3>Recent Jobs (${(r.jobs || []).length})</h3></div>` +
        ((r.jobs || []).length
          ? `<div class="ws-stack">` + r.jobs.map(j =>
            `<article class="card">` +
              `<div class="card-top"><strong class="card-title">${esc(j.title)}</strong><span class="badge ${j.status === 'passed' || j.status === 'published' ? 'ok' : j.status === 'failed' ? 'danger' : 'warn'}">${esc(j.status)}</span></div>` +
              `<p class="card-meta">${esc(j.profile)} · <code class="inline-code">${esc(String(j.base_sha || '').slice(0, 12))}</code> · ${esc(formatDate(j.created_at))}</p>` +
              `<p class="card-desc">${esc(j.summary || 'Waiting for runner to claim this job.')}</p>` +
              (j.checks?.length ? `<pre class="output-pre">${j.checks.map(c => esc((c.exit_code === 0 ? 'PASS' : 'FAIL') + ' · ' + c.name)).join('\n')}</pre>` : '') +
              `<div class="card-foot">` +
                (j.run_url ? `<a class="btn secondary sm" href="${esc(j.run_url)}" target="_blank" rel="noopener noreferrer">Actions log ↗</a>` : '') +
                (j.pr_url ? `<a class="btn primary sm" href="${esc(j.pr_url)}" target="_blank" rel="noopener noreferrer">Review PR ↗</a>`
                  : j.branch ? `<a class="btn secondary sm" href="${REPO_URL}/tree/${esc(j.branch)}" target="_blank" rel="noopener noreferrer">Review branch ↗</a>` : '') +
                (j.status === 'queued' ? `<button type="button" class="btn ghost sm" data-runner="cancel" data-id="${esc(j.id)}">Cancel job</button>` : '') +
              `</div></article>`
          ).join('') + `</div>`
          : `<div class="empty-state"><strong>No runner jobs yet</strong><p>Queue a smoke check above to verify your runner connection.</p></div>`) +
      `</section>`;
  } else {
    body =
      `<div class="callout">The Autonomous Brain observes <code class="inline-code">Rootcause-OBD/OBD2-SOFTWARE</code> on a schedule, indexes source excerpts, and drafts internal tasks/proposals. It never edits code or deploys.</div>` +
      `<article class="card">` +
        `<div class="card-top"><h3 class="card-title">Observer · ${b.enabled ? 'Active' : 'Paused'}</h3><span class="badge ${b.running ? 'accent' : b.enabled ? 'ok' : ''}">${b.running ? 'Review running' : 'Observe + Plan'}</span></div>` +
        `<div class="kv-row"><span>Check interval</span><strong>Every ${b.checkMinutes || 60} min</strong></div>` +
        `<div class="kv-row"><span>AI planning interval</span><strong>Every ${b.planHours || 6} hr</strong></div>` +
        `<div class="kv-row"><span>Indexed source files</span><strong>${b.indexedFiles || 0} / ${b.eligibleFiles || 0}</strong></div>` +
        `<div class="kv-row"><span>Last verified check</span><strong>${b.lastChecked ? esc(formatDate(b.lastChecked)) : 'Not checked yet'}</strong></div>` +
        (b.headSha ? `<div class="kv-row"><span>Head revision</span><strong><code class="inline-code">${esc(b.headSha.slice(0, 12))}</code></strong></div>` : '') +
        `<div class="card-foot">` +
          `<button type="button" class="btn primary sm" data-brain="run" ${!b.enabled || b.running ? 'disabled' : ''}>${b.running ? 'Review running…' : 'Run review now'}</button>` +
          `<button type="button" class="btn secondary sm" data-brain="${b.enabled ? 'pause' : 'enable'}">${b.enabled ? 'Pause brain' : 'Enable brain'}</button>` +
          `<button type="button" class="btn ghost sm" data-brain="refresh">Refresh</button>` +
        `</div>` +
      `</article>` +
      `<section class="ws-section"><div class="ws-section-head"><h3>Latest Findings &amp; Plans</h3></div>` +
        (b.runs?.length
          ? `<div class="ws-stack">` + b.runs.map(run =>
            `<article class="card">` +
              `<div class="card-top"><span class="badge ${run.status === 'planned' || run.status === 'observed' ? 'ok' : run.status === 'failed' ? 'danger' : 'warn'}">${esc(run.status)}</span><span class="card-meta">${esc(formatDate(run.started_at))}</span></div>` +
              `<p class="card-desc">${esc(run.summary || run.error || 'Reading source evidence…')}</p>` +
              (run.error ? `<p class="form-error">${esc(run.error)}</p>` : '') +
              (run.report?.tasks?.length ? `<p class="card-meta">Proposed tasks: ${run.report.tasks.map(t => esc(t.title)).join(' · ')}</p>` : '') +
            `</article>`
          ).join('') + `</div>`
          : `<div class="empty-state"><strong>No brain runs recorded yet</strong><p>Enable the observer and click “Run review now” to capture your first snapshot.</p></div>`) +
      `</section>`;
  }

  const pollErr = runnerTab === 'queue' ? data.runnerPollError : data.brainPollError;
  const errBanner = pollErr
    ? `<p class="form-error" role="alert">Status refresh failed: ${esc(pollErr)}. Showing the last known state — tap Refresh to retry.</p>`
    : '';
  v.innerHTML = `<div class="ws-page"><div class="ws-head"><div><h1>Code Runner &amp; Brain</h1><p class="ws-sub">CI execution queue, verification checks, and scheduled repository observer.</p></div></div><div class="ws-body">${tabs}${errBanner}${body}</div></div>`;
  const ta = $('#runner-code-form textarea');
  if (ta) ta.value = draft;
  const prof = $('#runner-profile');
  if (prof) prof.value = selected;
}

// ── Missions View (External CSS only, strict CSP compliant) ──────────────────
function missionLabel(s) {
  return {
    queued: 'Queued', running: 'Running', paused: 'Paused', blocked: 'Blocked',
    pause_requested: 'Pausing', cancel_requested: 'Cancelling',
    completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired',
  }[s] || s;
}
function missionTone(s) {
  if (s === 'running' || s === 'completed') return 'ok';
  if (['paused', 'pause_requested', 'cancel_requested', 'blocked'].includes(s)) return 'warn';
  if (['cancelled', 'expired'].includes(s)) return 'muted';
  return '';
}
function missionControlsFor(m) {
  if (['completed', 'cancelled', 'expired'].includes(m.status)) {
    return `<p class="card-meta">Mission is ${esc(missionLabel(m.status).toLowerCase())} and accepts no further controls.</p>`;
  }
  const btns = [];
  if (m.status === 'paused') btns.push(`<button type="button" class="btn primary sm" data-mission-ctl="resume" data-id="${esc(m.id)}">Resume</button>`);
  if (m.status === 'queued' || m.status === 'running') btns.push(`<button type="button" class="btn secondary sm" data-mission-ctl="pause" data-id="${esc(m.id)}">Pause</button>`);
  if (m.status !== 'cancel_requested') btns.push(`<button type="button" class="btn ghost sm" data-mission-ctl="cancel" data-id="${esc(m.id)}">Cancel</button>`);
  return btns.length ? `<div class="card-foot">${btns.join('')}</div>` : '';
}
function missionCardHTML(m) {
  const steps = (m.steps || []).map((s, i) => {
    const cur = i === m.cursor && !['completed', 'cancelled', 'expired'].includes(m.status) ? ' · current' : '';
    const at = s.attempts ? ` · ${s.attempts} attempt${s.attempts > 1 ? 's' : ''}` : '';
    return `<li class="mission-step"><span class="badge mono">${esc(s.kind)}</span> ${esc(s.task)} <span class="card-meta">${esc(s.status + at + cur)}</span></li>`;
  }).join('');
  const hist = (m.history || []).slice(-6).reverse().map(h =>
    `<div class="mission-hist"><span class="card-meta">${esc(safeDate(h.at))}</span> <strong>${esc(h.event)}</strong> → ${esc(missionLabel(h.status))}${h.reason ? `<small>${esc(h.reason)}</small>` : ''}</div>`
  ).join('') || '<p class="card-meta">No transitions recorded yet.</p>';
  const budget = `Slices ${m.slices}/${m.maxSlices} · Repairs ${m.repairs}/${m.maxRepairs}${m.baseSha ? ' · Base ' + String(m.baseSha).slice(0, 7) : ''} · Deadline ${safeDate(m.deadline)}`;
  return `<article class="card mission-card">` +
    `<div class="card-top"><h3 class="card-title">${esc(m.objective)}</h3><span class="badge mtag-${missionTone(m.status)}">${esc(missionLabel(m.status))}</span></div>` +
    `<p class="card-meta"><code class="inline-code">${esc(m.id)}</code> · ${esc(budget)}</p>` +
    `<ol class="mission-steps">${steps}</ol>` +
    missionControlsFor(m) +
    `<details class="ws-details"><summary>Recent transitions</summary>${hist}</details>` +
    `</article>`;
}
function missionStepRowHTML(kind) {
  const opts = ['inspect', 'plan', 'patch', 'test', 'review']
    .map(k => `<option value="${k}" ${k === kind ? 'selected' : ''}>${k}</option>`).join('');
  return `<div class="mission-step-row"><select name="stepKind" aria-label="Step kind">${opts}</select><input name="stepTask" type="text" maxlength="500" placeholder="Describe this step" aria-label="Step task"><button type="button" class="btn ghost sm" data-mission-step="remove" aria-label="Remove step">✕</button></div>`;
}
function renderMissions(v) {
  if (data.missions === undefined) {
    if (!missionsLoading) loadMissions();
    v.innerHTML = `<div class="ws-page"><div class="ws-head"><div><h1>Mission drafts</h1><p class="ws-sub">Orchestration records only — the unattended executor is not armed.</p></div></div><div class="ws-body"><p class="card-meta">Loading missions…</p></div></div>`;
    return;
  }
  const list = data.missions || [];
  const ms = data.settings?.missions || { defaultHours: 12, defaultMaxSlices: 24, defaultMaxRepairs: 2 };
  // Honesty choice (P0): keep create/list/pause/resume/cancel for durable drafts,
  // but do not imply an armed autonomous executor. Full executor remains MISSION-COMPLETION.md.
  const form =
    `<details class="mission-create"><summary>＋ Draft a mission plan</summary>` +
      `<form id="mission-form" class="ws-stack">` +
        `<label class="field"><span>Objective</span><textarea name="objective" rows="2" maxlength="2000" required placeholder="What should this mission plan track?"></textarea></label>` +
        `<div id="mission-steps"><p class="card-meta">Ordered steps for the draft plan (a patch step requires a later test and review step).</p>${missionStepRowHTML('inspect')}${missionStepRowHTML('plan')}</div>` +
        `<div class="btn-row"><button type="button" class="btn secondary sm" data-mission-step="add">＋ Add step</button></div>` +
        `<details class="ws-details"><summary>Budget overrides (optional)</summary><div class="form-grid-3">` +
          `<label class="field"><span>Hours (1–24)</span><input name="hours" type="number" min="1" max="24" placeholder="${ms.defaultHours}"></label>` +
          `<label class="field"><span>Max slices (1–48)</span><input name="maxSlices" type="number" min="1" max="48" placeholder="${ms.defaultMaxSlices}"></label>` +
          `<label class="field"><span>Max repairs (0–3)</span><input name="maxRepairs" type="number" min="0" max="3" placeholder="${ms.defaultMaxRepairs}"></label>` +
        `</div><label class="field"><span>Pinned base SHA (40 hex, optional)</span><input name="baseSha" type="text" maxlength="40" placeholder="Leave blank for latest"></label></details>` +
        `<div class="card-foot"><button class="btn primary" type="submit">Save draft plan</button></div>` +
      `</form></details>`;

  const cards = list.length
    ? list.map(missionCardHTML).join('')
    : `<div class="empty-state"><strong>No mission drafts yet</strong><p>Save a bounded plan above. Nothing runs until an isolated executor is armed in a later release.</p></div>`;

  v.innerHTML =
    `<div class="ws-page"><div class="ws-head"><div><h1>Mission drafts</h1><p class="ws-sub">Owner-scoped orchestration records for RootCause — not an activated autonomous agent.</p></div>` +
    `<button type="button" class="btn secondary sm" data-mission-refresh="1">↻ Refresh</button></div>` +
    `<div class="ws-body"><div class="callout"><strong>Executor not armed.</strong> Creating or controlling a mission never runs models, schedules slices, publishes code, or deploys. Pause/resume/cancel only update the stored draft state machine.</div>${form}<div class="mission-list">${cards}</div></div></div>`;
}

async function loadMissions() {
  missionsLoading = true;
  try {
    const r = await api('missions');
    data.missions = r.missions || [];
  } catch (e) {
    data.missions = [];
    toast(e.message);
  } finally {
    missionsLoading = false;
    if (page === 'missions') renderMissions($('#view'));
  }
}

// ── Knowledge & Memory Hub ───────────────────────────────────────────────────
function renderKnowledgeHub(v) {
  const tabs =
    `<div class="pill-tabs" role="tablist" aria-label="Knowledge sections">` +
      `<button type="button" role="tab" aria-selected="${knowledgeTab === 'library'}" class="pill-tab ${knowledgeTab === 'library' ? 'is-active' : ''}" data-knowledge-tab="library">Reference Library</button>` +
      `<button type="button" role="tab" aria-selected="${knowledgeTab === 'memory'}" class="pill-tab ${knowledgeTab === 'memory' ? 'is-active' : ''}" data-knowledge-tab="memory">Long-Term Memory (${(data.memories || []).length})</button>` +
    `</div>`;

  if (knowledgeTab === 'memory') {
    v.innerHTML =
      `<div class="ws-page"><div class="ws-head"><div><h1>Knowledge &amp; Memory</h1><p class="ws-sub">Technical references and persistent RootCause business context.</p></div></div>` +
      `<div class="ws-body">${tabs}` +
      `<article class="card"><h3 class="card-title">Save long-term memory</h3>` +
        `<form id="memory-form" class="ws-stack">` +
          `<label class="field"><span>Title</span><input name="title" type="text" maxlength="200" required placeholder="e.g. RootCause pricing &amp; launch priorities"></label>` +
          `<label class="field"><span>Details</span><textarea name="content" maxlength="6000" rows="3" required placeholder="Useful context for future conversations (no passwords or API keys)."></textarea></label>` +
          `<div class="card-foot"><button class="btn primary sm" type="submit">Save memory</button></div>` +
        `</form></article>` +
      `<div class="ws-stack">` +
        ((data.memories || []).length
          ? data.memories.map(m => `<article class="card"><div class="card-top"><h3 class="card-title">${esc(m.title)}</h3><span class="card-meta">${esc(formatDate(m.created_at))}</span></div><p class="card-desc">${esc(m.content)}</p></article>`).join('')
          : `<div class="empty-state"><strong>No saved memories</strong><p>Add key company facts so JARVIS remembers them across chats.</p></div>`) +
      `</div></div></div>`;
    return;
  }

  v.innerHTML =
    `<div class="ws-page"><div class="ws-head"><div><h1>Knowledge &amp; Memory</h1><p class="ws-sub">Technical references and persistent RootCause business context.</p></div></div>` +
    `<div class="ws-body">${tabs}` +
      `<div class="callout">Curated notes inform planning and coding. Owner uploads inform read-only chat. Links are never auto-downloaded.</div>` +
      `<form id="knowledge-search" class="form-inline"><input name="query" type="search" maxlength="200" placeholder="Search CAN, J2534, ISO-TP, DTC…" aria-label="Search knowledge"><button class="btn primary" type="submit">Search</button></form>` +
      `<div id="knowledge-results" class="ws-stack" aria-live="polite"><p class="card-meta">Loading references…</p></div>` +
      `<article class="card"><h3 class="card-title">Add reference note</h3>` +
        `<form id="knowledge-add" class="ws-stack">` +
          `<div class="form-grid-3">` +
            `<label class="field"><span>Title</span><input name="title" type="text" maxlength="160" required></label>` +
            `<label class="field"><span>Folder</span><select name="folder"><option value="10-uploads">Unsorted uploads</option><option value="01-standards">Standards</option><option value="02-dtcs-pids">DTCs and PIDs</option><option value="03-oem">OEM</option><option value="04-architecture">Architecture</option><option value="05-hardware">Hardware</option><option value="06-advanced">Advanced diagnostics</option><option value="07-ui-designs">Designs</option><option value="08-research-links">Research links</option><option value="09-testing">Testing</option></select></label>` +
            `<label class="field"><span>HTTPS URL (optional)</span><input name="url" type="url" maxlength="1500" placeholder="https://…"></label>` +
          `</div>` +
          `<label class="field"><span>Notes (optional, max 6,000 chars)</span><textarea name="body" maxlength="6000" rows="4"></textarea></label>` +
          `<label class="field"><span>Or attach .txt / .md file</span><input name="file" type="file" accept=".txt,.md,text/plain,text/markdown"></label>` +
          `<div class="card-foot"><button class="btn primary sm" type="submit">Save reference</button></div>` +
        `</form></article>` +
      `<details class="ws-details" id="domain-import-wrap"><summary>Bulk import website sitemap / URL list</summary><div id="domain-import-slot" class="ws-stack"></div></details>` +
    `</div></div>`;

  const results = v.querySelector('#knowledge-results');
  async function load(query = '') {
    try {
      const r = await api('knowledge?q=' + encodeURIComponent(query));
      if (!results.isConnected) return;
      results.replaceChildren();
      const count = document.createElement('p');
      count.className = 'card-meta';
      count.textContent = `${r.notes.length} matching references`;
      results.append(count);
      if (!r.notes.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.innerHTML = '<strong>No matching references</strong><p>Add a technical note or import a documentation sitemap below.</p>';
        results.append(empty);
        return;
      }
      for (const n of r.notes) {
        const item = document.createElement('article');
        item.className = 'card';
        const top = document.createElement('div');
        top.className = 'card-top';
        const title = document.createElement('h4');
        title.className = 'card-title';
        title.textContent = n.title;
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = `${n.folder} · ${n.curated ? 'Curated' : 'Owner'}`;
        top.append(title, badge);
        const details = document.createElement('details');
        details.className = 'ws-details';
        const summary = document.createElement('summary');
        summary.textContent = 'View note & sources';
        const pre = document.createElement('pre');
        pre.className = 'output-pre';
        pre.textContent = n.body;
        details.append(summary, pre);
        for (const url of (n.sources || [])) {
          const p = document.createElement('p');
          p.className = 'card-meta';
          const link = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = url;
          p.append(link);
          details.append(p);
        }
        item.append(top, details);
        results.append(item);
      }
    } catch (e) {
      if (results.isConnected) results.textContent = e.message;
    }
  }

  mountDomainImport(v.querySelector('#domain-import-slot'), load);
  v.querySelector('#knowledge-search').addEventListener('submit', e => {
    e.preventDefault();
    load(e.target.elements.query.value);
  });
  v.querySelector('#knowledge-add').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const file = f.elements.file.files[0];
      let body = f.elements.body.value;
      if (file) {
        if (file.size > 24000 || !/\.(txt|md)$/i.test(file.name)) throw Error('Choose a short .txt or .md file (max 24 KB).');
        body = (body ? body + '\n\n' : '') + await file.text();
      }
      if (body.length > 6000) throw Error('Notes and file must total at most 6,000 characters.');
      await post('knowledge', { title: f.elements.title.value, folder: f.elements.folder.value, url: f.elements.url.value, body });
      f.reset();
      toast('Reference saved.');
      await load();
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  load();
}

function mountDomainImport(slot, reload) {
  if (!slot) return;
  slot.innerHTML =
    `<p class="card-meta">Paste a public sitemap XML or one HTTPS URL per line (100/batch, 500 library cap). Links are not fetched automatically.</p>` +
    `<form id="domain-form" class="ws-stack">` +
      `<label class="field"><span>Website domain</span><input name="domain" type="text" required placeholder="docs.kernel.org" maxlength="253"></label>` +
      `<label class="field"><span>Sitemap XML or URL list</span><textarea name="source" rows="4" maxlength="200000" placeholder="https://docs.kernel.org/networking/can.html"></textarea></label>` +
      `<label class="field"><span>Or upload .xml / .txt file</span><input name="file" type="file" accept=".xml,.txt,text/xml,text/plain,application/xml"></label>` +
      `<div class="card-foot"><button class="btn secondary sm" type="submit">Preview import</button></div>` +
    `</form><div class="ws-stack" id="domain-preview" aria-live="polite"></div>`;
  const form = slot.querySelector('form');
  const out = slot.querySelector('#domain-preview');
  let current = null;
  const msg = s => {
    out.replaceChildren();
    const p = document.createElement('p');
    p.className = 'card-meta';
    p.textContent = s;
    out.append(p);
  };
  async function preview(payload) {
    msg('Checking URLs…');
    try {
      const r = await post('knowledge/domain/preview', payload);
      current = { payload, r };
      draw();
    } catch (e) {
      current = null;
      msg(e.message);
    }
  }
  function draw() {
    if (!current) return;
    const { payload, r } = current;
    out.replaceChildren();
    const p = document.createElement('p');
    p.className = 'card-desc';
    p.textContent = `${r.total} eligible URLs · ${r.rejected} rejected · ${r.duplicates} duplicates · batch ${r.offset + 1}–${r.offset + r.urls.length}`;
    out.append(p);
    const details = document.createElement('details');
    details.className = 'ws-details';
    const summary = document.createElement('summary');
    summary.textContent = 'Review batch URLs';
    const ul = document.createElement('ul');
    for (const u of r.urls) { const li = document.createElement('li'); li.textContent = u; ul.append(li); }
    details.append(summary, ul);
    out.append(details);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn primary sm';
    btn.textContent = `Import ${r.urls.length} reference links`;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await post('knowledge/domain/import', { ...payload, confirm: true });
        msg(`${res.inserted} new links saved · ${res.notInserted} skipped · ${res.remainingCapacity} spaces left.`);
        await reload();
        if (res.nextOffset !== null && res.remainingCapacity > 0) {
          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'btn secondary sm';
          next.textContent = 'Preview next batch';
          next.addEventListener('click', () => preview({ ...payload, offset: res.nextOffset }));
          out.append(next);
        }
      } catch (e) { msg(e.message); }
    });
    out.append(btn);
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      let source = form.elements.source.value;
      const file = form.elements.file.files[0];
      if (file) {
        if (file.size > 800000 || !/\.(xml|txt)$/i.test(file.name)) throw Error('Select a sitemap XML or text URL list.');
        source = await file.text();
      }
      if (source.length > 200000) throw Error('Maximum sitemap text is 200,000 characters.');
      await preview({ domain: form.elements.domain.value, source, offset: 0 });
    } catch (err) { msg(err.message); } finally { btn.disabled = false; }
  });
}

// ── Settings Embedded Panels (Models, Upgrade Control, Capabilities, Connections)
function modelsCardHTML() {
  const models = data?.models?.length ? data.models : [{ id: data?.model || 'kimi-k2.7-code', label: 'Kimi K2.7 Code', note: 'Default coding model.' }];
  const active = models.find(m => m.id === data?.model) || models[0];
  const picker = data?.ai
    ? `<form id="model-select-form" class="ws-stack">` +
        `<label class="field"><span>Active model</span><select name="model">${models.map(m => `<option value="${esc(m.id)}" ${m.id === active.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>` +
        `<p class="card-meta">${esc(active.note || '')} Verify &amp; use runs a small check before switching.</p>` +
        `<div class="card-foot"><button class="btn primary sm" type="submit">Verify &amp; use model</button></div>` +
      `</form>`
    : `<p class="card-meta">Connect your Ollama Cloud API key below to select and verify models.</p>`;

  const extCards = externalProviders().map(ext =>
    `<article class="card">` +
      `<div class="card-top"><h3 class="card-title">${esc(ext.label)} · External Text Chat</h3><span class="badge ${ext.connected ? 'ok' : ''}">${ext.connected ? 'Key saved' : 'Optional'}</span></div>` +
      `<p class="card-desc">Opt-in single-turn plain text chat only. Never receives repository source, tools, attachments, or business connectors.</p>` +
      `<form data-external-provider="${ext.id}" class="ws-stack">` +
        `<label class="field"><span>Model ID</span><input required name="model" type="text" maxlength="100" value="${esc(ext.model)}" placeholder="${ext.id === 'openai' ? 'gpt-5-mini' : 'claude-sonnet-4-5'}"></label>` +
        `<label class="field"><span>${esc(ext.label)} API key</span><input required type="password" name="secret" autocomplete="new-password" maxlength="1000" placeholder="${ext.id === 'openai' ? 'sk-…' : 'sk-ant-…'}"></label>` +
        `<div class="card-foot">` +
          `<button class="btn primary sm" type="submit">Verify model &amp; save</button>` +
          (ext.connected ? `<button type="button" class="btn ghost sm" data-external-disconnect="${ext.id}">Remove key</button>` : '') +
        `</div>` +
      `</form>` +
    `</article>`
  ).join('');

  return `<article class="card">` +
    `<div class="card-top"><h3 class="card-title">Ollama Cloud · ${esc(active.label)}</h3><span class="badge ${data?.ai ? 'ok' : 'warn'}">${data?.ai ? 'Connected' : 'Disconnected'}</span></div>` +
    `<p class="card-desc">Powers chat, repository reviews, exact code patches, and all 63 gstack workflows. Keys are encrypted with AES-GCM and never returned to the browser.</p>` +
    picker +
    `<form data-connection="ollama" class="ws-stack">` +
      `<label class="field"><span>Ollama Cloud API key</span><input required type="password" name="secret" autocomplete="new-password" maxlength="1000" placeholder="Paste your Ollama Cloud API key"></label>` +
      `<div class="card-foot">` +
        `<button class="btn primary sm" type="submit">Verify &amp; save key</button>` +
        `<a class="btn secondary sm" href="https://ollama.com/settings/keys" target="_blank" rel="noopener noreferrer">Create key ↗</a>` +
        `<button type="button" class="btn secondary sm" data-connection-action="check" data-id="ollama" ${data?.ai ? '' : 'disabled'}>Check connection</button>` +
        `<button type="button" class="btn ghost sm" data-connection-action="disconnect" data-id="ollama" ${data?.ai ? '' : 'disabled'}>Remove key</button>` +
      `</div>` +
    `</form>` +
    `<pre class="output-pre" id="connection-ollama" hidden></pre>` +
    `</article><div class="card-grid">${extCards}</div>`;
}

function upgradePanelHTML() {
  const c = data?.upgrade || { mode: 'manual', paused: 0 };
  const proposals = data?.upgradeProposals || [];
  const ex = data?.settings?.execution || { limitsEnabled: true, maxConcurrentJobs: 3, maxDailyCodeJobs: 8, maxDailyGstackRuns: 5 };
  const modes = [
    ['manual', 'Manual', 'Prepare exact patches. Owner approval required before queueing.'],
    ['semi', 'Semi-autonomous', 'Automatically queue small existing documentation edits from explicit requests. Code changes require approval.'],
    ['autonomous', 'Full project access', 'Owner requests can edit, create, and delete project files, run checks, and execute project commands without a second approval.'],
  ];
  const rrChecks = data?.releaseReadiness?.checks || {};
  const rrPass = Object.values(rrChecks).filter(Boolean).length;
  const rrTotal = Object.keys(rrChecks).length;

  return `<article class="card">` +
    `<div class="card-top"><h3 class="card-title">Execution Permission Mode</h3><span class="badge ${c.paused ? 'warn' : 'ok'}">${c.paused ? 'Paused' : c.mode === 'autonomous' ? 'Full project access' : c.mode}</span></div>` +
    `<p class="card-meta">Synthetic release-policy self-tests: ${rrPass}/${rrTotal} passed. ${ex.limitsEnabled ? `Guardrails: ${ex.maxConcurrentJobs} concurrent, ${ex.maxDailyCodeJobs} code/day, ${ex.maxDailyGstackRuns} gstack/day.` : 'Queue guardrails disabled.'}</p>` +
    `<form id="upgrade-settings" class="ws-stack">` +
      `<div class="mode-grid">` +
        modes.map(([id, title, desc]) =>
          `<label class="mode-option"><input type="radio" name="mode" value="${id}" ${c.mode === id ? 'checked' : ''}><span><strong>${esc(title)}</strong><small>${esc(desc)}</small></span></label>`
        ).join('') +
      `</div>` +
      `<label class="check-row"><input type="checkbox" name="paused" ${c.paused ? 'checked' : ''}><span>Pause all new development jobs and scheduled research</span></label>` +
      `<div class="card-foot"><button class="btn primary sm" type="submit">Save control mode</button><button type="button" class="btn secondary sm" data-page="runner">Open Code Runner</button></div>` +
    `</form>` +
    `</article>` +
    `<article class="card"><div class="card-top"><h3 class="card-title">Development Proposals (${proposals.length})</h3><a class="btn ghost sm" href="https://jarvis-recovery.rootcause669.workers.dev/" target="_blank" rel="noopener noreferrer">Recovery monitor ↗</a></div>` +
    (proposals.length
      ? `<div class="ws-stack">` + proposals.map(p => {
        let job;
        try { job = JSON.parse(p.payload); } catch { job = { edits: [] }; }
        return `<article class="card"><div class="card-top"><strong>${esc(p.title)}</strong><span class="badge ${p.status === 'pending' ? 'warn' : ''}">${esc(p.status)}</span></div>` +
          `<p class="card-meta">Revision <code class="inline-code">${esc(String(job.base_sha || '').slice(0, 12))}</code> · ${esc(job.profile || '')}</p>` +
          `<details class="ws-details"><summary>Review exact edits (${(job.edits || []).length})</summary><div class="ws-stack">` +
            (job.edits || []).map(e => `<div><p class="card-meta"><strong>${esc(e.path)}</strong></p><pre class="output-pre">${esc(editPreviewText(e))}</pre></div>`).join('') +
          `</div></details>` +
          (p.status === 'pending'
            ? `<div class="card-foot"><button type="button" class="btn primary sm" data-upgrade-decision="approve" data-id="${esc(p.id)}" ${c.paused ? 'disabled' : ''}>Approve &amp; queue</button><button type="button" class="btn secondary sm" data-upgrade-decision="reject" data-id="${esc(p.id)}">Reject</button></div>`
            : '') +
          `</article>`;
      }).join('') + `</div>`
      : `<p class="card-meta">No pending development proposals yet. Ask JARVIS in chat to prepare a code change.</p>`) +
    `</article>`;
}

function capabilitiesPanelHTML() {
  const c = data?.upgrade || {};
  const full = c.mode === 'autonomous' && !c.paused;
  return `<article class="card"><h3 class="card-title">Agent Tools &amp; Scope</h3>` +
    `<p class="card-desc"><strong>${full ? 'Full RootCause project access' : c.paused ? 'Execution paused' : 'Changes follow your selected approval mode'}</strong> · Repository <code class="inline-code">Rootcause-OBD/OBD2-SOFTWARE</code>.</p>` +
    `<ul class="mission-steps">` +
      `<li class="mission-step">Read, search, create, edit, and delete tracked project files via exact-match patches.</li>` +
      `<li class="mission-step">Run platform checks, allow-listed tasks, and all 63 gstack workflows in read-only ephemeral GitHub Actions.</li>` +
      `<li class="mission-step">Fetch up to 3 public HTTPS pages per turn with strict SSRF protection.</li>` +
      `<li class="mission-step">Local PC files and external provider writes remain strictly out of scope.</li>` +
    `</ul></article>`;
}

const OAUTH_MANUAL_IDS = new Set(['xero', 'google-ads', 'meta-ads', 'ga4', 'search-console', 'gmail', 'calendar']);

function formatPulseResult(pulse) {
  if (!pulse || typeof pulse !== 'object') return '';
  if (pulse.skipped) return `Skipped (${pulse.reason || 'unknown'}).`;
  if (!Array.isArray(pulse.samples) && pulse.okCount === undefined) return '';
  return JSON.stringify({
    fetchedAt: pulse.fetchedAt || null,
    inventory: pulse.inventory || null,
    samples: Array.isArray(pulse.samples)
      ? pulse.samples.map(s => s.ok
        ? { id: s.id, ok: true, summary: s.summary }
        : { id: s.id, ok: false, error: s.error, needsReauth: s.needsReauth })
      : undefined,
    okCount: pulse.okCount,
    failCount: pulse.failCount,
    note: pulse.note || null,
  }, null, 2);
}

/** Prefer the newest successful sample set; never let a skipped local run hide server results. */
function resolvePulseDetail(local, server) {
  const localTs = local?.fetchedAt ? Date.parse(local.fetchedAt) : NaN;
  const serverTs = server?.fetchedAt ? Date.parse(server.fetchedAt) : NaN;
  if (local && !local.skipped) {
    if (!server || !Number.isFinite(serverTs) || (Number.isFinite(localTs) && localTs >= serverTs)) return local;
  }
  return server || null;
}

function pulseRatioLabel(pulse) {
  if (!pulse || pulse.skipped) return '—';
  const samples = Array.isArray(pulse.samples) ? pulse.samples : null;
  const ok = Number.isFinite(pulse.okCount) ? pulse.okCount : (samples ? samples.filter(s => s.ok).length : null);
  const fail = Number.isFinite(pulse.failCount) ? pulse.failCount : (samples ? samples.filter(s => !s.ok).length : null);
  if (ok === null || fail === null) return '—';
  return ok + '/' + (ok + fail);
}

function connectionsPanelHTML() {
  const gh = (data?.integrations || []).find(i => i.id === 'github');
  const stripe = (data?.integrations || []).find(i => i.id === 'stripe');
  const q = connQuery.trim().toLowerCase();
  const filtered = CONNECTOR_UI.filter(([id, title, , help]) => !q || `${id} ${title} ${help}`.toLowerCase().includes(q));
  const disabled = new Set(data?.registry?.disabledIds || []);
  const secretIds = new Set((data?.integrations || []).filter(i => i.has_secret && i.id !== 'ollama').map(i => i.id));
  const catalogIds = ['github', 'stripe', ...CONNECTOR_UI.map(([id]) => id)];
  const connectedN = catalogIds.filter(id => secretIds.has(id) && !disabled.has('connector:' + id)).length;
  const disabledN = catalogIds.filter(id => disabled.has('connector:' + id)).length;
  // GitHub without a token is still usable (public) — not counted as disconnected.
  const discHonest = catalogIds.filter(id => {
    if (disabled.has('connector:' + id)) return false;
    if (secretIds.has(id)) return false;
    return id !== 'github';
  }).length;
  const ex = data?.settings?.execution || {};
  const pulse = resolvePulseDetail(pulseResultView, ex.businessPulseLastResult);
  // Keep local cache aligned with whichever successful sample set we display.
  if (pulse && !pulse.skipped) pulseResultView = pulse;
  const pulseAt = pulse?.fetchedAt || ex.businessPulseLastAt;
  const pulseDetail = formatPulseResult(pulse);
  // Only consume when Connections is the active tab — Settings always receives this
  // panel string, and a hidden rebuild must not wipe the one-shot skip message.
  const skipNote = settingsTab === 'connections' ? pulseSkipNote : null;
  if (settingsTab === 'connections') pulseSkipNote = null;
  const ghOff = disabled.has('connector:github');
  const ghOn = Boolean(gh?.has_secret) && !ghOff;
  const ghBadge = ghOff
    ? (gh?.has_secret ? 'Disabled · credential saved' : 'Disabled')
    : (gh?.has_secret ? 'Connected' : 'Public · rate limited');
  const stripeOff = disabled.has('connector:stripe');
  const stripeOn = Boolean(stripe?.has_secret) && !stripeOff;
  const stripeBadge = stripeOff
    ? (stripe?.has_secret ? 'Disabled · credential saved' : 'Disabled')
    : (stripe?.has_secret ? 'Connected' : 'Disconnected');

  return `<div class="callout">Secrets are AES-GCM encrypted in D1 and never returned to the browser or exposed to untrusted sandboxes. All business connectors are strictly <strong>read-only</strong>. Disconnected cards cannot Check or Review until you verify &amp; save a scoped credential. Short-lived OAuth tokens (Xero, Google, Meta) must be re-pasted when Check fails — there is no automatic OAuth renewal.</div>` +
    `<div class="ws-stack">` +
    `<div class="stat-grid">` +
      `<div class="stat-card"><span>Connected</span><strong>${connectedN}</strong><small>Encrypted secrets in D1</small></div>` +
      `<div class="stat-card"><span>Disconnected</span><strong>${discHonest}</strong><small>Honest empty — not wired</small></div>` +
      `<div class="stat-card"><span>Disabled plugins</span><strong>${disabledN}</strong><small>Credential may still be saved</small></div>` +
      `<div class="stat-card"><span>Business pulse</span><strong>${ex.businessPulseEnabled ? 'On' : 'Off'}</strong><small>${pulseAt ? 'Last ' + esc(safeDate(pulseAt)) : 'No run yet'} · ${pulseRatioLabel(pulse)}</small></div>` +
    `</div>` +
    `<article class="card">` +
      `<div class="card-top"><h3 class="card-title">Business pulse automation</h3><span class="badge ${ex.businessPulseEnabled ? 'ok' : 'warn'}">${ex.businessPulseEnabled ? 'Scheduled' : 'Disabled'}</span></div>` +
      `<p class="card-desc">Opt-in cron samples up to 5 <em>already connected</em> read-only connectors every ~6 hours (alongside the brain tick). Keeps one rolling memory slot + activity row. Never sends email, charges, or triggers n8n. Paused execution blocks both cron and Run pulse now.</p>` +
      (skipNote ? `<p class="card-meta">Last run skipped (${esc(skipNote)}). Showing the latest successful sample below when available.</p>` : '') +
      `<div class="card-foot">` +
        `<button type="button" class="btn secondary sm" data-page="settings" data-open-settings-tab="execution">Open Execution settings</button>` +
        `<button type="button" class="btn primary sm" data-business-pulse="1" ${busy ? 'disabled' : ''}>Run pulse now</button>` +
      `</div>` +
      `<pre class="output-pre" id="business-pulse-result"${pulseDetail ? '' : ' hidden'}>${pulseDetail ? esc(pulseDetail) : ''}</pre>` +
    `</article>` +
    `</div>` +
    `<div class="hub-toolbar"><input id="conn-search-input" class="search-field" type="search" value="${esc(connQuery)}" placeholder="Filter integrations (GitHub, Stripe, Xero, Cloudflare, GA4…)" aria-label="Filter integrations"></div>` +
    `<div class="card-grid">` +
      `<article class="card ${ghOn || (!ghOff && !gh?.has_secret) ? '' : 'is-disabled'}">` +
        `<div class="card-top"><h3 class="card-title">GitHub Repository</h3><span class="badge ${ghOn ? 'ok' : 'warn'}">${ghBadge}</span></div>` +
        `<p class="card-desc">Opens pinned repository files in chat, reads open PRs, and wakes the Actions runner immediately.</p>` +
        `<form id="github-form" class="ws-stack">` +
          `<label class="field"><span>Repository</span><input name="repo" type="text" readonly value="${esc(gh?.config?.repo || 'Rootcause-OBD/OBD2-SOFTWARE')}" required></label>` +
          `<label class="field"><span>Optional GitHub token</span><input name="secret" type="password" autocomplete="off" placeholder="Leave blank to keep existing token"></label>` +
          `<div class="card-foot"><button class="btn primary sm" type="submit">Save</button><button type="button" class="btn secondary sm" data-check="github" ${ghOff ? 'disabled' : ''}>Check repo</button>${gh?.has_secret ? `<button type="button" class="btn ghost sm" data-connection-action="disconnect" data-id="github">Remove</button>` : ''}</div>` +
        `</form><pre class="output-pre" id="github-result" hidden></pre>` +
      `</article>` +
      `<article class="card ${stripeOn ? '' : 'is-disabled'}">` +
        `<div class="card-top"><h3 class="card-title">Stripe (Test Mode)</h3><span class="badge ${stripeOn ? 'ok' : 'warn'}">${stripeBadge}</span></div>` +
        `<p class="card-desc">Inspects test-mode subscriptions only (<code class="inline-code">sk_test_</code> / <code class="inline-code">rk_test_</code>). Cannot charge or refund. Live product <code class="inline-code">STRIPE_SECRET_KEY</code> is not used here.</p>` +
        `<form id="stripe-form" class="ws-stack">` +
          `<label class="field"><span>Stripe test-mode key</span><input name="secret" type="password" autocomplete="off" required placeholder="sk_test_… or rk_test_…"></label>` +
          `<div class="card-foot"><button class="btn primary sm" type="submit">Save</button><button type="button" class="btn secondary sm" data-check="stripe" ${stripeOn ? '' : 'disabled'}>Check test subs</button>${stripe?.has_secret ? `<button type="button" class="btn ghost sm" data-connection-action="disconnect" data-id="stripe">Remove</button>` : ''}</div>` +
        `</form><pre class="output-pre" id="stripe-result" hidden></pre>` +
      `</article>` +
    `</div>` +
    `<section class="ws-section"><div class="ws-section-head"><h3>Read-Only Business Connectors (${filtered.length})</h3></div>` +
      `<div class="card-grid">` +
        filtered.map(([id, title, scope, help, url]) => {
          const c = (data?.integrations || []).find(x => x.id === id);
          const hasSecret = Boolean(c?.has_secret);
          const pluginOff = disabled.has('connector:' + id);
          const on = hasSecret && !pluginOff;
          const oauth = OAUTH_MANUAL_IDS.has(id);
          const badge = pluginOff
            ? (hasSecret ? 'Disabled · credential saved' : 'Disabled')
            : (on ? 'Connected' : 'Disconnected');
          const badgeClass = on ? 'ok' : 'warn';
          const meta = pluginOff
            ? (hasSecret
              ? 'Plugin disabled in Skills &amp; Plugins — credential remains saved until removed.'
              : 'Plugin disabled — enable it in Skills &amp; Plugins before connecting.')
            : (on
              ? `Last saved ${esc(safeDate(c?.updated_at))}`
              : 'Disconnected — paste a scoped credential below to verify &amp; save.');
          return `<article class="card ${on ? '' : 'is-disabled'}">` +
            `<div class="card-top"><h4 class="card-title">${esc(title)}</h4><span class="badge ${badgeClass}">${badge}</span></div>` +
            `<p class="card-desc">${esc(help)}${oauth ? ' Re-verify when the token expires.' : ''}</p>` +
            `<p class="card-meta">${meta}</p>` +
            `<form data-connection="${id}" class="ws-stack">` +
              (id === 'cloudflare' ? `<p class="card-meta">Fixed RootCause669 account</p>`
                : id === 'brave-search' ? `<p class="card-meta">Fixed RootCause AU research scope</p>`
                : `<label class="field"><span>${esc(scope)}</span><input required name="resource" type="text" value="${esc(c?.config?.resource || '')}" autocomplete="off" maxlength="250"></label>`) +
              `<label class="field"><span>Scoped credential</span><input required type="password" name="secret" autocomplete="new-password" maxlength="4000"></label>` +
              `<div class="card-foot"><button class="btn primary sm" type="submit">Verify &amp; save</button><a class="btn ghost sm" href="${url}" target="_blank" rel="noopener noreferrer">Provider ↗</a></div>` +
            `</form>` +
            `<div class="card-foot">` +
              `<button type="button" class="btn secondary sm" data-connection-action="check" data-id="${id}" ${on ? '' : 'disabled'}>Check</button>` +
              `<button type="button" class="btn secondary sm" data-connection-action="review" data-id="${id}" ${on ? '' : 'disabled'}>Review in chat</button>` +
              `<button type="button" class="btn ghost sm" data-connection-action="disconnect" data-id="${id}" ${hasSecret ? '' : 'disabled'}>Remove</button>` +
            `</div>` +
            `<pre class="output-pre" id="connection-${id}" hidden></pre>` +
          `</article>`;
        }).join('') +
      `</div></section>`;
}

// ── Concise Overview & Department Playbooks ──────────────────────────────────
function renderOverview(v) {
  const openTasks = (data.tasks || []).filter(t => t.status !== 'done');
  const pending = (data.approvals || []).filter(a => a.status === 'pending').length;
  const r = data.runner || {};
  const b = data.brain || {};
  const inboxCount = attentionBadgeCount(buildAttentionItems({
    approvals: data.approvals || [],
    upgradeProposals: data.upgradeProposals || [],
    tasks: data.tasks || [],
    runner: r,
    brain: b,
    mutedIds: data.attentionMutedIds || [],
  }));
  const capsReady = buildCapabilityDashboard({
    registry: data.registry || {},
    runner: r,
    brain: b,
    ai: Boolean(data.ai),
    upgrade: data.upgrade || {},
    workspaceUrl: voice?.workspaceUrl || DEFAULT_WORKSPACE_VOICE_URL,
  }).summary.ready;

  v.innerHTML =
    `<div class="ws-page">` +
      `<div class="ws-head"><div><h1>Workspace Overview</h1><p class="ws-sub">${esc(greeting())} · Snapshot of RootCause systems, departments, and priorities.</p></div>` +
      `<button type="button" class="btn primary sm" data-page="chat">Back to Chat</button></div>` +
      `<div class="ws-body">` +
        `<div class="stat-grid">` +
          `<button type="button" class="stat-card" data-page="attention"><span>Attention Inbox</span><strong>${inboxCount}</strong><small>Go / Mute</small></button>` +
          `<button type="button" class="stat-card" data-page="tasks"><span>Open Tasks</span><strong>${openTasks.length}</strong><small>Work in progress</small></button>` +
          `<button type="button" class="stat-card" data-page="approvals"><span>Pending Approvals</span><strong>${pending}</strong><small>Owner sign-off</small></button>` +
          `<button type="button" class="stat-card" data-page="capabilities"><span>Capabilities</span><strong>${capsReady}</strong><small>Ready on HQ now</small></button>` +
        `</div>` +
        `<section class="ws-section"><div class="ws-section-head"><h3>Business Department Playbooks</h3></div>` +
          `<div class="card-grid">` +
            DEPARTMENTS.map(([id, title, desc, skillIds]) =>
              `<article class="card"><div class="card-top"><h4 class="card-title">${esc(title)}</h4><span class="badge">${skillIds.length} playbooks</span></div>` +
              `<p class="card-desc">${esc(desc)}</p>` +
              `<div class="card-foot"><button type="button" class="btn secondary sm" data-page="${esc(id)}">Open playbooks →</button></div></article>`
            ).join('') +
          `</div></section>` +
        `<section class="ws-section"><div class="ws-section-head"><h3>System Readiness</h3></div>` +
          `<article class="card">` +
            `<div class="kv-row"><span>AI Provider</span><strong>${data.ai ? 'Ollama Cloud connected' : 'Workers AI fallback only'}</strong></div>` +
            `<div class="kv-row"><span>Code Runner</span><strong>${r.connected ? 'Heartbeat OK' : r.enabled ? 'Queue ready (awaiting heartbeat)' : 'Paused'}</strong></div>` +
            `<div class="kv-row"><span>Autonomous Brain</span><strong>${b.running ? 'Review running' : b.enabled ? 'Scheduled' : 'Paused'}</strong></div>` +
            `<div class="kv-row"><span>Indexed Repository Files</span><strong>${b.indexedFiles || 0} / ${b.eligibleFiles || 0}</strong></div>` +
            `<div class="kv-row"><span>Last Repo Check</span><strong>${esc(safeDate(b.lastChecked))}</strong></div>` +
          `</article></section>` +
      `</div></div>`;
}

function renderDepartment(v) {
  const dept = DEPARTMENTS.find(d => d[0] === page);
  if (!dept) return false;
  const [, title, desc, ids, links] = dept;
  const items = ids.map(id => (data.skills || []).find(s => s.id === id)).filter(Boolean);
  v.innerHTML =
    `<div class="ws-page">` +
      `<div class="ws-head"><div><h1>${esc(title)}</h1><p class="ws-sub">${esc(desc)}</p></div>` +
      `<div class="btn-row">${links.map(l => `<button type="button" class="btn secondary sm" data-page="${esc(l)}">${esc(PAGES.find(p => p[0] === l)?.[1] || l)}</button>`).join('')}<button type="button" class="btn primary sm" data-page="chat">Open Chat</button></div></div>` +
      `<div class="ws-body">` +
        `<div class="callout">Planning playbooks use verified repository evidence and connected read-only data. No external actions are triggered automatically.</div>` +
        `<div class="card-grid">` +
          (items.map(s =>
            `<article class="card ${s.enabled === false ? 'is-disabled' : ''}"><div class="card-top"><span class="badge">${esc(s.category)}</span></div>` +
            `<h4 class="card-title">${esc(s.title)}</h4><p class="card-desc line-clamp-3">${esc(s.content || s.description || '')}</p>` +
            `<div class="card-foot"><button type="button" class="btn primary sm" data-use="${esc(s.id)}" ${s.enabled === false ? 'disabled' : ''}>Use in chat</button></div></article>`
          ).join('') || '<div class="empty-state"><strong>No playbooks found</strong><p>Open Skills &amp; Plugins to manage playbooks.</p></div>') +
        `</div></div></div>`;
  return true;
}

// ── Main Render Orchestrator ─────────────────────────────────────────────────
function renderView() {
  const v = $('#view');
  if (!v || !data) return;
  v.className = 'canvas';
  if (page === 'chat') { renderChat(v); return; }
  if (page === 'tasks') { renderTasksHub(v); return; }
  if (page === 'attention') {
    const workspaceUrl = voice?.workspaceUrl || DEFAULT_WORKSPACE_VOICE_URL;
    v.innerHTML = `<div class="ws-page">${renderAwarenessHubHTML(data, { awarenessTab, workspaceUrl })}</div>`;
    return;
  }
  if (page === 'runner') { renderRunnerHub(v); return; }
  if (page === 'missions') { renderMissions(v); return; }
  if (page === 'knowledge') { renderKnowledgeHub(v); return; }
  if (page === 'skills') {
    v.innerHTML = `<div class="ws-page">${renderSkillsHubHTML(data, { pluginTab, pluginQuery })}</div>`;
    return;
  }
  if (page === 'settings') {
    v.innerHTML = `<div class="ws-page">${renderSettingsHubHTML(data, {
      tab: settingsTab,
      upgradePanelHTML: upgradePanelHTML(),
      capabilitiesPanelHTML: capabilitiesPanelHTML(),
      voiceSettingsHTML: voice.settingsHTML(),
      modelsPanelHTML: modelsCardHTML(),
      connectionsPanelHTML: settingsTab === 'connections' ? connectionsPanelHTML() : '',
    })}</div>`;
    return;
  }
  if (renderDepartment(v)) return;
  renderOverview(v);
}

function render() {
  if (data) {
    voice.setAuthenticated(true);
    voice.setEnabled(isVoiceToolEnabled());
    if (selectedSkill && !enabledSkills().some(s => s.id === selectedSkill)) selectedSkill = '';
  }
  renderSidebar();
  renderTopbar();
  if (!data) return;
  renderView();
  renderInspector();
}

async function refresh() {
  data = await api('state?thread=' + encodeURIComponent(activeThread));
  render();
}

// ── Threads & Chat Streaming ─────────────────────────────────────────────────
async function openThread(id) {
  if (busy || threadLoading) {
    toast('Finish the current response before switching chats.');
    return;
  }
  threadLoading = true;
  const prev = activeThread;
  try {
    const next = await api('state?thread=' + encodeURIComponent(id));
    activeThread = id;
    data = next;
    selectedSkill = '';
    slashConnection = null;
    pendingFiles = [];
    navigate('chat');
    $('#chat-input')?.focus();
  } catch (e) {
    activeThread = prev;
    toast(e.message);
  } finally {
    threadLoading = false;
  }
}

let liveFrame = 0;
function paintLive() {
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => {
    liveFrame = 0;
    const log = $('#chat-log');
    if (!log || page !== 'chat') return;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 140;
    const existing = log.querySelector('#live-reply');
    if (existing && liveReply) {
      const head = existing.querySelector('.message-head');
      if (head) head.innerHTML = `<span>JARVIS</span>${liveStatus ? `<small>${esc(liveStatus)}</small>` : ''}`;
      const prose = existing.querySelector('.message-prose');
      if (prose) prose.innerHTML = formatReply(liveReply);
    } else {
      const current = log.querySelector('#live-reply, .thinking-row');
      const holder = document.createElement('div');
      holder.innerHTML = liveReplyHTML();
      const next = holder.firstElementChild;
      if (current) current.replaceWith(next);
      else log.append(next);
    }
    if (nearBottom) log.scrollTop = log.scrollHeight;
  });
}

async function streamChat(payload) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-jarvis-request': '1', accept: 'text/event-stream' },
    body: JSON.stringify({ ...payload, stream: true }),
  });
  if (!(res.headers.get('content-type') || '').includes('text/event-stream')) {
    let d;
    try { d = await res.json(); } catch { throw Object.assign(Error('Connection interrupted.'), { interrupted: true }); }
    if (!res.ok) {
      if (res.status === 401) await session();
      throw Error(d.error || 'Request failed.');
    }
    return d;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let saved = null;
  const handle = (event, d) => {
    if (event === 'saved') { saved = d.message || true; return; }
    if (event === 'status') { liveStatus = d.text || ''; paintLive(); return; }
    if (event === 'delta') { liveReply += d.text || ''; liveStatus = ''; paintLive(); return; }
    if (event === 'reset') { liveReply = ''; paintLive(); return; }
    if (event === 'done') return { done: d };
    if (event === 'error') throw Object.assign(Error(d.error || 'Request failed.'), { saved });
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = (raw.match(/^event: (.+)$/m) || [])[1];
        const line = (raw.match(/^data: (.*)$/m) || [])[1];
        if (!event || line === undefined) continue;
        const out = handle(event, JSON.parse(line));
        if (out?.done) return out.done;
      }
    }
  } catch (e) {
    if (e.saved !== undefined) throw e;
  }
  throw Object.assign(Error('Connection interrupted. Checking for saved reply…'), { interrupted: true, saved });
}

async function recoverReply(thread, since, messageId) {
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 3000));
    if (activeThread !== thread) return false;
    let next;
    try { next = await api('state?thread=' + encodeURIComponent(thread)); } catch { continue; }
    const last = next.messages.at(-1);
    const settled = typeof messageId === 'string' && next.messages.some(m => m.id === messageId && m.role === 'assistant');
    if (settled || (!(typeof messageId === 'string') && next.messages.length > since && last?.role === 'assistant')) {
      liveReply = '';
      liveStatus = '';
      data = next;
      render();
      return true;
    }
  }
  return false;
}

async function send(message, runCode = false, connection = slashConnection, attachments = []) {
  if (busy || threadLoading || !data) return;
  const content = (message ?? $('#chat-input')?.value ?? '').trim();
  if (!content) return;

  busy = true;
  voice.setBusy(true);
  const skillInput = $('#chat-skill');
  if (skillInput) selectedSkill = skillInput.value;
  const usedFiles = attachments.length ? attachments : [];
  let draft = null;

  try {
    if (activeThread === 'new') {
      const created = await post('threads', {});
      activeThread = created.id;
      data.threads = [created, ...(data.threads || [])];
    }
    if (page !== 'chat') navigate('chat');
    else history.replaceState({}, '', urlFor('chat'));

    draft = {
      role: 'user',
      content: usedFiles.length ? `${content}\nAttached: ${usedFiles.map(f => f.name).join(', ')}` : content,
      created_at: new Date().toISOString(),
    };
    data.messages.push(draft);
    pendingFiles = [];
    slashConnection = null;
    liveReply = '';
    liveStatus = '';
    render();

    const sentThread = activeThread;
    const sentCount = data.messages.length;
    let reply;
    const payload = chatExternalModel
      ? { message: content, thread: activeThread, chatModel: chatExternalModel, confirmExternal: true }
      : { message: content, skill: selectedSkill, execute: runCode, connection, thread: activeThread, attachments: usedFiles };
    try {
      reply = await streamChat(payload);
    } catch (e) {
      if (e.interrupted) {
        toast(e.message);
        liveStatus = 'Reconnecting…';
        paintLive();
        if (await recoverReply(sentThread, sentCount, e.saved)) return;
        throw Error('Reply not saved yet. Your message is preserved; refresh shortly or send again.');
      }
      throw e;
    }

    if (reply.gstack?.skill) {
      const chosen = enabledSkills().find(s => s.origin === 'gstack' && s.command === reply.gstack.skill);
      if (chosen) selectedSkill = chosen.id;
    }
    liveReply = '';
    liveStatus = '';
    await refresh();
    voice.reply(reply.reply);
  } catch (e) {
    liveReply = '';
    liveStatus = '';
    try { await refresh(); } catch {
      if (data && draft) data.messages = data.messages.filter(m => m !== draft);
    }
    toast(e.message);
    const input = $('#chat-input');
    if (input) { input.value = content; autoResizeTextarea(input); }
  } finally {
    busy = false;
    liveReply = '';
    liveStatus = '';
    voice.setBusy(false);
    $('.thinking-row')?.remove();
    const b = $('#send');
    if (b) { b.disabled = false; b.textContent = '↑'; }
  }
}

// ── Actions & Auth Session ───────────────────────────────────────────────────
async function saveConnection(form) {
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const v = Object.fromEntries(new FormData(form));
    await post('connections', { id: form.dataset.connection, resource: v.resource, secret: v.secret });
    form.reset();
    await refresh();
    toast('Connection verified and saved.');
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
}

async function connectionAction(btn) {
  const id = btn.dataset.id;
  btn.disabled = true;
  try {
    if (btn.dataset.connectionAction === 'disconnect') {
      if (!confirm('Remove the saved credential from JARVIS? Revoke it at the provider separately.')) return;
      await post('connections/disconnect', { id });
      await refresh();
      toast('Saved credential removed.');
      return;
    }
    if (btn.dataset.connectionAction === 'review') {
      selectedSkill = 'tool-health';
      navigate('chat');
      await send(`Review the selected ${id} connection result and recommend next actions.`, false, id);
      return;
    }
    const r = await post('connections/check', { id });
    const el = $('#connection-' + id);
    if (el) { el.textContent = JSON.stringify(r, null, 2); el.hidden = false; }
    toast(id === 'ollama' ? 'Ollama connection verified.' : 'Read-only connection verified.');
  } finally {
    btn.disabled = false;
  }
}

async function runnerAction(btn) {
  btn.disabled = true;
  try {
    const action = btn.dataset.runner;
    if (action === 'check') {
      await post('runner/check', { profile: $('#runner-profile')?.value || 'smoke' });
      toast('Checks queued for the runner.');
    } else if (action === 'pause' || action === 'enable') {
      await post('runner/settings', { enabled: action === 'enable' });
      toast(action === 'enable' ? 'Runner queue enabled.' : 'Runner queue paused.');
    } else if (action === 'cancel') {
      await post('runner/cancel', { id: btn.dataset.id });
      toast('Queued job cancelled.');
    }
    data.runner = await api('runner');
    data.runnerPollError = null;
    if (page === 'runner') renderRunnerHub($('#view'));
    renderSidebar();
  } finally {
    btn.disabled = false;
  }
}

async function brainAction(btn) {
  const action = btn.dataset.brain;
  btn.disabled = true;
  try {
    if (action === 'run') {
      btn.textContent = 'Review running…';
      data.brain.running = true;
      const res = await post('brain/run', {});
      toast(res.status === 'failed' || res.status === 'budget_limit' ? res.error : 'Autonomous review completed.');
    } else if (action === 'pause' || action === 'enable') {
      await post('brain/settings', { enabled: action === 'enable' });
      toast(action === 'enable' ? 'Autonomous brain enabled.' : 'Autonomous brain paused.');
    }
    data.brain = await api('brain');
    data.brainPollError = null;
    if (page === 'runner') renderRunnerHub($('#view'));
    renderInspector();
  } finally {
    btn.disabled = false;
  }
}

async function missionControl(btn) {
  const action = btn.dataset.missionCtl;
  const id = btn.dataset.id;
  if (action === 'cancel' && !confirm('Cancel this mission? This cannot be undone.')) return;
  btn.disabled = true;
  try {
    const m = await post('missions/' + id + '/control', { action });
    const idx = (data.missions || []).findIndex(x => x.id === id);
    if (idx >= 0) data.missions[idx] = m;
    renderMissions($('#view'));
    toast({ pause: 'Mission paused.', resume: 'Mission resumed.', cancel: 'Mission cancelled.' }[action] || 'Mission updated.');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function submitMission(form) {
  const btn = form.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    const objective = form.elements.objective.value.trim();
    const rows = [...form.querySelectorAll('.mission-step-row')];
    const steps = rows.map(r => ({
      kind: r.querySelector('[name="stepKind"]').value,
      task: r.querySelector('[name="stepTask"]').value.trim(),
    })).filter(s => s.task);
    if (!steps.length) { toast('Add at least one step with a description.'); return; }
    const payload = { objective, steps };
    if (form.elements.hours.value) payload.hours = Number(form.elements.hours.value);
    if (form.elements.maxSlices.value) payload.maxSlices = Number(form.elements.maxSlices.value);
    if (form.elements.maxRepairs.value !== '') payload.maxRepairs = Number(form.elements.maxRepairs.value);
    if (form.elements.baseSha.value.trim()) payload.baseSha = form.elements.baseSha.value.trim();
    const m = await post('missions', payload);
    data.missions = Array.isArray(data.missions) ? [m, ...data.missions] : [m];
    renderMissions($('#view'));
    toast('Mission created.');
  } catch (err) {
    toast(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function session() {
  const s = await api('session');
  setup = s.setup;
  const dialog = $('#auth-dialog');
  if (!s.authenticated) {
    data = null;
    voice.setAuthenticated(false);
    renderTopbar();
    if (dialog && !dialog.open) dialog.showModal();
    $('#auth-title').textContent = setup ? 'Activate JARVIS.' : 'Welcome back, Jack.';
    $('#auth-copy').textContent = setup ? 'Enter your activation code and choose a password (12+ characters).' : 'Sign in to your private RootCause workstation.';
    $('#activation-label').hidden = !setup;
    $('#activation-code').required = setup;
    $('#auth-password').minLength = setup ? 12 : 1;
    $('#auth-password').autocomplete = setup ? 'new-password' : 'current-password';
    $('#auth-submit').textContent = setup ? 'Activate JARVIS' : 'Sign in';
    $('#auth-footnote').textContent = setup ? 'Use the one-time activation code from your deployment setup file.' : 'Your workspace is private. Your password stays yours.';
  } else {
    if (dialog?.open) dialog.close();
    await refresh();
  }
}

// ── Global Event Listeners ───────────────────────────────────────────────────
$('#auth-dialog')?.addEventListener('cancel', e => e.preventDefault());
$('#auth-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#auth-submit');
  btn.disabled = true;
  $('#auth-error').textContent = '';
  try {
    await post(setup ? 'setup' : 'login', {
      code: $('#activation-code').value.trim(),
      password: $('#auth-password').value,
    });
    $('#auth-password').value = '';
    $('#activation-code').value = '';
    $('#auth-dialog').close();
    await refresh();
    toast('Signed in to JARVIS.');
  } catch (err) {
    $('#auth-error').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$('#rename-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const id = f.elements.id.value;
  const title = f.elements.title.value.trim();
  if (!id || !title) return;
  try {
    await patch('threads/' + encodeURIComponent(id), { action: 'rename', title });
    $('#rename-dialog').close();
    await refresh();
    toast('Chat renamed.');
  } catch (err) {
    toast(err.message);
  }
});

document.addEventListener('click', async e => {
  const target = e.target.closest('button, a');
  if (modelMenuOpen && !e.target.closest('.model-picker-wrap')) closeModelPopover();
  if (!target) return;

  try {
    if (target.id === 'drawer-toggle' || target.id === 'sidebar-collapse') { toggleDrawer(); return; }
    if (target.id === 'drawer-backdrop') { closeDrawer(); return; }
    if (target.id === 'inspector-toggle') { inspectorOpen = !inspectorOpen; renderTopbar(); renderInspector(); return; }
    if (target.id === 'inspector-close') { inspectorOpen = false; renderTopbar(); renderInspector(); return; }
    if (target.id === 'model-pill-btn') {
      modelMenuOpen = !modelMenuOpen;
      $('#model-popover').hidden = !modelMenuOpen;
      target.setAttribute('aria-expanded', String(modelMenuOpen));
      return;
    }
    if (target.dataset.quickModel) {
      closeModelPopover();
      chatExternalModel = '';
      const model = target.dataset.quickModel;
      if (model === data?.model) { render(); return; }
      toast('Verifying ' + model + '…');
      const r = await post('model', { model });
      await refresh();
      toast('Switched model to ' + ((r.result && r.result.label) || r.model) + '.');
      return;
    }
    if (target.dataset.externalModel) {
      closeModelPopover();
      chatExternalModel = target.dataset.externalModel;
      selectedSkill = '';
      slashConnection = null;
      pendingFiles = [];
      render();
      toast('Switched to single-turn external text model (' + chatExternalModel + ').');
      return;
    }
    if (target.dataset.clearExternal) {
      chatExternalModel = '';
      render();
      return;
    }
    if (target.dataset.action === 'new-chat') { await openThread('new'); return; }
    if (target.dataset.thread) { await openThread(target.dataset.thread); return; }
    if (target.dataset.pinThread) {
      await patch('threads/' + encodeURIComponent(target.dataset.pinThread), { action: 'pin', pinned: target.dataset.pinNext === '1' });
      await refresh();
      toast(target.dataset.pinNext === '1' ? 'Chat pinned.' : 'Chat unpinned.');
      return;
    }
    if (target.dataset.renameThread) {
      const t = (data?.threads || []).find(x => x.id === target.dataset.renameThread);
      const dlg = $('#rename-dialog');
      const f = $('#rename-form');
      if (t && dlg && f) {
        f.elements.id.value = t.id;
        f.elements.title.value = t.title;
        dlg.showModal();
        f.elements.title.select();
      }
      return;
    }
    if (target.dataset.trashThread) {
      const id = target.dataset.trashThread;
      if (!confirm('Move this conversation to Trash? You can restore it anytime from Trash.')) return;
      await patch('threads/' + encodeURIComponent(id), { action: 'trash', confirm: true });
      if (activeThread === id) activeThread = 'new';
      await refresh();
      toast('Chat moved to Trash.');
      return;
    }
    if (target.dataset.restoreThread) {
      await patch('threads/' + encodeURIComponent(target.dataset.restoreThread), { action: 'restore' });
      await refresh();
      toast('Chat restored from Trash.');
      return;
    }
    if (target.dataset.branchReply) {
      if (activeThread === 'new') return;
      const branched = await post('threads/' + encodeURIComponent(activeThread) + '/branch', { messageId: target.dataset.branchReply });
      await openThread(branched.id);
      toast('Branched into a new chat.');
      return;
    }
    if (target.dataset.workVerify) {
      if (!confirm('Run isolated laptop verification checks for these exact edits?')) return;
      target.disabled = true;
      try {
        await post('chat/work/verify', { id: target.dataset.workVerify, thread: activeThread, confirm: true });
        await refresh();
        toast('Laptop verification checks queued.');
      } finally { target.disabled = false; }
      return;
    }
    if (target.dataset.externalDisconnect) {
      const id = target.dataset.externalDisconnect;
      if (!confirm('Remove the saved ' + id + ' API key? Revoke it at the provider separately.')) return;
      await post('model-providers/disconnect', { id, confirm: true });
      if (chatExternalModel === id) chatExternalModel = '';
      await refresh();
      toast('Removed saved ' + id + ' credential.');
      return;
    }
    if (target.dataset.copyReply !== undefined) {
      const m = data?.messages?.[Number(target.dataset.copyReply)];
      if (m) { await navigator.clipboard.writeText(m.content); toast('Reply copied.'); }
      return;
    }
    if (target.dataset.speakReply !== undefined) {
      const m = data?.messages?.[Number(target.dataset.speakReply)];
      if (m) voice.speakNow(m.content);
      return;
    }
    if (target.dataset.copyCode) {
      const code = target.closest('.code-block')?.querySelector('pre code')?.textContent || '';
      await navigator.clipboard.writeText(code);
      target.textContent = 'Copied ✓';
      setTimeout(() => { target.textContent = 'Copy code'; }, 1600);
      return;
    }
    if (target.dataset.clearSkill) {
      selectedSkill = '';
      const sel = $('#chat-skill');
      if (sel) sel.value = '';
      $('#composer-chips').innerHTML = composerChipsHTML();
      return;
    }
    if (target.dataset.clearConn) {
      slashConnection = null;
      $('#composer-chips').innerHTML = composerChipsHTML();
      return;
    }
    if (target.dataset.removeFile !== undefined) {
      pendingFiles.splice(Number(target.dataset.removeFile), 1);
      $('#composer-chips').innerHTML = composerChipsHTML();
      return;
    }
    if (target.dataset.workTab) { workTab = target.dataset.workTab; history.replaceState({}, '', urlFor('tasks')); renderView(); return; }
    if (target.dataset.runnerTab) { runnerTab = target.dataset.runnerTab; history.replaceState({}, '', urlFor('runner')); renderView(); return; }
    if (target.dataset.knowledgeTab) { knowledgeTab = target.dataset.knowledgeTab; history.replaceState({}, '', urlFor('knowledge')); renderView(); return; }
    if (target.dataset.awarenessTab) {
      awarenessTab = target.dataset.awarenessTab === 'capabilities' ? 'capabilities' : 'inbox';
      history.replaceState({}, '', urlFor('attention'));
      renderView();
      return;
    }
    if (target.dataset.attentionMute) {
      target.disabled = true;
      try {
        await post('attention/mute', { id: target.dataset.attentionMute });
        await refresh();
        toast('Attention item muted.');
      } finally { target.disabled = false; }
      return;
    }
    if (target.dataset.settingsTab) { settingsTab = target.dataset.settingsTab; history.replaceState({}, '', urlFor('settings')); renderView(); return; }
    if (target.dataset.pluginTab) { pluginTab = target.dataset.pluginTab; renderView(); return; }
    if (target.dataset.pluginToggle) {
      target.disabled = true;
      try {
        await post('plugins/toggle', { id: target.dataset.pluginToggle, enabled: target.dataset.pluginNext === '1' });
        await refresh();
        toast('Updated ' + target.dataset.pluginToggle + '.');
      } finally {
        target.disabled = false;
      }
      return;
    }
    if (target.dataset.slashFill) {
      navigate('chat');
      const inp = $('#chat-input');
      if (inp) { inp.value = target.dataset.slashFill; autoResizeTextarea(inp); inp.focus(); }
      return;
    }
    if (target.dataset.deleteSkill) {
      if (!confirm('Remove or reset skill ' + target.dataset.deleteSkill + '?')) return;
      await del('skills/' + encodeURIComponent(target.dataset.deleteSkill));
      await refresh();
      toast('Skill updated.');
      return;
    }
    if (target.dataset.upgradeDecision) {
      if (!confirm('Confirm this exact proposal decision?')) return;
      await post('upgrade/decision', { id: target.dataset.id, action: target.dataset.upgradeDecision, confirm: true });
      await refresh();
      toast('Decision recorded.');
      return;
    }
    if (target.dataset.connectionAction) { await connectionAction(target); return; }
    if (target.dataset.businessPulse) {
      target.disabled = true;
      try {
        const r = await post('connections/pulse', {});
        if (r.skipped) {
          // Do not replace the last successful detail pane with a permanent skip payload.
          pulseSkipNote = r.reason || 'skipped';
        } else {
          pulseResultView = r;
          pulseSkipNote = null;
        }
        await refresh();
        toast(r.skipped ? 'Pulse skipped: ' + r.reason : 'Business pulse finished.');
      } finally {
        target.disabled = false;
      }
      return;
    }
    if (target.dataset.runner) { await runnerAction(target); return; }
    if (target.dataset.brain) { await brainAction(target); return; }
    if (target.dataset.missionCtl) { await missionControl(target); return; }
    if (target.dataset.missionStep) {
      const box = $('#mission-steps');
      if (!box) return;
      if (target.dataset.missionStep === 'add') box.insertAdjacentHTML('beforeend', missionStepRowHTML('inspect'));
      else {
        const row = target.closest('.mission-step-row');
        if (row && box.querySelectorAll('.mission-step-row').length > 1) row.remove();
        else toast('A mission needs at least one step.');
      }
      return;
    }
    if (target.dataset.missionRefresh) { data.missions = undefined; renderMissions($('#view')); return; }
    if (target.dataset.page) {
      e.preventDefault();
      if (target.dataset.openSettingsTab) settingsTab = target.dataset.openSettingsTab;
      navigate(target.dataset.page);
      return;
    }
    if (target.dataset.prompt) { await send(target.dataset.prompt); return; }
    if (target.dataset.use) {
      selectedSkill = target.dataset.use;
      navigate('chat');
      $('#chat-input')?.focus();
      toast('Skill selected for chat.');
      return;
    }
    if (target.dataset.edit || target.dataset.action === 'new-skill') {
      const s = (data?.skills || []).find(x => x.id === target.dataset.edit) || { id: '', title: '', category: 'Custom', content: '' };
      const f = $('#edit-form');
      for (const k of ['id', 'title', 'category', 'content']) f.elements[k].value = s[k] || '';
      $('#edit-title').textContent = s.id ? 'Edit skill' : 'Create custom skill';
      $('#edit-dialog').showModal();
      return;
    }
    if (target.id === 'close-editor') { $('#edit-dialog')?.close(); return; }
    if (target.id === 'close-rename') { $('#rename-dialog')?.close(); return; }
    if (target.dataset.decision) {
      await patch('approvals/' + target.dataset.id, { status: target.dataset.decision });
      await refresh();
      toast('Decision saved.');
      return;
    }
    if (target.dataset.check) {
      target.disabled = true;
      try {
        const r = await api('integrations/' + target.dataset.check);
        const el = $('#' + target.dataset.check + '-result');
        if (el) {
          el.hidden = false;
          el.textContent = target.dataset.check === 'github'
            ? (r.pulls.length ? r.pulls.map(p => `#${p.number} · ${p.title}`).join('\n') : 'Connected. No open pull requests.')
            : formatStripeCheck(r);
        }
      } finally {
        target.disabled = false;
      }
      return;
    }
    if (target.dataset.action === 'logout') {
      if (busy || threadLoading) { toast('Finish the current request before signing out.'); return; }
      voice.setAuthenticated(false);
      await post('logout', {});
      data = null;
      activeThread = 'new';
      threadSearch = '';
      closeDrawer();
      renderSidebar();
      await session();
      return;
    }
    if (target.id === 'voice-input') { voice.dictate(); return; }
  } catch (err) {
    toast(err.message);
  }
});

document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'chat-personalization-form') {
    e.preventDefault();
    try {
      await post('settings/personal', {
        assistantName: f.elements.assistantName.value.trim(),
        yourName: f.elements.yourName.value.trim(),
        replyStyle: f.elements.replyStyle.value,
      });
      await refresh();
      toast('Personal preferences saved.');
    } catch (err) { toast(err.message); }
    return;
  }
  if (f.matches('form[data-external-provider]')) {
    e.preventDefault();
    const b = f.querySelector('button[type="submit"]');
    b.disabled = true;
    try {
      const r = await post('model-providers', {
        id: f.dataset.externalProvider,
        model: f.elements.model.value.trim(),
        secret: f.elements.secret.value.trim(),
      });
      f.elements.secret.value = '';
      await refresh();
      toast('Verified ' + r.provider + ' model ' + r.model + ' and saved key.');
    } catch (err) { toast(err.message); } finally { b.disabled = false; }
    return;
  }
  if (f.id === 'jarvis-fallback-form') {
    e.preventDefault();
    try { await post('settings', { allowWorkersAiFallback: f.elements.allowWorkersAiFallback.checked }); await refresh(); toast('Fallback policy saved.'); }
    catch (err) { toast(err.message); }
    return;
  }
  if (f.id === 'jarvis-limits-form') {
    e.preventDefault();
    try {
      await post('settings', {
        runnerEnabled: f.elements.runnerEnabled.checked,
        brainEnabled: f.elements.brainEnabled.checked,
        businessPulseEnabled: f.elements.businessPulseEnabled.checked,
        limitsEnabled: f.elements.limitsEnabled.checked,
        maxConcurrentJobs: Number(f.elements.maxConcurrentJobs.value),
        maxDailyCodeJobs: Number(f.elements.maxDailyCodeJobs.value),
        maxDailyGstackRuns: Number(f.elements.maxDailyGstackRuns.value),
        missionDefaultHours: Number(f.elements.missionDefaultHours.value),
        missionDefaultMaxSlices: Number(f.elements.missionDefaultMaxSlices.value),
        missionDefaultMaxRepairs: Number(f.elements.missionDefaultMaxRepairs.value),
      });
      await refresh();
      toast('Execution guardrails saved.');
    } catch (err) { toast(err.message); }
    return;
  }
  if (f.id === 'upgrade-settings') {
    e.preventDefault();
    if (!confirm('Save these execution permissions?')) return;
    try { await post('upgrade/settings', { mode: f.elements.mode.value, paused: f.elements.paused.checked, confirm: true }); await refresh(); toast('Execution mode saved.'); }
    catch (err) { toast(err.message); }
    return;
  }
  if (f.id === 'model-select-form') {
    e.preventDefault();
    const b = f.querySelector('button[type="submit"]');
    b.disabled = true;
    try {
      const r = await post('model', { model: f.elements.model.value });
      await refresh();
      toast('Model verified and active: ' + ((r.result && r.result.label) || r.model) + '.');
    } catch (err) { toast(err.message); } finally { b.disabled = false; }
    return;
  }
  if (f.matches('form[data-connection]')) { e.preventDefault(); await saveConnection(f); return; }
  if (f.id === 'mission-form') { e.preventDefault(); await submitMission(f); return; }
  if (!['chat-form', 'task-form', 'memory-form', 'proposal-form', 'edit-form', 'github-form', 'stripe-form', 'runner-code-form'].includes(f.id)) return;
  e.preventDefault();

  if (f.id === 'runner-code-form') {
    const message = f.elements.message.value.trim();
    navigate('chat');
    await send(message, true);
    return;
  }
  if (f.id === 'chat-form') {
    const totalBytes = pendingFiles.reduce((n, file) => n + file.size, 0);
    if (pendingFiles.length > 3 || totalBytes > 24000) {
      toast('Attach up to 3 files, 24 KB total.');
      return;
    }
    try {
      const attachments = await Promise.all(pendingFiles.map(async file => ({ name: file.name, content: await file.text() })));
      await send(undefined, false, slashConnection, attachments);
    } catch (err) { toast(err.message); }
    return;
  }
  const b = f.querySelector('button[type="submit"], button:not([type])');
  if (b) b.disabled = true;
  try {
    const values = Object.fromEntries(new FormData(f));
    const paths = {
      'task-form': 'tasks', 'memory-form': 'memory', 'proposal-form': 'approvals',
      'edit-form': 'skills', 'github-form': 'integrations', 'stripe-form': 'integrations',
    };
    if (f.id === 'github-form') values.id = 'github';
    if (f.id === 'stripe-form') values.id = 'stripe';
    await post(paths[f.id], values);
    if (f.id === 'edit-form') $('#edit-dialog')?.close();
    await refresh();
    toast('Saved to workspace.');
  } catch (err) {
    toast(err.message);
  } finally {
    if (b) b.disabled = false;
  }
});

document.addEventListener('input', e => {
  if (e.target.id === 'thread-search') {
    threadSearch = e.target.value;
    const list = $('#thread-list');
    if (list) list.innerHTML = historyRowsHTML();
    return;
  }
  if (e.target.id === 'plugin-search-input') {
    const pos = e.target.selectionStart;
    pluginQuery = e.target.value;
    renderView();
    const next = $('#plugin-search-input');
    if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
    return;
  }
  if (e.target.id === 'conn-search-input') {
    const pos = e.target.selectionStart;
    connQuery = e.target.value;
    renderView();
    const next = $('#conn-search-input');
    if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
  }
});

document.addEventListener('change', async e => {
  if (e.target.id === 'chat-skill') {
    selectedSkill = e.target.value;
    slashConnection = null;
    const chips = $('#composer-chips');
    if (chips) chips.innerHTML = composerChipsHTML();
    return;
  }
  if (e.target.id === 'chat-files') {
    const chosen = [...(e.target.files || [])];
    e.target.value = '';
    const merged = [...pendingFiles, ...chosen].slice(0, 3);
    if (merged.reduce((n, f) => n + f.size, 0) > 24000) {
      toast('Total attachment size must be 24 KB or less.');
      return;
    }
    pendingFiles = merged;
    const chips = $('#composer-chips');
    if (chips) chips.innerHTML = composerChipsHTML();
    return;
  }
  if (e.target.dataset.task) {
    try { await patch('tasks/' + e.target.dataset.task, { status: e.target.value }); await refresh(); }
    catch (err) { toast(err.message); }
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (modelMenuOpen) { closeModelPopover(); return; }
    if (drawerOpen) { closeDrawer(); $('#drawer-toggle')?.focus(); return; }
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    toggleDrawer();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'i' && page === 'chat') {
    e.preventDefault();
    inspectorOpen = !inspectorOpen;
    renderTopbar();
    renderInspector();
    return;
  }
  if (e.altKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    openThread('new');
    return;
  }
  if (e.target.id === 'chat-input' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('#chat-form')?.requestSubmit();
  }
});

// ── Clock & Background Polling ───────────────────────────────────────────────
function updateClock() {
  const el = $('#clock');
  if (!el) return;
  el.textContent = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Adelaide',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date()) + ' ADL';
}
updateClock();
setInterval(updateClock, 60000);

setInterval(() => {
  if (!data || page !== 'runner') return;
  if (runnerTab === 'brain' && data.brain?.running) {
    api('brain').then(b => {
      data.brain = b;
      data.brainPollError = null;
      if (page === 'runner' && runnerTab === 'brain') renderRunnerHub($('#view'));
    }).catch(e => {
      data.brainPollError = e.message || 'Brain status refresh failed.';
      if (page === 'runner' && runnerTab === 'brain') renderRunnerHub($('#view'));
    });
  } else if (runnerTab === 'queue') {
    const runnerFormFocused = () => !!$('#runner-code-form textarea')?.matches(':focus');
    const showRunnerPollBanner = (msg) => {
      const body = $('#view .ws-body');
      if (!body) return;
      let banner = body.querySelector('.form-error[role="alert"]');
      if (!msg) {
        banner?.remove();
        return;
      }
      if (!banner) {
        banner = document.createElement('p');
        banner.className = 'form-error';
        banner.setAttribute('role', 'alert');
        const tabs = body.querySelector('.pill-tabs');
        if (tabs?.nextSibling) body.insertBefore(banner, tabs.nextSibling);
        else body.prepend(banner);
      }
      banner.textContent = `Status refresh failed: ${msg}. Showing the last known state — tap Refresh to retry.`;
    };
    api('runner').then(r => {
      data.runner = r;
      data.runnerPollError = null;
      if (page !== 'runner' || runnerTab !== 'queue') return;
      if (runnerFormFocused()) showRunnerPollBanner(null);
      else renderRunnerHub($('#view'));
    }).catch(e => {
      data.runnerPollError = e.message || 'Runner status refresh failed.';
      if (page !== 'runner' || runnerTab !== 'queue') return;
      // Same focus guard as success: full re-render rebuilds the textarea and drops the draft.
      if (runnerFormFocused()) showRunnerPollBanner(data.runnerPollError);
      else renderRunnerHub($('#view'));
    });
  }
}, 10000);

let gstackPolling = false;
setInterval(async () => {
  if (gstackPolling || busy || threadLoading || !data || page !== 'chat' || !(data.gstack?.runs || []).some(r => ['queued', 'running'].includes(r.status))) return;
  gstackPolling = true;
  const thread = activeThread;
  try {
    const runs = await api('gstack/runs?thread=' + encodeURIComponent(thread));
    if (thread !== activeThread || busy || threadLoading) return;
    const completed = runs.some(r => ['passed', 'published', 'needs_input', 'failed'].includes(r.status) && (data.gstack?.runs || []).some(old => old.id === r.id && ['queued', 'running'].includes(old.status)));
    if (completed) {
      const input = $('#chat-input');
      const draft = input?.value || '';
      const focused = document.activeElement === input;
      await refresh();
      const next = $('#chat-input');
      if (next) { next.value = draft; autoResizeTextarea(next); if (focused) next.focus(); }
    } else {
      data.gstack.runs = runs;
      const progress = $('#agent-progress');
      if (progress) progress.outerHTML = agentProgressHTML();
    }
  } catch {} finally { gstackPolling = false; }
}, 10000);

let chatWorkPolling = false;
setInterval(async () => {
  if (chatWorkPolling || busy || threadLoading || !data || page !== 'chat' || document.hidden || !(data.chatWork || []).some(x => x.status === 'queued' || x.status === 'running')) return;
  chatWorkPolling = true;
  const thread = activeThread;
  const snapshot = data;
  try {
    const work = await api('chat/work?thread=' + encodeURIComponent(thread));
    if (thread !== activeThread || page !== 'chat' || snapshot !== data || busy || threadLoading) return;
    if (JSON.stringify(work) === JSON.stringify(data.chatWork)) return;
    data.chatWork = work;
    const region = $('#chat-work');
    if (region) region.outerHTML = chatWorkHTML();
  } catch {} finally { chatWorkPolling = false; }
}, 5000);

// ── Boot ─────────────────────────────────────────────────────────────────────
activeThread = threadFromURL();
routePage();
syncDrawer();
matchMedia('(max-width:760px)').addEventListener('change', closeDrawer);

const voice = createVoiceAssistant({
  send,
  toast,
  onState: () => {},
  onReplies: value => { voiceEnabled = value; },
  onTranscript: value => {
    const input = $('#chat-input');
    if (input) { input.value = value; autoResizeTextarea(input); }
  },
  openChat: () => navigate('chat'),
});

window.addEventListener('popstate', async () => {
  if (busy || threadLoading) {
    history.replaceState({}, '', urlFor(page));
    return;
  }
  routePage();
  const id = threadFromURL();
  if (page === 'chat' && id !== activeThread) await openThread(id);
  else render();
});

session().catch(err => {
  const lbl = $('#connection-label');
  if (lbl) lbl.textContent = 'Offline';
  toast(err.message);
});
