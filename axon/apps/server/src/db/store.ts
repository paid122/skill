// Persistence. PgStore writes through a small batching queue so a slow database never stalls the feed;
// VolatileStore is used when DATABASE_URL is unset and is reported to the UI as non-durable.
import pg from 'pg';
import {
    InMemoryStore, cosine, embed, EMBEDDING_DIM,
    type AgentSignal, type AuditEvent, type Bar, type ClosedTrade, type DeskState, type CircuitState, type ExecutionMode, type Fill, type MemoryQuery, type MemoryRecord, type MemoryStore, type NewMemory, type Order, type RiskLimits, type TradeHypothesis,
} from '@axon/core';
import { errMsg, log } from '../log';
import { migrate, type DbCapabilities } from './migrate';

export interface PersistedDesk { mode: ExecutionMode; desk: DeskState; circuit: CircuitState; limits: RiskLimits; /** Operator's automation switch; absent in states saved by older versions. */ autoTrade?: boolean; savedAt: number }
export interface StoreInfo { db: 'postgres' | 'memory'; durable: boolean; vector: 'pgvector' | 'array' | 'memory'; timescale: boolean }

export interface Store {
    readonly info: StoreInfo;
    readonly memory: MemoryStore;
    saveOrder(o: Order): void; saveFill(f: Fill): void; saveTrade(t: ClosedTrade): void; saveAudit(e: AuditEvent): void;
    saveHypothesis(h: TradeHypothesis): void; saveSignal(s: AgentSignal): void; saveBars(assetId: string, tf: string, bars: Bar[]): void;
    saveDesk(s: PersistedDesk): Promise<void>; loadDesk(): Promise<PersistedDesk | null>;
    recentOrders(n: number): Promise<Order[]>; recentFills(n: number): Promise<Fill[]>; recentTrades(n: number): Promise<ClosedTrade[]>;
    recentAudit(n: number): Promise<AuditEvent[]>; recentHypotheses(n: number): Promise<TradeHypothesis[]>;
    /** Net signed quantity per asset over every fill ever recorded, for reconciliation. */
    netFills(): Promise<Record<string, string>>;
    getDrawings(profileId: string): Promise<{ drawings: Record<string, unknown>; updatedAt: number | null }>;
    putDrawings(profileId: string, drawings: Record<string, unknown>): Promise<number>;
    flush(): Promise<void>; close(): Promise<void>;
}

export class VolatileStore implements Store {
    readonly info: StoreInfo = { db: 'memory', durable: false, vector: 'memory', timescale: false };
    readonly memory: MemoryStore = new InMemoryStore();
    private desk: PersistedDesk | null = null;
    private drawings = new Map<string, { drawings: Record<string, unknown>; updatedAt: number }>();
    saveOrder() {} saveFill() {} saveTrade() {} saveAudit() {} saveHypothesis() {} saveSignal() {} saveBars() {}
    async saveDesk(s: PersistedDesk) { this.desk = s; }
    async loadDesk() { return this.desk; }
    async recentOrders() { return []; } async recentFills() { return []; } async recentTrades() { return []; } async recentAudit() { return []; } async recentHypotheses() { return []; }
    async netFills() { return {}; }
    async getDrawings(id: string) { return this.drawings.get(id) ?? { drawings: {}, updatedAt: null }; }
    async putDrawings(id: string, drawings: Record<string, unknown>) { const updatedAt = Date.now(); this.drawings.set(id, { drawings, updatedAt }); return updatedAt; }
    async flush() {} async close() {}
}

const vecLiteral = (v: number[]) => `[${v.join(',')}]`;
const toRecord = (r: Record<string, unknown>, embedding: number[]): MemoryRecord => ({
    id: r.id as string, timestamp: Number(r.timestamp), asset_pair: (r.asset_pair as MemoryRecord['asset_pair']) ?? null, agent_id: r.agent_id as string,
    observation_type: r.observation_type as MemoryRecord['observation_type'], content: r.content as string, embedding,
    metadata_json: (r.metadata_json as Record<string, unknown>) ?? {}, outcome_score: r.outcome_score === null || r.outcome_score === undefined ? null : Number(r.outcome_score),
});

/** Agent memory in Postgres. Uses pgvector's cosine distance when available, else scans and ranks in the app. */
export class PgMemoryStore implements MemoryStore {
    readonly durable = true;
    readonly kind: string;
    constructor(private pool: pg.Pool, private vector: boolean, private table = 'agent_memory') { this.kind = vector ? 'pgvector' : 'postgres-array'; }

    async put(r: NewMemory) {
        const e = r.embedding ?? embed(r.content);
        if (e.length !== EMBEDDING_DIM) throw new Error(`embedding must have ${EMBEDDING_DIM} dimensions`);
        await this.pool.query(
            `INSERT INTO ${this.table} (id, "timestamp", asset_pair, agent_id, observation_type, content, embedding, metadata_json, outcome_score)
             VALUES ($1,$2,$3,$4,$5,$6,${this.vector ? '$7::vector' : '$7::double precision[]'},$8::jsonb,$9)
             ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, embedding = EXCLUDED.embedding, metadata_json = EXCLUDED.metadata_json, outcome_score = COALESCE(EXCLUDED.outcome_score, ${this.table}.outcome_score)`,
            [r.id, r.timestamp, r.asset_pair, r.agent_id, r.observation_type, r.content, this.vector ? vecLiteral(e) : e, JSON.stringify(r.metadata_json ?? {}), r.outcome_score]);
    }
    private where(f: Omit<MemoryQuery, 'text' | 'limit'> | undefined, start: number): { sql: string; args: unknown[] } {
        const parts: string[] = [], args: unknown[] = [];
        if (f?.assetPair) { args.push(f.assetPair); parts.push(`asset_pair = $${start + args.length - 1}`); }
        if (f?.agentId) { args.push(f.agentId); parts.push(`agent_id = $${start + args.length - 1}`); }
        if (f?.observationType) { args.push(f.observationType); parts.push(`observation_type = $${start + args.length - 1}`); }
        return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', args };
    }
    async search(q: MemoryQuery) {
        const e = embed(q.text), limit = Math.min(100, Math.max(1, q.limit ?? 10));
        if (this.vector) {
            const w = this.where(q, 3);
            const res = await this.pool.query(`SELECT *, embedding::text AS emb, 1 - (embedding <=> $1::vector) AS similarity FROM ${this.table} ${w.sql} ORDER BY embedding <=> $1::vector LIMIT $2`, [vecLiteral(e), limit, ...w.args]);
            return res.rows.map((r) => ({ ...toRecord(r, JSON.parse(r.emb as string) as number[]), similarity: Number(r.similarity) }));
        }
        // Without pgvector: rank the newest 5,000 matching rows in the application.
        const w = this.where(q, 1);
        const res = await this.pool.query(`SELECT * FROM ${this.table} ${w.sql} ORDER BY "timestamp" DESC LIMIT 5000`, w.args);
        return res.rows.map((r) => { const emb = (r.embedding as number[]).map(Number); return { ...toRecord(r, emb), similarity: cosine(e, emb) }; }).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
    }
    async recent(limit: number, f?: Omit<MemoryQuery, 'text' | 'limit'>) {
        const w = this.where(f, 2);
        const res = await this.pool.query(`SELECT *${this.vector ? ', embedding::text AS emb' : ''} FROM ${this.table} ${w.sql} ORDER BY "timestamp" DESC LIMIT $1`, [Math.min(500, Math.max(1, limit)), ...w.args]);
        return res.rows.map((r) => toRecord(r, this.vector ? (JSON.parse(r.emb as string) as number[]) : (r.embedding as number[]).map(Number)));
    }
    async setOutcome(id: string, outcome: number) { await this.pool.query(`UPDATE ${this.table} SET outcome_score = $2 WHERE id = $1`, [id, outcome]); }
    async count() { return Number((await this.pool.query(`SELECT count(*) AS n FROM ${this.table}`)).rows[0].n); }
}

type Job = { sql: string; args: unknown[] };
const n = (v: unknown) => (v === null || v === undefined ? null : String(v));

export class PgStore implements Store {
    readonly info: StoreInfo;
    readonly memory: PgMemoryStore;
    private queue: Job[] = [];
    private barQueue = new Map<string, { assetId: string; tf: string; bar: Bar }>();
    private timer: ReturnType<typeof setInterval>;
    private flushing: Promise<void> | null = null;

    constructor(private pool: pg.Pool, caps: DbCapabilities) {
        this.info = { db: 'postgres', durable: true, vector: caps.vector ? 'pgvector' : 'array', timescale: caps.timescale };
        this.memory = new PgMemoryStore(pool, caps.vector);
        this.timer = setInterval(() => void this.flush(), 500);
        this.timer.unref?.();
    }

    private enqueue(sql: string, args: unknown[]) { this.queue.push({ sql, args }); if (this.queue.length > 20_000) this.queue.splice(0, this.queue.length - 20_000); }

    saveOrder(o: Order) {
        this.enqueue(`INSERT INTO orders (id, asset_id, side, type, mode, status, source, qty, limit_price, stop_loss, take_profit, filled_qty, avg_fill_price, hypothesis_id, reject_reason, note, created_at, updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
            ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, filled_qty = EXCLUDED.filled_qty, avg_fill_price = EXCLUDED.avg_fill_price, reject_reason = EXCLUDED.reject_reason, updated_at = EXCLUDED.updated_at`,
        [o.id, o.assetId, o.side, o.type, o.mode, o.status, o.source, o.qty, n(o.limitPrice), n(o.stopLoss), n(o.takeProfit), o.filledQty, n(o.avgFillPrice), o.hypothesisId ?? null, o.rejectReason ?? null, o.note ?? null, o.createdAt, o.updatedAt]);
    }
    saveFill(f: Fill) {
        this.enqueue('INSERT INTO fills (id, order_id, asset_id, side, mode, liquidity, price, qty, fee, slippage_bps, realized_pnl, latency_ms, ts) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO NOTHING',
            [f.id, f.orderId, f.assetId, f.side, f.mode, f.liquidity, f.price, f.qty, f.fee, f.slippageBps, f.realizedPnl, f.latencyMs, f.ts]);
    }
    saveTrade(t: ClosedTrade) {
        this.enqueue('INSERT INTO closed_trades (id, asset_id, direction, reason, hypothesis_id, qty, entry, exit, pnl, fees, opened_at, closed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING',
            [t.id, t.assetId, t.direction, t.reason, t.hypothesisId ?? null, t.qty, t.entry, t.exit, t.pnl, t.fees, t.openedAt, t.closedAt]);
    }
    saveAudit(e: AuditEvent) {
        this.enqueue('INSERT INTO audit_events (id, ts, kind, actor, asset_id, message, data) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (id) DO NOTHING', [e.id, e.ts, e.kind, e.actor, e.assetId ?? null, e.message, e.data ? JSON.stringify(e.data) : null]);
    }
    saveHypothesis(h: TradeHypothesis) {
        this.enqueue(`INSERT INTO hypotheses (id, ts, asset_id, direction, entry, stop_loss, take_profit, confidence, rationale, votes, mode, status, status_detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)
            ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, status_detail = EXCLUDED.status_detail`,
        [h.id, h.ts, h.assetId, h.direction, h.entry, h.stopLoss, h.takeProfit, h.confidence, h.rationale, JSON.stringify(h.votes), h.mode, h.status, h.statusDetail ?? null]);
    }
    saveSignal(s: AgentSignal) {
        this.enqueue('INSERT INTO agent_signals (ts, agent_id, asset_id, bias, confidence, summary, evidence, mode, degraded) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [s.ts, s.agentId, s.assetId, s.bias, s.confidence, s.summary, JSON.stringify(s.evidence), s.mode, s.degraded ?? null]);
    }
    saveBars(assetId: string, tf: string, bars: Bar[]) { for (const bar of bars) if (bar.closed) this.barQueue.set(`${assetId}|${tf}|${bar.t}`, { assetId, tf, bar }); }

    async flush(): Promise<void> {
        if (this.flushing) return this.flushing;
        this.flushing = this.doFlush().finally(() => { this.flushing = null; });
        return this.flushing;
    }
    private async doFlush() {
        const jobs = this.queue.splice(0);
        for (const j of jobs) {
            try { await this.pool.query(j.sql, j.args); }
            catch (e) { log.throttled('error', 'pg:write', 5000, 'database write failed', { error: errMsg(e), sql: j.sql.slice(0, 60) }); }
        }
        const bars = [...this.barQueue.values()]; this.barQueue.clear();
        for (let i = 0; i < bars.length; i += 500) {
            const chunk = bars.slice(i, i + 500), args: unknown[] = [];
            const values = chunk.map(({ assetId, tf, bar: b }, k) => { args.push(assetId, tf, b.t, b.o, b.h, b.l, b.c, b.v, b.bv, b.n); const o = k * 10; return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10})`; });
            try { await this.pool.query(`INSERT INTO bars (asset_id, tf, t, o, h, l, c, v, bv, n) VALUES ${values.join(',')} ON CONFLICT (asset_id, tf, t) DO UPDATE SET o = EXCLUDED.o, h = EXCLUDED.h, l = EXCLUDED.l, c = EXCLUDED.c, v = EXCLUDED.v, bv = EXCLUDED.bv, n = EXCLUDED.n`, args); }
            catch (e) { log.throttled('error', 'pg:bars', 5000, 'bar upsert failed', { error: errMsg(e) }); }
        }
    }

    async saveDesk(s: PersistedDesk) { await this.pool.query('INSERT INTO desk_state (id, state, updated_at) VALUES (1, $1::jsonb, $2) ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at', [JSON.stringify(s), s.savedAt]); }
    async loadDesk() { const r = await this.pool.query('SELECT state FROM desk_state WHERE id = 1'); return r.rowCount ? (r.rows[0].state as PersistedDesk) : null; }

    async recentOrders(limit: number): Promise<Order[]> {
        const r = await this.pool.query(`SELECT id, asset_id, side, type, mode, status, source, qty::text, limit_price::text, stop_loss::text, take_profit::text, filled_qty::text, avg_fill_price::text, hypothesis_id, reject_reason, note, created_at, updated_at FROM orders ORDER BY created_at DESC LIMIT $1`, [limit]);
        return r.rows.map((x) => ({ id: x.id, assetId: x.asset_id, side: x.side, type: x.type, mode: x.mode, status: x.status, source: x.source, qty: x.qty, limitPrice: x.limit_price, stopLoss: x.stop_loss, takeProfit: x.take_profit, filledQty: x.filled_qty, avgFillPrice: x.avg_fill_price, hypothesisId: x.hypothesis_id, ...(x.reject_reason ? { rejectReason: x.reject_reason } : {}), ...(x.note ? { note: x.note } : {}), createdAt: Number(x.created_at), updatedAt: Number(x.updated_at) }));
    }
    async recentFills(limit: number): Promise<Fill[]> {
        const r = await this.pool.query('SELECT id, order_id, asset_id, side, mode, liquidity, price::text, qty::text, fee::text, slippage_bps::text, realized_pnl::text, latency_ms, ts FROM fills ORDER BY ts DESC LIMIT $1', [limit]);
        return r.rows.map((x) => ({ id: x.id, orderId: x.order_id, assetId: x.asset_id, side: x.side, mode: x.mode, liquidity: x.liquidity, price: x.price, qty: x.qty, fee: x.fee, slippageBps: x.slippage_bps, realizedPnl: x.realized_pnl, latencyMs: Number(x.latency_ms), ts: Number(x.ts) }));
    }
    async recentTrades(limit: number): Promise<ClosedTrade[]> {
        const r = await this.pool.query('SELECT id, asset_id, direction, reason, hypothesis_id, qty::text, entry::text, exit::text, pnl::text, fees::text, opened_at, closed_at FROM closed_trades ORDER BY closed_at DESC LIMIT $1', [limit]);
        return r.rows.map((x) => ({ id: x.id, assetId: x.asset_id, direction: x.direction, reason: x.reason, hypothesisId: x.hypothesis_id, qty: x.qty, entry: x.entry, exit: x.exit, pnl: x.pnl, fees: x.fees, openedAt: Number(x.opened_at), closedAt: Number(x.closed_at) }));
    }
    async recentAudit(limit: number): Promise<AuditEvent[]> {
        const r = await this.pool.query('SELECT id, ts, kind, actor, asset_id, message, data FROM audit_events ORDER BY ts DESC, id DESC LIMIT $1', [limit]);
        return r.rows.map((x) => ({ id: x.id, ts: Number(x.ts), kind: x.kind, actor: x.actor, assetId: x.asset_id, message: x.message, ...(x.data ? { data: x.data } : {}) }));
    }
    async recentHypotheses(limit: number): Promise<TradeHypothesis[]> {
        const r = await this.pool.query('SELECT id, ts, asset_id, direction, entry::text, stop_loss::text, take_profit::text, confidence, rationale, votes, mode, status, status_detail FROM hypotheses ORDER BY ts DESC LIMIT $1', [limit]);
        return r.rows.map((x) => ({ id: x.id, ts: Number(x.ts), assetId: x.asset_id, direction: x.direction, entry: x.entry, stopLoss: x.stop_loss, takeProfit: x.take_profit, confidence: Number(x.confidence), rationale: x.rationale, votes: x.votes, mode: x.mode, status: x.status, ...(x.status_detail ? { statusDetail: x.status_detail } : {}) }));
    }
    async netFills() {
        const r = await this.pool.query("SELECT asset_id, sum(CASE side WHEN 'buy' THEN qty ELSE -qty END)::text AS net FROM fills GROUP BY asset_id");
        return Object.fromEntries(r.rows.map((x) => [x.asset_id as string, x.net as string]));
    }
    async getDrawings(profileId: string) {
        const r = await this.pool.query('SELECT drawings, updated_at FROM profiles_drawings WHERE profile_id = $1', [profileId]);
        return r.rowCount ? { drawings: r.rows[0].drawings as Record<string, unknown>, updatedAt: Number(r.rows[0].updated_at) } : { drawings: {}, updatedAt: null };
    }
    async putDrawings(profileId: string, drawings: Record<string, unknown>) {
        const updatedAt = Date.now();
        await this.pool.query('INSERT INTO profiles_drawings (profile_id, drawings, updated_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT (profile_id) DO UPDATE SET drawings = EXCLUDED.drawings, updated_at = EXCLUDED.updated_at', [profileId, JSON.stringify(drawings), updatedAt]);
        return updatedAt;
    }
    async close() { clearInterval(this.timer); await this.flush(); await this.pool.end(); }
}

export async function createStore(databaseUrl: string | null): Promise<Store> {
    if (!databaseUrl) { log.warn('DATABASE_URL is not set: running with volatile in-memory persistence'); return new VolatileStore(); }
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 8 });
    pool.on('error', (e) => log.throttled('error', 'pg:pool', 5000, 'postgres connection error', { error: errMsg(e) }));
    try {
        const caps = await migrate(pool);
        log.info('persistence: postgres', { ...caps });
        return new PgStore(pool, caps);
    } catch (e) {
        log.error('postgres unavailable: falling back to volatile in-memory persistence', { error: errMsg(e) });
        await pool.end().catch(() => {});
        return new VolatileStore();
    }
}
