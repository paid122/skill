import { useMemo, useState } from "react";
import { Dict, fmt, shortTime, signed, toneOf } from "../api";
import Plot, { C } from "./Plot";
import { ClassBadge, Metric } from "./ui";

/** The signature element: expectancy confidence interval drawn against zero. */
export function EvidenceStrip({ bundle, compact = false }: { bundle: Dict; compact?: boolean }) {
  const ev = bundle.evaluation || {};
  const inf = ev.inference || {};
  const ci: [number, number] | undefined = inf.expectancy_ci95_bootstrap;
  const mean = bundle.metrics?.mean_r;
  if (!ci || mean === undefined || mean === null) return null;
  const span = Math.max(Math.abs(ci[0]), Math.abs(ci[1]), Math.abs(mean), 0.1) * 1.25;
  const x = (v: number) => `${50 + (v / span) * 50}%`;
  const col = ci[0] > 0 ? "#DB2777" : ci[1] < 0 ? "#3F3F46" : "#A1A1AA";
  const label: Record<string, string> = {
    strong: "Strong evidence of a positive edge", promising: "Promising but insufficient evidence",
    inconclusive: "Inconclusive", negative: "Evidence of negative expectancy",
  };
  return (
    <div className={compact ? "" : "py-1"}>
      {!compact && (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <div className="text-[22px] leading-7 font-semibold tracking-tight">{label[ev.classification] || "—"}</div>
          <div className="text-sub text-[12px]">historical sample only · not a forecast</div>
        </div>
      )}
      <div className="relative h-12 mt-3 select-none">
        <div className="absolute inset-x-0 top-6 h-px bg-line" />
        <div className="absolute top-2 bottom-2 w-px bg-ink" style={{ left: "50%" }} />
        <div className="absolute text-2xs text-mute num -translate-x-1/2" style={{ left: "50%", top: -2 }}>0 R</div>
        <div className="absolute top-[18px] h-3 rounded-sm" style={{ left: x(ci[0]), width: `calc(${x(ci[1])} - ${x(ci[0])})`, background: col, opacity: 0.85 }} />
        <div className="absolute top-[14px] w-[3px] h-5 bg-ink rounded-sm -translate-x-1/2" style={{ left: x(mean) }} />
        <div className="absolute top-8 text-2xs num text-sub -translate-x-1/2 whitespace-nowrap" style={{ left: x(ci[0]) }}>{fmt(ci[0], 3)}</div>
        <div className="absolute top-8 text-2xs num text-sub -translate-x-1/2 whitespace-nowrap" style={{ left: x(ci[1]) }}>{fmt(ci[1], 3)}</div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-sub mt-1">
        <span>Mean <b className={`num font-medium ${toneOf(mean)}`}>{signed(mean, 3)} R</b> per trade</span>
        <span>95% bootstrap CI <span className="num text-ink">[{fmt(ci[0], 3)}, {fmt(ci[1], 3)}]</span></span>
        <span>p(mean ≤ 0) <span className="num text-ink">{fmt(inf.mean_test?.p_value_positive, 4)}</span></span>
        <span>n = <span className="num text-ink">{bundle.metrics?.total_trades}</span></span>
        <span>PSR <span className="num text-ink">{fmt(inf.psr, 3)}</span></span>
      </div>
    </div>
  );
}

export function MetricsGrid({ m, keys }: { m: Dict; keys?: [string, number?, string?, boolean?][] }) {
  const K: [string, number?, string?, boolean?][] = keys || [
    ["total_trades", 0], ["win_rate", 1, "%"], ["expectancy_r", 3, " R", true], ["profit_factor", 2], ["net_r", 2, " R", true],
    ["net_profit", 0, "", true], ["max_drawdown_r", 2, " R"], ["max_drawdown_pct", 1, "%"], ["sharpe_annual", 2, "", true], ["sortino_annual", 2, "", true],
    ["avg_win_r", 2, " R"], ["avg_loss_r", 2, " R"], ["avg_rr", 2], ["max_consec_losses", 0], ["max_consec_wins", 0],
    ["recovery_factor", 2], ["sharpe_trade", 3], ["std_r", 2], ["avg_drawdown_r", 2, " R"], ["return_pct", 1, "%", true],
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-0.5">
      {K.map(([k, d, s, t]) => <Metric key={k} k={k} value={m?.[k]} d={d ?? 2} suffix={s ?? ""} tone={t} />)}
    </div>
  );
}

export function EquityCharts({ bundle, height = 300 }: { bundle: Dict; height?: number }) {
  const te = bundle.charts?.trade_equity;
  const be = bundle.charts?.bar_equity;
  const [mode, setMode] = useState<"r" | "equity">("r");
  if (!te) return null;
  const x = te.time;
  const data = mode === "r"
    ? [
      { x, y: te.peak_r, name: "Peak", type: "scatter", mode: "lines", line: { color: C.mute, width: 1, dash: "dot" } },
      { x, y: te.cum_r, name: "Cumulative R", type: "scatter", mode: "lines", line: { color: C.ink, width: 1.6 } },
      { x, y: te.dd_r, name: "Drawdown R", type: "scatter", mode: "lines", fill: "tozeroy", line: { color: C.bull, width: 0.8 }, fillcolor: C.bullSoft, yaxis: "y2" },
    ]
    : [
      { x: be.time, y: be.peak, name: "Peak equity", type: "scatter", mode: "lines", line: { color: C.mute, width: 1, dash: "dot" } },
      { x: be.time, y: be.equity, name: "Account equity (mark-to-market)", type: "scatter", mode: "lines", line: { color: C.ink, width: 1.4 } },
      { x: be.time, y: be.dd_pct, name: "Drawdown %", type: "scatter", mode: "lines", fill: "tozeroy", line: { color: C.bull, width: 0.8 }, fillcolor: C.bullSoft, yaxis: "y2" },
    ];
  return (
    <div>
      <div className="flex gap-1 mb-1">
        {(["r", "equity"] as const).map((k) => (
          <button key={k} onClick={() => setMode(k)} className={`px-2 py-0.5 text-[11.5px] rounded border ${mode === k ? "border-ink" : "border-line text-sub"}`}>
            {k === "r" ? "Cumulative R (per trade)" : "Account balance"}
          </button>
        ))}
      </div>
      <Plot height={height} data={data} layout={{
        xaxis: { anchor: "y2" },
        yaxis: { title: { text: mode === "r" ? "R" : "Equity" }, domain: [0.3, 1] },
        yaxis2: { domain: [0, 0.24], gridcolor: C.grid, title: { text: mode === "r" ? "DD R" : "DD %" } },
        margin: { l: 60, r: 16, t: 24, b: 30 },
      }} />
    </div>
  );
}

export function TradeTable({ trades, selected, onSelect, maxHeight = 420 }: { trades: Dict[]; selected?: number | null; onSelect?: (t: Dict) => void; maxHeight?: number }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: "id", dir: 1 });
  const [filter, setFilter] = useState<"all" | "win" | "loss" | "long" | "short">("all");
  const rows = useMemo(() => {
    let r = trades;
    if (filter === "win") r = r.filter((t) => t.r_multiple > 0.05);
    if (filter === "loss") r = r.filter((t) => t.r_multiple < -0.05);
    if (filter === "long" || filter === "short") r = r.filter((t) => t.direction === filter);
    return [...r].sort((a, b) => (a[sort.k] > b[sort.k] ? 1 : a[sort.k] < b[sort.k] ? -1 : 0) * sort.dir);
  }, [trades, sort, filter]);
  const cols: [string, string][] = [["id", "#"], ["direction", "Side"], ["entry_time", "Entry"], ["entry_price", "Entry px"], ["exit_time", "Exit"],
    ["exit_price", "Exit px"], ["exit_reason", "Reason"], ["stop_initial", "Stop"], ["target", "Target"], ["units", "Size"], ["r_multiple", "R"],
    ["pnl_net", "Net P&L"], ["mfe_r", "MFE R"], ["mae_r", "MAE R"], ["bars_held", "Bars"], ["regime_trend", "Regime"]];
  return (
    <div>
      <div className="flex gap-1 mb-2 text-[11.5px]">
        {(["all", "win", "loss", "long", "short"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-2 py-0.5 rounded border ${filter === f ? "border-ink" : "border-line text-sub"}`}>{f}</button>
        ))}
        <span className="ml-auto text-sub self-center">{rows.length} trades · click a row to open it on the chart</span>
      </div>
      <div className="overflow-auto scroll-thin border border-line rounded" style={{ maxHeight }}>
        <table className="data text-[12px]">
          <thead><tr>{cols.map(([k, l]) => (
            <th key={k} onClick={() => setSort({ k, dir: sort.k === k ? (-sort.dir as 1 | -1) : 1 })} className="cursor-pointer select-none">
              {l}{sort.k === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
            </th>))}</tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={`clickable ${selected === t.id ? "active" : ""}`} onClick={() => onSelect?.(t)}>
                <td className="num text-sub">{t.id}</td>
                <td><span className={t.direction === "long" ? "text-bull" : "text-bear"}>{t.direction}</span></td>
                <td className="num">{shortTime(t.entry_time)}</td>
                <td className="num">{fmt(t.entry_price, 2)}</td>
                <td className="num">{shortTime(t.exit_time)}</td>
                <td className="num">{fmt(t.exit_price, 2)}</td>
                <td className="text-sub">{t.exit_reason?.replace(/_/g, " ")}{t.ambiguous_bar ? " *" : ""}</td>
                <td className="num text-sub">{fmt(t.stop_initial, 2)}</td>
                <td className="num text-sub">{fmt(t.target, 2)}</td>
                <td className="num text-sub">{fmt(t.units, 2)}</td>
                <td className={`num font-medium ${toneOf(t.r_multiple)}`}>{signed(t.r_multiple, 2)}</td>
                <td className={`num ${toneOf(t.pnl_net)}`}>{fmt(t.pnl_net, 0)}</td>
                <td className="num text-sub">{fmt(t.mfe_r, 2)}</td>
                <td className="num text-sub">{fmt(t.mae_r, 2)}</td>
                <td className="num text-sub">{t.bars_held}</td>
                <td className="text-sub">{t.regime_trend ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-2xs text-mute mt-1">* the stop and target were both inside the same bar; the engine assumed the conservative outcome.</div>
    </div>
  );
}

export function Questions({ ev }: { ev: Dict }) {
  const dot: Record<string, string> = { good: "bg-bull", warn: "bg-warn", bad: "bg-bear", neutral: "bg-mute" };
  return (
    <ol className="divide-y divide-hair">
      {(ev.questions || []).map((q: Dict) => (
        <li key={q.id} className="py-2.5 grid grid-cols-[14px,1fr] gap-2">
          <span className={`mt-1.5 w-2 h-2 rounded-full ${dot[q.status] || "bg-mute"}`} />
          <div>
            <div className="font-medium text-[12.5px]">{q.id}. {q.q}</div>
            <div className="text-sub text-[12.5px] leading-relaxed mt-0.5">{q.a}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function RHistogram({ trades, eps = 0.05, height = 240 }: { trades: Dict[]; eps?: number; height?: number }) {
  const r = trades.map((t) => t.r_multiple);
  return (
    <Plot height={height} data={[
      { x: r.filter((v) => v > eps), type: "histogram", name: "Winners", marker: { color: C.bull }, xbins: { size: 0.25 } },
      { x: r.filter((v) => v < -eps), type: "histogram", name: "Losers", marker: { color: C.bear }, xbins: { size: 0.25 } },
      { x: r.filter((v) => Math.abs(v) <= eps), type: "histogram", name: "Break-even", marker: { color: C.mute }, xbins: { size: 0.25 } },
    ]} layout={{ barmode: "overlay", xaxis: { title: { text: "R per trade" } }, yaxis: { title: { text: "trades" } } }} />
  );
}

export { ClassBadge };
