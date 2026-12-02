"""Assemble the complete analytics payload for a backtest (used by the API and PDF report)."""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..engine.backtest import ExecutionConfig, run_backtest
from ..engine.runner import RunContext
from .evaluation import evaluate
from .metrics import METRIC_DOCS, compute_metrics, drawdown_episodes, drawdown_series, group_metrics, rolling_metrics, streaks
from .regime import attach_regimes, regime_analysis

SESSIONS = [("Asia", 0, 7), ("London", 7, 12), ("New York", 12, 21), ("Late", 21, 24)]


def _session(h: int) -> str:
    for name, a, b in SESSIONS:
        if a <= h < b:
            return name
    return "Late"


def cost_sensitivity(ctx: RunContext, spec: dict, ex: ExecutionConfig, mults=(0.0, 0.5, 1.0, 1.5, 2.0, 3.0), eps: float = 0.05) -> list[dict]:
    out = []
    for m in mults:
        e2 = ExecutionConfig(**{**ex.__dict__, "cost_multiplier": m})
        res = run_backtest(ctx.df, ctx.signals, spec, e2, ctx.start_idx, ctx.end_idx)
        tdf = res.trades_df()
        met = compute_metrics(tdf, eps=eps) if len(tdf) else {"total_trades": 0}
        out.append({"multiplier": m, "trades": met.get("total_trades", 0), "expectancy_r": met.get("mean_r"),
                    "net_r": met.get("net_r"), "profit_factor": met.get("profit_factor"), "win_rate": met.get("win_rate")})
    return out


def _clean(x):
    if isinstance(x, float):
        if np.isnan(x):
            return None
        if np.isinf(x):
            return "inf" if x > 0 else "-inf"
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, (np.floating,)):
        return _clean(float(x))
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, np.bool_):
        return bool(x)
    return x


def build_bundle(ctx: RunContext, spec: dict, ex: ExecutionConfig, eps: float = 0.05, audit: dict | None = None,
                 overfit: dict | None = None, regime_cfg: dict | None = None, with_costs: bool = True) -> dict:
    res = ctx.result
    tdf = res.trades_df()
    df = ctx.df
    eq = res.equity[ctx.start_idx:res.last_bar + 1]
    idx = df.index[ctx.start_idx:res.last_bar + 1]
    metrics = compute_metrics(tdf, eq, idx, ex.initial_capital, eps)
    regimes = regime_analysis(df, tdf, regime_cfg, eps) if len(tdf) else None
    costs = cost_sensitivity(ctx, spec, ex, eps=eps) if with_costs and len(tdf) else None
    evaluation = evaluate(tdf, metrics, costs, regimes, audit, overfit, eps)

    charts: dict = {}
    if len(tdf):
        tdf = attach_regimes(df, tdf, regime_cfg)
        sig_i = df.index.get_indexer(pd.to_datetime(tdf["signal_time"]))
        vol = df.volume.to_numpy()
        vavg = pd.Series(vol).rolling(20, min_periods=5).mean().to_numpy()
        tdf["volume_ratio"] = np.where(vavg[sig_i] > 0, vol[sig_i] / vavg[sig_i], np.nan)
        tdf["atr_pct"] = 100 * tdf["entry_atr"] / tdf["entry_price"]
        r = tdf["r_multiple"].to_numpy()
        cum = np.cumsum(r)
        dd = drawdown_series(cum)
        et = pd.to_datetime(tdf["exit_time"])
        charts["trade_equity"] = {"time": tdf["exit_time"].tolist(), "cum_r": cum.tolist(), "peak_r": np.maximum.accumulate(np.concatenate([[0], cum]))[1:].tolist(),
                                  "dd_r": (-dd).tolist(), "equity": tdf["equity_after"].tolist()}
        charts["drawdown_episodes"] = [{**e, "start_time": tdf["exit_time"].iat[e["start"]], "end_time": tdf["exit_time"].iat[e["end"]]}
                                       for e in sorted(drawdown_episodes(cum), key=lambda e: -e["depth"])[:10]]
        step = max(1, len(eq) // 3000)
        peak = np.maximum.accumulate(eq)
        charts["bar_equity"] = {"time": [str(t) for t in idx[::step]], "equity": eq[::step].tolist(), "peak": peak[::step].tolist(),
                                "dd_pct": (-100 * (1 - eq / peak))[::step].tolist()}
        w = max(10, min(50, len(r) // 5))
        charts["rolling"] = {"window": w, "x": list(range(1, len(r) + 1)), **rolling_metrics(r, w, eps)}
        charts["streaks"] = {"losing": streaks(r < -eps), "winning": streaks(r > eps)}
        tdf["month"] = et.dt.to_period("M").astype(str)
        tdf["year"] = et.dt.year
        mon = tdf.groupby("month")["r_multiple"].sum()
        charts["monthly"] = [{"month": k, "net_r": float(v)} for k, v in mon.items()]
        charts["monthly_return_pct"] = [{"month": k, "return_pct": float(v)} for k, v in tdf.groupby("month")["return_pct"].apply(lambda s: 100 * (np.prod(1 + s / 100) - 1)).items()]
        ent = pd.to_datetime(tdf["entry_time"])
        charts["by_dow"] = group_metrics(tdf, ent.dt.day_name().str[:3], eps)
        charts["by_hour"] = group_metrics(tdf, ent.dt.hour, eps)
        charts["by_session"] = group_metrics(tdf, ent.dt.hour.map(_session), eps)
        charts["by_year"] = group_metrics(tdf, tdf["year"], eps)
        charts["by_direction"] = group_metrics(tdf, tdf["direction"], eps)
        charts["by_exit_reason"] = group_metrics(tdf, tdf["exit_reason"], eps)
        charts["dow_hour_heatmap"] = [{"dow": int(d), "hour": int(h), "expectancy_r": float(g.mean()), "trades": int(len(g))}
                                      for (d, h), g in tdf.groupby([ent.dt.dayofweek, ent.dt.hour])["r_multiple"]]
        mat = tdf.assign(_y=et.dt.year, _m=et.dt.month).groupby(["_y", "_m"])["r_multiple"].sum()
        charts["month_year_heatmap"] = [{"year": int(y), "month": int(m), "net_r": float(v)} for (y, m), v in mat.items()]
        charts["long_short"] = {d: compute_metrics(tdf[tdf.direction == d], eps=eps) for d in ["long", "short"] if (tdf.direction == d).any()}
        charts["atr_distribution"] = tdf["atr_pct"].replace([np.inf, -np.inf], np.nan).dropna().tolist()
    trades_out = tdf.drop(columns=[c for c in ["month", "year"] if c in tdf.columns]).replace([np.inf, -np.inf], np.nan)
    trades_records = trades_out.astype(object).where(trades_out.notna(), None).to_dict(orient="records") if len(trades_out) else []
    return _clean({
        "metrics": metrics, "metric_docs": METRIC_DOCS, "evaluation": evaluation, "regimes": regimes, "cost_sensitivity": costs,
        "charts": charts, "trades": trades_records, "diagnostics": res.diagnostics, "execution_resolved": res.exec_resolved,
        "audit": audit, "range": {"start": str(df.index[ctx.start_idx]), "end": str(df.index[res.last_bar]), "bars": int(res.last_bar - ctx.start_idx + 1)},
    })
