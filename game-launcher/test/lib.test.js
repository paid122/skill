'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Settings = require('../src/lib/settings');
const { splitArgs, buildLaunch } = require('../src/lib/adapter');
const Cache = require('../src/lib/shadercache');
const { explainExit, parseVulkanSummary, PROBLEMS } = require('../src/lib/diagnostics');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gl-'));

test('settings: defaults, round trip, bad input ignored', () => {
  const dir = tmp();
  assert.equal(Settings.load(dir).performanceMode, 'balanced');
  const s = Settings.merge(Settings.DEFAULTS, { fullscreen: false, shaderCache: { enabled: false }, bogus: 1, audioLatency: 5 });
  assert.equal(s.fullscreen, false);
  assert.equal(s.shaderCache.enabled, false);
  assert.equal(s.shaderCache.dir, '');       // nested keys not in the patch survive
  assert.equal(s.audioLatency, 'normal');    // wrong type rejected
  assert.ok(!('bogus' in s));
  Settings.save(dir, s);
  assert.deepEqual(Settings.load(dir), s);
  fs.writeFileSync(path.join(dir, 'settings.json'), '{broken');
  assert.equal(Settings.load(dir).fullscreen, true); // corrupt file falls back to defaults
});

test('adapter: quoting and tokens', () => {
  assert.deepEqual(splitArgs('-g "a b" --x  y ""'), ['-g', 'a b', '--x', 'y', '']);
  const s = Settings.merge(Settings.DEFAULTS, { emulatorPath: '/opt/emu/emu', gamePath: '/games/My Game', audioLatency: 'low',
    shaderCache: { dir: '/c' }, launchArgs: '-g "{game}" --fullscreen {fullscreen} --lat={audioMs} {unknown}' });
  const l = buildLaunch(s);
  assert.deepEqual(l.args, ['-g', '/games/My Game', '--fullscreen', 'true', '--lat=20', '{unknown}']);
  assert.equal(l.cwd, '/opt/emu');
  assert.equal(l.env.LAUNCHER_SHADER_CACHE, '/c');
  s.shaderCache.enabled = false;
  assert.equal(buildLaunch(s).env.LAUNCHER_SHADER_CACHE, '');
});

test('shader cache: stat, clear, tracker settles', () => {
  const dir = tmp();
  let now = 0;
  const t = new Cache.Tracker(dir, { quietMs: 100, now: () => now });
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'a.bin'), Buffer.alloc(10));
  now = 50; assert.deepEqual(t.poll(), { phase: 'building', files: 1, bytes: 10, added: 1 });
  now = 120; assert.equal(t.poll().phase, 'building'); // only 70ms quiet
  now = 160; assert.equal(t.poll().phase, 'ready');
  Cache.clear(dir);
  assert.deepEqual(Cache.stat(dir), { files: 0, bytes: 0 });
  assert.ok(fs.existsSync(dir));
});

test('diagnostics: exits map to plain-language problems', () => {
  assert.equal(explainExit({ code: 0 }), null);
  assert.equal(explainExit({ code: 1, userStopped: true }), null);
  assert.equal(explainExit({ spawnError: { code: 'ENOENT' } }), 'emulator-missing');
  assert.equal(explainExit({ code: 1, log: 'x\nVK_ERROR_INCOMPATIBLE_DRIVER' }), 'missing-drivers');
  assert.equal(explainExit({ code: 1, log: 'vk::Result::eErrorDeviceLost' }), 'gpu-crash');
  assert.equal(explainExit({ code: -1073741515 }), 'missing-runtime'); // 0xC0000135 as signed
  assert.equal(explainExit({ code: 0xc000001d }), 'cpu-unsupported');
  assert.equal(explainExit({ code: 3 }), 'crash');
  assert.equal(explainExit({ code: null, signal: 'SIGSEGV' }), 'crash');
  for (const p of Object.values(PROBLEMS)) assert.ok(p.title && p.summary && p.steps.length);
});

test('diagnostics: vulkaninfo summary, software renderers do not count', () => {
  const v = parseVulkanSummary('Vulkan Instance Version: 1.3.280\nGPU0:\n apiVersion = 1.3.277\n deviceName = NVIDIA GeForce RTX 3060\nGPU1:\n deviceName = llvmpipe (LLVM 17)');
  assert.deepEqual(v.hardware, ['NVIDIA GeForce RTX 3060']);
  assert.equal(v.apiVersion, '1.3.277');
  assert.equal(parseVulkanSummary('deviceName = llvmpipe').hardware.length, 0);
});
