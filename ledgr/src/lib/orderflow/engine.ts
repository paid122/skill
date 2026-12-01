/**
 * Order flow engine (no DOM): builds footprint bars from individual trades.
 *   - each bar: open/high/low/close, volume, buy and sell volume (by aggressor), delta, CVD
 *   - footprint: buy and sell volume at every price level (grouped by the chosen tick multiple)
 *   - diagonal imbalances, stacked imbalances, point of control
 *   - volume profile with value area
 * Bars loaded from history (candles) have volume and delta but no footprint: that builds from live trades.
 */

export interface Trade { price: number; qty: number; time: number; buy: boolean } // buy = the buyer was the aggressor (lifted the offer)

export interface Level { buy: number; sell: number }

export interface Bar {
  t: number; // bar open time (ms)
  o: number; h: number; l: number; c: number;
  vol: number; buy: number; sell: number; delta: number; cvd: number; trades: number;
  levels: Map<number, Level> | null; // key = level index (price / grouping); null for history bars
  maxTrade: number;
}

/** A candle from history: open time, OHLC, total volume and aggressive buy volume (Binance klines carry both). */
export interface Candle { t: number; o: number; h: number; l: number; c: number; vol: number; buyVol: number; trades: number }

export const levelKey = (price: number, g: number) => Math.floor(price / g + 1e-7);
export const levelPrice = (key: number, g: number) => +(key * g).toFixed(10);

export class Footprint {
  bars: Bar[] = [];
  private raw = new Map<number, Trade[]>(); // trades of live bars, kept so the grouping can change
  constructor(public tf: number, public grouping: number, public maxBars = 600) {}

  private bucket(t: number) { return Math.floor(t / this.tf) * this.tf; }

  /** Seed the chart with history candles (no footprint). Replaces anything older than the first live bar. */
  seed(candles: Candle[]) {
    const live = this.bars.filter((b) => b.levels);
    const firstLive = live[0]?.t ?? Infinity;
    const hist: Bar[] = candles.filter((k) => k.t < firstLive).map((k) => ({
      t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, vol: k.vol, buy: k.buyVol, sell: k.vol - k.buyVol, delta: 2 * k.buyVol - k.vol, cvd: 0, trades: k.trades, levels: null, maxTrade: 0,
    }));
    this.bars = [...hist, ...live];
    this.recomputeCvd();
    this.trim();
  }

  add(tr: Trade) {
    const t = this.bucket(tr.time);
    let b = this.bars[this.bars.length - 1];
    if (!b || b.t < t) {
      b = { t, o: tr.price, h: tr.price, l: tr.price, c: tr.price, vol: 0, buy: 0, sell: 0, delta: 0, cvd: b ? b.cvd : 0, trades: 0, levels: new Map(), maxTrade: 0 };
      this.bars.push(b);
      this.raw.set(t, []);
      this.trim();
    } else if (b.t > t) return; // older than the newest bar: ignore (arrives out of order)
    if (!b.levels) { // a history bar that is still forming: turn it into a live bar from here
      b.levels = new Map();
      this.raw.set(b.t, []);
    }
    b.h = Math.max(b.h, tr.price); b.l = Math.min(b.l, tr.price); b.c = tr.price;
    b.vol += tr.qty; b.trades++;
    if (tr.buy) b.buy += tr.qty; else b.sell += tr.qty;
    const d = tr.buy ? tr.qty : -tr.qty;
    b.delta += d; b.cvd += d;
    b.maxTrade = Math.max(b.maxTrade, tr.qty);
    const k = levelKey(tr.price, this.grouping), lv = b.levels.get(k) ?? { buy: 0, sell: 0 };
    if (tr.buy) lv.buy += tr.qty; else lv.sell += tr.qty;
    b.levels.set(k, lv);
    this.raw.get(b.t)?.push(tr);
  }

  /** Change the price grouping: footprints are rebuilt from the stored trades. */
  regroup(g: number) {
    if (g === this.grouping) return;
    this.grouping = g;
    for (const b of this.bars) {
      const ts = this.raw.get(b.t);
      if (!ts || !b.levels) continue;
      const m = new Map<number, Level>();
      for (const tr of ts) { const k = levelKey(tr.price, g), lv = m.get(k) ?? { buy: 0, sell: 0 }; if (tr.buy) lv.buy += tr.qty; else lv.sell += tr.qty; m.set(k, lv); }
      b.levels = m;
    }
  }

  private recomputeCvd() { let c = 0; for (const b of this.bars) { c += b.delta; b.cvd = c; } }

  private trim() {
    while (this.bars.length > this.maxBars) { const b = this.bars.shift()!; this.raw.delete(b.t); }
  }
}

// ------------------------------------------------------------------ analysis

export interface LevelInfo { key: number; buy: number; sell: number; total: number; delta: number; buyImb: boolean; sellImb: boolean }

/**
 * Levels of a bar from low to high with diagonal imbalances: buying at a price compared with selling one level
 * lower (buy[i] ≥ ratio × sell[i-1]), selling compared with buying one level higher (sell[i] ≥ ratio × buy[i+1]).
 */
export function barLevels(b: Bar, ratio = 3, minVol = 0): LevelInfo[] {
  if (!b.levels || !b.levels.size) return [];
  const keys = [...b.levels.keys()];
  const lo = Math.min(...keys), hi = Math.max(...keys), out: LevelInfo[] = [];
  for (let k = lo; k <= hi; k++) {
    const lv = b.levels.get(k) ?? { buy: 0, sell: 0 };
    const below = b.levels.get(k - 1)?.sell ?? 0, above = b.levels.get(k + 1)?.buy ?? 0;
    out.push({
      key: k, buy: lv.buy, sell: lv.sell, total: lv.buy + lv.sell, delta: lv.buy - lv.sell,
      // Both sides must have traded: a level against an empty level isn't counted (too noisy on thin markets).
      buyImb: below > 0 && lv.buy > minVol && lv.buy >= ratio * below,
      sellImb: above > 0 && lv.sell > minVol && lv.sell >= ratio * above,
    });
  }
  return out;
}

/** The level with the most volume (point of control). */
export function poc(levels: { key: number; total: number }[]): number | null {
  let best: { key: number; total: number } | null = null;
  for (const l of levels) if (!best || l.total > best.total) best = l;
  return best ? best.key : null;
}

/** Runs of `min` or more consecutive imbalances on the same side: [fromKey, toKey, side]. */
export function stacked(levels: LevelInfo[], min = 3): [number, number, "buy" | "sell"][] {
  const out: [number, number, "buy" | "sell"][] = [];
  for (const side of ["buy", "sell"] as const) {
    let start: number | null = null, prev = -Infinity;
    const flush = () => { if (start !== null && prev - start + 1 >= min) out.push([start, prev, side]); };
    for (const l of levels) {
      const on = side === "buy" ? l.buyImb : l.sellImb;
      if (on && start !== null && l.key === prev + 1) prev = l.key;
      else if (on) { flush(); start = l.key; prev = l.key; }
      else { flush(); start = null; }
    }
    flush();
  }
  return out;
}

export interface Profile { levels: Map<number, Level>; poc: number | null; vah: number | null; val: number | null; max: number }

/** Volume profile over bars (only bars with a footprint), with the 70% value area around the POC. */
export function profile(bars: Bar[], valueArea = 0.7): Profile {
  const m = new Map<number, Level>();
  for (const b of bars) if (b.levels) for (const [k, lv] of b.levels) { const p = m.get(k) ?? { buy: 0, sell: 0 }; p.buy += lv.buy; p.sell += lv.sell; m.set(k, p); }
  if (!m.size) return { levels: m, poc: null, vah: null, val: null, max: 0 };
  const tot = (k: number) => { const l = m.get(k); return l ? l.buy + l.sell : 0; };
  const keys = [...m.keys()].sort((a, b) => a - b);
  let pk = keys[0], max = 0, all = 0;
  for (const k of keys) { const v = tot(k); all += v; if (v > max) { max = v; pk = k; } }
  let lo = pk, hi = pk, inVa = tot(pk);
  const minK = keys[0], maxK = keys[keys.length - 1];
  while (inVa < all * valueArea && (lo > minK || hi < maxK)) {
    const up = hi < maxK ? tot(hi + 1) : -1, dn = lo > minK ? tot(lo - 1) : -1;
    if (up >= dn) { hi++; inVa += Math.max(0, up); } else { lo--; inVa += Math.max(0, dn); }
  }
  return { levels: m, poc: pk, vah: hi, val: lo, max };
}

/** Binance kline rows → candles (index 9 is the taker-buy base volume, i.e. aggressive buying). */
export function candlesFromKlines(rows: unknown[][]): Candle[] {
  return rows.map((r) => ({ t: Number(r[0]), o: +String(r[1]), h: +String(r[2]), l: +String(r[3]), c: +String(r[4]), vol: +String(r[5]), buyVol: +String(r[9]), trades: Number(r[8]) }));
}
