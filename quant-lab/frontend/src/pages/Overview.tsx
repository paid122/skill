import { fmt, signed, toneOf } from "../api";
import { EquityCharts, EvidenceStrip } from "../components/analysis";
import Plot, { C } from "../components/Plot";
import { Button, ClassBadge, Panel } from "../components/ui";
import { useStore } from "../store";

const STEPS: [string, string, string][] = [
  ["Import real data", "Download from Yahoo Finance or Binance, or upload a CSV. Data is validated and versioned.", "data"],
  ["Define the rules", "Combine indicators, price action and expressions visually, or write a sandboxed Python module.", "builder"],
  ["Backtest", "Event-driven engine: bar-close signals, next-open fills, spread, slippage and commission.", "backtester"],
  ["Interrogate the result", "Statistical tests, Monte Carlo, regimes, walk-forward and overfitting diagnostics.", "stats"],
];

export default function Overview() {
  const { datasets, strategies, backtests, bundle, activeBacktest, setActiveBacktest, go, meta } = useStore();
  const counts = ["strong", "promising", "inconclusive", "negative"].map((c) => backtests.filter((b) => b.classification === c).length);
  const fresh = !datasets.length || !backtests.length;
  return (
    <div className="space-y-4 max-w-[1600px]">
      <section className="bg-panel border border-line rounded-md p-5">
        <div className="grid lg:grid-cols-[1fr,auto] gap-6 items-start">
          <div className="min-w-0">
            <h2 className="text-[26px] leading-8 font-semibold tracking-tight">Does this strategy have a repeatable, statistically defensible edge?</h2>
            {bundle && activeBacktest ? (
              <div className="mt-4">
                <div className="text-[12px] text-sub mb-1 flex flex-wrap items-center gap-2">Active research: <b className="text-ink font-medium">{bundle.backtest.strategy_name}</b> on {bundle.backtest.dataset_name}
                  <span className="num text-mute">{bundle.backtest.id}</span></div>
                <EvidenceStrip bundle={bundle} />
              </div>
            ) : (
              <p className="text-sub mt-2 max-w-2xl leading-relaxed">Quant Lab answers that question with historical data only: real candles, a conservative execution model, and statistics that say how much confidence the sample actually supports.</p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-4 text-right">
            {[["Datasets", datasets.length, "data"], ["Strategies", strategies.length, "builder"], ["Backtests", backtests.length, "reports"]].map(([l, n, p]) => (
              <button key={l as string} onClick={() => go(p as any)} className="text-right hover:opacity-70">
                <div className="num text-[28px] leading-8">{n as number}</div><div className="text-[11.5px] text-sub">{l as string}</div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {fresh && (
        <section className="grid md:grid-cols-4 gap-px bg-line border border-line rounded-md overflow-hidden">
          {STEPS.map(([t, d, p], i) => (
            <button key={t} onClick={() => go(p as any)} className="bg-panel p-4 text-left hover:bg-canvas">
              <div className="num text-bull text-[12px]">Step {i + 1}</div>
              <div className="font-medium mt-1">{t}</div>
              <div className="text-sub text-[12px] mt-1 leading-snug">{d}</div>
            </button>
          ))}
        </section>
      )}

      {bundle && activeBacktest && bundle.trades?.length > 0 && (
        <div className="grid xl:grid-cols-[1fr,380px] gap-4">
          <Panel title="Equity" actions={<><Button small onClick={() => go("chart")}>Chart</Button><Button small onClick={() => go("montecarlo")}>Monte Carlo</Button><Button small onClick={() => go("stats")}>Statistics</Button></>}>
            <EquityCharts bundle={bundle} height={280} />
          </Panel>
          <Panel title="Key numbers">
            <div className="grid grid-cols-2 gap-y-3 gap-x-4">
              {[["Trades", bundle.metrics.total_trades, 0, ""], ["Win rate", bundle.metrics.win_rate, 1, "%"], ["Expectancy", bundle.metrics.expectancy_r, 3, " R"],
                ["Profit factor", bundle.metrics.profit_factor, 2, ""], ["Net R", bundle.metrics.net_r, 1, ""], ["Max drawdown", bundle.metrics.max_drawdown_r, 1, " R"],
                ["Sharpe (ann.)", bundle.metrics.sharpe_annual, 2, ""], ["Hold-out exp.", bundle.evaluation.oos?.out_of_sample?.mean_r, 3, " R"]].map(([l, v, d, s]) => (
                <div key={l as string}><div className="text-[11.5px] text-sub">{l as string}</div><div className={`num text-[18px] ${["Expectancy", "Net R", "Hold-out exp."].includes(l as string) ? toneOf(v) : ""}`}>{fmt(v, d as number, s as string)}</div></div>
              ))}
            </div>
          </Panel>
        </div>
      )}

      <div className="grid xl:grid-cols-[1fr,380px] gap-4">
        <Panel title="Recent backtests" pad={false} actions={<Button small onClick={() => go("backtester")}>New backtest</Button>}>
          {!backtests.length ? <div className="p-4 text-sub">No backtests yet.</div> : (
            <div className="overflow-x-auto scroll-thin">
              <table className="data text-[12px]">
                <thead><tr><th>Strategy</th><th>Dataset</th><th>Verdict</th><th className="text-right">Trades</th><th className="text-right">Win %</th><th className="text-right">Exp. R</th><th className="text-right">PF</th><th className="text-right">Max DD R</th><th>Run</th></tr></thead>
                <tbody>{backtests.slice(0, 12).map((b) => (
                  <tr key={b.id} className={`clickable ${b.id === activeBacktest ? "active" : ""}`} onClick={() => setActiveBacktest(b.id)}>
                    <td className="font-medium">{b.strategy_name}</td><td className="text-sub">{b.dataset_name}</td><td><ClassBadge cls={b.classification} /></td>
                    <td className="num text-right">{b.summary?.total_trades}</td><td className="num text-right">{fmt(b.summary?.win_rate, 1)}</td>
                    <td className={`num text-right ${toneOf(b.summary?.expectancy_r)}`}>{signed(b.summary?.expectancy_r, 3)}</td><td className="num text-right">{fmt(b.summary?.profit_factor, 2)}</td>
                    <td className="num text-right">{fmt(b.summary?.max_drawdown_r, 1)}</td><td className="num text-sub">{b.created_at.slice(5, 16).replace("T", " ")}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel title="Evidence across all backtests">
          {backtests.length ? (
            <Plot height={200} data={[{ x: ["Strong", "Promising", "Inconclusive", "Negative"], y: counts, type: "bar", marker: { color: [C.bull, "#F9A8D4", C.mute, C.bear] }, text: counts.map(String), textposition: "outside" }]}
              layout={{ yaxis: { range: [0, Math.max(...counts, 1) * 1.25] }, margin: { l: 30, r: 10, t: 16, b: 30 } }} />
          ) : <div className="text-sub text-[12px]">Verdicts appear here as you run backtests.</div>}
          <div className="text-2xs text-mute mt-2 leading-snug">
            Every additional configuration tested on the same data raises the odds that a "good" result is luck. Treat the count of backtests itself as part of the evidence.
          </div>
          <div className="mt-3 text-[11.5px] text-sub">Python sandbox: {meta?.sandbox?.method}</div>
        </Panel>
      </div>
    </div>
  );
}
