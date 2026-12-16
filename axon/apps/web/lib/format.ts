// Display formatting on Decimal. Nothing here turns a price or quantity into a binary float.
import { D, Decimal, parseNum, type Num } from '@axon/core';

export const DASH = '—';
const group = (s: string) => { const [i, f] = s.split('.'); const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ','); return f === undefined ? g : `${g}.${f}`; };

export function priceDp(d: Decimal): number {
    const a = d.abs();
    if (a.gte(1000)) return 2;
    if (a.gte(100)) return 2;
    if (a.gte(10)) return 3;
    if (a.gte(1)) return 4; // forex majors are quoted to four or five decimals
    if (a.gte('0.01')) return 5;
    if (a.gte('0.0001')) return 7;
    return 9;
}
export function fPrice(v: Num | Decimal | null | undefined): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    return d ? group(d.toFixed(priceDp(d))) : DASH;
}
export function fNum(v: Num | Decimal | null | undefined, dp = 2): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    return d ? group(d.toFixed(dp)) : DASH;
}
/** Quantity: up to 6 decimals, trailing zeros trimmed. */
export function fQty(v: Num | Decimal | null | undefined): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    return d ? group(d.toDecimalPlaces(6).toFixed()) : DASH;
}
export function fPct(v: Num | Decimal | null | undefined, dp = 2): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    return d ? `${d.gt(0) ? '+' : ''}${d.toFixed(dp)}%` : DASH;
}
export function fSigned(v: Num | Decimal | null | undefined, dp = 2): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    return d ? `${d.gt(0) ? '+' : ''}${group(d.toFixed(dp))}` : DASH;
}
const UNITS: [string, string][] = [['1e12', 'T'], ['1e9', 'B'], ['1e6', 'M'], ['1e3', 'K']];
export function fCompact(v: Num | Decimal | null | undefined, dp = 2): string {
    const d = v instanceof Decimal ? v : parseNum(v);
    if (!d) return DASH;
    for (const [u, s] of UNITS) if (d.abs().gte(u)) return `${d.div(u).toFixed(dp)}${s}`;
    return d.toFixed(dp);
}
export const signClass = (v: Num | Decimal | null | undefined): string => {
    const d = v instanceof Decimal ? v : parseNum(v);
    return !d || d.isZero() ? 'dim' : d.gt(0) ? 'up' : 'down';
};
const two = (n: number) => String(n).padStart(2, '0');
export const fTime = (ts: number | null | undefined) => { if (!ts) return DASH; const d = new Date(ts); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`; };
export const fDateTime = (ts: number | null | undefined) => { if (!ts) return DASH; const d = new Date(ts); return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${fTime(ts)}`; };
export function fAge(ms: number): string {
    if (ms < 0) ms = 0;
    if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m${two(s % 60)}s`;
    if (s < 86400) return `${Math.floor(s / 3600)}h${two(Math.floor((s % 3600) / 60))}m`;
    return `${Math.floor(s / 86400)}d`;
}
/** True when the text is a decimal number above zero. */
/** Typed amounts: tolerate a leading $, spaces and thousands separators ("$43,500.50"). */
const clean = (s: string) => { const t = s.replace(/[\s$]/g, ''); return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t; };
export const isPositive = (s: string) => { const d = parseNum(clean(s)); return !!d && d.gt(0); };
export const numOrNull = (s: string): Num | null => { const d = parseNum(clean(s)); return d ? d.toFixed() : null; };
export { D };
