// Execution engines. PaperExecutionEngine simulates fills against the live order book; LiveExecutionEngine
// forwards to an exchange adapter. Which one runs is decided once at start-up by `resolveExecutionMode`,
// and the answer is PAPER_TRADING unless every live precondition is proven.
import { BPS, D, Decimal, str, ZERO, type Num } from './decimal';
import { validateLimits, type RiskLimits } from './risk';
import type { BookSnapshot } from './types';
import type { ExecutionMode, Order } from './trading';

export interface FillDraft { price: Decimal; qty: Decimal; liquidity: 'maker' | 'taker'; feeRate: Decimal; refPrice: Decimal }
export interface MarketView {
    last: Decimal | null;
    /** Fresh book for the asset, or null. */
    book: BookSnapshot | null;
}

export interface FeeModel { makerRate: Num; takerRate: Num }
export const DEFAULT_FEES: FeeModel = { makerRate: '0.0002', takerRate: '0.0005' };

export interface ExecutionEngine {
    readonly mode: ExecutionMode;
    /** Fills available immediately for a new order. An empty list leaves a limit order resting. */
    execute(order: Order, market: MarketView): Promise<FillDraft[]>;
    /** Fills for a resting limit order when a trade prints at `price`. */
    match(order: Order, price: Decimal): FillDraft[];
}

/** Walks the opposite side of the book. Returns fills and the quantity the book could not absorb. */
export function walkBook(book: BookSnapshot, side: 'buy' | 'sell', qty: Decimal, limit: Decimal | null): { fills: { price: Decimal; qty: Decimal }[]; unfilled: Decimal } {
    const levels = side === 'buy' ? book.asks : book.bids;
    const fills: { price: Decimal; qty: Decimal }[] = [];
    let left = qty;
    for (const [p, s] of levels) {
        if (left.lte(0)) break;
        const price = D(p);
        if (limit && (side === 'buy' ? price.gt(limit) : price.lt(limit))) break;
        const take = Decimal.min(left, D(s));
        if (take.gt(0)) { fills.push({ price, qty: take }); left = left.minus(take); }
    }
    return { fills, unfilled: left };
}

export const midOf = (book: BookSnapshot): Decimal | null =>
    book.bids.length && book.asks.length ? D(book.bids[0][0]).plus(book.asks[0][0]).div(2) : null;

/** Expected slippage vs. mid for a market order of `qty`, in bps; null when the book cannot fill it. */
export function estimateSlippageBps(book: BookSnapshot | null, side: 'buy' | 'sell', qty: Decimal): Decimal | null {
    if (!book) return null;
    const mid = midOf(book);
    if (!mid || mid.isZero()) return null;
    const { fills, unfilled } = walkBook(book, side, qty, null);
    if (!fills.length || unfilled.gt(0)) return null;
    const filled = fills.reduce((a, f) => a.plus(f.qty), ZERO);
    const vwap = fills.reduce((a, f) => a.plus(f.price.times(f.qty)), ZERO).div(filled);
    return (side === 'buy' ? vwap.minus(mid) : mid.minus(vwap)).div(mid).times(BPS);
}

export const depthQuote = (book: BookSnapshot | null, side: 'buy' | 'sell'): Decimal | null =>
    book ? (side === 'buy' ? book.asks : book.bids).reduce((a, [p, s]) => a.plus(D(p).times(s)), ZERO) : null;

export class PaperExecutionEngine implements ExecutionEngine {
    readonly mode = 'PAPER_TRADING' as const;
    /** `noBookSlippageBps` is charged on market orders when no order book is available. */
    constructor(private fees: FeeModel = DEFAULT_FEES, private noBookSlippageBps: Num = '2') {}

    async execute(order: Order, market: MarketView): Promise<FillDraft[]> {
        const qty = D(order.qty).minus(order.filledQty);
        const limit = order.type === 'limit' && order.limitPrice ? D(order.limitPrice) : null;
        const taker = D(this.fees.takerRate);
        if (market.book) {
            const ref = midOf(market.book) ?? market.last;
            if (!ref) return [];
            const { fills } = walkBook(market.book, order.side, qty, limit);
            return fills.map((f) => ({ price: f.price, qty: f.qty, liquidity: 'taker' as const, feeRate: taker, refPrice: ref }));
        }
        if (!market.last) return [];
        if (order.type === 'market') {
            const slip = market.last.times(this.noBookSlippageBps).div(BPS);
            return [{ price: order.side === 'buy' ? market.last.plus(slip) : market.last.minus(slip), qty, liquidity: 'taker', feeRate: taker, refPrice: market.last }];
        }
        // Limit with no book: marketable only if the last trade is already through the limit.
        if (limit && (order.side === 'buy' ? market.last.lte(limit) : market.last.gte(limit))) {
            return [{ price: market.last, qty, liquidity: 'taker', feeRate: taker, refPrice: market.last }];
        }
        return [];
    }

    /** A resting limit fills at its own price, as maker, once a trade prints strictly through it. */
    match(order: Order, price: Decimal): FillDraft[] {
        if (order.type !== 'limit' || !order.limitPrice) return [];
        const limit = D(order.limitPrice);
        const through = order.side === 'buy' ? price.lt(limit) : price.gt(limit);
        if (!through) return [];
        return [{ price: limit, qty: D(order.qty).minus(order.filledQty), liquidity: 'maker', feeRate: D(this.fees.makerRate), refPrice: limit }];
    }
}

// ───────────────────────────── Live trading ─────────────────────────────

export interface LivePermissions { canTrade: boolean; canWithdraw: boolean; accountType: string }
export interface LiveExchangeAdapter {
    readonly venue: string;
    /** Asks the exchange what this API key may do. Must throw when the key is invalid. */
    validatePermissions(): Promise<LivePermissions>;
    /** Free balance of the quote/collateral currency. */
    confirmedBalance(currency: string): Promise<Decimal>;
    /** Places the order and returns the fills the exchange reported. */
    placeOrder(order: Order): Promise<{ price: Decimal; qty: Decimal; liquidity: 'maker' | 'taker'; feeRate: Decimal }[]>;
}

export class LiveExecutionEngine implements ExecutionEngine {
    readonly mode = 'LIVE_TRADING' as const;
    constructor(private adapter: LiveExchangeAdapter) {}
    async execute(order: Order, market: MarketView): Promise<FillDraft[]> {
        const ref = (market.book ? midOf(market.book) : null) ?? market.last;
        const fills = await this.adapter.placeOrder(order);
        return fills.map((f) => ({ ...f, refPrice: ref ?? f.price }));
    }
    /** Live limit orders are sent immediate-or-cancel, so nothing rests locally. */
    match(): FillDraft[] { return []; }
}

export interface ModeConfig {
    /** AXON_EXECUTION_MODE. Anything other than the exact string LIVE_TRADING means paper. */
    requestedMode?: string | null;
    /** AXON_LIVE_CONFIRM must equal this phrase as a second, deliberate switch. */
    liveConfirm?: string | null;
    limits: RiskLimits | null;
    adapter: LiveExchangeAdapter | null;
    collateralCurrency?: string;
}
export const LIVE_CONFIRM_PHRASE = 'I_UNDERSTAND_REAL_FUNDS';

export interface ModeResolution { mode: ExecutionMode; engine: ExecutionEngine | null; reasons: string[]; balance: Num | null }

/**
 * Decides the execution mode. LIVE_TRADING needs, all at once: the explicit env switch, the confirmation
 * phrase, exchange credentials whose key is proven to have trade permission, a confirmed non-zero balance,
 * and a complete set of non-zero risk limits. Any failure, including an exception, resolves to PAPER_TRADING.
 */
export async function resolveExecutionMode(cfg: ModeConfig): Promise<ModeResolution> {
    const paper = (reasons: string[]): ModeResolution => ({ mode: 'PAPER_TRADING', engine: null, reasons, balance: null });
    if (cfg.requestedMode !== 'LIVE_TRADING') return paper(['Execution mode defaults to PAPER_TRADING.']);
    const reasons: string[] = [];
    if (cfg.liveConfirm !== LIVE_CONFIRM_PHRASE) reasons.push(`AXON_LIVE_CONFIRM is not set to ${LIVE_CONFIRM_PHRASE}.`);
    const bad = validateLimits(cfg.limits);
    if (bad.length) reasons.push(`Risk limits are not all non-zero: ${bad.join('; ')}.`);
    if (!cfg.adapter) reasons.push('No exchange API credentials are configured.');
    if (reasons.length || !cfg.adapter) return paper(['LIVE_TRADING was requested but refused.', ...reasons]);
    let balance: Decimal;
    try {
        const perms = await cfg.adapter.validatePermissions();
        if (!perms.canTrade) return paper(['LIVE_TRADING was requested but refused.', 'The API key does not have trade permission.']);
        if (perms.canWithdraw) return paper(['LIVE_TRADING was requested but refused.', 'The API key has withdrawal permission. Use a trade-only key.']);
        balance = await cfg.adapter.confirmedBalance(cfg.collateralCurrency ?? 'USDT');
    } catch (e) {
        return paper(['LIVE_TRADING was requested but refused.', `Exchange validation failed: ${e instanceof Error ? e.message : String(e)}`]);
    }
    if (!balance.isFinite() || balance.lte(0)) return paper(['LIVE_TRADING was requested but refused.', 'Confirmed exchange balance is zero.']);
    return { mode: 'LIVE_TRADING', engine: new LiveExecutionEngine(cfg.adapter), reasons: [`Live trading enabled on ${cfg.adapter.venue}.`], balance: str(balance) };
}
