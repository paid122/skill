'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  setupDone: false,
  gameTitle: 'GTA 6',
  emulatorPath: '',
  gamePath: '',
  performanceMode: 'balanced', // quality | balanced | performance
  fullscreen: true,
  audioLatency: 'normal', // low | normal | safe
  controller: 'auto', // auto | keyboard | <gamepad id>
  overlay: true,
  shaderCache: { enabled: true, dir: '', warm: false },
  screenshotsDir: '',
  // How settings reach the emulator. Tokens: {game} {fullscreen} {perf} {audioMs}
  // {controller} {shaderCache}. The same values are always exported as LAUNCHER_* env vars.
  launchArgs: '-g "{game}" --fullscreen {fullscreen}',
  windowTitleHint: '',
};

const AUDIO_MS = { low: 20, normal: 50, safe: 100 };

function merge(base, extra) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (!(k in base)) continue; // drop unknown keys
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object') out[k] = merge(base[k], v);
    else if (typeof v === typeof base[k]) out[k] = v;
  }
  return out;
}

function file(dir) { return path.join(dir, 'settings.json'); }

function load(dir) {
  try { return merge(DEFAULTS, JSON.parse(fs.readFileSync(file(dir), 'utf8'))); }
  catch { return merge(DEFAULTS, {}); }
}

function save(dir, settings) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file(dir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file(dir)); // atomic: a crash never leaves a half-written file
  return settings;
}

module.exports = { DEFAULTS, AUDIO_MS, merge, load, save };
