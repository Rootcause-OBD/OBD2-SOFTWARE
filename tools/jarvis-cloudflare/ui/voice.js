// Clean header-anchored Voice Assistant controller for JARVIS Workstation.
// Respects the `tool:voice` capability toggle from Skills & Plugins.
const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function wakeCommand(text, armed = false) {
  const match = String(text).match(/\b(?:hey\s+|okay\s+|ok\s+)?jarvis\b[\s,.:!?-]*(.*)$/i);
  return match
    ? { wake: true, command: match[1].trim() }
    : armed
      ? { wake: true, command: String(text).trim() }
      : { wake: false, command: '' };
}

export function chooseVoice(voices, uri = '') {
  return voices.find(v => v.voiceURI === uri)
    || voices.find(v => /^en[-_]GB$/i.test(v.lang) && /Daniel|George|Ryan|male|Arthur|Oliver/i.test(v.name) && !/female/i.test(v.name))
    || voices.find(v => /^en[-_]GB$/i.test(v.lang))
    || voices.find(v => /^en/i.test(v.lang))
    || null;
}

/** Default local plotspace cockpit URL (Workspace), not HQ. */
export const DEFAULT_WORKSPACE_VOICE_URL = 'http://127.0.0.1:3000/workspace';

/** Normalize an owner-supplied Workspace URL for deep-links (http/https only). */
export function workspaceVoiceUrl(raw, fallback = DEFAULT_WORKSPACE_VOICE_URL) {
  const text = String(raw || '').trim() || fallback;
  try {
    const u = new URL(text);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
    if (!u.pathname || u.pathname === '/') u.pathname = '/workspace';
    return u.toString();
  } catch {
    return fallback;
  }
}

export function createVoiceAssistant({ send, toast, onState, onReplies, onTranscript, openChat }) {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;
  let prefs = { replies: false, voice: '', workspaceUrl: DEFAULT_WORKSPACE_VOICE_URL };
  try {
    const saved = JSON.parse(localStorage.getItem('jarvis-voice-v2') || localStorage.getItem('jarvis-voice-v1') || '{}');
    if (typeof saved.replies === 'boolean') prefs.replies = saved.replies;
    if (typeof saved.voice === 'string') prefs.voice = saved.voice;
    if (typeof saved.workspaceUrl === 'string' && saved.workspaceUrl.trim()) {
      prefs.workspaceUrl = workspaceVoiceUrl(saved.workspaceUrl);
    }
  } catch {}

  let authenticated = false;
  let toolEnabled = true;
  let busy = false;
  let wake = false;
  let rec = null;
  let listening = false;
  let speaking = false;
  let mode = '';
  let armedUntil = 0;
  /** While > now, armed follow-ups without an explicit “Jarvis” phrase are ignored (TTS echo / same-event leftovers). */
  let ignoreArmedUntil = 0;
  let restartTimer;
  let armTimer;
  let speechTimer;
  let speechGeneration = 0;
  let panelOpen = false;
  let lastReply = '';
  let status = 'Ready';
  let resumeHint = false;
  let backgroundPause = false;

  const honestyNote =
    'HQ wake uses this browser tab only — it pauses when the tab is hidden and cannot hear the room. ' +
    'For hold-to-talk or a future always-on helper on your machine, continue in Jarvis Workspace.';

  const anchor = document.querySelector('#voice-anchor') || document.querySelector('.topbar-right');
  const host = document.createElement('div');
  host.id = 'jarvis-voice';
  host.className = 'voice-wrap';
  host.hidden = true;
  host.innerHTML =
    `<button type="button" id="voice-panel-btn" class="icon-btn sm" data-voice="panel" aria-label="Voice controls" aria-expanded="false" aria-controls="voice-popover" title="Voice controls">` +
      `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>` +
    `</button>` +
    `<section id="voice-popover" class="popover voice-popover" aria-label="JARVIS voice controls" hidden>` +
      `<div class="popover-head"><strong>Voice Assistant</strong><button type="button" class="icon-btn sm" data-voice="close" aria-label="Close voice controls">×</button></div>` +
      `<p id="voice-status" class="voice-status" role="status"></p>` +
      `<label class="switch-row"><span>Listen for “Jarvis”</span><input type="checkbox" role="switch" data-pref="wake"></label>` +
      `<label class="switch-row"><span>Speak replies aloud</span><input type="checkbox" role="switch" data-pref="replies"></label>` +
      `<p class="voice-note">${honestyNote} Voice tool can be toggled off in Skills &amp; Plugins.</p>` +
      `<div class="card-foot">` +
        `<button type="button" class="btn secondary sm" data-voice="test">Test voice</button>` +
        `<button type="button" class="btn ghost sm" data-voice="workspace">Open Workspace</button>` +
        `<button type="button" class="btn ghost sm" data-voice="stop">Stop</button>` +
      `</div>` +
    `</section>`;
  anchor?.append(host);

  function save() {
    try { localStorage.setItem('jarvis-voice-v2', JSON.stringify(prefs)); } catch {}
  }

  function update(text) {
    if (text) status = text;
    render();
  }

  function render() {
    const active = authenticated && toolEnabled;
    host.hidden = !active;
    const pop = host.querySelector('#voice-popover');
    const btn = host.querySelector('#voice-panel-btn');
    if (pop) pop.hidden = !panelOpen || !active;
    if (btn) {
      btn.setAttribute('aria-expanded', String(panelOpen && active));
      btn.classList.toggle('is-active', listening || speaking || panelOpen);
    }
    const statusEl = host.querySelector('#voice-status');
    if (statusEl) statusEl.textContent = status;
    host.classList.toggle('is-listening', listening);
    host.classList.toggle('is-speaking', speaking);
    host.classList.toggle('is-thinking', busy);

    for (const input of document.querySelectorAll('[data-pref]')) {
      const key = input.dataset.pref;
      input.checked = key === 'wake' ? wake : !!prefs[key];
      if (key === 'wake') input.disabled = !Speech || !toolEnabled;
      if (key === 'replies') input.disabled = !synth || !toolEnabled;
    }
    for (const select of document.querySelectorAll('[data-voice-select]')) {
      const voices = (synth?.getVoices() || []).filter(v => /^en/i.test(v.lang));
      select.innerHTML = '<option value="">British assistant · automatic</option>' +
        voices.map(v => `<option value="${escapeHTML(v.voiceURI)}">${escapeHTML(v.name)} (${escapeHTML(v.lang)})</option>`).join('');
      select.value = prefs.voice;
    }
    onReplies(!!prefs.replies && !!synth && toolEnabled);
  }

  function clearRestart() { clearTimeout(restartTimer); }

  function stopRecognition() {
    clearRestart();
    if (rec) {
      const old = rec;
      rec = null;
      old.onend = null;
      old.onresult = null;
      old.onerror = null;
      try { old.abort(); } catch {}
    }
    listening = false;
  }

  function stopSpeech() {
    speechGeneration++;
    clearTimeout(speechTimer);
    speaking = false;
    synth?.cancel();
  }

  function openWorkspace() {
    const url = workspaceVoiceUrl(prefs.workspaceUrl);
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      toast('Could not open Workspace. Check the URL in Settings → Voice.');
      return;
    }
    toast('Opening Jarvis Workspace for local voice / PTT.');
  }

  function clearPauseHints() {
    backgroundPause = false;
    resumeHint = false;
  }

  function idle() {
    if (busy) { update('Thinking…'); return; }
    if (speaking) return;
    if (wake && document.hidden) {
      backgroundPause = true;
      update('Paused (tab hidden) — Open Workspace for machine-local voice');
      return;
    }
    if (wake) {
      update(listening
        ? (armedUntil > Date.now() ? 'Listening for command…' : 'Listening for “Jarvis”…')
        : 'Starting microphone…');
      return;
    }
    // Only surface the “re-enable wake” hint when wake is actually off after a tab pause.
    update(resumeHint || backgroundPause
      ? 'Wake paused while tab was hidden — re-enable wake here, or Open Workspace'
      : 'Ready');
  }

  function schedule() {
    clearRestart();
    if (authenticated && toolEnabled && wake && !busy && !document.hidden) {
      // While TTS plays, keep a wake listener for barge-in; otherwise normal wake restart.
      restartTimer = setTimeout(() => start('wake'), 400);
    }
  }

  function disableWake(reason) {
    wake = false;
    armedUntil = 0;
    clearTimeout(armTimer);
    clearPauseHints();
    stopRecognition();
    onState('');
    update(reason || 'Wake listening off');
  }

  function start(kind) {
    if (!authenticated || !toolEnabled || busy || document.hidden) return;
    // Dictation must not start over TTS; wake may start during speech for barge-in.
    if (speaking && kind !== 'wake') return;
    if (!Speech) {
      toast('Voice recognition is unavailable in this browser.');
      return;
    }
    stopRecognition();
    mode = kind;
    const current = new Speech();
    rec = current;
    current.lang = 'en-AU';
    current.continuous = kind === 'wake';
    current.interimResults = kind === 'dictation';
    current.onstart = () => {
      if (rec !== current) return;
      listening = true;
      if (kind === 'wake') clearPauseHints();
      onState(speaking ? 'speaking' : 'listening');
      if (kind === 'dictation') update('Dictating…');
      else if (speaking) update('Speaking… (say “Jarvis” to interrupt)');
      else idle();
    };
    current.onresult = event => {
      if (rec !== current || busy) return;
      if (mode === 'dictation') {
        if (speaking) return;
        onTranscript(Array.from(event.results).map(r => r[0].transcript).join(' '));
        return;
      }
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) continue;
        const wasSpeaking = speaking;
        // After a wake-only barge-in, ignore bare armed text briefly so leftover
        // TTS / same-batch finals are not sent as the follow-up command. Explicit
        // “Jarvis …” phrases still match via wakeCommand's regex path.
        const allowArmed = Date.now() >= ignoreArmedUntil;
        const heard = wakeCommand(result[0].transcript, armedUntil > Date.now() && allowArmed);
        if (!heard.wake) continue;
        if (!heard.command) {
          // Wake word alone: stop TTS if needed, arm for the follow-up, keep THIS
          // recognition session (do not schedule()/restart — that aborts listening).
          if (speaking) stopSpeech();
          armedUntil = Date.now() + 8000;
          ignoreArmedUntil = Date.now() + (wasSpeaking ? 800 : 0);
          clearTimeout(armTimer);
          armTimer = setTimeout(() => { armedUntil = 0; idle(); }, 8000);
          update('Listening for command…');
          // Stop processing further finals in THIS event — they may be delayed
          // leftovers from the same recognition batch / interrupted TTS.
          break;
        }
        armedUntil = 0;
        ignoreArmedUntil = 0;
        clearTimeout(armTimer);
        // Barge-in: a wake command cancels any in-flight TTS before chat send.
        stopSpeech();
        stopRecognition();
        Promise.resolve(send(heard.command)).catch(e => toast(e.message));
        break;
      }
    };
    current.onerror = event => {
      if (rec !== current) return;
      if (event.error === 'no-speech') return;
      const reason = event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'Microphone permission blocked.'
        : event.error === 'audio-capture'
          ? 'No microphone detected.'
          : 'Speech recognition unavailable.';
      disableWake(reason);
      toast(reason);
    };
    current.onend = () => {
      if (rec !== current) return;
      rec = null;
      listening = false;
      onState('');
      idle();
      schedule();
    };
    update('Starting microphone…');
    try { current.start(); } catch { disableWake('Microphone could not start.'); }
  }

  function speak(text, force = false) {
    if (!synth || !authenticated || !toolEnabled) return;
    if (!force && !prefs.replies) return;
    // Stop any prior utterance, but keep/restart wake recognition so “Jarvis …” can barge in.
    stopSpeech();
    speaking = true;
    if (wake && !document.hidden) schedule();
    else stopRecognition();
    const generation = speechGeneration;
    const clean = String(text)
      .replace(/```[\s\S]*?```/g, ' Code block shown in chat. ')
      .replace(/https?:\/\/\S+/g, 'link in chat')
      .replace(/[*#`_>]/g, '')
      .slice(0, 2400);
    const chunks = clean.match(/.{1,180}(?:\s|$)|\S{1,180}/g) || [];
    let index = 0;
    const finish = () => {
      if (generation !== speechGeneration) return;
      clearTimeout(speechTimer);
      speaking = false;
      onState('');
      idle();
      schedule();
    };
    const next = () => {
      if (generation !== speechGeneration) return;
      if (index >= chunks.length) { finish(); return; }
      const utterance = new SpeechSynthesisUtterance(chunks[index++]);
      const voice = chooseVoice(synth.getVoices(), prefs.voice);
      if (voice) { utterance.voice = voice; utterance.lang = voice.lang; }
      else utterance.lang = 'en-GB';
      utterance.rate = 0.98;
      utterance.pitch = 0.92;
      utterance.onstart = () => { onState('speaking'); update('Speaking…'); };
      utterance.onend = () => { clearTimeout(speechTimer); next(); };
      utterance.onerror = () => { toast('Voice playback could not finish.'); finish(); };
      speechTimer = setTimeout(() => { stopSpeech(); onState(''); idle(); schedule(); }, 30000);
      synth.speak(utterance);
    };
    next();
  }

  function toggleReplies() {
    if (!toolEnabled) { toast('Voice tool is disabled in Skills & Plugins.'); return; }
    if (!synth) { toast('Spoken replies are unavailable on this device.'); return; }
    prefs.replies = !prefs.replies;
    save();
    if (!prefs.replies) { stopSpeech(); onState(''); idle(); schedule(); }
    render();
  }

  document.addEventListener('change', e => {
    const key = e.target.dataset.pref;
    if (key === 'replies') toggleReplies();
    if (key === 'wake') {
      resumeHint = false;
      backgroundPause = false;
      if (e.target.checked) {
        // Barge-in: enabling wake cancels in-flight TTS immediately.
        wake = true;
        stopSpeech();
        start('wake');
      }
      else disableWake();
      render();
    }
    if (e.target.matches('[data-voice-select]')) {
      prefs.voice = e.target.value;
      save();
    }
    if (e.target.matches('[data-voice-workspace-url]')) {
      prefs.workspaceUrl = workspaceVoiceUrl(e.target.value);
      e.target.value = prefs.workspaceUrl;
      save();
    }
  });

  document.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (panelOpen && !e.target.closest('#jarvis-voice') && !button?.dataset.voice) {
      panelOpen = false;
      render();
    }
    if (!button) return;
    if (button.dataset.voice === 'panel') { panelOpen = !panelOpen; render(); }
    if (button.dataset.voice === 'close') { panelOpen = false; render(); }
    if (button.dataset.voice === 'chat') { panelOpen = false; render(); openChat(); }
    if (button.dataset.voice === 'workspace') { openWorkspace(); }
    if (button.dataset.voice === 'stop') { stopSpeech(); disableWake('Voice stopped'); }
    if (button.dataset.voice === 'test') {
      if (!toolEnabled) { toast('Enable Voice in Skills & Plugins first.'); return; }
      speak('At your service, Jack. RootCause systems are ready.', true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      backgroundPause = wake;
      resumeHint = wake;
      stopRecognition();
      stopSpeech();
      onState('');
      idle();
    } else {
      // Tab visible again: if wake stayed on, drop stale “re-enable” hints as mic restarts.
      if (wake) clearPauseHints();
      idle();
      schedule();
    }
  });
  window.addEventListener('pagehide', () => { stopRecognition(); stopSpeech(); });
  synth?.addEventListener('voiceschanged', render);
  render();

  return {
    render,
    toggleReplies,
    speakNow(text) { speak(text, true); },
    get speaking() { return speaking; },
    get enabled() { return toolEnabled; },
    setEnabled(value) {
      toolEnabled = Boolean(value);
      if (!toolEnabled) {
        wake = false;
        panelOpen = false;
        stopRecognition();
        stopSpeech();
        onState('');
      }
      render();
    },
    setAuthenticated(value) {
      if (value === authenticated) return;
      authenticated = value;
      if (!value) {
        wake = false;
        panelOpen = false;
        stopRecognition();
        stopSpeech();
        clearTimeout(armTimer);
        armedUntil = 0;
        lastReply = '';
        onState('');
      }
      render();
    },
    setBusy(value) {
      busy = value;
      if (value) { stopRecognition(); stopSpeech(); }
      else schedule();
      idle();
    },
    reply(text) { lastReply = String(text); render(); speak(text, false); },
    dictate() {
      if (!authenticated) return;
      if (!toolEnabled) { toast('Voice dictation is disabled in Skills & Plugins.'); return; }
      if (rec && mode === 'dictation') { stopRecognition(); idle(); schedule(); return; }
      if (!Speech) { toast('Voice input is unavailable in this browser.'); return; }
      // Barge-in: dictation cancels in-flight TTS immediately.
      stopSpeech();
      start('dictation');
    },
    settingsHTML() {
      const url = escapeHTML(workspaceVoiceUrl(prefs.workspaceUrl));
      return `<article class="card"><div class="card-top"><h3 class="card-title">Voice Interface</h3><span class="badge ${toolEnabled ? 'ok' : ''}">${toolEnabled ? 'Tool enabled' : 'Tool disabled'}</span></div>` +
        `<p class="card-desc">${honestyNote} Preferences are saved locally on this device.</p>` +
        `<div class="ws-stack">` +
        `<label class="switch-row"><span>Listen for “Jarvis” wake phrase</span><input type="checkbox" role="switch" data-pref="wake" ${wake ? 'checked' : ''} ${Speech && toolEnabled ? '' : 'disabled'}></label>` +
        `<label class="switch-row"><span>Automatically speak JARVIS replies</span><input type="checkbox" role="switch" data-pref="replies" ${prefs.replies ? 'checked' : ''} ${synth && toolEnabled ? '' : 'disabled'}></label>` +
        `<label class="field"><span>Assistant voice</span><select data-voice-select aria-label="Assistant voice"></select></label>` +
        `<label class="field"><span>Jarvis Workspace URL (local cockpit)</span><input type="url" data-voice-workspace-url value="${url}" placeholder="${escapeHTML(DEFAULT_WORKSPACE_VOICE_URL)}" autocomplete="off" spellcheck="false"></label>` +
        `<div class="card-foot">` +
          `<button type="button" class="btn secondary sm" data-voice="test" ${toolEnabled ? '' : 'disabled'}>Test voice</button>` +
          `<button type="button" class="btn ghost sm" data-voice="workspace">Open Workspace</button>` +
        `</div>` +
        `</div></article>`;
    },
  };
}
