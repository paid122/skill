// The trading desk: the only path from an order request to a fill.
//   request → RiskEngine.evaluate → (reject | ExecutionEngine) → Portfolio → AuditTrail
// Stops, targets, resting limits and the daily-loss circuit breaker are driven by `onPrice`.
import { BPS, D, Decimal, str, ZERO, type Num } from './decimal';
import { depthQuote, estimateSlippageBps, type ExecutionEngine, type FillDraft, type MarketView } from './execution';
import { Portfolio, uid, type PortfolioState } from './portfolio';
import { RiskEngine, type RiskDecision, type RiskLimits } from './risk';
import type { AssetId } from './symbols';
import type { BookSnapshot } from './types';
import type { AccountSnapshot, AuditEvent, AuditKind, ClosedTrade, Fill, Order, OrderRequest, OrderSource } from './trading';

export interface DeskEvents {
    audit?: (e: AuditEvent) => void;
    order?: (o: Order) => void;
    fill?: (f: Fill) => void;
    trade?: (t: ClosedTrade) => void;
    /** Called after anything that changes the account. */
    account?: (a: AccountSnapshot) => void;
    circuit?: (reason: string) => void;
}

export interface DeskState { portfolio: PortfolioState; orders: Order[]; automationFrozen: boolean }
export interface SubmitResult { order: Order; decision: RiskDecision; fills: Fill[] }

interface Quote { price: Decimal; ts: number }

export class TradingDesk {
    readonly portfolio: Portfolio;
    readonly orders = new Map<string, Order>();
    private quotes = new Map<AssetId, Quote>();
    private books = new Map<AssetId, BookSnapshot>();
    /** Set when the circuit breaker trips; blocks every automated order until the operator resets. */
    automationFrozen = false;
    /** Recent submit→fill latencies, ms. */
    readonly latencies: number[] = [];
    private clock: () => number;

    constructor(readonly engine: ExecutionEngine, readonly risk: RiskEngine, startingEquity: Num, private ev: DeskEvents = {}, opts: { state?: DeskState; now?: () => number; bookMaxAgeMs?: number } = {}) {
        this.clock = opts.now ?? Date.now;
        this.portfolio = new Portfolio(startingEquity, this.clock(), opts.state?.portfolio);
        for (const o of opts.state?.orders ?? []) this.orders.set(o.id, o);
        this.automationFrozen = opts.state?.automationFrozen ?? risk.getCircuit().tripped;
        this.bookMaxAgeMs = opts.bookMaxAgeMs ?? 5000;
    }
    private bookMaxAgeMs: number;
    private closing = new Set<AssetId>();

    toState(): DeskState {
        return { portfolio: this.portfolio.toState(), orders: [...this.orders.values()].filter((o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED'), automationFrozen: this.automationFrozen };
    }
    snapshot(): AccountSnapshot { return this.portfolio.snapshot(this.engine.mode, this.clock()); }
    openOrders(): Order[] { return [...this.orders.values()].filter((o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED'); }

    private audit(kind: AuditKind, actor: string, message: string, assetId?: AssetId | null, data?: Record<string, unknown>) {
        this.ev.audit?.({ id: uid('aud'), ts: this.clock(), kind, actor, assetId: assetId ?? null, message, data });
    }

    onBook(book: BookSnapshot) { this.books.set(book.assetId, book); }
    private market(assetId: AssetId): MarketView & { ageMs: number | null } {
        const q = this.quotes.get(assetId), b = this.books.get(assetId), now = this.clock();
        return { last: q?.price ?? null, ageMs: q ? now - q.ts : null, book: b && now - b.ts <= this.bookMaxAgeMs ? b : null };
    }

    /** Builds the read-only context the risk engine judges an order against. */
    riskContext(req: OrderRequest) {
        const m = this.market(req.assetId), now = this.clock();
        let qty = ZERO;
        try { qty = D(req.qty); } catch { /* VALID_QUANTITY fails it */ }
        return {
            equity: this.portfolio.equity(), dayStartEquity: this.portfolio.dayStartEquity,
            positions: [...this.portfolio.positions.values()].map((p) => ({ assetId: p.assetId, qty: D(p.qty), mark: this.portfolio.marks.get(p.assetId) ?? D(p.avgEntry) })),
            price: m.last, priceAgeMs: m.ageMs,
            estSlippageBps: qty.gt(0) ? estimateSlippageBps(m.book, req.side, qty) : null,
            bookDepthQuote: depthQuote(m.book, req.side), now,
        };
    }

    /** Risk verdict without placing anything (used by Agent 06 and the order ticket preview). */
    preview(req: OrderRequest): RiskDecision { return this.risk.evaluate(req, this.riskContext(req)); }

    async submit(req: OrderRequest): Promise<SubmitResult> {
        const now = this.clock(), t0 = performance.now();
        this.portfolio.rollDay(now);
        const order: Order = { ...req, id: uid('ord'), mode: this.engine.mode, status: 'OPEN', filledQty: '0', avgFillPrice: null, createdAt: now, updatedAt: now };
        this.orders.set(order.id, order);
        this.audit('ORDER_SUBMITTED', req.source, `${req.side.toUpperCase()} ${req.qty} ${req.assetId} ${req.type}${req.limitPrice ? ` @ ${req.limitPrice}` : ''}`, req.assetId, { orderId: order.id, hypothesisId: req.hypothesisId ?? null });

        const decision = this.risk.evaluate(req, this.riskContext(req));
        const automated = req.source === 'orchestrator';
        if (automated && this.automationFrozen && !decision.reducing) {
            decision.approved = false;
            decision.checks.push({ rule: 'AUTOMATION_FROZEN', passed: false, value: 'frozen', limit: 'active', message: 'Automated trading is frozen after a circuit breaker trip. Operator reset required.' });
            decision.reasons.push('Automated trading is frozen after a circuit breaker trip. Operator reset required.');
        }
        if (!decision.approved) {
            order.status = 'REJECTED'; order.rejectReason = decision.reasons.join(' '); order.updatedAt = this.clock();
            this.audit('RISK_REJECTED', 'risk-engine', order.rejectReason, req.assetId, { orderId: order.id, checks: decision.checks.filter((c) => !c.passed) });
            this.ev.order?.(order);
            return { order, decision, fills: [] };
        }
        this.audit('RISK_APPROVED', 'risk-engine', `${decision.checks.length} checks passed${decision.reducing ? ' (reducing order)' : ''}`, req.assetId, { orderId: order.id });

        let drafts: FillDraft[];
        try { drafts = await this.engine.execute(order, this.market(req.assetId)); }
        catch (e) {
            order.status = 'REJECTED'; order.rejectReason = `Execution failed: ${e instanceof Error ? e.message : String(e)}`; order.updatedAt = this.clock();
            this.audit('ORDER_REJECTED', 'execution', order.rejectReason, req.assetId, { orderId: order.id });
            this.ev.order?.(order);
            return { order, decision, fills: [] };
        }
        const fills = this.applyDrafts(order, drafts, t0);
        const live = this.engine.mode === 'LIVE_TRADING';
        if (order.status !== 'FILLED' && (order.type === 'market' || live)) {
            // Market (and live IOC) remainder cannot rest.
            const had = fills.length > 0;
            order.status = had ? 'CANCELED' : 'REJECTED';
            if (!had) order.rejectReason = 'No liquidity available to fill the order.';
            this.audit(had ? 'ORDER_CANCELED' : 'ORDER_REJECTED', 'execution', had ? `Unfilled remainder canceled (filled ${order.filledQty} of ${order.qty}).` : order.rejectReason!, req.assetId, { orderId: order.id });
        } else if (order.status === 'OPEN') {
            this.audit('ORDER_OPEN', 'execution', `Limit order resting at ${order.limitPrice}`, req.assetId, { orderId: order.id });
        }
        order.updatedAt = this.clock();
        this.ev.order?.(order);
        this.afterChange();
        return { order, decision, fills };
    }

    cancel(orderId: string, actor: string): Order | null {
        const o = this.orders.get(orderId);
        if (!o || (o.status !== 'OPEN' && o.status !== 'PARTIALLY_FILLED')) return null;
        o.status = 'CANCELED'; o.updatedAt = this.clock();
        this.audit('ORDER_CANCELED', actor, `Order ${o.id} canceled`, o.assetId, { orderId: o.id });
        this.ev.order?.(o);
        return o;
    }
    cancelAll(actor: string): number { let n = 0; for (const o of this.openOrders()) if (this.cancel(o.id, actor)) n++; return n; }

    private applyDrafts(order: Order, drafts: FillDraft[], t0: number, reason: OrderSource = order.source): Fill[] {
        const fills: Fill[] = [];
        for (const d of drafts) {
            if (d.qty.lte(0)) continue;
            const fee = d.price.times(d.qty).times(d.feeRate);
            const { realized, closed } = this.portfolio.applyFill({ assetId: order.assetId, side: order.side, price: d.price, qty: d.qty, fee, ts: this.clock(), reason, hypothesisId: order.hypothesisId, stopLoss: order.stopLoss, takeProfit: order.takeProfit });
            const prevFilled = D(order.filledQty), filled = prevFilled.plus(d.qty);
            order.avgFillPrice = str(D(order.avgFillPrice ?? 0).times(prevFilled).plus(d.price.times(d.qty)).div(filled));
            order.filledQty = str(filled);
            order.status = filled.gte(order.qty) ? 'FILLED' : 'PARTIALLY_FILLED';
            const slip = d.refPrice.isZero() ? ZERO : (order.side === 'buy' ? d.price.minus(d.refPrice) : d.refPrice.minus(d.price)).div(d.refPrice).times(BPS);
            const latencyMs = Math.round((performance.now() - t0) * 1000) / 1000;
            const fill: Fill = { id: uid('fil'), orderId: order.id, assetId: order.assetId, side: order.side, price: str(d.price), qty: str(d.qty), fee: str(fee), liquidity: d.liquidity, slippageBps: slip.toFixed(4), realizedPnl: str(realized), ts: this.clock(), latencyMs, mode: this.engine.mode };
            this.latencies.push(latencyMs); if (this.latencies.length > 500) this.latencies.shift();
            fills.push(fill);
            this.audit(order.status === 'FILLED' ? 'ORDER_FILLED' : 'ORDER_PARTIAL', 'execution', `${order.side.toUpperCase()} ${fill.qty} ${order.assetId} @ ${fill.price} (${d.liquidity}, fee ${fee.toFixed(6)}, slip ${slip.toFixed(2)} bps)`, order.assetId, { orderId: order.id, fillId: fill.id });
            this.ev.fill?.(fill);
            if (closed) {
                this.audit('POSITION_CLOSED', reason, `${closed.direction} ${closed.qty} ${closed.assetId} closed, net P&L ${D(closed.pnl).toFixed(4)}`, order.assetId, { tradeId: closed.id });
                this.ev.trade?.(closed);
            }
        }
        return fills;
    }

    private afterChange() {
        this.ev.account?.(this.snapshot());
    }

    /**
     * A trade printed at `price`. Marks the book, fills resting limits, fires stops/targets and checks the
     * daily-loss circuit breaker.
     */
    async onPrice(assetId: AssetId, price: Decimal, ts: number): Promise<void> {
        this.quotes.set(assetId, { price, ts });
        this.portfolio.mark(assetId, price);
        this.portfolio.rollDay(this.clock());
        let changed = false;

        for (const o of this.openOrders()) {
            if (o.assetId !== assetId) continue;
            const drafts = this.engine.match(o, price);
            if (drafts.length) { this.applyDrafts(o, drafts, performance.now()); o.updatedAt = this.clock(); this.ev.order?.(o); changed = true; }
        }

        const pos = this.portfolio.positions.get(assetId);
        if (pos && !this.closing.has(assetId)) {
            const q = D(pos.qty), long = q.isPositive();
            const hitStop = pos.stopLoss !== null && (long ? price.lte(pos.stopLoss) : price.gte(pos.stopLoss));
            const hitTp = !hitStop && pos.takeProfit !== null && (long ? price.gte(pos.takeProfit) : price.lte(pos.takeProfit));
            if (hitStop || hitTp) {
                const src: OrderSource = hitStop ? 'stop-loss' : 'take-profit';
                this.audit(hitStop ? 'STOP_TRIGGERED' : 'TAKE_PROFIT_TRIGGERED', src, `${assetId} ${hitStop ? 'stop' : 'target'} ${hitStop ? pos.stopLoss : pos.takeProfit} reached at ${str(price)}`, assetId);
                // Guard against a second tick re-triggering the same exit while this one is in flight.
                this.closing.add(assetId);
                try { await this.submit({ assetId, side: long ? 'sell' : 'buy', type: 'market', qty: str(q.abs()), source: src }); }
                finally { this.closing.delete(assetId); }
                changed = true;
            }
        }

        const p = this.portfolio;
        if (this.risk.checkCircuit(p.equity(), p.dayStartEquity, p.dayKey, this.clock())) {
            const reason = this.risk.getCircuit().reason ?? 'Daily loss limit reached';
            this.automationFrozen = true;
            const n = this.cancelAll('circuit-breaker');
            this.audit('CIRCUIT_BREAKER_TRIPPED', 'risk-engine', `${reason}. ${n} pending order(s) canceled; automated trading frozen.`, null, { canceled: n });
            this.ev.circuit?.(reason);
            changed = true;
        }
        if (changed) this.afterChange();
    }

    /** Operator-only: clears the breaker and unfreezes automation. */
    resetCircuit(actor: string) {
        this.risk.resetCircuit(actor);
        this.automationFrozen = false;
        // The loss that tripped it is history: measure the rest of the day from here.
        this.portfolio.dayStartEquity = this.portfolio.equity();
        this.audit('CIRCUIT_BREAKER_RESET', actor, 'Circuit breaker reset; automated trading may resume.');
        this.afterChange();
    }

    setLimits(next: RiskLimits, actor: string) {
        const before = this.risk.getLimits();
        this.risk.setLimits(next, actor);
        this.audit('RISK_LIMITS_CHANGED', actor, 'Risk limits updated', null, { before, after: next });
    }

    /** Operator-only: change the stop/target on an open position. */
    setProtection(assetId: AssetId, stopLoss: Num | null, takeProfit: Num | null): boolean {
        const p = this.portfolio.positions.get(assetId);
        if (!p) return false;
        p.stopLoss = stopLoss; p.takeProfit = takeProfit;
        this.afterChange();
        return true;
    }
}
