"use client";
/**
 * The order flow chart, drawn on a canvas:
 *   Footprint: per bar, selling × buying volume at every price, delta colouring, diagonal and stacked imbalances,
 *              point of control; volume / delta / CVD rows; CVD line.
 *   Heatmap:   resting order-book size over time, with traded volume as bubbles (big trades larger).
 * Both modes share the price axis and the right panel: session volume profile and the live DOM (bids / asks).
 */
import { useEffect, useRef } from "react";
import type { OrderBook } from "@/lib/orderflow/book";
import { barLevels, levelPrice, poc, profile, stacked, type Bar, type Footprint, type Trade } from "@/lib/orderflow/engine";

export interface HeatColumn { t: number; bids: Map<number, number>; asks: Map<number, number> }

export interface ChartData {
  fp: Footprint;
  book: OrderBook;
  heat: HeatColumn[];
  trades: Trade[];
  grouping: number;
  ratio: number;
  bigTrade: number;
  lastPrice: number | null;
}

export type Mode = "footprint" | "heatmap";

const AXIS = 72, RIGHT = 180, PROFILE_W = 78, BOTTOM_ROWS = 3, ROW = 16, CVD_H = 64, TIME_H = 18;

const css = (name: string, fb: string) => (typeof document === "undefined" ? fb : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb);
const decimals = (g: number) => Math.max(0, Math.min(8, -Math.floor(Math.log10(g) + 1e-9)));
export function fmtVol(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(1) + "M";
  if (a >= 1e4) return (v / 1e3).toFixed(0) + "k";
  if (a >= 1e3) return (v / 1e3).toFixed(1) + "k";
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return "0";
  return v.toFixed(2).replace(/^(-?)0\./, "$1.");
}
/** Bookmap-style heat: dark → blue → cyan → yellow → white. */
function heat(x: number) {
  const s = Math.max(0, Math.min(1, x));
  const stops = [[8, 12, 30], [20, 60, 160], [0, 190, 220], [250, 220, 60], [255, 255, 255]];
  const f = s * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), k = f - i;
  const c = stops[i].map((v, j) => Math.round(v + (stops[i + 1][j] - v) * k));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function OrderFlowChart({ data, mode, version, onCenter }: { data: React.MutableRefObject<ChartData>; mode: Mode; version: React.MutableRefObject<number>; onCenter?: (fn: () => void) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ barW: 104, offset: 0, rowH: ROW, yShift: 0, pxPerSec: 3, follow: true, drag: null as null | { x: number; y: number; offset: number; yShift: number } });

  useEffect(() => {
    onCenter?.(() => { const v = view.current; v.offset = 0; v.yShift = 0; v.follow = true; version.current++; });
  }, [onCenter, version]);

  useEffect(() => {
    const canvas = cv.current!, box = wrap.current!;
    let drawn = -1, raf = 0, last = 0, size = { w: 0, h: 0 };
    const ro = new ResizeObserver(() => { const r = box.getBoundingClientRect(); size = { w: Math.floor(r.width), h: Math.floor(r.height) }; version.current++; });
    ro.observe(box);

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 100 && drawn === version.current) return; // up to 10 redraws a second
      if (drawn === version.current && mode === "footprint") return;
      last = t; drawn = version.current;
      draw(canvas, size, data.current, view.current, mode);
    };
    raf = requestAnimationFrame(loop);

    const v = view.current;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (mode === "heatmap") { v.pxPerSec = Math.max(0.5, Math.min(30, v.pxPerSec * (e.deltaY > 0 ? 0.9 : 1.1))); }
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { v.offset = Math.max(0, v.offset + Math.sign(e.deltaX || e.deltaY)); v.follow = v.offset === 0; }
      else if (e.ctrlKey || e.metaKey) { v.rowH = Math.max(6, Math.min(30, v.rowH * (e.deltaY > 0 ? 0.92 : 1.08))); }
      else { v.barW = Math.max(14, Math.min(200, v.barW * (e.deltaY > 0 ? 0.9 : 1.1))); }
      version.current++;
    };
    const down = (e: PointerEvent) => { v.drag = { x: e.clientX, y: e.clientY, offset: v.offset, yShift: v.yShift }; canvas.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!v.drag) return;
      const dx = e.clientX - v.drag.x, dy = e.clientY - v.drag.y;
      if (mode === "footprint") v.offset = Math.max(0, Math.round(v.drag.offset + dx / v.barW));
      v.yShift = v.drag.yShift + dy / v.rowH;
      v.follow = v.offset === 0 && Math.abs(v.yShift) < 0.5;
      version.current++;
    };
    const up = () => { v.drag = null; };
    const dbl = () => { v.offset = 0; v.yShift = 0; v.follow = true; version.current++; };
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("dblclick", dbl);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      canvas.removeEventListener("wheel", wheel); canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up); canvas.removeEventListener("dblclick", dbl);
    };
  }, [data, mode, version]);

  return (
    <div ref={wrap} className="relative h-full w-full touch-none select-none">
      <canvas ref={cv} className="absolute inset-0 block h-full w-full cursor-crosshair" aria-label={mode === "footprint" ? "Footprint chart" : "Order book heatmap"} role="img" />
    </div>
  );
}

// ------------------------------------------------------------------ drawing

type View = { barW: number; offset: number; rowH: number; yShift: number; pxPerSec: number; follow: boolean };

function draw(canvas: HTMLCanvasElement, size: { w: number; h: number }, d: ChartData, v: View, mode: Mode) {
  const { w, h } = size;
  if (w < 50 || h < 50) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  const g = canvas.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = { bg: css("--card", "#0f0f0f"), grid: css("--grid", "rgba(255,255,255,.05)"), line: css("--border", "#262626"), text: css("--text", "#f5f5f5"), text2: css("--text-2", "#a3a3a3"), muted: css("--muted", "#737373"), pos: css("--pos", "#3fbf7f"), neg: css("--neg", "#f0646b"), accent: css("--accent", "#fff") };
  g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
  const mono = "'JetBrains Mono Variable', ui-monospace, monospace";

  const bottom = (mode === "footprint" ? BOTTOM_ROWS * ROW : 0) + CVD_H + TIME_H;
  const mainW = w - AXIS - RIGHT, mainH = h - bottom;
  const gr = d.grouping, dec = decimals(gr);
  const bars = d.fp.bars;

  // ---- vertical scale: centre on recent prices, shifted by dragging
  const rows = Math.max(4, Math.floor(mainH / v.rowH));
  const recent = bars.slice(-Math.max(8, Math.floor(mainW / v.barW)));
  let hi = -Infinity, lo = Infinity;
  for (const b of recent) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); }
  if (!isFinite(hi) && d.lastPrice) { hi = lo = d.lastPrice; }
  if (!isFinite(hi)) { label(g, C, mono, w, h, "Waiting for market data…"); return; }
  const midKey = Math.round(((hi + lo) / 2) / gr) - Math.round(v.yShift);
  const topKey = midKey + Math.floor(rows / 2);
  const yOf = (key: number) => (topKey - key) * v.rowH; // top of the row
  const inView = (key: number) => key <= topKey && key > topKey - rows;

  // ---- grid and price axis
  g.font = `11px ${mono}`;
  const every = Math.max(1, Math.ceil(18 / v.rowH));
  for (let k = topKey; k > topKey - rows; k--) {
    if (((k % every) + every) % every !== 0) continue;
    const y = yOf(k) + v.rowH / 2;
    g.fillStyle = C.grid; g.fillRect(0, Math.round(yOf(k)), mainW, 1);
    g.fillStyle = C.text2; g.textAlign = "left"; g.textBaseline = "middle";
    g.fillText(levelPrice(k, gr).toFixed(dec), mainW + 6, y);
  }

  if (mode === "footprint") drawFootprint(g, C, mono, d, v, bars, mainW, mainH, topKey, rows, yOf, inView);
  else drawHeatmap(g, C, d, v, mainW, mainH, topKey, rows, yOf);

  // ---- last price marker
  if (d.lastPrice) {
    const k = Math.floor(d.lastPrice / gr + 1e-7);
    if (inView(k)) {
      const y = yOf(k) + v.rowH / 2;
      g.strokeStyle = C.accent; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, y); g.lineTo(mainW, y); g.stroke(); g.setLineDash([]);
      g.fillStyle = C.accent; g.fillRect(mainW, y - 9, AXIS, 18);
      g.fillStyle = C.bg; g.font = `bold 11px ${mono}`; g.textAlign = "left"; g.fillText(d.lastPrice.toFixed(Math.max(dec, 2)), mainW + 5, y);
    }
  }

  drawRight(g, C, mono, d, mainW + AXIS, mainH, topKey, rows, yOf, inView);

  // ---- CVD line (bottom)
  const cvdTop = h - CVD_H - TIME_H;
  g.fillStyle = C.line; g.fillRect(0, cvdTop - 1, w, 1);
  g.fillStyle = C.muted; g.font = `10px ${mono}`; g.textAlign = "left"; g.textBaseline = "top"; g.fillText("CVD", 6, cvdTop + 4);
  const vis = visibleBars(bars, v, mainW, mode);
  if (vis.length > 1) {
    const vals = vis.map((x) => x.bar.cvd), mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
    g.strokeStyle = C.text; g.lineWidth = 1.4; g.beginPath();
    vis.forEach(({ bar, x }, i) => { const y = cvdTop + 6 + (CVD_H - 12) * (1 - (bar.cvd - mn) / rg); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke(); g.lineWidth = 1;
    const lastCvd = vals[vals.length - 1];
    g.fillStyle = lastCvd >= 0 ? C.pos : C.neg; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(fmtVol(lastCvd), mainW + 6, cvdTop + CVD_H / 2);
  }

  // ---- time axis
  g.fillStyle = C.muted; g.font = `10px ${mono}`; g.textBaseline = "middle"; g.textAlign = "center";
  const ty = h - TIME_H / 2;
  if (mode === "footprint") {
    const step = Math.max(1, Math.ceil(70 / v.barW));
    vis.forEach(({ bar, x }, i) => { if ((vis.length - 1 - i) % step === 0) g.fillText(new Date(bar.t).toTimeString().slice(0, 5), x, ty); });
  } else {
    const now = d.heat.length ? d.heat[d.heat.length - 1].t : Date.now();
    for (let s = 0; s < mainW / v.pxPerSec; s += Math.max(15, Math.ceil(90 / v.pxPerSec / 15) * 15)) {
      const x = mainW - s * v.pxPerSec;
      g.fillText(new Date(now - s * 1000).toTimeString().slice(0, 8), x, ty);
    }
  }
}

function visibleBars(bars: Bar[], v: View, mainW: number, mode: Mode) {
  if (mode !== "footprint") return bars.slice(-120).map((bar, i, a) => ({ bar, x: mainW - (a.length - 1 - i) * (mainW / 120) - 4 }));
  const out: { bar: Bar; x: number }[] = [];
  const n = bars.length;
  for (let i = n - 1 - v.offset, slot = 0; i >= 0; i--, slot++) {
    const x = mainW - (slot + 0.5) * v.barW;
    if (x < -v.barW) break;
    out.unshift({ bar: bars[i], x });
  }
  return out;
}

type Colors = Record<"bg" | "grid" | "line" | "text" | "text2" | "muted" | "pos" | "neg" | "accent", string>;

function drawFootprint(g: CanvasRenderingContext2D, C: Colors, mono: string, d: ChartData, v: View, bars: Bar[], mainW: number, mainH: number, topKey: number, rows: number, yOf: (k: number) => number, inView: (k: number) => boolean) {
  const vis = visibleBars(bars, v, mainW, "footprint");
  const text = v.barW >= 64 && v.rowH >= 11;
  g.save(); g.beginPath(); g.rect(0, 0, mainW, mainH); g.clip();
  for (const { bar, x } of vis) {
    const left = x - v.barW / 2 + 2, cellL = left + 7, cellW = v.barW - 11;
    if (!bar.levels) { // history bar: plain candle
      const up = bar.c >= bar.o, col = up ? C.pos : C.neg;
      const kO = Math.floor(bar.o / d.grouping + 1e-7), kC = Math.floor(bar.c / d.grouping + 1e-7), kH = Math.floor(bar.h / d.grouping + 1e-7), kL = Math.floor(bar.l / d.grouping + 1e-7);
      g.fillStyle = col; g.globalAlpha = 0.55;
      g.fillRect(x - 0.5, yOf(kH), 1, yOf(kL) - yOf(kH) + v.rowH);
      const bw = Math.max(3, v.barW * 0.32), top = yOf(Math.max(kO, kC)), bot = yOf(Math.min(kO, kC)) + v.rowH;
      g.fillRect(x - bw / 2, top, bw, Math.max(2, bot - top)); g.globalAlpha = 1;
      continue;
    }
    const lv = barLevels(bar, d.ratio), maxT = Math.max(...lv.map((l) => l.total), 1e-12), pk = poc(lv);
    // candle strip on the left of the bar
    const kO = Math.floor(bar.o / d.grouping + 1e-7), kC = Math.floor(bar.c / d.grouping + 1e-7);
    g.fillStyle = bar.c >= bar.o ? C.pos : C.neg;
    g.fillRect(left + 2, yOf(Math.max(kO, kC)), 3, yOf(Math.min(kO, kC)) - yOf(Math.max(kO, kC)) + v.rowH);
    for (const l of lv) {
      if (!inView(l.key)) continue;
      const y = yOf(l.key);
      // cell shaded by the level's delta
      const a = Math.min(0.55, 0.08 + 0.5 * Math.abs(l.delta) / maxT);
      g.fillStyle = l.delta >= 0 ? C.pos : C.neg; g.globalAlpha = l.total ? a : 0;
      g.fillRect(cellL, y + 1, cellW, v.rowH - 1); g.globalAlpha = 1;
      if (!text) { g.fillStyle = C.text2; g.globalAlpha = 0.5; g.fillRect(cellL, y + v.rowH * 0.3, cellW * (l.total / maxT), v.rowH * 0.4); g.globalAlpha = 1; }
      else {
        g.font = `${Math.min(11, v.rowH - 4)}px ${mono}`; g.textBaseline = "middle";
        g.textAlign = "right"; g.fillStyle = l.sellImb ? C.neg : C.text2; g.font = `${l.sellImb ? "bold " : ""}${Math.min(11, v.rowH - 4)}px ${mono}`;
        g.fillText(fmtVol(l.sell), cellL + cellW / 2 - 6, y + v.rowH / 2 + 0.5);
        g.fillStyle = C.muted; g.textAlign = "center"; g.font = `${Math.min(10, v.rowH - 5)}px ${mono}`; g.fillText("×", cellL + cellW / 2, y + v.rowH / 2 + 0.5);
        g.textAlign = "left"; g.fillStyle = l.buyImb ? C.pos : C.text; g.font = `${l.buyImb ? "bold " : ""}${Math.min(11, v.rowH - 4)}px ${mono}`;
        g.fillText(fmtVol(l.buy), cellL + cellW / 2 + 6, y + v.rowH / 2 + 0.5);
      }
      if (l.key === pk) { g.strokeStyle = C.accent; g.lineWidth = 1; g.strokeRect(cellL + 0.5, y + 1.5, cellW - 1, v.rowH - 2); }
    }
    // stacked imbalances: a bar along the right edge
    for (const [a, b, side] of stacked(lv)) {
      g.fillStyle = side === "buy" ? C.pos : C.neg;
      g.fillRect(cellL + cellW + 1, yOf(b), 3, yOf(a) - yOf(b) + v.rowH);
    }
  }
  g.restore();
  // ---- volume / delta / CVD rows
  const top = mainH;
  g.fillStyle = C.line; g.fillRect(0, top, mainW + AXIS + RIGHT, 1);
  const labels = ["VOL", "DELTA", "CVD"];
  g.font = `10px ${mono}`; g.textBaseline = "middle";
  labels.forEach((t, r) => { g.fillStyle = C.muted; g.textAlign = "left"; g.fillText(t, mainW + 6, top + r * ROW + ROW / 2 + 1); });
  for (const { bar, x } of vis) {
    if (v.barW < 34) break;
    const vals: [number, string][] = [[bar.vol, C.text2], [bar.delta, bar.delta >= 0 ? C.pos : C.neg], [bar.cvd, bar.cvd >= 0 ? C.pos : C.neg]];
    vals.forEach(([val, col], r) => { g.fillStyle = col; g.textAlign = "center"; g.fillText((r && val > 0 ? "+" : "") + fmtVol(val), x, top + r * ROW + ROW / 2 + 1); });
  }
}

function drawHeatmap(g: CanvasRenderingContext2D, C: Colors, d: ChartData, v: View, mainW: number, mainH: number, topKey: number, rows: number, yOf: (k: number) => number) {
  const cols = d.heat;
  if (!cols.length) return;
  const now = cols[cols.length - 1].t, xOf = (t: number) => mainW - ((now - t) / 1000) * v.pxPerSec;
  // Log scale between the median and the 99th percentile of visible sizes: typical size stays dark,
  // only unusually large resting orders ("walls") glow, and one huge order doesn't wash out the rest.
  const sample: number[] = [];
  for (let i = cols.length - 1; i >= 0 && xOf(cols[i].t) > 0; i -= 4) for (const m of [cols[i].bids, cols[i].asks]) for (const [k, q] of m) if (k <= topKey && k > topKey - rows && q > 0) sample.push(q);
  sample.sort((a, b) => a - b);
  const med = Math.log(sample[Math.floor(sample.length * 0.5)] || 1), p99 = Math.log(sample[Math.floor(sample.length * 0.99)] || 2);
  const level = (q: number) => 0.12 + 0.88 * Math.max(0, Math.min(1, (Math.log(q) - med) / Math.max(1e-6, p99 - med)));
  g.save(); g.beginPath(); g.rect(0, 0, mainW, mainH); g.clip();
  for (let i = cols.length - 1; i >= 0; i--) {
    const c = cols[i], x1 = xOf(c.t), x0 = i ? xOf(cols[i - 1].t) : x1 - v.pxPerSec / 4;
    if (x1 < 0) break;
    const wdt = Math.max(1, x1 - x0 + 0.5);
    for (const m of [c.bids, c.asks]) for (const [k, q] of m) {
      if (k > topKey || k <= topKey - rows) continue;
      g.fillStyle = heat(level(q));
      g.fillRect(x0, yOf(k), wdt, v.rowH);
    }
  }
  // traded volume as bubbles
  for (const t of d.trades) {
    const x = xOf(t.time);
    if (x < 0) continue;
    const k = Math.floor(t.price / d.grouping + 1e-7);
    if (k > topKey || k <= topKey - rows) continue;
    const r = Math.max(1.5, Math.min(22, 4 * Math.sqrt(t.qty / (d.bigTrade / 4))));
    g.globalAlpha = t.qty >= d.bigTrade ? 0.9 : 0.6;
    g.fillStyle = t.buy ? C.pos : C.neg; g.beginPath(); g.arc(x, yOf(k) + v.rowH / 2, r, 0, 7); g.fill();
    if (t.qty >= d.bigTrade) { g.strokeStyle = "#fff"; g.lineWidth = 1.2; g.stroke(); }
  }
  g.globalAlpha = 1;
  g.restore();
}

function drawRight(g: CanvasRenderingContext2D, C: Colors, mono: string, d: ChartData, x0: number, mainH: number, topKey: number, rows: number, yOf: (k: number) => number, inView: (k: number) => boolean) {
  g.fillStyle = C.line; g.fillRect(x0 - AXIS, 0, 1, mainH); g.fillRect(x0, 0, 1, mainH);
  // session volume profile
  const pr = profile(d.fp.bars);
  if (pr.max) {
    for (const [k, l] of pr.levels) {
      if (!inView(k)) continue;
      const tot = l.buy + l.sell, wdt = (PROFILE_W - 8) * (tot / pr.max), y = yOf(k);
      const inVa = pr.val !== null && pr.vah !== null && k >= pr.val && k <= pr.vah;
      g.fillStyle = k === pr.poc ? C.accent : inVa ? C.text2 : C.muted; g.globalAlpha = k === pr.poc ? 0.9 : inVa ? 0.45 : 0.3;
      g.fillRect(x0 + 4, y + 1, wdt, Math.max(1, Math.min(14, yOf(k - 1) - y - 1)));
    }
    g.globalAlpha = 1;
  }
  // DOM: resting bids and asks
  const book = d.book;
  if (!book.ready) { g.fillStyle = C.muted; g.font = `10px ${mono}`; g.textAlign = "left"; g.textBaseline = "top"; g.fillText("Loading book…", x0 + PROFILE_W + 6, 6); return; }
  const { bids, asks } = book.grouped(d.grouping, topKey - rows + 1, topKey);
  let mx = 1e-12;
  for (const q of bids.values()) mx = Math.max(mx, q);
  for (const q of asks.values()) mx = Math.max(mx, q);
  const domX = x0 + PROFILE_W, domW = RIGHT - PROFILE_W - 4;
  g.font = `10px ${mono}`; g.textBaseline = "middle";
  for (let k = topKey; k > topKey - rows; k--) {
    const y = yOf(k), rh = yOf(k - 1) - y, b = bids.get(k), a = asks.get(k);
    for (const [q, col, side] of [[b, C.pos, "bid"], [a, C.neg, "ask"]] as [number | undefined, string, string][]) {
      if (!q) continue;
      const wdt = domW * (q / mx);
      g.fillStyle = col; g.globalAlpha = 0.35; g.fillRect(domX + domW - wdt, y + 1, wdt, rh - 1); g.globalAlpha = 1;
      if (rh >= 11) { g.fillStyle = side === "bid" ? C.pos : C.neg; g.textAlign = "right"; g.fillText(fmtVol(q), domX + domW - 3, y + rh / 2 + 0.5); }
    }
  }
  g.fillStyle = C.muted; g.font = `9px ${mono}`; g.textAlign = "left"; g.textBaseline = "top";
  g.fillText("PROFILE", x0 + 5, 3); g.fillText("DOM", domX + 4, 3);
}

function label(g: CanvasRenderingContext2D, C: Colors, mono: string, w: number, h: number, t: string) {
  g.fillStyle = C.muted; g.font = `13px ${mono}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, w / 2, h / 2);
}
