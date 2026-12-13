'use strict';
const api = window.launcher;
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
let S = null;        // latest state from the main process
let wizard = null;   // { step } while first-time setup is open
let helpOpen = null; // null | 'list' | problem object

const mb = (b) => (b < 1e6 ? `${Math.max(b ? 1 : 0, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(b < 1e9 ? 0 : 1)} MB`);
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// ---------- Devices (the browser side is the only place these are visible) ----------
async function scanDevices() {
  const gamepads = [...navigator.getGamepads()].filter(Boolean).map((g) => ({ id: g.id, name: g.id.replace(/\s*\(.*\)\s*$/, '') }));
  let audioOutputs = null;
  try { audioOutputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput').length; } catch {}
  const next = { gamepads, audioOutputs };
  if (!S || JSON.stringify(S.devices) !== JSON.stringify(next)) api.devices(next);
}
addEventListener('gamepadconnected', scanDevices);
addEventListener('gamepaddisconnected', scanDevices);
navigator.mediaDevices?.addEventListener('devicechange', scanDevices);
setInterval(scanDevices, 3000);

function health(s) {
  const v = s.vulkan, d = s.devices, st = s.settings;
  const pad = st.controller === 'keyboard' ? null : d.gamepads.find((g) => g.id === st.controller) || (st.controller === 'auto' ? d.gamepads[0] : null);
  return {
    graphics: !v ? { led: '', text: 'Checking…' }
      : v.ok && v.verified ? { led: 'ok', text: v.device || 'Vulkan ready', sub: `Vulkan ${v.apiVersion || ''} is working` }
      : v.ok ? { led: '', text: v.device || 'Vulkan installed', sub: "Vulkan is installed, but we couldn't run a full test of it" }
      : { led: 'bad', text: 'Driver needed', sub: 'No working Vulkan graphics driver was found', fix: 'missing-drivers' },
    sound: d.audioOutputs == null ? { led: '', text: 'Checking…' }
      : d.audioOutputs > 0 ? { led: 'ok', text: 'Ready', sub: 'A speaker or headphone output is available' }
      : { led: 'bad', text: 'No output', sub: 'No speakers or headphones found', fix: 'no-sound' },
    controller: st.controller === 'keyboard' ? { led: 'ok', text: 'Keyboard', sub: 'Playing with keyboard and mouse' }
      : pad ? { led: 'ok', text: pad.name, sub: 'Connected' }
      : { led: 'warn', text: 'Not detected', sub: 'Press a button on your controller, or choose Keyboard', fix: 'no-controller' },
    cache: !st.shaderCache.enabled ? { led: 'warn', text: 'Off', sub: 'Shaders are rebuilt every session' }
      : s.phase === 'shaders' ? { led: 'warn', text: 'Building…' }
      : s.cache.files && st.shaderCache.warm ? { led: 'ok', text: `Ready · ${mb(s.cache.bytes)}` }
      : { led: '', text: 'First launch will build it' },
  };
}

// ---------- Main screen ----------
const PHASE = {
  idle: ['Ready', '', 'Ready when you are'],
  starting: ['Starting', 'busy', 'Starting up'],
  shaders: ['First launch', 'busy', 'Getting things ready'],
  running: ['Playing', 'live', 'Now playing'],
  paused: ['Paused', '', 'Paused'],
};

function render(s) {
  S = s;
  const st = s.settings, h = health(s), busy = s.phase !== 'idle';
  const [pill, cls, eyebrow] = PHASE[s.phase];
  $('title').textContent = st.gameTitle;
  $('eyebrow').textContent = eyebrow;
  $('pill').textContent = s.problem && !busy ? 'Needs attention' : pill;
  $('pill').className = 'pill ' + (s.problem && !busy ? 'bad' : cls);
  $('progress').hidden = !['starting', 'shaders'].includes(s.phase);
  $('status-text').textContent =
    s.phase === 'shaders' ? `Building shaders so the game runs smoothly${s.shader && s.shader.added > 0 ? ` · ${s.shader.added} saved (${mb(s.shader.bytes)})` : ''}. This only takes long the first time.`
    : s.phase === 'starting' ? 'Opening the game…'
    : s.phase === 'running' ? `Session ${clock(Date.now() - s.startedAt)}`
    : s.phase === 'paused' ? 'Press Resume or F9 to continue'
    : !st.setupDone ? 'Finish setup to start playing'
    : st.shaderCache.enabled && !st.shaderCache.warm ? 'The first launch takes a little longer while shaders are built.' : '';

  $('btn-play').hidden = busy;
  $('btn-play').textContent = st.setupDone ? 'Play' : 'Set up';
  $('running').hidden = !busy;
  $('btn-pause').textContent = s.phase === 'paused' ? 'Resume' : 'Pause';
  $('btn-pause').disabled = s.phase === 'starting';

  $('problem').hidden = !s.problem;
  if (s.problem) {
    $('problem-title').textContent = s.problem.title;
    $('problem-summary').textContent = s.problem.summary;
  }

  const chips = [['Graphics', h.graphics], ['Sound', h.sound], ['Controller', h.controller], ['Shader cache', h.cache]];
  $('chips').replaceChildren(...chips.map(([name, c]) => {
    const li = el('li', { className: c.fix ? 'fix' : '', title: c.sub || '' }, el('i', { className: 'led ' + c.led }), el('b', {}, name), el('span', {}, c.text));
    if (c.fix) li.onclick = () => openProblem(c.fix);
    return li;
  }));

  // Settings (don't fight the user while they type)
  $('set-perf').value = st.performanceMode;
  $('set-fullscreen').checked = st.fullscreen;
  $('set-audio').value = st.audioLatency;
  $('set-overlay').checked = st.overlay;
  $('set-cache').checked = st.shaderCache.enabled;
  for (const [id, v] of [['set-title', st.gameTitle], ['set-args', st.launchArgs], ['set-hint', st.windowTitleHint]]) if (document.activeElement !== $(id)) $(id).value = v;
  const opts = [['auto', 'Automatic'], ['keyboard', 'Keyboard & mouse'], ...s.devices.gamepads.map((g) => [g.id, g.name])];
  if (!opts.some(([v]) => v === st.controller)) opts.push([st.controller, 'Saved controller (not connected)']);
  const sel = $('set-controller');
  if (document.activeElement !== sel) { sel.replaceChildren(...opts.map(([value, textContent]) => el('option', { value, textContent }))); sel.value = st.controller; }
  $('cache-info').textContent = s.cache.files ? `${s.cache.files} files · ${mb(s.cache.bytes)}` : 'Empty';
  $('btn-cache-clear').disabled = busy || !s.cache.files;

  $('toast').hidden = !s.toast;
  if (s.toast) $('toast').textContent = s.toast.text;
  renderModal();
}

// ---------- Modal: setup wizard + help ----------
function check(name, c) {
  const row = el('div', { className: 'check' }, el('i', { className: 'led ' + c.led }), el('div', {}, el('b', {}, `${name}: ${c.text}`), el('small', {}, c.sub || '')));
  if (c.fix) row.append(el('button', { className: 'small', textContent: 'How to fix', onclick: () => openProblem(c.fix) }));
  return row;
}
function pathRow(value, placeholder, ...buttons) {
  return el('div', { className: 'path' }, el('code', { className: value ? 'set' : '', textContent: value || placeholder, title: value || '' }), ...buttons);
}
const pickBtn = (label, kind, key) => el('button', { className: 'small', textContent: label, onclick: async () => { const p = await api.pick(kind); if (p) api.set({ [key]: p }); } });

function wizardView() {
  const st = S.settings, h = health(S), i = wizard.step;
  const pages = [
    () => [el('h2', {}, "Let's get you playing"), el('p', {}, 'Three quick steps: point us at your emulator, pick your game, and we check that your PC is ready.'),
      el('div', { className: 'note' }, 'This launcher starts an emulator you already have installed. It does not include an emulator or a game — you bring your own emulator build and your own copy of the game.')],
    () => [el('h2', {}, 'Where is your emulator?'), el('p', {}, 'Choose the emulator program (the .exe file) you want to use.'),
      pathRow(st.emulatorPath, 'Nothing chosen yet', pickBtn('Browse…', 'emulator', 'emulatorPath'))],
    () => [el('h2', {}, 'Where is your game?'), el('p', {}, 'Choose the folder (or file) that contains your copy of the game.'),
      pathRow(st.gamePath, 'Nothing chosen yet', pickBtn('Folder…', 'game-folder', 'gamePath'), pickBtn('File…', 'game', 'gamePath')),
      el('label', { className: 'col' }, el('span', {}, 'Name to show'), el('input', { type: 'text', value: st.gameTitle, onchange: (e) => api.set({ gameTitle: e.target.value.trim() || 'Game' }) }))],
    () => [el('h2', {}, 'Checking your PC'), el('p', {}, 'Green means good to go. Anything else comes with a fix.'),
      check('Graphics', h.graphics), check('Sound', h.sound), check('Controller', h.controller),
      el('div', { className: 'foot' }, el('button', { className: 'small', textContent: 'Check again', onclick: () => { scanDevices(); api.checks(); } }))],
    () => [el('h2', {}, "You're all set"), el('p', {}, 'Press Play whenever you like.'),
      el('div', { className: 'note' }, 'The first launch builds shaders, so it takes longer and can stutter for a few minutes. They are saved, so every launch after that starts faster and runs smoother.')],
  ];
  const ready = [true, !!st.emulatorPath, !!st.gamePath, true, true][i];
  const last = i === pages.length - 1;
  return [
    el('div', { className: 'steps' }, ...pages.map((_, n) => el('i', { className: n <= i ? 'on' : '' }))),
    ...pages[i](),
    el('div', { className: 'foot' },
      el('button', { className: 'ghost', textContent: i ? 'Back' : 'Later', onclick: () => { if (i) wizard.step--; else wizard = null; renderModal(); } }),
      el('button', { className: 'primary', textContent: last ? 'Done' : 'Continue', disabled: !ready, onclick: () => {
        if (last) { wizard = null; api.set({ setupDone: true }); } else { wizard.step++; renderModal(); }
      } })),
  ];
}

const HELP = ['missing-drivers', 'black-screen', 'no-sound', 'no-controller', 'crash'];
let helpList = null;
async function openProblem(id) { helpOpen = await api.problem(id); renderModal(); }
async function openHelp() { helpList = helpList || await Promise.all(HELP.map(api.problem)); helpOpen = 'list'; renderModal(); }

function helpView() {
  const close = el('button', { className: 'ghost', textContent: 'Close', onclick: () => { helpOpen = null; renderModal(); } });
  if (helpOpen === 'list') return [el('h2', {}, 'Fix a problem'), el('p', {}, "Pick what's going wrong."),
    el('div', { className: 'list' }, ...helpList.map((p) => el('button', { onclick: () => { helpOpen = p; renderModal(); } }, el('b', {}, p.title), el('small', {}, p.summary)))),
    el('div', { className: 'foot' }, close)];
  const p = helpOpen;
  return [el('h2', {}, p.title), el('p', {}, p.summary + (p.detail ? ` (${p.detail})` : '')),
    el('ol', {}, ...p.steps.map((t) => el('li', {}, t))),
    el('div', { className: 'btns' }, ...p.actions.map((a) => el('button', { className: 'small', textContent: a.label, onclick: () => runAction(a.id) }))),
    el('div', { className: 'foot' }, el('button', { className: 'ghost', textContent: 'All problems', onclick: openHelp }), close)];
}

async function runAction(id) {
  if (id === 'pick-emulator' || id === 'pick-game') {
    const p = await api.pick(id === 'pick-emulator' ? 'emulator' : 'game-folder');
    if (p) { await api.set({ [id === 'pick-emulator' ? 'emulatorPath' : 'gamePath']: p }); await api.action('dismiss'); helpOpen = null; }
    return renderModal();
  }
  if (id === 'restart' || id === 'launch-anyway') helpOpen = null;
  if (id === 'recheck') scanDevices();
  await api.action(id);
}

let modalKey = '';
function renderModal() {
  // Help sits on top of the wizard so "How to fix" works mid-setup.
  const view = helpOpen ? 'help' : wizard ? 'wizard' : null;
  $('modal').hidden = !view;
  if (!view) { modalKey = ''; return; }
  // Rebuild only when something visible changed, so focus and typing survive state ticks.
  const key = JSON.stringify([view, wizard && wizard.step, helpOpen && (helpOpen.id || helpOpen), S.settings, S.devices, S.vulkan]);
  if (key === modalKey) return;
  modalKey = key;
  $('sheet').replaceChildren(...(view === 'help' ? helpView() : wizardView()));
}

// ---------- Wiring ----------
const act = (id, action) => { $(id).onclick = () => api.action(action); };
$('btn-play').onclick = () => { if (S.settings.setupDone) api.action('launch'); else { wizard = { step: 0 }; renderModal(); } };
act('btn-pause', 'pause'); act('btn-shot', 'screenshot'); act('btn-restart', 'restart'); act('btn-stop', 'stop');
act('btn-cache-open', 'open-cache'); act('btn-cache-clear', 'clear-cache'); act('btn-shots-open', 'open-screenshots'); act('btn-log', 'open-log');
act('problem-dismiss', 'dismiss');
$('problem-open').onclick = () => { helpOpen = S.problem; renderModal(); };
$('btn-help').onclick = openHelp;
$('btn-setup').onclick = () => { wizard = { step: 0 }; renderModal(); };
addEventListener('keydown', (e) => { if (e.key === 'Escape' && helpOpen) { helpOpen = null; renderModal(); } });

const bind = (id, fn) => { $(id).onchange = (e) => api.set(fn(e.target)); };
bind('set-perf', (t) => ({ performanceMode: t.value }));
bind('set-fullscreen', (t) => ({ fullscreen: t.checked }));
bind('set-audio', (t) => ({ audioLatency: t.value }));
bind('set-controller', (t) => ({ controller: t.value }));
bind('set-overlay', (t) => ({ overlay: t.checked }));
bind('set-cache', (t) => ({ shaderCache: { enabled: t.checked } }));
bind('set-title', (t) => ({ gameTitle: t.value.trim() || 'Game' }));
bind('set-args', (t) => ({ launchArgs: t.value }));
bind('set-hint', (t) => ({ windowTitleHint: t.value.trim() }));

api.onState(render);
api.state().then((s) => { render(s); scanDevices(); if (!s.settings.setupDone) { wizard = { step: 0 }; renderModal(); } });
