// A locally maintained Binance order book: REST snapshot + diff-depth stream, synchronised the way
// Binance documents it. Pure (no I/O) so the sync rules are unit-tested with fixtures.
//
//   1. Buffer diff events from the stream.
//   2. Take a REST depth snapshot (lastUpdateId).
//   3. Drop buffered events with u <= lastUpdateId.
//   4. The first applied event must satisfy U <= lastUpdateId + 1 <= u.
//   5. Every later event must have U == previous u + 1; anything else is a gap → resync from a new snapshot.
//   6. A level with quantity 0 is removed.
// Prices and quantities are kept as decimal strings; ordering uses exact scaled integers, never floats.
import type { AssetId, BookSnapshot, Level } from '@axon/core';
import { asArr, isObj } from './util';

export interface DepthDiff { /** First update id in the event. */ U: number; /** Final update id in the event. */ u: number; bids: [string, string][]; asks: [string, string][] }
export interface DepthSnapshot { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }

const DEC = /^\d+(\.\d+)?$/;
const SCALE = 18;
/** "43714.42000000" → "43714.42"; exact text operation. */
export const trimNum = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s) || '0';
/** Exact integer key for ordering a decimal string (scaled by 10^18). */
export function priceKey(s: string): bigint {
    const i = s.indexOf('.');
    return i < 0 ? BigInt(s + '0'.repeat(SCALE)) : BigInt(s.slice(0, i) + s.slice(i + 1, i + 1 + SCALE).padEnd(SCALE, '0'));
}
const isZero = (s: string) => /^0*(\.0*)?$/.test(s);

function pairs(v: unknown): [string, string][] {
    const out: [string, string][] = [];
    for (const r of asArr(v)) if (Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string' && DEC.test(r[0]) && DEC.test(r[1])) out.push([r[0], r[1]]);
    return out;
}
/** `<symbol>@depth@100ms` event → DepthDiff, or null when it is not a well-formed depth update. */
export function normDepthDiff(d: unknown): DepthDiff | null {
    if (!isObj(d) || d.e !== 'depthUpdate' || !Number.isSafeInteger(d.U) || !Number.isSafeInteger(d.u) || (d.U as number) > (d.u as number)) return null;
    return { U: d.U as number, u: d.u as number, bids: pairs(d.b), asks: pairs(d.a) };
}
/** GET /api/v3/depth → DepthSnapshot. */
export function normDepthSnapshot(d: unknown): DepthSnapshot | null {
    if (!isObj(d) || !Number.isSafeInteger(d.lastUpdateId)) return null;
    const bids = pairs(d.bids), asks = pairs(d.asks);
    return bids.length && asks.length ? { lastUpdateId: d.lastUpdateId as number, bids, asks } : null;
}

/** One side of the book: price → quantity, with keys kept sorted best-first. */
class Side {
    private qty = new Map<bigint, Level>();
    private keys: bigint[] = [];
    /** `desc` true for bids (highest first), false for asks (lowest first). */
    constructor(private desc: boolean) {}
    get size() { return this.keys.length; }
    clear() { this.qty.clear(); this.keys = []; }
    private find(k: bigint): number {
        let lo = 0, hi = this.keys.length;
        while (lo < hi) { const mid = (lo + hi) >> 1, m = this.keys[mid]; if (this.desc ? m > k : m < k) lo = mid + 1; else hi = mid; }
        return lo;
    }
    set(price: string, size: string) {
        const k = priceKey(price), had = this.qty.has(k);
        if (isZero(size)) { if (had) { this.qty.delete(k); this.keys.splice(this.find(k), 1); } return; }
        if (!had) this.keys.splice(this.find(k), 0, k);
        this.qty.set(k, [trimNum(price), trimNum(size)]);
    }
    /** Drops the levels farthest from the touch beyond `cap`. */
    prune(cap: number) { while (this.keys.length > cap) this.qty.delete(this.keys.pop()!); }
    top(n: number): Level[] { const out: Level[] = []; for (let i = 0; i < Math.min(n, this.keys.length); i++) out.push(this.qty.get(this.keys[i])!); return out; }
    bestKey(): bigint | null { return this.keys.length ? this.keys[0] : null; }
}

export type DiffResult = 'buffered' | 'applied' | 'ignored' | 'gap';
export type SnapshotResult = 'synced' | 'stale' | 'gap';

export class LocalBook {
    private bids = new Side(true);
    private asks = new Side(false);
    private buffer: DepthDiff[] = [];
    private first = true;
    synced = false;
    lastUpdateId = 0;
    /** Diff events applied since the last (re)sync. */
    applied = 0;

    constructor(private maxLevels = 5000, private maxBuffer = 3000) {}

    /** Forget everything and start buffering again (reconnect, gap). */
    reset() { this.bids.clear(); this.asks.clear(); this.buffer = []; this.synced = false; this.first = true; this.lastUpdateId = 0; this.applied = 0; }

    private apply(d: DepthDiff) {
        for (const [p, q] of d.bids) this.bids.set(p, q);
        for (const [p, q] of d.asks) this.asks.set(p, q);
        this.lastUpdateId = d.u; this.first = false; this.applied++;
        if (this.bids.size > this.maxLevels * 1.2) this.bids.prune(this.maxLevels);
        if (this.asks.size > this.maxLevels * 1.2) this.asks.prune(this.maxLevels);
    }
    /** Steps 3–5 for one event against the current lastUpdateId. */
    private step(d: DepthDiff): 'applied' | 'ignored' | 'gap' {
        if (d.u <= this.lastUpdateId) return 'ignored';
        if (this.first ? d.U > this.lastUpdateId + 1 : d.U !== this.lastUpdateId + 1) return 'gap';
        this.apply(d);
        return 'applied';
    }

    onDiff(d: DepthDiff): DiffResult {
        if (!this.synced) {
            this.buffer.push(d);
            if (this.buffer.length > this.maxBuffer) this.buffer.shift();
            return 'buffered';
        }
        const r = this.step(d);
        if (r === 'gap') this.reset();
        return r;
    }

    /**
     * Loads a snapshot and replays the buffered events. 'stale' means the snapshot is older than the first
     * buffered event (fetch a newer one; the buffer is kept). 'gap' means the buffer itself has a hole (the
     * book has been reset; fetch again).
     */
    onSnapshot(s: DepthSnapshot): SnapshotResult {
        const pending = this.buffer.filter((d) => d.u > s.lastUpdateId);
        if (pending.length && pending[0].U > s.lastUpdateId + 1) { this.buffer = pending; return 'stale'; }
        this.bids.clear(); this.asks.clear();
        for (const [p, q] of s.bids) this.bids.set(p, q);
        for (const [p, q] of s.asks) this.asks.set(p, q);
        this.lastUpdateId = s.lastUpdateId; this.first = true; this.applied = 0; this.buffer = [];
        for (const d of pending) if (this.step(d) === 'gap') { this.reset(); return 'gap'; }
        this.synced = true;
        return 'synced';
    }

    /** Events waiting for a snapshot. */
    get buffered() { return this.buffer.length; }
    /** A crossed book cannot be right; the caller resyncs. */
    get crossed(): boolean { const b = this.bids.bestKey(), a = this.asks.bestKey(); return b !== null && a !== null && b >= a; }
    get depth() { return { bids: this.bids.size, asks: this.asks.size }; }
    top(n: number): { bids: Level[]; asks: Level[] } { return { bids: this.bids.top(n), asks: this.asks.top(n) }; }
    snapshot(assetId: AssetId, ts: number, n: number): BookSnapshot | null {
        if (!this.synced) return null;
        const { bids, asks } = this.top(n);
        return bids.length && asks.length ? { assetId, venue: 'binance', ts, bids, asks } : null;
    }
}
