// LEDGR's own chart engine: a canvas candlestick chart with volume, pan/zoom (mouse, wheel,
// touch pinch), crosshair, axes, indicators (EMA, VWAP), trade markers and a position box.
// Written for LEDGR Charts from scratch; no third-party charting code.

export interface Bar { t: number; o: number; h: number; l: number; c: number; v?: number }
export interface Marker { t: number; price: number; side: 'buy' | 'sell'; label: string; color?: string }
export interface Position { from: number; to: number; entry: number; stop: number; target: number; long: boolean }
export interface Theme { bg: string; grid: string; text: string; axis: string; up: string; down: string; cross: string; accent: string; font: string }
export type Indicator = 'ema9' | 'ema21' | 'vwap';
/** A horizontal price line (paper orders: entry, stop, target). Draggable ones can be moved with the mouse or a finger. */
export interface PriceLine { id: string; price: number; color: string; label: string; draggable?: boolean; dashed?: boolean }

const AXIS_W = 70, AXIS_H = 26, TOP = 8;
const IND_COLORS: Record<Indicator, string> = { ema9: '#f5b041', ema21: '#5dade2', vwap: '#c39bd3' };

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
    private showLast = true;
    private lines: PriceLine[] = [];
    private lineDrag: { id: string } | null = null;
    private onDrag: (id: string, price: number, done: boolean) => void = () => {};
    private scale = { lo: 0, hi: 1, top: TOP, span: 1 };
    private cache = new Map<Indicator, (number | null)[]>();
    private raf = 0;
    private dpr = 1;
    private w = 0;
    private h = 0;
    private legend: (b: Bar | null, prev: Bar | null) => void = () => {};
    private pointers = new Map<number, { x: number; y: number }>();
    private pinch: { dist: number; spacing: number } | null = null;
    private drag: { x: number; offset: number } | null = null;
    private ro: ResizeObserver;

    constructor(private host: HTMLElement, private theme: Theme) {
        host.append(this.canvas);
        Object.assign(this.canvas.style, { width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'crosshair' });
        this.ro = new ResizeObserver(() => this.resize());
        this.ro.observe(host);
        this.resize();
        this.bind();
    }

    destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); this.canvas.remove(); }
    onLegend(fn: (b: Bar | null, prev: Bar | null) => void) { this.legend = fn; }

    setData(bars: Bar[], tfMs: number) {
        this.bars = bars.slice().sort((a, b) => a.t - b.t);
        this.tf = tfMs;
        this.cache.clear();
        this.offset = -4;
        this.request();
    }

    /** A live bar: replaces the last one with the same time, or appends. */
    update(bar: Bar) {
        const last = this.bars[this.bars.length - 1];
        if (last && last.t === bar.t) this.bars[this.bars.length - 1] = bar;
        else if (!last || bar.t > last.t) { this.bars.push(bar); if (this.offset > 0) this.offset++; }
        this.cache.clear();
        this.request();
    }

    setMarkers(m: Marker[]) { this.markers = m; this.request(); }
    setLines(l: PriceLine[]) { this.lines = l; this.request(); }
    onLineDrag(fn: (id: string, price: number, done: boolean) => void) { this.onDrag = fn; }
    lastPrice() { return this.bars[this.bars.length - 1]?.c ?? null; }
    private priceAt(y: number) { const s = this.scale; return s.hi - ((y - s.top) / s.span) * (s.hi - s.lo); }
    private yAt(p: number) { const s = this.scale; return s.top + ((s.hi - p) / (s.hi - s.lo)) * s.span; }
    private lineNear(x: number, y: number) { if (x > this.w - AXIS_W + 60) return null; return this.lines.find((l) => l.draggable && Math.abs(this.yAt(l.price) - y) < 7) ?? null; }
    setPosition(p: Position | null) { this.position = p; this.request(); }
    setPath(p: { t1: number; p1: number; t2: number; p2: number; color: string } | null) { this.path = p; this.request(); }
    /** The dashed latest-price line (off for replays, where "latest" means nothing). */
    setLastPriceLine(on: boolean) { this.showLast = on; this.request(); }
    setIndicator(i: Indicator, show: boolean) { if (show) this.on.add(i); else this.on.delete(i); this.request(); }
    indicators() { return [...this.on]; }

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
    /** x of bar index i (centre). */
    private xOf(i: number) { const pw = this.w - AXIS_W; return pw - (this.bars.length - 1 - i - this.offset) * this.spacing - this.spacing / 2; }
    private iOf(x: number) { const pw = this.w - AXIS_W; return this.bars.length - 1 - this.offset - (pw - x - this.spacing / 2) / this.spacing; }
    private xOfTime(t: number) {
        if (!this.bars.length) return 0;
        const i = this.indexAt(t), b = this.bars[i];
        return this.xOf(i) + ((t - b.t) / this.tf) * this.spacing;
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
            const hit = this.pointers.size === 0 ? this.lineNear(e.offsetX, e.offsetY) : null;
            if (hit) { this.lineDrag = { id: hit.id }; c.style.cursor = 'ns-resize'; return; }
            this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
            if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), spacing: this.spacing }; this.drag = null; }
            else this.drag = { x: e.offsetX, offset: this.offset };
        });
        c.addEventListener('pointermove', (e) => {
            if (this.lineDrag) { this.onDrag(this.lineDrag.id, this.priceAt(e.offsetY), false); this.mouse = { x: e.offsetX, y: e.offsetY }; this.request(); return; }
            if (!this.drag && !this.pinch && e.pointerType === 'mouse') c.style.cursor = this.lineNear(e.offsetX, e.offsetY) ? 'ns-resize' : 'crosshair';
            if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
            if (this.pinch && this.pointers.size === 2) {
                const [a, b] = [...this.pointers.values()];
                const f = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist;
                this.zoomAt((a.x + b.x) / 2, (this.pinch.spacing * f) / this.spacing);
                return;
            }
            if (this.drag) { this.offset = this.drag.offset + (e.offsetX - this.drag.x) / this.spacing; c.style.cursor = 'grabbing'; }
            this.mouse = e.pointerType === 'mouse' || this.drag ? { x: e.offsetX, y: e.offsetY } : this.mouse;
            this.request();
        });
        const up = (e: PointerEvent) => { if (this.lineDrag) { this.onDrag(this.lineDrag.id, this.priceAt(e.offsetY), true); this.lineDrag = null; c.style.cursor = 'crosshair'; return; } this.pointers.delete(e.pointerId); if (this.pointers.size < 2) this.pinch = null; if (!this.pointers.size) { this.drag = null; c.style.cursor = 'crosshair'; } };
        c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
        c.addEventListener('pointerleave', () => { this.mouse = null; this.request(); });
        c.addEventListener('dblclick', () => { this.spacing = 9; this.offset = -4; this.request(); });
    }
    private zoomAt(x: number, factor: number) {
        const before = this.iOf(x);
        this.spacing = clamp(this.spacing * factor, 1.5, 60);
        const after = this.iOf(x);
        this.offset += after - before;
        this.request();
    }

    // ── indicators ─────────────────────────────────────────────────────────────
    private series(i: Indicator): (number | null)[] {
        const hit = this.cache.get(i);
        if (hit) return hit;
        let out: (number | null)[];
        if (i === 'vwap') {
            out = []; let pv = 0, vol = 0, day = -1;
            for (const b of this.bars) {
                const d = Math.floor(b.t / 86_400_000);
                if (d !== day) { day = d; pv = 0; vol = 0; }
                const v = b.v ?? 1; pv += ((b.h + b.l + b.c) / 3) * v; vol += v;
                out.push(vol ? pv / vol : null);
            }
        } else {
            const n = i === 'ema9' ? 9 : 21, k = 2 / (n + 1);
            out = []; let e: number | null = null;
            this.bars.forEach((b, idx) => { e = e === null ? b.c : b.c * k + e * (1 - k); out.push(idx >= n - 1 ? e : null); });
        }
        this.cache.set(i, out);
        return out;
    }

    // ── drawing ────────────────────────────────────────────────────────────────
    private draw() {
        const { ctx, theme: T } = this, W = this.w, H = this.h, pw = W - AXIS_W, ph = H - AXIS_H;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
        ctx.font = `11px ${T.font}`;
        if (!this.bars.length) { this.legend(null, null); return; }

        // Keep at least a few bars on screen.
        const maxOff = this.bars.length - 5, minOff = -(pw / this.spacing) + 5;
        this.offset = clamp(this.offset, minOff, maxOff);
        const first = Math.max(0, Math.floor(this.iOf(0))), last = Math.min(this.bars.length - 1, Math.ceil(this.iOf(pw)));

        // Price range of what's visible (plus the position levels when on screen).
        let lo = Infinity, hi = -Infinity;
        for (let i = first; i <= last; i++) { lo = Math.min(lo, this.bars[i].l); hi = Math.max(hi, this.bars[i].h); }
        if (this.position) {
            const x1 = this.xOfTime(this.position.from), x2 = this.xOfTime(this.position.to);
            if (x2 > 0 && x1 < pw) { lo = Math.min(lo, this.position.stop, this.position.target); hi = Math.max(hi, this.position.stop, this.position.target); }
        }
        for (const l of this.lines) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
        if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
        const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
        lo -= pad; hi += pad;
        const volH = ph * 0.16;
        const Y = (p: number) => TOP + (hi - p) / (hi - lo) * (ph - TOP - volH * 0.6);
        this.scale = { lo, hi, top: TOP, span: ph - TOP - volH * 0.6 };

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

        // Time axis + vertical grid.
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
            ctx.strokeStyle = T.grid; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke();
            ctx.fillStyle = T.text; ctx.fillText(timeLabel(t, tStep), x, ph + AXIS_H / 2);
        }

        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();

        // Position box (behind the candles).
        if (this.position) this.drawPosition(Y);

        // Volume.
        let vmax = 0;
        for (let i = first; i <= last; i++) vmax = Math.max(vmax, this.bars[i].v ?? 0);
        const bw = Math.max(1, this.spacing * 0.7);
        if (vmax > 0) for (let i = first; i <= last; i++) {
            const b = this.bars[i], vh = ((b.v ?? 0) / vmax) * volH;
            ctx.fillStyle = (b.c >= b.o ? T.up : T.down) + '40';
            ctx.fillRect(this.xOf(i) - bw / 2, ph - vh, bw, vh);
        }

        // Candles.
        for (let i = first; i <= last; i++) {
            const b = this.bars[i], x = this.xOf(i), col = b.c >= b.o ? T.up : T.down;
            ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
            const cx = Math.round(x) + 0.5;
            ctx.beginPath(); ctx.moveTo(cx, Y(b.h)); ctx.lineTo(cx, Y(b.l)); ctx.stroke();
            const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c));
            if (bw > 2) ctx.fillRect(Math.round(x - bw / 2), Math.round(y1), Math.max(1, Math.round(bw)), Math.max(1, Math.round(y2 - y1)));
        }

        // Indicators.
        for (const ind of this.on) {
            const s = this.series(ind);
            ctx.strokeStyle = IND_COLORS[ind]; ctx.lineWidth = 1.5; ctx.beginPath();
            let started = false;
            for (let i = Math.max(0, first - 1); i <= Math.min(this.bars.length - 1, last + 1); i++) {
                const v = s[i]; if (v === null) { started = false; continue; }
                const x = this.xOf(i), y = Y(v);
                if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
            }
            ctx.stroke();
        }

        // Entry → exit path.
        if (this.path) {
            ctx.strokeStyle = this.path.color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
            ctx.beginPath(); ctx.moveTo(this.xOfTime(this.path.t1), Y(this.path.p1)); ctx.lineTo(this.xOfTime(this.path.t2), Y(this.path.p2)); ctx.stroke();
            ctx.setLineDash([]);
        }

        // Trade markers: an arrow at the fill price.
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

        // Last price line + tag.
        const lastBar = this.bars[this.bars.length - 1];
        const ly = Y(lastBar.c), lcol = lastBar.c >= lastBar.o ? T.up : T.down;
        if (this.showLast && ly > 0 && ly < ph) {
            ctx.strokeStyle = lcol; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(ly) + 0.5); ctx.lineTo(pw, Math.round(ly) + 0.5); ctx.stroke(); ctx.setLineDash([]);
            this.tag(pw, ly, fmt(lastBar.c, dec), lcol);
        }

        // Axis borders.
        ctx.strokeStyle = T.axis; ctx.beginPath(); ctx.moveTo(pw + 0.5, 0); ctx.lineTo(pw + 0.5, ph); ctx.moveTo(0, ph + 0.5); ctx.lineTo(W, ph + 0.5); ctx.stroke();

        // Crosshair.
        let hovered: Bar | null = null, prev: Bar | null = null;
        if (this.mouse && this.mouse.x < pw && this.mouse.y < ph) {
            const i = clamp(Math.round(this.iOf(this.mouse.x)), 0, this.bars.length - 1);
            hovered = this.bars[i]; prev = this.bars[i - 1] ?? null;
            const x = Math.round(this.xOf(i)) + 0.5, y = Math.round(this.mouse.y) + 0.5;
            ctx.strokeStyle = T.cross; ctx.setLineDash([4, 4]);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.moveTo(0, y); ctx.lineTo(pw, y); ctx.stroke(); ctx.setLineDash([]);
            const price = hi - ((y - TOP) / (ph - TOP - volH * 0.6)) * (hi - lo);
            this.tag(pw, y, fmt(price, dec), '#363a45');
            const tl = new Date(hovered.t).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
            ctx.font = `11px ${T.font}`;
            const tw = ctx.measureText(tl).width + 14;
            ctx.fillStyle = '#363a45'; roundRect(ctx, x - tw / 2, ph + 3, tw, AXIS_H - 6, 3); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tl, x, ph + AXIS_H / 2);
        }
        if (!hovered) { hovered = lastBar; prev = this.bars[this.bars.length - 2] ?? null; }
        this.legend(hovered, prev);
    }

    private tag(pw: number, y: number, text: string, color: string) {
        const { ctx } = this;
        ctx.fillStyle = color; roundRect(ctx, pw + 1, y - 10, AXIS_W - 3, 20, 3); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, pw + 7, y);
    }

    private drawPosition(Y: (p: number) => number) {
        const p = this.position!, { ctx, theme: T } = this;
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
        // Header above the box (outside both zones, so it never sits on the entry marker).
        const top = Math.min(yt, ys);
        lbl(`${p.long ? 'LONG' : 'SHORT'} · R:R ${Number.isFinite(rr) ? rr.toFixed(2) : '—'}`, top - 13, '#363a45');
        ctx.font = `11px ${T.font}`;
    }
}

// ── helpers ────────────────────────────────────────────────────────────────────
function clamp(v: number, a: number, b: number) { return Math.min(b, Math.max(a, v)); }
function niceStep(raw: number) { const p = 10 ** Math.floor(Math.log10(raw)), n = raw / p; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p; }
function decimals(step: number) { return step >= 1 ? (step >= 10 ? 0 : 2) : Math.min(8, Math.ceil(-Math.log10(step)) + 1); }
function fmt(v: number, d: number) { return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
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
