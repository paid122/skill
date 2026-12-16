// Every indicator is computed by @axon/core on Decimal; only the finished series is turned into plot numbers.
import { ind, toDBars, toNumbers, type Bar, type DBar } from '@axon/core';
import type { CBar, FillSpec, OverlaySpec, PaneSpec, Studies } from './AxonChart';

export type StudyId = 'vwap' | 'ema20' | 'ema50' | 'ema200' | 'bb' | 'ichimoku' | 'macd' | 'rsi' | 'stoch' | 'atr' | 'cvd';
export const STUDY_LABELS: Record<StudyId, string> = {
    vwap: 'VWAP', ema20: 'EMA20', ema50: 'EMA50', ema200: 'EMA200', bb: 'BB', ichimoku: 'ICHI', macd: 'MACD', rsi: 'RSI', stoch: 'STOCH', atr: 'ATR', cvd: 'CVD',
};
export const STUDY_IDS = Object.keys(STUDY_LABELS) as StudyId[];

/** Plot coordinates for one bar. Not used for any money calculation. */
export const toCBar = (b: Bar): CBar => ({ t: b.t, o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v) });
const dToC = (b: DBar): CBar => ({ t: b.t, o: b.o.toNumber(), h: b.h.toNumber(), l: b.l.toNumber(), c: b.c.toNumber(), v: b.v.toNumber() });

export function computeStudies(bars: Bar[], on: ReadonlySet<StudyId>, heikin: boolean): Studies {
    const overlays: OverlaySpec[] = [], fills: FillSpec[] = [], panes: PaneSpec[] = [];
    if (!bars.length) return { overlays, fills, panes, display: null };
    const d = toDBars(bars), close = d.map((b) => b.c);
    if (on.has('vwap')) overlays.push({ id: 'vwap', label: 'VWAP', color: '#FFD23F', values: toNumbers(ind.vwap(d)), width: 1.4 });
    if (on.has('ema20')) overlays.push({ id: 'ema20', label: 'EMA20', color: '#4DA3FF', values: toNumbers(ind.ema(close, 20)) });
    if (on.has('ema50')) overlays.push({ id: 'ema50', label: 'EMA50', color: '#C77DFF', values: toNumbers(ind.ema(close, 50)) });
    if (on.has('ema200')) overlays.push({ id: 'ema200', label: 'EMA200', color: '#FF9F1C', values: toNumbers(ind.ema(close, 200)) });
    if (on.has('bb')) {
        const bb = ind.bollinger(close, 20, 2), u = toNumbers(bb.upper), l = toNumbers(bb.lower);
        fills.push({ a: u, b: l, colorAbove: 'rgba(77,163,255,0.06)', colorBelow: 'rgba(77,163,255,0.06)' });
        overlays.push({ id: 'bbu', label: 'BB upper', color: '#4DA3FF88', values: u, width: 1 }, { id: 'bbm', label: 'BB mid', color: '#4DA3FF55', values: toNumbers(bb.mid), width: 1, dash: [3, 3] }, { id: 'bbl', label: 'BB lower', color: '#4DA3FF88', values: l, width: 1 });
    }
    if (on.has('ichimoku')) {
        const ic = ind.ichimoku(d), a = toNumbers(ic.spanA), b = toNumbers(ic.spanB), sh = ic.displacement;
        // Senkou spans are plotted `displacement` bars ahead of the bar they were computed on.
        fills.push({ a, b, shift: sh, colorAbove: 'rgba(0,230,118,0.10)', colorBelow: 'rgba(255,23,68,0.10)' });
        overlays.push(
            { id: 'tenkan', label: 'Tenkan', color: '#4DA3FF', values: toNumbers(ic.tenkan), width: 1 }, { id: 'kijun', label: 'Kijun', color: '#FF6B9D', values: toNumbers(ic.kijun), width: 1 },
            { id: 'spanA', label: 'Span A', color: '#00E67688', values: a, width: 1, shift: sh }, { id: 'spanB', label: 'Span B', color: '#FF174488', values: b, width: 1, shift: sh },
        );
    }
    if (on.has('macd')) {
        const m = ind.macd(close);
        panes.push({ id: 'macd', label: 'MACD 12 26 9', lines: [{ values: toNumbers(m.macd), color: '#4DA3FF' }, { values: toNumbers(m.signal), color: '#FF9F1C', name: 'sig' }], hist: toNumbers(m.hist), symmetric: true });
    }
    if (on.has('rsi')) panes.push({ id: 'rsi', label: 'RSI 14', lines: [{ values: toNumbers(ind.rsi(close, 14)), color: '#C77DFF' }], fixed: [0, 100], guides: [30, 70] });
    if (on.has('stoch')) {
        const s = ind.stochRsi(close);
        panes.push({ id: 'stoch', label: 'StochRSI 14 14 3 3', lines: [{ values: toNumbers(s.k), color: '#4DA3FF', name: 'K' }, { values: toNumbers(s.d), color: '#FF9F1C', name: 'D' }], fixed: [0, 100], guides: [20, 80] });
    }
    if (on.has('atr')) panes.push({ id: 'atr', label: 'ATR 14', lines: [{ values: toNumbers(ind.atr(d, 14)), color: '#FFD23F' }] });
    if (on.has('cvd')) {
        const c = toNumbers(ind.cvd(d)), has = c.some((x) => x !== null);
        panes.push({ id: 'cvd', label: 'CVD', lines: [{ values: c, color: '#00E676' }], note: has ? '(from first loaded bar)' : 'source has no taker buy/sell split for this timeframe' });
    }
    return { overlays, fills, panes, display: heikin ? ind.heikinAshi(d).map(dToC) : null };
}

/** Volume profile of bars[first..last]. */
export function computeProfile(bars: Bar[], first: number, last: number) {
    if (first < 0 || last < first) return null;
    const p = ind.volumeProfile(toDBars(bars.slice(first, last + 1)), 48);
    return { rows: p.rows.map((r) => ({ price: r.price.toNumber(), volume: r.volume.toNumber(), buy: r.buy.toNumber() })), poc: p.poc ? p.poc.toNumber() : null };
}
