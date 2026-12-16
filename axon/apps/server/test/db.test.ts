// Persistence against a real Postgres. Runs only when AXON_TEST_DATABASE_URL points at a scratch database
// (everything in it is dropped first). A second pool stands in for the process after a restart.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, embed, type AuditEvent, type Bar, type ClosedTrade, type Fill, type Order, type TradeHypothesis } from '@axon/core';
import { migrate, type DbCapabilities } from '../src/db/migrate';
import { PgMemoryStore, PgStore, VolatileStore, createStore } from '../src/db/store';

const URL_ = process.env.AXON_TEST_DATABASE_URL;

describe.skipIf(!URL_)('postgres persistence', () => {
    let pool: pg.Pool, caps: DbCapabilities;
    beforeAll(async () => {
        pool = new pg.Pool({ connectionString: URL_ });
        await pool.query('DROP TABLE IF EXISTS schema_migrations, bars, orders, fills, closed_trades, audit_events, hypotheses, agent_signals, desk_state, profiles_drawings, agent_memory CASCADE');
        caps = await migrate(pool);
    });
    afterAll(async () => { await pool?.end(); });
    const restart = () => new pg.Pool({ connectionString: URL_ });

    it('migrations are idempotent and create every table with the specified memory columns', async () => {
        expect(await migrate(pool)).toEqual(caps);
        const t = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY 1");
        expect(t.rows.map((r) => r.table_name)).toEqual(expect.arrayContaining(['agent_memory', 'agent_signals', 'audit_events', 'bars', 'closed_trades', 'desk_state', 'fills', 'hypotheses', 'orders', 'profiles_drawings']));
        const c = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'agent_memory' AND table_schema = current_schema()");
        expect(c.rows.map((r) => r.column_name).sort()).toEqual(['agent_id', 'asset_pair', 'content', 'embedding', 'id', 'metadata_json', 'observation_type', 'outcome_score', 'timestamp']);
    });

    it('agent memory round-trips, ranks by cosine similarity, filters, and scores outcomes across a restart', async () => {
        const m = new PgMemoryStore(pool, caps.vector);
        expect(m.durable).toBe(true);
        await m.put({ id: 'm1', timestamp: 1000, asset_pair: 'CRYPTO:BTC-USDT', agent_id: '01', observation_type: 'agent_observation', content: 'bitcoin broke out above resistance with rising volume', metadata_json: { bias: 'LONG', n: 1 }, outcome_score: null });
        await m.put({ id: 'm2', timestamp: 2000, asset_pair: 'CRYPTO:ETH-USDT', agent_id: '02', observation_type: 'sentiment', content: 'ethereum upgrade delayed, sentiment turned negative', metadata_json: {}, outcome_score: null });
        await m.put({ id: 'm3', timestamp: 3000, asset_pair: 'CRYPTO:BTC-USDT', agent_id: '09', observation_type: 'hypothesis', content: 'hypothesis long bitcoin after breakout above resistance', metadata_json: { hypothesisId: 'h1' }, outcome_score: null });
        await m.setOutcome('m3', 0.75);
        await expect(m.put({ id: 'bad', timestamp: 1, asset_pair: null, agent_id: '01', observation_type: 'market_event', content: 'x', metadata_json: {}, outcome_score: null, embedding: [1, 2, 3] })).rejects.toThrow(/256 dimensions/);

        const after = restart();
        try {
            const m2 = new PgMemoryStore(after, caps.vector);
            expect(await m2.count()).toBe(3);
            const hits = await m2.search({ text: 'bitcoin breakout above resistance', limit: 3 });
            expect(hits.map((h) => h.id).slice(0, 2).sort()).toEqual(['m1', 'm3']);
            expect(hits[0].similarity).toBeGreaterThan(hits[2].similarity);
            expect(hits[0].similarity).toBeGreaterThan(0.3);
            expect(hits.find((h) => h.id === 'm1')!.embedding).toHaveLength(256);
            expect(hits.find((h) => h.id === 'm1')!.embedding[7]).toBeCloseTo(embed('bitcoin broke out above resistance with rising volume')[7], 6);
            expect(hits.find((h) => h.id === 'm1')).toMatchObject({ timestamp: 1000, asset_pair: 'CRYPTO:BTC-USDT', agent_id: '01', observation_type: 'agent_observation', metadata_json: { bias: 'LONG', n: 1 }, outcome_score: null });
            expect(hits.find((h) => h.id === 'm3')!.outcome_score).toBe(0.75);
            expect((await m2.search({ text: 'bitcoin breakout', assetPair: 'CRYPTO:ETH-USDT' })).map((h) => h.id)).toEqual(['m2']);
            expect((await m2.search({ text: 'anything', agentId: '09', observationType: 'hypothesis' })).map((h) => h.id)).toEqual(['m3']);
            expect((await m2.recent(2)).map((r) => r.id)).toEqual(['m3', 'm2']);
            expect((await m2.recent(10, { agentId: '01' })).map((r) => r.id)).toEqual(['m1']);
        } finally { await after.end(); }
    });

    it('orders, fills, trades, audit, hypotheses, bars, desk state and drawings survive a restart with exact decimals', async () => {
        const s = new PgStore(pool, caps);
        const order: Order = { id: 'ord_1', assetId: 'CRYPTO:BTC-USDT', side: 'buy', type: 'limit', qty: '0.123456789012345678', limitPrice: '43000.5', stopLoss: null, takeProfit: '50000', source: 'operator', hypothesisId: null, mode: 'PAPER_TRADING', status: 'OPEN', filledQty: '0', avgFillPrice: null, createdAt: 10, updatedAt: 10 };
        s.saveOrder(order);
        s.saveOrder({ ...order, status: 'FILLED', filledQty: '0.123456789012345678', avgFillPrice: '42999.123456789', updatedAt: 20 });
        const fill = (id: string, side: 'buy' | 'sell', qty: string, ts: number): Fill => ({ id, orderId: 'ord_1', assetId: 'CRYPTO:BTC-USDT', side, price: '42999.123456789', qty, fee: '0.000000000000000001', liquidity: 'taker', slippageBps: '0.1234', realizedPnl: '-0.5', ts, latencyMs: 1.25, mode: 'PAPER_TRADING' });
        s.saveFill(fill('fil_1', 'buy', '0.3', 21)); s.saveFill(fill('fil_2', 'sell', '0.1', 22)); s.saveFill(fill('fil_2', 'sell', '0.1', 22));
        const trade: ClosedTrade = { id: 'trd_1', assetId: 'CRYPTO:BTC-USDT', direction: 'LONG', qty: '0.1', entry: '42999.123456789', exit: '43100', pnl: '10.0876543211', fees: '0.02', openedAt: 21, closedAt: 22, reason: 'take-profit', hypothesisId: 'hyp_1' };
        s.saveTrade(trade);
        const audit: AuditEvent = { id: 'aud_1', ts: 30, kind: 'RISK_REJECTED', actor: 'risk-engine', assetId: 'CRYPTO:BTC-USDT', message: 'Order is 218% of equity; the limit is 10%.', data: { orderId: 'ord_2', checks: [{ rule: 'MAX_POSITION', passed: false }] } };
        s.saveAudit(audit);
        const hyp: TradeHypothesis = { id: 'hyp_1', ts: 5, assetId: 'CRYPTO:BTC-USDT', direction: 'LONG', entry: '43000', stopLoss: '42000', takeProfit: '45000', confidence: 0.83, rationale: 'agents agree', votes: { '01': { bias: 'LONG', confidence: 0.9 } }, mode: 'DETERMINISTIC', status: 'PROPOSED' };
        s.saveHypothesis(hyp); s.saveHypothesis({ ...hyp, status: 'RISK_REJECTED', statusDetail: 'too big' });
        s.saveSignal({ agentId: '01', agentName: 'Market Intelligence', assetId: 'CRYPTO:BTC-USDT', ts: 6, bias: 'LONG', confidence: 0.9, summary: 'up', evidence: { trend_1h: 'up' }, mode: 'DETERMINISTIC' });
        const bar = (t: number, c: string, closed = true): Bar => ({ t, o: '1.1', h: '2.2', l: '0.9', c, v: '100.000000001', bv: '40', n: 12, closed });
        s.saveBars('CRYPTO:BTC-USDT', '1m', [bar(60_000, '1.5'), bar(120_000, '1.6'), bar(180_000, '9.9', false)]);
        s.saveBars('CRYPTO:BTC-USDT', '1m', [bar(120_000, '1.7')]);
        const desk = { mode: 'PAPER_TRADING' as const, savedAt: 99, autoTrade: true, limits: { ...DEFAULT_LIMITS, maxPositionPct: '12' }, circuit: { tripped: true, at: 50, reason: 'Daily loss 5.01% reached the 5% limit', dayKey: '2026-12-16' },
            desk: { automationFrozen: true, orders: [order], portfolio: { startingEquity: '100000', cash: '94123.000000000000000001', realizedPnl: '-12.5', feesPaid: '3.21', positions: [{ assetId: 'CRYPTO:BTC-USDT' as const, qty: '0.2', avgEntry: '42999.123456789', stopLoss: '42000', takeProfit: null, openedAt: 21, realizedPnl: '0', fees: '0.1' }], dayKey: '2026-12-16', dayStartEquity: '100000' } } };
        await s.saveDesk(desk as never);
        await s.putDrawings('default', { 'CRYPTO:BTC-USDT': [{ type: 'fib', a: [1, '43000.5'], b: [2, '45000'] }] });
        await s.flush();

        const after = restart();
        try {
            const r = new PgStore(after, caps);
            const [o] = await r.recentOrders(10);
            expect(o).toMatchObject({ id: 'ord_1', status: 'FILLED', qty: '0.123456789012345678', filledQty: '0.123456789012345678', avgFillPrice: '42999.123456789', limitPrice: '43000.5', stopLoss: null, takeProfit: '50000', createdAt: 10, updatedAt: 20 });
            const fills = await r.recentFills(10);
            expect(fills.map((f) => f.id)).toEqual(['fil_2', 'fil_1']);
            expect(fills[1]).toEqual(fill('fil_1', 'buy', '0.3', 21));
            expect(await r.netFills()).toEqual({ 'CRYPTO:BTC-USDT': '0.2' });
            expect(await r.recentTrades(10)).toEqual([trade]);
            expect(await r.recentAudit(10)).toEqual([audit]);
            expect(await r.recentHypotheses(10)).toEqual([{ ...hyp, status: 'RISK_REJECTED', statusDetail: 'too big' }]);
            expect(await r.loadDesk()).toEqual(desk);
            expect(await r.getDrawings('default')).toMatchObject({ drawings: { 'CRYPTO:BTC-USDT': [{ type: 'fib', a: [1, '43000.5'], b: [2, '45000'] }] } });
            expect(await r.getDrawings('nobody')).toEqual({ drawings: {}, updatedAt: null });
            // Closed bars only, upserted by (asset, tf, t).
            const bars = await after.query("SELECT t, c::text, v::text FROM bars WHERE asset_id = 'CRYPTO:BTC-USDT' AND tf = '1m' ORDER BY t");
            expect(bars.rows.map((b) => [Number(b.t), b.c, b.v])).toEqual([[60_000, '1.5', '100.000000001'], [120_000, '1.7', '100.000000001']]);
            expect((await after.query('SELECT count(*)::int AS n FROM agent_signals')).rows[0].n).toBe(1);
            clearInterval((r as unknown as { timer: NodeJS.Timeout }).timer);
        } finally { await after.end(); }
        clearInterval((s as unknown as { timer: NodeJS.Timeout }).timer);
    });
});

describe('store selection', () => {
    it('without a database the store is volatile and says so', async () => {
        const s = await createStore(null);
        expect(s).toBeInstanceOf(VolatileStore);
        expect(s.info).toEqual({ db: 'memory', durable: false, vector: 'memory', timescale: false });
        expect(await s.loadDesk()).toBeNull();
        expect(await s.putDrawings('p', { a: 1 })).toBeGreaterThan(0);
        expect((await s.getDrawings('p')).drawings).toEqual({ a: 1 });
    });
    it('an unreachable database falls back to volatile instead of crashing', async () => {
        const s = await createStore('postgres://nobody@127.0.0.1:9/none');
        expect(s.info.durable).toBe(false);
    });
});
