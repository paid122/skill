// All money, quantity, price and indicator math in AXON goes through decimal.js.
// Binary floats are only allowed at the very edge: pixel coordinates on a canvas.
import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN, toExpNeg: -30, toExpPos: 40 });

export { Decimal };
/** A decimal number as it travels over the wire and into the database. */
export type Num = string;
export type DecLike = Decimal.Value;

export const D = (v: DecLike): Decimal => new Decimal(v);
export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);
export const HUNDRED = new Decimal(100);
export const BPS = new Decimal(10000);

/** Canonical wire form: plain notation, no trailing zeros. */
export const str = (v: Decimal): Num => v.toFixed();

export const dmax = (...xs: Decimal[]) => Decimal.max(...xs);
export const dmin = (...xs: Decimal[]) => Decimal.min(...xs);
export const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), ZERO);
export const mean = (xs: Decimal[]) => (xs.length ? sum(xs).div(xs.length) : ZERO);

/** True when the value parses to a finite decimal. */
export function isNum(v: unknown): v is Num | number {
    if (typeof v !== 'string' && typeof v !== 'number') return false;
    if (v === '') return false;
    try { return new Decimal(v).isFinite(); } catch { return false; }
}

/** Parses a provider value; returns null instead of NaN so bad rows are dropped, never plotted. */
export function parseNum(v: unknown): Decimal | null {
    return isNum(v) ? new Decimal(v) : null;
}

/** Rounds a quantity down to the venue's step so we never order more than intended. */
export const floorTo = (v: Decimal, step: Decimal) => (step.isZero() ? v : v.div(step).floor().times(step));
