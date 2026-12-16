// Statistics for the quant agent and the backtester. Decimal throughout.
import { D, Decimal, ZERO, ONE, mean, sum } from './decimal';

/** Simple returns r_i = p_i / p_{i-1} - 1. */
export const returns = (prices: Decimal[]): Decimal[] => prices.slice(1).map((p, i) => p.div(prices[i]).minus(1));
export const logReturns = (prices: Decimal[]): Decimal[] => prices.slice(1).map((p, i) => p.div(prices[i]).ln());

export function variance(xs: Decimal[], sample = true): Decimal {
    if (xs.length < 2) return ZERO;
    const m = mean(xs);
    return sum(xs.map((x) => x.minus(m).pow(2))).div(xs.length - (sample ? 1 : 0));
}
export const stdDev = (xs: Decimal[], sample = true) => variance(xs, sample).sqrt();

/** Annualised Sharpe. `periodsPerYear` e.g. 365 for daily crypto bars. Null when it is undefined. */
export function sharpe(rets: Decimal[], periodsPerYear: number, riskFreePerPeriod: Decimal = ZERO): Decimal | null {
    const sd = stdDev(rets);
    if (rets.length < 2 || sd.isZero()) return null;
    return mean(rets).minus(riskFreePerPeriod).div(sd).times(D(periodsPerYear).sqrt());
}

/** Annualised Sortino: excess return over downside deviation (target 0). */
export function sortino(rets: Decimal[], periodsPerYear: number, target: Decimal = ZERO): Decimal | null {
    if (rets.length < 2) return null;
    const downside = sum(rets.map((r) => (r.lt(target) ? r.minus(target).pow(2) : ZERO))).div(rets.length).sqrt();
    if (downside.isZero()) return null;
    return mean(rets).minus(target).div(downside).times(D(periodsPerYear).sqrt());
}

/** Largest peak-to-trough fall of an equity curve, as a positive fraction (0.25 = −25%). */
export function maxDrawdown(equity: Decimal[]): { maxDd: Decimal; peakIndex: number; troughIndex: number } {
    let peak = equity[0] ?? ZERO, peakI = 0, maxDd = ZERO, bestPeak = 0, trough = 0;
    equity.forEach((e, i) => {
        if (e.gt(peak)) { peak = e; peakI = i; }
        if (peak.gt(0)) {
            const dd = peak.minus(e).div(peak);
            if (dd.gt(maxDd)) { maxDd = dd; bestPeak = peakI; trough = i; }
        }
    });
    return { maxDd, peakIndex: bestPeak, troughIndex: trough };
}
export const drawdownSeries = (equity: Decimal[]): Decimal[] => {
    let peak = equity[0] ?? ZERO;
    return equity.map((e) => { if (e.gt(peak)) peak = e; return peak.gt(0) ? e.minus(peak).div(peak) : ZERO; });
};

export function correlation(a: Decimal[], b: Decimal[]): Decimal | null {
    const n = Math.min(a.length, b.length);
    if (n < 3) return null;
    const x = a.slice(-n), y = b.slice(-n), mx = mean(x), my = mean(y);
    let sxy = ZERO, sxx = ZERO, syy = ZERO;
    for (let i = 0; i < n; i++) { const dx = x[i].minus(mx), dy = y[i].minus(my); sxy = sxy.plus(dx.times(dy)); sxx = sxx.plus(dx.times(dx)); syy = syy.plus(dy.times(dy)); }
    const den = sxx.times(syy).sqrt();
    return den.isZero() ? null : sxy.div(den);
}

/** Ordinary least squares y = a + b·x. */
export function ols(x: Decimal[], y: Decimal[]): { a: Decimal; b: Decimal } | null {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    const mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
    let sxy = ZERO, sxx = ZERO;
    for (let i = 0; i < n; i++) { const dx = x[i].minus(mx); sxy = sxy.plus(dx.times(y[i].minus(my))); sxx = sxx.plus(dx.times(dx)); }
    if (sxx.isZero()) return null;
    const b = sxy.div(sxx);
    return { a: my.minus(b.times(mx)), b };
}

/**
 * Hurst exponent by rescaled-range (R/S) analysis on log returns.
 * ~0.5 random walk, >0.5 trending, <0.5 mean-reverting. Needs at least 64 returns.
 */
export function hurst(prices: Decimal[]): Decimal | null {
    const r = logReturns(prices);
    if (r.length < 64) return null;
    const xs: Decimal[] = [], ys: Decimal[] = [];
    for (let size = 8; size <= Math.floor(r.length / 2); size *= 2) {
        const rs: Decimal[] = [];
        for (let start = 0; start + size <= r.length; start += size) {
            const chunk = r.slice(start, start + size), m = mean(chunk);
            let cum = ZERO, hi = ZERO, lo = ZERO;
            for (const v of chunk) { cum = cum.plus(v.minus(m)); if (cum.gt(hi)) hi = cum; if (cum.lt(lo)) lo = cum; }
            const s = stdDev(chunk, false);
            if (!s.isZero()) rs.push(hi.minus(lo).div(s));
        }
        if (rs.length && mean(rs).gt(0)) { xs.push(D(size).ln()); ys.push(mean(rs).ln()); }
    }
    return ols(xs, ys)?.b ?? null;
}

/**
 * Mean-reversion half-life from an AR(1) fit Δp_t = a + λ·p_{t-1}. Half-life = −ln 2 / λ in bars.
 * Null when λ ≥ 0 (no reversion).
 */
export function halfLife(prices: Decimal[]): Decimal | null {
    if (prices.length < 20) return null;
    const fit = ols(prices.slice(0, -1), prices.slice(1).map((p, i) => p.minus(prices[i])));
    if (!fit || fit.b.gte(0)) return null;
    return D(2).ln().neg().div(fit.b);
}

/** Lag-k autocorrelation. */
export function autocorr(xs: Decimal[], lag = 1): Decimal | null {
    return xs.length > lag + 2 ? correlation(xs.slice(lag), xs.slice(0, -lag)) : null;
}
/** Volatility clustering: lag-1 autocorrelation of squared returns. Clearly positive means vol comes in bursts. */
export const volClustering = (rets: Decimal[]) => autocorr(rets.map((r) => r.pow(2)), 1);

/** Annualised realised volatility as a fraction (0.6 = 60%). */
export const realizedVol = (prices: Decimal[], periodsPerYear: number): Decimal | null =>
    prices.length < 3 ? null : stdDev(logReturns(prices)).times(D(periodsPerYear).sqrt());

/** z-score of the last value against the previous n. */
export function zScore(xs: Decimal[], n: number): Decimal | null {
    if (xs.length < n) return null;
    const w = xs.slice(-n), sd = stdDev(w);
    return sd.isZero() ? null : w[w.length - 1].minus(mean(w)).div(sd);
}

export interface TradeStats { trades: number; winRate: Decimal | null; profitFactor: Decimal | null; expectancy: Decimal | null; avgWin: Decimal | null; avgLoss: Decimal | null; netPnl: Decimal }
/** Win rate, profit factor and expectancy (average P&L per trade) from a list of closed-trade P&Ls. */
export function tradeStats(pnls: Decimal[]): TradeStats {
    const wins = pnls.filter((p) => p.gt(0)), losses = pnls.filter((p) => p.lt(0));
    const gw = sum(wins), gl = sum(losses).abs();
    return {
        trades: pnls.length,
        winRate: pnls.length ? D(wins.length).div(pnls.length) : null,
        profitFactor: gl.isZero() ? null : gw.div(gl),
        expectancy: pnls.length ? sum(pnls).div(pnls.length) : null,
        avgWin: wins.length ? gw.div(wins.length) : null,
        avgLoss: losses.length ? gl.div(losses.length).neg() : null,
        netPnl: sum(pnls),
    };
}
export { ONE };
