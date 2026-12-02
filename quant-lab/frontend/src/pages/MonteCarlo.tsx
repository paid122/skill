import { useEffect, useState } from "react";
import { api, Dict, fmt } from "../api";
import Plot, { C } from "../components/Plot";
import { Button, Empty, Field, Metric, Num, Panel, Select, SimulatedNote, Spinner, downloadUrl } from "../components/ui";
import { useStore } from "../store";

export default function MonteCarlo() {
  const { activeBacktest, bundle, toast, go } = useStore();
  const [cfg, setCfg] = useState<Dict>({ sims: 1000, method: "bootstrap", block_size: 10, n_trades: null, seed: 42, risk_pct: 1, initial_capital: 100000, dd_threshold_r: 10, dd_threshold_pct: 20, ruin_pct: 50 });
  const [res, setRes] = useState<Dict | null>(null);
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<Dict[]>([]);
  const set = (k: string, v: any) => setCfg((c) => ({ ...c, [k]: v }));

  useEffect(() => {
    setRes(null);
    if (activeBacktest) api.simulations(activeBacktest).then(setHistory);
  }, [activeBacktest]);
  if (!activeBacktest || !bundle) return <Empty title="Select a backtest" action={<Button onClick={() => go("backtester")}>Run one</Button>}>Monte Carlo resamples the trades of a historical backtest.</Empty>;
  const n = bundle.metrics.total_trades;

  const run = async () => {
    setRunning(true);
    try {
      const r = await api.montecarlo({ backtest_id: activeBacktest, ...cfg, n_trades: cfg.n_trades || null });
      setRes(r);
      api.simulations(activeBacktest).then(setHistory);
    } catch (e: any) { toast(e.message, "err"); } finally { setRunning(false); }
  };

  return (
    <div className="grid gap-4 2xl:grid-cols-[320px,1fr]">
      <div className="space-y-4">
        <Panel title="Simulation setup" sub={`Source: ${n} historical trades from ${bundle.backtest.strategy_name}`}>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Simulations"><Select value={String(cfg.sims)} onChange={(v) => set("sims", Number(v))} options={["100", "500", "1000", "5000", "10000"]} /></Field>
            <Field label="Method"><Select value={cfg.method} onChange={(v) => set("method", v)} options={[{ value: "bootstrap", label: "Standard bootstrap" }, { value: "block", label: "Block bootstrap" }, { value: "shuffle", label: "Shuffle (sequence only)" }]} /></Field>
            {cfg.method === "block" && <Field label="Block size (trades)"><Num value={cfg.block_size} onChange={(v) => set("block_size", v)} /></Field>}
            <Field label="Trades per path" hint={`blank = ${n}`}><Num value={cfg.n_trades} onChange={(v) => set("n_trades", v)} /></Field>
            <Field label="Random seed" hint="same seed → same result"><Num value={cfg.seed} onChange={(v) => set("seed", v)} /></Field>
            <Field label="Risk per trade %" hint="for the equity paths"><Num value={cfg.risk_pct} onChange={(v) => set("risk_pct", v)} /></Field>
            <Field label="Initial capital"><Num value={cfg.initial_capital} onChange={(v) => set("initial_capital", v)} /></Field>
            <Field label="Drawdown threshold (R)"><Num value={cfg.dd_threshold_r} onChange={(v) => set("dd_threshold_r", v)} /></Field>
            <Field label="Drawdown threshold (%)"><Num value={cfg.dd_threshold_pct} onChange={(v) => set("dd_threshold_pct", v)} /></Field>
            <Field label="Ruin level (% loss)"><Num value={cfg.ruin_pct} onChange={(v) => set("ruin_pct", v)} /></Field>
            <div className="col-span-2 flex items-center gap-3"><Button kind="primary" onClick={run} disabled={running || n < 5}>Run simulation</Button>{running && <Spinner label="Simulating…" />}</div>
            {n < 5 && <div className="col-span-2 text-[12px] text-bear">At least 5 trades are needed.</div>}
          </div>
          <div className="text-2xs text-mute mt-3 leading-snug">
            Bootstrap: i.i.d. resampling with replacement. Block bootstrap: resamples consecutive runs of trades, preserving streakiness. Shuffle: reorders the actual trades (the total is fixed; only the path and drawdowns change).
          </div>
        </Panel>
        <Panel title="Previous simulations" pad={false}>
          {!history.length ? <div className="p-3 text-sub text-[12px]">None for this backtest.</div> : history.map((h) => (
            <button key={h.id} className="w-full text-left px-3 py-1.5 border-b border-hair hover:bg-hair text-[12px]" onClick={() => api.simulation(h.id).then(setRes)}>
              <div className="num">{h.config.sims.toLocaleString()} × {h.config.method} · seed {h.config.seed}</div>
              <div className="text-2xs text-mute">{h.created_at.slice(0, 16)} · median {fmt(h.summary.median_r, 1)}R · P(neg) {fmt(100 * h.summary.prob_negative, 1)}%</div>
            </button>
          ))}
        </Panel>
      </div>
      <div className="space-y-4 min-w-0">
        {!res ? <Empty title="No simulation yet">Configure and run a simulation. Results are clearly separated from historical results.</Empty> : <Results res={res} bid={activeBacktest} />}
      </div>
    </div>
  );
}

function Results({ res, bid }: { res: Dict; bid: string }) {
  const c = res.config;
  const steps = res.fan.steps;
  const band = (key: "r" | "equity", lo: string, hi: string, fill: string) => [
    { x: steps, y: res.fan[key][hi], type: "scatter", mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
    { x: steps, y: res.fan[key][lo], type: "scatter", mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: fill, name: `${lo.slice(1)}–${hi.slice(1)}th pct` },
  ];
  const fan = (key: "r" | "equity") => [
    ...res.paths[key].slice(0, 30).map((p: number[], i: number) => ({ x: steps, y: p, type: "scatter", mode: "lines", line: { color: "rgba(161,161,170,0.25)", width: 0.7 }, showlegend: i === 0, name: "sample paths", hoverinfo: "skip" })),
    ...band(key, "p5", "p95", "rgba(219,39,119,0.10)"), ...band(key, "p25", "p75", "rgba(219,39,119,0.22)"),
    { x: steps, y: res.fan[key].p50, type: "scatter", mode: "lines", line: { color: C.bull, width: 1.6 }, name: "median (simulated)" },
    ...(res.historical_path[key] ? [{ x: steps, y: res.historical_path[key], type: "scatter", mode: "lines", line: { color: C.ink, width: 1.8 }, name: "historical (actual)" }] : []),
  ];
  const hist = (vals: number[], hv: number, title: string, color = C.bear) => (
    <Plot height={210} data={[{ x: vals, type: "histogram", marker: { color }, nbinsx: 60, name: "simulated" }]}
      layout={{ shapes: [{ type: "line", x0: hv, x1: hv, yref: "paper", y0: 0, y1: 1, line: { color: C.ink, width: 2 } }],
        annotations: [{ x: hv, yref: "paper", y: 1, text: "historical", showarrow: false, font: { size: 10, color: C.ink }, xanchor: "left" }],
        xaxis: { title: { text: title } }, margin: { l: 44, r: 10, t: 14, b: 36 } }} />
  );
  const rows: [string, string, Dict, number, string][] = [
    ["Final result", "R", res.final_r, 1, ""], ["Ending balance", "", res.final_equity, 0, ""], ["Max drawdown", "R", res.max_dd_r, 1, ""],
    ["Max drawdown", "%", res.max_dd_pct, 1, "%"], ["Longest losing streak", "trades", res.max_losing_streak, 0, ""],
  ];
  return (
    <>
      <SimulatedNote>{`${c.sims.toLocaleString()} ${c.method} paths of ${c.n_trades} trades, resampled from ${c.historical_trades} historical trades · seed ${c.seed} (reproducible). Black lines/markers show the actual historical sequence for reference.`}</SimulatedNote>
      <Panel title="Outcome probabilities" actions={<>
        <Button small onClick={() => downloadUrl(`/api/simulations/${res.simulation.id}/export.csv`)}>Export CSV</Button>
        <Button small onClick={() => downloadUrl(`/api/backtests/${bid}/export/report.pdf?simulation_id=${res.simulation.id}`)}>PDF with MC</Button>
      </>}>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-0.5">
          <Metric label="Median outcome" value={res.median_r} d={1} suffix=" R" tone />
          <Metric label="Best case" value={res.best_case_r} d={1} suffix=" R" tone />
          <Metric label="Worst case" value={res.worst_case_r} d={1} suffix=" R" tone />
          <Metric label="P(negative result)" value={100 * res.prob_negative} d={1} suffix="%" />
          <Metric label={`P(DD ≥ ${c.dd_threshold_r}R)`} value={100 * res.prob_dd_r_exceeds} d={1} suffix="%" />
          <Metric label={`P(DD ≥ ${c.dd_threshold_pct}%)`} value={100 * res.prob_dd_pct_exceeds} d={1} suffix="%" />
          <Metric label={`P(ruin: −${c.ruin_pct}%)`} value={100 * res.prob_ruin} d={2} suffix="%" />
          <Metric label="Max simulated DD" value={res.max_dd_r.max} d={1} suffix=" R" />
          <Metric label="Expected losing streak" value={res.expected_losing_streak} d={1} suffix=" trades" />
          <Metric label="Historical final" value={res.historical.final_r} d={1} suffix=" R" tone />
          <Metric label="Historical max DD" value={res.historical.max_dd_r} d={1} suffix=" R" />
          <Metric label="Historical losing streak" value={res.historical.max_losing_streak} d={0} />
        </div>
        <div className="overflow-x-auto scroll-thin mt-3">
          <table className="data text-[12px]">
            <thead><tr><th>Simulated</th><th>Unit</th><th className="text-right">5th</th><th className="text-right">25th</th><th className="text-right">Median</th><th className="text-right">75th</th><th className="text-right">95th</th><th className="text-right">Mean</th></tr></thead>
            <tbody>{rows.map(([l, u, q, d, s]) => (
              <tr key={l + u}><td>{l}</td><td className="text-sub">{u}</td>{["p5", "p25", "p50", "p75", "p95", "mean"].map((p) => <td key={p} className="num text-right">{fmt(q[p], d, s)}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </Panel>
      <div className="grid xl:grid-cols-2 gap-4">
        <Panel title="Simulated cumulative R paths"><Plot height={320} data={fan("r")} layout={{ xaxis: { title: { text: "trade #" } }, yaxis: { title: { text: "cumulative R" } } }} /></Panel>
        <Panel title={`Simulated equity paths (${c.risk_pct}% risk, compounding)`}><Plot height={320} data={fan("equity")} layout={{ xaxis: { title: { text: "trade #" } }, yaxis: { title: { text: "equity" } } }} /></Panel>
      </div>
      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
        <Panel title="Ending result">{hist(res.distributions.final_r, res.historical.final_r, "final R", C.bull)}</Panel>
        <Panel title="Maximum drawdown">{hist(res.distributions.max_dd_r, res.historical.max_dd_r, "max DD (R)")}</Panel>
        <Panel title="Longest losing streak">{hist(res.distributions.max_losing_streak, res.historical.max_losing_streak, "trades")}</Panel>
        <Panel title="Ending balance">{hist(res.distributions.final_equity, res.historical.final_equity, "equity", C.bull)}</Panel>
      </div>
    </>
  );
}
