"""Portfolio combination of several backtests.

Each strategy's realised trade R-multiples are booked on their exit day, giving
a daily R series per strategy. The portfolio scales each series by the risk
fraction allocated to that strategy:

    contribution_i,d = risk_i × R_i,d        risk_i = base_risk × w_i × N

so with equal weights every strategy risks ``base_risk`` per trade. Daily
portfolio return r_d = Σ_i contribution_i,d (fixed-fractional compounding) or,
for fixed position size, P&L_d = Σ_i initial_capital × risk_i × R_i,d.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd


def _daily_r(trades: list[dict]) -> pd.Series:
    if not trades:
        return pd.Series(dtype=float)
    t = pd.to_datetime([x["exit_time"] for x in trades]).normalize()
    return pd.Series([x["r_multiple"] for x in trades], index=t).groupby(level=0).sum()


def _dd(eq: np.ndarray) -> np.ndarray:
    peak = np.maximum.accumulate(eq)
    return 1 - eq / peak


def _sharpe(x: np.ndarray) -> float | None:
    sd = x.std(ddof=1) if len(x) > 2 else 0
    return float(x.mean() / sd * math.sqrt(252)) if sd > 0 else None


def build_portfolio(strategies: list[dict], method: str = "equal", weights: list[float] | None = None, base_risk_pct: float = 0.5,
                    initial_capital: float = 100_000.0, sizing: str = "fixed_fractional", lookback_days: int | None = None) -> dict:
    """strategies: [{"id", "name", "trades": [...]}]"""
    names = [s["name"] for s in strategies]
    series = [_daily_r(s["trades"]) for s in strategies]
    if not series or all(len(x) == 0 for x in series):
        raise ValueError("Selected backtests contain no trades")
    lo = min(x.index.min() for x in series if len(x))
    hi = max(x.index.max() for x in series if len(x))
    days = pd.bdate_range(lo, hi)
    days = days.union(pd.DatetimeIndex(sorted(set().union(*[set(x.index) for x in series]))))
    M = pd.DataFrame({n: s.reindex(days, fill_value=0.0) for n, s in zip(names, series)}).fillna(0.0)
    k = len(names)
    sd = M.std(ddof=1).replace(0, np.nan)
    if method == "equal":
        w = np.ones(k) / k
    elif method == "inverse_vol":
        inv = (1 / sd).fillna(0).to_numpy()
        w = inv / inv.sum() if inv.sum() > 0 else np.ones(k) / k
    elif method == "risk_parity":
        # iterative equal-risk-contribution on the covariance of daily R
        cov = M.cov().to_numpy()
        w = np.ones(k) / k
        for _ in range(500):
            mrc = cov @ w
            rc = w * mrc
            target = rc.sum() / k
            w = w * (target / np.where(rc > 0, rc, target)) ** 0.5
            w = np.clip(w, 1e-6, None)
            w /= w.sum()
    elif method == "custom":
        if not weights or len(weights) != k:
            raise ValueError("Custom allocation needs one weight per strategy")
        w = np.array(weights, dtype=float)
        if w.sum() <= 0:
            raise ValueError("Weights must sum to a positive number")
        w = w / w.sum()
    else:
        raise ValueError(f"Unknown allocation method {method}")
    risk = base_risk_pct / 100.0 * w * k
    C = M * risk  # daily return contribution per strategy
    port = C.sum(axis=1).to_numpy()
    if sizing == "fixed":
        eq = initial_capital * (1 + np.cumsum(port))
        indiv_eq = {n: (initial_capital * (1 + np.cumsum(C[n].to_numpy()))) for n in names}
    else:
        eq = initial_capital * np.cumprod(1 + port)
        indiv_eq = {n: initial_capital * np.cumprod(1 + base_risk_pct / 100.0 * M[n].to_numpy()) for n in names}
    rets = pd.Series(eq).pct_change().fillna(eq[0] / initial_capital - 1).to_numpy()
    var_p = np.var(port, ddof=1)
    cov_c = np.cov(C.to_numpy().T, ddof=1) if k > 1 else np.array([[np.var(C.iloc[:, 0], ddof=1)]])
    rc = (cov_c @ np.ones(k)) / var_p if var_p > 0 else np.full(k, np.nan)
    sd_c = C.std(ddof=1).to_numpy()
    div_ratio = float(sd_c.sum() / math.sqrt(var_p)) if var_p > 0 else None
    standalone = []
    for i, n in enumerate(names):
        e_ = indiv_eq[n]
        standalone.append({"name": n, "weight": float(w[i]), "risk_per_trade_pct": float(100 * risk[i]),
                           "trades": len(strategies[i]["trades"]), "net_r": float(M[n].sum()),
                           "sharpe": _sharpe(pd.Series(e_).pct_change().dropna().to_numpy()), "max_dd_pct": float(100 * _dd(e_).max()),
                           "risk_contribution_pct": float(100 * rc[i]) if np.isfinite(rc[i]) else None,
                           "vol_annual_pct": float(100 * sd_c[i] * math.sqrt(252))})
    corr = M.corr().fillna(0.0)
    years = max((days[-1] - days[0]).days / 365.25, 1e-9)
    dd = _dd(eq)
    avg_sh = np.nanmean([s["sharpe"] for s in standalone if s["sharpe"] is not None]) if standalone else None
    return {
        "names": names, "method": method, "sizing": sizing, "weights": w.tolist(), "base_risk_pct": base_risk_pct,
        "time": [str(d.date()) for d in days], "equity": eq.tolist(), "drawdown_pct": (-100 * dd).tolist(),
        "individual_equity": {n: v.tolist() for n, v in indiv_eq.items()},
        "correlation": {"names": names, "matrix": corr.to_numpy().tolist()},
        "metrics": {"final_equity": float(eq[-1]), "return_pct": float(100 * (eq[-1] / initial_capital - 1)),
                    "cagr_pct": float(100 * ((eq[-1] / initial_capital) ** (1 / years) - 1)) if eq[-1] > 0 and years > 0.25 else None,
                    "vol_annual_pct": float(100 * rets.std(ddof=1) * math.sqrt(252)), "sharpe": _sharpe(rets),
                    "sortino": float(rets.mean() / math.sqrt(np.mean(np.minimum(rets, 0) ** 2)) * math.sqrt(252)) if np.any(rets < 0) else None,
                    "max_dd_pct": float(100 * dd.max()), "diversification_ratio": div_ratio,
                    "avg_standalone_sharpe": float(avg_sh) if avg_sh is not None and np.isfinite(avg_sh) else None,
                    "avg_pairwise_corr": float((corr.to_numpy().sum() - k) / (k * k - k)) if k > 1 else None},
        "strategies": standalone,
    }
