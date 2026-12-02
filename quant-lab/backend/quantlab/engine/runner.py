"""High-level backtest orchestration shared by the API, optimiser, comparison and tests."""
from __future__ import annotations

import copy
import json
from dataclasses import dataclass

import numpy as np
import pandas as pd

from ..data.loader import resample_ohlcv
from ..instruments import tf_seconds
from ..strategy.compiler import Signals, compile_strategy
from .backtest import BacktestResult, ExecutionConfig, run_backtest


@dataclass
class RunContext:
    df: pd.DataFrame  # bars at strategy timeframe, from data start up to the test end
    tf: str
    start_idx: int
    end_idx: int
    signals: Signals
    result: BacktestResult


def prepare_frame(df: pd.DataFrame, data_tf: str, strat_tf: str | None) -> tuple[pd.DataFrame, str]:
    tf = strat_tf or data_tf
    if tf == data_tf:
        return df, tf
    if tf_seconds(tf) < tf_seconds(data_tf):
        raise ValueError(f"Strategy timeframe {tf} is lower than the dataset timeframe {data_tf}")
    return resample_ohlcv(df, tf), tf


def range_indices(index: pd.DatetimeIndex, start: str | None, end: str | None) -> tuple[int, int]:
    s = 0 if not start else int(index.searchsorted(pd.Timestamp(start), side="left"))
    e = len(index) if not end else int(index.searchsorted(pd.Timestamp(end), side="right"))
    return s, e


def exec_from_dict(d: dict | None) -> ExecutionConfig:
    d = dict(d or {})
    allowed = ExecutionConfig.__dataclass_fields__.keys()
    return ExecutionConfig(**{k: v for k, v in d.items() if k in allowed and v is not None and v != ""})


def run(df_raw: pd.DataFrame, data_tf: str, spec: dict, exec_cfg: dict | ExecutionConfig, start: str | None = None,
        end: str | None = None, signals: Signals | None = None) -> RunContext:
    df, tf = prepare_frame(df_raw, data_tf, spec.get("timeframe"))
    s, e = range_indices(df.index, start, end)
    if e - s < 2:
        raise ValueError("Selected date range contains fewer than 2 bars")
    dfc = df.iloc[:e]  # never hand the strategy data beyond the test end
    sig = signals if signals is not None else compile_strategy(dfc, tf, spec)
    ex = exec_cfg if isinstance(exec_cfg, ExecutionConfig) else exec_from_dict(exec_cfg)
    res = run_backtest(dfc, sig, spec, ex, start_idx=s, end_idx=e)
    return RunContext(dfc, tf, s, e, sig, res)


def signal_key(spec: dict) -> str:
    """Hash of the parts of a spec that affect signals (risk/sizing excluded) for compile caching."""
    s = {k: v for k, v in spec.items() if k not in ("risk", "sizing", "name", "description", "notes", "id")}
    st = (spec.get("risk") or {}).get("stop") or {}
    tg = (spec.get("risk") or {}).get("target") or {}
    s["_lvl"] = [st.get("long_expr"), st.get("short_expr"), tg.get("long_expr"), tg.get("short_expr")]
    return json.dumps(s, sort_keys=True, default=str)


def set_path(spec: dict, path: str, value):
    """Set a dotted path such as ``indicators.0.params.period`` or ``risk.stop.value``."""
    spec = copy.deepcopy(spec)
    cur = spec
    parts = path.split(".")
    for p in parts[:-1]:
        if isinstance(cur, list):
            cur = cur[int(p)]
        else:
            cur = cur.setdefault(p, {})
    last = parts[-1]
    if isinstance(cur, list):
        cur[int(last)] = value
    else:
        cur[last] = value
    return spec


def get_path(spec: dict, path: str):
    cur = spec
    for p in path.split("."):
        cur = cur[int(p)] if isinstance(cur, list) else cur.get(p)
        if cur is None:
            return None
    return cur


# ------------------------------------------------------------------ look-ahead audit
def lookahead_audit(df_raw: pd.DataFrame, data_tf: str, spec: dict, start: str | None = None, end: str | None = None,
                    checkpoints: int = 12, seed: int = 3) -> dict:
    """Recompute signals on truncated histories and compare with the full-history run.

    If any signal or indicator value at bar k changes when bars after k are
    removed, the strategy is using future information.
    """
    df, tf = prepare_frame(df_raw, data_tf, spec.get("timeframe"))
    s, e = range_indices(df.index, start, end)
    dfc = df.iloc[:e]
    full = compile_strategy(dfc, tf, spec)
    rng = np.random.default_rng(seed)
    lo = max(s, min(e - 1, 50))
    ks = sorted(set(rng.integers(lo, e, size=checkpoints).tolist() + [e - 1]))
    mismatches = []
    keys = ["long_entry", "short_entry", "long_exit", "short_exit"]
    if spec.get("mode") == "code":
        from ..strategy.sandbox import audit_code_strategy
        res = audit_code_strategy(dfc, spec.get("code", ""), [k + 1 for k in ks])
        for key in keys:
            a = res.get(f"audit__{key}")
            if a is None:
                continue
            fullv = getattr(full, key)[ks].astype(float)
            bad = np.nonzero((np.nan_to_num(a) != 0) != (fullv != 0))[0]
            for b in bad[:5]:
                mismatches.append({"bar": str(dfc.index[ks[b]]), "series": key})
    else:
        for k in ks:
            part = compile_strategy(dfc.iloc[:k + 1], tf, spec)
            for key in keys:
                if bool(getattr(part, key)[k]) != bool(getattr(full, key)[k]):
                    mismatches.append({"bar": str(dfc.index[k]), "series": key})
            for name, arr in part.namespace.items():
                fa = full.namespace.get(name)
                if fa is None:
                    continue
                x, y = arr[k], fa[k]
                if not ((np.isnan(x) and np.isnan(y)) or np.isclose(x, y, rtol=1e-7, atol=1e-9)):
                    mismatches.append({"bar": str(dfc.index[k]), "series": name, "truncated": float(x), "full": float(y)})
    return {"checkpoints": len(ks), "passed": len(mismatches) == 0, "mismatches": mismatches[:50]}
