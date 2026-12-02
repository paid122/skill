import { useState } from "react";
import { Dict, fmt, signed, toneOf } from "../api";
import { EquityCharts, EvidenceStrip, MetricsGrid, Questions, RHistogram } from "../components/analysis";
import Plot, { C, pinkScale } from "../components/Plot";
import { Button, Empty, KV, Panel, Tabs } from "../components/ui";
import { useStore } from "../store";

type T = "summary" | "dist" | "scatter" | "heat" | "rolling" | "break" | "dd";
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function Stats() {
  const { bundle, activeBacktest, go } = useStore();
  const [tab, setTab] = useState<T>("summary");
  if (!activeBacktest || !bundle) return <Empty title="Select a backtest" action={<Button onClick={() => go("backtester")}>Run one</Button>} />;
  if (!bundle.trades.length) return <Empty title="This backtest produced no trades">Nothing to analyse. Check the signal counts in the Strategy Builder.</Empty>;
  return (
    <div className="space-y-4">
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "summary", label: "Evaluation" }, { id: "dist", label: "Distributions" }, { id: "scatter", label: "Scatter plots" },
        { id: "heat", label: "Heatmaps & calendar" }, { id: "rolling", label: "Rolling metrics" }, { id: "break", label: "Breakdowns" }, { id: "dd", label: "Drawdowns" },
      ]} />
      {tab === "summary" && <Summary b={bundle} />}
      {tab === "dist" && <Distributions b={bundle} />}
      {tab === "scatter" && <Scatters b={bundle} />}
      {tab === "heat" && <Heat b={bundle} />}
      {tab === "rolling" && <Rolling b={bundle} />}
      {tab === "break" && <Breakdowns b={bundle} />}
      {tab === "dd" && <Drawdowns b={bundle} />}
    </div>
  );
}

function Summary({ b }: { b: Dict }) {
  const ev = b.evaluation, inf = ev.inference, oos = ev.oos;
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr,420px]">
      <div className="space-y-4 min-w-0">
        <Panel><EvidenceStrip bundle={b} /></Panel>
        <Panel title="Automatic evaluation" sub="Eleven research questions, answered from this backtest's data."><Questions ev={ev} /></Panel>
        <Panel title="All performance metrics" sub="Click any metric for its formula."><MetricsGrid m={b.metrics} /></Panel>
      </div>
      <div className="space-y-4">
        <Panel title="Statistical tests">
          <KV rows={[
            ["Trades (n)", inf.n],
            ["Mean R ± s.e.", `${fmt(inf.mean_test?.mean, 3)} ± ${fmt(inf.mean_test?.se, 3)}`],
            ["t-statistic", fmt(inf.mean_test?.t_stat, 2)],
            ["p (mean ≤ 0), one-sided", fmt(inf.mean_test?.p_value_positive, 4)],
            ["Wilcoxon p (median > 0)", fmt(inf.mean_test?.wilcoxon_p_positive, 4)],
            ["95% t-interval", `[${fmt(inf.mean_test?.ci95?.[0], 3)}, ${fmt(inf.mean_test?.ci95?.[1], 3)}]`],
            ["95% bootstrap interval", `[${fmt(inf.expectancy_ci95_bootstrap?.[0], 3)}, ${fmt(inf.expectancy_ci95_bootstrap?.[1], 3)}]`],
            ["Win rate 95% Wilson", `${fmt(inf.win_rate_ci95?.[0], 1)}–${fmt(inf.win_rate_ci95?.[1], 1)}%`],
            ["Break-even win rate", fmt(inf.win_rate_test?.breakeven_win_rate, 1, "%")],
            ["Binomial p (win rate > BE)", fmt(inf.win_rate_test?.p_value, 4)],
            ["Trades for 80% power", inf.required_trades_80pct_power ?? "n/a"],
            ["Probabilistic Sharpe", fmt(inf.psr, 3)],
          ]} />
        </Panel>
        {oos?.available && (
          <Panel title="In-sample vs hold-out" sub={`Chronological split at ${oos.split_time.slice(0, 10)} (last 30% of trades)`}>
            <table className="data text-[12px]">
              <thead><tr><th /><th className="text-right">In-sample</th><th className="text-right">Hold-out</th></tr></thead>
              <tbody>{[["total_trades", 0], ["win_rate", 1], ["mean_r", 3], ["profit_factor", 2], ["net_r", 1], ["max_drawdown_r", 1]].map(([k, d]) => (
                <tr key={k as string}><td className="text-sub">{k as string}</td><td className="num text-right">{fmt(oos.in_sample[k as string], d as number)}</td><td className="num text-right">{fmt(oos.out_of_sample[k as string], d as number)}</td></tr>
              ))}</tbody>
            </table>
            <div className="text-2xs text-mute mt-2">Welch p for the difference: {fmt(oos.difference_test?.welch_p, 3)}</div>
          </Panel>
        )}
        {b.cost_sensitivity && (
          <Panel title="Transaction-cost sensitivity">
            <Plot height={200} data={[{ x: b.cost_sensitivity.map((c: Dict) => c.multiplier), y: b.cost_sensitivity.map((c: Dict) => c.expectancy_r), type: "scatter", mode: "lines+markers",
              line: { color: C.ink }, marker: { color: b.cost_sensitivity.map((c: Dict) => (c.expectancy_r > 0 ? C.bull : C.bear)), size: 8 } }]}
              layout={{ xaxis: { title: { text: "× modelled costs" } }, yaxis: { title: { text: "expectancy R" }, zeroline: true, zerolinecolor: C.ink }, margin: { l: 50, r: 10, t: 10, b: 36 } }} />
          </Panel>
        )}
      </div>
    </div>
  );
}

function Distributions({ b }: { b: Dict }) {
  const tr: Dict[] = b.trades;
  const s = b.charts.streaks;
  const count = (a: number[]) => { const m: Record<number, number> = {}; a.forEach((x) => (m[x] = (m[x] || 0) + 1)); return m; };
  const ls = count(s.losing), ws = count(s.winning);
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="R per trade"><RHistogram trades={tr} eps={b.metrics.be_eps} /></Panel>
      <Panel title="Return per trade (% of equity)">
        <Plot height={240} data={[{ x: tr.map((t) => t.return_pct), type: "histogram", marker: { color: C.ink }, nbinsx: 50 }]} layout={{ xaxis: { title: { text: "% return" } } }} />
      </Panel>
      <Panel title="Winning trades distribution">
        <Plot height={220} data={[{ x: tr.filter((t) => t.r_multiple > b.metrics.be_eps).map((t) => t.r_multiple), type: "histogram", marker: { color: C.bull }, nbinsx: 30 }]} layout={{ xaxis: { title: { text: "R" } } }} />
      </Panel>
      <Panel title="Losing trades distribution">
        <Plot height={220} data={[{ x: tr.filter((t) => t.r_multiple < -b.metrics.be_eps).map((t) => t.r_multiple), type: "histogram", marker: { color: C.bear }, nbinsx: 30 }]} layout={{ xaxis: { title: { text: "R" } } }} />
      </Panel>
      <Panel title="Consecutive streak lengths">
        <Plot height={220} data={[
          { x: Object.keys(ls).map(Number), y: Object.values(ls), type: "bar", name: "losing streaks", marker: { color: C.bear } },
          { x: Object.keys(ws).map(Number), y: Object.values(ws), type: "bar", name: "winning streaks", marker: { color: C.bull } },
        ]} layout={{ barmode: "group", xaxis: { title: { text: "streak length (trades)" }, dtick: 1 }, yaxis: { title: { text: "occurrences" } } }} />
      </Panel>
      <Panel title="Excursions: MFE and MAE (R)">
        <Plot height={220} data={[
          { x: tr.map((t) => t.mfe_r), type: "histogram", name: "max favourable", marker: { color: C.bull }, opacity: 0.75, nbinsx: 40 },
          { x: tr.map((t) => -t.mae_r), type: "histogram", name: "max adverse (neg.)", marker: { color: C.bear }, opacity: 0.75, nbinsx: 40 },
        ]} layout={{ barmode: "overlay", xaxis: { title: { text: "R" } } }} />
      </Panel>
      <Panel title="Volatility at entry (ATR % of price)">
        <Plot height={220} data={[{ x: b.charts.atr_distribution, type: "histogram", marker: { color: C.sub }, nbinsx: 40 }]} layout={{ xaxis: { title: { text: "ATR %" } } }} />
      </Panel>
      <Panel title="Holding time">
        <Plot height={220} data={[{ x: tr.map((t) => t.bars_held), type: "histogram", marker: { color: C.ink }, nbinsx: 40 }]} layout={{ xaxis: { title: { text: "bars held" } } }} />
      </Panel>
    </div>
  );
}

function sc(x: number[], y: number[], xt: string, yt: string, text?: string[]) {
  return <Plot height={280} data={[{ x, y, text, type: "scatter", mode: "markers", marker: { size: 6, color: y.map((v) => (v > 0 ? C.bull : C.bear)), opacity: 0.7 } }]}
    layout={{ xaxis: { title: { text: xt } }, yaxis: { title: { text: yt }, zeroline: true, zerolinecolor: "#A1A1AA" } }} />;
}

function Scatters({ b }: { b: Dict }) {
  const tr: Dict[] = b.trades;
  const r = tr.map((t) => t.r_multiple);
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="Risk versus reward" sub="Currency risked vs net P&L">{sc(tr.map((t) => t.risk_amount), tr.map((t) => t.pnl_net), "risk amount", "net P&L")}</Panel>
      <Panel title="Trade duration versus profitability">{sc(tr.map((t) => t.duration_hours), r, "duration (hours)", "R")}</Panel>
      <Panel title="Volatility versus returns">{sc(tr.map((t) => t.atr_pct), r, "ATR % at entry", "R")}</Panel>
      <Panel title="Volume versus returns" sub="Signal-bar volume ÷ 20-bar average">{sc(tr.map((t) => t.volume_ratio), r, "relative volume", "R")}</Panel>
      <Panel title="Max adverse excursion versus result">{sc(tr.map((t) => t.mae_r), r, "MAE (R)", "R")}</Panel>
      <Panel title="Max favourable excursion versus result" sub="Points far right of the diagonal gave back open profit">{sc(tr.map((t) => t.mfe_r), r, "MFE (R)", "R")}</Panel>
    </div>
  );
}

function Heat({ b }: { b: Dict }) {
  const my = b.charts.month_year_heatmap as Dict[];
  const years = Array.from(new Set(my.map((x) => x.year))).sort();
  const z = years.map((y) => MON.map((_, m) => my.find((x) => x.year === y && x.month === m + 1)?.net_r ?? null));
  const zmax = Math.max(1, ...my.map((x) => Math.abs(x.net_r)));
  const dh = b.charts.dow_hour_heatmap as Dict[];
  const hours = [...Array(24).keys()];
  const z2 = [0, 1, 2, 3, 4, 5, 6].map((d) => hours.map((h) => dh.find((x) => x.dow === d && x.hour === h)?.expectancy_r ?? null));
  const t2 = [0, 1, 2, 3, 4, 5, 6].map((d) => hours.map((h) => { const c = dh.find((x) => x.dow === d && x.hour === h); return c ? `${c.trades} trades` : ""; }));
  const z2max = Math.max(0.5, ...dh.filter((x) => x.trades >= 3).map((x) => Math.abs(x.expectancy_r)));
  const bar = (rows: Dict[], title: string) => (
    <Panel title={title}>
      <Plot height={220} data={[{ x: rows.map((r) => r.group), y: rows.map((r) => r.expectancy_r), type: "bar", text: rows.map((r) => `n=${r.trades}`), textposition: "outside",
        marker: { color: rows.map((r) => (r.expectancy_r > 0 ? C.bull : C.bear)) } }]} layout={{ yaxis: { title: { text: "expectancy R" } } }} />
    </Panel>
  );
  const dowRows = [...b.charts.by_dow].sort((a: Dict, c: Dict) => DOW.indexOf(a.group) - DOW.indexOf(c.group));
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="Monthly performance (net R)" className="lg:col-span-2">
        <Plot height={Math.max(160, 40 + years.length * 34)} data={[{ z, x: MON, y: years.map(String), type: "heatmap", colorscale: pinkScale, zmin: -zmax, zmax, xgap: 2, ygap: 2,
          text: z.map((row) => row.map((v) => (v === null ? "" : v.toFixed(1)))), texttemplate: "%{text}", hovertemplate: "%{y} %{x}: %{z:.2f}R<extra></extra>" }]}
          layout={{ yaxis: { type: "category", autorange: "reversed" }, margin: { l: 50, r: 10, t: 10, b: 30 } }} />
      </Panel>
      <Panel title="Day-of-week × hour (UTC) expectancy" className="lg:col-span-2" sub="Cells with few trades are noise; hover to see counts.">
        <Plot height={260} data={[{ z: z2, x: hours, y: DOW, text: t2, type: "heatmap", colorscale: pinkScale, zmin: -z2max, zmax: z2max, xgap: 1, ygap: 1,
          hovertemplate: "%{y} %{x}:00 · %{z:.2f}R · %{text}<extra></extra>" }]} layout={{ yaxis: { autorange: "reversed" }, xaxis: { dtick: 1 } }} />
      </Panel>
      {bar(b.charts.by_session, "Session performance (entry time, UTC)")}
      {bar(dowRows, "Day-of-week performance")}
    </div>
  );
}

function Rolling({ b }: { b: Dict }) {
  const r = b.charts.rolling;
  const line = (y: number[], name: string, ref?: number) => (
    <Plot height={220} data={[{ x: r.x, y, type: "scatter", mode: "lines", line: { color: C.ink, width: 1.3 }, name }]}
      layout={{ shapes: ref !== undefined ? [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: ref, y1: ref, line: { color: C.bull, dash: "dash", width: 1 } }] : [], xaxis: { title: { text: "trade #" } } }} />
  );
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title={`Rolling win rate (${r.window} trades)`}>{line(r.win_rate, "win rate", b.metrics.win_rate)}</Panel>
      <Panel title={`Rolling expectancy (${r.window} trades)`}>{line(r.expectancy, "expectancy", 0)}</Panel>
      <Panel title={`Rolling profit factor (${r.window} trades)`}>{line(r.profit_factor, "PF", 1)}</Panel>
      <Panel title={`Rolling per-trade Sharpe (${r.window} trades)`}>{line(r.sharpe, "Sharpe", 0)}</Panel>
    </div>
  );
}

function Breakdowns({ b }: { b: Dict }) {
  const ch = b.charts;
  const tbl = (rows: Dict[], title: string) => (
    <Panel title={title} pad={false}>
      <table className="data text-[12px]">
        <thead><tr><th>Group</th><th className="text-right">Trades</th><th className="text-right">Win %</th><th className="text-right">Expectancy</th><th className="text-right">PF</th><th className="text-right">Net R</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.group}><td>{r.group.replace(/_/g, " ")}</td><td className="num text-right">{r.trades}</td><td className="num text-right">{fmt(r.win_rate, 1)}</td>
            <td className={`num text-right ${toneOf(r.expectancy_r)}`}>{signed(r.expectancy_r, 3)}</td><td className="num text-right">{fmt(r.profit_factor, 2)}</td><td className={`num text-right ${toneOf(r.net_r)}`}>{fmt(r.net_r, 1)}</td></tr>
        ))}</tbody>
      </table>
    </Panel>
  );
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="Monthly returns (% of equity, compounded)" className="lg:col-span-2">
        <Plot height={240} data={[{ x: ch.monthly_return_pct.map((m: Dict) => m.month), y: ch.monthly_return_pct.map((m: Dict) => m.return_pct), type: "bar",
          marker: { color: ch.monthly_return_pct.map((m: Dict) => (m.return_pct > 0 ? C.bull : C.bear)) } }]} layout={{ yaxis: { title: { text: "%" } } }} />
      </Panel>
      <Panel title="Annual returns (net R)">
        <Plot height={220} data={[{ x: ch.by_year.map((r: Dict) => r.group), y: ch.by_year.map((r: Dict) => r.net_r), type: "bar", text: ch.by_year.map((r: Dict) => `n=${r.trades}`), textposition: "outside",
          marker: { color: ch.by_year.map((r: Dict) => (r.net_r > 0 ? C.bull : C.bear)) } }]} layout={{ xaxis: { type: "category" } }} />
      </Panel>
      <Panel title="Long versus short">
        <table className="data text-[12px]">
          <thead><tr><th /><th className="text-right">Long</th><th className="text-right">Short</th></tr></thead>
          <tbody>{[["total_trades", 0], ["win_rate", 1], ["expectancy_r", 3], ["profit_factor", 2], ["net_r", 1], ["max_drawdown_r", 1], ["avg_win_r", 2], ["avg_loss_r", 2]].map(([k, d]) => (
            <tr key={k as string}><td className="text-sub">{k as string}</td><td className="num text-right">{fmt(ch.long_short.long?.[k as string], d as number)}</td><td className="num text-right">{fmt(ch.long_short.short?.[k as string], d as number)}</td></tr>
          ))}</tbody>
        </table>
      </Panel>
      {tbl(ch.by_exit_reason, "By exit reason")}
      {tbl(ch.by_session, "By session")}
      {tbl(ch.by_year, "By year")}
      {tbl(ch.by_direction, "By direction")}
    </div>
  );
}

function Drawdowns({ b }: { b: Dict }) {
  const ep = b.charts.drawdown_episodes as Dict[];
  return (
    <div className="space-y-4">
      <Panel title="Equity, peak and drawdown"><EquityCharts bundle={b} height={360} /></Panel>
      <Panel title="Largest drawdown episodes" sub="Depth in R, measured trade by trade; recovery = trades from start until a new equity high." pad={false}>
        <table className="data text-[12px]">
          <thead><tr><th>#</th><th>Started</th><th>Ended / recovered</th><th className="text-right">Depth (R)</th><th className="text-right">Length (trades)</th><th>Status</th></tr></thead>
          <tbody>{ep.map((e, i) => (
            <tr key={i}><td className="num text-sub">{i + 1}</td><td className="num">{e.start_time.slice(0, 16)}</td><td className="num">{e.end_time.slice(0, 16)}</td>
              <td className="num text-right text-bear">{fmt(e.depth, 2)}</td><td className="num text-right">{e.length}</td><td className={e.recovered ? "text-sub" : "text-bull"}>{e.recovered ? "recovered" : "ongoing"}</td></tr>
          ))}</tbody>
        </table>
      </Panel>
    </div>
  );
}
