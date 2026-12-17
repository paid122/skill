// Practice account for chart replay: one instrument, netted position, fills at a stated price.
// Pure and decimal. It models no fees, slippage or liquidity, and the screen says so.
import { Decimal, ZERO } from './decimal';

export interface PracticeTrade { t: number; side: 'buy' | 'sell'; qty: Decimal; price: Decimal; realized: Decimal }
export interface PracticeState { qty: Decimal; avg: Decimal; realized: Decimal; closed: Decimal[]; fills: PracticeTrade[] }
export const practiceStart = (): PracticeState => ({ qty: ZERO, avg: ZERO, realized: ZERO, closed: [], fills: [] });

/** Applies a fill. Reducing or flipping a position realises P&L on the part closed. */
export function practiceFill(s: PracticeState, side: 'buy' | 'sell', qty: Decimal, price: Decimal, t: number): PracticeState {
    if (qty.lte(0) || price.lte(0)) return s;
    const signed = side === 'buy' ? qty : qty.neg();
    let { qty: pos, avg } = s, realized = ZERO;
    if (pos.isZero() || pos.isPositive() === signed.isPositive()) {
        avg = pos.abs().times(avg).plus(qty.times(price)).div(pos.abs().plus(qty));
        pos = pos.plus(signed);
    } else {
        const closing = Decimal.min(qty, pos.abs());
        realized = (pos.isPositive() ? price.minus(avg) : avg.minus(price)).times(closing);
        pos = pos.plus(signed);
        if (pos.isZero()) avg = ZERO; else if (pos.isPositive() === signed.isPositive()) avg = price; // flipped: the rest opens at this price
    }
    const closedNow = !realized.isZero() || (!s.qty.isZero() && s.qty.isPositive() !== signed.isPositive());
    return { qty: pos, avg, realized: s.realized.plus(realized), closed: closedNow ? [...s.closed, realized] : s.closed, fills: [...s.fills, { t, side, qty, price, realized }] };
}
export const practiceUnrealized = (s: PracticeState, price: Decimal): Decimal => (s.qty.isZero() ? ZERO : (s.qty.isPositive() ? price.minus(s.avg) : s.avg.minus(price)).times(s.qty.abs()));
