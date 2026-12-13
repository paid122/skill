'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function run(cmd, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

// Plain-language problem catalog. `actions` are handled by the main process.
const PROBLEMS = {
  'emulator-missing': {
    title: "We can't find the emulator",
    summary: 'The emulator program this launcher starts has been moved, renamed or deleted.',
    steps: ['Click "Choose emulator" and pick the emulator\'s .exe file again.', 'If your antivirus removed it, restore it or download it again from the project\'s official page.'],
    actions: [{ id: 'pick-emulator', label: 'Choose emulator' }],
  },
  'game-missing': {
    title: "We can't find the game",
    summary: 'The game folder or file is no longer where it was.',
    steps: ['Click "Choose game" and select your game folder or file again.', 'If it is on an external drive, make sure the drive is plugged in.'],
    actions: [{ id: 'pick-game', label: 'Choose game' }],
  },
  'missing-drivers': {
    title: 'Your graphics driver needs attention',
    summary: 'The game draws with Vulkan, and Windows could not find a working Vulkan driver for your graphics card.',
    steps: ['Install the newest driver for your graphics card (NVIDIA, AMD or Intel) from the manufacturer\'s website.', 'Restart your PC after installing.', 'On laptops, make sure the game uses the dedicated graphics card, not the battery-saving one.'],
    actions: [{ id: 'driver-nvidia', label: 'NVIDIA drivers' }, { id: 'driver-amd', label: 'AMD drivers' }, { id: 'driver-intel', label: 'Intel drivers' }, { id: 'recheck', label: 'Check again' }],
  },
  'gpu-crash': {
    title: 'The graphics driver stopped responding',
    summary: 'The graphics card reset while the game was running.',
    steps: ['Update your graphics driver.', 'Switch Performance mode to "Performance" to lighten the load.', 'Close other heavy apps (browsers with many tabs, recording software).', 'If it keeps happening, clear the shader cache and try again.'],
    actions: [{ id: 'clear-cache', label: 'Clear shader cache' }],
  },
  'out-of-memory': {
    title: 'Your PC ran out of graphics memory',
    summary: 'The game asked for more memory than your graphics card or PC has free.',
    steps: ['Close other apps and games.', 'Switch Performance mode to "Performance".'],
    actions: [],
  },
  'missing-runtime': {
    title: 'A Windows component is missing',
    summary: 'The emulator needs a system file that is not installed (usually the Microsoft Visual C++ runtime or the Vulkan runtime that comes with graphics drivers).',
    steps: ['Install the latest "Microsoft Visual C++ Redistributable (x64)".', 'Update your graphics driver.', 'Restart your PC and try again.'],
    actions: [{ id: 'vcredist', label: 'Get Visual C++ runtime' }],
  },
  'cpu-unsupported': {
    title: "Your processor can't run this emulator build",
    summary: 'The emulator used a processor feature (most often AVX2) that this CPU does not have.',
    steps: ['Check the emulator\'s system requirements.', 'Look for a build of the emulator made for older processors.'],
    actions: [],
  },
  'black-screen': {
    title: 'The game window is black',
    summary: 'The emulator is running, but nothing has appeared on screen for a while.',
    steps: ['Give it a minute on the very first launch: shaders are still being built.', 'Press Alt+Enter or turn Fullscreen off, then use Quick restart.', 'Clear the shader cache and start again (the next launch will take longer).', 'Update your graphics driver.'],
    actions: [{ id: 'restart', label: 'Quick restart' }, { id: 'clear-cache', label: 'Clear shader cache' }],
  },
  'no-sound': {
    title: 'No sound',
    summary: 'Windows has no working speaker or headphone output, or the emulator could not open it.',
    steps: ['Check that your speakers or headphones are plugged in and selected in Windows sound settings.', 'Make sure the game is not muted in the Windows volume mixer.', 'Set Audio latency to "Safe" and use Quick restart.', 'Bluetooth headsets: reconnect them before starting the game.'],
    actions: [{ id: 'sound-settings', label: 'Open sound settings' }],
  },
  'no-controller': {
    title: 'Controller not detected',
    summary: 'No game controller is connected, or Windows is not seeing it.',
    steps: ['Plug the controller in with a USB cable, or pair it again over Bluetooth.', 'Press any button on the controller: it only shows up after its first button press.', 'Close other apps that grab controllers (Steam Big Picture, DS4Windows) or let them handle it.', 'You can always play with keyboard: set Controller to "Keyboard".'],
    actions: [{ id: 'recheck', label: 'Check again' }],
  },
  'crash': {
    title: 'The game closed unexpectedly',
    summary: 'The emulator stopped with an error.',
    steps: ['Use Quick restart to try again.', 'If it happens at the same spot every time, clear the shader cache.', 'Open the log for details you can share when asking for help.'],
    actions: [{ id: 'restart', label: 'Quick restart' }, { id: 'open-log', label: 'Open log' }],
  },
};

const LOG_RULES = [
  [/VK_ERROR_INCOMPATIBLE_DRIVER|ErrorIncompatibleDriver|vulkan-1\.dll|libvulkan|fail\w* to (create|init\w*) (a )?vulkan|no (suitable |compatible )?(vulkan|physical) device/i, 'missing-drivers'],
  [/VK_ERROR_DEVICE_LOST|ErrorDeviceLost/i, 'gpu-crash'],
  [/VK_ERROR_OUT_OF_(DEVICE|HOST)_MEMORY|ErrorOutOf(Device|Host)Memory/i, 'out-of-memory'],
  [/(audio|wasapi|cubeb|sdl_audio|openal)[^\n]*(fail|error|no (output )?device|could ?n.t open)/i, 'no-sound'],
];

// Windows NTSTATUS exit codes (as unsigned 32-bit).
const EXIT_RULES = {
  0xc0000135: 'missing-runtime', 0xc0000139: 'missing-runtime', 0xc0000142: 'missing-runtime',
  0xc000001d: 'cpu-unsupported',
};

// Decide which problem best explains an emulator exit. Returns a problem id or null (clean exit).
function explainExit({ code, signal, spawnError, log = '', userStopped = false }) {
  if (spawnError) return spawnError.code === 'ENOENT' ? 'emulator-missing' : 'crash';
  if (userStopped) return null;
  for (const [re, id] of LOG_RULES) if (re.test(log)) return code === 0 && id === 'no-sound' ? null : id;
  if (code === 0) return null;
  const u = code == null ? null : code >>> 0;
  if (u != null && EXIT_RULES[u]) return EXIT_RULES[u];
  return code != null || signal ? 'crash' : null;
}

function parseVulkanSummary(out) {
  const devices = [];
  const re = /deviceName\s*=\s*(.+)/g;
  let m;
  while ((m = re.exec(out))) devices.push(m[1].trim());
  const api = /apiVersion\s*=\s*([\d.]+)/.exec(out) || /Vulkan Instance Version:\s*([\d.]+)/.exec(out);
  // llvmpipe/SwiftShader are CPU renderers: technically Vulkan, useless for games.
  const real = devices.filter((d) => !/llvmpipe|swiftshader|software/i.test(d));
  return { devices, hardware: real, apiVersion: api ? api[1] : null };
}

async function checkVulkan() {
  const win = process.platform === 'win32';
  const sys32 = win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : null;
  const loader = win
    ? fs.existsSync(path.join(sys32, 'vulkan-1.dll'))
    : ['/usr/lib/x86_64-linux-gnu/libvulkan.so.1', '/usr/lib64/libvulkan.so.1', '/usr/lib/libvulkan.so.1'].some((p) => fs.existsSync(p));
  const candidates = win ? [path.join(sys32, 'vulkaninfo.exe'), 'vulkaninfo'] : ['vulkaninfo'];
  let info = null;
  for (const c of candidates) {
    const out = await run(c, ['--summary']);
    if (out) { info = parseVulkanSummary(out); break; }
  }
  let gpus = [];
  if (win) {
    const out = await run('powershell.exe', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress']);
    try { gpus = [].concat(JSON.parse(out)).map((g) => ({ name: g.Name, driver: g.DriverVersion })); } catch {}
  }
  const ok = info ? info.hardware.length > 0 : loader; // without vulkaninfo, trust the loader's presence
  const name = (info && info.hardware[0]) || (gpus[0] && gpus[0].name) || null;
  return { ok, loader, verified: !!info, device: name, apiVersion: info ? info.apiVersion : null, gpus };
}

module.exports = { PROBLEMS, explainExit, parseVulkanSummary, checkVulkan };
