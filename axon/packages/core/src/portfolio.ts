// The account ledger. Collateral model (like a USDT-margined account): cash is collateral, opening a
// position costs only the fee, and P&L is realised into cash when a position is reduced.
// equity = cash + Σ (mark − avgEntry) × qty.
import { D, Decimal, str, ZERO, type Num } from './decimal';
import type { AssetId } from './symbols';
import type { AccountSnapshot, ClosedTrade, ExecutionMode, OrderSource, Position, Side } from './trading';

export interface PortfolioState {
    startingEquity: Num; cash: Num; realizedPnl: Num; feesPaid: Num;
    positions: Position[]; dayKey: string; dayStartEquity: Num;
}

export const utcDay = (ts: number) => new Date(ts).toISOString().slice(0, 10);
let seq = 0;
export const uid = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class Portfolio {
    cash: Decimal; startingEquity: Decimal; realizedPnl: Decimal; feesPaid: Decimal;
    positions = new Map<AssetId, Position>();
    marks = new Map<AssetId, Decimal>();
    dayKey: string; dayStartEquity: Decimal;

    constructor(startingEquity: Num, now = Date.now(), state?: PortfolioState) {
        this.startingEquity = D(state?.startingEquity ?? startingEquity);
        this.cash = D(state?.cash ?? startingEquity);
        this.realizedPnl = D(state?.realizedPnl ?? 0);
        this.feesPaid = D(state?.feesPaid ?? 0);
        for (const p of state?.positions ?? []) this.positions.set(p.assetId, { ...p });
        this.dayKey = state?.dayKey ?? utcDay(now);
        this.dayStartEquity = D(state?.dayStartEquity ?? this.cash);
    }

    toState(): PortfolioState {
        return { startingEquity: str(this.startingEquity), cash: str(this.cash), realizedPnl: str(this.realizedPnl), feesPaid: str(this.feesPaid), positions: [...this.positions.values()], dayKey: this.dayKey, dayStartEquity: str(this.dayStartEquity) };
    }

    mark(assetId: AssetId, price: Decimal) { this.marks.set(assetId, price); }
    qty(assetId: AssetId): Decimal { return D(this.positions.get(assetId)?.qty ?? 0); }

    unrealized(): Decimal {
        let u = ZERO;
        for (const p of this.positions.values()) { const m = this.marks.get(p.assetId); if (m) u = u.plus(m.minus(p.avgEntry).times(p.qty)); }
        return u;
    }
    equity(): Decimal { return this.cash.plus(this.unrealized()); }
    /** Σ |qty| × mark. Positions with no mark yet are valued at entry. */
    grossExposure(): Decimal {
        let g = ZERO;
        for (const p of this.positions.values()) g = g.plus(D(p.qty).abs().times(this.marks.get(p.assetId) ?? p.avgEntry));
        return g;
    }

    /** Starts a new UTC trading day when the date has rolled. Returns true when it did. */
    rollDay(now: number): boolean {
        const k = utcDay(now);
        if (k === this.dayKey) return false;
        this.dayKey = k; this.dayStartEquity = this.equity();
        return true;
    }
    dailyPnl(): Decimal { return this.equity().minus(this.dayStartEquity); }

    /**
     * Applies a fill. Returns the P&L realised by it (before the fee) and any round trip it completed.
     */
    applyFill(f: { assetId: AssetId; side: Side; price: Decimal; qty: Decimal; fee: Decimal; ts: number; reason: OrderSource; hypothesisId?: string | null; stopLoss?: Num | null; takeProfit?: Num | null }): { realized: Decimal; closed: ClosedTrade | null } {
        const signed = f.side === 'buy' ? f.qty : f.qty.neg();
        const cur = this.positions.get(f.assetId);
        const curQty = D(cur?.qty ?? 0);
        this.cash = this.cash.minus(f.fee);
        this.feesPaid = this.feesPaid.plus(f.fee);
        let realized = ZERO, closed: ClosedTrade | null = null;

        const sameDir = curQty.isZero() || curQty.isPositive() === signed.isPositive();
        if (sameDir) {
            const newQty = curQty.plus(signed);
            const avg = curQty.isZero() ? f.price : D(cur!.avgEntry).times(curQty.abs()).plus(f.price.times(f.qty)).div(newQty.abs());
            this.positions.set(f.assetId, {
                assetId: f.assetId, qty: str(newQty), avgEntry: str(avg),
                stopLoss: f.stopLoss ?? cur?.stopLoss ?? null, takeProfit: f.takeProfit ?? cur?.takeProfit ?? null,
                openedAt: cur?.openedAt ?? f.ts, realizedPnl: cur?.realizedPnl ?? '0', fees: str(D(cur?.fees ?? 0).plus(f.fee)),
            });
        } else {
            const closeQty = Decimal.min(f.qty, curQty.abs());
            const entry = D(cur!.avgEntry);
            realized = f.price.minus(entry).times(closeQty).times(curQty.isPositive() ? 1 : -1);
            this.cash = this.cash.plus(realized);
            this.realizedPnl = this.realizedPnl.plus(realized);
            const remaining = curQty.plus(signed);
            const posRealized = D(cur!.realizedPnl).plus(realized), posFees = D(cur!.fees).plus(f.fee);
            if (remaining.isZero() || remaining.isPositive() !== curQty.isPositive()) {
                closed = {
                    id: uid('trd'), assetId: f.assetId, direction: curQty.isPositive() ? 'LONG' : 'SHORT', qty: str(curQty.abs()),
                    entry: str(entry), exit: str(f.price), pnl: str(posRealized.minus(posFees)), fees: str(posFees),
                    openedAt: cur!.openedAt, closedAt: f.ts, reason: f.reason, hypothesisId: f.hypothesisId ?? null,
                };
                this.positions.delete(f.assetId);
                if (!remaining.isZero()) {
                    // Flipped through zero: the remainder opens a fresh position at the fill price.
                    this.positions.set(f.assetId, { assetId: f.assetId, qty: str(remaining), avgEntry: str(f.price), stopLoss: f.stopLoss ?? null, takeProfit: f.takeProfit ?? null, openedAt: f.ts, realizedPnl: '0', fees: '0' });
                }
            } else {
                this.positions.set(f.assetId, { ...cur!, qty: str(remaining), realizedPnl: str(posRealized), fees: str(posFees) });
            }
        }
        this.marks.set(f.assetId, f.price);
        return { realized, closed };
    }

    snapshot(mode: ExecutionMode, now = Date.now()): AccountSnapshot {
        const equity = this.equity(), gross = this.grossExposure(), daily = this.dailyPnl();
        return {
            mode, startingEquity: str(this.startingEquity), cash: str(this.cash), equity: str(equity), unrealizedPnl: str(this.unrealized()),
            realizedPnl: str(this.realizedPnl), feesPaid: str(this.feesPaid), grossExposure: str(gross),
            leverage: equity.gt(0) ? str(gross.div(equity)) : '0',
            dayKey: this.dayKey, dayStartEquity: str(this.dayStartEquity), dailyPnl: str(daily),
            dailyPnlPct: this.dayStartEquity.gt(0) ? str(daily.div(this.dayStartEquity).times(100)) : '0',
            positions: [...this.positions.values()].map((p) => {
                const m = this.marks.get(p.assetId) ?? null;
                return { ...p, mark: m ? str(m) : null, unrealizedPnl: m ? str(m.minus(p.avgEntry).times(p.qty)) : '0', notional: str(D(p.qty).abs().times(m ?? p.avgEntry)) };
            }),
            ts: now,
        };
    }
}
