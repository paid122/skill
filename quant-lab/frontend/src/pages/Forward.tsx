import { useEffect, useState } from "react";
import { api, Dict, fmt, shortTime, signed, toneOf } from "../api";
import Plot, { C } from "../components/Plot";
import { BacktestPicker, Button, Empty, Field, KV, Metric, Panel, Select, Spinner } from "../components/ui";
import { useStore } from "../store";

const SOURCES = [
  { value: "yahoo|MGC=F|MGC", label: "Micro gold futures MGC=F (Yahoo, real CME futures)" },
  { value: "yahoo|GC=F|MGC", label: "Gold futures GC=F (Yahoo), sized as MGC" },
  { value: "binance|PAXGUSDT|XAUUSD", label: "PAXG/USDT gold token (Binance, includes order flow)" },
];

export default function Forward() {
  const { strategies, backtests, toast } = useStore();
  const [list, setList] = useState<Dict[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [data, setData] = useState<Dict | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Dict>({ strategy_id: "", source: SOURCES[0].value, timeframe: "5m", spread: "", baseline: "" });

  const load = () => api.forwardTests().then((l) => { setList(l); if (!sel && l[0]) setSel(l[0].id); });
  useEffect(() => { load(); }, []); // eslint-disable-line
  useEffect(() => { if (!form.strategy_id && strategies[0]) setForm((f) => ({ ...f, strategy_id: strategies[0].id })); }, [strategies]); // eslint-disable-line
  useEffect(() => {
    if (!sel) return;
    setData(null);
    api.forwardTest(sel).then(setData);
    const t = setInterval(() => api.forwardTest(sel).then(setData), 60_000);
    return () => clearInterval(t);
  }, [sel]);

  const create = async () => {
    const [provider, symbol, instrument] = form.source.split("|");
    setBusy(true);
    try {
      const r = await api.createForward({ strategy_id: form.strategy_id, provider, symbol, instrument, timeframe: form.timeframe,
        execution: form.spread !== "" ? { spread: Number(form.spread) } : {}, baseline_backtest_id: form.baseline || null });
      await load(); setSel(r.forward.id); setData(r);
      toast("Forward test started: rules frozen, tracking new candles every 5 minutes");
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const refresh = async () => {
    if (!sel) return;
    setBusy(true);
    try { setData(await api.updateForward(sel)); load(); } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  const f = data?.forward;
  const cmp = data?.comparison;
  const m = data?.metrics || {};
  return (
    <div className="grid gap-4 2xl:grid-cols-[360px,1fr]">
      <div className="space-y-4">
        <Panel title="Start a forward test" sub="The strategy is frozen at the moment you start. Only candles that close AFTER that moment count.">
          <div className="grid gap-2.5">
            <Field label="Strategy (saved)"><Select value={form.strategy_id} onChange={(v) => setForm({ ...form, strategy_id: v })} options={strategies.map((s) => ({ value: s.id, label: `${s.name} (v${s.version})` }))} /></Field>
            <Field label="Live market data"><Select value={form.source} onChange={(v) => setForm({ ...form, source: v })} options={SOURCES} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Timeframe"><Select value={form.timeframe} onChange={(v) => setForm({ ...form, timeframe: v })} options={["5m", "15m", "1h"]} /></Field>
              <Field label="Spread (blank = default)"><input className="num" value={form.spread} onChange={(e) => setForm({ ...form, spread: e.target.value })} /></Field>
            </div>
            <Field label="Compare against backtest" hint="The historical run whose results the forward test should confirm">
              <select value={form.baseline} onChange={(e) => setForm({ ...form, baseline: e.target.value })}>
                <option value="">none</option>
                {backtests.map((b) => <option key={b.id} value={b.id}>{b.strategy_name} · {b.dataset_name} · {b.summary?.total_trades} trades</option>)}
              </select>
            </Field>
            <Button kind="primary" onClick={create} disabled={busy || !form.strategy_id}>Freeze rules &amp; start</Button>
            <div className="text-2xs text-mute leading-snug">
              Keep the Quant Lab server running: it checks for new candles every 5 minutes and stores them, so the record keeps growing beyond
              Yahoo's 60-day limit. If the server was off, missed candles are filled in on the next update (still out-of-sample, because the rules were frozen first).
            </div>
          </div>
        </Panel>
        <Panel title="Forward tests" pad={false}>
          {!list.length ? <div className="p-3 text-sub text-[12px]">None yet.</div> : list.map((x) => (
            <button key={x.id} onClick={() => setSel(x.id)} className={`w-full text-left px-3 py-2 border-b border-hair text-[12px] ${sel === x.id ? "bg-bull-soft/50" : "hover:bg-hair"}`}>
              <div className="flex items-center gap-2"><span className={`w-1.5 h-1.5 rounded-full ${x.status === "active" ? "bg-bull" : "bg-mute"}`} /><span className="truncate">{x.name}</span></div>
              <div className="text-2xs text-mute">since {x.frozen_at.slice(0, 16)} · {x.summary?.trades ?? 0} trades · {signed(x.summary?.net_r, 2)}R</div>
            </button>
          ))}
        </Panel>
      </div>

      <div className="space-y-4 min-w-0">
        {!sel ? <Empty title="No forward test selected">Start one on the left. It answers: does the strategy keep behaving like its backtest on data it has never seen?</Empty>
          : !data || !f ? <Spinner label="Loading…" /> : (
            <>
              <Panel title={f.name} sub={<span className="num">{f.id} · {f.symbol} {f.timeframe} · rules frozen {f.frozen_at} UTC · {f.status}</span>}
                actions={<>
                  <Button small onClick={refresh} disabled={busy}>{busy ? "Updating…" : "Update now"}</Button>
                  <Button small onClick={async () => { await api.forwardStatus(f.id, f.status === "active" ? "stopped" : "active"); refresh(); }}>{f.status === "active" ? "Pause" : "Resume"}</Button>
                  <Button small kind="ghost" onClick={async () => { if (!confirm("Delete this forward test and its stored candles?")) return; await api.deleteForward(f.id); setSel(null); setData(null); load(); }}>Delete</Button>
                </>}>
                <KV rows={[["Stored candles", `${fmt(data.bars, 0)} (${shortTime(data.first_bar)} → ${shortTime(data.last_bar)} UTC)`],
                  ["Last update", shortTime(f.last_update)], ["Signals since freeze", data.signals_seen ?? 0]]} />
                {f.last_error && <div className="mt-2 text-[12px] text-bear">Last update failed: {f.last_error}. Stored history is kept; it will retry.</div>}
                {data.note && <div className="mt-2 text-[12px] text-sub">{data.note}</div>}
                {data.position && (
                  <div className="mt-3 border border-line rounded p-2.5 text-[12px]">
                    <b className="font-medium">Open paper position:</b> {data.position.direction} from {shortTime(data.position.entry_time)} at {fmt(data.position.entry_price, 2)},
                    stop {fmt(data.position.stop, 2)}, target {fmt(data.position.target, 2)} · <span className={toneOf(data.position.unrealized_r)}>{signed(data.position.unrealized_r, 2)}R</span> unrealised
                  </div>
                )}
              </Panel>
              <Panel title="Forward results vs backtest">
                <div className="grid grid-cols-2 md:grid-cols-6 gap-0.5">
                  <Metric label="Forward trades" value={m.total_trades ?? 0} d={0} />
                  <Metric label="Forward win rate" value={m.win_rate} d={1} suffix="%" />
                  <Metric label="Forward expectancy" value={m.expectancy_r} d={3} suffix=" R" tone />
                  <Metric label="Forward net" value={m.net_r} d={2} suffix=" R" tone />
                  <Metric label="Backtest expectancy" value={cmp?.baseline_mean_r} d={3} suffix=" R" tone />
                  <Metric label="Within expected range?" value={cmp?.consistent === undefined || cmp?.consistent === null ? "need ≥5 trades" : cmp.consistent ? "yes" : "NO"}
                    sub={cmp?.forward_percentile !== undefined ? `${fmt(cmp.forward_percentile, 0)}th percentile of backtest paths` : undefined} />
                </div>
                {!f.baseline_backtest_id && <div className="text-[12px] text-sub mt-2">No backtest selected for comparison.</div>}
                {cmp?.band && (
                  <Plot height={280} data={[
                    { x: cmp.band.step, y: cmp.band.p95, type: "scatter", mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
                    { x: cmp.band.step, y: cmp.band.p5, type: "scatter", mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(219,39,119,0.14)", name: "backtest 5–95% range" },
                    { x: cmp.band.step, y: cmp.band.p50, type: "scatter", mode: "lines", line: { color: C.bull, dash: "dot" }, name: "backtest median" },
                    { x: cmp.band.step, y: data.equity.cum_r, type: "scatter", mode: "lines+markers", line: { color: C.ink, width: 2 }, name: "forward (actual)" },
                  ]} layout={{ xaxis: { title: { text: "forward trade #" } }, yaxis: { title: { text: "cumulative R" } } }} />
                )}
                <div className="text-2xs text-mute mt-1">If the black line leaves the pink band, the strategy is behaving worse (or better) than its backtest suggested, a sign the backtest edge may not be real.</div>
              </Panel>
              <Panel title="Forward trades" pad={false}>
                {!data.trades?.length ? <div className="p-3 text-sub text-[12px]">No completed trades yet. Selective strategies can go weeks without a setup; a meaningful forward record (30+ trades) usually takes months.</div> : (
                  <div className="overflow-x-auto scroll-thin">
                    <table className="data text-[12px]">
                      <thead><tr><th>#</th><th>Side</th><th>Entry</th><th>Exit</th><th>Reason</th><th className="text-right">R</th><th>First seen by server</th></tr></thead>
                      <tbody>{data.trades.map((t: Dict) => (
                        <tr key={t.id}><td className="num text-sub">{t.id}</td><td className={t.direction === "long" ? "text-bull" : "text-bear"}>{t.direction}</td>
                          <td className="num">{shortTime(t.entry_time)} @ {fmt(t.entry_price, 2)}</td><td className="num">{shortTime(t.exit_time)} @ {fmt(t.exit_price, 2)}</td>
                          <td className="text-sub">{t.exit_reason.replace(/_/g, " ")}</td><td className={`num text-right ${toneOf(t.r_multiple)}`}>{signed(t.r_multiple, 2)}</td>
                          <td className="num text-sub">{shortTime(t.first_seen)}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Panel>
            </>
          )}
      </div>
    </div>
  );
}
