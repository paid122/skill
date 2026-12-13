'use strict';
const fs = require('fs');
const path = require('path');

function stat(dir) {
  let files = 0, bytes = 0;
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { bytes += fs.statSync(p).size; files++; } catch {} }
    }
  };
  if (dir) walk(dir);
  return { files, bytes };
}

// Empties the cache folder but keeps the folder itself.
function clear(dir) {
  if (!dir || !fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
}

// Watches the cache grow. "building" while it keeps growing, "ready" once it
// has been quiet for `quietMs`. No percentages: the total isn't knowable.
class Tracker {
  constructor(dir, { quietMs = 20000, now = Date.now } = {}) {
    this.dir = dir; this.quietMs = quietMs; this.now = now;
    this.last = stat(dir); this.start = this.last; this.lastChange = now(); this.phase = 'building';
  }
  poll() {
    const cur = stat(this.dir);
    if (cur.bytes !== this.last.bytes || cur.files !== this.last.files) { this.lastChange = this.now(); this.phase = 'building'; }
    else if (this.now() - this.lastChange >= this.quietMs) this.phase = 'ready';
    this.last = cur;
    return { phase: this.phase, files: cur.files, bytes: cur.bytes, added: cur.files - this.start.files };
  }
}

module.exports = { stat, clear, Tracker };
