"use client";
import { Crosshair, Lock } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageIntro } from "@/components/blocks";
import { PlanWall, PlusTag } from "@/components/PlusGate";
import { fmtVol, OrderFlowChart, type ChartData, type HeatColumn, type Mode } from "@/components/orderflow/OrderFlowChart";
import { Button, Segmented, Select } from "@/components/ui";
import { OrderBook } from "@/lib/orderflow/book";
import { Footprint, type Trade } from "@/lib/orderflow/engine";
import { connectBinance, INSTRUMENTS, loadBook, loadCandles, TIMEFRAMES, type Instrument } from "@/lib/orderflow/feeds";
import { cx } from "@/lib/util";

const HEAT_MS = 250, HEAT_KEEP = 10 * 60_000, TRADES_KEEP = 10 * 60_000;

/** Smallest grouping that fits the recent price range into about 40 rows. */
function autoGrouping(inst: Instrument, fp: Footprint) {
  const recent = fp.bars.slice(-30);
  if (!recent.length) return inst.groupings[Math.min(2, inst.groupings.length - 1)];
  const range = Math.max(...recent.map((b) => b.h)) - Math.min(...recent.map((b) => b.l));
  return inst.groupings.find((g) => range / g <= 40) ?? inst.groupings[inst.groupings.length - 1];
}

type Status = "connecting" | "live" | "reconnecting" | "offline" | "error";

function OrderFlow() {
  const [instId, setInstId] = useState("BTCUSDT");
  const [tf, setTf] = useState<(typeof TIMEFRAMES)[number]["id"]>("1m");
  const [groupSel, setGroupSel] = useState("auto");
  const [ratio, setRatio] = useState(3);
  const [mode, setMode] = useState<Mode>("footprint");
  const [status, setStatus] = useState<Status>("connecting");
  const [stats, setStats] = useState({ last: null as number | null, barDelta: 0, sessionDelta: 0, vol: 0, tps: 0, grouping: 0 });
  const inst = INSTRUMENTS.find((i) => i.id === instId)!;
  const version = useRef(0);
  const data = useRef<ChartData>({ fp: new Footprint(60_000, 1), book: new OrderBook(), heat: [], trades: [], grouping: 1, ratio: 3, bigTrade: 2, lastPrice: null });
  const recenter = useRef<() => void>(() => undefined);
  const setCenter = useCallback((fn: () => void) => { recenter.current = fn; }, []);

  useEffect(() => { data.current.ratio = ratio; version.current++; }, [ratio]);

  useEffect(() => {
    if (!inst.live) return;
    const ms = TIMEFRAMES.find((t) => t.id === tf)!.ms;
    const g0 = groupSel === "auto" ? inst.groupings[Math.min(2, inst.groupings.length - 1)] : +groupSel;
    const d = data.current;
    d.fp = new Footprint(ms, g0); d.book = new OrderBook(); d.heat = []; d.trades = []; d.grouping = g0; d.bigTrade = inst.bigTrade; d.lastPrice = null;
    version.current++;
    let alive = true, recent = 0;

    const setGrouping = (g: number) => { if (g === d.grouping) return; d.fp.regroup(g); d.grouping = g; d.heat = []; version.current++; };
    loadCandles(inst.id, tf).then((c) => { if (!alive) return; d.fp.seed(c); if (groupSel === "auto") setGrouping(autoGrouping(inst, d.fp)); version.current++; }).catch(() => alive && setStatus("error"));

    const syncBook = () => loadBook(inst.id).then((s) => { if (!alive) return; if (d.book.load(s) === "gap") window.setTimeout(syncBook, 1000); version.current++; }).catch(() => alive && window.setTimeout(syncBook, 3000));
    const stop = connectBinance(inst.id, {
      trade: (t: Trade) => {
        d.fp.add(t); d.lastPrice = t.price; recent++;
        d.trades.push(t);
        version.current++;
      },
      book: (e) => { if (d.book.update(e) === "gap") syncBook(); },
      status: (s) => { if (alive) { setStatus(s); if (s === "live") window.setTimeout(syncBook, 600); } },
    });

    // order book snapshots for the heatmap, old trades out, auto grouping, header stats
    const heatTimer = window.setInterval(() => {
      if (!d.book.ready || !d.lastPrice) return;
      const k = Math.floor(d.lastPrice / d.grouping);
      const col: HeatColumn = { t: Date.now(), ...d.book.grouped(d.grouping, k - 150, k + 150) };
      d.heat.push(col);
      while (d.heat.length && d.heat[0].t < col.t - HEAT_KEEP) d.heat.shift();
      while (d.trades.length && d.trades[0].time < col.t - TRADES_KEEP) d.trades.shift();
      version.current++;
    }, HEAT_MS);
    const statsTimer = window.setInterval(() => {
      if (groupSel === "auto") setGrouping(autoGrouping(inst, d.fp));
      const bars = d.fp.bars, last = bars[bars.length - 1];
      setStats({ last: d.lastPrice, barDelta: last?.delta ?? 0, sessionDelta: last?.cvd ?? 0, vol: last?.vol ?? 0, tps: recent, grouping: d.grouping });
      recent = 0;
    }, 1000);
    return () => { alive = false; stop(); window.clearInterval(heatTimer); window.clearInterval(statsTimer); };
  }, [inst, tf, groupSel]);

  const dot = status === "live" ? "bg-pos" : status === "error" || status === "offline" ? "bg-neg" : "bg-[#e0a83a]";
  const dec = Math.max(2, stats.grouping ? -Math.floor(Math.log10(stats.grouping)) : 2);

  return (
    <div className="flex flex-col gap-4">
      {/* controls */}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented ariaLabel="Market" value={inst.kind === "crypto" ? instId : "BTCUSDT"} onChange={(v) => setInstId(v)} options={INSTRUMENTS.filter((i) => i.kind === "crypto").map((i) => ({ value: i.id, label: i.label }))} />
        <Select aria-label="Futures" value={inst.kind === "futures" ? instId : ""} onChange={(e) => e.target.value && setInstId(e.target.value)} className="w-auto">
          <option value="">Futures (CME)…</option>
          {INSTRUMENTS.filter((i) => i.kind === "futures").map((i) => <option key={i.id} value={i.id}>{i.label} · {i.name}</option>)}
        </Select>
        <Segmented ariaLabel="Timeframe" value={tf} onChange={setTf} options={TIMEFRAMES.map((t) => ({ value: t.id, label: t.id }))} />
        <Segmented ariaLabel="View" value={mode} onChange={setMode} options={[{ value: "footprint", label: "Footprint" }, { value: "heatmap", label: "Heatmap" }]} />
        <Select aria-label="Price grouping" value={groupSel} onChange={(e) => setGroupSel(e.target.value)} className="w-auto">
          <option value="auto">Grouping: auto{stats.grouping ? ` (${stats.grouping})` : ""}</option>
          {inst.groupings.map((g) => <option key={g} value={String(g)}>Grouping: {g}</option>)}
        </Select>
        <Select aria-label="Imbalance ratio" value={String(ratio)} onChange={(e) => setRatio(+e.target.value)} className="w-auto">
          {[2, 2.5, 3, 4, 5].map((r) => <option key={r} value={r}>Imbalance {r}×</option>)}
        </Select>
        <Button size="sm" variant="ghost" icon={<Crosshair size={14} />} onClick={() => recenter.current()}>Re-centre</Button>
      </div>

      {/* header stats */}
      {inst.live && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px]">
          <span className="flex items-center gap-2 font-medium text-text"><span className={cx("h-2 w-2 rounded-full", dot)} />{inst.name} · {status === "live" ? "Live" : status === "error" ? "Couldn't load" : status === "offline" ? "Offline" : "Connecting…"}</span>
          <span className="text-text-2">Last <b className="num text-text">{stats.last?.toFixed(dec) ?? "—"}</b></span>
          <span className="text-text-2">Bar Δ <b className={cx("num", stats.barDelta >= 0 ? "text-pos" : "text-neg")}>{stats.barDelta > 0 ? "+" : ""}{fmtVol(stats.barDelta)}</b></span>
          <span className="text-text-2">CVD <b className={cx("num", stats.sessionDelta >= 0 ? "text-pos" : "text-neg")}>{stats.sessionDelta > 0 ? "+" : ""}{fmtVol(stats.sessionDelta)}</b></span>
          <span className="text-text-2">Bar volume <b className="num text-text">{fmtVol(stats.vol)} {inst.unit}</b></span>
          <span className="text-text-2">Trades/s <b className="num text-text">{stats.tps}</b></span>
        </div>
      )}

      {/* chart */}
      <div className="relative h-[calc(100vh-300px)] min-h-[520px] overflow-hidden rounded-2xl border border-line bg-card">
        {inst.live ? (
          <OrderFlowChart data={data} mode={mode} version={version} onCenter={setCenter} />
        ) : (
          <div className="grid h-full place-items-center p-6">
            <div className="max-w-md text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-card-2 text-text"><Lock size={20} /></span>
              <p className="mt-4 text-[17px] font-semibold text-text">{inst.label} order flow needs your Rithmic login</p>
              <p className="mt-2 text-[14px] leading-relaxed text-text-2">CME licenses its futures data, so LEDGR can't send it to you. Soon you'll sign in with the Rithmic login from your broker or prop firm, and LEDGR will draw your own data feed: footprint, delta, CVD and the book for {inst.label}.</p>
              <p className="mt-3 text-[12.5px] text-muted">Until then, try the same tools live on BTC, ETH or SOL.</p>
              <Button className="mt-4" variant="accent" onClick={() => setInstId("BTCUSDT")}>Show BTC live</Button>
            </div>
          </div>
        )}
      </div>
      <p className="text-[12px] leading-relaxed text-muted">
        Footprint: selling × buying volume at each price (by the side that crossed the spread). Bold green/red: diagonal imbalance at {ratio}× or more; a bar on the right edge: 3+ stacked. Box: the bar&apos;s point of control.
        Scroll to zoom, Shift+scroll to move back in time, Ctrl+scroll for row height, drag to pan, double-click to re-centre. Crypto data: Binance public market data, straight to your browser. Not financial advice.
        {" "}<Link href="/connect" className="underline">Futures through Rithmic</Link> is coming.
      </p>
    </div>
  );
}

export default function OrderFlowPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageIntro title={<span className="flex items-center gap-2">Order Flow <PlusTag level="pro" /></span>} sub="Footprint, delta, CVD, volume profile, the order book and its heatmap, live." />
      <PlanWall level="pro" feature="Order Flow" sub="Footprint charts, delta, CVD, volume profile and the live order book come with LEDGR Pro.">
        <OrderFlow />
      </PlanWall>
    </div>
  );
}
