#!/usr/bin/env node
// Stand-in for an emulator, used only by tests: writes "shaders" to the cache dir, then idles.
// FAKE_MODE=vulkan-fail exits like a missing-driver crash.
const fs = require('fs'), path = require('path');
console.log('args:', JSON.stringify(process.argv.slice(2)));
console.log('perf:', process.env.LAUNCHER_PERF_MODE, 'audio:', process.env.LAUNCHER_AUDIO_LATENCY_MS);
if (process.env.FAKE_MODE === 'vulkan-fail') { console.error('[Render] Failed to create Vulkan instance: VK_ERROR_INCOMPATIBLE_DRIVER'); process.exit(1); }
const dir = process.env.LAUNCHER_SHADER_CACHE;
let n = 0;
const t = setInterval(() => {
  if (dir && n < 5) fs.writeFileSync(path.join(dir, `shader_${n++}.bin`), Buffer.alloc(40000));
}, 300);
process.on('SIGTERM', () => { clearInterval(t); process.exit(0); });
