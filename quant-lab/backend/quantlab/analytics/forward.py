"""Forward testing (paper trading) of a FROZEN strategy on newly arriving market data.

* The strategy specification is snapshotted when the test starts and cannot be edited.
* Every update downloads new candles, keeps only COMPLETED ones, and appends them to the
  test's own bar store. Bars already stored are never overwritten, so later vendor revisions
  cannot improve past results, and the store keeps growing past the provider's look-back limit
  (Yahoo 5m ≈ 60 days).
* The engine is replayed from the freeze time over the stored bars. Because it is causal, this is
  exactly what a live paper-trader would have done. Each trade gets a ``first_seen`` timestamp:
  the wall-clock time at which this process first observed it.
* Results are compared with the baseline backtest: forward expectancy vs historical, a Welch test,
  and where the forward cumulative R sits inside a bootstrap band built from the historical trades.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

from ..data import providers
from ..data.loader import clean_ohlcv
from ..engine.runner import run
from ..instruments import tf_seconds
from .inference import compare_two
from .metrics import compute_metrics

WARMUP_DAYS = 20


def utcnow() -> pd.Timestamp:
    return pd.Timestamp(datetime.now(timezone.utc).replace(tzinfo=None))


def completed_only(df: pd.DataFrame, tf: str, now: pd.Timestamp) -> pd.DataFrame:
    """Keep bars that are on the timeframe grid and whose period has fully ended."""
    sec = tf_seconds(tf)
    aligned = (df.index.as_unit("ns").asi8 // 10**9) % min(sec, 86400) == 0
    return df[aligned & (df.index + pd.Timedelta(seconds=sec) <= now)]


def merge_bars(stored: pd.DataFrame | None, new: pd.DataFrame) -> pd.DataFrame:
    """Append new bars; bars that already exist keep their FIRST recorded values."""
    if stored is None or stored.empty:
        return new.sort_index()
    add = new[~new.index.isin(stored.index)]
    out = pd.concat([stored, add]).sort_index()
    out.index = pd.DatetimeIndex(out.index).as_unit("ns")
    return out


def fetch_new(provider: str, symbol: str, tf: str, since: pd.Timestamp, now: pd.Timestamp) -> pd.DataFrame:
    start = (since - pd.Timedelta(days=1)).to_pydatetime()
    raw = providers.fetch(provider, symbol, tf, start, (now + pd.Timedelta(days=1)).to_pydatetime())
    df, _ = clean_ohlcv(raw, tf)
    return completed_only(df, tf, now)


def evaluate(bars: pd.DataFrame, tf: str, spec: dict, execution: dict, frozen_at: pd.Timestamp, prev_trades: list[dict],
             baseline_r: np.ndarray | None, now: pd.Timestamp, seed: int = 7) -> dict:
    out: dict = {"bars": int(len(bars)), "first_bar": str(bars.index[0]) if len(bars) else None,
                 "last_bar": str(bars.index[-1]) if len(bars) else None, "updated_at": str(now)}
    s_idx = int(bars.index.searchsorted(frozen_at))
    if len(bars) - s_idx < 2:
        out.update(trades=prev_trades, position=None, metrics={"total_trades": 0}, comparison=compare_to_baseline(np.array([]), baseline_r),
                   equity={"time": [], "cum_r": []}, note="Waiting for completed bars after the freeze time.")
        return out
    ctx = run(bars, tf, spec, {**execution, "close_at_end": False}, start=str(frozen_at))
    res = ctx.result
    seen = {(t["entry_time"], t["direction"]): t.get("first_seen") for t in prev_trades}
    trades = []
    for t in res.trades:
        d = dict(t.__dict__)
        d["first_seen"] = seen.get((d["entry_time"], d["direction"])) or str(now)
        trades.append(d)
    pos = None
    if res.open_position:
        p = res.open_position
        c = float(ctx.df.close.iloc[-1])
        pos = {"direction": "long" if p["dir"] == 1 else "short", "entry_time": str(ctx.df.index[int(p["entry_idx"])]),
               "entry_price": p["fill"], "stop": p["stop"], "target": p["target"], "units": p["units"],
               "unrealized_r": (c - p["fill"]) * p["dir"] / p["rpu"] if p["rpu"] else None}
    tdf = pd.DataFrame(trades)
    met = compute_metrics(tdf) if len(tdf) else {"total_trades": 0}
    out.update(trades=trades, position=pos, metrics=met, signals_seen=int(res.diagnostics["signals_long"] + res.diagnostics["signals_short"]))
    out["comparison"] = compare_to_baseline(tdf["r_multiple"].to_numpy(float) if len(tdf) else np.array([]), baseline_r, seed)
    out["equity"] = {"time": tdf["exit_time"].tolist() if len(tdf) else [], "cum_r": np.cumsum(tdf["r_multiple"]).tolist() if len(tdf) else []}
    return out


def compare_to_baseline(fwd: np.ndarray, base: np.ndarray | None, seed: int = 7) -> dict | None:
    if base is None or len(base) < 5:
        return None
    n = len(fwd)
    out = {"baseline_trades": int(len(base)), "baseline_mean_r": float(base.mean()), "forward_trades": n,
           "forward_mean_r": float(fwd.mean()) if n else None}
    if n == 0:
        return out
    rng = np.random.default_rng(seed)
    sims = base[rng.integers(0, len(base), size=(5000, n))].cumsum(axis=1)
    steps = np.arange(1, n + 1)
    out["band"] = {"step": steps.tolist(), "p5": np.percentile(sims, 5, axis=0).tolist(), "p50": np.percentile(sims, 50, axis=0).tolist(),
                   "p95": np.percentile(sims, 95, axis=0).tolist()}
    fin = fwd.sum()
    out["forward_percentile"] = float(100 * (sims[:, -1] < fin).mean())
    out["consistent"] = bool(5 <= out["forward_percentile"] <= 95) if n >= 5 else None
    if n >= 3:
        out["test"] = compare_two(fwd, base, seed)
    return out
