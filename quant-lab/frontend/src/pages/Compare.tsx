import { useState } from "react";
import { api, Dict, fmt, signed, toneOf } from "../api";
import Plot, { C, pinkScale } from "../components/Plot";
import { Button, ClassBadge, DatasetPicker, Empty, Field, Num, Panel, Select, Spinner } from "../components/ui";
import { useStore } from "../store";

export default function Compare() {
  const { strategies, activeDataset, setActiveDataset, refresh, toast, datasets } = useStore();
  const [picked, setPicked] = useState<string[]>([]);
  const [cfg, setCfg] = useState<Dict>({ start: "", end: "", spread: null, slippage: 0, commission_per_unit: null, initial_capital: 100000, baseline: 0 });
  const [res, setRes] = useState<Dict | null>(null);
  const [running, setRunning] = useState(false);
  const ds = datasets.find((d) => d.id === activeDataset);

  const run = async () => {
    setRunning(true); setRes(null);
    try {
      const r = await api.compare({ items: picked.map((id) => ({ strategy_id: id })), dataset_id: activeDataset, start: cfg.start || null, end: cfg.end || null,
        baseline: cfg.baseline, execution: { spread: cfg.spread, slippage: cfg.slippage, commission_per_unit: cfg.commission_per_unit, initial_capital: cfg.initial_capital } });
      setRes(r);
      refresh(["backtests"]);
    } catch (e: any) { toast(e.message, "err"); } finally { setRunning(false); }
  };

  const cols: [string, string, number, boolean?][] = [["trades", "Trades", 0], ["win_rate", "Win %", 1], ["expectancy_r", "Expectancy R", 3, true], ["profit_factor", "PF", 2],
    ["max_drawdown_r", "Max DD R", 1], ["net_r", "Net R", 1, true], ["sharpe_annual", "Sharpe", 2, true], ["sortino_annual", "Sortino", 2, true],
    ["is_expectancy_r", "IS exp.", 3, true], ["oos_expectancy_r", "Hold-out exp.", 3, true], ["positive_months_pct", "+ months %", 0], ["stability_rolling_std", "Rolling σ", 3], ["trades_per_month", "Trades/mo", 1], ["p_value", "p-value", 4]];
  const best = (k: string, hi = true) => res ? res.rows.reduce((a: number, r: Dict, i: number) => ((r[k] ?? -Infinity) * (hi ? 1 : -1) > (res.rows[a][k] ?? -Infinity) * (hi ? 1 : -1) ? i : a), 0) : -1;

  return (
    <div className="space-y-4">
      <Panel title="Comparison set" sub="All strategies run on the same dataset, date range and execution assumptions.">
        <div className="grid lg:grid-cols-[1fr,420px] gap-4">
          <div>
            <div className="text-[11.5px] text-sub mb-1">Strategies (pick 2 or more; the first picked is the baseline for tests)</div>
            {!strategies.length ? <div className="text-sub text-[12px]">Save strategies in the Builder first.</div> : (
              <div className="flex flex-wrap gap-1.5">
                {strategies.map((s) => {
                  const i = picked.indexOf(s.id);
                  return (
                    <button key={s.id} onClick={() => setPicked(i >= 0 ? picked.filter((x) => x !== s.id) : [...picked, s.id])}
                      className={`px-2.5 py-1 rounded border text-[12px] ${i >= 0 ? "border-ink bg-ink text-white" : "border-line hover:border-ink"}`}>
                      {i >= 0 && <span className="num mr-1 text-bull">{String.fromCharCode(65 + i)}</span>}{s.name}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="text-2xs text-mute mt-2">To test whether a confirmation filter helps, save two versions of a strategy (with and without the filter) and compare them: the Welch test and bootstrap CI below measure whether the difference in expectancy is distinguishable from noise.</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Dataset" className="col-span-2"><DatasetPicker value={activeDataset} onChange={setActiveDataset} /></Field>
            <Field label="From"><input type="date" value={cfg.start} onChange={(e) => setCfg({ ...cfg, start: e.target.value })} /></Field>
            <Field label="To"><input type="date" value={cfg.end} onChange={(e) => setCfg({ ...cfg, end: e.target.value })} /></Field>
            <Field label="Spread" hint={`default ${ds ? "of " + ds.instrument : ""}`}><Num value={cfg.spread} onChange={(v) => setCfg({ ...cfg, spread: v })} /></Field>
            <Field label="Slippage"><Num value={cfg.slippage} onChange={(v) => setCfg({ ...cfg, slippage: v })} /></Field>
            <div className="col-span-2 flex items-center gap-3"><Button kind="primary" onClick={run} disabled={running || picked.length < 2 || !activeDataset}>Run comparison</Button>{running && <Spinner label={`Running ${picked.length} backtests…`} />}</div>
          </div>
        </div>
      </Panel>
      {!res ? (!running && <Empty title="Nothing compared yet">Pick strategies and run the comparison.</Empty>) : (
        <>
          {res.note && <div className="text-[12px] text-warn">{res.note}</div>}
          <Panel title="Side by side" pad={false} sub="Best value per column is marked in pink.">
            <div className="overflow-x-auto scroll-thin">
              <table className="data text-[12px]">
                <thead><tr><th>Strategy</th><th>Verdict</th>{cols.map(([k, l]) => <th key={k} className="text-right">{l}</th>)}</tr></thead>
                <tbody>{res.rows.map((r: Dict, i: number) => (
                  <tr key={i}>
                    <td className="font-medium"><span className="num text-bull mr-1">{String.fromCharCode(65 + i)}</span>{r.name}</td>
                    <td><ClassBadge cls={r.classification} /></td>
                    {cols.map(([k, , d, tone]) => {
                      const isBest = ["expectancy_r", "profit_factor", "net_r", "sharpe_annual", "sortino_annual", "oos_expectancy_r", "win_rate"].includes(k) && best(k) === i
                        || (k === "max_drawdown_r" && best(k, false) === i);
                      return <td key={k} className={`num text-right ${tone ? toneOf(r[k]) : ""} ${isBest ? "bg-bull-soft/60" : ""}`}>{fmt(r[k], d)}</td>;
                    })}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Panel>
          <div className="grid xl:grid-cols-[1fr,420px] gap-4">
            <Panel title="Cumulative R">
              <Plot height={320} data={res.curves.map((c: Dict, i: number) => ({ x: c.time, y: c.cum_r, type: "scatter", mode: "lines", name: `${String.fromCharCode(65 + i)} ${c.name}`, line: { color: C.series[i % 8], width: 1.4 } }))} />
            </Panel>
            <Panel title="Correlation of daily R">
              <Plot height={320} data={[{ z: res.correlation.matrix, x: res.correlation.names.map((_: string, i: number) => String.fromCharCode(65 + i)), y: res.correlation.names.map((_: string, i: number) => String.fromCharCode(65 + i)),
                type: "heatmap", colorscale: pinkScale, zmin: -1, zmax: 1, text: res.correlation.matrix.map((r: number[]) => r.map((v) => v.toFixed(2))), texttemplate: "%{text}" }]}
                layout={{ yaxis: { autorange: "reversed" }, margin: { l: 30, r: 10, t: 10, b: 30 } }} />
            </Panel>
          </div>
          <Panel title="Does it improve on the baseline?" sub="Difference in mean R per trade versus strategy A" pad={false}>
            <table className="data text-[12px]">
              <thead><tr><th>Strategy</th><th className="text-right">Mean R</th><th className="text-right">Baseline mean</th><th className="text-right">Difference</th><th className="text-right">95% bootstrap CI</th><th className="text-right">Welch p</th><th className="text-right">Mann-Whitney p</th><th className="text-right">P(better)</th><th>Reading</th></tr></thead>
              <tbody>{res.tests.map((t: Dict) => {
                const sig = t.diff_ci95 && (t.diff_ci95[0] > 0 || t.diff_ci95[1] < 0);
                return (
                  <tr key={t.name}><td>{t.name}</td><td className="num text-right">{fmt(t.mean_a, 3)}</td><td className="num text-right">{fmt(t.mean_b, 3)}</td>
                    <td className={`num text-right ${toneOf(t.diff)}`}>{signed(t.diff, 3)}</td><td className="num text-right">[{fmt(t.diff_ci95?.[0], 3)}, {fmt(t.diff_ci95?.[1], 3)}]</td>
                    <td className="num text-right">{fmt(t.welch_p, 3)}</td><td className="num text-right">{fmt(t.mannwhitney_p, 3)}</td><td className="num text-right">{fmt(100 * t.prob_a_better, 0)}%</td>
                    <td className="text-sub">{sig ? (t.diff > 0 ? "significantly better" : "significantly worse") : "not distinguishable from the baseline"}</td></tr>
                );
              })}</tbody>
            </table>
          </Panel>
        </>
      )}
    </div>
  );
}
