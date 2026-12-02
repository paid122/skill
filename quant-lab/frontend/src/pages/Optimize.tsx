import { useEffect, useMemo, useState } from "react";
import { api, Dict, fmt, pollJob, signed, toneOf } from "../api";
import Plot, { C, pinkScale } from "../components/Plot";
import { Button, DatasetPicker, Empty, Field, Metric, Num, Panel, Progress, Select, Tabs, downloadUrl } from "../components/ui";
import { useStore } from "../store";

interface P { path: string; mode: "range" | "list"; min: number; max: number; step: number; list: string }

function suggestPaths(spec: Dict): { path: string; label: string; value: any }[] {
  const out: { path: string; label: string; value: any }[] = [];
  (spec.indicators || []).forEach((ind: Dict, i: number) => Object.entries(ind.params || {}).forEach(([k, v]) => {
    if (typeof v === "number") out.push({ path: `indicators.${i}.params.${k}`, label: `${ind.id}.${k}`, value: v });
  }));
  const r = spec.risk || {};
  if (typeof r.stop?.value === "number") out.push({ path: "risk.stop.value", label: "stop distance", value: r.stop.value });
  if (typeof r.target?.value === "number") out.push({ path: "risk.target.value", label: "target distance", value: r.target.value });
  if (r.trailing?.enabled) out.push({ path: "risk.trailing.value", label: "trailing distance", value: r.trailing.value });
  if (r.breakeven?.enabled) out.push({ path: "risk.breakeven.trigger_r", label: "break-even trigger", value: r.breakeven.trigger_r });
  if (r.max_bars) out.push({ path: "risk.max_bars", label: "time exit bars", value: r.max_bars });
  out.push({ path: "timeframe", label: "strategy timeframe", value: spec.timeframe || "" });
  const walk = (c: Dict, path: string) => {
    if (!c) return;
    if (c.type === "compare" && typeof c.right?.value === "number") out.push({ path: `${path}.right.value`, label: `rule threshold (${c.left?.ref ?? "…"} ${c.op})`, value: c.right.value });
    if (c.type === "group") (c.conditions || []).forEach((x: Dict, i: number) => walk(x, `${path}.conditions.${i}`));
  };
  ["long_entry", "short_entry", "long_exit", "short_exit"].forEach((k) => walk(spec[k], k));
  (["long_entry", "short_entry"] as const).forEach((k) => (spec[k]?.conditions || []).forEach((c: Dict, i: number) =>
    out.push({ path: `${k}.conditions.${i}.enabled`, label: `toggle ${k} rule ${i + 1} (confirmation filter on/off)`, value: true })));
  return out;
}

export default function Optimize() {
  const { strategies, activeDataset, setActiveDataset, toast, setDraft, go } = useStore();
  const [sid, setSid] = useState(strategies[0]?.id || "");
  const spec = strategies.find((s) => s.id === sid)?.spec;
  const sugg = useMemo(() => (spec ? suggestPaths(spec) : []), [spec]);
  const [params, setParams] = useState<P[]>([]);
  const [cfg, setCfg] = useState<Dict>({ method: "grid", n_random: 60, seed: 1, objective: "expectancy_r", min_trades: 30, holdout_frac: 0.3, n_folds: 5, train_frac: 0.5, anchored: false, start: "", end: "" });
  const [kind, setKind] = useState<"optimize" | "walkforward">("optimize");
  const [progress, setProgress] = useState<number | null>(null);
  const [res, setRes] = useState<Dict | null>(null);
  const [history, setHistory] = useState<Dict[]>([]);
  useEffect(() => { api.optimizations().then(setHistory); }, []);
  useEffect(() => { if (!sid && strategies[0]) setSid(strategies[0].id); }, [strategies]); // eslint-disable-line
  useEffect(() => { setParams([]); }, [sid]);

  const toBody = () => ({
    strategy_id: sid, dataset_id: activeDataset, start: cfg.start || null, end: cfg.end || null, ...cfg,
    params: params.map((p) => p.mode === "range" ? { path: p.path, min: p.min, max: p.max, step: p.step }
      : { path: p.path, values: p.list.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (s === "true" ? true : s === "false" ? false : isNaN(Number(s)) ? s : Number(s))) }),
  });
  const run = async () => {
    setProgress(0); setRes(null);
    try {
      const { job_id } = kind === "optimize" ? await api.optimize(toBody()) : await api.walkforward(toBody());
      const j = await pollJob(job_id, setProgress);
      setRes(await api.optimization(j.result_id));
      api.optimizations().then(setHistory);
    } catch (e: any) { toast(e.message, "err"); } finally { setProgress(null); }
  };
  const combos = params.reduce((a, p) => a * (p.mode === "range" ? Math.max(1, Math.floor((p.max - p.min) / (p.step || 1) + 1e-9) + 1) : p.list.split(",").filter((s) => s.trim()).length), params.length ? 1 : 0);

  return (
    <div className="grid gap-4 2xl:grid-cols-[400px,1fr]">
      <div className="space-y-4">
        <Panel title="Search space" sub="The optimiser ranks parameter regions, not single best points.">
          <Tabs value={kind} onChange={setKind} tabs={[{ id: "optimize", label: "Grid / random search" }, { id: "walkforward", label: "Walk-forward" }]} />
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <Field label="Strategy" className="col-span-2"><Select value={sid} onChange={setSid} options={strategies.map((s) => ({ value: s.id, label: s.name }))} /></Field>
            <Field label="Dataset" className="col-span-2"><DatasetPicker value={activeDataset} onChange={setActiveDataset} /></Field>
            <Field label="From"><input type="date" value={cfg.start} onChange={(e) => setCfg({ ...cfg, start: e.target.value })} /></Field>
            <Field label="To"><input type="date" value={cfg.end} onChange={(e) => setCfg({ ...cfg, end: e.target.value })} /></Field>
          </div>
          <div className="mt-3 space-y-2">
            {params.map((p, i) => (
              <div key={i} className="border border-line rounded p-2 text-[12px]">
                <div className="flex items-center justify-between"><span className="num truncate">{p.path}</span><button className="text-mute hover:text-bear" onClick={() => setParams(params.filter((_, j) => j !== i))}>×</button></div>
                <div className="flex gap-1.5 mt-1 items-center">
                  <select value={p.mode} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, mode: e.target.value as any } : x)))} className="w-20 text-[11.5px]"><option value="range">range</option><option value="list">list</option></select>
                  {p.mode === "range" ? (<>
                    <Num value={p.min} onChange={(v) => setParams(params.map((x, j) => (j === i ? { ...x, min: v ?? 0 } : x)))} />
                    <Num value={p.max} onChange={(v) => setParams(params.map((x, j) => (j === i ? { ...x, max: v ?? 0 } : x)))} />
                    <Num value={p.step} onChange={(v) => setParams(params.map((x, j) => (j === i ? { ...x, step: v ?? 1 } : x)))} />
                  </>) : <input className="num flex-1" value={p.list} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, list: e.target.value } : x)))} placeholder="10, 20, 30" />}
                </div>
              </div>
            ))}
            <select className="w-full text-[12px]" value="" onChange={(e) => {
              const s = sugg.find((x) => x.path === e.target.value);
              if (!s) return;
              const v = s.value;
              setParams([...params, typeof v === "number" ? { path: s.path, mode: "range", min: Math.max(1, Math.round(v * 0.5 * 100) / 100), max: Math.round(v * 1.5 * 100) / 100, step: Number.isInteger(v) ? Math.max(1, Math.round(v / 5)) : Math.round(v * 0.25 * 100) / 100, list: "" }
                : { path: s.path, mode: "list", min: 0, max: 0, step: 1, list: typeof v === "boolean" ? "true, false" : "1h, 4h" }]);
            }}>
              <option value="">+ add parameter…</option>
              {sugg.filter((s) => !params.find((p) => p.path === s.path)).map((s) => <option key={s.path} value={s.path}>{s.label} (now {String(s.value)})</option>)}
            </select>
            <div className="text-2xs text-mute">Range = min, max, step. {combos ? `${combos.toLocaleString()} combinations.` : ""}</div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <Field label="Objective"><Select value={cfg.objective} onChange={(v) => setCfg({ ...cfg, objective: v })} options={[{ value: "expectancy_r", label: "Expectancy" }, { value: "sqn", label: "SQN" }, { value: "sharpe_trade", label: "Sharpe / trade" }, { value: "profit_factor", label: "Profit factor" }, { value: "net_r", label: "Net R" }, { value: "sortino_trade", label: "Sortino / trade" }, { value: "recovery_factor", label: "Recovery factor" }]} /></Field>
            <Field label="Min trades (in-sample)"><Num value={cfg.min_trades} onChange={(v) => setCfg({ ...cfg, min_trades: v })} /></Field>
            {kind === "optimize" ? (<>
              <Field label="Method"><Select value={cfg.method} onChange={(v) => setCfg({ ...cfg, method: v })} options={[{ value: "grid", label: "Grid search" }, { value: "random", label: "Random search" }]} /></Field>
              {cfg.method === "random" ? <Field label="Samples"><Num value={cfg.n_random} onChange={(v) => setCfg({ ...cfg, n_random: v })} /></Field> : <div />}
              <Field label="Hold-out fraction"><Num value={cfg.holdout_frac} onChange={(v) => setCfg({ ...cfg, holdout_frac: v })} /></Field>
              <Field label="Seed"><Num value={cfg.seed} onChange={(v) => setCfg({ ...cfg, seed: v })} /></Field>
            </>) : (<>
              <Field label="Folds"><Num value={cfg.n_folds} onChange={(v) => setCfg({ ...cfg, n_folds: v })} /></Field>
              <Field label="Initial train fraction"><Num value={cfg.train_frac} onChange={(v) => setCfg({ ...cfg, train_frac: v })} /></Field>
              <label className="col-span-2 flex items-center gap-2 text-[12px]"><input type="checkbox" checked={cfg.anchored} onChange={(e) => setCfg({ ...cfg, anchored: e.target.checked })} /> Anchored (expanding) training window</label>
            </>)}
          </div>
          <div className="mt-3 space-y-2">
            <Button kind="primary" onClick={run} disabled={progress !== null || !params.length || !sid || !activeDataset}>{kind === "optimize" ? "Run optimisation" : "Run walk-forward"}</Button>
            {progress !== null && <Progress value={progress} />}
          </div>
        </Panel>
        <Panel title="Previous runs" pad={false}>
          {history.slice(0, 15).map((h) => (
            <button key={h.id} className="w-full text-left px-3 py-1.5 border-b border-hair hover:bg-hair text-[12px]" onClick={() => api.optimization(h.id).then(setRes)}>
              <div>{h.kind === "walkforward" ? "Walk-forward" : "Optimisation"} · {h.strategy_name}</div>
              <div className="text-2xs text-mute">{h.created_at.slice(0, 16)} · {h.kind === "walkforward" ? `OOS ${fmt(h.summary.oos_mean_r, 3)}R/trade` : `${h.summary.n_combos} sets · PBO ${fmt(h.summary.pbo, 2)}`}</div>
            </button>
          ))}
        </Panel>
      </div>
      <div className="min-w-0 space-y-4">
        {!res ? <Empty title="No results yet">Add parameters and run. Results show heatmaps, sensitivity, and overfitting diagnostics (hold-out retention, PBO, deflated Sharpe).</Empty>
          : res.folds ? <WalkForward res={res} /> : <OptResults res={res} onApply={(p) => {
            let s = JSON.parse(JSON.stringify(res.spec));
            Object.entries(p).forEach(([path, v]) => {
              const parts = path.split("."); let cur: any = s;
              parts.slice(0, -1).forEach((k) => (cur = cur[k]));
              cur[parts[parts.length - 1]] = v;
            });
            s = { ...s, name: `${s.name} (optimised)` };
            setDraft({ strategyId: null, spec: s }); go("builder");
          }} />}
      </div>
    </div>
  );
}

function OptResults({ res, onApply }: { res: Dict; onApply: (p: Dict) => void }) {
  if (res.error) return <Empty title="No valid parameter set">{res.error}</Empty>;
  return <OptInner res={res} onApply={onApply} />;
}

function OptInner({ res, onApply }: { res: Dict; onApply: (p: Dict) => void }) {
  const of = res.overfitting;
  const paths: string[] = res.paths;
  const [xp, setXp] = useState(paths[0]);
  const [yp, setYp] = useState(paths[1] || paths[0]);
  const [val, setVal] = useState<"score_is" | "robust_score" | "score_oos">("score_is");
  const rec = res.rows[res.best_robust], raw = res.rows[res.best_raw];
  const heat = useMemo(() => {
    const xi = paths.indexOf(xp), yi = paths.indexOf(yp);
    const xs = res.space[xi], ys = res.space[yi];
    const z = ys.map((_: any, b: number) => xs.map((_: any, a: number) => {
      const cells = res.rows.filter((r: Dict) => r.idx[xi] === a && r.idx[yi] === b && r[val] !== null && r[val] !== undefined);
      if (!cells.length) return null;
      return Math.max(...cells.map((c: Dict) => c[val]));
    }));
    return { xs, ys, z };
  }, [xp, yp, val, res]);
  const zabs = Math.max(0.01, ...heat.z.flat().filter((v: any) => v !== null).map((v: number) => Math.abs(v)));
  return (
    <>
      <Panel title="Recommendation" sub={`${res.valid_combos} of ${res.n_combos} sets met the minimum trade count · objective: ${res.objective}`}
        actions={<><Button small onClick={() => downloadUrl(`/api/optimizations/${res.optimization.id}/export.csv`)}>Export CSV</Button><Button small kind="primary" onClick={() => onApply(res.recommended)}>Open recommended in Builder</Button></>}>
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <div className="text-[12px] text-sub mb-1">Most robust region (best neighbourhood average)</div>
            <div className="num text-[12.5px]">{Object.entries(rec.params).map(([k, v]) => <div key={k}>{k} = <b>{String(v)}</b></div>)}</div>
            <div className="text-[12px] mt-1">IS score {fmt(rec.score_is, 3)} · neighbourhood {fmt(rec.robust_score, 3)} · hold-out {fmt(rec.score_oos, 3)}</div>
          </div>
          <div>
            <div className="text-[12px] text-sub mb-1">Highest raw in-sample score (not recommended by default)</div>
            <div className="num text-[12.5px]">{Object.entries(raw.params).map(([k, v]) => <div key={k}>{k} = {String(v)}</div>)}</div>
            <div className="text-[12px] mt-1">IS score {fmt(raw.score_is, 3)} · neighbourhood {fmt(raw.robust_score, 3)} · hold-out {fmt(raw.score_oos, 3)}</div>
          </div>
        </div>
      </Panel>
      <Panel title="Overfitting diagnostics">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-0.5">
          <Metric label="PBO (CSCV)" value={of.pbo} d={2} sub="probability the IS-best is below median OOS" />
          <Metric label="Deflated Sharpe prob." value={of.dsr} d={3} sub={`after ${of.trials} trials`} />
          <Metric label="IS→OOS rank corr." value={of.rank_corr} d={2} sub="Spearman across all sets" />
          <Metric label="Hold-out retention" value={of.oos_retention !== null && of.oos_retention !== undefined ? 100 * of.oos_retention : null} d={0} suffix="%" sub="OOS ÷ IS score, chosen set" />
          <Metric label="Hold-out: robust vs raw" value={`${fmt(of.best_robust_oos, 3)} / ${fmt(of.best_raw_oos, 3)}`} sub="objective on unseen period" />
        </div>
        <div className="text-[12px] text-sub mt-2 leading-relaxed">
          PBO &gt; 0.5 means that picking the best in-sample configuration more often than not yields a below-median performer out of sample: selection is fitting noise.
          A low or negative rank correlation says in-sample ranking does not carry forward. Hold-out split at {res.holdout_split?.slice(0, 10) ?? "—"}.
        </div>
        {of.pbo_logits && <Plot height={170} data={[{ x: of.pbo_logits, type: "histogram", marker: { color: of.pbo_logits.map((v: number) => (v <= 0 ? C.bear : C.bull)) }, nbinsx: 30 }]}
          layout={{ xaxis: { title: { text: "logit of OOS rank of the IS-best set (≤ 0 = overfit)" } }, margin: { l: 40, r: 10, t: 10, b: 36 } }} />}
      </Panel>
      {paths.length >= 1 && (
        <Panel title="Parameter heatmap" actions={<>
          <select value={xp} onChange={(e) => setXp(e.target.value)} className="text-[11.5px] py-0.5 max-w-[180px]">{paths.map((p) => <option key={p}>{p}</option>)}</select>
          <span className="text-sub">×</span>
          <select value={yp} onChange={(e) => setYp(e.target.value)} className="text-[11.5px] py-0.5 max-w-[180px]">{paths.map((p) => <option key={p}>{p}</option>)}</select>
          <select value={val} onChange={(e) => setVal(e.target.value as any)} className="text-[11.5px] py-0.5"><option value="score_is">in-sample</option><option value="robust_score">neighbourhood</option><option value="score_oos">hold-out</option></select>
        </>}>
          <Plot height={360} data={[{ z: heat.z, x: heat.xs.map(String), y: heat.ys.map(String), type: "heatmap", colorscale: pinkScale, zmin: -zabs, zmax: zabs, xgap: 1, ygap: 1,
            text: heat.z.map((r: any[]) => r.map((v) => (v === null ? "" : v.toFixed(3)))), texttemplate: heat.xs.length * heat.ys.length <= 150 ? "%{text}" : "", hovertemplate: `${xp}=%{x}<br>${yp}=%{y}<br>%{z:.3f}<extra></extra>` }]}
            layout={{ xaxis: { title: { text: xp }, type: "category" }, yaxis: { title: { text: yp }, type: "category" }, margin: { l: 70, r: 10, t: 10, b: 50 } }} />
          <div className="text-2xs text-mute">Look for broad pink plateaus rather than isolated bright cells. When other parameters exist, each cell shows the best value across them.</div>
        </Panel>
      )}
      <div className="grid lg:grid-cols-2 gap-4">
        {res.sensitivity.map((s: Dict) => (
          <Panel key={s.path} title={`Sensitivity: ${s.path}`}>
            <Plot height={200} data={[
              { x: s.values.map((v: Dict) => String(v.value)), y: s.values.map((v: Dict) => v.mean_score), type: "scatter", mode: "lines+markers", name: "mean IS", line: { color: C.ink } },
              { x: s.values.map((v: Dict) => String(v.value)), y: s.values.map((v: Dict) => v.mean_oos), type: "scatter", mode: "lines+markers", name: "mean hold-out", line: { color: C.bull, dash: "dot" } },
            ]} layout={{ xaxis: { type: "category" }, margin: { l: 44, r: 10, t: 24, b: 30 } }} />
          </Panel>
        ))}
      </div>
      <Panel title="All parameter sets" pad={false}>
        <div className="overflow-auto scroll-thin max-h-[400px]">
          <table className="data text-[12px]">
            <thead><tr>{paths.map((p) => <th key={p}>{p.split(".").slice(-2).join(".")}</th>)}<th className="text-right">IS trades</th><th className="text-right">IS score</th><th className="text-right">Neighbourhood</th><th className="text-right">Hold-out</th><th className="text-right">Win % IS</th></tr></thead>
            <tbody>{[...res.rows].sort((a: Dict, b: Dict) => (b.robust_score ?? -1e9) - (a.robust_score ?? -1e9)).map((r: Dict, i: number) => (
              <tr key={i}>{paths.map((p) => <td key={p} className="num">{String(r.params[p])}</td>)}<td className="num text-right">{r.trades_is}</td>
                <td className={`num text-right ${toneOf(r.score_is)}`}>{fmt(r.score_is, 3)}</td><td className="num text-right">{fmt(r.robust_score, 3)}</td>
                <td className={`num text-right ${toneOf(r.score_oos)}`}>{fmt(r.score_oos, 3)}</td><td className="num text-right">{fmt(r.win_rate_is, 1)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

function WalkForward({ res }: { res: Dict }) {
  const inf = res.oos_inference;
  return (
    <>
      <Panel title="Walk-forward result" sub={`${res.folds.length} folds · ${res.anchored ? "anchored" : "rolling"} training window · parameters chosen by neighbourhood-robust score on each training window`}
        actions={<Button small onClick={() => downloadUrl(`/api/optimizations/${res.optimization.id}/export.csv`)}>Export CSV</Button>}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-0.5">
          <Metric label="OOS trades" value={res.oos_trades} d={0} />
          <Metric label="OOS expectancy" value={res.oos_mean_r} d={3} suffix=" R" tone />
          <Metric label="OOS net R" value={res.oos_net_r} d={1} tone />
          <Metric label="WF efficiency" value={res.wf_efficiency !== null ? 100 * res.wf_efficiency : null} d={0} suffix="%" sub="OOS ÷ IS expectancy" />
          <Metric label="OOS p (mean ≤ 0)" value={inf?.mean_test?.p_value_positive} d={4} />
        </div>
        <div className="text-[12px] text-sub mt-2">The stitched out-of-sample trades below were never used to choose parameters. This is the cleanest available estimate of how the selection process would have performed.</div>
      </Panel>
      <Panel title="Stitched out-of-sample equity">
        <Plot height={260} data={[{ x: res.oos_time, y: res.oos_cum_r, type: "scatter", mode: "lines", line: { color: C.ink, width: 1.5 } }]} layout={{ yaxis: { title: { text: "cumulative R (OOS)" } } }} />
      </Panel>
      <Panel title="Folds" pad={false}>
        <div className="overflow-x-auto scroll-thin">
          <table className="data text-[12px]">
            <thead><tr><th>Fold</th><th>Train</th><th>Test</th><th>Chosen parameters</th><th className="text-right">IS trades</th><th className="text-right">IS mean R</th><th className="text-right">OOS trades</th><th className="text-right">OOS mean R</th></tr></thead>
            <tbody>{res.folds.map((f: Dict) => (
              <tr key={f.fold}><td className="num">{f.fold}</td><td className="num text-sub">{f.train[0].slice(0, 10)} → {f.train[1].slice(0, 10)}</td><td className="num text-sub">{f.test[0].slice(0, 10)} → {f.test[1].slice(0, 10)}</td>
                <td className="num">{f.params ? Object.entries(f.params).map(([k, v]) => `${k.split(".").slice(-2).join(".")}=${v}`).join("  ") : f.note}</td>
                <td className="num text-right">{f.is_trades ?? "—"}</td><td className={`num text-right ${toneOf(f.is_mean_r)}`}>{signed(f.is_mean_r, 3)}</td>
                <td className="num text-right">{f.oos_trades ?? "—"}</td><td className={`num text-right ${toneOf(f.oos_mean_r)}`}>{signed(f.oos_mean_r, 3)}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="px-3 py-2 text-2xs text-mute">Parameter stability: if the chosen values jump around between folds, the optimum is not stable and the strategy is likely fitting noise.</div>
      </Panel>
    </>
  );
}
