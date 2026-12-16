// The deterministic risk engine. This file is plain arithmetic on purpose: no model, prompt or agent
// output is consulted here, confidence scores are never an input, and limits can only be changed by a
// human operator. Every order, whatever its source, passes through `evaluate` before execution.
import { D, Decimal, str, ZERO, type Num } from './decimal';
import type { AssetId } from './symbols';
import type { OrderRequest } from './trading';

export interface RiskLimits {
    /** One order's notional, as % of equity. */
    maxPositionPct: Num;
    /** Gross exposure ÷ equity. */
    maxLeverage: Num;
    /** One asset's resulting notional, as % of equity. */
    maxConcentrationPct: Num;
    /** Daily loss (from the UTC-day starting equity) that trips the circuit breaker, in %. */
    maxDailyLossPct: Num;
    /** Estimated slippage allowed on entry, in basis points. */
    maxSlippageBps: Num;
    /** Loss at the stop, as % of equity. Automated orders must carry a stop. */
    maxRiskPerTradePct: Num;
    /** Share of visible book depth one order may take, in %. */
    maxBookParticipationPct: Num;
    maxOpenPositions: number;
    /** Reject when the reference price is older than this. */
    maxPriceAgeMs: number;
}

export const DEFAULT_LIMITS: RiskLimits = {
    maxPositionPct: '10', maxLeverage: '2', maxConcentrationPct: '25', maxDailyLossPct: '5', maxSlippageBps: '25',
    maxRiskPerTradePct: '1', maxBookParticipationPct: '20', maxOpenPositions: 8, maxPriceAgeMs: 5000,
};

const NUMERIC: (keyof RiskLimits)[] = ['maxPositionPct', 'maxLeverage', 'maxConcentrationPct', 'maxDailyLossPct', 'maxSlippageBps', 'maxRiskPerTradePct', 'maxBookParticipationPct', 'maxOpenPositions', 'maxPriceAgeMs'];

/** Returns the problems with a limit set; empty means every limit is a finite number above zero. */
export function validateLimits(l: Partial<RiskLimits> | null | undefined): string[] {
    const problems: string[] = [];
    for (const k of NUMERIC) {
        const v = l?.[k];
        let d: Decimal | null = null;
        try { d = v === undefined || v === null || v === '' ? null : D(v as Num); } catch { d = null; }
        if (!d || !d.isFinite() || d.lte(0)) problems.push(`${k} must be a number above zero`);
    }
    return problems;
}

export interface RiskCheck { rule: string; passed: boolean; value: string; limit: string; message: string }
export interface RiskDecision { approved: boolean; checks: RiskCheck[]; reasons: string[]; reducing: boolean; ts: number }

export interface RiskContext {
    equity: Decimal; dayStartEquity: Decimal;
    /** Signed quantity and mark for every open position. */
    positions: { assetId: AssetId; qty: Decimal; mark: Decimal }[];
    /** Reference price for the order's asset and how old it is. Null when there is no live price. */
    price: Decimal | null; priceAgeMs: number | null;
    /** Estimated entry slippage from the order book, when a book is available. */
    estSlippageBps: Decimal | null;
    /** Quote value resting on the side of the book the order would take. */
    bookDepthQuote: Decimal | null;
    now: number;
}

export interface CircuitState { tripped: boolean; at: number | null; reason: string | null; dayKey: string | null }

export class RiskEngine {
    private limits: RiskLimits;
    private circuit: CircuitState = { tripped: false, at: null, reason: null, dayKey: null };

    constructor(limits: RiskLimits = DEFAULT_LIMITS, circuit?: CircuitState) {
        const bad = validateLimits(limits);
        if (bad.length) throw new Error(`Invalid risk limits: ${bad.join('; ')}`);
        this.limits = Object.freeze({ ...limits });
        if (circuit) this.circuit = { ...circuit };
    }

    getLimits(): Readonly<RiskLimits> { return this.limits; }
    getCircuit(): Readonly<CircuitState> { return this.circuit; }

    /** Only a human operator may change limits. Automation calling this throws. */
    setLimits(next: RiskLimits, actor: string): void {
        if (actor !== 'operator') throw new Error(`Risk limits can only be changed by the operator (attempted by ${actor}).`);
        const bad = validateLimits(next);
        if (bad.length) throw new Error(`Invalid risk limits: ${bad.join('; ')}`);
        this.limits = Object.freeze({ ...next });
    }

    resetCircuit(actor: string): void {
        if (actor !== 'operator') throw new Error(`The circuit breaker can only be reset by the operator (attempted by ${actor}).`);
        this.circuit = { tripped: false, at: null, reason: null, dayKey: null };
    }

    /**
     * Trips the breaker when the day's loss has reached the limit. Returns true on the call that trips it.
     * It stays tripped until the operator resets it, even across a day roll.
     */
    checkCircuit(equity: Decimal, dayStartEquity: Decimal, dayKey: string, now: number): boolean {
        if (this.circuit.tripped || dayStartEquity.lte(0)) return false;
        const lossPct = dayStartEquity.minus(equity).div(dayStartEquity).times(100);
        if (lossPct.gte(this.limits.maxDailyLossPct)) {
            this.circuit = { tripped: true, at: now, dayKey, reason: `Daily loss ${lossPct.toFixed(2)}% reached the ${this.limits.maxDailyLossPct}% limit` };
            return true;
        }
        return false;
    }

    evaluate(req: OrderRequest, ctx: RiskContext): RiskDecision {
        const L = this.limits, checks: RiskCheck[] = [];
        const add = (rule: string, passed: boolean, value: string, limit: string, message: string) => checks.push({ rule, passed, value, limit, message });
        const done = (reducing: boolean): RiskDecision => ({ approved: checks.every((c) => c.passed), checks, reasons: checks.filter((c) => !c.passed).map((c) => c.message), reducing, ts: ctx.now });

        let qty: Decimal;
        try { qty = D(req.qty); } catch { qty = ZERO; }
        add('VALID_QUANTITY', qty.isFinite() && qty.gt(0), req.qty, '> 0', 'Order quantity must be above zero.');
        const limitsOk = validateLimits(L).length === 0;
        add('LIMITS_CONFIGURED', limitsOk, limitsOk ? 'ok' : 'invalid', 'all > 0', 'Risk limits are not fully configured.');
        const fresh = ctx.price !== null && ctx.price.gt(0) && ctx.priceAgeMs !== null && ctx.priceAgeMs <= L.maxPriceAgeMs;
        add('LIVE_PRICE', fresh, ctx.priceAgeMs === null ? 'no price' : `${ctx.priceAgeMs}ms`, `<= ${L.maxPriceAgeMs}ms`, 'No fresh market price for this asset (feed stale or disconnected).');
        if (!checks.every((c) => c.passed) || ctx.price === null) return done(false);

        const price = req.type === 'limit' && req.limitPrice ? D(req.limitPrice) : ctx.price;
        const signed = req.side === 'buy' ? qty : qty.neg();
        const cur = ctx.positions.find((p) => p.assetId === req.assetId)?.qty ?? ZERO;
        const next = cur.plus(signed);
        const reducing = next.abs().lt(cur.abs()) && (next.isZero() || next.isPositive() === cur.isPositive());
        // Orders that only shrink a position always pass: de-risking must never be blocked.
        if (reducing) return done(true);

        add('CIRCUIT_BREAKER', !this.circuit.tripped, this.circuit.tripped ? 'TRIPPED' : 'armed', 'armed', `Circuit breaker is tripped: ${this.circuit.reason ?? 'daily loss limit'}. Operator reset required.`);

        add('POSITIVE_EQUITY', ctx.equity.gt(0), str(ctx.equity), '> 0', 'Account equity is not positive.');
        if (!ctx.equity.gt(0)) return done(false);

        const lossPct = ctx.dayStartEquity.gt(0) ? ctx.dayStartEquity.minus(ctx.equity).div(ctx.dayStartEquity).times(100) : ZERO;
        add('MAX_DAILY_LOSS', lossPct.lt(L.maxDailyLossPct), `${lossPct.toFixed(2)}%`, `< ${L.maxDailyLossPct}%`, `Daily loss ${lossPct.toFixed(2)}% is at or beyond the ${L.maxDailyLossPct}% limit.`);

        const notional = qty.times(price);
        const sizePct = notional.div(ctx.equity).times(100);
        add('MAX_POSITION_SIZE', sizePct.lte(L.maxPositionPct), `${sizePct.toFixed(2)}%`, `<= ${L.maxPositionPct}%`, `Order is ${sizePct.toFixed(2)}% of equity; the limit is ${L.maxPositionPct}%.`);

        const assetNotional = next.abs().times(price);
        const concPct = assetNotional.div(ctx.equity).times(100);
        add('MAX_CONCENTRATION', concPct.lte(L.maxConcentrationPct), `${concPct.toFixed(2)}%`, `<= ${L.maxConcentrationPct}%`, `${req.assetId} would be ${concPct.toFixed(2)}% of equity; the limit is ${L.maxConcentrationPct}%.`);

        let gross = assetNotional;
        for (const p of ctx.positions) if (p.assetId !== req.assetId) gross = gross.plus(p.qty.abs().times(p.mark));
        const lev = gross.div(ctx.equity);
        add('MAX_LEVERAGE', lev.lte(L.maxLeverage), `${lev.toFixed(3)}x`, `<= ${L.maxLeverage}x`, `Portfolio leverage would be ${lev.toFixed(2)}x; the limit is ${L.maxLeverage}x.`);

        const openCount = ctx.positions.filter((p) => !p.qty.isZero()).length + (cur.isZero() ? 1 : 0);
        add('MAX_OPEN_POSITIONS', openCount <= L.maxOpenPositions, String(openCount), `<= ${L.maxOpenPositions}`, `This would be ${openCount} open positions; the limit is ${L.maxOpenPositions}.`);

        if (ctx.estSlippageBps !== null && req.type === 'market') {
            add('MAX_SLIPPAGE', ctx.estSlippageBps.lte(L.maxSlippageBps), `${ctx.estSlippageBps.toFixed(2)}bps`, `<= ${L.maxSlippageBps}bps`, `Estimated slippage ${ctx.estSlippageBps.toFixed(1)} bps is above the ${L.maxSlippageBps} bps limit.`);
        }
        if (ctx.bookDepthQuote !== null && ctx.bookDepthQuote.gt(0)) {
            const part = notional.div(ctx.bookDepthQuote).times(100);
            add('LIQUIDITY', part.lte(L.maxBookParticipationPct), `${part.toFixed(2)}%`, `<= ${L.maxBookParticipationPct}%`, `Order would take ${part.toFixed(1)}% of visible book depth; the limit is ${L.maxBookParticipationPct}%.`);
        }

        const automated = req.source !== 'operator';
        if (req.stopLoss) {
            const stop = D(req.stopLoss);
            const rightSide = req.side === 'buy' ? stop.lt(price) : stop.gt(price);
            add('STOP_SIDE', rightSide, str(stop), req.side === 'buy' ? `< ${str(price)}` : `> ${str(price)}`, 'Stop loss is on the wrong side of the entry price.');
            const riskPct = stop.minus(price).abs().times(qty).div(ctx.equity).times(100);
            add('MAX_RISK_PER_TRADE', riskPct.lte(L.maxRiskPerTradePct), `${riskPct.toFixed(3)}%`, `<= ${L.maxRiskPerTradePct}%`, `Loss at the stop would be ${riskPct.toFixed(2)}% of equity; the limit is ${L.maxRiskPerTradePct}%.`);
        } else if (automated) {
            add('STOP_REQUIRED', false, 'none', 'required', 'Automated orders must carry a stop loss.');
        }
        if (req.takeProfit) {
            const tp = D(req.takeProfit);
            add('TARGET_SIDE', req.side === 'buy' ? tp.gt(price) : tp.lt(price), str(tp), req.side === 'buy' ? `> ${str(price)}` : `< ${str(price)}`, 'Take profit is on the wrong side of the entry price.');
        }
        return done(false);
    }

    /** Largest quantity the limits allow for a new entry at `price` with the given stop. Used to size hypotheses. */
    maxQty(ctx: { equity: Decimal; price: Decimal; stop: Decimal | null; currentAssetNotional: Decimal; otherExposure: Decimal }): Decimal {
        const L = this.limits;
        if (ctx.equity.lte(0) || ctx.price.lte(0)) return ZERO;
        const caps = [
            ctx.equity.times(L.maxPositionPct).div(100),
            ctx.equity.times(L.maxConcentrationPct).div(100).minus(ctx.currentAssetNotional),
            ctx.equity.times(L.maxLeverage).minus(ctx.otherExposure).minus(ctx.currentAssetNotional),
        ];
        let q = Decimal.max(ZERO, Decimal.min(...caps)).div(ctx.price);
        if (ctx.stop) {
            const perUnit = ctx.price.minus(ctx.stop).abs();
            if (perUnit.gt(0)) q = Decimal.min(q, ctx.equity.times(L.maxRiskPerTradePct).div(100).div(perUnit));
        }
        return q;
    }
}
