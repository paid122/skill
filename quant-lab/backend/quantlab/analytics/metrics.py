"""Performance metrics computed from individual trade outcomes.

All metrics are computed from realised, cost-inclusive trade results. Formulas
are published through ``METRIC_DOCS`` so the UI can explain every number.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

BE_EPS_DEFAULT = 0.05  # |R| <= eps counts as break-even

METRIC_DOCS: dict[str, dict] = {
    "total_trades": {"label": "Total trades", "formula": "N = number of closed trades", "explain": "Every trade counted once. End-of-data closes are included and flagged in the trade log."},
    "wins": {"label": "Winning trades", "formula": "count(R > ε)", "explain": "Trades whose net R-multiple (after all costs) exceeds the break-even band ε."},
    "losses": {"label": "Losing trades", "formula": "count(R < −ε)", "explain": "Trades whose net R-multiple is below −ε."},
    "breakevens": {"label": "Break-even trades", "formula": "count(|R| ≤ ε)", "explain": "Trades inside the break-even band (default ε = 0.05R)."},
    "win_rate": {"label": "Win rate", "formula": "Win rate = Winning trades / Total trades × 100", "explain": "Share of all trades (including break-evens in the denominator) that were winners. The 95% interval is a Wilson score interval."},
    "loss_rate": {"label": "Loss rate", "formula": "Loss rate = Losing trades / Total trades × 100", "explain": "Share of trades that lost."},
    "avg_win_r": {"label": "Average win (R)", "formula": "mean(R | R > ε)", "explain": "Average net R of winning trades."},
    "avg_loss_r": {"label": "Average loss (R)", "formula": "mean(|R| | R < −ε)", "explain": "Average magnitude of losing trades, in R (reported as a positive number)."},
    "avg_rr": {"label": "Average reward:risk", "formula": "Avg win R / Avg loss R", "explain": "Realised payoff ratio, not the planned target."},
    "expectancy_r": {"label": "Expectancy (R)", "formula": "E = (P(win) × Avg win) − (P(loss) × Avg loss)", "explain": "Expected net R per trade. Equal to the mean R across all trades when break-evens are ~0. The confidence interval is a bootstrap percentile interval of mean R."},
    "mean_r": {"label": "Mean R", "formula": "ΣR / N", "explain": "Arithmetic mean of all trade R-multiples (including break-evens)."},
    "net_r": {"label": "Net R", "formula": "Σ R_i", "explain": "Sum of all trade R-multiples."},
    "net_profit": {"label": "Net profit", "formula": "Σ net P&L_i", "explain": "Currency P&L after spread, slippage and commission, using the configured position sizing."},
    "return_pct": {"label": "Total return", "formula": "(Final equity / Initial capital − 1) × 100", "explain": "Compounded account return under the configured sizing."},
    "gross_profit": {"label": "Gross profit", "formula": "Σ P&L_i where P&L_i > 0", "explain": "Sum of winning trade P&L (net of costs)."},
    "gross_loss": {"label": "Gross loss", "formula": "|Σ P&L_i where P&L_i < 0|", "explain": "Sum of losing trade P&L magnitudes."},
    "profit_factor": {"label": "Profit factor", "formula": "PF = Gross profit / Gross loss", "explain": "Computed in R units (Σ positive R / |Σ negative R|) so position sizing does not distort it. ∞ if there are no losses."},
    "max_drawdown_r": {"label": "Max drawdown (R)", "formula": "max_t (peak_{≤t}(cumR) − cumR_t)", "explain": "Largest peak-to-trough decline of the cumulative-R curve, measured trade by trade."},
    "max_drawdown_pct": {"label": "Max drawdown (%)", "formula": "max_t (1 − Equity_t / peak_{≤t}(Equity))", "explain": "Largest percentage decline of mark-to-market account equity (bar by bar, including open trades)."},
    "avg_drawdown_r": {"label": "Average drawdown (R)", "formula": "mean of the maximum depth of each drawdown episode", "explain": "A drawdown episode starts when cumR leaves a peak and ends when a new peak is made."},
    "max_consec_losses": {"label": "Max consecutive losses", "formula": "longest run of R < −ε", "explain": "Break-even trades end a streak."},
    "max_consec_wins": {"label": "Max consecutive wins", "formula": "longest run of R > ε", "explain": "Break-even trades end a streak."},
    "sharpe_trade": {"label": "Sharpe (per trade)", "formula": "mean(R) / sd(R)", "explain": "Per-trade Sharpe in R units, no risk-free rate. Multiply by √(trades per year) to annualise."},
    "sharpe_annual": {"label": "Sharpe (annualised)", "formula": "mean(daily r) / sd(daily r) × √252", "explain": "From daily mark-to-market equity returns, risk-free rate = 0. Days with no position count as 0% return."},
    "sortino_annual": {"label": "Sortino (annualised)", "formula": "mean(daily r) / downside deviation × √252", "explain": "Downside deviation = √(mean(min(r,0)²)) across all days (target return 0)."},
    "sortino_trade": {"label": "Sortino (per trade)", "formula": "mean(R) / √(mean(min(R,0)²))", "explain": "Per-trade Sortino in R units."},
    "recovery_factor": {"label": "Recovery factor", "formula": "Net R / Max drawdown R", "explain": "How many times the worst drawdown the strategy earned overall."},
    "std_r": {"label": "Std. deviation (R)", "formula": "√(Σ(R−R̄)²/(N−1))", "explain": "Sample standard deviation of trade R."},
    "skew_r": {"label": "Skewness", "formula": "third standardised moment of R", "explain": "Positive = occasional large winners."},
    "kurtosis_r": {"label": "Excess kurtosis", "formula": "fourth standardised moment − 3", "explain": "Fat tails if > 0."},
    "avg_bars_held": {"label": "Average bars held", "formula": "mean(exit bar − entry bar + 1)", "explain": ""},
    "trades_per_month": {"label": "Trades per month", "formula": "N / months in test", "explain": ""},
    "total_costs": {"label": "Total costs", "formula": "Σ(commission + spread + slippage)", "explain": "Total transaction costs paid."},
    "cagr_pct": {"label": "CAGR", "formula": "(Final/Initial)^(1/years) − 1", "explain": "Compound annual growth rate of account equity."},
}


def classify(r: np.ndarray, eps: float = BE_EPS_DEFAULT):
    return r > eps, r < -eps, np.abs(r) <= eps


def drawdown_series(cum: np.ndarray, start_value: float = 0.0) -> np.ndarray:
    """Absolute drawdown below the running peak (peak includes the starting value)."""
    if len(cum) == 0:
        return np.array([])
    peak = np.maximum.accumulate(np.concatenate([[start_value], cum]))[1:]
    return peak - cum


def drawdown_episodes(cum: np.ndarray) -> list[dict]:
    dd = drawdown_series(cum)
    eps = []
    in_dd = False
    start = depth = 0
    trough = 0
    for i, v in enumerate(dd):
        if v > 1e-12 and not in_dd:
            in_dd, start, depth, trough = True, i, v, i
        elif in_dd:
            if v > depth:
                depth, trough = v, i
            if v <= 1e-12:
                eps.append({"start": start, "trough": trough, "end": i, "depth": depth, "length": i - start, "recovered": True})
                in_dd = False
    if in_dd:
        eps.append({"start": start, "trough": trough, "end": len(dd) - 1, "depth": depth, "length": len(dd) - start, "recovered": False})
    return eps


def max_streak(mask: np.ndarray) -> int:
    best = cur = 0
    for v in mask:
        cur = cur + 1 if v else 0
        best = max(best, cur)
    return best


def streaks(mask: np.ndarray) -> list[int]:
    out, cur = [], 0
    for v in mask:
        if v:
            cur += 1
        elif cur:
            out.append(cur)
            cur = 0
    if cur:
        out.append(cur)
    return out


def profit_factor(x: np.ndarray) -> float:
    gp = x[x > 0].sum()
    gl = -x[x < 0].sum()
    if gl == 0:
        return float("inf") if gp > 0 else float("nan")
    return float(gp / gl)


def daily_returns(equity: np.ndarray, index: pd.DatetimeIndex) -> pd.Series:
    s = pd.Series(equity, index=index)
    d = s.resample("1D").last().dropna()
    return d.pct_change().dropna()


def _f(x):
    if x is None:
        return None
    x = float(x)
    if math.isnan(x):
        return None
    if math.isinf(x):
        return float("inf") if x > 0 else float("-inf")
    return x


def compute_metrics(trades: pd.DataFrame, equity: np.ndarray | None = None, index: pd.DatetimeIndex | None = None,
                    initial_capital: float = 100_000.0, eps: float = BE_EPS_DEFAULT) -> dict:
    n = len(trades)
    out: dict = {"total_trades": n, "be_eps": eps}
    if n == 0:
        return out
    r = trades["r_multiple"].to_numpy(float)
    pnl = trades["pnl_net"].to_numpy(float)
    w, lo, be = classify(r, eps)
    nw, nl, nb = int(w.sum()), int(lo.sum()), int(be.sum())
    pw, pl = nw / n, nl / n
    avg_w = float(r[w].mean()) if nw else 0.0
    avg_l = float(-r[lo].mean()) if nl else 0.0
    cum = np.cumsum(r)
    dd = drawdown_series(cum)
    eps_list = drawdown_episodes(cum)
    sd = float(r.std(ddof=1)) if n > 1 else float("nan")
    down = math.sqrt(float(np.mean(np.minimum(r, 0) ** 2)))
    out.update({
        "wins": nw, "losses": nl, "breakevens": nb,
        "win_rate": 100 * pw, "loss_rate": 100 * pl,
        "avg_win_r": avg_w, "avg_loss_r": avg_l,
        "avg_rr": avg_w / avg_l if avg_l > 0 else None,
        "expectancy_r": pw * avg_w - pl * avg_l,
        "mean_r": float(r.mean()), "median_r": float(np.median(r)),
        "net_r": float(r.sum()),
        "net_profit": float(pnl.sum()),
        "gross_profit": float(pnl[pnl > 0].sum()), "gross_loss": float(-pnl[pnl < 0].sum()),
        "profit_factor": profit_factor(r), "profit_factor_cash": profit_factor(pnl),
        "max_drawdown_r": float(dd.max()) if len(dd) else 0.0,
        "avg_drawdown_r": float(np.mean([e["depth"] for e in eps_list])) if eps_list else 0.0,
        "drawdown_episodes": len(eps_list),
        "longest_drawdown_trades": max([e["length"] for e in eps_list], default=0),
        "max_consec_losses": max_streak(lo), "max_consec_wins": max_streak(w),
        "std_r": sd,
        "sharpe_trade": float(r.mean() / sd) if sd and sd > 0 else None,
        "sortino_trade": float(r.mean() / down) if down > 0 else None,
        "recovery_factor": float(r.sum() / dd.max()) if len(dd) and dd.max() > 0 else None,
        "skew_r": float(pd.Series(r).skew()) if n > 2 else None,
        "kurtosis_r": float(pd.Series(r).kurt()) if n > 3 else None,
        "best_trade_r": float(r.max()), "worst_trade_r": float(r.min()),
        "avg_bars_held": float(trades["bars_held"].mean()),
        "avg_duration_hours": float(trades["duration_hours"].mean()),
        "total_costs": float((trades["commission"] + trades["spread_cost"] + trades["slippage_cost"]).sum()),
        "long_trades": int((trades["direction"] == "long").sum()), "short_trades": int((trades["direction"] == "short").sum()),
        "ambiguous_trades": int(trades["ambiguous_bar"].sum()),
        "final_equity": float(initial_capital + pnl.sum()),
        "return_pct": float(100 * pnl.sum() / initial_capital),
    })
    t0 = pd.Timestamp(trades["entry_time"].iloc[0])
    t1 = pd.Timestamp(trades["exit_time"].iloc[-1])
    months = max((t1 - t0).days / 30.44, 1e-9)
    out["trades_per_month"] = n / months if months > 0.5 else None
    out["first_trade"], out["last_trade"] = str(t0), str(t1)
    if equity is not None and index is not None and len(equity) > 2:
        peak = np.maximum.accumulate(equity)
        ddp = 1 - equity / peak
        out["max_drawdown_pct"] = float(100 * ddp.max())
        out["max_drawdown_cash"] = float((peak - equity).max())
        dr = daily_returns(equity, index)
        if len(dr) > 5 and dr.std() > 0:
            out["sharpe_annual"] = float(dr.mean() / dr.std(ddof=1) * math.sqrt(252))
            dd_ = math.sqrt(float(np.mean(np.minimum(dr.to_numpy(), 0) ** 2)))
            out["sortino_annual"] = float(dr.mean() / dd_ * math.sqrt(252)) if dd_ > 0 else None
            out["volatility_annual_pct"] = float(100 * dr.std(ddof=1) * math.sqrt(252))
        years = (index[-1] - index[0]).days / 365.25
        fe = equity[-1]
        if years > 0.25 and fe > 0:
            out["cagr_pct"] = float(100 * ((fe / initial_capital) ** (1 / years) - 1))
        if out.get("max_drawdown_cash"):
            out["recovery_factor_cash"] = float(pnl.sum() / out["max_drawdown_cash"]) if out["max_drawdown_cash"] > 0 else None
    return {k: (_f(v) if isinstance(v, (float, np.floating)) else v) for k, v in out.items()}


# ----------------------------------------------------------------- breakdowns
def group_metrics(trades: pd.DataFrame, key: pd.Series, eps: float = BE_EPS_DEFAULT) -> list[dict]:
    rows = []
    for k, g in trades.groupby(key.values, sort=True):
        r = g["r_multiple"].to_numpy(float)
        w, lo, _ = classify(r, eps)
        rows.append({"group": str(k), "trades": len(g), "win_rate": float(100 * w.mean()), "expectancy_r": float(r.mean()),
                     "net_r": float(r.sum()), "profit_factor": _f(profit_factor(r)),
                     "net_profit": float(g["pnl_net"].sum())})
    return rows


def rolling_metrics(r: np.ndarray, window: int, eps: float = BE_EPS_DEFAULT) -> dict:
    s = pd.Series(r)
    win = (s > eps).astype(float)
    pos = s.clip(lower=0).rolling(window).sum()
    neg = (-s.clip(upper=0)).rolling(window).sum()
    return {
        "win_rate": (100 * win.rolling(window).mean()).tolist(),
        "expectancy": s.rolling(window).mean().tolist(),
        "profit_factor": (pos / neg.replace(0, np.nan)).tolist(),
        "sharpe": (s.rolling(window).mean() / s.rolling(window).std()).tolist(),
    }
