"""Monte Carlo resampling of HISTORICAL trade outcomes.

Nothing here invents returns: every simulated path is a resampled sequence of
the R-multiples the backtest actually produced. Methods:

* ``bootstrap`` – i.i.d. sampling with replacement (sequence + composition risk)
* ``block``     – circular block bootstrap, preserves short-range dependence
                  (streakiness / regime clustering) inside blocks
* ``shuffle``   – permutation without replacement (pure sequence risk: the
                  final result is identical, only the path changes)
"""
from __future__ import annotations

import numpy as np

PCTS = [5, 25, 50, 75, 95]


def _indices(rng, method: str, n_hist: int, n_trades: int, sims: int, block: int) -> np.ndarray:
    if method == "bootstrap":
        return rng.integers(0, n_hist, size=(sims, n_trades))
    if method == "shuffle":
        if n_trades > n_hist:
            raise ValueError("shuffle cannot produce more trades than the history contains")
        return np.argsort(rng.random((sims, n_hist)), axis=1)[:, :n_trades]
    if method == "block":
        b = max(1, min(block, n_hist))
        nb = int(np.ceil(n_trades / b))
        starts = rng.integers(0, n_hist, size=(sims, nb))
        idx = (starts[:, :, None] + np.arange(b)[None, None, :]) % n_hist
        return idx.reshape(sims, nb * b)[:, :n_trades]
    raise ValueError(f"Unknown method {method}")


def _max_streak_rows(mask: np.ndarray) -> np.ndarray:
    cur = np.zeros(mask.shape[0], dtype=np.int32)
    best = np.zeros_like(cur)
    for j in range(mask.shape[1]):
        cur = np.where(mask[:, j], cur + 1, 0)
        np.maximum(best, cur, out=best)
    return best


def run_monte_carlo(r: np.ndarray, sims: int = 1000, method: str = "bootstrap", n_trades: int | None = None,
                    block_size: int = 10, seed: int = 42, risk_pct: float = 1.0, initial_capital: float = 100_000.0,
                    dd_threshold_r: float = 10.0, dd_threshold_pct: float = 20.0, ruin_pct: float = 50.0,
                    be_eps: float = 0.05, n_paths: int = 40) -> dict:
    r = np.asarray(r, dtype=float)
    r = r[np.isfinite(r)]
    nh = len(r)
    if nh < 5:
        raise ValueError("Monte Carlo needs at least 5 historical trades")
    sims = int(min(max(sims, 10), 50_000))
    n = int(n_trades or nh)
    rng = np.random.default_rng(seed)
    risk = risk_pct / 100.0
    n_steps = min(n, 200)
    step_idx = np.unique(np.linspace(0, n - 1, n_steps).round().astype(int))

    final_r = np.empty(sims)
    mdd_r = np.empty(sims)
    final_eq = np.empty(sims)
    mdd_pct = np.empty(sims)
    streak = np.empty(sims, dtype=np.int32)
    ruined = np.zeros(sims, dtype=bool)
    fan_r = np.empty((sims, len(step_idx)))
    fan_eq = np.empty((sims, len(step_idx)))
    paths_r = []
    paths_eq = []

    chunk = max(1, int(4_000_000 // n))
    for a in range(0, sims, chunk):
        b = min(sims, a + chunk)
        idx = _indices(rng, method, nh, n, b - a, block_size)
        x = r[idx]
        cum = np.cumsum(x, axis=1)
        peak = np.maximum.accumulate(np.concatenate([np.zeros((b - a, 1)), cum], axis=1), axis=1)[:, 1:]
        final_r[a:b] = cum[:, -1]
        mdd_r[a:b] = (peak - cum).max(axis=1)
        growth = np.clip(1 + x * risk, 1e-9, None)
        eq = initial_capital * np.cumprod(growth, axis=1)
        eq_peak = np.maximum.accumulate(np.concatenate([np.full((b - a, 1), initial_capital), eq], axis=1), axis=1)[:, 1:]
        ddp = 1 - eq / eq_peak
        final_eq[a:b] = eq[:, -1]
        mdd_pct[a:b] = 100 * ddp.max(axis=1)
        ruined[a:b] = (eq <= initial_capital * (1 - ruin_pct / 100.0)).any(axis=1)
        streak[a:b] = _max_streak_rows(x < -be_eps)
        fan_r[a:b] = cum[:, step_idx]
        fan_eq[a:b] = eq[:, step_idx]
        if len(paths_r) < n_paths:
            k = min(n_paths - len(paths_r), b - a)
            paths_r.extend(cum[:k, step_idx].tolist())
            paths_eq.extend(eq[:k, step_idx].tolist())

    # historical reference values (actual sequence)
    hc = np.cumsum(r)
    hpeak = np.maximum.accumulate(np.concatenate([[0.0], hc]))[1:]
    h_eq = initial_capital * np.cumprod(np.clip(1 + r * risk, 1e-9, None))
    h_eq_peak = np.maximum.accumulate(np.concatenate([[initial_capital], h_eq]))[1:]

    def q(x):
        return {f"p{p}": float(np.percentile(x, p)) for p in PCTS} | {"mean": float(x.mean()), "min": float(x.min()), "max": float(x.max())}

    return {
        "config": {"sims": sims, "method": method, "n_trades": n, "block_size": block_size, "seed": seed, "risk_pct": risk_pct,
                   "initial_capital": initial_capital, "dd_threshold_r": dd_threshold_r, "dd_threshold_pct": dd_threshold_pct,
                   "ruin_pct": ruin_pct, "historical_trades": nh},
        "historical": {"final_r": float(hc[-1]), "max_dd_r": float((hpeak - hc).max()),
                       "final_equity": float(h_eq[-1]), "max_dd_pct": float(100 * (1 - h_eq / h_eq_peak).max()),
                       "max_losing_streak": int(_max_streak_rows((r < -be_eps)[None, :])[0])},
        "final_r": q(final_r), "final_equity": q(final_eq), "max_dd_r": q(mdd_r), "max_dd_pct": q(mdd_pct),
        "max_losing_streak": q(streak.astype(float)),
        "prob_negative": float((final_r < 0).mean()),
        "prob_dd_r_exceeds": float((mdd_r >= dd_threshold_r).mean()),
        "prob_dd_pct_exceeds": float((mdd_pct >= dd_threshold_pct).mean()),
        "prob_ruin": float(ruined.mean()),
        "expected_losing_streak": float(streak.mean()),
        "best_case_r": float(final_r.max()), "worst_case_r": float(final_r.min()), "median_r": float(np.median(final_r)),
        "fan": {"steps": (step_idx + 1).tolist(),
                "r": {f"p{p}": np.percentile(fan_r, p, axis=0).tolist() for p in PCTS},
                "equity": {f"p{p}": np.percentile(fan_eq, p, axis=0).tolist() for p in PCTS}},
        "paths": {"r": paths_r, "equity": paths_eq},
        "historical_path": {"r": hc[step_idx].tolist() if n <= nh else None,
                            "equity": h_eq[step_idx].tolist() if n <= nh else None},
        "distributions": {"final_r": final_r.tolist(), "max_dd_r": mdd_r.tolist(), "max_dd_pct": mdd_pct.tolist(),
                          "max_losing_streak": streak.tolist(), "final_equity": final_eq.tolist()},
    }
