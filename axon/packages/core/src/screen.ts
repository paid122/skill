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

/** Needs at least 30 closed daily bars; returns null with fewer. */
export function screenDaily(all: Bar[]): DailyScreen | null {
    const bars = ind.toDBars(all.filter((b) => b.closed));
    const n = bars.length;
    if (n < 30) return null;
    const last = bars[n - 1], close = last.c;
    if (close.lte(0)) return null;
    const closes = bars.map((b) => b.c as Decimal | null);
    const back = (k: number) => { const p = at(bars, k); return p && p.c.gt(0) ? pct(close, p.c) : null; };
    const rsi = at(ind.rsi(closes, 14), 0), e50 = ind.ema(closes, 50), e200 = ind.ema(closes, 200);
    const ema50 = at(e50, 0), ema200 = at(e200, 0);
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

    const tags: ScreenTag[] = [];
    if (rsi && rsi.lt(30)) tags.push('OVERSOLD');
    if (rsi && rsi.gt(70)) tags.push('OVERBOUGHT');
    if (hi20 && close.gt(hi20)) tags.push('BREAKOUT');
    if (lo20 && close.lt(lo20)) tags.push('BREAKDOWN');
    if (ema50 && ema200 && close.gt(ema50) && ema50.gt(ema200)) tags.push('UPTREND');
    if (ema50 && ema200 && close.lt(ema50) && ema50.lt(ema200)) tags.push('DOWNTREND');
    const a5 = at(e50, 5), b5 = at(e200, 5);
    if (ema50 && ema200 && a5 && b5) {
        if (a5.lte(b5) && ema50.gt(ema200)) tags.push('GOLDEN CROSS');
        if (a5.gte(b5) && ema50.lt(ema200)) tags.push('DEATH CROSS');
    }
    if (volRatio && volRatio.gt(2)) tags.push('HIGH VOLUME');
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
