// AXON's canvas chart engine. Ported from the LEDGR Charts engine (ledgr-charts/app/chart/LedgrChart.ts)
// and extended: OHLC bars, externally supplied studies (overlays, fills, lower panes) so every indicator is
// computed with @axon/core Decimal math, volume profile, liquidation marks, a parallel channel tool and a
// position calculator hook. Numbers in this file are pixel/plot coordinates only.

export interface CBar { t: number; o: number; h: number; l: number; c: number; v: number }
export interface Theme { bg: string; grid: string; text: string; axis: string; up: string; down: string; cross: string; accent: string; font: string }
export type ChartType = 'candles' | 'ohlc' | 'heikin' | 'line' | 'area';
export interface PriceLine { id: string; price: number; color: string; label: string; dashed?: boolean }
export type DrawKind = 'trend' | 'hline' | 'fib' | 'channel' | 'rect' | 'long' | 'short' | 'measure';
export interface Pt { t: number; p: number }
export interface Drawing { id: string; kind: DrawKind; pts: Pt[]; color?: string }

export type Line = (number | null)[];
export interface OverlaySpec { id: string; label: string; color: string; values: Line; width?: number; dash?: number[]; /** Plot value i at bar i+shift. */ shift?: number }
export interface FillSpec { a: Line; b: Line; shift?: number; colorAbove: string; colorBelow: string }
export interface PaneSpec { id: string; label: string; lines: { values: Line; color: string; name?: string }[]; hist?: Line; fixed?: [number, number]; guides?: number[]; symmetric?: boolean; note?: string }
export interface Studies { overlays: OverlaySpec[]; fills: FillSpec[]; panes: PaneSpec[]; /** Replacement candles (Heikin-Ashi), aligned to the data. */ display: CBar[] | null }
export interface ProfileRow { price: number; volume: number; buy: number }
export interface LiqMark { price: number; usd: number; side: 'long' | 'short' }
export interface PositionCalc { entry: number; stop: number; target: number; long: boolean }

const AXIS_W = 78, AXIS_H = 20, TOP = 6;
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COL = ['#6B7689', '#FF1744', '#FF9F1C', '#FFD23F', '#00E676', '#4DA3FF', '#6B7689'];
const ONE_POINT: DrawKind[] = ['hline'];
const THREE_POINT: DrawKind[] = ['long', 'short', 'channel'];
const EMPTY: Studies = { overlays: [], fills: [], panes: [], display: null };

type Edit = { id: string; handle: number | 'body'; start: Pt; orig: Pt[] };
type XY = { x: number; y: number };

export class AxonChart {
    private canvas = document.createElement('canvas');
    private ctx = this.canvas.getContext('2d')!;
    private bars: CBar[] = [];
    private tf = 60_000;
    private spacing = 8;
    private offset = -4;
    private mouse: XY | null = null;
    private type: ChartType = 'candles';
    private studies: Studies = EMPTY;
    private lines: PriceLine[] = [];
    private profile: { rows: ProfileRow[]; poc: number | null } | null = null;
    private liqs: LiqMark[] = [];
    private scale = { lo: 0, hi: 1, top: TOP, span: 1 };
    private raf = 0;
    private dpr = 1;
    private w = 0;
    private h = 0;
    private pointers = new Map<number, XY>();
    private pinch: { dist: number; spacing: number } | null = null;
    private drag: { x: number; offset: number } | null = null;
    private ro: ResizeObserver;
    private clock: number;
    private range = { first: -1, last: -1 };
    private message: string | null = null;
    // drawings
    private drawings: Drawing[] = [];
    private tool: DrawKind | null = null;
    private creating: { d: Drawing; x: number; y: number; waiting: boolean } | null = null;
    private edit: Edit | null = null;
    private selected: string | null = null;
    private magnet = true;
    // callbacks
    private legend: (b: CBar | null, prev: CBar | null, index: number) => void = () => {};
    private drawingsChanged: (d: Drawing[]) => void = () => {};
    private toolChanged: (t: DrawKind | null) => void = () => {};
    private selectChanged: (d: Drawing | null) => void = () => {};
    private visibleChanged: (first: number, last: number) => void = () => {};
    private calcInfo: (p: PositionCalc) => string[] = () => [];

    constructor(private host: HTMLElement, private theme: Theme) {
        host.append(this.canvas);
        Object.assign(this.canvas.style, { width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'crosshair' });
        this.ro = new ResizeObserver(() => this.resize());
        this.ro.observe(host);
        this.resize();
        this.bind();
        // Redraw once a second so the bar-close countdown ticks.
        this.clock = window.setInterval(() => { if (this.bars.length) this.request(); }, 1000);
    }
    destroy() { this.ro.disconnect(); clearInterval(this.clock); cancelAnimationFrame(this.raf); this.canvas.remove(); }

    onLegend(fn: (b: CBar | null, prev: CBar | null, index: number) => void) { this.legend = fn; }
    onVisibleRange(fn: (first: number, last: number) => void) { this.visibleChanged = fn; }
    /** Extra lines for the long/short calculator label (sizing is done by the caller in Decimal). */
    setCalcInfo(fn: (p: PositionCalc) => string[]) { this.calcInfo = fn; }
    /** Shown centred when there are no bars (loading / disconnected / error). */
    setMessage(m: string | null) { this.message = m; this.request(); }
    setTheme(t: Theme) { this.theme = t; this.request(); }

    setData(bars: CBar[], tfMs: number, keepView = false) {
        this.bars = bars;
        this.tf = tfMs;
        this.studies = EMPTY; this.profile = null;
        if (!keepView) { this.offset = -4; this.spacing = 8; }
        this.range = { first: -1, last: -1 };
        this.request();
    }
    /** A live bar: replaces the last one with the same time, or appends. Returns false for an out-of-order bar. */
    update(bar: CBar): boolean {
        const last = this.bars[this.bars.length - 1];
        if (last && last.t === bar.t) this.bars[this.bars.length - 1] = bar;
        else if (!last || bar.t > last.t) { this.bars.push(bar); if (this.offset > 0) this.offset++; }
        else return false;
        this.request();
        return true;
    }
    size() { return this.bars.length; }
    setStudies(s: Studies) { this.studies = s; this.request(); }
    setType(t: ChartType) { this.type = t; this.request(); }
    setLines(l: PriceLine[]) { this.lines = l; this.request(); }
    setProfile(p: { rows: ProfileRow[]; poc: number | null } | null) { this.profile = p; this.request(); }
    setLiquidations(l: LiqMark[]) { this.liqs = l; this.request(); }
    visible() { return this.range; }

    // drawings API
    setTool(t: DrawKind | null) { this.tool = t; this.creating = null; this.toolChanged(t); this.request(); }
    onToolChange(fn: (t: DrawKind | null) => void) { this.toolChanged = fn; }
    setDrawings(d: Drawing[]) { this.drawings = d.map((x) => ({ ...x, pts: x.pts.map((p) => ({ ...p })) })); this.select(null); this.request(); }
    onDrawingsChange(fn: (d: Drawing[]) => void) { this.drawingsChanged = fn; }
    onSelect(fn: (d: Drawing | null) => void) { this.selectChanged = fn; }
    setMagnet(on: boolean) { this.magnet = on; }
    deleteSelected() {
        if (!this.selected) return false;
        this.drawings = this.drawings.filter((d) => d.id !== this.selected);
        this.select(null); this.drawingsChanged(this.drawings); this.request();
        return true;
    }
    clearDrawings() { this.drawings = []; this.select(null); this.drawingsChanged(this.drawings); this.request(); }
    cancel() { if (this.creating || this.tool) { this.setTool(null); return true; } if (this.selected) { this.select(null); this.request(); return true; } return false; }
    private select(id: string | null) { if (this.selected !== id) { this.selected = id; this.selectChanged(id ? this.drawings.find((d) => d.id === id) ?? null : null); } }
    resetView() { this.spacing = 8; this.offset = -4; this.request(); }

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
        const n = this.bars.length;
        if (!n) return 0;
        if (t > this.bars[n - 1].t) return this.xOf(n - 1) + ((t - this.bars[n - 1].t) / this.tf) * this.spacing;
        if (t < this.bars[0].t) return this.xOf(0) - ((this.bars[0].t - t) / this.tf) * this.spacing;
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
    private ptAt(x: number, y: number, snap: boolean): Pt {
        const t = this.timeAt(x);
        let p = this.priceAt(y);
        if (snap && this.magnet && this.bars.length) {
            const i = clamp(Math.round(this.iOf(x)), 0, this.bars.length - 1), b = this.bars[i];
            let best = 12;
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
            try { c.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
            const x = e.offsetX, y = e.offsetY;
            if (this.pointers.size === 0 && x < this.w - AXIS_W && this.bars.length) {
                if (this.creating?.waiting) { this.finish(); return; }
                if (this.tool) {
                    const a = this.ptAt(x, y, true), kind = this.tool;
                    const pts = ONE_POINT.includes(kind) ? [a] : THREE_POINT.includes(kind) ? [a, { ...a }, { ...a }] : [a, { ...a }];
                    this.creating = { d: { id: uid(), kind, pts }, x, y, waiting: false };
                    this.request();
                    return;
                }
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
            if (!this.drag && !this.pinch && e.pointerType === 'mouse') {
                const dh = this.tool ? null : this.hitDrawing(x, y);
                c.style.cursor = this.tool ? 'crosshair' : dh ? (dh.handle === 'body' ? 'move' : 'pointer') : 'crosshair';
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
            if (this.edit) { this.edit = null; this.drawingsChanged(this.drawings); this.selectChanged(this.drawings.find((d) => d.id === this.selected) ?? null); return; }
            this.pointers.delete(e.pointerId); if (this.pointers.size < 2) this.pinch = null; if (!this.pointers.size) { this.drag = null; c.style.cursor = 'crosshair'; }
        };
        c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
        c.addEventListener('pointerleave', () => { if (!this.creating) { this.mouse = null; this.request(); } });
        c.addEventListener('dblclick', () => { if (this.tool || this.selected) return; this.resetView(); });
    }
    private zoomAt(x: number, factor: number) {
        const before = this.iOf(x);
        this.spacing = clamp(this.spacing * factor, 1.2, 60);
        const after = this.iOf(x);
        this.offset += after - before;
        this.request();
    }

    // ── drawing tools ──────────────────────────────────────────────────────────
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
        if (d.kind === 'channel') {
            // Third point sets the channel width; it starts one eighth of the visible range away.
            d.pts[1] = b;
            const width = (this.scale.hi - this.scale.lo) * 0.12;
            d.pts[2] = { t: d.pts[0].t, p: d.pts[0].p - width };
            return;
        }
        d.pts[1] = b;
    }
    private finish() {
        const c = this.creating;
        if (!c) return;
        this.drawings.push(c.d);
        this.creating = null;
        this.tool = null; this.toolChanged(null);
        this.select(c.d.id);
        this.drawingsChanged(this.drawings);
        this.request();
    }
    private applyEdit(x: number, y: number) {
        const e = this.edit!, d = this.drawings.find((z) => z.id === e.id);
        if (!d) return;
        if (e.handle === 'body') {
            const now = this.ptAt(x, y, false), dt = now.t - e.start.t, dp = now.p - e.start.p;
            d.pts = e.orig.map((p) => ({ t: p.t + dt, p: p.p + dp }));
            if (d.kind === 'hline') d.pts[0].t = e.orig[0].t;
            return;
        }
        const p = this.ptAt(x, y, true), i = e.handle;
        if (d.kind === 'long' || d.kind === 'short') {
            if (i === 0) { d.pts[0] = { t: Math.min(p.t, d.pts[1].t - this.tf), p: p.p }; return; }
            d.pts[i] = { t: Math.max(p.t, d.pts[0].t + this.tf), p: p.p };
            d.pts[i === 1 ? 2 : 1].t = d.pts[i].t;
            return;
        }
        if (d.kind === 'channel' && i === 2) { d.pts[2] = { t: d.pts[0].t, p: this.priceAt(y) - (this.interp(d.pts[0], d.pts[1], this.timeAt(x)) - d.pts[0].p) }; return; }
        d.pts[i] = p;
    }
    /** Price of the line a→b at time t. */
    private interp(a: Pt, b: Pt, t: number) { return b.t === a.t ? a.p : a.p + ((b.p - a.p) * (t - a.t)) / (b.t - a.t); }
    private screen(d: Drawing): XY[] {
        const P = d.pts.map((p) => ({ x: this.xOfTime(p.t), y: this.yAt(p.p) }));
        return P;
    }
    private hitDrawing(x: number, y: number): { d: Drawing; handle: number | 'body' } | null {
        const order = [...this.drawings].sort((a, b) => (a.id === this.selected ? 1 : 0) - (b.id === this.selected ? 1 : 0)).reverse();
        const pw = this.w - AXIS_W;
        for (const d of order) {
            const P = this.screen(d);
            if (d.kind !== 'hline') for (let i = 0; i < P.length; i++) if (Math.hypot(P[i].x - x, P[i].y - y) < 9) return { d, handle: i };
            switch (d.kind) {
                case 'hline': if (Math.abs(P[0].y - y) < 6 && x < pw) return { d, handle: 0 }; break;
                case 'trend': case 'measure': if (segDist(x, y, P[0], P[1]) < 6) return { d, handle: 'body' }; break;
                case 'channel': {
                    const off = P[2].y - P[0].y;
                    if (segDist(x, y, P[0], P[1]) < 6 || segDist(x, y, { x: P[0].x, y: P[0].y + off }, { x: P[1].x, y: P[1].y + off }) < 6) return { d, handle: 'body' };
                    break;
                }
                default: {
                    const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
                    if (d.kind === 'fib') xs[1] = Math.max(xs[1], pw);
                    if (x > Math.min(...xs) - 4 && x < Math.max(...xs) + 4 && y > Math.min(...ys) - 4 && y < Math.max(...ys) + 4) return { d, handle: 'body' };
                }
            }
        }
        return null;
    }

    // ── drawing ────────────────────────────────────────────────────────────────
    private draw() {
        const { ctx, theme: T } = this, W = this.w, H = this.h, pw = W - AXIS_W;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
        ctx.font = `11px ${T.font}`;
        if (!this.bars.length) {
            if (this.message) { ctx.fillStyle = T.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(this.message, W / 2, H / 2); }
            this.legend(null, null, -1);
            return;
        }
        const n = this.bars.length;
        const st = this.studies, panes = st.panes;
        const plotH = H - AXIS_H, paneH = panes.length ? clamp((plotH * 0.5) / panes.length, 44, 110) : 0;
        const ph = plotH - panes.length * paneH;
        const shown = this.type === 'heikin' && st.display && st.display.length === n ? st.display : this.bars;

        const maxOff = n - 3, minOff = -(pw / this.spacing) + 5;
        this.offset = clamp(this.offset, Math.min(minOff, maxOff), maxOff);
        const first = Math.max(0, Math.floor(this.iOf(0))), last = Math.min(n - 1, Math.ceil(this.iOf(pw)));
        if (first !== this.range.first || last !== this.range.last) { this.range = { first, last }; this.visibleChanged(first, last); }

        let lo = Infinity, hi = -Infinity;
        for (let i = first; i <= last; i++) { lo = Math.min(lo, shown[i].l); hi = Math.max(hi, shown[i].h); }
        for (const o of st.overlays) {
            const sh = o.shift ?? 0;
            for (let i = Math.max(0, first - sh); i <= Math.min(o.values.length - 1, last - sh); i++) { const v = o.values[i]; if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
        }
        if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
        const pad = (hi - lo) * 0.08 || hi * 0.005 || 1;
        lo -= pad; hi += pad;
        const volH = ph * 0.14, span = Math.max(10, ph - TOP - volH * 0.6);
        const Y = (p: number) => TOP + ((hi - p) / (hi - lo)) * span;
        this.scale = { lo, hi, top: TOP, span };

        // Grid + price axis.
        const step = niceStep((hi - lo) / Math.max(3, Math.floor(ph / 56)));
        const dec = decimals(step);
        ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.fillStyle = T.text; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
            const y = Math.round(Y(p)) + 0.5;
            if (y > ph - 6) continue;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
            ctx.fillText(fmt(p, dec), pw + 6, y);
        }

        // Time axis + vertical grid.
        const tStep = niceTime(Math.max(1, Math.ceil(90 / this.spacing)) * this.tf);
        ctx.textAlign = 'center';
        let lastX = -1e9;
        for (let i = first; i <= last; i++) {
            const t = this.bars[i].t;
            if (t % tStep !== 0 && !(i > 0 && Math.floor(t / tStep) !== Math.floor(this.bars[i - 1].t / tStep))) continue;
            const x = Math.round(this.xOf(i)) + 0.5;
            if (x - lastX < 76) continue;
            lastX = x;
            ctx.strokeStyle = T.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plotH); ctx.stroke();
            ctx.fillStyle = T.text; ctx.fillText(timeLabel(t, tStep), x, plotH + AXIS_H / 2);
        }

        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();

        // Volume profile (behind everything): horizontal histogram anchored to the right edge.
        if (this.profile && this.profile.rows.length) {
            const rows = this.profile.rows, vmaxP = Math.max(...rows.map((r) => r.volume));
            const maxW = Math.min(pw * 0.28, 220);
            const rowH = rows.length > 1 ? Math.abs(Y(rows[0].price) - Y(rows[1].price)) : 6;
            if (vmaxP > 0) for (const r of rows) {
                const y = Y(r.price), wv = (r.volume / vmaxP) * maxW, wb = (r.buy / vmaxP) * maxW;
                const isPoc = this.profile.poc !== null && r.price === this.profile.poc;
                ctx.fillStyle = isPoc ? 'rgba(255,159,28,0.38)' : 'rgba(255,23,68,0.16)';
                ctx.fillRect(pw - wv, y - rowH / 2, wv, Math.max(1, rowH - 1));
                ctx.fillStyle = isPoc ? 'rgba(255,159,28,0.25)' : 'rgba(0,230,118,0.18)';
                ctx.fillRect(pw - wv, y - rowH / 2, wb, Math.max(1, rowH - 1));
            }
            if (this.profile.poc !== null) {
                const y = Math.round(Y(this.profile.poc)) + 0.5;
                ctx.strokeStyle = 'rgba(255,159,28,0.7)'; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
                ctx.fillStyle = T.accent; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('POC', pw - 4, y - 1);
            }
        }

        // Volume bars.
        let vmax = 0;
        for (let i = first; i <= last; i++) vmax = Math.max(vmax, this.bars[i].v);
        const bw = Math.max(1, this.spacing * 0.7);
        if (vmax > 0) for (let i = first; i <= last; i++) {
            const b = this.bars[i], vh = (b.v / vmax) * volH;
            ctx.fillStyle = (b.c >= b.o ? T.up : T.down) + '38';
            ctx.fillRect(this.xOf(i) - bw / 2, ph - vh, bw, vh);
        }

        // Fills (Bollinger band, Ichimoku cloud).
        for (const f of st.fills) {
            const sh = f.shift ?? 0;
            const a = Math.max(0, first - sh - 1), z = Math.min(f.a.length - 1, last - sh + 1 + (sh > 0 ? sh : 0));
            let seg: number[] = [];
            const flush = () => {
                if (seg.length < 2) { seg = []; return; }
                const mid = seg[Math.floor(seg.length / 2)];
                ctx.beginPath();
                seg.forEach((i, k) => { const x = this.xOf(i + sh), y = Y(f.a[i]!); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
                for (let k = seg.length - 1; k >= 0; k--) ctx.lineTo(this.xOf(seg[k] + sh), Y(f.b[seg[k]]!));
                ctx.closePath(); ctx.fillStyle = f.a[mid]! >= f.b[mid]! ? f.colorAbove : f.colorBelow; ctx.fill();
                seg = [];
            };
            let sign = 0;
            for (let i = a; i <= z; i++) {
                const va = f.a[i], vb = f.b[i];
                if (va === null || vb === null || va === undefined || vb === undefined) { flush(); sign = 0; continue; }
                const sg = va >= vb ? 1 : -1;
                if (sign && sg !== sign) { seg.push(i); flush(); }
                seg.push(i); sign = sg;
            }
            flush();
        }

        // Price.
        if (this.type === 'line' || this.type === 'area') {
            const col = T.accent;
            if (this.type === 'area') {
                ctx.beginPath(); ctx.moveTo(this.xOf(first), ph);
                for (let i = first; i <= last; i++) ctx.lineTo(this.xOf(i), Y(this.bars[i].c));
                ctx.lineTo(this.xOf(last), ph); ctx.closePath(); ctx.fillStyle = col + '26'; ctx.fill();
            }
            this.polyline(this.bars.map((b) => b.c), first, last, Y, col, 1.5);
        } else for (let i = first; i <= last; i++) {
            const b = shown[i], x = this.xOf(i), col = b.c >= b.o ? T.up : T.down;
            ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
            const cx = Math.round(x) + 0.5;
            ctx.beginPath(); ctx.moveTo(cx, Y(b.h)); ctx.lineTo(cx, Y(b.l));
            if (this.type === 'ohlc') {
                const tick = Math.max(2, bw / 2), yo = Math.round(Y(b.o)) + 0.5, yc = Math.round(Y(b.c)) + 0.5;
                ctx.moveTo(cx - tick, yo); ctx.lineTo(cx, yo); ctx.moveTo(cx, yc); ctx.lineTo(cx + tick, yc);
                ctx.stroke();
            } else {
                ctx.stroke();
                const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
                if (bw > 2) ctx.fillRect(Math.round(x - bw / 2), Math.round(y1), Math.max(1, Math.round(bw)), Math.max(1, Math.round(y2 - y1)));
            }
        }

        // Overlays.
        for (const o of st.overlays) this.polyline(o.values, first, last, Y, o.color, o.width ?? 1.2, o.dash ?? [], o.shift ?? 0);

        // Liquidation clusters: marks on the right edge at the price they happened.
        if (this.liqs.length) {
            const umax = Math.max(...this.liqs.map((l) => l.usd));
            for (const l of this.liqs) {
                const y = Math.round(Y(l.price)) + 0.5, len = 14 + (umax > 0 ? (l.usd / umax) * 70 : 0);
                // A liquidated long is forced selling (red); a liquidated short is forced buying (green).
                ctx.strokeStyle = l.side === 'long' ? T.down : T.up; ctx.lineWidth = 3; ctx.globalAlpha = 0.75;
                ctx.beginPath(); ctx.moveTo(pw - len, y); ctx.lineTo(pw, y); ctx.stroke();
            }
            ctx.globalAlpha = 1; ctx.lineWidth = 1;
        }

        // User drawings.
        const all = this.creating ? [...this.drawings, this.creating.d] : this.drawings;
        for (const d of all) this.drawDrawing(d, Y, pw, dec, d.id === this.selected || d === this.creating?.d);

        // Price lines (open position entry / stop / target, resting orders).
        for (const l of this.lines) {
            const y = Math.round(Y(l.price)) + 0.5;
            ctx.strokeStyle = l.color; ctx.lineWidth = 1; ctx.setLineDash(l.dashed ? [6, 4] : []);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            const tw = ctx.measureText(l.label).width + 10;
            ctx.fillStyle = l.color; ctx.fillRect(4, y - 7, tw, 14);
            ctx.fillStyle = '#0A0D12'; ctx.fillText(l.label, 9, y);
        }
        ctx.restore();
        for (const l of this.lines) { const y = Y(l.price); if (y > 0 && y < ph) this.tag(pw, y, fmt(l.price, dec), l.color); }
        for (const d of all) if (d.kind === 'hline') { const y = Y(d.pts[0].p); if (y > 0 && y < ph) this.tag(pw, y, fmt(d.pts[0].p, dec), d.color ?? T.accent); }

        // Last price line + tag + countdown to bar close.
        const lastBar = this.bars[n - 1];
        const ly = Y(lastBar.c), lcol = lastBar.c >= lastBar.o ? T.up : T.down;
        if (ly > 0 && ly < ph) {
            ctx.strokeStyle = lcol; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(ly) + 0.5); ctx.lineTo(pw, Math.round(ly) + 0.5); ctx.stroke(); ctx.setLineDash([]);
            const left = lastBar.t + this.tf - Date.now();
            this.tag(pw, ly, fmt(lastBar.c, dec), lcol, left > 0 && left <= this.tf && this.tf >= 5000 ? countdown(left) : undefined);
        }

        // Lower panes.
        const hoverIdx = this.mouse && this.mouse.x < pw ? clamp(Math.round(this.iOf(this.mouse.x)), 0, n - 1) : n - 1;
        panes.forEach((p, k) => this.drawPane(p, ph + k * paneH, paneH, first, last, pw, hoverIdx));

        // Axis borders.
        ctx.strokeStyle = T.axis; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pw + 0.5, 0); ctx.lineTo(pw + 0.5, plotH); ctx.moveTo(0, plotH + 0.5); ctx.lineTo(W, plotH + 0.5);
        panes.forEach((_, k) => { const y = Math.round(ph + k * paneH) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); });
        ctx.stroke();

        // Crosshair.
        let hovered: CBar | null = null, prev: CBar | null = null, hi2 = n - 1;
        if (this.mouse && this.mouse.x < pw && this.mouse.y < plotH) {
            const i = clamp(Math.round(this.iOf(this.mouse.x)), 0, n - 1);
            hovered = this.bars[i]; prev = this.bars[i - 1] ?? null; hi2 = i;
            const x = Math.round(this.xOf(i)) + 0.5, y = Math.round(this.mouse.y) + 0.5;
            ctx.strokeStyle = T.cross; ctx.setLineDash([4, 4]);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plotH); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
            if (y < ph) this.tag(pw, y, fmt(this.priceAt(y), dec), '#2A3550', undefined, T.text);
            const tl = fullTime(hovered.t, this.tf);
            const tw = ctx.measureText(tl).width + 12;
            ctx.fillStyle = '#2A3550'; ctx.fillRect(x - tw / 2, plotH + 2, tw, AXIS_H - 4);
            ctx.fillStyle = T.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tl, x, plotH + AXIS_H / 2);
        }
        if (!hovered) { hovered = lastBar; prev = this.bars[n - 2] ?? null; }
        this.legend(hovered, prev, hi2);
    }

    private polyline(s: Line, first: number, last: number, Y: (p: number) => number, color: string, width: number, dash: number[] = [], shift = 0) {
        const { ctx } = this;
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
        let started = false;
        for (let i = Math.max(0, first - 1 - shift); i <= Math.min(s.length - 1, last + 1 - Math.min(0, shift)); i++) {
            const v = s[i]; if (v === null || v === undefined) { started = false; continue; }
            const x = this.xOf(i + shift), y = Y(v);
            if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
        }
        ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
    }

    private drawPane(p: PaneSpec, top: number, height: number, first: number, last: number, pw: number, idx: number) {
        const { ctx, theme: T } = this, pad = 14;
        let lo = Infinity, hi = -Infinity;
        if (p.fixed) [lo, hi] = p.fixed;
        else {
            for (let i = first; i <= last; i++) for (const s of [...p.lines.map((l) => l.values), ...(p.hist ? [p.hist] : [])]) { const v = s[i]; if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
            if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
            if (p.symmetric) { const a = Math.max(Math.abs(lo), Math.abs(hi)) || 1; lo = -a; hi = a; }
            if (hi === lo) { hi += 1; lo -= 1; }
        }
        const Y = (v: number) => top + pad + ((hi - v) / (hi - lo)) * (height - pad - 4);
        const d = decimals((hi - lo) / 4);
        ctx.save(); ctx.beginPath(); ctx.rect(0, top, pw, height); ctx.clip();
        if (p.guides?.length) {
            ctx.strokeStyle = T.grid; ctx.setLineDash([4, 4]); ctx.beginPath();
            for (const g of p.guides) { ctx.moveTo(0, Math.round(Y(g)) + 0.5); ctx.lineTo(pw, Math.round(Y(g)) + 0.5); }
            ctx.stroke(); ctx.setLineDash([]);
        }
        if (p.hist) {
            const bw = Math.max(1, this.spacing * 0.6);
            for (let i = first; i <= last; i++) {
                const v = p.hist[i]; if (v === null || v === undefined) continue;
                ctx.fillStyle = (v >= 0 ? T.up : T.down) + '99';
                const y0 = Y(0), y1 = Y(v); ctx.fillRect(this.xOf(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
            }
        }
        for (const l of p.lines) this.polyline(l.values, first, last, Y, l.color, 1.2);
        ctx.restore();
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        let x = 6;
        ctx.fillStyle = T.accent; ctx.fillText(p.label, x, top + 3); x += ctx.measureText(p.label).width + 8;
        for (const l of p.lines) {
            const v = l.values[Math.min(idx, l.values.length - 1)], text = `${l.name ? l.name + ' ' : ''}${v === null || v === undefined ? '—' : fmt(v, d)}`;
            ctx.fillStyle = l.color; ctx.fillText(text, x, top + 3); x += ctx.measureText(text).width + 8;
        }
        if (p.note) { ctx.fillStyle = T.text; ctx.fillText(p.note, x, top + 3); }
        ctx.fillStyle = T.text; ctx.textBaseline = 'middle';
        for (const g of p.guides ?? []) ctx.fillText(fmt(g, 0), pw + 6, Y(g));
        if (!p.guides?.length) { ctx.fillText(fmt(hi, d), pw + 6, top + pad); ctx.fillText(fmt(lo, d), pw + 6, top + height - 6); }
    }

    private label(text: string, x: number, y: number, bg: string, fg = '#0A0D12', align: 'left' | 'center' = 'left') {
        const { ctx } = this;
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        const tw = ctx.measureText(text).width + 10, lx = align === 'center' ? x - tw / 2 : x;
        ctx.fillStyle = bg; ctx.fillRect(lx, y - 7, tw, 14);
        ctx.fillStyle = fg; ctx.fillText(text, lx + 5, y);
    }

    private drawDrawing(d: Drawing, Y: (p: number) => number, pw: number, dec: number, sel: boolean) {
        const { ctx, theme: T } = this, col = d.color ?? T.accent;
        const P = d.pts.map((p) => ({ x: this.xOfTime(p.t), y: Y(p.p) }));
        ctx.lineWidth = 1.2; ctx.strokeStyle = col; ctx.setLineDash([]);
        switch (d.kind) {
            case 'trend':
                ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke();
                break;
            case 'hline': {
                const y = Math.round(P[0].y) + 0.5;
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke();
                if (sel) this.handle(Math.min(pw - 30, Math.max(20, this.mouse?.x ?? pw / 2)), y, col);
                return;
            }
            case 'channel': {
                const off = P[2].y - P[0].y;
                ctx.fillStyle = col + '14';
                ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.lineTo(P[1].x, P[1].y + off); ctx.lineTo(P[0].x, P[0].y + off); ctx.closePath(); ctx.fill();
                ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.moveTo(P[0].x, P[0].y + off); ctx.lineTo(P[1].x, P[1].y + off); ctx.stroke();
                ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y + off / 2); ctx.lineTo(P[1].x, P[1].y + off / 2); ctx.stroke(); ctx.setLineDash([]);
                break;
            }
            case 'rect': {
                const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y), w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
                ctx.fillStyle = col + '22'; ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
                ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
                ctx.fillText(`${fmt(Math.max(d.pts[0].p, d.pts[1].p), dec)} – ${fmt(Math.min(d.pts[0].p, d.pts[1].p), dec)}`, x + 4, y + 3);
                break;
            }
            case 'fib': {
                const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x, pw);
                const a = d.pts[0].p, b = d.pts[1].p;
                FIB.forEach((lv, k) => {
                    const price = b + (a - b) * lv, y = Math.round(Y(price)) + 0.5;
                    if (k < FIB.length - 1) { const yn = Y(b + (a - b) * FIB[k + 1]); ctx.fillStyle = FIB_COL[k + 1] + '12'; ctx.fillRect(x1, Math.min(y, yn), x2 - x1, Math.abs(yn - y)); }
                    ctx.strokeStyle = FIB_COL[k]; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
                    ctx.fillStyle = FIB_COL[k]; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
                    ctx.fillText(`${(lv * 100).toFixed(1)}%  ${fmt(price, dec)}`, x1 + 4, y - 1);
                });
                ctx.strokeStyle = col; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke(); ctx.setLineDash([]);
                break;
            }
            case 'measure': {
                const [a, b] = d.pts, up = b.p >= a.p, c = up ? T.up : T.down;
                const x = Math.min(P[0].x, P[1].x), y = Math.min(P[0].y, P[1].y), w = Math.abs(P[1].x - P[0].x), h = Math.abs(P[1].y - P[0].y);
                ctx.fillStyle = c + '22'; ctx.fillRect(x, y, w, h);
                ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke();
                const ch = b.p - a.p, nBars = Math.round((b.t - a.t) / this.tf);
                this.label(`${ch >= 0 ? '+' : ''}${fmt(ch, dec)} (${((ch / a.p) * 100).toFixed(2)}%) · ${nBars} bars`, x + w / 2, up ? y - 10 : y + h + 10, c, '#0A0D12', 'center');
                break;
            }
            case 'long': case 'short': {
                const long = d.kind === 'long', entry = d.pts[0].p, target = d.pts[1].p, stop = d.pts[2].p;
                const x1 = P[0].x, x2 = Math.max(x1 + 40, P[1].x), ye = Y(entry), yt = Y(target), ys = Y(stop);
                ctx.fillStyle = T.up + '26'; ctx.fillRect(x1, Math.min(ye, yt), x2 - x1, Math.abs(yt - ye));
                ctx.fillStyle = T.down + '26'; ctx.fillRect(x1, Math.min(ye, ys), x2 - x1, Math.abs(ys - ye));
                ctx.strokeStyle = T.text; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, ye); ctx.lineTo(x2, ye); ctx.stroke();
                const pct = (a: number) => `${(((a - entry) / entry) * 100 * (long ? 1 : -1)).toFixed(2)}%`;
                this.label(`TP ${fmt(target, dec)}  +${pct(target).replace(/^-/, '')}`, x1 + 4, yt + (yt < ye ? 9 : -9), T.up);
                this.label(`SL ${fmt(stop, dec)}  ${pct(stop)}`, x1 + 4, ys + (ys > ye ? -9 : 9), T.down, '#fff');
                const info = [`${long ? 'LONG' : 'SHORT'} @ ${fmt(entry, dec)}`, ...this.calcInfo({ entry, stop, target, long })];
                let ly = Math.min(yt, ys) - 10;
                for (const line of [...info].reverse()) { this.label(line, x1 + 4, ly, '#2A3550', T.text); ly -= 15; }
                break;
            }
        }
        if (sel) for (const p of P) this.handle(p.x, p.y, col);
    }
    private handle(x: number, y: number, col: string) {
        const { ctx } = this;
        ctx.fillStyle = '#0A0D12'; ctx.fillRect(x - 4, y - 4, 8, 8); ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.strokeRect(x - 4, y - 4, 8, 8); ctx.lineWidth = 1;
    }
    private tag(pw: number, y: number, text: string, color: string, sub?: string, fg = '#0A0D12') {
        const { ctx } = this, h = sub ? 28 : 16;
        ctx.fillStyle = color; ctx.fillRect(pw + 1, y - 8, AXIS_W - 2, h);
        ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, pw + 6, y);
        if (sub) ctx.fillText(sub, pw + 6, y + 12);
    }
}

// ── helpers ────────────────────────────────────────────────────────────────────
function clamp(v: number, a: number, b: number) { return Math.min(b, Math.max(a, v)); }
let seq = 0;
function uid() { return `d${Date.now().toString(36)}${(seq++).toString(36)}`; }
function niceStep(raw: number) { if (!(raw > 0)) return 1; const p = 10 ** Math.floor(Math.log10(raw)), n = raw / p; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p; }
function decimals(step: number) { if (!(step > 0)) return 2; return step >= 1 ? (step >= 10 ? 0 : 2) : Math.min(10, Math.ceil(-Math.log10(step)) + 1); }
function fmt(v: number, d: number) { return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
const two = (n: number) => String(n).padStart(2, '0');
function countdown(ms: number) {
    const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return d ? `${d}d ${two(h)}h` : h ? `${h}:${two(m)}:${two(r)}` : `${two(m)}:${two(r)}`;
}
function segDist(x: number, y: number, a: XY, b: XY) {
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? clamp(((x - a.x) * dx + (y - a.y) * dy) / l, 0, 1) : 0;
    return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}
const TIME_STEPS = [1e3, 5e3, 15e3, 30e3, 60e3, 300e3, 900e3, 1800e3, 3600e3, 7200e3, 14400e3, 21600e3, 43200e3, 86400e3, 7 * 86400e3, 30 * 86400e3];
function niceTime(ms: number) { return TIME_STEPS.find((s) => s >= ms) ?? 30 * 86400e3; }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Axis labels are in UTC, like the terminal clock. */
function timeLabel(t: number, step: number) {
    const d = new Date(t);
    if (step >= 86400e3 || (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0)) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${step >= 30 * 86400e3 ? ` ${String(d.getUTCFullYear()).slice(2)}` : ''}`;
    return step < 60e3 ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}` : `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}
function fullTime(t: number, tf: number) {
    const d = new Date(t), date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
    if (tf >= 86400e3) return date;
    return `${date} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${tf < 60e3 ? `:${two(d.getUTCSeconds())}` : ''}`;
}
