'use strict';
// End-to-end run of the real app against the stand-in emulator.
// Usage: xvfb-run -a node test/e2e.js [screenshot-dir]
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');

const root = path.join(__dirname, '..');
const shots = process.argv[2];
const snap = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

async function open(userData, env = {}) {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox'],
    env: { ...process.env, LAUNCHER_USER_DATA: userData, ...env } });
  app.process().stderr.on('data', (d) => { if (/failed/.test(d)) process.stderr.write(d); });
  const page = await app.firstWindow();
  await page.waitForSelector('#title');
  return { app, page };
}
const text = (page, sel) => page.locator(sel).innerText();

(async () => {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-e2e-'));
  const game = path.join(data, 'My Game'); fs.mkdirSync(game);
  const emu = path.join(__dirname, 'fake-emulator.js');

  // 1. First run: the wizard opens and walks through to Done.
  let { app, page } = await open(data);
  await page.waitForSelector('.sheet h2');
  await snap(page, '1-welcome');
  await page.click('text=Continue');
  assert.ok(await page.locator('.foot .primary').isDisabled(), 'cannot continue without an emulator');
  await page.evaluate(([e, g]) => window.launcher.set({ emulatorPath: e, gamePath: g, screenshotsDir: g + '/../shots' }), [emu, game]); // stands in for the file dialogs
  await page.click('text=Continue'); await page.click('text=Continue');
  await page.waitForSelector('.check');
  await snap(page, '2-system-check');
  await page.click('text=Continue'); await page.click('text=Done');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await snap(page, '3-home');

  // 2. Settings persist.
  await page.selectOption('#set-perf', 'performance');
  await page.selectOption('#set-audio', 'safe');
  await page.selectOption('#set-controller', 'keyboard');
  await page.uncheck('#set-fullscreen');

  // 3. Play. This machine has no GPU driver, so the driver warning appears first.
  await page.click('#btn-play');
  if (await page.locator('#problem').isVisible()) {
    assert.match(await text(page, '#problem-title'), /graphics driver/i);
    await page.click('#problem-open');
    await snap(page, '4-driver-help');
    await page.click('text=Play anyway');
  }
  await page.waitForFunction(() => document.getElementById('pill').textContent === 'First launch');
  await page.waitForFunction(() => /saved/.test(document.getElementById('status-text').textContent), null, { timeout: 15000 });
  await snap(page, '5-first-launch-shaders');

  // 4. Pause / resume.
  await page.click('#btn-pause');
  await page.waitForFunction(() => document.getElementById('pill').textContent === 'Paused');
  await page.click('#btn-pause');

  // 5. Shader build settles -> Playing, and the cache is marked warm.
  await page.waitForFunction(() => document.getElementById('pill').textContent === 'Playing', null, { timeout: 60000 });
  await snap(page, '6-playing');
  const log = fs.readFileSync(path.join(data, 'logs', 'last-run.log'), 'utf8');
  assert.match(log, /"--fullscreen","false"/); assert.match(log, /My Game/); assert.match(log, /perf: performance audio: 100/);

  // 6. Screenshot, quick restart (now warm: straight to Playing), stop.
  await page.click('#btn-shot');
  await page.waitForSelector('#toast:not([hidden])');
  console.log('screenshot toast:', await text(page, '#toast'), '| files:', fs.existsSync(path.join(data, 'shots')) ? fs.readdirSync(path.join(data, 'shots')).length : 0);
  const before = (await page.evaluate(() => window.launcher.state())).startedAt;
  await page.click('#btn-restart');
  await page.waitForFunction(async (t) => { const s = await window.launcher.state(); return s.phase === 'running' && s.startedAt > t; }, before, { timeout: 15000 });
  await page.click('#btn-stop');
  await page.waitForFunction(() => document.getElementById('pill').textContent === 'Ready');
  assert.ok(await page.locator('#problem').isHidden(), 'a user stop is not an error');
  assert.match(await text(page, '#cache-info'), /5 files/);
  await app.close();

  // 7. Relaunch: settings and warm cache survived; a Vulkan failure is explained in plain words.
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  assert.equal(saved.shaderCache.warm, true); assert.equal(saved.performanceMode, 'performance');
  ({ app, page } = await open(data, { FAKE_MODE: 'vulkan-fail' }));
  assert.ok(await page.locator('#modal').isHidden(), 'wizard does not reopen');
  await page.evaluate(() => window.launcher.action('launch-anyway'));
  await page.waitForSelector('#problem:not([hidden])');
  assert.match(await text(page, '#problem-title'), /graphics driver/i);
  await snap(page, '7-crash-explained');

  // 8. Missing emulator.
  await page.evaluate(() => window.launcher.set({ emulatorPath: '/nope/emu.exe' }));
  await page.click('#btn-play');
  await page.waitForFunction(() => /find the emulator/.test(document.getElementById('problem-title').textContent));
  await page.click('#btn-help'); await page.waitForSelector('.list');
  await snap(page, '8-fix-a-problem');
  await app.close();
  console.log('E2E OK');
})().catch((e) => { console.error(e); process.exit(1); });
