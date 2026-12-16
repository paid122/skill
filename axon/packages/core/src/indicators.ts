// Technical indicators on Decimal. Every function returns one value per input bar (null while warming up).
import { D, Decimal, ZERO, HUNDRED, dmax, dmin } from './decimal';
import type { Bar } from './types';

export type Series = (Decimal | null)[];
export interface DBar { t: number; o: Decimal; h: Decimal; l: Decimal; c: Decimal; v: Decimal; bv: Decimal | null }
export const toDBars = (bars: Bar[]): DBar[] => bars.map((b) => ({ t: b.t, o: D(b.o), h: D(b.h), l: D(b.l), c: D(b.c), v: D(b.v), bv: b.bv === null ? null : D(b.bv) }));
/** For plotting only: canvas coordinates are the one place floats are allowed. */
export const toNumbers = (s: Series): (number | null)[] => s.map((x) => (x === null ? null : x.toNumber()));

export function sma(src: Series, n: number): Series {
    const out: Series = new Array(src.length).fill(null);
    let acc = ZERO, count = 0;
    for (let i = 0; i < src.length; i++) {
        const x = src[i];
        if (x === null) { acc = ZERO; count = 0; continue; }
        acc = acc.plus(x); count++;
        if (count > n) { acc = acc.minus(src[i - n]!); count = n; }
        if (count === n) out[i] = acc.div(n);
    }
    return out;
}

/** EMA seeded with the SMA of the first n values. */
export function ema(src: Series, n: number): Series {
    const out: Series = new Array(src.length).fill(null);
    const k = D(2).div(n + 1);
    let prev: Decimal | null = null, acc = ZERO, count = 0;
    for (let i = 0; i < src.length; i++) {
        const x = src[i];
        if (x === null) continue;
        if (prev === null) {
            acc = acc.plus(x); count++;
            if (count === n) { prev = acc.div(n); out[i] = prev; }
        } else { prev = x.minus(prev).times(k).plus(prev); out[i] = prev; }
    }
    return out;
}

/** Wilder's smoothing (RMA), used by RSI and ATR. */
export function rma(src: Series, n: number): Series {
    const out: Series = new Array(src.length).fill(null);
    let prev: Decimal | null = null, acc = ZERO, count = 0;
    for (let i = 0; i < src.length; i++) {
        const x = src[i];
        if (x === null) continue;
        if (prev === null) {
            acc = acc.plus(x); count++;
            if (count === n) { prev = acc.div(n); out[i] = prev; }
        } else { prev = prev.times(n - 1).plus(x).div(n); out[i] = prev; }
    }
    return out;
}

export function stdev(src: Series, n: number): Series {
    const out: Series = new Array(src.length).fill(null);
    const m = sma(src, n);
    for (let i = 0; i < src.length; i++) {
        const mu = m[i];
        if (mu === null) continue;
        let acc = ZERO;
        for (let j = i - n + 1; j <= i; j++) { const d = src[j]!.minus(mu); acc = acc.plus(d.times(d)); }
        out[i] = acc.div(n).sqrt();
    }
    return out;
}

export function rsi(close: Series, n = 14): Series {
    const gains: Series = [null], losses: Series = [null];
    for (let i = 1; i < close.length; i++) {
        const a = close[i], b = close[i - 1];
        if (a === null || b === null) { gains.push(null); losses.push(null); continue; }
        const d = a.minus(b);
        gains.push(d.gt(0) ? d : ZERO); losses.push(d.lt(0) ? d.neg() : ZERO);
    }
    const ag = rma(gains, n), al = rma(losses, n);
    return close.map((_, i) => {
        const g = ag[i], l = al[i];
        if (g === null || l === null) return null;
        if (l.isZero()) return g.isZero() ? D(50) : HUNDRED;
        return HUNDRED.minus(HUNDRED.div(g.div(l).plus(1)));
    });
}

export function macd(close: Series, fast = 12, slow = 26, signal = 9): { macd: Series; signal: Series; hist: Series } {
    const f = ema(close, fast), s = ema(close, slow);
    const line: Series = close.map((_, i) => (f[i] !== null && s[i] !== null ? f[i]!.minus(s[i]!) : null));
    const sig = ema(line, signal);
    return { macd: line, signal: sig, hist: line.map((m, i) => (m !== null && sig[i] !== null ? m.minus(sig[i]!) : null)) };
}

export function bollinger(close: Series, n = 20, k = 2): { mid: Series; upper: Series; lower: Series } {
    const mid = sma(close, n), sd = stdev(close, n);
    return {
        mid,
        upper: mid.map((m, i) => (m !== null && sd[i] !== null ? m.plus(sd[i]!.times(k)) : null)),
        lower: mid.map((m, i) => (m !== null && sd[i] !== null ? m.minus(sd[i]!.times(k)) : null)),
    };
}

export function trueRange(bars: DBar[]): Series {
    return bars.map((b, i) => {
        if (i === 0) return b.h.minus(b.l);
        const pc = bars[i - 1].c;
        return dmax(b.h.minus(b.l), b.h.minus(pc).abs(), b.l.minus(pc).abs());
    });
}
export const atr = (bars: DBar[], n = 14): Series => rma(trueRange(bars), n);

function rolling(src: Series, n: number, pick: (...xs: Decimal[]) => Decimal): Series {
    return src.map((_, i) => {
        if (i < n - 1) return null;
        const w: Decimal[] = [];
        for (let j = i - n + 1; j <= i; j++) { const x = src[j]; if (x === null) return null; w.push(x); }
        return pick(...w);
    });
}
export const highest = (src: Series, n: number) => rolling(src, n, dmax);
export const lowest = (src: Series, n: number) => rolling(src, n, dmin);

export function stochRsi(close: Series, rsiN = 14, stochN = 14, kN = 3, dN = 3): { k: Series; d: Series } {
    const r = rsi(close, rsiN), hi = highest(r, stochN), lo = lowest(r, stochN);
    const raw: Series = r.map((x, i) => {
        if (x === null || hi[i] === null || lo[i] === null) return null;
        const range = hi[i]!.minus(lo[i]!);
        return range.isZero() ? ZERO : x.minus(lo[i]!).div(range).times(100);
    });
    const k = sma(raw, kN);
    return { k, d: sma(k, dN) };
}

/** VWAP anchored to the UTC day (resets at 00:00 UTC), on typical price. */
export function vwap(bars: DBar[]): Series {
    let pv = ZERO, vol = ZERO, day = -1;
    return bars.map((b) => {
        const d = Math.floor(b.t / 86400e3);
        if (d !== day) { day = d; pv = ZERO; vol = ZERO; }
        pv = pv.plus(b.h.plus(b.l).plus(b.c).div(3).times(b.v)); vol = vol.plus(b.v);
        return vol.isZero() ? null : pv.div(vol);
    });
}

/** Ichimoku. spanA/spanB are returned unshifted; `displacement` says how far forward to plot them. */
export function ichimoku(bars: DBar[], conv = 9, base = 26, spanBN = 52) {
    const hs = bars.map((b) => b.h), ls = bars.map((b) => b.l);
    const mid = (n: number): Series => { const h = highest(hs, n), l = lowest(ls, n); return h.map((x, i) => (x !== null && l[i] !== null ? x.plus(l[i]!).div(2) : null)); };
    const tenkan = mid(conv), kijun = mid(base);
    return {
        tenkan, kijun,
        spanA: tenkan.map((t, i) => (t !== null && kijun[i] !== null ? t.plus(kijun[i]!).div(2) : null)) as Series,
        spanB: mid(spanBN),
        displacement: base,
    };
}

export function heikinAshi(bars: DBar[]): DBar[] {
    const out: DBar[] = [];
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i], c = b.o.plus(b.h).plus(b.l).plus(b.c).div(4);
        const o = i === 0 ? b.o.plus(b.c).div(2) : out[i - 1].o.plus(out[i - 1].c).div(2);
        out.push({ t: b.t, o, c, h: dmax(b.h, o, c), l: dmin(b.l, o, c), v: b.v, bv: b.bv });
    }
    return out;
}

/** Cumulative volume delta: running sum of (taker buy − taker sell). Null where the source has no split. */
export function cvd(bars: DBar[]): Series {
    let acc = ZERO;
    return bars.map((b) => {
        if (b.bv === null) return null;
        acc = acc.plus(b.bv.times(2).minus(b.v));
        return acc;
    });
}

export interface ProfileRow { price: Decimal; volume: Decimal; buy: Decimal }
/**
 * Volume profile over bars: each bar's volume is spread evenly across the price buckets its range covers.
 * That is the standard approximation when only candles (not every trade) are available.
 */
export function volumeProfile(bars: DBar[], buckets = 48): { rows: ProfileRow[]; poc: Decimal | null } {
    if (!bars.length) return { rows: [], poc: null };
    const lo = dmin(...bars.map((b) => b.l)), hi = dmax(...bars.map((b) => b.h));
    const span = hi.minus(lo);
    if (span.isZero()) return { rows: [{ price: lo, volume: bars.reduce((a, b) => a.plus(b.v), ZERO), buy: ZERO }], poc: lo };
    const step = span.div(buckets);
    const rows: ProfileRow[] = Array.from({ length: buckets }, (_, i) => ({ price: lo.plus(step.times(i).plus(step.div(2))), volume: ZERO, buy: ZERO }));
    const idx = (p: Decimal) => Math.min(buckets - 1, Math.max(0, p.minus(lo).div(step).floor().toNumber()));
    for (const b of bars) {
        const a = idx(b.l), z = idx(b.h), n = z - a + 1;
        const share = b.v.div(n), buyShare = (b.bv ?? ZERO).div(n);
        for (let i = a; i <= z; i++) { rows[i].volume = rows[i].volume.plus(share); rows[i].buy = rows[i].buy.plus(buyShare); }
    }
    let poc = rows[0];
    for (const r of rows) if (r.volume.gt(poc.volume)) poc = r;
    return { rows, poc: poc.price };
}

/** Swing highs/lows: a bar whose high (low) is the extreme of `w` bars on each side. */
export function pivots(bars: DBar[], w = 5): { highs: { i: number; price: Decimal }[]; lows: { i: number; price: Decimal }[] } {
    const highs: { i: number; price: Decimal }[] = [], lows: { i: number; price: Decimal }[] = [];
    for (let i = w; i < bars.length - w; i++) {
        let isH = true, isL = true;
        for (let j = i - w; j <= i + w && (isH || isL); j++) {
            if (j === i) continue;
            if (bars[j].h.gte(bars[i].h)) isH = false;
            if (bars[j].l.lte(bars[i].l)) isL = false;
        }
        if (isH) highs.push({ i, price: bars[i].h });
        if (isL) lows.push({ i, price: bars[i].l });
    }
    return { highs, lows };
}

/** Clusters pivot prices that sit within `tolPct` percent of each other into support/resistance levels. */
export function levels(bars: DBar[], w = 5, tolPct = 0.4): { price: Decimal; touches: number; kind: 'support' | 'resistance' }[] {
    if (!bars.length) return [];
    const { highs, lows } = pivots(bars, w);
    const last = bars[bars.length - 1].c;
    const pts = [...highs, ...lows].map((p) => p.price).sort((a, b) => a.cmp(b));
    const out: { price: Decimal; touches: number; kind: 'support' | 'resistance' }[] = [];
    let group: Decimal[] = [];
    const flushGroup = () => {
        if (group.length >= 2) {
            const price = group.reduce((a, b) => a.plus(b), ZERO).div(group.length);
            out.push({ price, touches: group.length, kind: price.lt(last) ? 'support' : 'resistance' });
        }
        group = [];
    };
    for (const p of pts) {
        if (group.length && p.minus(group[0]).div(group[0]).times(100).gt(tolPct)) flushGroup();
        group.push(p);
    }
    flushGroup();
    return out.sort((a, b) => b.touches - a.touches).slice(0, 8);
}
