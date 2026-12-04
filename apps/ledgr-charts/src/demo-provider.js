// Offline, deterministic market data for ?demo=1 (and for screenshots without network).
// The price is a pure function of time, so every request agrees with every other one.

const SYMBOLS = [
  { ticker: 'BTCUSDT', description: 'Bitcoin / TetherUS (demo)', type: 'crypto', base: 96000 },
  { ticker: 'ETHUSDT', description: 'Ethereum / TetherUS (demo)', type: 'crypto', base: 3600 },
  { ticker: 'SOLUSDT', description: 'Solana / TetherUS (demo)', type: 'crypto', base: 210 },
];

export function timeframeMs(tf) {
  const m = /^(\d*)([SDWM]?)$/i.exec(String(tf).trim());
  if (!m) return 3_600_000;
  const n = Number(m[1] || 1);
  switch (m[2].toUpperCase()) {
    case 'S': return n * 1000;
    case 'D': return n * 86_400_000;
    case 'W': return n * 7 * 86_400_000;
    case 'M': return n * 30 * 86_400_000;
    default: return n * 60_000;
  }
}

function hash(n) {
  let x = Math.floor(n) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295; // 0..1
}

function priceAt(base, t, seed) {
  const h = t / 3_600_000; // hours
  const drift =
    0.10 * Math.sin(h / 410 + seed) +
    0.05 * Math.sin(h / 97 + seed * 2) +
    0.025 * Math.sin(h / 23 + seed * 3) +
    0.012 * Math.sin(h / 5.3 + seed * 5);
  const noise = 0.004 * (hash(h + seed * 1e6) - 0.5);
  return base * Math.exp(drift + noise);
}

export class DemoProvider {
  info() {
    return { name: 'Demo', supportedTimeframes: ['1', '5', '15', '60', '240', '1D', 'W'] };
  }

  listSymbols() {
    return SYMBOLS.map(({ ticker, description, type }) => ({ ticker, description, type }));
  }

  getSymbolInfo(ticker) {
    return { ticker, description: SYMBOLS.find((s) => s.ticker === ticker)?.description, session: '24x7' };
  }

  async getBars(ticker, timeframe, range = {}) {
    const sym = SYMBOLS.find((s) => s.ticker === ticker.toUpperCase());
    if (!sym) return [];
    const step = timeframeMs(timeframe);
    const seed = SYMBOLS.indexOf(sym) + 1;
    const now = Date.now();
    const to = Math.min(range.to ?? now, now);
    const last = Math.floor(to / step) * step;
    let count = range.limit ?? (range.from != null ? Math.floor((last - range.from) / step) + 1 : 500);
    count = Math.max(1, Math.min(count, 5000));

    const bars = [];
    for (let i = count - 1; i >= 0; i--) {
      const time = last - i * step;
      const open = priceAt(sym.base, time, seed);
      const close = priceAt(sym.base, Math.min(time + step, now), seed);
      const wick = sym.base * 0.0025 * Math.sqrt(step / 3_600_000);
      const high = Math.max(open, close) + wick * hash(time / step + seed);
      const low = Math.min(open, close) - wick * hash(time / step + seed + 7);
      const volume = Math.round(200 + 1800 * hash(time / step + seed + 13)) * (step / 3_600_000);
      bars.push({ time, open, high, low, close, volume });
    }
    return bars;
  }
}

/** A few closed and open trades placed on the demo price path, so the journal isn't empty. */
export function demoTrades() {
  const hour = 3_600_000;
  const now = Math.floor(Date.now() / hour) * hour;
  const px = (sym, t) => {
    const s = SYMBOLS.find((x) => x.ticker === sym);
    return Number(priceAt(s.base, t, SYMBOLS.indexOf(s) + 1).toFixed(2));
  };
  const mk = (id, symbol, side, qty, inH, outH, notes) => ({
    id, symbol, side, qty,
    entryTime: now - inH * hour, entryPrice: px(symbol, now - inH * hour),
    ...(outH != null ? { exitTime: now - outH * hour, exitPrice: px(symbol, now - outH * hour) } : {}),
    notes,
  });
  return [
    mk('demo-1', 'BTCUSDT', 'long', 0.5, 160, 131, 'Reclaim of range low, held the retest.'),
    mk('demo-2', 'BTCUSDT', 'short', 0.4, 118, 96, 'Faded the push into prior high.'),
    mk('demo-3', 'ETHUSDT', 'long', 6, 90, 52, 'Trend continuation after consolidation.'),
    mk('demo-4', 'BTCUSDT', 'long', 0.3, 70, 41, 'Breakout entry, stop under the base.'),
    mk('demo-5', 'SOLUSDT', 'short', 40, 48, 20, 'Lower high on the 1h.'),
    mk('demo-6', 'BTCUSDT', 'long', 0.25, 18, null, 'Still running. Trail under the last swing.'),
  ];
}
