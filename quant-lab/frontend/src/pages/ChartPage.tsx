import { useEffect, useMemo, useState } from "react";
import { api, Dict, fmt, shortTime, signed, toneOf } from "../api";
import Candles from "../components/Candles";
import { Button, DatasetPicker, Empty, KV, Panel, Select, Spinner, Tabs } from "../components/ui";
import { useStore } from "../store";

const toSec = (s: string) => Math.floor(new Date(s.replace(" ", "T") + "Z").getTime() / 1000);

export default function ChartPage() {
  const { activeBacktest, bundle, params, go } = useStore();
  const [mode, setMode] = useState<"backtest" | "explore">(activeBacktest ? "backtest" : "explore");
  return (
    <div className="space-y-3">
      <Tabs value={mode} onChange={setMode} tabs={[{ id: "backtest", label: "Backtest trades" }, { id: "explore", label: "Dataset explorer" }]} />
      {mode === "backtest" ? (activeBacktest && bundle ? <BacktestChart bundle={bundle} initialTrade={params.trade ? Number(params.trade) : null} /> :
        <Empty title="No backtest selected" action={<Button onClick={() => go("backtester")}>Open the backtester</Button>}>Run a backtest to inspect its trades on the chart.</Empty>)
        : <Explorer />}
    </div>
  );
}

function BacktestChart({ bundle, initialTrade }: { bundle: Dict; initialTrade: number | null }) {
  const bid = bundle.backtest.id;
  const [data, setData] = useState<Dict | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(initialTrade);
  const [showSignals, setShowSignals] = useState(true);
  const [hidden, setHidden] = useState<string[]>([]);
  const trades = bundle.trades as Dict[];
  useEffect(() => {
    setData(null); setErr(null);
    api.chart(bid, { limit: 60000 }).then(setData).catch((e) => setErr(e.message));
  }, [bid]);
  useEffect(() => { if (initialTrade) setSel(initialTrade); }, [initialTrade]);

  const t = trades.find((x) => x.id === sel);
  const focus = useMemo(() => {
    if (!t || !data) return null;
    const times: number[] = data.candles.map((c: number[]) => c[0]);
    const ei = Math.max(0, times.findIndex((x) => x >= toSec(t.entry_time)));
    let xi = times.findIndex((x) => x >= toSec(t.exit_time));
    if (xi < 0) xi = times.length - 1;
    const span = Math.max(20, xi - ei);
    const a = times[Math.max(0, ei - Math.round(span * 1.2) - 30)];
    const b = times[Math.min(times.length - 1, xi + Math.round(span * 0.8) + 20)];
    return { from: new Date(a * 1000).toISOString(), to: new Date(b * 1000).toISOString() };
  }, [t, data]);

  if (err) return <Empty title="Chart unavailable">{err}</Empty>;
  if (!data) return <Spinner label="Recomputing strategy series for the chart…" />;
  const idx = t ? trades.indexOf(t) : -1;
  return (
    <div className="grid gap-3 2xl:grid-cols-[1fr,340px]">
      <Panel pad={false} title={`${bundle.backtest.strategy_name} · ${bundle.backtest.dataset_name} · ${data.timeframe}`}
        actions={<>
          <label className="flex items-center gap-1 text-[11.5px] text-sub"><input type="checkbox" checked={showSignals} onChange={(e) => setShowSignals(e.target.checked)} /> raw signals</label>
          {data.plots.map((p: Dict) => (
            <label key={p.id} className="flex items-center gap-1 text-[11.5px] text-sub num"><input type="checkbox" checked={!hidden.includes(p.id)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== p.id) : [...hidden, p.id])} />{p.id}</label>
          ))}
        </>}>
        <Candles candles={data.candles} time={data.time} plots={data.plots} signals={data.signals} trades={trades as any} selectedTrade={sel} onSelectTrade={setSel}
          focus={focus} showSignals={showSignals} hiddenPlots={hidden} height={600} />
        <div className="px-3 py-1.5 border-t border-line text-2xs text-mute">
          Pink arrows = long entries, dark arrows = short entries, squares = exits labelled with net R. Small dots = raw entry signals (including ones ignored while a position was open).
          Dashed lines show the selected trade's stop (dark) and target (pink). Double-click an entry/exit marker to select that trade.
        </div>
      </Panel>
      <div className="space-y-3">
        <Panel title={t ? `Trade #${t.id}` : "Trade inspector"} actions={<>
          <Button small disabled={idx <= 0} onClick={() => setSel(trades[idx - 1].id)}>Prev</Button>
          <Button small disabled={idx < 0 || idx >= trades.length - 1} onClick={() => setSel(trades[idx + 1]?.id ?? trades[0].id)}>Next</Button>
        </>}>
          {!t ? <div className="text-sub text-[12px]">Select a trade from the list to jump to its exact location: candles before entry, the entry candle, the trade's life, the exit and what price did afterwards.</div> : (
            <>
              <div className={`num text-[26px] leading-8 ${toneOf(t.r_multiple)}`}>{signed(t.r_multiple, 2)} R</div>
              <div className="text-[12px] text-sub mb-2">{t.direction} · {t.exit_reason.replace(/_/g, " ")}{t.ambiguous_bar ? " · ambiguous bar (stop assumed first)" : ""}</div>
              <KV rows={[
                ["Signal bar", shortTime(t.signal_time)], ["Entry", `${shortTime(t.entry_time)} @ ${fmt(t.entry_price, 2)}`], ["Exit", `${shortTime(t.exit_time)} @ ${fmt(t.exit_price, 2)}`],
                ["Initial stop", fmt(t.stop_initial, 2)], ["Final stop", fmt(t.stop_final, 2)], ["Target", fmt(t.target, 2)], ["Size", fmt(t.units, 3)],
                ["Risk", fmt(t.risk_amount, 2)], ["Net P&L", fmt(t.pnl_net, 2)], ["Costs", fmt(t.commission + t.spread_cost + t.slippage_cost, 2)],
                ["MFE / MAE", `${fmt(t.mfe_r, 2)}R / ${fmt(t.mae_r, 2)}R`], ["Bars held", t.bars_held], ["Regime", `${t.regime_trend ?? "—"} · ${t.regime_vol ?? "—"} · ${t.regime_dir ?? "—"}`],
              ]} />
            </>
          )}
        </Panel>
        <Panel title={`Trades (${trades.length})`} pad={false}>
          <div className="max-h-[420px] overflow-y-auto scroll-thin">
            <table className="data text-[12px]">
              <thead><tr><th>#</th><th>Entry</th><th>Side</th><th className="text-right">R</th></tr></thead>
              <tbody>{trades.map((x) => (
                <tr key={x.id} className={`clickable ${x.id === sel ? "active" : ""}`} onClick={() => setSel(x.id)}>
                  <td className="num text-sub">{x.id}</td><td className="num">{shortTime(x.entry_time)}</td>
                  <td className={x.direction === "long" ? "text-bull" : "text-bear"}>{x.direction}</td>
                  <td className={`num text-right ${toneOf(x.r_multiple)}`}>{signed(x.r_multiple, 2)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

const QUICK: Dict[] = [
  { id: "ema20", type: "EMA", params: { period: 20 } }, { id: "ema50", type: "EMA", params: { period: 50 } },
  { id: "vwap", type: "VWAP", params: {} }, { id: "bb", type: "BBANDS", params: {} }, { id: "rsi14", type: "RSI", params: { period: 14 } },
  { id: "macd", type: "MACD", params: {} }, { id: "atr14", type: "ATR", params: { period: 14 } }, { id: "sw", type: "SWINGS", params: {} },
  { id: "sr", type: "SR", params: {} }, { id: "don", type: "DONCHIAN", params: {} },
];

function Explorer() {
  const { meta, activeDataset, setActiveDataset, datasets } = useStore();
  const ds = datasets.find((d) => d.id === activeDataset);
  const [tf, setTf] = useState<string>("");
  const [on, setOn] = useState<string[]>(["ema20", "ema50"]);
  const [data, setData] = useState<Dict | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!activeDataset) return;
    setData(null); setErr(null);
    api.preview({ dataset_id: activeDataset, timeframe: tf || null, indicators: QUICK.filter((q) => on.includes(q.id)), limit: 30000 }).then(setData).catch((e) => setErr(e.message));
  }, [activeDataset, tf, on]);
  if (!datasets.length) return <Empty title="No data">Import a dataset first.</Empty>;
  return (
    <Panel pad={false} title={<div className="flex items-center gap-2"><DatasetPicker value={activeDataset} onChange={setActiveDataset} className="text-[12px]" />
      <Select value={tf} onChange={setTf} className="w-28 text-[12px]" options={[{ value: "", label: ds?.timeframe ?? "native" }, ...(meta?.timeframes || []).filter((t) => !ds || (meta!.timeframes.indexOf(t) > meta!.timeframes.indexOf(ds.timeframe))).map((t) => ({ value: t, label: t }))]} /></div>}
      actions={<div className="flex flex-wrap gap-2">{QUICK.map((q) => (
        <label key={q.id} className="flex items-center gap-1 text-[11.5px] text-sub"><input type="checkbox" checked={on.includes(q.id)} onChange={(e) => setOn(e.target.checked ? [...on, q.id] : on.filter((x) => x !== q.id))} />{q.id}</label>
      ))}</div>}>
      {err ? <div className="p-4"><Empty title="Error">{err}</Empty></div> : !data ? <div className="p-4"><Spinner label="Loading candles…" /></div> :
        <Candles candles={data.candles} time={data.time} plots={data.plots} height={620} autoScrollEnd />}
    </Panel>
  );
}
