// LEDGR's own chart engine: a canvas chart with candles / Heikin Ashi / line / area, volume,
// pan/zoom (mouse, wheel, touch pinch), crosshair, overlay indicators (EMA, VWAP, Bollinger),
// lower panes (RSI, MACD), drawing tools, trade markers, a position box and draggable price lines.
// Written for LEDGR Charts from scratch; no third-party charting code.

export interface Bar { t: number; o: number; h: number; l: number; c: number; v?: number }
export interface Marker { t: number; price: number; side: 'buy' | 'sell'; label: string; color?: string }
export interface Position { from: number; to: number; entry: number; stop: number; target: number; long: boolean }
export interface Theme { bg: string; grid: string; text: string; axis: string; up: string; down: string; cross: string; accent: string; font: string }
export type Indicator = 'ema9' | 'ema21' | 'ema50' | 'ema200' | 'vwap' | 'bb' | 'rsi' | 'macd';
export type ChartType = 'candles' | 'heikin' | 'line' | 'area';
/** A horizontal price line (paper orders: entry, stop, target). Draggable ones can be moved with the mouse or a finger. */
export interface PriceLine { id: string; price: number; color: string; label: string; draggable?: boolean; dashed?: boolean }
export type DrawKind = 'trend' | 'ray' | 'hline' | 'rect' | 'fib' | 'measure' | 'long' | 'short' | 'alert';
export interface Pt { t: number; p: number }
export interface Drawing { id: string; kind: DrawKind; pts: Pt[]; color?: string }

const AXIS_W = 74, AXIS_H = 26, TOP = 8;
const IND_COLORS: Record<string, string> = { ema9: '#f5b041', ema21: '#5dade2', ema50: '#58d68d', ema200: '#ec7063', vwap: '#c39bd3', bb: '#7f8c9d' };
const PANES: Indicator[] = ['rsi', 'macd'];
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COL = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];
const ALERT_COL = '#f5b041';
const ONE_POINT: DrawKind[] = ['hline', 'alert'];

type Edit = { id: string; handle: number | 'body'; start: Pt; orig: Pt[] };

export class LedgrChart {
    private canvas = document.createElement('canvas');
    private ctx = this.canvas.getContext('2d')!;
    private bars: Bar[] = [];
    private tf = 60_000;
    private spacing = 9; // px per bar
    private offset = 0; // bars scrolled back from the newest (can be negative = space on the right)
    private mouse: { x: number; y: number } | null = null;
    private markers: Marker[] = [];
    private position: Position | null = null;
    private path: { t1: number; p1: number; t2: number; p2: number; color: string } | null = null;
    private on = new Set<Indicator>();
    private type: ChartType = 'candles';
    private showLast = true;
    private lines: PriceLine[] = [];
    private lineDrag: { id: string } | null = null;
    private onDrag: (id: string, price: number, done: boolean) => void = () => {};
    private scale = { lo: 0, hi: 1, top: TOP, span: 1 };
    private cache = new Map<string, unknown>();
    private raf = 0;
    private dpr = 1;
    private w = 0;
    private h = 0;
    private legend: (b: Bar | null, prev: Bar | null) => void = () => {};
    private pointers = new Map<number, { x: number; y: number }>();
    private pinch: { dist: number; spacing: number } | null = null;
    private drag: { x: number; offset: number } | null = null;
    private ro: ResizeObserver;
    private clock: number;
    // drawings
    private drawings: Drawing[] = [];
    private tool: DrawKind | null = null;
    private creating: { d: Drawing; x: number; y: number; waiting: boolean } | null = null;
    private edit: Edit | null = null;
    private selected: string | null = null;
    private magnet = true;
    private picking: ((t: number) => void) | null = null;
    private drawingsChanged: (d: Drawing[]) => void = () => {};
    private toolChanged: (t: DrawKind | null) => void = () => {};
    private selectChanged: (id: string | null) => void = () => {};

    constructor(private host: HTMLElement, private theme: Theme) {
        host.append(this.canvas);
        Object.assign(this.canvas.style, { width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'crosshair' });
        this.ro = new ResizeObserver(() => this.resize());
        this.ro.observe(host);
        this.resize();
        this.bind();
        // Redraw once a second so the candle-close countdown ticks.
        this.clock = window.setInterval(() => { if (this.showLast && this.bars.length) this.request(); }, 1000);
    }

    destroy() { this.ro.disconnect(); clearInterval(this.clock); cancelAnimationFrame(this.raf); this.canvas.remove(); }
    onLegend(fn: (b: Bar | null, prev: Bar | null) => void) { this.legend = fn; }

    setData(bars: Bar[], tfMs: number, keepView = false) {
        this.bars = bars.slice().sort((a, b) => a.t - b.t);
        this.tf = tfMs;
        this.cache.clear();
        if (!keepView) this.offset = -4;
        this.request();
    }
    data() { return this.bars; }

    /** A live bar: replaces the last one with the same time, or appends. */
    update(bar: Bar) {
        const last = this.bars[this.bars.length - 1];
        if (last && last.t === bar.t) this.bars[this.bars.length - 1] = bar;
        else if (!last || bar.t > last.t) { this.bars.push(bar); if (this.offset > 0) this.offset++; }
        else return;
        this.cache.clear();
        this.request();
    }

    setMarkers(m: Marker[]) { this.markers = m; this.request(); }
    setLines(l: PriceLine[]) { this.lines = l; this.request(); }
    onLineDrag(fn: (id: string, price: number, done: boolean) => void) { this.onDrag = fn; }
    lastPrice() { return this.bars[this.bars.length - 1]?.c ?? null; }
    setPosition(p: Position | null) { this.position = p; this.request(); }
    setPath(p: { t1: number; p1: number; t2: number; p2: number; color: string } | null) { this.path = p; this.request(); }
    /** The dashed latest-price line and countdown (off for replays, where "latest" means nothing). */
    setLastPriceLine(on: boolean) { this.showLast = on; this.request(); }
    setIndicator(i: Indicator, show: boolean) { if (show) this.on.add(i); else this.on.delete(i); this.request(); }
    indicators() { return [...this.on]; }
    setType(t: ChartType) { this.type = t; this.request(); }
    chartType() { return this.type; }

    // drawings API
    setTool(t: DrawKind | null) { this.tool = t; this.creating = null; this.canvas.style.cursor = 'crosshair'; this.toolChanged(t); this.request(); }
    currentTool() { return this.tool; }
    onToolChange(fn: (t: DrawKind | null) => void) { this.toolChanged = fn; }
    setDrawings(d: Drawing[]) { this.drawings = d.map((x) => ({ ...x, pts: x.pts.map((p) => ({ ...p })) })); this.select(null); this.request(); }
    drawingList() { return this.drawings; }
    onDrawingsChange(fn: (d: Drawing[]) => void) { this.drawingsChanged = fn; }
    onSelect(fn: (id: string | null) => void) { this.selectChanged = fn; }
    setMagnet(on: boolean) { this.magnet = on; }
    /** The next click on the chart reports that candle's time instead of panning (bar replay start). */
    pick(fn: ((t: number) => void) | null) { this.picking = fn; this.canvas.style.cursor = fn ? 'pointer' : 'crosshair'; }
    deleteSelected() {
        if (!this.selected) return false;
        this.drawings = this.drawings.filter((d) => d.id !== this.selected);
        this.select(null); this.drawingsChanged(this.drawings); this.request();
        return true;
    }
    removeDrawing(id: string) { this.drawings = this.drawings.filter((d) => d.id !== id); if (this.selected === id) this.select(null); this.drawingsChanged(this.drawings); this.request(); }
    cancel() { if (this.creating || this.tool) { this.setTool(null); return true; } if (this.selected) { this.select(null); this.request(); return true; } return false; }
    private select(id: string | null) { if (this.selected !== id) { this.selected = id; this.selectChanged(id); } }

    /** Frame a time span with some room either side. */
    fit(from: number, to: number) {
        const i1 = this.indexAt(from), i2 = this.indexAt(to);
        const n = Math.max(20, i2 - i1 + 1);
        const pw = this.w - AXIS_W;
        this.spacing = clamp((pw * 0.6) / n, 2, 40);
        const visible = pw / this.spacing;
        const centre = (i1 + i2) / 2;
        this.offset = this.bars.length - 1 - (centre + visible / 2);
        this.request();
    }
    /** Scroll so the newest candle is on screen (used by bar replay). */
    follow() { if (this.offset > -2) { this.offset = -4; this.request(); } }

    png(): Promise<Blob | null> { this.draw(); return new Promise((r) => this.canvas.toBlob(r, 'image/png')); }

    // ── layout helpers ─────────────────────────────────────────────────────────
    private resize() {
        const r = this.host.getBoundingClientRect();
        this.dpr = devicePixelRatio || 1;
        this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
        this.canvas.width = Math.round(this.w * this.dpr); this.canvas.height = Math.round(this.h * this.dpr);
        this.request();
    }
    private request() { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.draw()); }
    private indexAt(t: number) {
        let lo = 0, hi = this.bars.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (this.bars[mid].t < t) lo = mid + 1; else hi = mid; }
        return lo;
    }
    private xOf(i: number) { const pw = this.w - AXIS_W; return pw - (this.bars.length - 1 - i - this.offset) * this.spacing - this.spacing / 2; }
    private iOf(x: number) { const pw = this.w - AXIS_W; return this.bars.length - 1 - this.offset - (pw - x - this.spacing / 2) / this.spacing; }
    private xOfTime(t: number) {
        if (!this.bars.length) return 0;
        const i = this.indexAt(t), b = this.bars[i];
        return this.xOf(i) + ((t - b.t) / this.tf) * this.spacing;
    }
    private timeAt(x: number) {
        const n = this.bars.length, i = Math.round(this.iOf(x));
        if (!n) return 0;
        if (i < 0) return this.bars[0].t + i * this.tf;
        if (i > n - 1) return this.bars[n - 1].t + (i - n + 1) * this.tf;
        return this.bars[i].t;
    }
    private priceAt(y: number) { const s = this.scale; return s.hi - ((y - s.top) / s.span) * (s.hi - s.lo); }
    private yAt(p: number) { const s = this.scale; return s.top + ((s.hi - p) / (s.hi - s.lo)) * s.span; }
    private lineNear(x: number, y: number) { if (x > this.w - AXIS_W + 60) return null; return this.lines.find((l) => l.draggable && Math.abs(this.yAt(l.price) - y) < 7) ?? null; }
    private ptAt(x: number, y: number, snap: boolean): Pt {
        const t = this.timeAt(x);
        let p = this.priceAt(y);
        if (snap && this.magnet && this.bars.length) {
            const i = clamp(Math.round(this.iOf(x)), 0, this.bars.length - 1), b = this.bars[i];
            let best = 14;
            for (const v of [b.o, b.h, b.l, b.c]) { const d = Math.abs(this.yAt(v) - y); if (d < best) { best = d; p = v; } }
        }
        return { t, p };
    }

    // ── input ──────────────────────────────────────────────────────────────────
    private bind() {
        const c = this.canvas;
        c.addEventListener('wheel', (e) => {
            e.preventDefault();
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.offset -= e.deltaX / this.spacing; this.request(); return; }
            this.zoomAt(e.offsetX, Math.exp(-e.deltaY * 0.0015));
        }, { passive: false });
        c.addEventListener('pointerdown', (e) => {
            c.setPointerCapture(e.pointerId);
            const x = e.offsetX, y = e.offsetY;
            if (this.picking && x < this.w - AXIS_W) { const fn = this.picking; this.pick(null); fn(this.timeAt(x)); return; }
            if (this.pointers.size === 0 && x < this.w - AXIS_W) {
                // Finishing a two-click drawing.
                if (this.creating?.waiting) { this.finish(); return; }
                // Starting a drawing.
                if (this.tool) {
                    const a = this.ptAt(x, y, true), kind = this.tool;
                    const pts = ONE_POINT.includes(kind) ? [a] : kind === 'long' || kind === 'short' ? [a, { ...a }, { ...a }] : [a, { ...a }];
                    this.creating = { d: { id: uid(), kind, pts }, x, y, waiting: false };
                    this.request();
                    return;
                }
                // Paper order lines first, then drawings.
                const hit = this.lineNear(x, y);
                if (hit) { this.lineDrag = { id: hit.id }; c.style.cursor = 'ns-resize'; return; }
                const dh = this.hitDrawing(x, y);
                if (dh) {
                    this.select(dh.d.id);
                    this.edit = { id: dh.d.id, handle: dh.handle, start: this.ptAt(x, y, false), orig: dh.d.pts.map((p) => ({ ...p })) };
                    this.request();
                    return;
                }
                if (this.selected) { this.select(null); this.request(); }
            }
            this.pointers.set(e.pointerId, { x, y });
            if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), spacing: this.spacing }; this.drag = null; }
            else this.drag = { x, offset: this.offset };
        });
        c.addEventListener('pointermove', (e) => {
            const x = e.offsetX, y = e.offsetY;
            if (this.creating) { this.shape(this.creating.d, this.ptAt(x, y, true)); this.mouse = { x, y }; this.request(); return; }
            if (this.edit) { this.applyEdit(x, y); this.mouse = { x, y }; this.request(); return; }
            if (this.lineDrag) { this.onDrag(this.lineDrag.id, this.priceAt(y), false); this.mouse = { x, y }; this.request(); return; }
            if (!this.drag && !this.pinch && e.pointerType === 'mouse') {
                const dh = this.tool ? null : this.hitDrawing(x, y);
                c.style.cursor = this.tool ? 'crosshair' : this.lineNear(x, y) ? 'ns-resize' : dh ? (dh.handle === 'body' ? 'move' : 'pointer') : 'crosshair';
            }
            if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x, y });
            if (this.pinch && this.pointers.size === 2) {
                const [a, b] = [...this.pointers.values()];
                const f = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist;
                this.zoomAt((a.x + b.x) / 2, (this.pinch.spacing * f) / this.spacing);
                return;
            }
            if (this.drag) { this.offset = this.drag.offset + (x - this.drag.x) / this.spacing; c.style.cursor = 'grabbing'; }
            this.mouse = e.pointerType === 'mouse' || this.drag ? { x, y } : this.mouse;
            this.request();
        });
        const up = (e: PointerEvent) => {
            if (this.creating && !this.creating.waiting) {
                const moved = Math.hypot(e.offsetX - this.creating.x, e.offsetY - this.creating.y) > 6;
                if (ONE_POINT.includes(this.creating.d.kind) || moved) this.finish();
                else this.creating.waiting = true; // click, move, click
                return;
            }
            if (this.edit) { this.edit = null; this.drawingsChanged(this.drawings); return; }
            if (this.lineDrag) { this.onDrag(this.lineDrag.id, this.priceAt(e.offsetY), true); this.lineDrag = null; c.style.cursor = 'crosshair'; return; }
            this.pointers.delete(e.pointerId); if (this.pointers.size < 2) this.pinch = null; if (!this.pointers.size) { this.drag = null; c.style.cursor = 'crosshair'; }
        };
        c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
        c.addEventListener('pointerleave', () => { if (!this.creating) { this.mouse = null; this.request(); } });
        c.addEventListener('dblclick', () => { if (this.tool || this.selected) return; this.spacing = 9; this.offset = -4; this.request(); });
    }
    private zoomAt(x: number, factor: number) {
        const before = this.iOf(x);
        this.spacing = clamp(this.spacing * factor, 1.5, 60);
        const after = this.iOf(x);
        this.offset += after - before;
        this.request();
    }

    // ── drawing tools ──────────────────────────────────────────────────────────
    /** While creating: the second point follows the pointer. */
    private shape(d: Drawing, b: Pt) {
        if (ONE_POINT.includes(d.kind)) { d.pts[0] = b; return; }
        if (d.kind === 'long' || d.kind === 'short') {
            const e = d.pts[0].p, long = d.kind === 'long';
            let target = b.p;
            if ((long && target <= e) || (!long && target >= e)) target = e + (long ? 1 : -1) * Math.abs(target - e || e * 0.004);
            const to = Math.max(b.t, d.pts[0].t + this.tf * 10);
            d.pts[1] = { t: to, p: target };
            d.pts[2] = { t: to, p: e - (target - e) / 2 };
            return;
        }
        d.pts[1] = b;
    }
    private finish() {
        const c = this.creating;
        if (!c) return;
        this.drawings.push(c.d);
        this.creating = null;
        this.select(c.d.id);
        this.tool = null; this.toolChanged(null);
        this.drawingsChanged(this.drawings);
        this.request();
    }
    private applyEdit(x: number, y: number) {
        const e = this.edit!, d = this.drawings.find((z) => z.id === e.id);
        if (!d) return;
        if (e.handle === 'body') {
            const now = this.ptAt(x, y, false), dt = now.t - e.start.t, dp = now.p - e.start.p;
            d.pts = e.orig.map((p) => ({ t: p.t + dt, p: p.p + dp }));
            if (d.kind === 'hline' || d.kind === 'alert') d.pts[0].t = e.orig[0].t;
            return;
        }
        const p = this.ptAt(x, y, true), i = e.handle;
        if (d.kind === 'long' || d.kind === 'short') {
            if (i === 0) { d.pts[0] = { t: Math.min(p.t, d.pts[1].t - this.tf), p: p.p }; return; }
            d.pts[i] = { t: Math.max(p.t, d.pts[0].t + this.tf), p: p.p };
            d.pts[i === 1 ? 2 : 1].t = d.pts[i].t;
            return;
        }
        d.pts[i] = p;
    }
    private hitDrawing(x: number, y: number): { d: Drawing; handle: number | 'body' } | null {
        const order = [...this.drawings].sort((a, b) => (a.id === this.selected ? 1 : 0) - (b.id === this.selected ? 1 : 0)).reverse();
        for (const d of order) {
            const P = d.pts.map((p) => ({ x: this.xOfTime(p.t), y: this.yAt(p.p) }));
            if (d.kind !== 'hline' && d.kind !== 'alert') for (let i = 0; i < P.length; i++) if (Math.hypot(P[i].x - x, P[i].y - y) < 9) return { d, handle: i };
            const pw = this.w - AXIS_W;
            switch (d.kind) {
                case 'hline': case 'alert': if (Math.abs(P[0].y - y) < 6 && x < pw) return { d, handle: 0 }; break;
                case 'trend': if (segDist(x, y, P[0], P[1]) < 6) return { d, handle: 'body' }; break;
                case 'ray': if (segDist(x, y, P[0], extend(P[0], P[1], pw)) < 6) return { d, handle: 'body' }; break;
                default: {
                    const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
                    if (d.kind === 'fib') xs[1] = Math.max(xs[1], pw);
                    if (x > Math.min(...xs) - 4 && x < Math.max(...xs) + 4 && y > Math.min(...ys) - 4 && y < Math.max(...ys) + 4) return { d, handle: 'body' };
                }
            }
        }
        return null;
    }

    // ── indicators ─────────────────────────────────────────────────────────────
    private memo<T>(key: string, make: () => T): T {
        if (!this.cache.has(key)) this.cache.set(key, make());
        return this.cache.get(key) as T;
    }
    private ema(src: number[], n: number) {
        const k = 2 / (n + 1), out: (number | null)[] = [];
        let e: number | null = null;
        src.forEach((v, i) => { e = e === null ? v : v * k + e * (1 - k); out.push(i >= n - 1 ? e : null); });
        return out;
    }
    private series(i: 'ema9' | 'ema21' | 'ema50' | 'ema200' | 'vwap'): (number | null)[] {
        return this.memo(i, () => {
            if (i !== 'vwap') return this.ema(this.bars.map((b) => b.c), +i.slice(3));
            const out: (number | null)[] = []; let pv = 0, vol = 0, day = -1;
            for (const b of this.bars) {
                const d = Math.floor(b.t / 86_400_000);
                if (d !== day) { day = d; pv = 0; vol = 0; }
                const v = b.v || 1; pv += ((b.h + b.l + b.c) / 3) * v; vol += v;
                out.push(vol ? pv / vol : null);
            }
            return out;
        });
    }
    private bands() {
        return this.memo('bb', () => {
            const n = 20, mid: (number | null)[] = [], up: (number | null)[] = [], dn: (number | null)[] = [];
            for (let i = 0; i < this.bars.length; i++) {
                if (i < n - 1) { mid.push(null); up.push(null); dn.push(null); continue; }
                let s = 0; for (let j = i - n + 1; j <= i; j++) s += this.bars[j].c;
                const m = s / n; let q = 0; for (let j = i - n + 1; j <= i; j++) q += (this.bars[j].c - m) ** 2;
                const sd = Math.sqrt(q / n); mid.push(m); up.push(m + 2 * sd); dn.push(m - 2 * sd);
            }
            return { mid, up, dn };
        });
    }
    private rsi() {
        return this.memo('rsi', () => {
            const n = 14, out: (number | null)[] = [null];
            let g = 0, l = 0;
            for (let i = 1; i < this.bars.length; i++) {
                const ch = this.bars[i].c - this.bars[i - 1].c, up = Math.max(0, ch), dn = Math.max(0, -ch);
                if (i <= n) { g += up / n; l += dn / n; out.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : null); continue; }
                g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
                out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l));
            }
            return out;
        });
    }
    private macd() {
        return this.memo('macd', () => {
            const c = this.bars.map((b) => b.c), f = this.ema(c, 12), s = this.ema(c, 26);
            const line = c.map((_, i) => (f[i] !== null && s[i] !== null ? f[i]! - s[i]! : null));
            const start = line.findIndex((v) => v !== null);
            const sig: (number | null)[] = line.map(() => null);
            if (start >= 0) { const e = this.ema(line.slice(start) as number[], 9); e.forEach((v, i) => (sig[start + i] = v)); }
            return { line, sig, hist: line.map((v, i) => (v !== null && sig[i] !== null ? v - sig[i]! : null)) };
        });
    }
    private display(): Bar[] {
        if (this.type !== 'heikin') return this.bars;
        return this.memo('ha', () => {
            const out: Bar[] = [];
            for (const b of this.bars) {
                const p = out[out.length - 1], c = (b.o + b.h + b.l + b.c) / 4, o = p ? (p.o + p.c) / 2 : (b.o + b.c) / 2;
                out.push({ t: b.t, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), v: b.v });
            }
            return out;
        });
    }

    // ── drawing ────────────────────────────────────────────────────────────────
    private draw() {
        const { ctx, theme: T } = this, W = this.w, H = this.h, pw = W - AXIS_W;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
        ctx.font = `11px ${T.font}`;
        if (!this.bars.length) { this.legend(null, null); return; }

        const panes = PANES.filter((p) => this.on.has(p));
        const plotH = H - AXIS_H, paneH = panes.length ? clamp(plotH * (panes.length > 1 ? 0.15 : 0.18), 48, 130) : 0;
        const ph = plotH - panes.length * paneH; // main pane height
        const shown = this.display();

        const maxOff = this.bars.length - 5, minOff = -(pw / this.spacing) + 5;
        this.offset = clamp(this.offset, minOff, maxOff);
        const first = Math.max(0, Math.floor(this.iOf(0))), last = Math.min(this.bars.length - 1, Math.ceil(this.iOf(pw)));

        // Price range of what's visible (plus position levels and order lines).
        let lo = Infinity, hi = -Infinity;
        for (let i = first; i <= last; i++) { lo = Math.min(lo, shown[i].l); hi = Math.max(hi, shown[i].h); }
        if (this.on.has('bb')) { const b = this.bands(); for (let i = first; i <= last; i++) if (b.up[i] !== null) { hi = Math.max(hi, b.up[i]!); lo = Math.min(lo, b.dn[i]!); } }
        if (this.position) {
            const x1 = this.xOfTime(this.position.from), x2 = this.xOfTime(this.position.to);
            if (x2 > 0 && x1 < pw) { lo = Math.min(lo, this.position.stop, this.position.target); hi = Math.max(hi, this.position.stop, this.position.target); }
        }
        for (const l of this.lines) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
        if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
        const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
        lo -= pad; hi += pad;
        const volH = ph * 0.16, span = ph - TOP - volH * 0.6;
        const Y = (p: number) => TOP + ((hi - p) / (hi - lo)) * span;
        this.scale = { lo, hi, top: TOP, span };

        // Grid + price axis.
        const step = niceStep((hi - lo) / Math.max(3, Math.floor(ph / 70)));
        const dec = decimals(step);
        ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.fillStyle = T.text; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
            const y = Math.round(Y(p)) + 0.5;
            if (y > ph - 6) continue;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
            ctx.fillText(fmt(p, dec), pw + 8, y);
        }

        // Time axis + vertical grid (through every pane).
        const labelEvery = Math.max(1, Math.ceil(90 / this.spacing));
        const tStep = niceTime(labelEvery * this.tf);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        let lastX = -1e9;
        for (let i = first; i <= last; i++) {
            const t = this.bars[i].t;
            if (t % tStep !== 0 && !(i > 0 && Math.floor(t / tStep) !== Math.floor(this.bars[i - 1].t / tStep))) continue;
            const x = Math.round(this.xOf(i)) + 0.5;
            if (x - lastX < 70) continue;
            lastX = x;
            ctx.strokeStyle = T.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plotH); ctx.stroke();
            ctx.fillStyle = T.text; ctx.fillText(timeLabel(t, tStep), x, plotH + AXIS_H / 2);
        }

        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();

        if (this.position) this.drawPosition(Y, this.position);

        // Volume.
        let vmax = 0;
        for (let i = first; i <= last; i++) vmax = Math.max(vmax, this.bars[i].v ?? 0);
        const bw = Math.max(1, this.spacing * 0.7);
        if (vmax > 0) for (let i = first; i <= last; i++) {
            const b = this.bars[i], vh = ((b.v ?? 0) / vmax) * volH;
            ctx.fillStyle = (b.c >= b.o ? T.up : T.down) + '40';
            ctx.fillRect(this.xOf(i) - bw / 2, ph - vh, bw, vh);
        }

        // Bollinger band fill (behind price).
        if (this.on.has('bb')) {
            const b = this.bands(), a = Math.max(0, first - 1), z = Math.min(this.bars.length - 1, last + 1);
            ctx.beginPath(); let started = false;
            for (let i = a; i <= z; i++) if (b.up[i] !== null) { const x = this.xOf(i), y = Y(b.up[i]!); if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; } }
            for (let i = z; i >= a; i--) if (b.dn[i] !== null) ctx.lineTo(this.xOf(i), Y(b.dn[i]!));
            ctx.fillStyle = 'rgba(127,140,157,0.07)'; ctx.fill();
            this.polyline(b.up, first, last, Y, IND_COLORS.bb, 1);
            this.polyline(b.dn, first, last, Y, IND_COLORS.bb, 1);
            this.polyline(b.mid, first, last, Y, 'rgba(127,140,157,0.6)', 1, [3, 3]);
        }

        // Price.
        if (this.type === 'line' || this.type === 'area') {
            const col = T.accent;
            if (this.type === 'area') {
                const g = ctx.createLinearGradient(0, 0, 0, ph);
                g.addColorStop(0, col + '55'); g.addColorStop(1, col + '00');
                ctx.beginPath(); ctx.moveTo(this.xOf(first), ph);
                for (let i = first; i <= last; i++) ctx.lineTo(this.xOf(i), Y(this.bars[i].c));
                ctx.lineTo(this.xOf(last), ph); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
            }
            this.polyline(this.bars.map((b) => b.c), first, last, Y, col, 2);
        } else for (let i = first; i <= last; i++) {
            const b = shown[i], x = this.xOf(i), col = b.c >= b.o ? T.up : T.down;
            ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
            const cx = Math.round(x) + 0.5;
            ctx.beginPath(); ctx.moveTo(cx, Y(b.h)); ctx.lineTo(cx, Y(b.l)); ctx.stroke();
            const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
            if (bw > 2) ctx.fillRect(Math.round(x - bw / 2), Math.round(y1), Math.max(1, Math.round(bw)), Math.max(1, Math.round(y2 - y1)));
        }

        // Overlay indicators.
        for (const ind of ['ema9', 'ema21', 'ema50', 'ema200', 'vwap'] as const) if (this.on.has(ind)) this.polyline(this.series(ind), first, last, Y, IND_COLORS[ind], 1.5);

        // Entry → exit path.
        if (this.path) {
            ctx.strokeStyle = this.path.color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
            ctx.beginPath(); ctx.moveTo(this.xOfTime(this.path.t1), Y(this.path.p1)); ctx.lineTo(this.xOfTime(this.path.t2), Y(this.path.p2)); ctx.stroke();
            ctx.setLineDash([]);
        }

        // Trade markers.
        for (const m of this.markers) {
            const x = this.xOfTime(m.t), y = Y(m.price), buy = m.side === 'buy';
            if (x < -20 || x > pw + 20) continue;
            const mc = m.color ?? (buy ? T.up : T.down);
            ctx.fillStyle = mc;
            ctx.beginPath();
            if (buy) { ctx.moveTo(x, y + 2); ctx.lineTo(x - 7, y + 14); ctx.lineTo(x + 7, y + 14); }
            else { ctx.moveTo(x, y - 2); ctx.lineTo(x - 7, y - 14); ctx.lineTo(x + 7, y - 14); }
            ctx.fill();
            ctx.font = `600 11px ${T.font}`; ctx.textAlign = 'center'; ctx.textBaseline = buy ? 'top' : 'bottom';
            const tw = ctx.measureText(m.label).width + 10, ty = buy ? y + 17 : y - 17;
            ctx.fillStyle = mc;
            roundRect(ctx, x - tw / 2, buy ? ty : ty - 16, tw, 16, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(m.label, x, buy ? ty + 2.5 : ty - 2.5);
            ctx.font = `11px ${T.font}`;
        }

        // User drawings.
        const all = this.creating ? [...this.drawings, this.creating.d] : this.drawings;
        for (const d of all) this.drawDrawing(d, Y, pw, dec, d.id === this.selected || d === this.creating?.d);

        // Price lines (paper orders).
        for (const l of this.lines) {
            const y = Math.round(Y(l.price)) + 0.5;
            ctx.strokeStyle = l.color; ctx.lineWidth = 1.2; ctx.setLineDash(l.dashed ? [6, 4] : []);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
            ctx.font = `600 11px ${T.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            const text = l.draggable ? `${l.label}  ⇅` : l.label, tw = ctx.measureText(text).width + 12;
            ctx.fillStyle = l.color; roundRect(ctx, pw - tw - 8, y - 9, tw, 18, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(text, pw - tw - 2, y);
            ctx.font = `11px ${T.font}`;
        }
        ctx.restore();
        for (const l of this.lines) { const y = Y(l.price); if (y > 0 && y < ph) this.tag(pw, y, fmt(l.price, dec), l.color); }
        for (const d of all) if (d.kind === 'hline' || d.kind === 'alert') { const y = Y(d.pts[0].p); if (y > 0 && y < ph) this.tag(pw, y, fmt(d.pts[0].p, dec), d.kind === 'alert' ? ALERT_COL : d.color ?? T.accent); }

        // Last price line + tag + countdown to candle close.
        const lastBar = this.bars[this.bars.length - 1];
        const ly = Y(lastBar.c), lcol = lastBar.c >= lastBar.o ? T.up : T.down;
        if (this.showLast && ly > 0 && ly < ph) {
            ctx.strokeStyle = lcol; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(ly) + 0.5); ctx.lineTo(pw, Math.round(ly) + 0.5); ctx.stroke(); ctx.setLineDash([]);
            const left = lastBar.t + this.tf - Date.now();
            this.tag(pw, ly, fmt(lastBar.c, dec), lcol, left > 0 && left <= this.tf ? countdown(left) : undefined);
        }

        // Lower panes.
        panes.forEach((p, k) => this.drawPane(p, ph + k * paneH, paneH, first, last, pw));

        // Axis borders.
        ctx.strokeStyle = T.axis; ctx.beginPath(); ctx.moveTo(pw + 0.5, 0); ctx.lineTo(pw + 0.5, plotH); ctx.moveTo(0, plotH + 0.5); ctx.lineTo(W, plotH + 0.5);
        panes.forEach((_, k) => { const y = Math.round(ph + k * paneH) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); });
        ctx.stroke();

        // Crosshair.
        let hovered: Bar | null = null, prev: Bar | null = null;
        if (this.mouse && this.mouse.x < pw && this.mouse.y < plotH) {
            const i = clamp(Math.round(this.iOf(this.mouse.x)), 0, this.bars.length - 1);
            hovered = this.bars[i]; prev = this.bars[i - 1] ?? null;
            const x = Math.round(this.xOf(i)) + 0.5, y = Math.round(this.mouse.y) + 0.5;
            ctx.strokeStyle = T.cross; ctx.setLineDash([4, 4]);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plotH); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
            if (y < ph) this.tag(pw, y, fmt(this.priceAt(y), dec), '#2a3347');
            const tl = new Date(hovered.t).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
            ctx.font = `11px ${T.font}`;
            const tw = ctx.measureText(tl).width + 14;
            ctx.fillStyle = '#2a3347'; roundRect(ctx, x - tw / 2, plotH + 3, tw, AXIS_H - 6, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tl, x, plotH + AXIS_H / 2);
        }
        if (!hovered) { hovered = lastBar; prev = this.bars[this.bars.length - 2] ?? null; }
        this.legend(hovered, prev);
    }

    private polyline(s: (number | null)[], first: number, last: number, Y: (p: number) => number, color: string, width: number, dash: number[] = []) {
        const { ctx } = this;
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
        let started = false;
        for (let i = Math.max(0, first - 1); i <= Math.min(s.length - 1, last + 1); i++) {
            const v = s[i]; if (v === null || v === undefined) { started = false; continue; }
            const x = this.xOf(i), y = Y(v);
            if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
        }
        ctx.stroke(); ctx.setLineDash([]);
    }

    private drawPane(kind: Indicator, top: number, height: number, first: number, last: number, pw: number) {
        const { ctx, theme: T } = this, pad = 8;
        let lo: number, hi: number, label: string;
        const idx = this.mouse && this.mouse.x < pw ? clamp(Math.round(this.iOf(this.mouse.x)), 0, this.bars.length - 1) : this.bars.length - 1;
        if (kind === 'rsi') {
            lo = 0; hi = 100;
            const v = this.rsi()[idx];
            label = `RSI 14  ${v === null ? '—' : v.toFixed(1)}`;
        } else {
            const m = this.macd(); lo = Infinity; hi = -Infinity;
            for (let i = first; i <= last; i++) for (const v of [m.line[i], m.sig[i], m.hist[i]]) if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
            if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
            const a = Math.max(Math.abs(lo), Math.abs(hi)) || 1; lo = -a; hi = a;
            const d = decimals(a / 4);
            label = `MACD 12 26 9  ${m.line[idx] === null ? '—' : fmt(m.line[idx]!, d)}  ${m.sig[idx] === null ? '' : fmt(m.sig[idx]!, d)}`;
        }
        const Y = (v: number) => top + pad + ((hi - v) / (hi - lo)) * (height - pad * 2);
        ctx.save(); ctx.beginPath(); ctx.rect(0, top, pw, height); ctx.clip();
        if (kind === 'rsi') {
            ctx.fillStyle = 'rgba(126,87,194,0.08)'; ctx.fillRect(0, Y(70), pw, Y(30) - Y(70));
            ctx.strokeStyle = T.grid; ctx.setLineDash([4, 4]); ctx.beginPath();
            for (const g of [70, 30]) { ctx.moveTo(0, Math.round(Y(g)) + 0.5); ctx.lineTo(pw, Math.round(Y(g)) + 0.5); }
            ctx.stroke(); ctx.setLineDash([]);
            this.polyline(this.rsi(), first, last, Y, '#7e57c2', 1.5);
        } else {
            const m = this.macd(), bw = Math.max(1, this.spacing * 0.6);
            for (let i = first; i <= last; i++) {
                const v = m.hist[i]; if (v === null) continue;
                ctx.fillStyle = (v >= 0 ? T.up : T.down) + '99';
                const y0 = Y(0), y1 = Y(v); ctx.fillRect(this.xOf(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
            }
            this.polyline(m.line, first, last, Y, '#2962ff', 1.5);
            this.polyline(m.sig, first, last, Y, '#ff9800', 1.5);
        }
        ctx.restore();
        ctx.font = `11px ${T.font}`; ctx.fillStyle = T.text; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(label, 8, top + 6);
        ctx.textBaseline = 'middle';
        if (kind === 'rsi') for (const g of [70, 30]) ctx.fillText(String(g), pw + 8, Y(g));
    }

    private drawDrawing(d: Drawing, Y: (p: number) => number, pw: number, dec: number, sel: boolean) {
        const { ctx, theme: T } = this, col = d.color ?? T.accent;
        const P = d.pts.map((p) => ({ x: this.xOfTime(p.t), y: Y(p.p) }));
        ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.setLineDash([]);
        const label = (text: string, x: number, y: number, bg: string, align: CanvasTextAlign = 'left') => {
            ctx.font = `600 11px ${T.font}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
            const tw = ctx.measureText(text).width + 12, lx = align === 'center' ? x - tw / 2 : x;
            ctx.fillStyle = bg; roundRect(ctx, lx, y - 9, tw, 18, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(text, lx + 6, y);
            ctx.font = `11px ${T.font}`;
        };
        switch (d.kind) {
            case 'trend': case 'ray': {
                const end = d.kind === 'ray' ? extend(P[0], P[1], pw) : P[1];
                ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(end.x, end.y); ctx.stroke();
                break;
            }
            case 'hline': case 'alert': {
                const c = d.kind === 'alert' ? ALERT_COL : col, y = Math.round(P[0].y) + 0.5;
                ctx.strokeStyle = c; ctx.setLineDash(d.kind === 'alert' ? [6, 4] : []);
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
                if (d.kind === 'alert') label('🔔 Alert', 8, y, c);
                if (sel) this.handle(Math.min(pw - 30, Math.max(20, this.mouse?.x ?? pw / 2)), y, c);
                return;
            }
            case 'rect': {
                const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y), w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
                ctx.fillStyle = col + '22'; ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
                break;
            }
            case 'fib': {
                const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x, pw);
                const a = d.pts[0].p, b = d.pts[1].p;
                FIB.forEach((lv, k) => {
                    const price = b + (a - b) * lv, y = Math.round(Y(price)) + 0.5;
                    if (k < FIB.length - 1) { const yn = Y(b + (a - b) * FIB[k + 1]); ctx.fillStyle = FIB_COL[k + 1] + '14'; ctx.fillRect(x1, Math.min(y, yn), x2 - x1, Math.abs(yn - y)); }
                    ctx.strokeStyle = FIB_COL[k]; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
                    ctx.fillStyle = FIB_COL[k]; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
                    ctx.fillText(`${lv} (${fmt(price, dec)})`, x1 - 4 > 60 ? x1 - 4 : x1 + 110, y - 1);
                });
                ctx.strokeStyle = col; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke(); ctx.setLineDash([]);
                break;
            }
            case 'measure': {
                const [a, b] = d.pts, up = b.p >= a.p, c = up ? T.up : T.down;
                const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y), w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
                ctx.fillStyle = c + '26'; ctx.fillRect(x, y, w, h);
                ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke();
                const ch = b.p - a.p, nBars = Math.round((b.t - a.t) / this.tf);
                label(`${ch >= 0 ? '+' : ''}${fmt(ch, dec)} (${((ch / a.p) * 100).toFixed(2)}%) · ${nBars} bars · ${dur(Math.abs(b.t - a.t))}`, x + w / 2, up ? y - 14 : y + h + 14, c, 'center');
                break;
            }
            case 'long': case 'short':
                this.drawPosition(Y, { from: d.pts[0].t, to: d.pts[1].t, entry: d.pts[0].p, target: d.pts[1].p, stop: d.pts[2].p, long: d.kind === 'long' });
                break;
        }
        if (sel) for (const p of P) this.handle(p.x, p.y, col);
    }
    private handle(x: number, y: number, col: string) {
        const { ctx } = this;
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke();
    }

    private tag(pw: number, y: number, text: string, color: string, sub?: string) {
        const { ctx } = this, h = sub ? 32 : 20;
        ctx.fillStyle = color; roundRect(ctx, pw + 1, y - 10, AXIS_W - 3, h, 3); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, pw + 7, y);
        if (sub) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillText(sub, pw + 7, y + 13); }
    }

    private drawPosition(Y: (p: number) => number, p: Position) {
        const { ctx, theme: T } = this;
        const x1 = this.xOfTime(p.from), x2 = Math.max(x1 + 40, this.xOfTime(p.to));
        const ye = Y(p.entry), yt = Y(p.target), ys = Y(p.stop);
        ctx.fillStyle = T.up + '2e'; ctx.fillRect(x1, Math.min(ye, yt), x2 - x1, Math.abs(yt - ye));
        ctx.fillStyle = T.down + '2e'; ctx.fillRect(x1, Math.min(ye, ys), x2 - x1, Math.abs(ys - ye));
        ctx.strokeStyle = T.text; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, ye); ctx.lineTo(x2, ye); ctx.stroke();
        const pct = (a: number) => `${(((a - p.entry) / p.entry) * 100 * (p.long ? 1 : -1)).toFixed(2)}%`;
        const rr = Math.abs(p.target - p.entry) / Math.abs(p.entry - p.stop);
        ctx.font = `600 11px ${T.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        const lbl = (text: string, y: number, col: string) => {
            const tw = ctx.measureText(text).width + 12;
            ctx.fillStyle = col; roundRect(ctx, x1 + 6, y - 9, tw, 18, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(text, x1 + 12, y);
        };
        lbl(`Target ${pct(p.target).replace(/^(?!-)/, '+')}`, yt + (yt < ye ? 12 : -12), T.up);
        lbl(`Stop ${pct(p.stop)}`, ys + (ys > ye ? -12 : 12), T.down);
        const top = Math.min(yt, ys);
        lbl(`${p.long ? 'LONG' : 'SHORT'} · R:R ${Number.isFinite(rr) ? rr.toFixed(2) : '—'}`, top - 13, '#2a3347');
        ctx.font = `11px ${T.font}`;
    }
}

// ── helpers ────────────────────────────────────────────────────────────────────
function clamp(v: number, a: number, b: number) { return Math.min(b, Math.max(a, v)); }
function uid() { return Math.random().toString(36).slice(2, 10); }
function niceStep(raw: number) { const p = 10 ** Math.floor(Math.log10(raw)), n = raw / p; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p; }
function decimals(step: number) { return step >= 1 ? (step >= 10 ? 0 : 2) : Math.min(8, Math.ceil(-Math.log10(step)) + 1); }
function fmt(v: number, d: number) { return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
function countdown(ms: number) {
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60, two = (n: number) => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(r)}` : `${two(m)}:${two(r)}`;
}
function dur(ms: number) {
    const m = Math.round(ms / 60e3);
    if (m < 60) return `${m}m`;
    if (m < 1440) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
    return `${Math.floor(m / 1440)}d${Math.round((m % 1440) / 60) ? ` ${Math.round((m % 1440) / 60)}h` : ''}`;
}
function segDist(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) {
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? clamp(((x - a.x) * dx + (y - a.y) * dy) / l, 0, 1) : 0;
    return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}
function extend(a: { x: number; y: number }, b: { x: number; y: number }, pw: number) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dx) < 1e-6) return { x: b.x, y: dy > 0 ? 1e5 : -1e5 };
    const k = ((dx > 0 ? pw + 50 : -50) - a.x) / dx;
    return k > 1 ? { x: a.x + dx * k, y: a.y + dy * k } : b;
}
const TIME_STEPS = [60e3, 300e3, 900e3, 1800e3, 3600e3, 7200e3, 14400e3, 21600e3, 43200e3, 86400e3, 7 * 86400e3, 30 * 86400e3];
function niceTime(ms: number) { return TIME_STEPS.find((s) => s >= ms) ?? 30 * 86400e3; }
function timeLabel(t: number, step: number) {
    const d = new Date(t);
    if (step >= 86400e3 || (d.getHours() === 0 && d.getMinutes() === 0)) return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
