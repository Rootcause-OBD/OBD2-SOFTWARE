// Ollama configures the model; it is not a chat data connector.
const CONNECTOR_TASKS = {
  github: ['GitHub', 'Summarise the open RootCause pull requests.'],
  stripe: ['Stripe SaaS (test mode)', 'Summarise the test-mode subscription + product sample (not live MRR).'],
  cloudflare: ['Cloudflare', 'Summarise recent Workspace 001 JARVIS Worker deployments.'],
  neon: ['Neon', 'Check the authorised project and region.'],
  linear: ['Linear', 'Summarise issue statuses for the authorised team.'],
  resend: ['Resend', 'Check domain verification status.'],
  xero: ['Xero', 'Summarise the read-only invoice sample by status.'],
  'google-ads': ['Google Ads', 'Summarise the last 30 days of ad metrics.'],
  'meta-ads': ['Meta Ads', 'Summarise the last 30 days of ad metrics.'],
  ga4: ['Google Analytics', 'Summarise traffic and key events.'],
  'search-console': ['Search Console', 'Summarise search clicks and impressions.'],
  gmail: ['Gmail', 'Summarise mailbox activity counts, not messages.'],
  calendar: ['Calendar', 'Count authorised calendar events for the next seven days.'],
  slack: ['Slack', 'Check the authorised channel metadata, not messages.'],
  hubspot: ['HubSpot', 'Summarise the scoped deals sample.'],
  sentry: ['Sentry', 'Summarise the authorised error project.'],
  n8n: ['n8n', 'Check authorised workflow inventory metadata.'],
  'brave-search': ['Brave Search', 'Review the configured search sample.'],
};
export const chatConnector = id => Object.hasOwn(CONNECTOR_TASKS, id);
export function composerChoices(skills, integrations, disabledIds) {
  return menuEntries(skills, integrations, disabledIds)
    .filter(e => e.kind === 'connection' || (e.kind === 'skill' && e.group !== 'gstack'))
    .map(e => ({value:e.kind === 'connection' ? 'connector:'+e.connection : e.skill, group:e.group, title:e.title, prompt:e.kind === 'connection' ? e.prefix : ''}));
}
export function menuEntries(skills = [], integrations = [], disabledIds = []) {
  const disabled = new Set(disabledIds || []);
  const gstackOn = !disabled.has('pack:gstack');
  const patchOn = !disabled.has('tool:code-patch');
  const shellOn = !disabled.has('tool:project-shell');

  // Merge/deploy are intentionally omitted: the server always declines them and
  // Jack merges/deploys in GitHub. Do not list hollow executable tools.
  const rawTools = [
    ['agent', 'Coding agent', 'Find files, plan, edit and test a multi-step project task', '/agent ', gstackOn],
    ['fix', 'Fix or implement code', 'Prepare and execute a repository change', 'Fix ', patchOn],
    ['command', 'Run project task', 'Run an allow-listed task (tests, lint, build, git status)', 'run task: ', shellOn],
    ['web-tests', 'Run web checks', 'Types, tests, lint and build', 'Run web tests', shellOn],
    ['api-tests', 'Run backend checks', 'Database and Python tests', 'Run backend tests', shellOn],
    ['mobile-tests', 'Run Android checks', 'Types, tests and JavaScript bundle', 'Run Android tests', shellOn],
    ['rust-tests', 'Run Rust checks', 'Rust workspace tests', 'Run Rust tests', shellOn],
    ['full-tests', 'Run all checks', 'All project checks', 'Run full tests', shellOn],
  ];
  const tools = rawTools
    .filter(([, , , , enabled]) => enabled)
    .map(([id, title, description, prefix]) => ({id: 'tool-' + id, title, description, prefix, kind: 'tool', group: 'Tools', runnable: true}));

  const workspaces = [
    ['settings', 'Settings'], ['skills', 'Skills & Plugins'], ['missions', 'Missions'],
    ['runner', 'Code runner'], ['brain', 'Autonomous brain'], ['tasks', 'Tasks'],
    ['memory', 'Memory'], ['approvals', 'Approvals'], ['plugins', 'Connections'],
    ['models', 'Model API'], ['activity', 'Activity'],
  ].map(([page, title]) => ({id: 'workspace-' + page, title, description: 'Open ' + title.toLowerCase(), page, kind: 'workspace', group: 'Workspaces'}));

  const activeSkills = skills.filter(s => {
    if (s.enabled === false) return false;
    if (disabled.has('skill:' + s.id)) return false;
    if (s.origin === 'gstack' && !gstackOn) return false;
    if (s.origin === 'playbook' && disabled.has('pack:playbooks')) return false;
    return true;
  });
  const ordered = [...activeSkills.filter(s => s.origin === 'gstack'), ...activeSkills.filter(s => s.origin !== 'gstack')];

  const activeConnections = integrations.filter(i =>
    i.has_secret &&
    chatConnector(i.id) &&
    !disabled.has('connector:' + i.id)
  );

  return [
    ...tools,
    ...ordered.map(skill => {
      const requires = skill.requires ? String(skill.requires) : '';
      // HQ runner cannot satisfy device/provider extras (iPhone, Xcode, image gen,
      // Codex CLI, extra model providers). List them as unavailable — selectable
      // only to show the requirement, never to arm a runnable skill.
      const unmet = Boolean(requires);
      return {
        id: 'skill-' + skill.id,
        skill: skill.id,
        title: skill.title,
        command: skill.command,
        ...(skill.origin === 'gstack' && !unmet ? { prefix: '/' + skill.command + ' ' } : {}),
        description: unmet
          ? 'Unavailable here — requires: ' + requires
          : (skill.origin === 'gstack' ? skill.description : (skill.category || 'Custom skill')),
        kind: 'skill',
        group: skill.origin === 'gstack' ? 'gstack' : 'Skills',
        runnable: !unmet,
        requires: requires || null,
      };
    }),
    ...workspaces.map(w => ({ ...w, runnable: true })),
    ...activeConnections.map(i => ({
      id: 'connection-' + i.id,
      connection: i.id,
      title: CONNECTOR_TASKS[i.id][0],
      description: 'Read-only: '+CONNECTOR_TASKS[i.id][1],
      prefix: CONNECTOR_TASKS[i.id][1],
      kind: 'connection',
      group: 'Connections',
      runnable: true,
    })),
  ];
}

export function slashQuery(value, caret = value.length) {
  const match = value.slice(0, caret).match(/(?:^|\s)\/([a-z0-9_-]*)$/i);
  return match ? {query: match[1], start: caret - match[1].length - 1, end: caret} : null;
}

export function filterEntries(entries, query = '') {
  const words = query.toLowerCase().replace(/[-_]/g, ' ').split(/\s+/).filter(Boolean);
  return entries.filter(entry => {
    const text = [entry.id, entry.title, entry.description, entry.group].join(' ').toLowerCase().replace(/[-_]/g, ' ');
    return words.every(word => text.includes(word));
  }).sort((a,b)=>Number(b.command===query.toLowerCase())-Number(a.command===query.toLowerCase()));
}

export function attachSlashMenu({input, menu, trigger, getEntries, onSelect}) {
  const doc = input.ownerDocument;
  let entries = [], active = 0, query = null;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('aria-controls', 'slash-options');
  input.setAttribute('aria-expanded', 'false');
  const element = (tag, className, text) => { const el = doc.createElement(tag); className && (el.className = className); if (text !== undefined) el.textContent = text; return el; };
  function close() {
    menu.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    query = null;
  }
  function highlight() {
    const options = menu.querySelectorAll('[role="option"]');
    options.forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
    if (options[active]) {
      input.setAttribute('aria-activedescendant', options[active].id);
      options[active].scrollIntoView({block: 'nearest'});
    } else input.removeAttribute('aria-activedescendant');
  }
  function select(index) {
    const entry = entries[index];
    if (!entry || !query) return;
    if (entry.runnable === false) {
      // Clear the slash token; do not arm a skill/tool that cannot run here.
      input.setRangeText('', query.start, query.end, 'end');
      close();
      onSelect(entry);
      input.focus();
      return;
    }
    input.setRangeText(entry.prefix || '', query.start, query.end, 'end');
    close();
    onSelect(entry);
    if (entry.kind !== 'workspace') input.focus();
  }
  function update() {
    query = slashQuery(input.value, input.selectionStart);
    if (!query) { close(); return; }
    entries = filterEntries(getEntries(), query.query);
    active = 0;
    menu.replaceChildren();
    const header = element('div', 'slash-header', 'Tools, skills & plugins');
    header.append(element('span', 'slash-count', String(entries.length)));
    const list = element('div', 'slash-options');
    list.id = 'slash-options'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Tools and skills');
    let group = '';
    entries.forEach((entry, index) => {
      if (entry.group !== group) { group = entry.group; const label = element('div', 'slash-group', group); label.setAttribute('role', 'presentation'); list.append(label); }
      const option = element('button', 'slash-option');
      option.type = 'button'; option.id = 'slash-option-' + index; option.tabIndex = -1;
      option.setAttribute('role', 'option');
      option.append(element('span', 'slash-option-name', entry.title), element('span', 'slash-option-description', entry.description));
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => select(index));
      list.append(option);
    });
    if (!entries.length) list.append(element('p', 'slash-empty', 'No matching enabled tools or skills.'));
    menu.append(header, list, element('div', 'slash-footer', '↑ ↓ navigate · Enter choose · Esc close'));
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight();
  }
  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', event => {
    if (menu.hidden || event.isComposing) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) return;
    if (event.key === 'Tab' && !entries.length) { close(); return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.key === 'Escape') { close(); return; }
    if (event.key === 'Enter' || event.key === 'Tab') { select(active); return; }
    active = entries.length ? (active + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length : 0;
    highlight();
  });
  trigger?.addEventListener('click', () => {
    input.focus();
    const caret = input.selectionStart;
    input.setRangeText(caret && !/\s/.test(input.value[caret - 1]) ? ' /' : '/', caret, input.selectionEnd, 'end');
    update();
  });
  close();
  return {close};
}
