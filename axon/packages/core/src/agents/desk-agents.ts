// Agents 06 (Risk), 07 (Execution) and 08 (Strategy Research).
import { BPS, D, Decimal, str, ZERO, type Num } from '../decimal';
import { DEFAULT_BACKTEST, optimize, runBacktest, STRATEGIES, type BacktestConfig, type BacktestMetrics, type Params } from '../backtest';
import type { TradingDesk } from '../desk';
import { depthQuote, estimateSlippageBps, midOf } from '../execution';
import { toDBars } from '../indicators';
import { tradeStats } from '../quant';
import type { RiskDecision } from '../risk';
import type { AssetId } from '../symbols';
import type { ClosedTrade, Fill, OrderRequest, Position, TradeHypothesis } from '../trading';
import type { Bar, BookSnapshot } from '../types';
import { signal, type AgentSignal } from './types';

// ───────── Agent 06: Risk Intelligence ─────────
export interface RiskReview { verdict: 'APPROVE' | 'REJECT'; order: OrderRequest | null; decision: RiskDecision | null; reasons: string[] }

/**
 * Sizes a hypothesis to the configured limits and asks the deterministic risk engine for a verdict.
 * This agent has no discretion: its answer IS the engine's answer. It cannot approve what the engine
 * rejects, and nothing upstream (including a 100%-confidence hypothesis) changes the outcome.
 */
export function riskReview(h: TradeHypothesis, desk: TradingDesk, stepSize: Num = '0.00001'): RiskReview {
    const p = desk.portfolio, entry = D(h.entry), stop = D(h.stopLoss), side = h.direction === 'LONG' ? 'buy' as const : 'sell' as const;
    const cur = p.qty(h.assetId);
    let other = ZERO;
    for (const pos of p.positions.values()) if (pos.assetId !== h.assetId) other = other.plus(D(pos.qty).abs().times(p.marks.get(pos.assetId) ?? pos.avgEntry));
    const sameDir = cur.isZero() || cur.isPositive() === (side === 'buy');
    let qty = desk.risk.maxQty({ equity: p.equity(), price: entry, stop, currentAssetNotional: sameDir ? cur.abs().times(entry) : ZERO, otherExposure: other });
    // Shave 1% so rounding and a moving price do not tip a full-size order over a limit.
    qty = qty.times('0.99').div(stepSize).floor().times(stepSize);
    if (qty.lte(0)) return { verdict: 'REJECT', order: null, decision: null, reasons: ['No capacity left under the risk limits for this asset.'] };
    const order: OrderRequest = { assetId: h.assetId, side, type: 'market', qty: str(qty), stopLoss: h.stopLoss, takeProfit: h.takeProfit, source: 'orchestrator', hypothesisId: h.id };
    const decision = desk.preview(order);
    const reasons = [...decision.reasons];
    if (desk.automationFrozen) reasons.push('Automated trading is frozen after a circuit breaker trip.');
    return { verdict: reasons.length === 0 && decision.approved ? 'APPROVE' : 'REJECT', order, decision, reasons };
}

export function riskIntelligence(desk: TradingDesk, now: number): AgentSignal {
    const a = desk.snapshot(), L = desk.risk.getLimits(), c = desk.risk.getCircuit();
    const lossUsed = D(a.dailyPnlPct).lt(0) ? D(a.dailyPnlPct).abs().div(L.maxDailyLossPct).toNumber() : 0;
    const levUsed = D(a.leverage).div(L.maxLeverage).toNumber();
    const state = c.tripped ? 'CIRCUIT BREAKER TRIPPED' : lossUsed > 0.7 || levUsed > 0.85 ? 'ELEVATED' : 'NORMAL';
    return signal('06', null, now, 'NEUTRAL', 1, `Risk state ${state}: leverage ${D(a.leverage).toFixed(2)}x of ${L.maxLeverage}x, daily P&L ${D(a.dailyPnlPct).toFixed(2)}% against a −${L.maxDailyLossPct}% limit.`, {
        state, leverage: D(a.leverage).toFixed(3), max_leverage: L.maxLeverage, daily_pnl_pct: D(a.dailyPnlPct).toFixed(3), max_daily_loss_pct: L.maxDailyLossPct,
        open_positions: a.positions.length, max_open_positions: L.maxOpenPositions, circuit: c.tripped ? (c.reason ?? 'tripped') : 'armed', execution_mode: a.mode,
    });
}

// ───────── Agent 07: Execution Intelligence ─────────
export interface ExecutionPlan {
    style: 'MARKET' | 'LIMIT' | 'TWAP' | 'VWAP';
    limitPrice: Num | null; spreadBps: Num | null; estSlippageBps: Num | null; bookParticipationPct: Num | null;
    slices: { qty: Num; delayMs: number }[];
    reason: string;
}

/** Chooses how to work an order from the live book: cross, rest at the touch, or slice it over time. */
export function planExecution(side: 'buy' | 'sell', qty: Decimal, book: BookSnapshot | null, opts: { maxSlippageBps?: Num; volumeCurve?: Decimal[] } = {}): ExecutionPlan {
    const one = (reason: string): ExecutionPlan => ({ style: 'MARKET', limitPrice: null, spreadBps: null, estSlippageBps: null, bookParticipationPct: null, slices: [{ qty: str(qty), delayMs: 0 }], reason });
    if (!book || !book.bids.length || !book.asks.length) return one('No order book available; a single market order priced off the last trade.');
    const mid = midOf(book)!, bid = D(book.bids[0][0]), ask = D(book.asks[0][0]);
    const spread = ask.minus(bid).div(mid).times(BPS), slip = estimateSlippageBps(book, side, qty), depth = depthQuote(book, side)!;
    const part = depth.isZero() ? D(100) : qty.times(mid).div(depth).times(100);
    const base = { spreadBps: spread.toFixed(3), estSlippageBps: slip ? slip.toFixed(3) : null, bookParticipationPct: part.toFixed(3) };
    const cap = D(opts.maxSlippageBps ?? '10');
    if (part.gt(10) || slip === null) {
        // Too large for the visible book: slice so each child takes at most ~5% of depth.
        const n = Math.min(20, Math.max(2, part.div(5).ceil().toNumber()));
        const curve = opts.volumeCurve && opts.volumeCurve.length >= n ? opts.volumeCurve.slice(0, n) : null;
        const total = curve ? curve.reduce((a, b) => a.plus(b), ZERO) : ZERO;
        const slices = Array.from({ length: n }, (_, i) => ({ qty: str(curve && total.gt(0) ? qty.times(curve[i]).div(total) : qty.div(n)), delayMs: i * 30_000 }));
        return { style: curve && total.gt(0) ? 'VWAP' : 'TWAP', limitPrice: null, ...base, slices, reason: `Order is ${part.toFixed(1)}% of visible depth; split into ${n} child orders 30s apart${curve ? ' weighted by the volume curve' : ''}.` };
    }
    if (spread.gt(5) || slip.gt(cap)) {
        return { style: 'LIMIT', limitPrice: str(side === 'buy' ? bid : ask), ...base, slices: [{ qty: str(qty), delayMs: 0 }], reason: `Spread ${spread.toFixed(1)} bps / est. slippage ${slip.toFixed(1)} bps: rest a limit at the touch to earn the maker fee.` };
    }
    return { style: 'MARKET', limitPrice: null, ...base, slices: [{ qty: str(qty), delayMs: 0 }], reason: `Tight spread (${spread.toFixed(2)} bps) and ${slip.toFixed(2)} bps expected slippage: cross with a market order.` };
}

/** Checks the ledger's positions against the sum of fills; any difference is a reconciliation break. */
export function reconcile(fills: Fill[], positions: Position[]): { assetId: AssetId; fromFills: Num; ledger: Num }[] {
    const net = new Map<AssetId, Decimal>();
    for (const f of fills) net.set(f.assetId, (net.get(f.assetId) ?? ZERO).plus(f.side === 'buy' ? f.qty : D(f.qty).neg()));
    const breaks: { assetId: AssetId; fromFills: Num; ledger: Num }[] = [];
    const ids = new Set<AssetId>([...net.keys(), ...positions.map((p) => p.assetId)]);
    for (const id of ids) {
        const a = net.get(id) ?? ZERO, b = D(positions.find((p) => p.assetId === id)?.qty ?? 0);
        if (!a.eq(b)) breaks.push({ assetId: id, fromFills: str(a), ledger: str(b) });
    }
    return breaks;
}

export function executionIntelligence(desk: TradingDesk, fills: Fill[], now: number): AgentSignal {
    const lat = desk.latencies, sorted = [...lat].sort((a, b) => a - b);
    const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null);
    const slips = fills.filter((f) => f.liquidity === 'taker').map((f) => D(f.slippageBps));
    const avgSlip = slips.length ? slips.reduce((a, b) => a.plus(b), ZERO).div(slips.length) : null;
    const breaks = reconcile(fills, [...desk.portfolio.positions.values()]);
    return signal('07', null, now, 'NEUTRAL', 1, `${fills.length} fills this session; ${avgSlip ? `average taker slippage ${avgSlip.toFixed(2)} bps` : 'no taker fills yet'}; reconciliation ${breaks.length ? `${breaks.length} break(s)` : 'clean'}.`, {
        fills: fills.length, avg_taker_slippage_bps: avgSlip ? avgSlip.toFixed(3) : null, latency_p50_ms: pct(0.5), latency_p95_ms: pct(0.95), open_orders: desk.openOrders().length, reconciliation_breaks: breaks.length, mode: desk.engine.mode,
    }, breaks.length ? 'ledger does not match fills' : undefined);
}

// ───────── Agent 08: Strategy Research ─────────
export interface StrategyProposal { strategyId: string; name: string; currentParams: Params; proposedParams: Params; inSample: BacktestMetrics; outOfSample: BacktestMetrics; note: string }
export interface ResearchReport { assetId: AssetId; ts: number; proposals: StrategyProposal[]; review: { trades: number; winRatePct: string | null; profitFactor: string | null; expectancy: string | null; netPnl: string } }

/**
 * Post-trade review plus parameter research: for each strategy, optimise on the first 70% of the bars and
 * report how the chosen parameters did on the untouched last 30%. Proposals are advice for the operator
 * to backtest further; nothing here changes live behaviour. `pause` lets the caller yield the event loop.
 */
export async function strategyResearch(assetId: AssetId, bars: Bar[], tfMs: number, closed: ClosedTrade[], now: number, pause: () => Promise<void> = async () => {}): Promise<ResearchReport> {
    const d = toDBars(bars), cfg: BacktestConfig = { ...DEFAULT_BACKTEST, tfMs }, split = Math.floor(d.length * 0.7);
    const proposals: StrategyProposal[] = [];
    if (d.length >= 300) {
        for (const s of STRATEGIES) {
            await pause();
            const best = optimize(d, s, cfg, { from: 0, to: split });
            await pause();
            const oos = runBacktest(d, s, best.params, cfg, { from: split, to: d.length }).metrics;
            const held = oos.sharpe !== null && D(oos.sharpe).gt(0) && D(oos.netReturnPct).gt(0);
            proposals.push({ strategyId: s.id, name: s.name, currentParams: s.defaults, proposedParams: best.params, inSample: best.metrics, outOfSample: oos, note: held ? 'Held up out of sample; worth a full walk-forward before use.' : 'Did not hold up out of sample; likely over-fitted. Do not adopt.' });
        }
    }
    const ts = tradeStats(closed.filter((t) => t.assetId === assetId).map((t) => D(t.pnl)));
    return { assetId, ts: now, proposals, review: { trades: ts.trades, winRatePct: ts.winRate ? ts.winRate.times(100).toFixed(1) : null, profitFactor: ts.profitFactor?.toFixed(2) ?? null, expectancy: ts.expectancy?.toFixed(4) ?? null, netPnl: ts.netPnl.toFixed(4) } };
}

export function researchSignal(r: ResearchReport): AgentSignal {
    const good = r.proposals.filter((p) => p.note.startsWith('Held'));
    const best = [...r.proposals].sort((a, b) => D(b.outOfSample.sharpe ?? -99).cmp(D(a.outOfSample.sharpe ?? -99)))[0];
    return signal('08', r.assetId, r.ts, 'NEUTRAL', good.length ? 0.5 : 0.2, r.proposals.length ? `${good.length} of ${r.proposals.length} strategies held up out of sample${best ? `; best: ${best.name} (OOS Sharpe ${best.outOfSample.sharpe ?? 'n/a'})` : ''}. ${r.review.trades} closed trades reviewed.` : 'Not enough history to research strategies yet.', {
        closed_trades: r.review.trades, win_rate_pct: r.review.winRatePct, profit_factor: r.review.profitFactor, expectancy: r.review.expectancy,
        best_strategy: best?.strategyId ?? null, best_params: best ? JSON.stringify(best.proposedParams) : null, best_oos_sharpe: best?.outOfSample.sharpe ?? null, best_oos_return_pct: best?.outOfSample.netReturnPct ?? null,
    });
}

/** −1..1 score of how a closed trade went relative to its fees-inclusive size; stored on its memory record. */
export function outcomeScore(t: ClosedTrade): number {
    const notional = D(t.entry).times(t.qty);
    if (notional.isZero()) return 0;
    return Math.max(-1, Math.min(1, D(t.pnl).div(notional).times(20).toNumber()));
}
