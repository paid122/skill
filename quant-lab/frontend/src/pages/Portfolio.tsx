import { useState } from "react";
import { api, Dict, fmt } from "../api";
import Plot, { C, pinkScale } from "../components/Plot";
import { Button, ClassBadge, Empty, Field, Metric, Num, Panel, Select, Spinner } from "../components/ui";
import { useStore } from "../store";

export default function Portfolio() {
  const { backtests, toast } = useStore();
  const [sel, setSel] = useState<string[]>([]);
  const [cfg, setCfg] = useState<Dict>({ method: "equal", base_risk_pct: 0.5, sizing: "fixed_fractional", initial_capital: 100000 });
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [res, setRes] = useState<Dict | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      setRes(await api.portfolio({ backtest_ids: sel, ...cfg, weights: cfg.method === "custom" ? sel.map((id) => weights[id] ?? 1) : null }));
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-4 2xl:grid-cols-[420px,1fr]">
      <Panel title="Portfolio construction" sub="Combine backtests (strategies and/or markets). Trade R-multiples are booked on their exit day and scaled by the allocated risk.">
        <div className="max-h-[300px] overflow-y-auto scroll-thin border border-line rounded mb-3">
          {!backtests.length && <div className="p-3 text-sub text-[12px]">Run backtests first.</div>}
          {backtests.map((b) => (
            <label key={b.id} className="flex items-center gap-2 px-2.5 py-1.5 border-b border-hair text-[12px] cursor-pointer hover:bg-hair">
              <input type="checkbox" checked={sel.includes(b.id)} onChange={(e) => setSel(e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id))} />
              <div className="min-w-0 flex-1"><div className="truncate">{b.strategy_name}</div><div className="text-2xs text-mute truncate">{b.dataset_name} · {b.summary?.total_trades} trades · {b.id}</div></div>
              <ClassBadge cls={b.classification} />
              {cfg.method === "custom" && sel.includes(b.id) && (
                <input className="num w-14" type="number" step="any" value={weights[b.id] ?? 1} onClick={(e) => e.preventDefault()} onChange={(e) => setWeights({ ...weights, [b.id]: Number(e.target.value) })} />
              )}
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Capital allocation"><Select value={cfg.method} onChange={(v) => setCfg({ ...cfg, method: v })} options={[
            { value: "equal", label: "Equal weight" }, { value: "inverse_vol", label: "Volatility-adjusted (1/σ)" }, { value: "risk_parity", label: "Equal risk contribution" }, { value: "custom", label: "Custom weights" }]} /></Field>
          <Field label="Position sizing"><Select value={cfg.sizing} onChange={(v) => setCfg({ ...cfg, sizing: v })} options={[{ value: "fixed_fractional", label: "Fixed fractional (compounding)" }, { value: "fixed", label: "Fixed size (no compounding)" }]} /></Field>
          <Field label="Base risk per trade %" hint="at weight 1/N"><Num value={cfg.base_risk_pct} onChange={(v) => setCfg({ ...cfg, base_risk_pct: v })} /></Field>
          <Field label="Initial capital"><Num value={cfg.initial_capital} onChange={(v) => setCfg({ ...cfg, initial_capital: v })} /></Field>
          <div className="col-span-2 flex items-center gap-3"><Button kind="primary" onClick={run} disabled={busy || !sel.length}>Build portfolio</Button>{busy && <Spinner />}</div>
        </div>
      </Panel>
      <div className="space-y-4 min-w-0">
        {!res ? <Empty title="No portfolio yet">Select two or more backtests to measure diversification, correlation and risk contribution.</Empty> : (
          <>
            <Panel title="Portfolio metrics">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-0.5">
                <Metric label="Return" value={res.metrics.return_pct} d={1} suffix="%" tone />
                <Metric label="CAGR" value={res.metrics.cagr_pct} d={1} suffix="%" tone />
                <Metric label="Volatility (ann.)" value={res.metrics.vol_annual_pct} d={1} suffix="%" />
                <Metric label="Sharpe (ann.)" value={res.metrics.sharpe} d={2} tone />
                <Metric label="Sortino (ann.)" value={res.metrics.sortino} d={2} tone />
                <Metric label="Max drawdown" value={res.metrics.max_dd_pct} d={1} suffix="%" />
                <Metric label="Diversification ratio" value={res.metrics.diversification_ratio} d={2} sub="Σ σᵢ ÷ σ portfolio" />
                <Metric label="Avg standalone Sharpe" value={res.metrics.avg_standalone_sharpe} d={2} />
                <Metric label="Avg pairwise correlation" value={res.metrics.avg_pairwise_corr} d={2} />
                <Metric label="Final equity" value={res.metrics.final_equity} d={0} />
              </div>
            </Panel>
            <Panel title="Portfolio equity vs components">
              <Plot height={320} data={[
                ...Object.entries(res.individual_equity).map(([n, y]: [string, any], i) => ({ x: res.time, y, type: "scatter", mode: "lines", name: n, line: { color: C.series[(i + 2) % 8], width: 0.9 }, opacity: 0.7 })),
                { x: res.time, y: res.equity, type: "scatter", mode: "lines", name: "Portfolio", line: { color: C.ink, width: 2 } },
              ]} />
              <Plot height={140} data={[{ x: res.time, y: res.drawdown_pct, type: "scatter", mode: "lines", fill: "tozeroy", line: { color: C.bull, width: 0.8 }, fillcolor: C.bullSoft, name: "drawdown %" }]}
                layout={{ margin: { l: 52, r: 16, t: 4, b: 24 }, yaxis: { title: { text: "DD %" } } }} />
            </Panel>
            <div className="grid xl:grid-cols-2 gap-4">
              <Panel title="Correlation of daily R">
                <Plot height={300} data={[{ z: res.correlation.matrix, x: res.names.map((_: string, i: number) => `S${i + 1}`), y: res.names.map((_: string, i: number) => `S${i + 1}`), type: "heatmap",
                  colorscale: pinkScale, zmin: -1, zmax: 1, text: res.correlation.matrix.map((r: number[]) => r.map((v) => v.toFixed(2))), texttemplate: "%{text}" }]} layout={{ yaxis: { autorange: "reversed" }, margin: { l: 36, r: 8, t: 8, b: 30 } }} />
              </Panel>
              <Panel title="Capital allocation and risk contribution">
                <Plot height={300} data={[
                  { x: res.strategies.map((_: Dict, i: number) => `S${i + 1}`), y: res.strategies.map((s: Dict) => 100 * s.weight), type: "bar", name: "capital weight %", marker: { color: C.mute } },
                  { x: res.strategies.map((_: Dict, i: number) => `S${i + 1}`), y: res.strategies.map((s: Dict) => s.risk_contribution_pct), type: "bar", name: "risk contribution %", marker: { color: C.bull } },
                ]} layout={{ barmode: "group" }} />
              </Panel>
            </div>
            <Panel title="Components" pad={false}>
              <table className="data text-[12px]">
                <thead><tr><th>#</th><th>Backtest</th><th className="text-right">Weight</th><th className="text-right">Risk / trade</th><th className="text-right">Trades</th><th className="text-right">Net R</th><th className="text-right">Sharpe</th><th className="text-right">Max DD %</th><th className="text-right">Risk contrib.</th></tr></thead>
                <tbody>{res.strategies.map((s: Dict, i: number) => (
                  <tr key={i}><td className="num text-sub">S{i + 1}</td><td>{s.name}</td><td className="num text-right">{fmt(100 * s.weight, 1)}%</td><td className="num text-right">{fmt(s.risk_per_trade_pct, 2)}%</td>
                    <td className="num text-right">{s.trades}</td><td className="num text-right">{fmt(s.net_r, 1)}</td><td className="num text-right">{fmt(s.sharpe, 2)}</td><td className="num text-right">{fmt(s.max_dd_pct, 1)}</td><td className="num text-right">{fmt(s.risk_contribution_pct, 1)}%</td></tr>
                ))}</tbody>
              </table>
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
