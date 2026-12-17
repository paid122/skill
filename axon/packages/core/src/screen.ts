// Daily screen: the facts a trader checks before a trade, computed from real closed daily bars.
// Pure functions. Nothing here predicts anything; every tag is a statement about past bars.
import { Decimal, ZERO } from './decimal';
import * as ind from './indicators';
import type { Bar } from './types';

export type ScreenTag = 'OVERSOLD' | 'OVERBOUGHT' | 'BREAKOUT' | 'BREAKDOWN' | 'UPTREND' | 'DOWNTREND' | 'GOLDEN CROSS' | 'DEATH CROSS' | 'HIGH VOLUME' | 'NEAR HIGH' | 'NEAR LOW';
export const SCREEN_TAGS: { tag: ScreenTag; means: string }[] = [
    { tag: 'OVERSOLD', means: 'RSI(14) below 30' },
    { tag: 'OVERBOUGHT', means: 'RSI(14) above 70' },
    { tag: 'BREAKOUT', means: 'last close above the highest high of the 20 days before it' },
    { tag: 'BREAKDOWN', means: 'last close below the lowest low of the 20 days before it' },
    { tag: 'UPTREND', means: 'close above the 50-day average, and the 50-day above the 200-day' },
    { tag: 'DOWNTREND', means: 'close below the 50-day average, and the 50-day below the 200-day' },
    { tag: 'GOLDEN CROSS', means: '50-day average crossed above the 200-day within the last 5 days' },
    { tag: 'DEATH CROSS', means: '50-day average crossed below the 200-day within the last 5 days' },
    { tag: 'HIGH VOLUME', means: 'last day traded more than twice its 20-day average volume' },
    { tag: 'NEAR HIGH', means: 'within 3% of the highest close in the history loaded' },
    { tag: 'NEAR LOW', means: 'within 3% of the lowest close in the history loaded' },
];

export interface DailyScreen {
    /** Open time of the last closed daily bar used. */
    asOf: number; bars: number;
    close: Decimal;
    chg1: Decimal | null; chg5: Decimal | null; chg20: Decimal | null;
    rsi: Decimal | null; ema50: Decimal | null; ema200: Decimal | null;
    /** Highest high / lowest low of the 20 days before the last one. */
    hi20: Decimal | null; lo20: Decimal | null;
    /** 0 = at the 20-day low, 100 = at the 20-day high (including the last day). */
    rangePos: Decimal | null;
    /** Average true range (14) as a percentage of the close: a typical day's travel. */
    atr: Decimal | null; atrPct: Decimal | null;
    /** Last day's volume over its 20-day average; null where the provider reports no volume. */
    volRatio: Decimal | null;
    hiClose: Decimal; loClose: Decimal; fromHiPct: Decimal; fromLoPct: Decimal;
    support: Decimal | null; resistance: Decimal | null;
    tags: ScreenTag[];
}

const pct = (a: Decimal, b: Decimal) => a.div(b).minus(1).times(100);
const at = <T>(xs: T[], back: number): T | null => (xs.length > back ? xs[xs.length - 1 - back] : null);

interface Pre { bars: ind.DBar[]; rsi: ind.Series; e50: ind.Series; e200: ind.Series }
const series = (bars: ind.DBar[]): Pre => { const c = bars.map((b) => b.c as Decimal | null); return { bars, rsi: ind.rsi(c, 14), e50: ind.ema(c, 50), e200: ind.ema(c, 200) }; };
/** The conditions true at bar i, using only bars up to i (no look-ahead). */
function tagsAt(p: Pre, i: number): ScreenTag[] {
    const { bars } = p, close = bars[i].c, rsi = p.rsi[i], ema50 = p.e50[i], ema200 = p.e200[i], tags: ScreenTag[] = [];
    if (rsi && rsi.lt(30)) tags.push('OVERSOLD');
    if (rsi && rsi.gt(70)) tags.push('OVERBOUGHT');
    if (i >= 20) {
        const prior = bars.slice(i - 20, i);
        if (close.gt(Decimal.max(...prior.map((b) => b.h)))) tags.push('BREAKOUT');
        if (close.lt(Decimal.min(...prior.map((b) => b.l)))) tags.push('BREAKDOWN');
        const avgV = prior.reduce((a, b) => a.plus(b.v), ZERO).div(20);
        if (avgV.gt(0) && bars[i].v.gt(avgV.times(2))) tags.push('HIGH VOLUME');
    }
    if (ema50 && ema200 && close.gt(ema50) && ema50.gt(ema200)) tags.push('UPTREND');
    if (ema50 && ema200 && close.lt(ema50) && ema50.lt(ema200)) tags.push('DOWNTREND');
    const a5 = i >= 5 ? p.e50[i - 5] : null, b5 = i >= 5 ? p.e200[i - 5] : null;
    if (ema50 && ema200 && a5 && b5) {
        if (a5.lte(b5) && ema50.gt(ema200)) tags.push('GOLDEN CROSS');
        if (a5.gte(b5) && ema50.lt(ema200)) tags.push('DEATH CROSS');
    }
    return tags;
}

export interface SignalStudy {
    tag: ScreenTag; horizon: number;
    /** Times the condition newly appeared (true on a day, false the day before) with `horizon` days of history after it. */
    n: number; up: number; avgPct: Decimal | null;
    /** The same measure over every day in the history, for comparison. */
    baseN: number; baseUp: number; baseAvgPct: Decimal | null;
}
/**
 * What happened after each past appearance of a condition in this instrument's own history: the close
 * `horizon` days later against the close on the day it appeared. A description of the past, with a
 * small sample; it says nothing certain about the next time.
 */
export function signalHistory(all: Bar[], tag: ScreenTag, horizon: number): SignalStudy | null {
    if (tag === 'NEAR HIGH' || tag === 'NEAR LOW') return null; // defined against the whole history, so there is no fair past to test
    const bars = ind.toDBars(all.filter((b) => b.closed)), n = bars.length;
    if (n < 60 || horizon < 1) return null;
    const p = series(bars), start = 21;
    let prev = tagsAt(p, start - 1).includes(tag), cnt = 0, up = 0, sum = ZERO, baseN = 0, baseUp = 0, baseSum = ZERO;
    for (let i = start; i + horizon < n; i++) {
        const has = tagsAt(p, i).includes(tag), r = bars[i + horizon].c.div(bars[i].c).minus(1).times(100);
        baseN++; baseSum = baseSum.plus(r); if (r.gt(0)) baseUp++;
        if (has && !prev) { cnt++; sum = sum.plus(r); if (r.gt(0)) up++; }
        prev = has;
    }
    return { tag, horizon, n: cnt, up, avgPct: cnt ? sum.div(cnt) : null, baseN, baseUp, baseAvgPct: baseN ? baseSum.div(baseN) : null };
}

/** Needs at least 30 closed daily bars; returns null with fewer. */
export function screenDaily(all: Bar[]): DailyScreen | null {
    const bars = ind.toDBars(all.filter((b) => b.closed));
    const n = bars.length;
    if (n < 30) return null;
    const last = bars[n - 1], close = last.c;
    if (close.lte(0)) return null;
    const closes = bars.map((b) => b.c as Decimal | null);
    const back = (k: number) => { const p = at(bars, k); return p && p.c.gt(0) ? pct(close, p.c) : null; };
    const rsi = at(ind.rsi(closes, 14), 0), ema50 = at(ind.ema(closes, 50), 0), ema200 = at(ind.ema(closes, 200), 0);
    const prior = bars.slice(n - 21, n - 1);
    const hi20 = prior.length === 20 ? Decimal.max(...prior.map((b) => b.h)) : null, lo20 = prior.length === 20 ? Decimal.min(...prior.map((b) => b.l)) : null;
    const win = bars.slice(n - 20), wHi = Decimal.max(...win.map((b) => b.h)), wLo = Decimal.min(...win.map((b) => b.l));
    const rangePos = wHi.gt(wLo) ? close.minus(wLo).div(wHi.minus(wLo)).times(100) : null;
    const atr = at(ind.atr(bars, 14), 0), atrPct = atr ? atr.div(close).times(100) : null;
    const vols = bars.slice(n - 21, n - 1).map((b) => b.v), avgV = vols.length === 20 ? vols.reduce((a, b) => a.plus(b), ZERO).div(20) : ZERO;
    const volRatio = avgV.gt(0) && last.v.gt(0) ? last.v.div(avgV) : null;
    const cs = bars.map((b) => b.c), hiClose = Decimal.max(...cs), loClose = Decimal.min(...cs);
    const fromHiPct = pct(close, hiClose), fromLoPct = pct(close, loClose);
    const lv = ind.levels(bars);
    const below = lv.filter((l) => l.price.lt(close)).sort((a, b) => b.price.cmp(a.price))[0], above = lv.filter((l) => l.price.gt(close)).sort((a, b) => a.price.cmp(b.price))[0];

    const tags = tagsAt(series(bars), n - 1);
    if (n >= 120 && fromHiPct.gte(-3)) tags.push('NEAR HIGH');
    if (n >= 120 && fromLoPct.lte(3)) tags.push('NEAR LOW');

    return { asOf: last.t, bars: n, close, chg1: back(1), chg5: back(5), chg20: back(20), rsi, ema50, ema200, hi20, lo20, rangePos, atr, atrPct, volRatio, hiClose, loClose, fromHiPct, fromLoPct, support: below?.price ?? null, resistance: above?.price ?? null, tags };
}

/**
 * Quantity that loses `riskPct` of equity if price goes from entry to stop. Returns null when the
 * inputs make no sense (stop on the wrong side, zero distance). The risk engine still judges the order.
 */
export function sizeByRisk(equity: Decimal, riskPct: Decimal, entry: Decimal, stop: Decimal, side: 'buy' | 'sell'): Decimal | null {
    if (equity.lte(0) || riskPct.lte(0) || entry.lte(0) || stop.lte(0)) return null;
    const dist = side === 'buy' ? entry.minus(stop) : stop.minus(entry);
    if (dist.lte(0)) return null;
    return equity.times(riskPct).div(100).div(dist);
}
