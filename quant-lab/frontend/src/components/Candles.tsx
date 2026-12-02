import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart, CrosshairMode, IChartApi, ISeriesApi, LineStyle, SeriesMarker, Time, UTCTimestamp, IPriceLine, MouseEventParams,
} from "lightweight-charts";
import { Dict, fmt } from "../api";

const PINK = "#DB2777";
const DARK = "#3F3F46";
const OVERLAY_COLORS = ["#000000", "#DB2777", "#71717A", "#F472B6", "#A1A1AA", "#9D174D", "#27272A", "#BE185D"];

export interface ChartTrade {
  id: number; direction: string; entry_time: string; exit_time: string; entry_price: number; exit_price: number;
  stop_initial: number; stop_final?: number; target: number | null; r_multiple: number; exit_reason: string;
}

const ts = (s: string | number): UTCTimestamp => (typeof s === "number" ? s : Math.floor(new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")).getTime() / 1000)) as UTCTimestamp;

export interface CandlesProps {
  candles: number[][];
  time?: number[];
  plots?: { id: string; overlay: boolean; series: Record<string, (number | null)[]> }[];
  signals?: { time: number; kind: string }[];
  trades?: ChartTrade[];
  selectedTrade?: number | null;
  onSelectTrade?: (id: number) => void;
  focus?: { from: string; to: string } | null;
  position?: Dict | null;
  showSignals?: boolean;
  height?: number;
  hiddenPlots?: string[];
  autoScrollEnd?: boolean;
}

export default function Candles({
  candles, time, plots = [], signals = [], trades = [], selectedTrade, onSelectTrade, focus, position, showSignals = true,
  height = 520, hiddenPlots = [], autoScrollEnd,
}: CandlesProps) {
  const box = useRef<HTMLDivElement>(null);
  const paneBox = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const pane = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const extra = useRef<ISeriesApi<any>[]>([]);
  const paneSeries = useRef<ISeriesApi<any>[]>([]);
  const priceLines = useRef<IPriceLine[]>([]);
  const drawings = useRef<{ lines: IPriceLine[]; trends: ISeriesApi<"Line">[] }>({ lines: [], trends: [] });
  const [tool, setTool] = useState<"none" | "hline" | "trend">("none");
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const pending = useRef<{ time: Time; price: number } | null>(null);
  const [hover, setHover] = useState<Dict | null>(null);

  const visPlots = plots.filter((p) => !hiddenPlots.includes(p.id));
  const hasPane = visPlots.some((p) => !p.overlay);

  // ---------- create charts once
  useEffect(() => {
    if (!box.current) return;
    const base = {
      layout: { background: { color: "#FFFFFF" }, textColor: "#52525B", fontFamily: '"IBM Plex Mono", monospace', fontSize: 11 },
      grid: { vertLines: { color: "#F4F4F5" }, horzLines: { color: "#F4F4F5" } },
      rightPriceScale: { borderColor: "#E4E4E7" },
      timeScale: { borderColor: "#E4E4E7", timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#A1A1AA", labelBackgroundColor: "#000" }, horzLine: { color: "#A1A1AA", labelBackgroundColor: "#000" } },
    };
    const c = createChart(box.current, { ...base, autoSize: true });
    chart.current = c;
    const cs = c.addCandlestickSeries({
      upColor: PINK, downColor: DARK, borderUpColor: PINK, borderDownColor: DARK, wickUpColor: PINK, wickDownColor: DARK,
      priceLineColor: "#A1A1AA",
    });
    candleSeries.current = cs;
    c.subscribeCrosshairMove((p: MouseEventParams) => {
      const d = p.seriesData.get(cs) as Dict | undefined;
      setHover(d && p.time ? { ...d, time: p.time } : null);
    });
    c.subscribeClick((p: MouseEventParams) => {
      if (!p.point || !p.time) return;
      const price = cs.coordinateToPrice(p.point.y);
      if (price === null) return;
      if (toolRef.current === "hline") {
        drawings.current.lines.push(cs.createPriceLine({ price, color: "#000", lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "" }));
        setTool("none");
      } else if (toolRef.current === "trend") {
        if (!pending.current) pending.current = { time: p.time, price };
        else {
          const a = pending.current;
          const b = { time: p.time, price };
          pending.current = null;
          if (a.time === b.time) return;
          const [x, y] = (a.time as number) < (b.time as number) ? [a, b] : [b, a];
          const ls = c.addLineSeries({ color: "#000", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
          ls.setData([{ time: x.time, value: x.price }, { time: y.time, value: y.price }]);
          drawings.current.trends.push(ls);
          setTool("none");
        }
      }
    });
    return () => { c.remove(); chart.current = null; };
  }, []);

  useEffect(() => {
    if (!paneBox.current || !hasPane) return;
    const p = createChart(paneBox.current, {
      autoSize: true,
      layout: { background: { color: "#FFFFFF" }, textColor: "#52525B", fontFamily: '"IBM Plex Mono", monospace', fontSize: 10.5 },
      grid: { vertLines: { color: "#F4F4F5" }, horzLines: { color: "#F4F4F5" } },
      rightPriceScale: { borderColor: "#E4E4E7", minimumWidth: 70 },
      timeScale: { borderColor: "#E4E4E7", timeVisible: true, visible: true },
      crosshair: { mode: CrosshairMode.Normal },
    });
    pane.current = p;
    chart.current?.priceScale("right").applyOptions({ minimumWidth: 70 });
    let syncing = false;
    const a = chart.current!;
    const h1 = (r: any) => { if (!syncing && r) { syncing = true; p.timeScale().setVisibleLogicalRange(r); syncing = false; } };
    const h2 = (r: any) => { if (!syncing && r) { syncing = true; a.timeScale().setVisibleLogicalRange(r); syncing = false; } };
    a.timeScale().subscribeVisibleLogicalRangeChange(h1);
    p.timeScale().subscribeVisibleLogicalRangeChange(h2);
    return () => {
      a.timeScale().unsubscribeVisibleLogicalRangeChange(h1);
      p.remove();
      pane.current = null;
      paneSeries.current = [];
    };
  }, [hasPane]);

  // ---------- data
  const times = useMemo(() => candles.map((c) => c[0] as UTCTimestamp), [candles]);
  useEffect(() => {
    const c = chart.current, cs = candleSeries.current;
    if (!c || !cs) return;
    cs.setData(candles.map((k) => ({ time: k[0] as UTCTimestamp, open: k[1], high: k[2], low: k[3], close: k[4] })));
    extra.current.forEach((s) => c.removeSeries(s));
    extra.current = [];
    const vol = c.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(candles.map((k) => ({ time: k[0] as UTCTimestamp, value: k[5], color: k[4] >= k[1] ? "rgba(219,39,119,0.28)" : "rgba(63,63,70,0.22)" })));
    extra.current.push(vol);
    const tt = (time && time.length) ? time : candles.map((k) => k[0]);
    let ci = 0;
    visPlots.filter((p) => p.overlay).forEach((p) => {
      Object.entries(p.series).forEach(([name, vals]) => {
        const s = c.addLineSeries({ color: OVERLAY_COLORS[ci++ % OVERLAY_COLORS.length], lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
          title: Object.keys(p.series).length > 1 ? `${p.id}.${name}` : p.id, crosshairMarkerVisible: false });
        s.setData(tt.map((t, i) => (vals[i] === null || vals[i] === undefined ? { time: t as UTCTimestamp } : { time: t as UTCTimestamp, value: vals[i] as number })) as any);
        extra.current.push(s);
      });
    });
    // oscillator pane
    const pc = pane.current;
    if (pc) {
      paneSeries.current.forEach((s) => pc.removeSeries(s));
      paneSeries.current = [];
      let pi = 0;
      visPlots.filter((p) => !p.overlay).forEach((p) => {
        Object.entries(p.series).forEach(([name, vals]) => {
          const isHist = name === "hist";
          const s = isHist
            ? pc.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, title: `${p.id}.${name}` })
            : pc.addLineSeries({ color: OVERLAY_COLORS[pi++ % OVERLAY_COLORS.length], lineWidth: 1, priceLineVisible: false, lastValueVisible: true,
              title: Object.keys(p.series).length > 1 ? `${p.id}.${name}` : p.id, crosshairMarkerVisible: false });
          s.setData(tt.map((t, i) => {
            const v = vals[i];
            if (v === null || v === undefined) return { time: t as UTCTimestamp };
            return isHist ? { time: t as UTCTimestamp, value: v, color: v >= 0 ? "rgba(219,39,119,0.6)" : "rgba(63,63,70,0.55)" } : { time: t as UTCTimestamp, value: v };
          }) as any);
          paneSeries.current.push(s);
        });
      });
    }
  }, [candles, plots, hiddenPlots, time, hasPane]); // eslint-disable-line

  // ---------- markers, trade lines
  useEffect(() => {
    const c = chart.current, cs = candleSeries.current;
    if (!c || !cs || !candles.length) return;
    const t0 = candles[0][0], t1 = candles[candles.length - 1][0];
    const inRange = (t: number) => t >= t0 && t <= t1;
    const mk: SeriesMarker<Time>[] = [];
    if (showSignals) {
      signals.forEach((s) => {
        if (!inRange(s.time)) return;
        if (s.kind === "long_entry") mk.push({ time: s.time as UTCTimestamp, position: "belowBar", color: "rgba(219,39,119,0.55)", shape: "circle", size: 0.4 });
        if (s.kind === "short_entry") mk.push({ time: s.time as UTCTimestamp, position: "aboveBar", color: "rgba(63,63,70,0.55)", shape: "circle", size: 0.4 });
      });
    }
    trades.forEach((t) => {
      const et = ts(t.entry_time), xt = ts(t.exit_time);
      const sel = t.id === selectedTrade;
      const win = t.r_multiple > 0.05;
      if (inRange(et)) mk.push({ time: et, position: t.direction === "long" ? "belowBar" : "aboveBar", color: t.direction === "long" ? PINK : DARK,
        shape: t.direction === "long" ? "arrowUp" : "arrowDown", text: sel ? `#${t.id} ${t.direction}` : "", size: sel ? 1.4 : 1 });
      if (inRange(xt)) mk.push({ time: xt, position: t.direction === "long" ? "aboveBar" : "belowBar", color: win ? PINK : DARK, shape: "square",
        text: `${t.r_multiple >= 0 ? "+" : ""}${t.r_multiple.toFixed(2)}R`, size: sel ? 1 : 0.6 });
    });
    mk.sort((a, b) => (a.time as number) - (b.time as number));
    cs.setMarkers(mk);
    priceLines.current.forEach((p) => cs.removePriceLine(p));
    priceLines.current = [];
    // trade boxes for the selected trade
    const sel = trades.find((t) => t.id === selectedTrade);
    const boxes: ISeriesApi<"Line">[] = [];
    if (sel) {
      const et = ts(sel.entry_time), xt = ts(sel.exit_time);
      const seg = (price: number, color: string, style: LineStyle, title: string) => {
        const s = c.addLineSeries({ color, lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title });
        const pts = times.filter((x) => x >= et && x <= xt).map((x) => ({ time: x, value: price }));
        s.setData(pts.length ? pts : [{ time: et, value: price }]);
        boxes.push(s);
      };
      seg(sel.entry_price, "#000000", LineStyle.Solid, "entry");
      seg(sel.stop_initial, DARK, LineStyle.Dashed, "stop");
      if (sel.stop_final !== undefined && sel.stop_final !== sel.stop_initial) seg(sel.stop_final, "#A1A1AA", LineStyle.Dotted, "final stop");
      if (sel.target !== null && sel.target !== undefined) seg(sel.target, PINK, LineStyle.Dashed, "target");
    }
    if (position) {
      priceLines.current.push(cs.createPriceLine({ price: position.entry_price, color: "#000", lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: `${position.direction} entry` }));
      priceLines.current.push(cs.createPriceLine({ price: position.stop, color: DARK, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "stop" }));
      if (position.target) priceLines.current.push(cs.createPriceLine({ price: position.target, color: PINK, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "target" }));
    }
    return () => { boxes.forEach((b) => { try { c.removeSeries(b); } catch { /* chart gone */ } }); };
  }, [candles, signals, trades, selectedTrade, showSignals, position, times]);

  // ---------- focus
  useEffect(() => {
    const c = chart.current;
    if (!c || !candles.length) return;
    if (focus) {
      const a = ts(focus.from), b = ts(focus.to);
      try { c.timeScale().setVisibleRange({ from: a, to: b }); } catch { /* range outside data */ }
    } else if (autoScrollEnd) {
      c.timeScale().scrollToRealTime();
    }
  }, [focus, candles, autoScrollEnd]);

  const clearDrawings = () => {
    const c = chart.current, cs = candleSeries.current;
    if (!c || !cs) return;
    drawings.current.lines.forEach((l) => cs.removePriceLine(l));
    drawings.current.trends.forEach((s) => c.removeSeries(s));
    drawings.current = { lines: [], trends: [] };
  };

  const onClickTradeMarker = () => {
    if (!onSelectTrade || !hover) return;
    const t = trades.find((x) => ts(x.entry_time) === hover.time || ts(x.exit_time) === hover.time);
    if (t) onSelectTrade(t.id);
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-1 px-2 py-1 border-b border-line bg-white text-[11.5px]">
        <span className="text-sub mr-1">Draw</span>
        <button className={`px-2 py-0.5 rounded border ${tool === "hline" ? "border-ink" : "border-transparent hover:border-line"}`} onClick={() => setTool(tool === "hline" ? "none" : "hline")}>Horizontal line</button>
        <button className={`px-2 py-0.5 rounded border ${tool === "trend" ? "border-ink" : "border-transparent hover:border-line"}`} onClick={() => { pending.current = null; setTool(tool === "trend" ? "none" : "trend"); }}>Trend line</button>
        <button className="px-2 py-0.5 rounded border border-transparent hover:border-line" onClick={clearDrawings}>Clear</button>
        {tool !== "none" && <span className="text-bull ml-2">{tool === "hline" ? "Click a price level" : pending.current ? "Click the second point" : "Click the first point"}</span>}
        <div className="ml-auto num text-sub truncate">
          {hover ? <>O {fmt(hover.open, 2)} H {fmt(hover.high, 2)} L {fmt(hover.low, 2)} C <span className={hover.close >= hover.open ? "text-bull" : "text-bear"}>{fmt(hover.close, 2)}</span> · {new Date((hover.time as number) * 1000).toISOString().slice(0, 16).replace("T", " ")}</> : `${candles.length.toLocaleString()} bars · UTC`}
        </div>
      </div>
      <div ref={box} style={{ height: hasPane ? height * 0.72 : height }} onDoubleClick={onClickTradeMarker} />
      {hasPane && <div ref={paneBox} className="border-t border-line" style={{ height: height * 0.28 }} />}
    </div>
  );
}
