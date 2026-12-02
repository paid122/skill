import numpy as np
import pandas as pd

from quantlab.analytics import forward as fwd
from quantlab.engine.runner import run

SPEC = {"direction": "both",
        "indicators": [{"id": "f", "type": "EMA", "params": {"period": 10}}, {"id": "s", "type": "EMA", "params": {"period": 30}}],
        "long_entry": {"type": "compare", "left": {"ref": "f"}, "op": "crosses_above", "right": {"ref": "s"}},
        "short_entry": {"type": "compare", "left": {"ref": "f"}, "op": "crosses_below", "right": {"ref": "s"}},
        "risk": {"stop": {"type": "atr", "value": 1.5}, "target": {"type": "r_multiple", "value": 2}}}
EX = {"instrument": "STOCK", "spread": 0.01}


def test_merge_keeps_first_recorded_values(random_walk):
    a = random_walk.iloc[:100]
    revised = random_walk.iloc[50:150].copy()
    revised["close"] += 5.0  # vendor revision of already-seen bars
    m = fwd.merge_bars(a, revised)
    assert len(m) == 150
    assert np.allclose(m.close.iloc[:100], a.close)  # never overwritten
    assert np.allclose(m.close.iloc[100:], revised.close.iloc[50:])


def test_completed_only_drops_forming_bar(random_walk):
    df = random_walk.iloc[:10]
    now = df.index[-1] + pd.Timedelta(minutes=30)  # last 1h bar still forming
    assert len(fwd.completed_only(df, "1h", now)) == 9


def test_forward_trades_only_after_freeze_and_match_engine(random_walk):
    df = random_walk.iloc[:2500]
    frozen = df.index[1500]
    out = fwd.evaluate(df, "1h", SPEC, EX, frozen, [], None, df.index[-1])
    assert out["trades"] and all(pd.Timestamp(t["entry_time"]) > frozen for t in out["trades"])
    ref = run(df, "1h", SPEC, {**EX, "close_at_end": False}, start=str(frozen)).result.trades
    assert [t["r_multiple"] for t in out["trades"]] == [t.r_multiple for t in ref]
    # first_seen is preserved across updates
    first = out["trades"][0]
    again = fwd.evaluate(df, "1h", SPEC, EX, frozen, [{**first, "first_seen": "2000-01-01"}], None, df.index[-1])
    assert again["trades"][0]["first_seen"] == "2000-01-01"


def test_baseline_comparison_band():
    base = np.array([2.0, -1, -1, 2, -1, 2.0, -1, -1, 2, -1] * 5)
    c = fwd.compare_to_baseline(np.array([2.0, -1, 2, -1, -1, 2]), base)
    assert c["forward_trades"] == 6 and len(c["band"]["p50"]) == 6
    assert 0 <= c["forward_percentile"] <= 100 and c["consistent"] is not None


def test_off_grid_live_bar_dropped(random_walk):
    df = random_walk.iloc[:5].copy()
    live = df.iloc[[-1]].copy()
    live.index = live.index + pd.Timedelta(minutes=55, seconds=50)
    df = pd.concat([df, live])
    assert len(fwd.completed_only(df, "1h", df.index[-1] + pd.Timedelta(hours=3))) == 5
