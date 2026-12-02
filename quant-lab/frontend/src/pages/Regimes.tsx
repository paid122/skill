import { useEffect, useState } from "react";
import { api, Dict, fmt, signed, toneOf } from "../api";
import Plot, { C, pinkScale } from "../components/Plot";
import { Button, Empty, Field, Num, Panel, Spinner } from "../components/ui";
import { useStore } from "../store";

const TITLES: Record<string, string> = { trend: "Trending vs ranging (ADX)", volatility: "Volatility (ATR% percentile)", direction: "Bullish vs bearish (price vs SMA & slope)" };
const COLORS: Record<string, string> = { trending: C.bull, ranging: C.bear, transitional: C.mute, high_vol: C.bull, low_vol: C.bear, normal_vol: C.mute, bullish: C.bull, bearish: C.bear, neutral: C.mute, unknown: "#E4E4E7" };

export default function Regimes() {
  const { bundle, activeBacktest, meta, go, toast } = useStore();
  const [cfg, setCfg] = useState<Dict>({});
  const [data, setData] = useState<Dict | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (meta) setCfg(meta.regime_defaults); }, [meta]);
  useEffect(() => { setData(bundle?.regimes || null); }, [bundle]);
  if (!activeBacktest || !bundle) return <Empty title="Select a backtest" action={<Button onClick={() => go("backtester")}>Run one</Button>} />;
  if (!data) return <Empty title="No trades to attribute to regimes" />;
  const recompute = async () => {
    setBusy(true);
    try { setData(await api.regimes(activeBacktest, cfg)); } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const tl = data.timeline;
  const segs = (dim: string) => {
    const xs: string[] = tl.time, lab: string[] = tl[dim];
    const groups = Array.from(new Set(lab));
    return groups.map((g) => ({ x: xs, y: tl.close.map((v: number, i: number) => (lab[i] === g ? v : null)), type: "scatter", mode: "lines", name: g, connectgaps: false, line: { color: COLORS[g] || C.ink, width: 1.4 } }));
  };
  const m = data.matrix as Dict[];
  const tr = ["trending", "transitional", "ranging"], vo = ["low_vol", "normal_vol", "high_vol"];
  const z = tr.map((t) => vo.map((v) => m.find((x) => x.trend === t && x.volatility === v)?.expectancy_r ?? null));
  const txt = tr.map((t) => vo.map((v) => { const c = m.find((x) => x.trend === t && x.volatility === v); return c ? `${c.expectancy_r.toFixed(2)}R · n=${c.trades}` : ""; }));
  const zmax = Math.max(0.3, ...m.filter((x) => x.trades >= 5).map((x) => Math.abs(x.expectancy_r)));
  return (
    <div className="space-y-4">
      <Panel title="Regime classification" sub="Each bar is labelled using only information available at its close; trades are attributed to the regime of their signal bar. Labels describe the past and are not forecasts of future regimes."
        actions={<Button small onClick={recompute} disabled={busy}>{busy ? "…" : "Recompute"}</Button>}>
        <div className="grid grid-cols-3 md:grid-cols-9 gap-2">
          {[["adx_period", "ADX period"], ["adx_trend", "ADX ≥ trending"], ["adx_range", "ADX ≤ ranging"], ["vol_atr_period", "ATR period"], ["vol_lookback", "Vol lookback"],
            ["vol_high", "High-vol pctl ≥"], ["vol_low", "Low-vol pctl ≤"], ["ma_period", "Trend MA"], ["slope_bars", "Slope bars"]].map(([k, l]) => (
            <Field key={k} label={l}><Num value={cfg[k]} onChange={(v) => setCfg({ ...cfg, [k]: v })} /></Field>
          ))}
        </div>
        {busy && <div className="mt-2"><Spinner /></div>}
      </Panel>
      <div className="grid xl:grid-cols-3 gap-4">
        {Object.entries(data.dimensions).map(([dim, d]: [string, any]) => (
          <Panel key={dim} title={TITLES[dim]} sub={d.test ? `Kruskal-Wallis p = ${fmt(d.test.p_value, 3)} ${d.test.p_value < 0.05 ? "(regime-dependent)" : "(no significant difference)"}` : "not enough trades per regime to test"}>
            <Plot height={200} data={[{ x: d.rows.map((r: Dict) => r.group), y: d.rows.map((r: Dict) => r.expectancy_r), type: "bar", text: d.rows.map((r: Dict) => `n=${r.trades}`), textposition: "outside",
              marker: { color: d.rows.map((r: Dict) => COLORS[r.group] || C.ink) } }]} layout={{ yaxis: { title: { text: "expectancy R" } }, margin: { l: 44, r: 8, t: 16, b: 30 } }} />
            <table className="data text-[12px] mt-2">
              <thead><tr><th>Regime</th><th className="text-right">% of bars</th><th className="text-right">Trades</th><th className="text-right">Win %</th><th className="text-right">Exp. R</th><th className="text-right">PF</th></tr></thead>
              <tbody>{d.rows.map((r: Dict) => (
                <tr key={r.group}><td>{r.group.replace("_", " ")}</td><td className="num text-right">{fmt(r.bar_share_pct, 0)}</td><td className="num text-right">{r.trades}</td><td className="num text-right">{fmt(r.win_rate, 1)}</td>
                  <td className={`num text-right ${toneOf(r.expectancy_r)}`}>{signed(r.expectancy_r, 3)}</td><td className="num text-right">{fmt(r.profit_factor, 2)}</td></tr>
              ))}</tbody>
            </table>
          </Panel>
        ))}
      </div>
      <div className="grid xl:grid-cols-[420px,1fr] gap-4">
        <Panel title="Trend × volatility expectancy">
          <Plot height={300} data={[{ z, x: vo.map((v) => v.replace("_", " ")), y: tr, text: txt, texttemplate: "%{text}", type: "heatmap", colorscale: pinkScale, zmin: -zmax, zmax, xgap: 2, ygap: 2, hoverinfo: "text" }]}
            layout={{ margin: { l: 90, r: 10, t: 10, b: 40 } }} />
        </Panel>
        <Panel title="Price coloured by regime">
          <div className="grid gap-2">
            {(["trend", "volatility", "direction"] as const).map((dim) => (
              <Plot key={dim} height={160} data={segs(dim)} layout={{ margin: { l: 50, r: 10, t: 22, b: 24 }, legend: { orientation: "h", y: 1.25, font: { size: 10 } } }} />
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
