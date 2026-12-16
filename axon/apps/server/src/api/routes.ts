// REST API. Shapes are defined in @axon/core's protocol.ts; every body is validated with zod.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
    D, STRATEGIES, TIMEFRAMES, parseNum, strategyById, str, tf as tfOf, validateLimits,
    type AssetId, type Bar, type BacktestRequest, type Bootstrap, type MemoryHit, type MemoryRecord, type OrderRequest, type RiskLimits, type StateSnapshot, type StrategyInfo, type SubmitResponse,
} from '@axon/core';
import type { AgentRunner } from '../agents/runner';
import type { Bus } from '../bus';
import type { Config } from '../config';
import type { Store } from '../db/store';
import type { Ingest } from '../ingest';
import { runJob } from '../jobs';
import { errMsg, log } from '../log';
import type { FeedMonitor } from '../net/feeds';
import { HttpError, RateLimitedError } from '../net/http';
import type { AppState } from '../state';
import type { Trading } from '../trading';

export interface Deps { cfg: Config; bus: Bus; state: AppState; store: Store; ingest: Ingest; monitor: FeedMonitor; trading: Trading; runner: AgentRunner; startedAt: number; connections: () => number }

class ApiError extends Error { constructor(readonly statusCode: number, message: string) { super(message); } }

const positive = z.string().trim().max(40).refine((v) => { const d = parseNum(v); return !!d && d.gt(0); }, 'must be a positive decimal number');
const optPrice = positive.nullish().transform((v) => v ?? null);

export function registerRoutes(app: FastifyInstance, d: Deps) {
    const { cfg, state, store, ingest, trading, runner } = d;
    const universe = new Set<string>(cfg.universe);
    const asset = z.string().refine((v) => universe.has(v), 'is not in the configured universe').transform((v) => v as AssetId);
    const Ticket = z.object({ assetId: asset, side: z.enum(['buy', 'sell']), type: z.enum(['market', 'limit']), qty: positive, limitPrice: optPrice, stopLoss: optPrice, takeProfit: optPrice })
        .refine((t) => t.type !== 'limit' || t.limitPrice !== null, { message: 'limitPrice is required for a limit order', path: ['limitPrice'] });
    const dec = z.union([z.string(), z.number()]).transform((v) => String(v));
    const Limits = z.object({ maxPositionPct: dec, maxLeverage: dec, maxConcentrationPct: dec, maxDailyLossPct: dec, maxSlippageBps: dec, maxRiskPerTradePct: dec, maxBookParticipationPct: dec, maxOpenPositions: z.number().int(), maxPriceAgeMs: z.number().int() });
    const Backtest = z.object({
        assetId: asset, tf: z.string(), strategyId: z.string(), bars: z.number().int().min(100).max(5000).optional(), mode: z.enum(['single', 'walk-forward']),
        params: z.record(z.string(), z.number().finite()).optional(), trainBars: z.number().int().positive().optional(), testBars: z.number().int().positive().optional(),
        config: z.object({ initialEquity: positive, allocation: positive, takerFeeRate: dec, makerFeeRate: dec, useMaker: z.boolean(), minSlippageBps: dec, maxSlippageBps: dec, fundingRatePer8h: dec, atrStopMult: z.number().min(0).max(20) }).partial().optional(),
    });
    const parse = <S extends z.ZodType>(schema: S, body: unknown): z.infer<S> => {
        const r = schema.safeParse(body);
        if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; '));
        return r.data;
    };

    app.setErrorHandler((err: unknown, req, reply) => {
        const e = err as { statusCode?: number; message?: string };
        const status = err instanceof RateLimitedError ? 503 : err instanceof HttpError ? 502 : e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
        if (status >= 500) log.error('request failed', { url: req.url, method: req.method, status, error: errMsg(err) });
        void reply.status(status).send({ error: status === 500 ? 'Internal error' : (e.message ?? 'Request failed') });
    });
    app.setNotFoundHandler((_req, reply) => void reply.status(404).send({ error: 'Not found' }));

    const bootstrap = (): Bootstrap => ({
        universe: cfg.universe, timeframes: TIMEFRAMES, mode: trading.mode, modeReasons: trading.modeReasons, limits: { ...trading.desk.risk.getLimits() },
        persistence: store.info, bus: d.bus.kind, llm: { enabled: !!runner.llm, model: runner.llm ? runner.llm.model : null }, autoTrade: state.autoTrade, serverTime: Date.now(), version: cfg.version,
    });
    const snapshot = (): StateSnapshot => ({
        tickers: ingest.tickers(), top: ingest.topBar(), feeds: d.monitor.all(), deriv: [...state.deriv.values()],
        signals: [...state.signals.values()], hypotheses: state.hypotheses, news: state.news, newsLive: state.newsLive,
        largeTrades: state.largeTrades.slice(0, 100), liquidations: state.liquidations.slice(0, 100), alerts: state.alerts, onchain: state.onchain,
        research: [...state.research.values()],
        account: trading.desk.snapshot(), orders: state.recentOrders(200), fills: state.fills.slice(0, 200), trades: state.trades.slice(0, 200), audit: state.audit.slice(0, 300),
        latency: trading.latency(), circuit: { ...trading.desk.risk.getCircuit() }, limits: { ...trading.desk.risk.getLimits() }, autoTrade: state.autoTrade, automationFrozen: trading.desk.automationFrozen,
        serverTime: Date.now(),
    });

    app.get('/api/health', async () => {
        const feeds = d.monitor.all();
        return { ok: true, version: cfg.version, uptimeSec: Math.round((Date.now() - d.startedAt) / 1000), mode: trading.mode, db: store.info.db, durable: store.info.durable, bus: d.bus.kind,
            feeds: { live: feeds.filter((f) => f.state === 'LIVE').length, total: feeds.length, primary: d.monitor.get('binance:trades')?.state ?? 'DISCONNECTED' }, wsClients: d.connections(), serverTime: Date.now() };
    });
    app.get('/api/bootstrap', async () => bootstrap());
    app.get('/api/state', async () => snapshot());

    app.get('/api/history', async (req) => {
        const q = parse(z.object({ assetId: asset, tf: z.string().refine((v) => !!tfOf(v), 'is not a supported timeframe'), limit: z.coerce.number().int().min(1).max(1000).default(500) }), req.query);
        return ingest.history(q.assetId, q.tf, q.limit);
    });

    // ───────── orders ─────────
    const toRequest = (t: z.infer<typeof Ticket>): OrderRequest => ({ assetId: t.assetId, side: t.side, type: t.type, qty: str(D(t.qty)), limitPrice: t.type === 'limit' ? t.limitPrice : null, stopLoss: t.stopLoss, takeProfit: t.takeProfit, source: 'operator' });
    app.post('/api/orders', async (req): Promise<SubmitResponse> => trading.desk.submit(toRequest(parse(Ticket, req.body))));
    app.post('/api/orders/preview', async (req) => trading.desk.preview(toRequest(parse(Ticket, req.body))));
    app.delete('/api/orders/:id', async (req) => {
        const { id } = req.params as { id: string };
        if (!trading.desk.cancel(id, 'operator')) throw new ApiError(404, 'No open order with that id');
        return { ok: true };
    });
    app.post('/api/positions/close', async (req): Promise<SubmitResponse> => {
        const { assetId } = parse(z.object({ assetId: asset }), req.body);
        const qty = trading.desk.portfolio.qty(assetId);
        if (qty.isZero()) throw new ApiError(404, `No open position in ${assetId}`);
        return trading.desk.submit({ assetId, side: qty.isPositive() ? 'sell' : 'buy', type: 'market', qty: str(qty.abs()), source: 'operator', note: 'Position closed by operator' });
    });
    app.put('/api/positions/protection', async (req) => {
        const b = parse(z.object({ assetId: asset, stopLoss: optPrice, takeProfit: optPrice }), req.body);
        const pos = trading.desk.portfolio.positions.get(b.assetId);
        if (!pos) throw new ApiError(404, `No open position in ${b.assetId}`);
        const long = D(pos.qty).isPositive(), mark = trading.desk.portfolio.marks.get(b.assetId);
        // A stop already through the market would fire on the next tick; refuse it rather than surprise the operator.
        if (mark && b.stopLoss && (long ? D(b.stopLoss).gte(mark) : D(b.stopLoss).lte(mark))) throw new ApiError(400, `Stop ${b.stopLoss} is on the wrong side of the market (${str(mark)}) for a ${long ? 'long' : 'short'} position`);
        if (mark && b.takeProfit && (long ? D(b.takeProfit).lte(mark) : D(b.takeProfit).gte(mark))) throw new ApiError(400, `Target ${b.takeProfit} is on the wrong side of the market (${str(mark)}) for a ${long ? 'long' : 'short'} position`);
        trading.desk.setProtection(b.assetId, b.stopLoss, b.takeProfit);
        trading.audit('SYSTEM', 'operator', `Protection on ${b.assetId} set: stop ${b.stopLoss ?? 'none'}, target ${b.takeProfit ?? 'none'}`, undefined, b.assetId);
        return { ok: true };
    });

    // ───────── risk (operator only: no agent or model code path reaches these handlers) ─────────
    app.get('/api/risk/limits', async () => ({ ...trading.desk.risk.getLimits() }));
    app.put('/api/risk/limits', async (req) => {
        const next = parse(Limits, req.body) as RiskLimits;
        const bad = validateLimits(next);
        if (bad.length) throw new ApiError(400, `Invalid risk limits: ${bad.join('; ')}`);
        trading.setLimits(next);
        return { ...trading.desk.risk.getLimits() };
    });
    app.post('/api/risk/circuit/reset', async () => { trading.resetCircuit(); return { ok: true }; });
    app.put('/api/automation', async (req) => {
        const { autoTrade } = parse(z.object({ autoTrade: z.boolean() }), req.body);
        runner.setAutoTrade(autoTrade);
        return { autoTrade: state.autoTrade };
    });
    app.post('/api/hypotheses/:id/execute', async (req) => runner.execute((req.params as { id: string }).id, 'operator'));

    // ───────── research ─────────
    app.get('/api/strategies', async (): Promise<StrategyInfo[]> => STRATEGIES.map((s) => ({ id: s.id, name: s.name, description: s.description, defaults: s.defaults, grid: s.grid })));
    app.post('/api/backtest', async (req) => {
        const b = parse(Backtest, req.body) as BacktestRequest & { assetId: AssetId };
        const t = tfOf(b.tf);
        if (!t || !t.native || t.ms < 60_000) throw new ApiError(400, 'Backtests run on exchange candles of 1m and above');
        if (!strategyById(b.strategyId)) throw new ApiError(400, `Unknown strategy ${b.strategyId}`);
        const want = b.bars ?? 1000;
        // Page backwards through real exchange candles until enough closed bars are in hand.
        const byT = new Map<number, Bar>();
        let end: number | undefined;
        for (let page = 0; page < 6 && byT.size < want; page++) {
            let rows: Bar[];
            try { rows = page === 0 ? (await ingest.history(b.assetId, b.tf, 1000)).bars : await ingest.binance.klines(b.assetId, b.tf, 1000, end); }
            catch (e) { if (page === 0) throw e; break; }
            const closed = rows.filter((r) => r.closed);
            if (!closed.length) break;
            const before = byT.size;
            for (const r of closed) byT.set(r.t, r);
            end = closed[0].t - 1;
            if (byT.size === before || rows.length < 1000) break;
        }
        const bars = [...byT.values()].sort((x, y) => x.t - y.t).slice(-want);
        if (bars.length < 100) throw new ApiError(422, `Only ${bars.length} closed bars are available for ${b.assetId} ${b.tf}; at least 100 are needed`);
        try { return await runJob({ kind: 'backtest', mode: b.mode, strategyId: b.strategyId, bars, tfMs: t.ms, params: b.params, trainBars: b.trainBars, testBars: b.testBars, config: b.config }); }
        catch (e) { throw new ApiError(/busy/.test(errMsg(e)) ? 503 : 422, errMsg(e)); }
    });

    // ───────── memory ─────────
    app.get('/api/memory', async (req): Promise<MemoryHit[]> => {
        const q = parse(z.object({ query: z.string().max(500).optional(), assetPair: z.string().max(40).optional(), agentId: z.string().max(8).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }), req.query);
        const filter = { assetPair: (q.assetPair || undefined) as AssetId | undefined, agentId: q.agentId || undefined };
        const strip = ({ embedding: _e, ...r }: MemoryRecord) => r;
        if (q.query?.trim()) return (await store.memory.search({ text: q.query, ...filter, limit: q.limit })).map(({ similarity, ...r }) => ({ ...strip(r), similarity }));
        return (await store.memory.recent(q.limit, filter)).map((r) => ({ ...strip(r), similarity: null }));
    });

    // ───────── chart drawings per profile ─────────
    const profile = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1–64 letters, digits, - or _');
    app.get('/api/profile/:profileId/drawings', async (req) => store.getDrawings(parse(profile, (req.params as { profileId: string }).profileId)));
    app.put('/api/profile/:profileId/drawings', async (req) => {
        const id = parse(profile, (req.params as { profileId: string }).profileId);
        const { drawings } = parse(z.object({ drawings: z.record(z.string(), z.unknown()) }), req.body);
        return { ok: true, updatedAt: await store.putDrawings(id, drawings) };
    });
}
