"""Compile a JSON strategy specification into causal signal arrays.

Strategy spec (abridged)::

    {
      "name": "EMA cross",
      "mode": "rules" | "code",
      "direction": "long" | "short" | "both",
      "indicators": [{"id": "ema20", "type": "EMA", "params": {"period": 20}, "timeframe": null}],
      "long_entry":  {"type": "group", "logic": "AND", "conditions": [...]},
      "short_entry": ..., "long_exit": ..., "short_exit": ...,
      "risk": {...}, "sizing": {...}, "code": "def generate(df): ..."
    }

Signals are evaluated at the CLOSE of bar i and executed by the engine at the
OPEN of bar i+1. Higher-timeframe indicators are aligned so a lower-timeframe
bar only sees higher-timeframe bars that had fully closed by its own close.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from ..data.loader import resample_ohlcv
from ..instruments import tf_seconds
from . import indicators as ind
from .expr import Evaluator, ExprError, _crossover, _crossunder, _shift, _truth


class StrategyError(ValueError):
    pass


@dataclass
class Signals:
    index: pd.DatetimeIndex
    long_entry: np.ndarray
    short_entry: np.ndarray
    long_exit: np.ndarray
    short_exit: np.ndarray
    namespace: dict[str, np.ndarray]
    stop_level: np.ndarray | None = None
    target_level: np.ndarray | None = None
    plots: dict[str, dict] = field(default_factory=dict)  # id -> {output: array}
    plot_meta: dict[str, dict] = field(default_factory=dict)


def align_htf(base: pd.DataFrame, base_tf: str, htf_df: pd.DataFrame, htf_tf: str, values: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Map HTF series onto base bars without lookahead.

    HTF bar opened at T is only known at T + htf. A base bar opened at t is
    decided at t + base. We take, for each base bar, the latest HTF bar with
    T + htf <= t + base.
    """
    avail = htf_df.index + pd.Timedelta(seconds=tf_seconds(htf_tf))
    decide = base.index + pd.Timedelta(seconds=tf_seconds(base_tf))
    pos = np.searchsorted(avail.as_unit("ns").asi8, decide.as_unit("ns").asi8, side="right") - 1
    out = {}
    for k, v in values.items():
        v = np.asarray(v, dtype=float)
        r = np.full(len(base), np.nan)
        ok = pos >= 0
        r[ok] = v[pos[ok]]
        out[k] = r
    return out


def build_namespace(df: pd.DataFrame, base_tf: str, spec: dict) -> tuple[dict[str, np.ndarray], dict, dict]:
    ns: dict[str, np.ndarray] = {
        "open": df.open.to_numpy(float), "high": df.high.to_numpy(float), "low": df.low.to_numpy(float),
        "close": df.close.to_numpy(float), "volume": df.volume.to_numpy(float),
        "hl2": ((df.high + df.low) / 2).to_numpy(float), "hlc3": ((df.high + df.low + df.close) / 3).to_numpy(float),
        "bar_index": np.arange(len(df), dtype=float),
    }
    if "buy_volume" in df:
        ns["buy_volume"] = df.buy_volume.to_numpy(float)
        ns["sell_volume"] = (df.volume - df.buy_volume).to_numpy(float)
    plots: dict[str, dict] = {}
    meta: dict[str, dict] = {}
    htf_cache: dict[str, pd.DataFrame] = {}
    for item in spec.get("indicators", []) or []:
        iid = str(item.get("id") or "").strip()
        if not iid or not iid.replace("_", "").isalnum() or iid[0].isdigit():
            raise StrategyError(f"Invalid indicator id '{iid}': use letters, digits and _ (not starting with a digit)")
        if iid in ns:
            raise StrategyError(f"Duplicate or reserved indicator id '{iid}'")
        typ = item.get("type")
        params = item.get("params") or {}
        tf = item.get("timeframe") or base_tf
        if typ == "EXPR":
            try:
                outs = {"value": Evaluator(ns, len(df)).eval(str(params.get("expr", "")))}
            except ExprError as e:
                raise StrategyError(f"Custom indicator {iid}: {e}") from e
        else:
            if typ not in ind.REGISTRY:
                raise StrategyError(f"Unknown indicator type '{typ}' for {iid}")
            if tf != base_tf:
                if tf_seconds(tf) < tf_seconds(base_tf):
                    raise StrategyError(f"{iid}: indicator timeframe {tf} is lower than the chart timeframe {base_tf}")
                if tf not in htf_cache:
                    htf_cache[tf] = resample_ohlcv(df, tf)
                hdf = htf_cache[tf]
                outs = align_htf(df, base_tf, hdf, tf, ind.compute(typ, hdf, params))
            else:
                outs = ind.compute(typ, df, params)
        d = ind.REGISTRY.get(typ)
        for k, v in outs.items():
            ns[f"{iid}.{k}"] = np.asarray(v, dtype=float)
        if len(outs) == 1 or "value" in outs:
            ns[iid] = np.asarray(outs.get("value", next(iter(outs.values()))), dtype=float)
        plots[iid] = outs
        meta[iid] = {"type": typ, "overlay": bool(d.overlay) if d else False, "timeframe": tf,
                     "boolean_outputs": d.boolean_outputs if d else []}
    return ns, plots, meta


def _operand(o: dict, ev: Evaluator, n: int) -> np.ndarray:
    if o is None:
        raise StrategyError("Missing operand")
    if "value" in o and o.get("value") is not None and not o.get("ref") and not o.get("expr"):
        v = np.full(n, float(o["value"]))
    elif o.get("ref"):
        ref = o["ref"]
        if ref not in ev.ns:
            raise StrategyError(f"Unknown series '{ref}'")
        v = ev.ns[ref]
    elif o.get("expr"):
        v = ev.eval(o["expr"])
    else:
        raise StrategyError(f"Invalid operand {o}")
    sh = int(o.get("shift", 0) or 0)
    if sh < 0:
        raise StrategyError("Negative shift would look into the future")
    return _shift(v, sh) if sh else np.asarray(v, dtype=float)


def eval_condition(c: dict | None, ev: Evaluator, n: int) -> np.ndarray:
    if not c:
        return np.zeros(n, dtype=bool)
    t = c.get("type", "group")
    if t == "group":
        conds = [x for x in c.get("conditions", []) if x and x.get("enabled", True)]
        if not conds:
            res = np.zeros(n, dtype=bool)
        else:
            parts = [eval_condition(x, ev, n) for x in conds]
            if c.get("logic", "AND").upper() == "OR":
                res = np.logical_or.reduce(parts)
            else:
                res = np.logical_and.reduce(parts)
    elif t == "compare":
        a = _operand(c.get("left"), ev, n)
        b = _operand(c.get("right"), ev, n)
        op = c.get("op", ">")
        with np.errstate(invalid="ignore"):
            if op == "crosses_above":
                res = _truth(_crossover(a, b))
            elif op == "crosses_below":
                res = _truth(_crossunder(a, b))
            elif op in (">", "<", ">=", "<=", "==", "!="):
                res = {">": a > b, "<": a < b, ">=": a >= b, "<=": a <= b, "==": np.isclose(a, b), "!=": ~np.isclose(a, b)}[op]
                res = res & ~np.isnan(a) & ~np.isnan(b)
            else:
                raise StrategyError(f"Unknown operator {op}")
    elif t == "flag":
        ref = c.get("ref")
        if ref not in ev.ns:
            raise StrategyError(f"Unknown series '{ref}'")
        sh = int(c.get("shift", 0) or 0)
        res = _truth(_shift(ev.ns[ref], sh) if sh else ev.ns[ref])
    elif t == "expr":
        try:
            res = _truth(ev.eval(c.get("expr", "")))
        except ExprError as e:
            raise StrategyError(str(e)) from e
    else:
        raise StrategyError(f"Unknown condition type {t}")
    # optional: condition must have been true within the last k bars
    within = int(c.get("within", 0) or 0)
    if within > 0:
        res = pd.Series(res.astype(float)).rolling(within + 1, min_periods=1).max().to_numpy() > 0
    if c.get("negate"):
        res = ~res
    return np.asarray(res, dtype=bool)


def compile_rules(df: pd.DataFrame, base_tf: str, spec: dict) -> Signals:
    ns, plots, meta = build_namespace(df, base_tf, spec)
    n = len(df)
    ev = Evaluator(ns, n)
    direction = spec.get("direction", "both")
    le = eval_condition(spec.get("long_entry"), ev, n) if direction in ("long", "both") else np.zeros(n, bool)
    se = eval_condition(spec.get("short_entry"), ev, n) if direction in ("short", "both") else np.zeros(n, bool)
    lx = eval_condition(spec.get("long_exit"), ev, n)
    sx = eval_condition(spec.get("short_exit"), ev, n)
    risk = spec.get("risk") or {}
    stop_lvl = tgt_lvl = None
    st = risk.get("stop") or {}
    if st.get("type") == "level_expr" and st.get("long_expr"):
        stop_lvl = {"long": ev.eval(st["long_expr"]), "short": ev.eval(st.get("short_expr") or st["long_expr"])}
    tg = risk.get("target") or {}
    if tg.get("type") == "level_expr" and tg.get("long_expr"):
        tgt_lvl = {"long": ev.eval(tg["long_expr"]), "short": ev.eval(tg.get("short_expr") or tg["long_expr"])}
    return Signals(df.index, le, se, lx, sx, ns, stop_lvl, tgt_lvl, plots, meta)


def compile_strategy(df: pd.DataFrame, base_tf: str, spec: dict) -> Signals:
    if spec.get("mode") == "code":
        from .sandbox import run_code_strategy
        return run_code_strategy(df, base_tf, spec)
    return compile_rules(df, base_tf, spec)
