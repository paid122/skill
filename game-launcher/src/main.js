'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, globalShortcut, desktopCapturer, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Settings = require('./lib/settings');
const { buildLaunch, PRIORITY } = require('./lib/adapter');
const Cache = require('./lib/shadercache');
const Diag = require('./lib/diagnostics');
const { setPaused } = require('./lib/proc');

if (process.env.LAUNCHER_USER_DATA) app.setPath('userData', process.env.LAUNCHER_USER_DATA);
const dataDir = () => app.getPath('userData');
const logFile = () => path.join(dataDir(), 'logs', 'last-run.log');

let settings, win, overlay;
let child = null, tracker = null, timers = [];
let devices = { gamepads: [], audioOutputs: null };
let vulkan = null;
// phase: idle | starting | shaders | running | paused
let state = { phase: 'idle', startedAt: null, shader: null, problem: null, toast: null, firstLaunch: false };
let logTail = [], userStopped = false, restarting = false, blackCount = 0;
let driverOverride = false; // user chose "Play anyway" this session

function fillDefaults(s) {
  if (!s.shaderCache.dir) s.shaderCache.dir = path.join(dataDir(), 'shader-cache');
  if (!s.screenshotsDir) s.screenshotsDir = path.join(app.getPath('pictures'), 'Greenlight Launcher');
  return s;
}
function persist() { Settings.save(dataDir(), settings); }

function snapshot() {
  return { ...state, settings, devices, vulkan, cache: Cache.stat(settings.shaderCache.dir), platform: process.platform };
}
function push() {
  const snap = snapshot();
  for (const w of [win, overlay]) if (w && !w.isDestroyed()) w.webContents.send('state', snap);
}
function setState(patch) { Object.assign(state, patch); push(); }
function toast(text) {
  const t = { text, at: Date.now() };
  setState({ toast: t });
  setTimeout(() => { if (state.toast === t) setState({ toast: null }); }, 3500);
}
function problem(id, extra = {}) { return id ? { id, ...Diag.PROBLEMS[id], ...extra } : null; }

// ---------- Emulator lifecycle ----------
function preflight() {
  if (!settings.emulatorPath || !fs.existsSync(settings.emulatorPath)) return 'emulator-missing';
  if (!settings.gamePath || !fs.existsSync(settings.gamePath)) return 'game-missing';
  if (vulkan && !vulkan.ok) return 'missing-drivers';
  return null;
}

function clearTimers() { timers.forEach(clearInterval); timers = []; }

function launch(force = false) {
  if (child) return;
  if (force) driverOverride = true;
  force = driverOverride;
  const blocked = preflight();
  // A failed driver check can be a false alarm, so that one (and only that one) can be overridden.
  if (blocked === 'missing-drivers' && !force) {
    const p = problem(blocked);
    return setState({ problem: { ...p, actions: [...p.actions, { id: 'launch-anyway', label: 'Play anyway' }] } });
  }
  if (blocked && blocked !== 'missing-drivers') return setState({ problem: problem(blocked) });

  const s = settings;
  if (s.shaderCache.enabled) fs.mkdirSync(s.shaderCache.dir, { recursive: true });
  const cold = s.shaderCache.enabled && (!s.shaderCache.warm || Cache.stat(s.shaderCache.dir).files === 0);
  const { command, args, env, cwd } = buildLaunch(s);

  fs.mkdirSync(path.dirname(logFile()), { recursive: true });
  const log = fs.createWriteStream(logFile());
  log.write(`# ${new Date().toISOString()}  ${command} ${args.join(' ')}\n`);
  logTail = []; userStopped = false; blackCount = 0;
  setState({ phase: 'starting', startedAt: Date.now(), problem: null, firstLaunch: cold, shader: null });

  const proc = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: false });
  child = proc;
  const onData = (buf) => {
    log.write(buf);
    logTail.push(...String(buf).split(/\r?\n/).filter(Boolean));
    if (logTail.length > 400) logTail = logTail.slice(-400);
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);

  let finished = false;
  const finish = (info) => {
    if (finished) return; finished = true;
    clearTimers(); log.end(); child = null; tracker = null;
    showOverlay(false);
    const id = Diag.explainExit({ ...info, log: logTail.join('\n'), userStopped });
    const detail = info.code != null && info.code !== 0 ? `Exit code ${info.code >>> 0 > 0x7fffffff ? '0x' + (info.code >>> 0).toString(16).toUpperCase() : info.code}` : null;
    setState({ phase: 'idle', startedAt: null, shader: null, problem: problem(id, { detail }) });
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
    if (restarting) { restarting = false; launch(); }
  };
  proc.on('error', (spawnError) => finish({ spawnError }));
  proc.on('exit', (code, signal) => finish({ code, signal }));

  proc.on('spawn', () => {
    try { os.setPriority(proc.pid, PRIORITY[s.performanceMode] ?? 0); } catch {}
    if (s.overlay) showOverlay(true);
    if (cold) {
      // First launch: watch the cache fill, and remember when it has settled.
      tracker = new Cache.Tracker(s.shaderCache.dir);
      setState({ phase: 'shaders', shader: tracker.poll() });
    } else setState({ phase: 'running' });

    timers.push(setInterval(() => {
      if (tracker && state.phase !== 'paused') {
        const shader = tracker.poll();
        if (shader.phase === 'ready') {
          if (shader.files > 0) { settings.shaderCache.warm = true; persist(); }
          tracker = null;
          setState({ phase: 'running', shader: null });
        } else setState({ shader });
      } else push(); // keeps uptime ticking
    }, 2000));
    timers.push(setInterval(checkBlackScreen, 10000));
  });
}

function stop() {
  if (!child) return;
  userStopped = true;
  const proc = child;
  if (state.phase === 'paused') setPaused(proc.pid, false).catch(() => {});
  proc.kill();
  setTimeout(() => { if (child === proc) proc.kill('SIGKILL'); }, 4000);
}
function restart() { if (child) { restarting = true; stop(); } else launch(); }

async function togglePause() {
  if (!child || !['running', 'paused', 'shaders'].includes(state.phase)) return;
  const pausing = state.phase !== 'paused';
  try {
    await setPaused(child.pid, pausing);
    setState({ phase: pausing ? 'paused' : (tracker ? 'shaders' : 'running') });
  } catch { toast("Couldn't pause the game"); }
}

// ---------- Game window: screenshots + black-screen check ----------
function titleHint() {
  return (settings.windowTitleHint || path.basename(settings.emulatorPath || '', path.extname(settings.emulatorPath || ''))).toLowerCase();
}
async function gameSource(size) {
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: size });
  const hint = titleHint();
  const game = hint && sources.find((x) => x.id.startsWith('window') && x.name.toLowerCase().includes(hint));
  return { source: game || sources.find((x) => x.id.startsWith('screen')), isGame: !!game };
}

async function screenshot() {
  try {
    const d = screen.getPrimaryDisplay();
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    let source;
    for (let i = 0; i < 3 && !(source && !source.thumbnail.isEmpty()); i++) ({ source } = await gameSource(size)); // capture can miss a beat
    if (!source || source.thumbnail.isEmpty()) throw new Error('nothing to capture');
    fs.mkdirSync(settings.screenshotsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const file = path.join(settings.screenshotsDir, `${settings.gameTitle.replace(/[^\w -]/g, '')} ${stamp}.png`);
    fs.writeFileSync(file, source.thumbnail.toPNG());
    toast('Screenshot saved');
    return file;
  } catch (e) { console.error('screenshot failed:', e.message); toast("Couldn't take a screenshot"); return null; }
}

async function checkBlackScreen() {
  if (state.phase !== 'running' || Date.now() - state.startedAt < 30000) return;
  try {
    const { source, isGame } = await gameSource({ width: 160, height: 90 });
    if (!isGame) return; // only judge the game's own window
    const px = source.thumbnail.toBitmap();
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
    blackCount = px.length && sum / (px.length * 0.75) < 3 ? blackCount + 1 : 0;
    if (blackCount === 3) setState({ problem: problem('black-screen') });
    else if (blackCount === 0 && state.problem && state.problem.id === 'black-screen') setState({ problem: null });
  } catch {}
}

// ---------- Windows ----------
const prefs = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false };

function createWindow() {
  win = new BrowserWindow({
    width: 1080, height: 700, minWidth: 900, minHeight: 620, backgroundColor: '#0d1014',
    autoHideMenuBar: true, show: false, title: 'Greenlight Launcher', webPreferences: prefs,
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
}

function showOverlay(on) {
  if (!on) { if (overlay && !overlay.isDestroyed()) overlay.close(); overlay = null; return; }
  if (overlay && !overlay.isDestroyed()) return;
  overlay = new BrowserWindow({
    width: 300, height: 120, x: 16, y: 16, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    focusable: false, hasShadow: false, show: false, webPreferences: prefs,
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true); // clicks pass through to the game
  overlay.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlay.once('ready-to-show', () => { if (overlay) overlay.showInactive(); });
}

// ---------- IPC ----------
async function runChecks() {
  vulkan = await Diag.checkVulkan();
  push();
  return snapshot();
}

async function pick(kind) {
  const opts = kind === 'emulator'
    ? { title: 'Choose the emulator program', properties: ['openFile'], filters: process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : [] }
    : kind === 'game-folder' ? { title: 'Choose your game folder', properties: ['openDirectory'] }
    : kind === 'game' ? { title: 'Choose your game file', properties: ['openFile'] }
    : { title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] };
  const r = await dialog.showOpenDialog(win, opts);
  return r.canceled ? null : r.filePaths[0];
}

const LINKS = {
  'driver-nvidia': 'https://www.nvidia.com/Download/index.aspx',
  'driver-amd': 'https://www.amd.com/en/support',
  'driver-intel': 'https://www.intel.com/content/www/us/en/download-center/home.html',
  'vcredist': 'https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist',
};

function updateSettings(patch) {
  settings = fillDefaults(Settings.merge(settings, patch));
  persist();
  if (child) showOverlay(settings.overlay);
  push();
  return settings;
}

async function action(id) {
  switch (id) {
    case 'launch': return launch();
    case 'launch-anyway': return launch(true);
    case 'stop': return stop();
    case 'restart': return restart();
    case 'pause': return togglePause();
    case 'screenshot': return screenshot();
    case 'recheck': return runChecks();
    case 'dismiss': return setState({ problem: null });
    case 'clear-cache':
      if (child) return toast('Stop the game before clearing the cache');
      Cache.clear(settings.shaderCache.dir); settings.shaderCache.warm = false; persist();
      toast('Shader cache cleared'); return push();
    case 'open-log': return shell.openPath(fs.existsSync(logFile()) ? logFile() : dataDir());
    case 'open-screenshots': fs.mkdirSync(settings.screenshotsDir, { recursive: true }); return shell.openPath(settings.screenshotsDir);
    case 'open-cache': fs.mkdirSync(settings.shaderCache.dir, { recursive: true }); return shell.openPath(settings.shaderCache.dir);
    case 'sound-settings':
      return process.platform === 'win32' ? shell.openExternal('ms-settings:sound') : toast('Open your system sound settings');
    default: if (LINKS[id]) return shell.openExternal(LINKS[id]);
  }
}

ipcMain.handle('state', () => snapshot());
ipcMain.handle('settings', (_e, patch) => updateSettings(patch));
ipcMain.handle('pick', (_e, kind) => pick(kind));
ipcMain.handle('action', (_e, id) => action(id));
ipcMain.handle('checks', () => runChecks());
ipcMain.handle('problem', (_e, id) => problem(id));
ipcMain.on('devices', (_e, d) => { devices = d; push(); });

app.whenReady().then(() => {
  settings = fillDefaults(Settings.load(dataDir()));
  createWindow();
  runChecks();
  // Work while the game has focus. Registration fails quietly if another app owns the key.
  const keys = { F8: () => updateSettings({ overlay: !settings.overlay }), F9: togglePause, F12: screenshot, 'CommandOrControl+F5': restart };
  for (const [k, fn] of Object.entries(keys)) { try { globalShortcut.register(k, () => { if (child) fn(); }); } catch {} }
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); if (child) { try { child.kill('SIGKILL'); } catch {} } });
app.on('window-all-closed', () => app.quit());
