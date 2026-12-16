import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
    D, DEFAULT_BACKTEST, DEFAULT_LIMITS, LIVE_CONFIRM_PHRASE, LlmGuard, PaperExecutionEngine, RiskEngine, STRATEGIES, TradingDesk, aggregate, estimateSlippageBps,
    marketIntelligence, newsIntelligence, orchestrate, parseStructured, planExecution, quantAnalysis, reconcile, resolveExecutionMode, riskReview, runBacktest, dedupe, sentiment,
    technicalAnalysis, validateHypothesis, walkForward, slippageBps, toDBars, strategyResearch,
    type AgentInputs, type AgentSignal, type AuditEvent, type LiveExchangeAdapter, type LlmClient, type OrderRequest, type TradeHypothesis,
} from '../src';
import { book, BTC, ETH, pathBars } from './helpers';

function makeDesk(limits = DEFAULT_LIMITS, equity = '100000') {
    let now = Date.UTC(2026, 0, 5, 12);
    const audit: AuditEvent[] = [], circuits: string[] = [];
    const risk = new RiskEngine(limits);
    const desk = new TradingDesk(new PaperExecutionEngine(), risk, equity, { audit: (e) => audit.push(e), circuit: (r) => circuits.push(r) }, { now: () => now });
    const px = async (p: number, asset = BTC) => { desk.onBook(book(p, now, 10, '5', 1, asset)); await desk.onPrice(asset, D(p), now); };
    return { desk, risk, audit, circuits, px, advance: (ms: number) => { now += ms; }, now: () => now };
}
const order = (o: Partial<OrderRequest>): OrderRequest => ({ assetId: BTC, side: 'buy', type: 'market', qty: '0.1', source: 'operator', ...o });

describe('deterministic risk engine', () => {
    it('approves an order inside every limit', async () => {
        const t = makeDesk(); await t.px(50000);
        const r = await t.desk.submit(order({ qty: '0.1', stopLoss: '49500' }));
        expect(r.decision.approved).toBe(true);
        expect(r.order.status).toBe('FILLED');
    });
    it('blocks position size above X% of equity', async () => {
        const t = makeDesk(); await t.px(50000);
        const r = await t.desk.submit(order({ qty: '0.3' })); // 15,000 = 15% > 10%
        expect(r.order.status).toBe('REJECTED');
        expect(r.decision.checks.find((c) => c.rule === 'MAX_POSITION_SIZE')!.passed).toBe(false);
        expect(t.desk.portfolio.positions.size).toBe(0);
    });
    it('blocks concentration and leverage breaches built from several orders', async () => {
        const t = makeDesk({ ...DEFAULT_LIMITS, maxPositionPct: '10', maxConcentrationPct: '25', maxLeverage: '0.25' }); await t.px(50000); await t.px(2500, ETH);
        expect((await t.desk.submit(order({ qty: '0.19' }))).order.status).toBe('FILLED');
        expect((await t.desk.submit(order({ qty: '0.19' }))).order.status).toBe('FILLED');
        const conc = await t.desk.submit(order({ qty: '0.19' })); // would be 28.5% of equity in BTC
        expect(conc.decision.checks.find((c) => c.rule === 'MAX_CONCENTRATION')!.passed).toBe(false);
        const lev = await t.desk.submit(order({ assetId: ETH, qty: '3.9' })); // 19k BTC + 9.75k ETH > 0.25x
        expect(lev.decision.checks.find((c) => c.rule === 'MAX_LEVERAGE')!.passed).toBe(false);
        expect(lev.order.status).toBe('REJECTED');
    });
    it('rejects when there is no fresh price (stale feed)', async () => {
        const t = makeDesk(); await t.px(50000); t.advance(6000);
        const r = await t.desk.submit(order({}));
        expect(r.decision.checks.find((c) => c.rule === 'LIVE_PRICE')!.passed).toBe(false);
    });
    it('requires a stop on automated orders and enforces risk per trade', async () => {
        const t = makeDesk(); await t.px(50000);
        expect((await t.desk.submit(order({ source: 'orchestrator' }))).decision.reasons.join()).toMatch(/stop loss/i);
        const wide = await t.desk.submit(order({ source: 'orchestrator', qty: '0.15', stopLoss: '40000' })); // risk 1,500 = 1.5%
        expect(wide.decision.checks.find((c) => c.rule === 'MAX_RISK_PER_TRADE')!.passed).toBe(false);
    });
    it('a 100%-confidence hypothesis cannot get past the limits', async () => {
        const t = makeDesk(); await t.px(50000);
        const h: TradeHypothesis = { id: 'h1', ts: t.now(), assetId: BTC, direction: 'LONG', entry: '50000', stopLoss: '49000', takeProfit: '53000', confidence: 1, rationale: 'certain', votes: {}, mode: 'LLM', status: 'PROPOSED' };
        // Oversized order carrying the hypothesis: confidence is not an input to the engine.
        const forced = await t.desk.submit({ assetId: BTC, side: 'buy', type: 'market', qty: '5', stopLoss: h.stopLoss, takeProfit: h.takeProfit, source: 'orchestrator', hypothesisId: h.id });
        expect(forced.order.status).toBe('REJECTED');
        expect(t.desk.portfolio.positions.size).toBe(0);
        // Agent 06 sizes the same idea down to what the limits allow, and that is approved.
        const review = riskReview(h, t.desk);
        expect(review.verdict).toBe('APPROVE');
        expect(D(review.order!.qty).times(50000).lte(10000)).toBe(true);
        expect(D(review.order!.qty).times(1000).lte(1000)).toBe(true); // ≤ 1% equity at the stop
    });
    it('only the operator can change limits or reset the breaker', () => {
        const r = new RiskEngine();
        expect(() => r.setLimits({ ...DEFAULT_LIMITS, maxLeverage: '50' }, 'orchestrator')).toThrow(/operator/);
        expect(() => r.setLimits({ ...DEFAULT_LIMITS, maxLeverage: '0' }, 'operator')).toThrow(/above zero/);
        expect(() => r.resetCircuit('agent-09')).toThrow(/operator/);
        r.setLimits({ ...DEFAULT_LIMITS, maxLeverage: '3' }, 'operator');
        expect(r.getLimits().maxLeverage).toBe('3');
        expect(() => new RiskEngine({ ...DEFAULT_LIMITS, maxDailyLossPct: '0' })).toThrow();
    });
    it('never blocks an order that only reduces risk', async () => {
        const t = makeDesk(); await t.px(50000);
        await t.desk.submit(order({ qty: '0.2' }));
        await t.px(40000); // deep loss, breaker trips
        expect(t.risk.getCircuit().tripped).toBe(false); // 2% loss only
        const r = await t.desk.submit(order({ side: 'sell', qty: '0.2' }));
        expect(r.decision.reducing).toBe(true); expect(r.order.status).toBe('FILLED');
    });
});

describe('circuit breaker', () => {
    it('trips at the daily loss limit, cancels pending orders and freezes automation', async () => {
        const t = makeDesk({ ...DEFAULT_LIMITS, maxPositionPct: '60', maxConcentrationPct: '60', maxDailyLossPct: '5' }); await t.px(50000);
        await t.desk.submit(order({ qty: '1' }));
        await t.desk.submit(order({ assetId: BTC, type: 'limit', side: 'buy', qty: '0.01', limitPrice: '30000' }));
        expect(t.desk.openOrders()).toHaveLength(1);
        await t.px(44900); // −5,100 on 100k ≈ −5.1%
        expect(t.risk.getCircuit().tripped).toBe(true);
        expect(t.circuits).toHaveLength(1);
        expect(t.desk.openOrders()).toHaveLength(0);
        expect(t.desk.automationFrozen).toBe(true);
        expect(t.audit.some((e) => e.kind === 'CIRCUIT_BREAKER_TRIPPED')).toBe(true);
        const auto = await t.desk.submit(order({ source: 'orchestrator', assetId: BTC, qty: '0.01', stopLoss: '44000' }));
        expect(auto.order.status).toBe('REJECTED');
        const manual = await t.desk.submit(order({ qty: '0.01' }));
        expect(manual.order.status).toBe('REJECTED'); // new risk is blocked for everyone until reset
        expect((await t.desk.submit(order({ side: 'sell', qty: '1' }))).order.status).toBe('FILLED'); // closing is allowed
        t.desk.resetCircuit('operator');
        expect(t.desk.automationFrozen).toBe(false);
    });
});

describe('paper execution and ledger', () => {
    it('walks the book, charges taker fee and records slippage exactly', async () => {
        const t = makeDesk({ ...DEFAULT_LIMITS, maxPositionPct: '100', maxConcentrationPct: '100', maxSlippageBps: '100', maxBookParticipationPct: '100' }); await t.px(100);
        const r = await t.desk.submit(order({ qty: '7' })); // 5 @ 100.5, 2 @ 101.5
        expect(r.fills.map((f) => [f.price, f.qty])).toEqual([['100.5', '5'], ['101.5', '2']]);
        expect(r.order.avgFillPrice).toBe(D('100.5').times(5).plus(D('101.5').times(2)).div(7).toFixed());
        const fee = D('100.5').times(5).plus(D('101.5').times(2)).times('0.0005');
        expect(t.desk.portfolio.cash.toFixed()).toBe(D(100000).minus(fee).toFixed());
        expect(r.fills[0].slippageBps).toBe('50.0000');
        expect(estimateSlippageBps(book(100, 0), 'buy', D(5))!.toFixed()).toBe('50');
    });
    it('realises P&L with exact decimals on a round trip, long and short', async () => {
        const t = makeDesk(); await t.px(50000);
        await t.desk.submit(order({ side: 'sell', qty: '0.1' })); // short at 49999.5
        await t.px(49000);
        await t.desk.submit(order({ side: 'buy', qty: '0.1' })); // cover at 49000.5
        const fees = D('49999.5').plus('49000.5').times('0.1').times('0.0005');
        expect(t.desk.portfolio.realizedPnl.toFixed()).toBe('99.9');
        expect(t.desk.portfolio.cash.toFixed()).toBe(D(100000).plus('99.9').minus(fees).toFixed());
        expect(t.desk.portfolio.positions.size).toBe(0);
    });
    it('rests a limit order and fills it as maker when price trades through', async () => {
        const t = makeDesk(); await t.px(50000);
        const r = await t.desk.submit(order({ type: 'limit', limitPrice: '49000', qty: '0.1' }));
        expect(r.order.status).toBe('OPEN');
        await t.px(49000); expect(t.desk.orders.get(r.order.id)!.status).toBe('OPEN'); // touch is not a fill
        await t.px(48990);
        const o = t.desk.orders.get(r.order.id)!;
        expect(o.status).toBe('FILLED'); expect(o.avgFillPrice).toBe('49000');
        expect(t.desk.portfolio.feesPaid.toFixed()).toBe(D(4900).times('0.0002').toFixed());
    });
    it('fires the stop loss and logs the lifecycle', async () => {
        const t = makeDesk(); await t.px(50000);
        await t.desk.submit(order({ qty: '0.1', stopLoss: '49500', takeProfit: '52000' }));
        await t.px(49400);
        expect(t.desk.portfolio.positions.size).toBe(0);
        const kinds = t.audit.map((e) => e.kind);
        for (const k of ['ORDER_SUBMITTED', 'RISK_APPROVED', 'ORDER_FILLED', 'STOP_TRIGGERED', 'POSITION_CLOSED']) expect(kinds).toContain(k);
    });
    it('survives a restart: state round-trips', async () => {
        const t = makeDesk(); await t.px(50000);
        await t.desk.submit(order({ qty: '0.1', stopLoss: '49000' }));
        const state = JSON.parse(JSON.stringify(t.desk.toState()));
        const d2 = new TradingDesk(new PaperExecutionEngine(), new RiskEngine(), '100000', {}, { state, now: t.now });
        expect(d2.portfolio.qty(BTC).toFixed()).toBe('0.1');
        expect(d2.portfolio.cash.toFixed()).toBe(t.desk.portfolio.cash.toFixed());
        expect(reconcile([], [...d2.portfolio.positions.values()])).toHaveLength(1);
    });
});

describe('execution mode gate', () => {
    const adapter = (over: Partial<{ canTrade: boolean; canWithdraw: boolean; balance: string; fail: boolean }> = {}): LiveExchangeAdapter => ({
        venue: 'test',
        validatePermissions: async () => { if (over.fail) throw new Error('invalid key'); return { canTrade: over.canTrade ?? true, canWithdraw: over.canWithdraw ?? false, accountType: 'SPOT' }; },
        confirmedBalance: async () => D(over.balance ?? '1000'), placeOrder: async () => [],
    });
    const live = { requestedMode: 'LIVE_TRADING', liveConfirm: LIVE_CONFIRM_PHRASE, limits: DEFAULT_LIMITS };
    it('defaults to PAPER_TRADING', async () => {
        expect((await resolveExecutionMode({ limits: DEFAULT_LIMITS, adapter: adapter() })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ requestedMode: 'live', limits: DEFAULT_LIMITS, adapter: adapter() })).mode).toBe('PAPER_TRADING');
    });
    it('refuses live without each precondition', async () => {
        expect((await resolveExecutionMode({ ...live, adapter: null })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, liveConfirm: 'yes', adapter: adapter() })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, limits: { ...DEFAULT_LIMITS, maxDailyLossPct: '0' }, adapter: adapter() })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, limits: null, adapter: adapter() })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, adapter: adapter({ canTrade: false }) })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, adapter: adapter({ canWithdraw: true }) })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, adapter: adapter({ balance: '0' }) })).mode).toBe('PAPER_TRADING');
        expect((await resolveExecutionMode({ ...live, adapter: adapter({ fail: true }) })).mode).toBe('PAPER_TRADING');
    });
    it('enables live only when everything is proven', async () => {
        const r = await resolveExecutionMode({ ...live, adapter: adapter() });
        expect(r.mode).toBe('LIVE_TRADING'); expect(r.balance).toBe('1000');
    });
});

describe('backtesting', () => {
    const steps = Array.from({ length: 600 }, (_, i) => (Math.floor(i / 60) % 2 === 0 ? 1 : -0.9) + ((i * 7) % 5 - 2) * 0.1);
    const bars = pathBars(steps, 200);
    const cfg = { ...DEFAULT_BACKTEST, tfMs: 3600e3 };
    it('slippage stays inside the configured 1–5 bps band', () => {
        const d = toDBars(bars);
        for (const b of d.slice(0, 50)) { const s = slippageBps(b, D(1), D(5)); expect(s.gte(1) && s.lte(5)).toBe(true); }
    });
    it('costs reduce returns: fees, slippage and funding are all charged', () => {
        const s = STRATEGIES[0];
        const free = runBacktest(bars, s, s.defaults, { ...cfg, takerFeeRate: '0', minSlippageBps: '0', maxSlippageBps: '0', fundingRatePer8h: '0' });
        const real = runBacktest(bars, s, s.defaults, cfg);
        expect(real.metrics.trades).toBeGreaterThan(2);
        expect(D(real.metrics.feesPaid).gt(0) && D(real.metrics.slippagePaid).gt(0)).toBe(true);
        expect(D(real.metrics.fundingPaid).isZero()).toBe(false);
        expect(D(real.metrics.finalEquity).lt(free.metrics.finalEquity)).toBe(true);
        // Equity identity: final = initial + Σ trade P&L
        const sum = real.trades.reduce((a, t) => a.plus(t.pnl), D(0));
        expect(D(real.metrics.finalEquity).minus(10000).minus(sum).abs().lt('0.001')).toBe(true);
        expect(real.metrics.sharpe).not.toBeNull(); expect(real.metrics.maxDrawdownPct).not.toBe('0.0000');
    });
    it('does not look ahead: fills happen at the next bar open', () => {
        const s = STRATEGIES[0], r = runBacktest(bars, s, s.defaults, { ...cfg, minSlippageBps: '0', maxSlippageBps: '0' });
        const t = r.trades[0], entryBar = bars.find((b) => b.t === t.entryT)!;
        expect(t.entry).toBe(D(entryBar.o).toFixed());
    });
    it('walk-forward only reports out-of-sample segments', () => {
        const wf = walkForward(bars, STRATEGIES[0], cfg, 240, 120);
        expect(wf.folds).toHaveLength(3);
        for (const f of wf.folds) expect(f.testFrom).toBeGreaterThan(f.trainTo);
        expect(wf.equity).toHaveLength(360);
        expect(wf.equity[0].t).toBe(bars[240].t);
    });
    it('strategy research flags what held out of sample', async () => {
        const r = await strategyResearch(BTC, bars, 3600e3, [], 1);
        expect(r.proposals).toHaveLength(STRATEGIES.length);
        for (const p of r.proposals) expect(p.note).toMatch(/out of sample/);
    });
});

describe('agents', () => {
    const up = pathBars(Array.from({ length: 300 }, (_, i) => (i % 5 === 4 ? -0.6 : 1.2)), 100);
    const inputs = (over: Partial<AgentInputs> = {}): AgentInputs => ({ assetId: BTC, now: up[up.length - 1].t + 3600e3, bars: { '15m': up, '1h': up, '4h': up, '1D': up }, btcBars: up, news: [], newsLive: true, onchain: null, largeTrades: [], deriv: [], liquidations: [], book: null, account: null, closedTrades: [], ...over });
    it('analysts read an uptrend as long and report evidence', () => {
        const m = marketIntelligence(inputs());
        expect(m.bias).toBe('LONG'); expect(m.evidence.trend_4h).toBe('up');
        expect(technicalAnalysis(inputs()).evidence.rsi_14).not.toBeNull();
        expect(quantAnalysis(inputs()).evidence.hurst).not.toBeNull();
        expect(marketIntelligence(inputs({ bars: {} })).degraded).toBeDefined();
    });
    it('news agent dedupes, weights credibility and scores sentiment', () => {
        const now = inputs().now;
        const news = [
            { id: '1', source: 'CoinDesk', title: 'Bitcoin surges to record as ETF inflows rally', url: '', ts: now - 60e3 },
            { id: '2', source: 'randomblog', title: 'Bitcoin surges to record as ETF inflows rally!', url: '', ts: now - 30e3 },
            { id: '3', source: 'Decrypt', title: 'Ethereum exchange hacked in major exploit', url: '', ts: now - 60e3 },
        ];
        expect(dedupe(news)).toHaveLength(2);
        expect(dedupe(news).find((n) => n.title.startsWith('Bitcoin'))!.source).toBe('CoinDesk');
        expect(sentiment(news[2].title)).toBe(-1);
        const s = newsIntelligence(inputs({ news }));
        expect(s.bias).toBe('LONG'); expect(s.evidence.direct_mentions).toBe(1);
        expect(newsIntelligence(inputs({ newsLive: false })).degraded).toBeDefined();
    });
    const sig = (agentId: AgentSignal['agentId'], bias: AgentSignal['bias'], confidence: number): AgentSignal => ({ agentId, agentName: agentId, assetId: BTC, ts: 0, bias, confidence, summary: '', evidence: {}, mode: 'DETERMINISTIC' });
    it('orchestrator resolves conflicts to no-trade and builds a 2R hypothesis on agreement', async () => {
        const conflict = await orchestrate(inputs(), [sig('01', 'LONG', 0.9), sig('04', 'SHORT', 0.9)]);
        expect(conflict.hypothesis).toBeNull(); expect(conflict.signal.summary).toMatch(/opposite/);
        const weak = await orchestrate(inputs(), [sig('01', 'LONG', 0.2), sig('04', 'NEUTRAL', 0)]);
        expect(weak.hypothesis).toBeNull();
        const ok = await orchestrate(inputs(), [sig('01', 'LONG', 0.9), sig('04', 'LONG', 0.8), sig('03', 'LONG', 0.5)]);
        const h = ok.hypothesis!;
        expect(h.direction).toBe('LONG');
        expect(D(h.takeProfit).minus(h.entry).div(D(h.entry).minus(h.stopLoss)).toFixed()).toBe('2');
        expect(validateHypothesis(h, [sig('04', 'LONG', 0.8)]).ok).toBe(true);
        expect(validateHypothesis({ ...h, takeProfit: h.entry }, []).ok).toBe(false);
        expect(validateHypothesis(h, [sig('04', 'SHORT', 0.9)]).ok).toBe(false);
        expect(aggregate([sig('01', 'LONG', 1), sig('04', 'LONG', 1)]).score).toBe(1);
    });
    it('malformed LLM output never yields a trade and falls back to the last valid answer', async () => {
        const schema = z.object({ bias: z.enum(['LONG', 'SHORT']) });
        let reply: unknown = '{"bias":"LONG"}';
        const errors: string[] = [];
        const client: LlmClient = { model: 'test', complete: async () => reply };
        const guard = new LlmGuard(client, (_k, e) => errors.push(e));
        expect((await guard.ask('k', '', '', schema)).ok).toBe(true);
        reply = 'Sure! here you go: {bias: up}';
        const bad = await guard.ask('k', '', '', schema);
        expect(bad).toMatchObject({ ok: false, source: 'FALLBACK_LAST_VALID', value: { bias: 'LONG' } });
        expect(errors).toHaveLength(1);
        expect((await guard.ask('other', '', '', schema)).source).toBe('NONE');
        expect(() => parseStructured('{"bias":"SIDEWAYS"}', schema)).toThrow(/schema/);
        expect(parseStructured('```json\n{"bias":"SHORT"}\n```', schema)).toEqual({ bias: 'SHORT' });
        // Orchestrator with a model returning garbage: no hypothesis.
        const g2 = new LlmGuard({ model: 'test', complete: async () => '<html>502</html>' });
        const res = await orchestrate(inputs(), [sig('01', 'LONG', 0.9), sig('04', 'LONG', 0.8)], g2);
        expect(res.hypothesis).toBeNull(); expect(res.signal.degraded).toBe('LLM output invalid');
        // A valid model answer may veto or lower confidence, never raise it.
        const g3 = new LlmGuard({ model: 'test', complete: async () => ({ direction: 'LONG', confidence: 1, rationale: 'ok' }) });
        const res3 = await orchestrate(inputs(), [sig('01', 'LONG', 0.6), sig('04', 'LONG', 0.6)], g3);
        expect(res3.hypothesis!.confidence).toBeLessThanOrEqual(0.6 + 1e-9); expect(res3.hypothesis!.mode).toBe('LLM');
    });
    it('execution agent picks market, limit or sliced execution from the book', () => {
        expect(planExecution('buy', D('0.01'), book(50000, 0, 10, '5', 1)).style).toBe('MARKET');
        expect(planExecution('buy', D('0.01'), book(50000, 0, 10, '5', 100)).style).toBe('LIMIT');
        const big = planExecution('buy', D(20), book(50000, 0, 10, '5', 1));
        expect(big.style).toBe('TWAP'); expect(big.slices.length).toBeGreaterThan(2);
        expect(big.slices.reduce((a, s) => a.plus(s.qty), D(0)).toFixed(8)).toBe('20.00000000');
        expect(planExecution('sell', D(1), null).style).toBe('MARKET');
    });
});
