// Wires core's TradingDesk to the process: execution mode resolution, persistence, the bus and alerts.
// Every order in the system, human or automated, goes through `desk.submit`, which runs the deterministic
// risk engine first. Nothing in this file (or anywhere else) offers a way around it.
import {
    D, PaperExecutionEngine, RiskEngine, TradingDesk, ZERO, reconcile, resolveExecutionMode, signal, str, uid, validateLimits,
    type AgentSignal, type Alert, type AssetId, type AuditEvent, type AuditKind, type BookSnapshot, type ClosedTrade, type Decimal, type ExecutionMode, type Fill, type LatencyStats, type RiskLimits,
} from '@axon/core';
import type { Bus } from './bus';
import { envLimits, type Config } from './config';
import type { PersistedDesk, Store } from './db/store';
import { BinanceLiveAdapter } from './live/binance';
import { errMsg, log } from './log';
import { HttpClient } from './net/http';
import { AppState, push } from './state';

export interface TradingHooks { onTrade?: (t: ClosedTrade) => void; onCircuit?: (reason: string) => void }

export class Trading {
    desk!: TradingDesk;
    mode: ExecutionMode = 'PAPER_TRADING';
    modeReasons: string[] = [];
    /** Net signed quantity per asset from every fill on record: the independent side of reconciliation. */
    private net = new Map<AssetId, Decimal>();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private timers: ReturnType<typeof setInterval>[] = [];
    private lastAccount = '';
    private lastLatency = '';
    hooks: TradingHooks = {};

    constructor(private cfg: Config, private bus: Bus, private state: AppState, private store: Store, private latencyStats: (exec: number[]) => LatencyStats) {}

    async init() {
        const { cfg, state, store } = this;
        let persisted: PersistedDesk | null = null;
        try { persisted = await store.loadDesk(); } catch (e) { log.error('could not load persisted desk state', { error: errMsg(e) }); }

        // Limits: the operator's last saved set wins over the environment defaults, unless AXON_RISK_FROM_ENV=true.
        const fromEnv = envLimits();
        for (const w of fromEnv.warnings) log.warn(w);
        const usePersisted = persisted?.limits && validateLimits(persisted.limits).length === 0 && process.env.AXON_RISK_FROM_ENV !== 'true';
        const limits: RiskLimits = usePersisted ? persisted!.limits : fromEnv.limits;

        const adapter = cfg.binanceKey && cfg.binanceSecret ? new BinanceLiveAdapter(new HttpClient(null, 5, 10), cfg.binanceKey, cfg.binanceSecret, cfg.binanceBaseUrl) : null;
        const res = await resolveExecutionMode({ requestedMode: cfg.executionMode, liveConfirm: cfg.liveConfirm, limits, adapter });
        this.mode = res.mode; this.modeReasons = res.reasons;
        const engine = res.engine ?? new PaperExecutionEngine();
        const equity = res.mode === 'LIVE_TRADING' && res.balance ? res.balance : cfg.paperEquity;

        // A ledger saved under one mode is never carried into the other.
        const sameMode = persisted && persisted.mode === res.mode;
        if (persisted && !sameMode) log.warn('persisted desk state belongs to a different execution mode; starting a fresh ledger', { saved: persisted.mode, now: res.mode });
        const risk = new RiskEngine(limits, sameMode ? persisted!.circuit : undefined);
        this.desk = new TradingDesk(engine, risk, equity, {
            audit: (e) => this.onAudit(e),
            order: (o) => { state.orders.set(o.id, o); state.trimOrders(); store.saveOrder(o); this.bus.publish({ ch: 'exec', type: 'order', data: o }); this.scheduleSave(); },
            fill: (f) => this.onFill(f),
            trade: (t) => { push(state.trades, t, 500); store.saveTrade(t); this.bus.publish({ ch: 'exec', type: 'trade', data: t }); try { this.hooks.onTrade?.(t); } catch (e) { log.error('trade hook failed', { error: errMsg(e) }); } },
            account: () => { this.publishAccount(); this.scheduleSave(); },
            circuit: (reason) => this.onCircuit(reason),
        }, { state: sameMode ? persisted!.desk : undefined });

        try {
            const [orders, fills, trades, audit, hyps, net] = await Promise.all([store.recentOrders(300), store.recentFills(500), store.recentTrades(500), store.recentAudit(500), store.recentHypotheses(100), store.netFills()]);
            for (const o of orders) if (!this.desk.orders.has(o.id)) state.orders.set(o.id, o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED' ? { ...o, status: 'CANCELED', note: 'Not restored after restart' } : o);
            for (const o of this.desk.orders.values()) state.orders.set(o.id, o);
            state.fills = fills; state.trades = trades; state.audit = audit;
            state.hypotheses = hyps.map((h) => (h.status === 'PROPOSED' ? { ...h, status: 'EXPIRED' as const, statusDetail: 'Expired across a restart' } : h));
            for (const [a, q] of Object.entries(net)) this.net.set(a as AssetId, D(q));
            if (!sameMode) {
                // No ledger was restored, so historical fills are not part of this ledger: start reconciliation from zero.
                this.net.clear();
            }
        } catch (e) { log.error('could not restore recent trading history', { error: errMsg(e) }); }
        // The operator's last choice survives a restart; AXON_AUTOTRADE is only the default before anything is saved.
        state.autoTrade = sameMode && typeof persisted!.autoTrade === 'boolean' ? persisted!.autoTrade : cfg.autoTrade;

        this.audit('MODE_RESOLVED', 'system', `Execution mode ${res.mode}. ${res.reasons.join(' ')}`, { requested: cfg.executionMode ?? null, restoredLedger: !!sameMode, startingEquity: equity });
        log.info('execution mode resolved', { mode: res.mode, reasons: res.reasons, restoredLedger: !!sameMode });
        if (cfg.executionMode === 'LIVE_TRADING' && res.mode !== 'LIVE_TRADING') this.alert('warn', 'Live trading refused', res.reasons.join(' '));
        if (risk.getCircuit().tripped) this.alert('critical', 'Circuit breaker is tripped', `${risk.getCircuit().reason ?? 'Daily loss limit reached'}. Automated trading stays frozen until the operator resets it.`);

        const every = (ms: number, fn: () => void) => { const t = setInterval(fn, ms); t.unref?.(); this.timers.push(t); };
        every(1000, () => { if (this.desk.portfolio.positions.size) this.publishAccount(); });
        every(5000, () => this.publishLatency());
        every(30_000, () => this.scheduleSave());
        await this.save();
    }

    // ───────── market data in ─────────
    onPrice(assetId: AssetId, price: Decimal, ts: number) {
        this.desk.onPrice(assetId, price, ts).catch((e) => log.throttled('error', 'desk:onPrice', 5000, 'desk price handler failed', { assetId, error: errMsg(e) }));
    }
    onBook(b: BookSnapshot) { this.desk.onBook(b); }

    // ───────── events out ─────────
    audit(kind: AuditKind, actor: string, message: string, data?: Record<string, unknown>, assetId: AssetId | null = null) {
        this.onAudit({ id: uid('aud'), ts: Date.now(), kind, actor, assetId, message, ...(data ? { data } : {}) });
    }
    private onAudit(e: AuditEvent) {
        push(this.state.audit, e, 500);
        this.store.saveAudit(e);
        this.bus.publish({ ch: 'exec', type: 'audit', data: e });
    }
    alert(level: Alert['level'], title: string, message: string, assetId: AssetId | null = null) {
        const a: Alert = { id: uid('alr'), ts: Date.now(), level, title, message, assetId };
        push(this.state.alerts, a, 100);
        this.bus.publish({ ch: 'intel', type: 'alert', data: a });
        if (level === 'critical') log.error(`ALERT: ${title}`, { message }); else log.info(`alert: ${title}`, { level, message });
    }
    private onFill(f: Fill) {
        push(this.state.fills, f, 500);
        this.store.saveFill(f);
        this.net.set(f.assetId, (this.net.get(f.assetId) ?? ZERO).plus(f.side === 'buy' ? f.qty : D(f.qty).neg()));
        this.bus.publish({ ch: 'exec', type: 'fill', data: f });
        this.publishLatency();
    }
    private onCircuit(reason: string) {
        this.bus.publish({ ch: 'exec', type: 'circuit', data: this.desk.risk.getCircuit(), automationFrozen: this.desk.automationFrozen });
        this.alert('critical', 'Circuit breaker tripped', `${reason}. Pending orders were canceled and automated trading is frozen until the operator resets it.`);
        try { this.hooks.onCircuit?.(reason); } catch (e) { log.error('circuit hook failed', { error: errMsg(e) }); }
        void this.save();
    }
    publishCircuit() { this.bus.publish({ ch: 'exec', type: 'circuit', data: this.desk.risk.getCircuit(), automationFrozen: this.desk.automationFrozen }); }
    publishAccount() {
        const a = this.desk.snapshot(), key = JSON.stringify({ ...a, ts: 0 });
        if (key === this.lastAccount) return;
        this.lastAccount = key;
        this.bus.publish({ ch: 'exec', type: 'account', data: a });
    }
    latency(): LatencyStats { return this.latencyStats(this.desk.latencies); }
    private publishLatency() {
        const l = this.latency(), key = JSON.stringify(l);
        if (key === this.lastLatency) return;
        this.lastLatency = key;
        this.bus.publish({ ch: 'exec', type: 'latency', data: l });
    }

    // ───────── operator actions ─────────
    setLimits(next: RiskLimits) {
        this.desk.setLimits(next, 'operator');
        this.bus.publish({ ch: 'exec', type: 'limits', data: next });
        void this.save();
    }
    resetCircuit() { this.desk.resetCircuit('operator'); this.publishCircuit(); void this.save(); }

    // ───────── Agent 07 support ─────────
    reconciliationBreaks() {
        const ledger = [...this.net].filter(([, q]) => !q.isZero()).map(([assetId, q]) => ({ assetId, side: q.isNegative() ? 'sell' : 'buy', qty: str(q.abs()) }) as Fill);
        return reconcile(ledger, [...this.desk.portfolio.positions.values()]);
    }
    /** Agent 07's periodic read: fill quality, latency and ledger-vs-fills reconciliation over all recorded fills. */
    executionSignal(now: number): AgentSignal {
        const fills = this.state.fills, l = this.latency();
        const slips = fills.filter((f) => f.liquidity === 'taker').map((f) => D(f.slippageBps));
        const avg = slips.length ? slips.reduce((a, b) => a.plus(b), ZERO).div(slips.length) : null;
        const breaks = this.reconciliationBreaks();
        return signal('07', null, now, 'NEUTRAL', 1, `${fills.length} recent fills; ${avg ? `average taker slippage ${avg.toFixed(2)} bps` : 'no taker fills yet'}; reconciliation ${breaks.length ? `${breaks.length} break(s)` : 'clean'}.`, {
            fills: fills.length, avg_taker_slippage_bps: avg ? avg.toFixed(3) : null, latency_p50_ms: l.execP50Ms, latency_p95_ms: l.execP95Ms, feed_latency_ms: l.feedMs,
            open_orders: this.desk.openOrders().length, reconciliation_breaks: breaks.length, mode: this.mode,
        }, breaks.length ? `ledger does not match fills: ${breaks.map((b) => `${b.assetId} fills ${b.fromFills} vs ledger ${b.ledger}`).join('; ')}` : undefined);
    }

    // ───────── persistence ─────────
    private scheduleSave() {
        if (this.saveTimer) return;
        this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.save(); }, 500);
        this.saveTimer.unref?.();
    }
    async save() {
        try { await this.store.saveDesk({ mode: this.mode, desk: this.desk.toState(), circuit: { ...this.desk.risk.getCircuit() }, limits: { ...this.desk.risk.getLimits() }, autoTrade: this.state.autoTrade, savedAt: Date.now() }); }
        catch (e) { log.throttled('error', 'desk:save', 10_000, 'could not persist desk state', { error: errMsg(e) }); }
    }
    async stop() {
        for (const t of this.timers) clearInterval(t);
        if (this.saveTimer) clearTimeout(this.saveTimer);
        await this.save();
    }
}
