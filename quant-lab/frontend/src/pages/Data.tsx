import { useEffect, useState } from "react";
import { api, Dataset, Dict, fmt, fmtInt } from "../api";
import Plot, { C } from "../components/Plot";
import { Button, Empty, Field, KV, Panel, Select, Spinner, Tabs } from "../components/ui";
import { useStore } from "../store";

export default function Data() {
  const { meta, datasets, refresh, activeDataset, setActiveDataset, toast } = useStore();
  const [tab, setTab] = useState<"provider" | "csv">("provider");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState<Dict>({ provider: "yahoo", symbol: "GC=F", timeframe: "1h", instrument: "MGC",
    start: new Date(Date.now() - 700 * 864e5).toISOString().slice(0, 10), end: new Date().toISOString().slice(0, 10), name: "" });
  const [csv, setCsv] = useState<Dict>({ symbol: "", instrument: "STOCK", timeframe: "", source_tz: "UTC", name: "" });
  const [summary, setSummary] = useState<Dict | null>(null);
  const [resTf, setResTf] = useState("4h");
  const sel = datasets.find((d) => d.id === activeDataset) || null;
  const prov = meta?.providers.find((p) => p.id === form.provider);

  useEffect(() => {
    if (!activeDataset) return setSummary(null);
    setSummary(null);
    api.datasetSummary(activeDataset).then(setSummary).catch(() => setSummary(null));
  }, [activeDataset, datasets.length]);

  const fetchData = async () => {
    setBusy(true);
    try {
      const d = await api.fetchData(form);
      await refresh(["datasets"]);
      setActiveDataset(d.id);
      toast(`Imported ${d.rows.toLocaleString()} bars of ${d.symbol}`);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      Object.entries(csv).forEach(([k, v]) => fd.append(k, String(v)));
      if (!csv.symbol) fd.set("symbol", file.name.replace(/\.[^.]+$/, ""));
      const d = await api.upload(fd);
      await refresh(["datasets"]);
      setActiveDataset(d.id);
      toast(`Imported ${d.rows.toLocaleString()} bars from ${file.name}`);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const resample = async () => {
    if (!sel) return;
    try { const d = await api.resample(sel.id, resTf); await refresh(["datasets"]); setActiveDataset(d.id); toast(`Created ${d.name}`); }
    catch (e: any) { toast(e.message, "err"); }
  };
  const del = async (d: Dataset) => {
    if (!confirm(`Delete dataset "${d.name}"? Backtests that used it keep their stored results but cannot be re-charted.`)) return;
    await api.deleteDataset(d.id);
    await refresh(["datasets"]);
  };

  const instruments = Object.keys(meta?.instruments || {});
  return (
    <div className="grid gap-4 xl:grid-cols-[380px,1fr]">
      <div className="space-y-4">
        <Panel title="Import historical data" sub="Real market data only. Every import is cleaned, validated and versioned by content hash.">
          <Tabs tabs={[{ id: "provider", label: "Data provider" }, { id: "csv", label: "CSV file" }]} value={tab} onChange={setTab} />
          {tab === "provider" ? (
            <div className="grid grid-cols-2 gap-2.5 mt-3">
              <Field label="Provider" className="col-span-2">
                <Select value={form.provider} onChange={(v) => setForm({ ...form, provider: v })}
                  options={(meta?.providers || []).map((p) => ({ value: p.id, label: `${p.name}${p.requires_key ? (p.configured ? " · key configured" : " · needs API key") : ""}` }))} />
              </Field>
              {prov && (
                <div className={`col-span-2 text-[11.5px] rounded border px-2.5 py-2 ${prov.requires_key && !prov.configured ? "border-bear bg-hair" : "border-line bg-canvas"}`}>
                  {prov.requires_key && !prov.configured && <div className="font-medium mb-0.5">Not configured: set <span className="num">{prov.env_var}</span> in the backend environment and restart the server.</div>}
                  <div className="text-sub">{prov.notes}</div>
                  <div className="text-mute mt-1">Examples: <span className="num">{prov.symbol_examples?.join(", ")}</span></div>
                </div>
              )}
              <Field label="Symbol"><input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} /></Field>
              <Field label="Timeframe"><Select value={form.timeframe} onChange={(v) => setForm({ ...form, timeframe: v })} options={prov?.timeframes || meta?.timeframes || []} /></Field>
              <Field label="Start (UTC)"><input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field>
              <Field label="End (UTC)"><input type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field>
              <Field label="Instrument spec" hint="Sets point value, tick size and default costs"><Select value={form.instrument} onChange={(v) => setForm({ ...form, instrument: v })} options={instruments} /></Field>
              <Field label="Name (optional)"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <div className="col-span-2 flex items-center gap-3 pt-1">
                <Button kind="primary" onClick={fetchData} disabled={busy || (prov?.requires_key && !prov?.configured)}>Download &amp; import</Button>
                {busy && <Spinner label="Downloading…" />}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 mt-3">
              <Field label="CSV file" className="col-span-2" hint="Columns: time/date, open, high, low, close, [volume]. Epoch (s/ms) or ISO timestamps. MetaTrader date+time columns supported.">
                <input type="file" accept=".csv,.txt" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </Field>
              <Field label="Symbol"><input value={csv.symbol} placeholder={file?.name.replace(/\.[^.]+$/, "")} onChange={(e) => setCsv({ ...csv, symbol: e.target.value })} /></Field>
              <Field label="Timeframe"><Select value={csv.timeframe} onChange={(v) => setCsv({ ...csv, timeframe: v })} options={[{ value: "", label: "auto-detect" }, ...(meta?.timeframes || []).map((t) => ({ value: t, label: t }))]} /></Field>
              <Field label="Source time zone" hint="MetaTrader exports are in broker server time: choose 'MetaTrader server time' (GMT+2 winter / GMT+3 summer) unless your broker uses something else">
                <select value={csv.source_tz} onChange={(e) => setCsv({ ...csv, source_tz: e.target.value })}>
                  <option value="UTC">UTC</option>
                  <option value="MT_SERVER">MetaTrader server time (GMT+2/+3)</option>
                  <option value="America/New_York">New York</option>
                  <option value="Europe/London">London</option>
                  <option value="Etc/GMT-2">Fixed GMT+2</option>
                  <option value="Etc/GMT-3">Fixed GMT+3</option>
                </select>
              </Field>
              <Field label="Instrument spec"><Select value={csv.instrument} onChange={(v) => setCsv({ ...csv, instrument: v })} options={instruments} /></Field>
              <div className="col-span-2 flex items-center gap-3 pt-1">
                <Button kind="primary" onClick={upload} disabled={busy || !file}>Upload &amp; validate</Button>
                {busy && <Spinner label="Parsing…" />}
              </div>
            </div>
          )}
        </Panel>
        {sel && (
          <Panel title="Data quality report" sub={`${sel.name} · version ${sel.data_hash}`}>
            <KV rows={[
              ["Bars", fmtInt(sel.rows)], ["First bar (UTC open)", sel.start.slice(0, 16)], ["Last bar", sel.end.slice(0, 16)],
              ["Declared / inferred TF", `${sel.timeframe} / ${sel.quality?.inferred_timeframe ?? "?"}`],
              ["Duplicates removed", sel.quality?.duplicates_removed], ["Rows with NaN removed", sel.quality?.nan_rows_removed],
              ["OHLC inconsistencies repaired", sel.quality?.ohlc_violations_fixed], ["Non-positive prices removed", sel.quality?.nonpositive_prices_removed],
              ["Gaps (> 1.5 bars)", sel.quality?.gaps], ["Largest gap (bars)", fmt(sel.quality?.largest_gap_bars, 1)], ["Zero-volume bars", fmtInt(sel.quality?.zero_volume_bars)],
              ["Source", sel.source],
            ]} />
            {(sel.quality?.warnings || []).length > 0 && (
              <ul className="mt-2 text-[12px] list-disc pl-4 text-warn">{sel.quality.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>
            )}
            <div className="text-2xs text-mute mt-2">Gaps are never filled with invented bars: they are reported so you can judge whether they matter (weekends, holidays and session breaks are normal).</div>
          </Panel>
        )}
      </div>
      <div className="space-y-4 min-w-0">
        <Panel title="Datasets" pad={false}>
          {!datasets.length ? <div className="p-4"><Empty title="No data yet">Download real history from a provider or upload a CSV. Everything else in Quant Lab runs on these datasets.</Empty></div> : (
            <div className="overflow-x-auto scroll-thin">
              <table className="data text-[12px]">
                <thead><tr><th>Name</th><th>Symbol</th><th>Spec</th><th>TF</th><th>Bars</th><th>From</th><th>To</th><th>Version</th><th /></tr></thead>
                <tbody>
                  {datasets.map((d) => (
                    <tr key={d.id} className={`clickable ${d.id === activeDataset ? "active" : ""}`} onClick={() => setActiveDataset(d.id)}>
                      <td className="font-medium">{d.name}</td><td>{d.symbol}</td>
                      <td>
                        <select value={d.instrument} onClick={(e) => e.stopPropagation()} onChange={async (e) => { await api.patchDataset(d.id, { instrument: e.target.value }); refresh(["datasets"]); }} className="py-0 text-[11.5px]">
                          {instruments.map((i) => <option key={i}>{i}</option>)}
                        </select>
                      </td>
                      <td>{d.timeframe}</td><td className="num">{fmtInt(d.rows)}</td>
                      <td className="num text-sub">{d.start.slice(0, 10)}</td><td className="num text-sub">{d.end.slice(0, 10)}</td>
                      <td className="num text-mute">{d.data_hash.slice(0, 8)}</td>
                      <td><Button small kind="ghost" onClick={() => del(d)}>Delete</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        {sel && (
          <Panel title={sel.name} actions={<>
            <span className="text-[11.5px] text-sub">Resample to</span>
            <select value={resTf} onChange={(e) => setResTf(e.target.value)} className="py-0.5">{(meta?.timeframes || []).map((t) => <option key={t}>{t}</option>)}</select>
            <Button small onClick={resample}>Create</Button>
          </>}>
            {!summary ? <Spinner label="Loading summary…" /> : (
              <div className="grid lg:grid-cols-2 gap-4">
                <div className="lg:col-span-2">
                  <Plot height={220} data={[{ x: summary.close.time, y: summary.close.value, type: "scatter", mode: "lines", line: { color: C.ink, width: 1.2 }, name: "close" }]} layout={{ yaxis: { title: { text: "Close" } } }} />
                </div>
                <div>
                  <div className="text-[12px] text-sub mb-1">Log-return distribution per bar (σ {fmt(summary.returns.std * 100, 3)}%, skew {fmt(summary.returns.skew, 2)}, excess kurtosis {fmt(summary.returns.kurt, 1)})</div>
                  <Plot height={200} data={[{ x: summary.returns.edges.slice(0, -1).map((e: number, i: number) => (e + summary.returns.edges[i + 1]) / 2 * 100), y: summary.returns.hist, type: "bar", marker: { color: summary.returns.edges.slice(0, -1).map((e: number) => (e >= 0 ? C.bull : C.bear)) } }]}
                    layout={{ xaxis: { title: { text: "% per bar" } } }} />
                </div>
                <div>
                  <div className="text-[12px] text-sub mb-1">Bars by hour of day (UTC): reveals session coverage</div>
                  <Plot height={200} data={[{ x: [...Array(24).keys()], y: summary.bars_per_hour, type: "bar", marker: { color: C.bear } }]} layout={{ xaxis: { dtick: 2 } }} />
                </div>
                {summary.largest_gaps.length > 0 && (
                  <div className="lg:col-span-2">
                    <div className="text-[12px] text-sub mb-1">Largest gaps</div>
                    <div className="flex flex-wrap gap-1.5">{summary.largest_gaps.map((g: Dict) => <span key={g.after} className="num text-[11px] border border-line rounded px-1.5 py-0.5">{g.after.slice(0, 16)} · {fmt(g.bars, 0)} bars</span>)}</div>
                  </div>
                )}
              </div>
            )}
          </Panel>
        )}
        <Panel title="Instrument specifications" sub="P&L = price move × units × point value. Costs can be overridden per backtest.">
          <div className="overflow-x-auto scroll-thin">
            <table className="data text-[12px]">
              <thead><tr><th>Key</th><th>Description</th><th>Point value</th><th>Tick</th><th>Unit</th><th>Default spread</th><th>Commission / unit / side</th><th>Commission % / side</th></tr></thead>
              <tbody>{Object.values(meta?.instruments || {}).map((i: Dict) => (
                <tr key={i.symbol}><td className="font-medium">{i.symbol}</td><td className="text-sub">{i.description}</td><td className="num">{i.point_value}</td><td className="num">{i.tick_size}</td><td>{i.unit_name}</td><td className="num">{i.default_spread}</td><td className="num">{i.default_commission}</td><td className="num">{i.default_commission_pct}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
