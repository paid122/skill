"""Parameter optimisation with robustness and overfitting diagnostics.

The optimiser never simply recommends the highest in-sample score. It ranks
parameter sets by the AVERAGE score of their neighbourhood (adjacent grid
values in every dimension) so that isolated spikes are penalised, and it
reports:

* hold-out (chronological) performance of the chosen set
* Spearman rank correlation of IS vs OOS scores across all sets
* Probability of Backtest Overfitting via Combinatorially Symmetric Cross-Validation
  (Bailey, Borwein, López de Prado & Zhu, 2015)
* Deflated Sharpe ratio given the number of trials
* walk-forward optimisation with stitched out-of-sample trades
"""
from __future__ import annotations

import itertools
import math
import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import pandas as pd
from scipy import stats

from ..engine.runner import exec_from_dict, prepare_frame, range_indices, set_path, signal_key
from ..engine.backtest import run_backtest
from ..strategy.compiler import compile_strategy
from .inference import deflated_sharpe

OBJECTIVES = {
    "expectancy_r": "Expectancy (mean R)",
    "sharpe_trade": "Per-trade Sharpe",
    "sqn": "SQN = √N · mean/σ",
    "profit_factor": "Profit factor",
    "net_r": "Net R",
    "sortino_trade": "Per-trade Sortino",
    "recovery_factor": "Recovery factor",
}

_G: dict = {}


def expand_space(params: list[dict]) -> list[list]:
    out = []
    for p in params:
        if p.get("values"):
            vals = list(p["values"])
        else:
            lo, hi, st = float(p["min"]), float(p["max"]), float(p.get("step") or 1)
            k = int(math.floor((hi - lo) / st + 1e-9)) + 1
            vals = [lo + i * st for i in range(k)]
            if p.get("kind", "int") == "int" or all(float(v).is_integer() for v in [lo, hi, st]):
                vals = [int(round(v)) for v in vals]
            else:
                vals = [round(v, 10) for v in vals]
        if not vals:
            raise ValueError(f"Parameter {p.get('path')} has no values")
        out.append(vals)
    return out


def _score(r: np.ndarray, objective: str, min_trades: int) -> float:
    n = len(r)
    if n < max(min_trades, 2):
        return float("nan")
    sd = r.std(ddof=1)
    if objective == "expectancy_r":
        return float(r.mean())
    if objective == "net_r":
        return float(r.sum())
    if objective == "sharpe_trade":
        return float(r.mean() / sd) if sd > 0 else float("nan")
    if objective == "sqn":
        return float(math.sqrt(n) * r.mean() / sd) if sd > 0 else float("nan")
    if objective == "sortino_trade":
        dd = math.sqrt(float(np.mean(np.minimum(r, 0) ** 2)))
        return float(r.mean() / dd) if dd > 0 else float("nan")
    if objective == "profit_factor":
        gl = -r[r < 0].sum()
        return float(min(r[r > 0].sum() / gl, 10.0)) if gl > 0 else 10.0
    if objective == "recovery_factor":
        cum = np.cumsum(r)
        mdd = (np.maximum.accumulate(np.concatenate([[0], cum]))[1:] - cum).max()
        return float(cum[-1] / mdd) if mdd > 0 else float("nan")
    raise ValueError(f"Unknown objective {objective}")


def _init(df, tf, spec, exec_cfg):
    _G.clear()
    _G.update(df=df, tf=tf, spec=spec, exec=exec_from_dict(exec_cfg), cache={})


def _eval(task):
    combo_paths, combo_vals, s, e = task
    spec = _G["spec"]
    for p, v in zip(combo_paths, combo_vals):
        spec = set_path(spec, p, v)
    df = _G["df"].iloc[:e]
    key = (signal_key(spec), e)
    cache = _G["cache"]
    try:
        sig = cache.get(key)
        if sig is None:
            sig = compile_strategy(df, _G["tf"], spec)
            if len(cache) > 16:
                cache.clear()
            cache[key] = sig
        res = run_backtest(df, sig, spec, _G["exec"], start_idx=s, end_idx=e)
        r = np.array([t.r_multiple for t in res.trades])
        ts = np.array([pd.Timestamp(t.entry_time).value for t in res.trades], dtype=np.int64)
        return {"ok": True, "r": r, "t": ts}
    except Exception as ex:  # invalid parameter combination
        return {"ok": False, "error": str(ex)[:200], "r": np.array([]), "t": np.array([], dtype=np.int64)}


def _map(tasks, df, tf, spec, exec_cfg, workers, progress=None):
    results = []
    if workers <= 1 or len(tasks) < 4:
        _init(df, tf, spec, exec_cfg)
        for i, t in enumerate(tasks):
            results.append(_eval(t))
            if progress:
                progress((i + 1) / len(tasks))
        return results
    with ProcessPoolExecutor(max_workers=workers, mp_context=get_context("fork"), initializer=_init,
                             initargs=(df, tf, spec, exec_cfg)) as pool:
        for i, r in enumerate(pool.map(_eval, tasks, chunksize=max(1, len(tasks) // (workers * 8)))):
            results.append(r)
            if progress and (i % 5 == 0 or i == len(tasks) - 1):
                progress((i + 1) / len(tasks))
    return results


def neighbourhood_scores(idx_combos: np.ndarray, scores: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Mean and minimum score over the ±1-step neighbourhood (Chebyshev distance ≤ 1) of each set."""
    n = len(scores)
    mean = np.full(n, np.nan)
    mn = np.full(n, np.nan)
    for i in range(n):
        nb = np.all(np.abs(idx_combos - idx_combos[i]) <= 1, axis=1)
        v = scores[nb]
        v = v[np.isfinite(v)]
        if np.isfinite(scores[i]) and len(v):
            # missing / invalid neighbours count as a penalty (treated as the worst observed score)
            k_missing = nb.sum() - len(v)
            worst = np.nanmin(scores) if np.isfinite(scores).any() else 0.0
            full = np.concatenate([v, np.full(k_missing, worst)])
            mean[i] = full.mean()
            mn[i] = full.min()
    return mean, mn


def pbo_cscv(perf: np.ndarray, n_splits: int = 10) -> dict | None:
    """perf: (S blocks × N configs) matrix of block performance. Returns PBO and logit distribution."""
    S, N = perf.shape
    if N < 2 or S < 4:
        return None
    S = S - (S % 2)
    perf = perf[:S]
    lambdas = []
    combos = list(itertools.combinations(range(S), S // 2))
    if len(combos) > 500:
        rng = np.random.default_rng(5)
        combos = [combos[i] for i in rng.choice(len(combos), 500, replace=False)]
    for is_blocks in combos:
        oos_blocks = [b for b in range(S) if b not in is_blocks]
        is_perf = perf[list(is_blocks)].mean(0)
        oos_perf = perf[oos_blocks].mean(0)
        best = int(np.nanargmax(is_perf))
        rank = stats.rankdata(oos_perf)[best]
        w = rank / (N + 1)
        lambdas.append(math.log(w / (1 - w)))
    lam = np.array(lambdas)
    return {"pbo": float((lam <= 0).mean()), "logits": lam.tolist(), "n_splits": S, "n_combinations": len(combos)}


def optimize(df_raw: pd.DataFrame, data_tf: str, spec: dict, exec_cfg: dict, params: list[dict], method: str = "grid",
             n_random: int = 50, seed: int = 1, objective: str = "expectancy_r", min_trades: int = 30, start: str | None = None,
             end: str | None = None, holdout_frac: float = 0.3, workers: int | None = None, progress=None, max_combos: int = 3000) -> dict:
    df, tf = prepare_frame(df_raw, data_tf, spec.get("timeframe"))
    s, e = range_indices(df.index, start, end)
    space = expand_space(params)
    paths = [p["path"] for p in params]
    grid_idx = list(itertools.product(*[range(len(v)) for v in space]))
    if method == "random":
        rng = np.random.default_rng(seed)
        k = min(n_random, len(grid_idx))
        grid_idx = [grid_idx[i] for i in sorted(rng.choice(len(grid_idx), k, replace=False))]
    if len(grid_idx) > max_combos:
        raise ValueError(f"{len(grid_idx)} parameter combinations exceed the limit of {max_combos}; narrow the ranges or use random search")
    combos = [[space[d][i] for d, i in enumerate(ix)] for ix in grid_idx]
    workers = workers or max(1, (os.cpu_count() or 2) - 1)
    tasks = [(paths, c, s, e) for c in combos]
    raw = _map(tasks, df, tf, spec, exec_cfg, workers, progress)

    split_t = df.index[s + int((e - s) * (1 - holdout_frac))].value if holdout_frac > 0 else None
    n_blocks = 10
    edges = np.linspace(df.index[s].value, df.index[e - 1].value + 1, n_blocks + 1)
    rows = []
    is_scores, oos_scores, block_perf, is_sharpes = [], [], [], []
    for c, ix, rr in zip(combos, grid_idx, raw):
        r, t = rr["r"], rr["t"]
        if split_t is not None:
            ris, roos = r[t < split_t], r[t >= split_t]
        else:
            ris, roos = r, np.array([])
        sc_is = _score(ris, objective, min_trades)
        sc_oos = _score(roos, objective, max(5, int(min_trades * holdout_frac))) if len(roos) else float("nan")
        bi = np.clip(np.searchsorted(edges, t, side="right") - 1, 0, n_blocks - 1)
        bp = np.array([r[bi == b].sum() for b in range(n_blocks)])
        block_perf.append(bp)
        is_scores.append(sc_is)
        oos_scores.append(sc_oos)
        sd = ris.std(ddof=1) if len(ris) > 2 else 0
        is_sharpes.append(ris.mean() / sd if sd > 0 else np.nan)
        rows.append({"params": dict(zip(paths, c)), "idx": list(ix), "ok": rr["ok"], "error": rr.get("error"),
                     "trades_is": int(len(ris)), "trades_oos": int(len(roos)), "score_is": sc_is, "score_oos": sc_oos,
                     "mean_r_is": float(ris.mean()) if len(ris) else None, "mean_r_oos": float(roos.mean()) if len(roos) else None,
                     "net_r_is": float(ris.sum()), "net_r_oos": float(roos.sum()),
                     "win_rate_is": float(100 * (ris > 0.05).mean()) if len(ris) else None})
    is_scores = np.array(is_scores, dtype=float)
    oos_scores = np.array(oos_scores, dtype=float)
    idx_arr = np.array(grid_idx)
    nb_mean, nb_min = neighbourhood_scores(idx_arr, is_scores)
    for row, a, b in zip(rows, nb_mean, nb_min):
        row["robust_score"] = None if not np.isfinite(a) else float(a)
        row["neighbour_min"] = None if not np.isfinite(b) else float(b)
    valid = np.isfinite(is_scores)
    if not valid.any():
        return {"rows": rows, "error": f"No parameter set produced at least {min_trades} in-sample trades", "paths": paths, "space": space}
    best_raw = int(np.nanargmax(np.where(valid, is_scores, -np.inf)))
    best_rob = int(np.nanargmax(np.where(np.isfinite(nb_mean), nb_mean, -np.inf))) if np.isfinite(nb_mean).any() else best_raw
    both = valid & np.isfinite(oos_scores)
    rank_corr = float(stats.spearmanr(is_scores[both], oos_scores[both]).statistic) if both.sum() >= 5 else None
    pbo = pbo_cscv(np.array(block_perf).T) if len(combos) >= 2 else None
    var_sr = float(np.nanvar(is_sharpes)) if np.isfinite(is_sharpes).sum() > 1 else 0.0
    chosen = raw[best_rob]
    split_mask = chosen["t"] < split_t if split_t is not None else np.ones(len(chosen["r"]), bool)
    dsr = deflated_sharpe(chosen["r"][split_mask], int(valid.sum()), var_sr) if split_mask.sum() > 10 else None
    # sensitivity: marginal score per parameter value
    sens = []
    for d, p in enumerate(paths):
        vals = []
        for vi, v in enumerate(space[d]):
            m = (idx_arr[:, d] == vi) & valid
            vals.append({"value": v, "mean_score": float(np.nanmean(is_scores[m])) if m.any() else None,
                         "max_score": float(np.nanmax(is_scores[m])) if m.any() else None,
                         "mean_oos": float(np.nanmean(oos_scores[m & np.isfinite(oos_scores)])) if (m & np.isfinite(oos_scores)).any() else None})
        sens.append({"path": p, "values": vals})
    retained = None
    if np.isfinite(is_scores[best_rob]) and np.isfinite(oos_scores[best_rob]) and is_scores[best_rob] != 0:
        retained = float(oos_scores[best_rob] / is_scores[best_rob])
    return {
        "paths": paths, "space": space, "objective": objective, "method": method, "n_combos": len(combos), "valid_combos": int(valid.sum()),
        "rows": rows, "best_raw": best_raw, "best_robust": best_rob,
        "recommended": rows[best_rob]["params"], "holdout_split": str(pd.Timestamp(split_t)) if split_t else None,
        "overfitting": {"pbo": pbo["pbo"] if pbo else None, "pbo_logits": pbo["logits"] if pbo else None, "rank_corr": rank_corr,
                        "dsr": dsr, "trials": int(valid.sum()), "oos_retention": retained,
                        "best_raw_oos": None if not np.isfinite(oos_scores[best_raw]) else float(oos_scores[best_raw]),
                        "best_robust_oos": None if not np.isfinite(oos_scores[best_rob]) else float(oos_scores[best_rob])},
        "sensitivity": sens,
    }


def walk_forward(df_raw: pd.DataFrame, data_tf: str, spec: dict, exec_cfg: dict, params: list[dict], n_folds: int = 5,
                 train_frac: float = 0.5, anchored: bool = False, objective: str = "expectancy_r", min_trades: int = 20,
                 start: str | None = None, end: str | None = None, workers: int | None = None, progress=None) -> dict:
    df, tf = prepare_frame(df_raw, data_tf, spec.get("timeframe"))
    s, e = range_indices(df.index, start, end)
    total = e - s
    train_len = int(total * train_frac)
    test_len = (total - train_len) // n_folds
    if test_len < 10 or train_len < 50:
        raise ValueError("Range too short for the requested walk-forward configuration")
    space = expand_space(params)
    paths = [p["path"] for p in params]
    grid_idx = list(itertools.product(*[range(len(v)) for v in space]))
    if len(grid_idx) > 1500:
        raise ValueError("Walk-forward supports at most 1500 combinations per fold")
    combos = [[space[d][i] for d, i in enumerate(ix)] for ix in grid_idx]
    idx_arr = np.array(grid_idx)
    folds = []
    oos_r: list[float] = []
    oos_t: list[int] = []
    workers = workers or max(1, (os.cpu_count() or 2) - 1)
    for f in range(n_folds):
        ts = s + train_len + f * test_len
        te = ts + test_len if f < n_folds - 1 else e
        tr_s = s if anchored else ts - train_len

        def prog(x, f=f):
            if progress:
                progress((f + x * 0.9) / n_folds)

        raw = _map([(paths, c, tr_s, ts) for c in combos], df, tf, spec, exec_cfg, workers, prog)
        sc = np.array([_score(r["r"], objective, min_trades) for r in raw])
        nb, _ = neighbourhood_scores(idx_arr, sc)
        if not np.isfinite(nb).any():
            folds.append({"fold": f + 1, "train": [str(df.index[tr_s]), str(df.index[ts - 1])], "test": [str(df.index[ts]), str(df.index[te - 1])],
                          "params": None, "note": "no parameter set met the minimum trade count"})
            continue
        b = int(np.nanargmax(np.where(np.isfinite(nb), nb, -np.inf)))
        _init(df, tf, spec, exec_cfg)
        test = _eval((paths, combos[b], ts, te))
        r = test["r"]
        oos_r += r.tolist()
        oos_t += test["t"].tolist()
        is_r = raw[b]["r"]
        folds.append({"fold": f + 1, "train": [str(df.index[tr_s]), str(df.index[ts - 1])], "test": [str(df.index[ts]), str(df.index[te - 1])],
                      "params": dict(zip(paths, combos[b])), "is_score": float(sc[b]) if np.isfinite(sc[b]) else None,
                      "robust_score": float(nb[b]), "is_trades": int(len(is_r)), "is_mean_r": float(is_r.mean()) if len(is_r) else None,
                      "oos_trades": int(len(r)), "oos_mean_r": float(r.mean()) if len(r) else None, "oos_net_r": float(r.sum())})
    arr = np.array(oos_r)
    is_means = [x["is_mean_r"] for x in folds if x.get("is_mean_r") is not None]
    wfe = (float(arr.mean()) / float(np.mean(is_means))) if len(arr) and is_means and np.mean(is_means) > 0 else None
    from .inference import summarize_inference
    return {"folds": folds, "anchored": anchored, "objective": objective, "oos_trades": int(len(arr)),
            "oos_mean_r": float(arr.mean()) if len(arr) else None, "oos_net_r": float(arr.sum()) if len(arr) else 0.0,
            "oos_cum_r": np.cumsum(arr).tolist(), "oos_time": [str(pd.Timestamp(x)) for x in oos_t],
            "wf_efficiency": wfe, "oos_inference": summarize_inference(arr, 0.05) if len(arr) >= 3 else None,
            "param_stability": {p: [x["params"][p] if x.get("params") else None for x in folds] for p in paths}}
