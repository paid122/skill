// Builds OHLCV bars from normalised trade ticks. Used for the sub-minute timeframes no exchange serves
// (5s, 15s, 30s) and for venues without native candles.
//
// Out-of-order ticks: every tick first goes into a min-heap ordered by exchange timestamp. Ticks are
// released to the candle only once the watermark (newest timestamp seen minus `latenessMs`) has passed
// them, so a tick that arrives late but inside the window is folded into the correct bar in the correct
// order. A tick older than an already committed bar is counted in `lateDropped` and never rewrites history.
// Intervals with no trades produce no bar: AXON does not invent candles.
import { D, Decimal, str, ZERO } from './decimal';
import type { Bar, Tick } from './types';

class MinHeap<T> {
    private a: T[] = [];
    constructor(private less: (x: T, y: T) => boolean) {}
    get size() { return this.a.length; }
    peek(): T | undefined { return this.a[0]; }
    push(v: T) {
        const a = this.a; a.push(v);
        let i = a.length - 1;
        while (i > 0) { const p = (i - 1) >> 1; if (!this.less(a[i], a[p])) break; [a[i], a[p]] = [a[p], a[i]]; i = p; }
    }
    pop(): T | undefined {
        const a = this.a; if (!a.length) return undefined;
        const top = a[0], last = a.pop()!;
        if (a.length) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1, r = l + 1; let m = i;
                if (l < a.length && this.less(a[l], a[m])) m = l;
                if (r < a.length && this.less(a[r], a[m])) m = r;
                if (m === i) break;
                [a[i], a[m]] = [a[m], a[i]]; i = m;
            }
        }
        return top;
    }
}

interface Working { t: number; o: Decimal; h: Decimal; l: Decimal; c: Decimal; v: Decimal; bv: Decimal; n: number }
const out = (w: Working, closed: boolean): Bar => ({ t: w.t, o: str(w.o), h: str(w.h), l: str(w.l), c: str(w.c), v: str(w.v), bv: str(w.bv), n: w.n, closed });

export interface AggregatorOptions {
    /** How long to hold ticks back so late ones can be sorted in. */
    latenessMs?: number;
}

export class BarAggregator {
    private heap = new MinHeap<{ tick: Tick; seq: number }>((x, y) => x.tick.ts < y.tick.ts || (x.tick.ts === y.tick.ts && x.seq < y.seq));
    private seq = 0;
    private maxTs = -Infinity;
    private cur: Working | null = null;
    private lastClosedT = -Infinity;
    readonly latenessMs: number;
    lateDropped = 0;

    constructor(readonly tfMs: number, opts: AggregatorOptions = {}) {
        this.latenessMs = opts.latenessMs ?? 250;
    }

    /** Feed one tick. Returns the bars that changed: closed bars first, then the forming bar (closed=false). */
    add(tick: Tick): Bar[] {
        if (tick.ts > this.maxTs) this.maxTs = tick.ts;
        this.heap.push({ tick, seq: this.seq++ });
        return this.drain(this.maxTs - this.latenessMs);
    }

    /**
     * Advance on the wall clock so a bar closes even when no further tick arrives.
     * `now` is in exchange time (ms). Returns newly closed bars.
     */
    flush(now: number): Bar[] {
        const bars = this.drain(now - this.latenessMs);
        if (this.cur && now - this.latenessMs >= this.cur.t + this.tfMs) {
            bars.push(out(this.cur, true));
            this.lastClosedT = this.cur.t;
            this.cur = null;
        }
        return bars.filter((b) => b.closed);
    }

    /** The bar being formed from committed ticks, if any. */
    forming(): Bar | null { return this.cur ? out(this.cur, false) : null; }

    private drain(watermark: number): Bar[] {
        const emitted: Bar[] = [];
        let touched = false;
        for (;;) {
            const top = this.heap.peek();
            if (!top || top.tick.ts > watermark) break;
            this.heap.pop();
            const { tick } = top;
            const t = Math.floor(tick.ts / this.tfMs) * this.tfMs;
            if (t <= this.lastClosedT) { this.lateDropped++; continue; }
            const p = D(tick.price), q = D(tick.size);
            if (this.cur && t > this.cur.t) {
                emitted.push(out(this.cur, true));
                this.lastClosedT = this.cur.t;
                this.cur = null;
            }
            if (!this.cur) this.cur = { t, o: p, h: p, l: p, c: p, v: ZERO, bv: ZERO, n: 0 };
            const w = this.cur;
            if (p.gt(w.h)) w.h = p;
            if (p.lt(w.l)) w.l = p;
            w.c = p; w.v = w.v.plus(q); w.n++;
            if (tick.side === 'buy') w.bv = w.bv.plus(q);
            touched = true;
        }
        if (touched && this.cur) emitted.push(out(this.cur, false));
        return emitted;
    }
}

/** Rolls finer bars up into a coarser timeframe (e.g. 1s → 5s for back-fill). Input must be time-ordered. */
export function rollUp(bars: Bar[], tfMs: number): Bar[] {
    const res: Bar[] = [];
    let w: Working | null = null, allClosed = true;
    const push = () => { if (w) res.push(out(w, allClosed)); };
    for (const b of bars) {
        const t = Math.floor(b.t / tfMs) * tfMs;
        if (!w || t !== w.t) {
            push();
            w = { t, o: D(b.o), h: D(b.h), l: D(b.l), c: D(b.c), v: D(b.v), bv: b.bv === null ? ZERO : D(b.bv), n: b.n ?? 0 };
            allClosed = b.closed;
        } else {
            const h = D(b.h), l = D(b.l);
            if (h.gt(w.h)) w.h = h;
            if (l.lt(w.l)) w.l = l;
            w.c = D(b.c); w.v = w.v.plus(b.v); if (b.bv !== null) w.bv = w.bv.plus(b.bv); w.n += b.n ?? 0;
            allClosed = allClosed && b.closed;
        }
    }
    push();
    return res;
}
