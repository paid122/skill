'use strict';
// Turns launcher settings into the command line + environment for the emulator.
const path = require('path');
const { AUDIO_MS } = require('./settings');

// Minimal shell-like splitter: whitespace separates, double quotes group.
function splitArgs(str) {
  const out = [];
  let cur = '', quoted = false, has = false;
  for (const ch of String(str || '')) {
    if (ch === '"') { quoted = !quoted; has = true; }
    else if (/\s/.test(ch) && !quoted) { if (has) out.push(cur); cur = ''; has = false; }
    else { cur += ch; has = true; }
  }
  if (has) out.push(cur);
  return out;
}

function tokens(s) {
  return {
    game: s.gamePath,
    fullscreen: String(!!s.fullscreen),
    perf: s.performanceMode,
    audioMs: String(AUDIO_MS[s.audioLatency] ?? AUDIO_MS.normal),
    controller: s.controller,
    shaderCache: s.shaderCache.enabled ? s.shaderCache.dir : '',
  };
}

function buildLaunch(s) {
  const t = tokens(s);
  // Substitute after splitting so paths with spaces stay one argument.
  const args = splitArgs(s.launchArgs).map((a) => a.replace(/\{(\w+)\}/g, (m, k) => (k in t ? t[k] : m)));
  const env = {
    LAUNCHER_GAME: t.game,
    LAUNCHER_FULLSCREEN: t.fullscreen,
    LAUNCHER_PERF_MODE: t.perf,
    LAUNCHER_AUDIO_LATENCY_MS: t.audioMs,
    LAUNCHER_CONTROLLER: t.controller,
    LAUNCHER_SHADER_CACHE: t.shaderCache,
    LAUNCHER_SHADER_CACHE_ENABLED: String(!!s.shaderCache.enabled),
  };
  return { command: s.emulatorPath, args, env, cwd: path.dirname(s.emulatorPath) };
}

// OS scheduling priority per performance mode (lower = more CPU time).
const PRIORITY = { quality: 0, balanced: 0, performance: -7 };

module.exports = { splitArgs, buildLaunch, PRIORITY };
