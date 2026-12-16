import { D, parseNum, str, type Decimal, type Level } from '@axon/core';

/** Decimal string in canonical form, or null when the provider value is not a finite number. */
export const num = (v: unknown): string | null => { const d = parseNum(v); return d ? str(d) : null; };
export const pos = (v: unknown): Decimal | null => { const d = parseNum(v); return d && d.gt(0) ? d : null; };
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Timestamps are integers, not money: Number() is fine here. Returns null when unusable. */
export const ts = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null; };

export function levels(rows: unknown, limit = 50): Level[] {
    const out: Level[] = [];
    for (const r of asArr(rows)) {
        if (!Array.isArray(r)) continue;
        const p = pos(r[0]), s = parseNum(r[1]);
        if (p && s && s.gt(0)) out.push([str(p), str(s)]);
        if (out.length >= limit) break;
    }
    return out;
}
export const safeJson = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };
export { D, str };
