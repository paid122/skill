import { useEffect, useState } from "react";
import { api, Dict, fmt } from "../api";
import { EquityCharts, EvidenceStrip, MetricsGrid, RHistogram, TradeTable } from "../components/analysis";
import { Button, ClassBadge, DatasetPicker, Empty, Field, KV, Num, Panel, Select, Spinner, downloadUrl } from "../components/ui";
import { useStore } from "../store";

const SAMPLE = [["", "All trades in range"], ["100", "100 trades"], ["200", "200"], ["500", "500"], ["1000", "1,000"], ["5000", "5,000"], ["10000", "10,000"], ["custom", "Custom…"]];

export default function Backtester() {
  const { meta, strategies, datasets, params, activeDataset, setActiveDataset, refresh, setActiveBacktest, activeBacktest, bundle, bundleLoading, go, draft, toast } = useStore();
  const [strategy, setStrategy] = useState<string>(params.strategy || strategies[0]?.id || (draft ? "__draft" : ""));
  const ds = datasets.find((d) => d.id === activeDataset);
  const [cfg, setCfg] = useState<Dict>({ start: "", end: "", sample: "", custom: 300, initial_capital: 100000, spread: null, slippage: 0, commission_per_unit: null,
    commission_pct: null, instrument: "", intrabar: "conservative", close_at_end: true, audit: true, be_eps: 0.05, notes: "" });
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (params.strategy) setStrategy(params.strategy); }, [params.strategy]);
  useEffect(() => { if (!strategy && strategies[0]) setStrategy(strategies[0].id); }, [strategies]); // eslint-disable-line
  const inst = meta?.instruments[cfg.instrument || ds?.instrument || "STOCK"];

  const runIt = async () => {
    if (!activeDataset) return;
    setRunning(true); setErr(null);
    const maxTrades = cfg.sample === "custom" ? cfg.custom : cfg.sample ? Number(cfg.sample) : null;
    try {
      const body: Dict = {
        dataset_id: activeDataset, start: cfg.start || null, end: cfg.end || null, audit: cfg.audit, be_eps: cfg.be_eps, notes: cfg.notes || null,
        execution: { initial_capital: cfg.initial_capital, spread: cfg.spread, slippage: cfg.slippage, commission_per_unit: cfg.commission_per_unit,
          commission_pct: cfg.commission_pct, instrument: cfg.instrument || undefined, intrabar: cfg.intrabar, close_at_end: cfg.close_at_end, max_trades: maxTrades },
      };
      if (strategy === "__draft") body.spec = draft?.spec; else body.strategy_id = strategy;
      const r = await api.runBacktest(body);
      await refresh(["backtests"]);
      setActiveBacktest(r.backtest.id);
      toast(`Backtest ${r.backtest.id} complete: ${r.metrics.total_trades} trades`);
    } catch (e: any) { setErr(e.message); } finally { setRunning(false); }
  };

  const set = (k: string, v: any) => setCfg((c) => ({ ...c, [k]: v }));
  const bt = bundle?.backtest;
  return (
    <div className="grid gap-4 2xl:grid-cols-[340px,1fr]">
      <Panel title="Backtest configuration" sub="Identical engine for every strategy: signals at bar close, fills at next open.">
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Strategy" className="col-span-2">
            <Select value={strategy} onChange={setStrategy} options={[...(draft ? [{ value: "__draft", label: `Builder draft: ${draft.spec.name}` }] : []), ...strategies.map((s) => ({ value: s.id, label: `${s.name} (v${s.version})` }))]} />
          </Field>
          <Field label="Dataset" className="col-span-2"><DatasetPicker value={activeDataset} onChange={setActiveDataset} /></Field>
          <Field label="From (UTC)" hint={ds ? `data from ${ds.start.slice(0, 10)}` : ""}><input type="date" value={cfg.start} onChange={(e) => set("start", e.target.value)} /></Field>
          <Field label="To (UTC)" hint={ds ? `to ${ds.end.slice(0, 10)}` : ""}><input type="date" value={cfg.end} onChange={(e) => set("end", e.target.value)} /></Field>
          <Field label="Sample size"><Select value={cfg.sample} onChange={(v) => set("sample", v)} options={SAMPLE.map(([v, l]) => ({ value: v, label: l }))} /></Field>
          {cfg.sample === "custom" ? <Field label="Max trades"><Num value={cfg.custom} onChange={(v) => set("custom", v)} /></Field> : <div />}
          <div className="col-span-2 text-[11.5px] text-sub -mt-1">The engine stops after N closed trades. If the data runs out first, fewer trades are reported, never padded.</div>
          <div className="col-span-2 border-t border-line pt-2 mt-1 font-medium text-[12px]">Execution assumptions</div>
          <Field label="Instrument spec"><Select value={cfg.instrument} onChange={(v) => set("instrument", v)} options={[{ value: "", label: `dataset (${ds?.instrument ?? "—"})` }, ...Object.keys(meta?.instruments || {}).map((k) => ({ value: k, label: k }))]} /></Field>
          <Field label="Initial capital"><Num value={cfg.initial_capital} onChange={(v) => set("initial_capital", v)} /></Field>
          <Field label="Spread (price)" hint={`default ${inst?.default_spread ?? "—"}`}><Num value={cfg.spread} onChange={(v) => set("spread", v)} placeholder={String(inst?.default_spread ?? "")} /></Field>
          <Field label="Slippage / fill (price)"><Num value={cfg.slippage} onChange={(v) => set("slippage", v)} /></Field>
          <Field label="Commission / unit / side" hint={`default ${inst?.default_commission ?? "—"}`}><Num value={cfg.commission_per_unit} onChange={(v) => set("commission_per_unit", v)} placeholder={String(inst?.default_commission ?? "")} /></Field>
          <Field label="Commission % / side" hint={`default ${inst?.default_commission_pct ?? 0}%`}><Num value={cfg.commission_pct} onChange={(v) => set("commission_pct", v)} placeholder={String(inst?.default_commission_pct ?? 0)} /></Field>
          <Field label="Stop & target in same bar" className="col-span-2">
            <Select value={cfg.intrabar} onChange={(v) => set("intrabar", v)} options={[{ value: "conservative", label: "Conservative: assume the stop filled first" }, { value: "ohlc_path", label: "OHLC path heuristic (O→L→H→C on up bars)" }]} />
          </Field>
          <Field label="Break-even band ε (R)" hint="|R| ≤ ε counts as break-even"><Num value={cfg.be_eps} onChange={(v) => set("be_eps", v)} /></Field>
          <div className="flex flex-col gap-1.5 justify-end pb-1 text-[12px]">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.audit} onChange={(e) => set("audit", e.target.checked)} /> Look-ahead audit</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.close_at_end} onChange={(e) => set("close_at_end", e.target.checked)} /> Close open trade at end</label>
          </div>
          <Field label="Notes" className="col-span-2"><input value={cfg.notes} onChange={(e) => set("notes", e.target.value)} placeholder="what is being tested" /></Field>
          <div className="col-span-2 flex items-center gap-3 pt-1">
            <Button kind="primary" onClick={runIt} disabled={running || !activeDataset || !strategy}>Run backtest</Button>
            {running && <Spinner label="Running engine, audit and cost sensitivity…" />}
          </div>
          {err && <div className="col-span-2 text-[12px] border border-bear rounded px-2.5 py-2 whitespace-pre-wrap"><b className="font-medium">Error:</b> {err}</div>}
          {!strategies.length && !draft && <div className="col-span-2 text-[12px] text-sub">Create or load a strategy in the Strategy Builder first.</div>}
        </div>
      </Panel>

      <div className="space-y-4 min-w-0">
        {!activeBacktest ? <Empty title="No backtest selected">Configure a run on the left. Results, trade log and the statistical verdict appear here.</Empty>
          : bundleLoading || !bundle ? <Spinner label="Loading results…" /> : (
            <>
              <Panel title={<span className="flex items-center gap-2">{bt.strategy_name} <ClassBadge cls={bt.classification} /></span>}
                sub={<span className="num">{bt.id} · {bt.dataset_name} · {bundle.range.start.slice(0, 16)} → {bundle.range.end.slice(0, 16)} · data {bt.data_hash} · {bt.created_at.slice(0, 19)} UTC</span>}
                actions={<>
                  <Button small onClick={() => downloadUrl(`/api/backtests/${bt.id}/export/trades.csv`)}>Trades CSV</Button>
                  <Button small onClick={() => downloadUrl(`/api/backtests/${bt.id}/export/report.pdf`)}>PDF</Button>
                  <Button small onClick={() => go("stats")}>Full statistics</Button>
                </>}>
                <EvidenceStrip bundle={bundle} />
              </Panel>
              <Panel title="Performance" sub="Click any metric for its formula.">
                <MetricsGrid m={bundle.metrics} />
              </Panel>
              <div className="grid xl:grid-cols-[1fr,320px] gap-4">
                <Panel title="Equity curve"><EquityCharts bundle={bundle} /></Panel>
                <Panel title="Engine diagnostics">
                  <KV rows={[
                    ["Long / short signals", `${bundle.diagnostics.signals_long} / ${bundle.diagnostics.signals_short}`],
                    ["Ignored (position open)", bundle.diagnostics.ignored_in_position],
                    ["Conflicting long+short", bundle.diagnostics.conflicting_signals],
                    ["Skipped: invalid stop", bundle.diagnostics.skipped_invalid_stop],
                    ["Skipped: zero size", bundle.diagnostics.skipped_zero_size],
                    ["Skipped: ATR warm-up", bundle.diagnostics.skipped_no_atr],
                    ["Ambiguous SL/TP bars", bundle.diagnostics.ambiguous_bars],
                    ["Gap-through-stop fills", bundle.diagnostics.gap_stop_fills],
                    ["Closed at end of data", bundle.diagnostics.closed_at_end],
                    ["Stopped at sample size", bundle.diagnostics.stopped_at_sample_size ? "yes" : "no"],
                    ["Spread / slippage", `${fmt(bundle.execution_resolved.spread, 4)} / ${fmt(bundle.execution_resolved.slippage, 4)}`],
                    ["Commission / unit", fmt(bundle.execution_resolved.commission_per_unit, 2)],
                    ["Point value", bundle.execution_resolved.point_value],
                    ["Total costs paid", fmt(bundle.metrics.total_costs, 0)],
                    ["Look-ahead audit", bundle.audit ? (bundle.audit.passed ? `passed (${bundle.audit.checkpoints} checkpoints)` : "FAILED") : "not run"],
                  ]} />
                </Panel>
              </div>
              <Panel title="R distribution"><RHistogram trades={bundle.trades} eps={bundle.metrics.be_eps} /></Panel>
              <Panel title="Trade log">
                <TradeTable trades={bundle.trades} onSelect={(t) => go("chart", { trade: t.id })} />
              </Panel>
            </>
          )}
      </div>
    </div>
  );
}
