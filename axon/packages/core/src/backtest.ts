// Backtesting and walk-forward research. Signals are decided on a bar's close and filled at the NEXT bar's
// open (no look-ahead), with variable slippage, maker/taker fees and funding.
import { BPS, D, Decimal, str, ZERO, type Num } from './decimal';
import { atr, ema, highest, lowest, rsi, toDBars, type DBar, type Series } from './indicators';
import { drawdownSeries, maxDrawdown, sharpe, sortino, tradeStats } from './quant';
import type { Bar } from './types';

export type Params = Record<string, number>;
export interface Strategy {
    id: string; name: string; description: string;
    defaults: Params;
    /** Values tried for each parameter during optimisation. */
    grid: Record<string, number[]>;
    /** Bars needed before the first signal. */
    warmup(p: Params): number;
    /** Returns a function giving the target position (-1 short, 0 flat, 1 long) at the close of bar i. */
    prepare(bars: DBar[], p: Params): (i: number, current: number) => number;
    valid?(p: Params): boolean;
}

const closes = (bars: DBar[]): Series => bars.map((b) => b.c);

export const STRATEGIES: Strategy[] = [
    {
        id: 'ema-cross', name: 'EMA crossover', description: 'Long when the fast EMA is above the slow EMA, short when below.',
        defaults: { fast: 12, slow: 48 }, grid: { fast: [8, 12, 21], slow: [34, 48, 89] },
        warmup: (p) => p.slow + 1, valid: (p) => p.fast < p.slow,
        prepare(bars, p) { const f = ema(closes(bars), p.fast), s = ema(closes(bars), p.slow); return (i) => (f[i] === null || s[i] === null ? 0 : f[i]!.gt(s[i]!) ? 1 : -1); },
    },
    {
        id: 'rsi-reversion', name: 'RSI mean reversion', description: 'Buy when RSI falls below the lower band, exit when it recovers above 50; the mirror for shorts.',
        defaults: { period: 14, lower: 30, upper: 70 }, grid: { period: [7, 14, 21], lower: [20, 25, 30], upper: [70, 75, 80] },
        warmup: (p) => p.period + 2,
        prepare(bars, p) {
            const r = rsi(closes(bars), p.period);
            return (i, cur) => {
                const x = r[i]; if (x === null) return 0;
                if (x.lt(p.lower)) return 1;
                if (x.gt(p.upper)) return -1;
                if (cur === 1 && x.gte(50)) return 0;
                if (cur === -1 && x.lte(50)) return 0;
                return cur;
            };
        },
    },
    {
        id: 'donchian', name: 'Donchian breakout', description: 'Long on a close above the prior N-bar high, short below the prior N-bar low; exit on the opposite M-bar extreme.',
        defaults: { entry: 20, exit: 10 }, grid: { entry: [20, 40, 55], exit: [10, 20] },
        warmup: (p) => Math.max(p.entry, p.exit) + 1, valid: (p) => p.exit <= p.entry,
        prepare(bars, p) {
            const hs = bars.map((b) => b.h), ls = bars.map((b) => b.l);
            const eh = highest(hs, p.entry), el = lowest(ls, p.entry), xh = highest(hs, p.exit), xl = lowest(ls, p.exit);
            return (i, cur) => {
                if (i < 1 || eh[i - 1] === null || xh[i - 1] === null) return 0;
                const c = bars[i].c;
                if (c.gt(eh[i - 1]!)) return 1;
                if (c.lt(el[i - 1]!)) return -1;
                if (cur === 1 && c.lt(xl[i - 1]!)) return 0;
                if (cur === -1 && c.gt(xh[i - 1]!)) return 0;
                return cur;
            };
        },
    },
];
export const strategyById = (id: string) => STRATEGIES.find((s) => s.id === id) ?? null;

export interface BacktestConfig {
    initialEquity: Num;
    /** Fraction of equity committed per position (1 = fully invested, no leverage). */
    allocation: Num;
    takerFeeRate: Num; makerFeeRate: Num;
    /** Entries/exits are modelled as taker orders unless this is true. */
    useMaker: boolean;
    /** Slippage floor and cap in bps; the actual figure scales with the fill bar's range. */
    minSlippageBps: Num; maxSlippageBps: Num;
    /** Funding per 8h as a fraction; longs pay when positive. Set '0' for spot. */
    fundingRatePer8h: Num;
    /** Optional ATR stop: exit when price moves this many ATRs against the position. 0 disables. */
    atrStopMult: number;
    tfMs: number;
}
export const DEFAULT_BACKTEST: Omit<BacktestConfig, 'tfMs'> = {
    initialEquity: '10000', allocation: '1', takerFeeRate: '0.0005', makerFeeRate: '0.0002', useMaker: false,
    minSlippageBps: '1', maxSlippageBps: '5', fundingRatePer8h: '0.0001', atrStopMult: 0,
};

export interface BtTrade { direction: 'LONG' | 'SHORT'; entryT: number; exitT: number; entry: Num; exit: Num; qty: Num; pnl: Num; fees: Num; funding: Num; reason: 'signal' | 'stop' | 'end' }
export interface BacktestMetrics {
    netReturnPct: Num; maxDrawdownPct: Num; sharpe: Num | null; sortino: Num | null; profitFactor: Num | null; winRatePct: Num | null;
    expectancy: Num | null; trades: number; feesPaid: Num; fundingPaid: Num; slippagePaid: Num; finalEquity: Num;
}
export interface BacktestResult { metrics: BacktestMetrics; equity: { t: number; equity: Num; drawdownPct: Num }[]; trades: BtTrade[]; params: Params; strategyId: string }

/** Slippage in bps for a fill inside `bar`: 5% of the bar's range, bounded by the configured floor and cap. */
export function slippageBps(bar: DBar, min: Decimal, max: Decimal): Decimal {
    if (bar.o.isZero()) return min;
    const fromRange = bar.h.minus(bar.l).div(bar.o).times(BPS).times('0.05');
    return Decimal.max(min, Decimal.min(max, fromRange));
}

const FUNDING_MS = 8 * 3600e3;

export function runBacktest(input: Bar[] | DBar[], strategy: Strategy, params: Params, cfg: BacktestConfig, range?: { from: number; to: number }): BacktestResult {
    const bars: DBar[] = input.length && typeof (input[0] as Bar).o === 'string' ? toDBars(input as Bar[]) : (input as DBar[]);
    const from = Math.max(range?.from ?? 0, strategy.warmup(params)), to = Math.min(range?.to ?? bars.length, bars.length);
    const sig = strategy.prepare(bars, params);
    const atrS = cfg.atrStopMult > 0 ? atr(bars, 14) : null;
    const feeRate = D(cfg.useMaker ? cfg.makerFeeRate : cfg.takerFeeRate), minS = D(cfg.minSlippageBps), maxS = D(cfg.maxSlippageBps), fund = D(cfg.fundingRatePer8h), alloc = D(cfg.allocation);

    let cash = D(cfg.initialEquity), pos = 0, qty = ZERO, entry = ZERO, entryT = 0, tradeFees = ZERO, tradeFunding = ZERO, stop: Decimal | null = null;
    let fees = ZERO, funding = ZERO, slipCost = ZERO;
    const trades: BtTrade[] = [], curve: { t: number; e: Decimal }[] = [];

    const close = (bar: DBar, ref: Decimal, reason: BtTrade['reason']) => {
        const s = slippageBps(bar, minS, maxS), px = pos === 1 ? ref.times(BPS.minus(s)).div(BPS) : ref.times(BPS.plus(s)).div(BPS);
        const fee = px.times(qty).times(feeRate), gross = px.minus(entry).times(qty).times(pos);
        cash = cash.plus(gross).minus(fee); fees = fees.plus(fee); slipCost = slipCost.plus(px.minus(ref).abs().times(qty));
        trades.push({ direction: pos === 1 ? 'LONG' : 'SHORT', entryT, exitT: bar.t, entry: str(entry), exit: str(px), qty: str(qty), pnl: str(gross.minus(tradeFees).minus(fee).minus(tradeFunding)), fees: str(tradeFees.plus(fee)), funding: str(tradeFunding), reason });
        pos = 0; qty = ZERO; stop = null;
    };
    const open = (bar: DBar, dir: number, i: number) => {
        const s = slippageBps(bar, minS, maxS), px = dir === 1 ? bar.o.times(BPS.plus(s)).div(BPS) : bar.o.times(BPS.minus(s)).div(BPS);
        if (cash.lte(0)) return;
        qty = cash.times(alloc).div(px);
        const fee = px.times(qty).times(feeRate);
        cash = cash.minus(fee); fees = fees.plus(fee); slipCost = slipCost.plus(px.minus(bar.o).abs().times(qty));
        pos = dir; entry = px; entryT = bar.t; tradeFees = fee; tradeFunding = ZERO;
        const a = atrS?.[i - 1];
        stop = a ? (dir === 1 ? px.minus(a.times(cfg.atrStopMult)) : px.plus(a.times(cfg.atrStopMult))) : null;
    };

    for (let i = from; i < to; i++) {
        const bar = bars[i];
        // 1) Act at this bar's open on the signal from the previous close.
        if (i > from || i > 0) {
            const target = i - 1 >= strategy.warmup(params) - 1 ? sig(i - 1, pos) : 0;
            if (target !== pos) {
                if (pos !== 0) close(bar, bar.o, 'signal');
                if (target !== 0) open(bar, target, i);
            }
        }
        // 2) Protective stop inside the bar (filled at the stop, or the open if it gapped through).
        if (pos !== 0 && stop !== null) {
            const s: Decimal = stop;
            if (pos === 1 ? bar.l.lte(s) : bar.h.gte(s)) close(bar, pos === 1 ? Decimal.min(s, bar.o) : Decimal.max(s, bar.o), 'stop');
        }
        // 3) Funding at each 8h boundary crossed by this bar.
        if (pos !== 0 && !fund.isZero()) {
            const crossings = Math.floor((bar.t + cfg.tfMs) / FUNDING_MS) - Math.floor(bar.t / FUNDING_MS);
            if (crossings > 0) {
                const pay = bar.c.times(qty).times(fund).times(crossings).times(pos);
                cash = cash.minus(pay); funding = funding.plus(pay); tradeFunding = tradeFunding.plus(pay);
            }
        }
        // 4) Mark to the close.
        curve.push({ t: bar.t, e: pos === 0 ? cash : cash.plus(bar.c.minus(entry).times(qty).times(pos)) });
    }
    if (pos !== 0 && to > from) { close(bars[to - 1], bars[to - 1].c, 'end'); curve[curve.length - 1].e = cash; }

    return { metrics: metricsOf(curve.map((c) => c.e), trades, D(cfg.initialEquity), cfg.tfMs, fees, funding, slipCost), equity: withDrawdown(curve), trades, params, strategyId: strategy.id };
}

function withDrawdown(curve: { t: number; e: Decimal }[]) {
    const dd = drawdownSeries(curve.map((c) => c.e));
    return curve.map((c, i) => ({ t: c.t, equity: c.e.toFixed(4), drawdownPct: dd[i].times(100).toFixed(4) }));
}

function metricsOf(eq: Decimal[], trades: BtTrade[], initial: Decimal, tfMs: number, fees: Decimal, funding: Decimal, slip: Decimal): BacktestMetrics {
    const ppy = (365 * 86400e3) / tfMs;
    const series = [initial, ...eq];
    const rets = series.slice(1).map((e, i) => (series[i].isZero() ? ZERO : e.div(series[i]).minus(1)));
    const ts = tradeStats(trades.map((t) => D(t.pnl)));
    const final = eq.length ? eq[eq.length - 1] : initial;
    const f = (d: Decimal | null, dp = 4) => (d === null ? null : d.toFixed(dp));
    return {
        netReturnPct: final.div(initial).minus(1).times(100).toFixed(4), maxDrawdownPct: maxDrawdown(series).maxDd.times(100).toFixed(4),
        sharpe: f(sharpe(rets, ppy)), sortino: f(sortino(rets, ppy)), profitFactor: f(ts.profitFactor), winRatePct: ts.winRate ? ts.winRate.times(100).toFixed(2) : null,
        expectancy: f(ts.expectancy), trades: trades.length, feesPaid: fees.toFixed(4), fundingPaid: funding.toFixed(4), slippagePaid: slip.toFixed(4), finalEquity: final.toFixed(4),
    };
}

/** Every valid combination of the strategy's parameter grid. */
export function paramGrid(s: Strategy): Params[] {
    let combos: Params[] = [{}];
    for (const [k, vals] of Object.entries(s.grid)) combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [k]: v })));
    return combos.filter((p) => !s.valid || s.valid(p));
}

const score = (m: BacktestMetrics) => (m.sharpe !== null ? D(m.sharpe) : D(m.netReturnPct).div(100));

export function optimize(bars: DBar[], s: Strategy, cfg: BacktestConfig, range: { from: number; to: number }): { params: Params; metrics: BacktestMetrics } {
    let best: { params: Params; metrics: BacktestMetrics } | null = null;
    for (const p of paramGrid(s)) {
        const r = runBacktest(bars, s, p, cfg, range);
        if (r.metrics.trades === 0) continue;
        if (!best || score(r.metrics).gt(score(best.metrics))) best = { params: p, metrics: r.metrics };
    }
    return best ?? { params: s.defaults, metrics: runBacktest(bars, s, s.defaults, cfg, range).metrics };
}

export interface WalkForwardFold { trainFrom: number; trainTo: number; testFrom: number; testTo: number; params: Params; inSample: BacktestMetrics; outOfSample: BacktestMetrics }
export interface WalkForwardResult { folds: WalkForwardFold[]; outOfSample: BacktestMetrics; equity: { t: number; equity: Num; drawdownPct: Num }[]; trades: BtTrade[]; strategyId: string }

/**
 * Walk-forward analysis: optimise on `trainBars`, trade the next `testBars` with those parameters, roll
 * forward by `testBars`, and chain the out-of-sample segments into one equity curve. Only the chained
 * out-of-sample result says anything about how the strategy might behave on unseen data.
 */
export function walkForward(input: Bar[], s: Strategy, cfg: BacktestConfig, trainBars: number, testBars: number): WalkForwardResult {
    const bars = toDBars(input);
    const folds: WalkForwardFold[] = [], trades: BtTrade[] = [], curve: { t: number; e: Decimal }[] = [];
    let equity = D(cfg.initialEquity), fees = ZERO, funding = ZERO, slip = ZERO;
    for (let start = 0; start + trainBars + testBars <= bars.length; start += testBars) {
        const train = { from: start, to: start + trainBars }, test = { from: start + trainBars, to: start + trainBars + testBars };
        const best = optimize(bars, s, cfg, train);
        const oos = runBacktest(bars, s, best.params, { ...cfg, initialEquity: str(equity) }, test);
        folds.push({ trainFrom: bars[train.from].t, trainTo: bars[train.to - 1].t, testFrom: bars[test.from].t, testTo: bars[test.to - 1].t, params: best.params, inSample: best.metrics, outOfSample: oos.metrics });
        for (const p of oos.equity) curve.push({ t: p.t, e: D(p.equity) });
        trades.push(...oos.trades);
        equity = D(oos.metrics.finalEquity); fees = fees.plus(oos.metrics.feesPaid); funding = funding.plus(oos.metrics.fundingPaid); slip = slip.plus(oos.metrics.slippagePaid);
    }
    return { folds, outOfSample: metricsOf(curve.map((c) => c.e), trades, D(cfg.initialEquity), cfg.tfMs, fees, funding, slip), equity: withDrawdown(curve), trades, strategyId: s.id };
}
