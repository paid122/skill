import { Fragment, useState } from "react";
import { api, Backtest, fmt, signed, toneOf } from "../api";
import { Button, ClassBadge, Empty, Panel, downloadText, downloadUrl } from "../components/ui";
import { useStore } from "../store";

export default function Reports() {
  const { backtests, strategies, refresh, setActiveBacktest, go, toast } = useStore();
  const [sel, setSel] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const chosen = backtests.filter((b) => sel.includes(b.id));
  const del = async (b: Backtest) => {
    if (!confirm(`Delete backtest ${b.id}? Its stored results will be removed.`)) return;
    await api.deleteBacktest(b.id); refresh(["backtests"]);
  };
  const cols: [string, string, number, boolean?][] = [["total_trades", "Trades", 0], ["win_rate", "Win %", 1], ["expectancy_r", "Exp. R", 3, true], ["profit_factor", "PF", 2],
    ["net_r", "Net R", 1, true], ["max_drawdown_r", "Max DD R", 1], ["max_drawdown_pct", "Max DD %", 1], ["sharpe_annual", "Sharpe", 2, true], ["return_pct", "Return %", 1, true]];
  return (
    <div className="space-y-4">
      <Panel title="Backtest registry" sub="Every run is stored with a unique ID, timestamp, data version (content hash), full strategy configuration, execution assumptions and seed."
        actions={<>
          <Button small onClick={() => downloadText("quantlab_strategies.json", JSON.stringify(strategies, null, 2), "application/json")}>Export strategies</Button>
          <Button small onClick={() => downloadText("quantlab_backtests.json", JSON.stringify(backtests, null, 2), "application/json")}>Export configurations</Button>
        </>} pad={false}>
        {!backtests.length ? <div className="p-4"><Empty title="No backtests yet" /></div> : (
          <div className="overflow-x-auto scroll-thin">
            <table className="data text-[12px]">
              <thead><tr><th /><th>ID</th><th>Created (UTC)</th><th>Strategy</th><th>Dataset · data version</th><th>Range</th><th>Verdict</th>{cols.map(([k, l]) => <th key={k} className="text-right">{l}</th>)}<th>Exports</th><th /></tr></thead>
              <tbody>{backtests.map((b) => (
                <Fragment key={b.id}>
                  <tr className={sel.includes(b.id) ? "active" : ""}>
                    <td><input type="checkbox" checked={sel.includes(b.id)} onChange={(e) => setSel(e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id))} /></td>
                    <td className="num"><button className="underline decoration-line hover:decoration-ink" onClick={() => setOpen(open === b.id ? null : b.id)}>{b.id}</button></td>
                    <td className="num text-sub">{b.created_at.slice(0, 16).replace("T", " ")}</td>
                    <td>{b.strategy_name}{b.strategy_version ? <span className="text-mute"> v{b.strategy_version}</span> : ""}</td>
                    <td className="text-sub">{b.dataset_name} · <span className="num">{b.data_hash.slice(0, 8)}</span></td>
                    <td className="num text-sub">{b.range_start.slice(0, 10)} → {b.range_end.slice(0, 10)}</td>
                    <td><ClassBadge cls={b.classification} /></td>
                    {cols.map(([k, , d, t]) => <td key={k} className={`num text-right ${t ? toneOf(b.summary?.[k]) : ""}`}>{t ? signed(b.summary?.[k], d) : fmt(b.summary?.[k], d)}</td>)}
                    <td className="whitespace-nowrap">
                      <Button small kind="ghost" onClick={() => downloadUrl(`/api/backtests/${b.id}/export/report.pdf`)}>PDF</Button>
                      <Button small kind="ghost" onClick={() => downloadUrl(`/api/backtests/${b.id}/export/report.json`)}>JSON</Button>
                      <Button small kind="ghost" onClick={() => downloadUrl(`/api/backtests/${b.id}/export/trades.csv`)}>Trades</Button>
                      <Button small kind="ghost" onClick={() => downloadUrl(`/api/backtests/${b.id}/export/equity.csv`)}>Equity</Button>
                    </td>
                    <td className="whitespace-nowrap">
                      <Button small kind="ghost" onClick={() => { setActiveBacktest(b.id); go("stats"); }}>Open</Button>
                      <Button small kind="ghost" onClick={() => del(b)}>Delete</Button>
                    </td>
                  </tr>
                  {open === b.id && (
                    <tr><td colSpan={20} className="bg-canvas">
                      <div className="grid md:grid-cols-3 gap-3 py-2 whitespace-normal">
                        <div><div className="text-sub text-[11.5px] mb-1">Strategy configuration</div><pre className="num text-[11px] max-h-64 overflow-auto scroll-thin bg-white border border-line rounded p-2">{JSON.stringify(b.spec, null, 1)}</pre></div>
                        <div><div className="text-sub text-[11.5px] mb-1">Execution</div><pre className="num text-[11px] max-h-64 overflow-auto scroll-thin bg-white border border-line rounded p-2">{JSON.stringify(b.execution, null, 1)}</pre></div>
                        <div className="text-[12px] space-y-1">
                          <div>Engine version <span className="num">{b.engine_version}</span> · seed <span className="num">{b.seed}</span></div>
                          <div>Dataset id <span className="num">{b.dataset_id}</span></div>
                          <div>Data hash <span className="num">{b.data_hash}</span></div>
                          <textarea className="w-full h-24 mt-2" defaultValue={b.notes || ""} placeholder="Research notes…" onBlur={async (e) => { await api.patchBacktest(b.id, { notes: e.target.value }); toast("Notes saved"); refresh(["backtests"]); }} />
                        </div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              ))}</tbody>
            </table>
          </div>
        )}
      </Panel>
      {chosen.length >= 2 && (
        <Panel title={`Comparing ${chosen.length} stored backtests`} sub={new Set(chosen.map((c) => c.data_hash)).size > 1 ? "Different data versions: not a like-for-like comparison." : "Same data version."}>
          <div className="overflow-x-auto scroll-thin">
            <table className="data text-[12px]">
              <thead><tr><th>Metric</th>{chosen.map((c) => <th key={c.id} className="text-right">{c.strategy_name}<div className="text-mute font-normal num">{c.id}</div></th>)}</tr></thead>
              <tbody>{cols.map(([k, l, d]) => (
                <tr key={k}><td className="text-sub">{l}</td>{chosen.map((c) => <td key={c.id} className="num text-right">{fmt(c.summary?.[k], d)}</td>)}</tr>
              ))}
                <tr><td className="text-sub">Spread / slippage</td>{chosen.map((c) => <td key={c.id} className="num text-right">{fmt(c.execution?.resolved?.spread, 3)} / {fmt(c.execution?.resolved?.slippage, 3)}</td>)}</tr>
                <tr><td className="text-sub">Range</td>{chosen.map((c) => <td key={c.id} className="num text-right">{c.range_start.slice(0, 10)} → {c.range_end.slice(0, 10)}</td>)}</tr>
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
