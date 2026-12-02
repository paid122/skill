import numpy as np
import pandas as pd
import pytest

from quantlab.data.loader import resample_ohlcv
from quantlab.engine.runner import lookahead_audit, run
from quantlab.strategy import indicators as ind
from quantlab.strategy.compiler import align_htf, compile_strategy
from quantlab.strategy.expr import Evaluator, ExprError


@pytest.mark.parametrize("typ", sorted(ind.REGISTRY))
def test_every_indicator_is_causal(random_walk, typ):
    """Value at bar k must not change when bars after k are removed."""
    df = random_walk.iloc[:1200]
    full = ind.compute(typ, df, {})
    for k in [100, 333, 700, 1199]:
        part = ind.compute(typ, df.iloc[:k + 1], {})
        for name in full:
            a, b = full[name][k], part[name][k]
            assert (np.isnan(a) and np.isnan(b)) or np.isclose(a, b, rtol=1e-9, atol=1e-12), f"{typ}.{name} leaks at bar {k}"


def test_swing_pivot_confirmed_with_delay():
    # clear peak at index 5; with right=3 it must only be reported at index 8
    highs = [1, 2, 3, 4, 5, 9, 5, 4, 3, 2, 1, 1]
    df = pd.DataFrame({"open": highs, "high": highs, "low": [h - 0.5 for h in highs], "close": highs, "volume": 1.0},
                      index=pd.date_range("2024", periods=len(highs), freq="1h"), dtype=float)
    out = ind.compute("SWINGS", df, {"left": 3, "right": 3})
    assert out["new_high"][5] == 0 and out["new_high"][8] == 1
    assert np.isnan(out["last_high"][7]) and out["last_high"][8] == 9


def test_negative_shift_rejected():
    ev = Evaluator({"close": np.arange(10.0)}, 10)
    with pytest.raises(ExprError):
        ev.eval("shift(close, -1) > close")
    with pytest.raises(ExprError):
        ev.eval("close[-1] > close")
    assert ev.eval("close[1]")[3] == 2.0


def test_expression_safety():
    ev = Evaluator({"close": np.arange(5.0)}, 5)
    for bad in ["__import__('os')", "close.__class__", "open('x')", "[c for c in close]", "lambda: 1"]:
        with pytest.raises(ExprError):
            ev.eval(bad)


def test_htf_alignment_no_lookahead(random_walk):
    base = random_walk.iloc[:200]
    htf = resample_ohlcv(base, "4h")
    vals = align_htf(base, "1h", htf, "4h", {"close": htf.close.to_numpy()})["close"]
    # 1h bar opening at 02:00 closes at 03:00 -> the 00:00-04:00 4h bar is not complete -> must use previous 4h bar (none)
    assert np.isnan(vals[0]) and np.isnan(vals[2])
    # 1h bar opening 03:00 closes 04:00 = 4h bar close -> now the first 4h close is known
    assert vals[3] == pytest.approx(htf.close.iloc[0])
    assert vals[3] == pytest.approx(base.close.iloc[3])
    assert vals[6] == pytest.approx(htf.close.iloc[0])
    assert vals[7] == pytest.approx(htf.close.iloc[1])


def test_mtf_strategy_audit_passes(random_walk):
    spec = {"direction": "both", "timeframe": "1h",
            "indicators": [{"id": "ema_h4", "type": "EMA", "params": {"period": 10}, "timeframe": "4h"},
                           {"id": "rsi", "type": "RSI", "params": {"period": 14}},
                           {"id": "sw", "type": "SWINGS", "params": {"left": 3, "right": 3}},
                           {"id": "fvg", "type": "FVG", "params": {}}],
            "long_entry": {"type": "group", "logic": "AND", "conditions": [
                {"type": "compare", "left": {"ref": "close"}, "op": ">", "right": {"ref": "ema_h4"}},
                {"type": "compare", "left": {"ref": "rsi"}, "op": "crosses_above", "right": {"value": 50}}]},
            "short_entry": {"type": "group", "logic": "OR", "conditions": [{"type": "flag", "ref": "fvg.bear_new"}]},
            "risk": {"stop": {"type": "atr", "value": 2}, "target": {"type": "r_multiple", "value": 2}}}
    audit = lookahead_audit(random_walk.iloc[:1500], "1h", spec, checkpoints=10)
    assert audit["passed"], audit["mismatches"]


def test_audit_detects_leak(random_walk, monkeypatch):
    # inject a deliberately leaking indicator and verify the audit catches it
    def leaky(df, period=1):
        return {"value": df.close.shift(-1).to_numpy(float)}
    monkeypatch.setitem(ind.REGISTRY, "LEAK", ind.IndicatorDef("LEAK", "leak", "x", "", [], ["value"], leaky))
    spec = {"indicators": [{"id": "lk", "type": "LEAK", "params": {}}],
            "long_entry": {"type": "expr", "expr": "lk > close"}, "direction": "long"}
    audit = lookahead_audit(random_walk.iloc[:600], "1h", spec, checkpoints=6)
    assert not audit["passed"]


def test_replay_matches_full_run(random_walk):
    """Historical replay: running on data truncated at the cursor reproduces the full run's closed trades."""
    spec = {"direction": "both",
            "indicators": [{"id": "f", "type": "EMA", "params": {"period": 10}}, {"id": "s", "type": "EMA", "params": {"period": 30}}],
            "long_entry": {"type": "compare", "left": {"ref": "f"}, "op": "crosses_above", "right": {"ref": "s"}},
            "short_entry": {"type": "compare", "left": {"ref": "f"}, "op": "crosses_below", "right": {"ref": "s"}},
            "risk": {"stop": {"type": "atr", "value": 1.5}, "target": {"type": "r_multiple", "value": 2}}}
    ex = {"instrument": "STOCK", "spread": 0.01, "slippage": 0.0, "commission_per_unit": 0.0}
    df = random_walk.iloc[:2000]
    full = run(df, "1h", spec, ex)
    cursor = df.index[1400]
    part = run(df, "1h", spec, {**ex, "close_at_end": False}, end=str(cursor))
    done_full = [t for t in full.result.trades if pd.Timestamp(t.exit_time) <= cursor]
    assert len(part.result.trades) == len(done_full) and len(done_full) > 3
    for a, b in zip(part.result.trades, done_full):
        assert a.entry_time == b.entry_time and a.exit_time == b.exit_time and a.r_multiple == pytest.approx(b.r_multiple)


def test_compile_rules_basic(random_walk):
    spec = {"direction": "long",
            "indicators": [{"id": "ema20", "type": "EMA", "params": {"period": 20}}, {"id": "ema50", "type": "EMA", "params": {"period": 50}},
                           {"id": "rsi", "type": "RSI", "params": {"period": 14}}, {"id": "vol", "type": "VOLUME_SMA", "params": {"period": 20}}],
            "long_entry": {"type": "group", "logic": "AND", "conditions": [
                {"type": "compare", "left": {"ref": "ema20"}, "op": "crosses_above", "right": {"ref": "ema50"}},
                {"type": "compare", "left": {"ref": "rsi"}, "op": ">", "right": {"value": 50}},
                {"type": "expr", "expr": "volume > vol"}]}}
    s = compile_strategy(random_walk, "1h", spec)
    ns = s.namespace
    i = np.nonzero(s.long_entry)[0]
    assert len(i) > 0
    for k in i:
        assert ns["ema20"][k] > ns["ema50"][k] and ns["ema20"][k - 1] <= ns["ema50"][k - 1]
        assert ns["rsi"][k] > 50 and ns["volume"][k] > ns["vol"][k]
    assert not s.short_entry.any()


def test_non_nanosecond_index_is_normalised(random_walk):
    """pandas may load parquet indices at µs resolution; all time maths must still be in ns."""
    from quantlab.data.loader import clean_ohlcv, infer_timeframe
    df = random_walk.iloc[:300].copy()
    df.index = df.index.as_unit("us")
    out, rep = clean_ohlcv(df, "1h")
    assert rep.inferred_timeframe == "1h" and rep.gaps == 0
    assert out.index.as_unit("ns").asi8[0] // 10**9 == int(df.index[0].timestamp())
    assert infer_timeframe(out.index) == "1h"


def test_orderflow_real_vs_estimated_and_causal(random_walk):
    df = random_walk.iloc[:800].copy()
    est = ind.compute("ORDERFLOW", df, {})
    assert est["real"][0] == 0
    rng = np.random.default_rng(1)
    df["buy_volume"] = df.volume * rng.uniform(0, 1, len(df))
    out = ind.compute("ORDERFLOW", df, {})
    assert out["real"][0] == 1
    assert np.allclose(out["delta"], 2 * df.buy_volume - df.volume)
    assert np.allclose(out["buy_volume"] + out["sell_volume"], df.volume)
    for k in [100, 400, 799]:
        part = ind.compute("ORDERFLOW", df.iloc[:k + 1], {})
        for name in out:
            a, b = out[name][k], part[name][k]
            assert (np.isnan(a) and np.isnan(b)) or np.isclose(a, b), name


def test_buy_volume_survives_cleaning_and_resampling(random_walk):
    from quantlab.data.loader import clean_ohlcv, resample_ohlcv
    df = random_walk.iloc[:200].copy()
    df["buy_volume"] = df.volume * 0.6
    c, _ = clean_ohlcv(df, "1h")
    assert "buy_volume" in c
    r = resample_ohlcv(c, "4h")
    assert np.isclose(r.buy_volume.iloc[1], c.buy_volume.iloc[4:8].sum())
