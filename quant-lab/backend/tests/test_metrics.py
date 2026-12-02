import math

import numpy as np
import pandas as pd
import pytest

from quantlab.analytics.inference import bootstrap_mean_ci, wilson_ci
from quantlab.analytics.metrics import compute_metrics, drawdown_series, max_streak, profit_factor


def tdf(r):
    n = len(r)
    return pd.DataFrame({
        "r_multiple": r, "pnl_net": np.array(r) * 100.0, "bars_held": 1, "duration_hours": 1.0, "commission": 0.0,
        "spread_cost": 0.0, "slippage_cost": 0.0, "direction": "long", "ambiguous_bar": False,
        "entry_time": pd.date_range("2024-01-01", periods=n, freq="D").astype(str),
        "exit_time": pd.date_range("2024-01-01 12:00", periods=n, freq="D").astype(str),
    })


R = [2.0, -1.0, -1.0, 3.0, 0.0, -1.0, 2.0, -1.0, -1.0, -1.0]


def test_win_rate_and_counts():
    m = compute_metrics(tdf(R))
    assert m["total_trades"] == 10
    assert m["wins"] == 3 and m["losses"] == 6 and m["breakevens"] == 1
    assert m["win_rate"] == pytest.approx(30.0)
    assert m["loss_rate"] == pytest.approx(60.0)


def test_expectancy_formula():
    m = compute_metrics(tdf(R))
    avg_win = (2 + 3 + 2) / 3
    avg_loss = 1.0
    assert m["avg_win_r"] == pytest.approx(avg_win)
    assert m["avg_loss_r"] == pytest.approx(avg_loss)
    assert m["expectancy_r"] == pytest.approx(0.3 * avg_win - 0.6 * avg_loss)
    assert m["expectancy_r"] == pytest.approx(np.mean(R))  # break-even is exactly 0 here
    assert m["net_r"] == pytest.approx(sum(R))


def test_profit_factor():
    assert profit_factor(np.array(R)) == pytest.approx(7.0 / 6.0)
    assert math.isinf(profit_factor(np.array([1.0, 2.0])))
    assert compute_metrics(tdf(R))["profit_factor"] == pytest.approx(7 / 6)


def test_drawdown():
    cum = np.cumsum(R)  # 2,1,0,3,3,2,4,3,2,1
    dd = drawdown_series(cum)
    assert dd.tolist() == [0, 1, 2, 0, 0, 1, 0, 1, 2, 3]
    assert compute_metrics(tdf(R))["max_drawdown_r"] == pytest.approx(3.0)
    # drawdown from the starting point (0) counts: first trade a loss
    assert drawdown_series(np.cumsum([-1.0, -1.0, 3.0])).max() == pytest.approx(2.0)


def test_streaks():
    assert max_streak(np.array(R) < -0.05) == 3
    assert max_streak(np.array(R) > 0.05) == 1
    m = compute_metrics(tdf(R))
    assert m["max_consec_losses"] == 3


def test_sharpe_sortino_trade():
    m = compute_metrics(tdf(R))
    r = np.array(R)
    assert m["sharpe_trade"] == pytest.approx(r.mean() / r.std(ddof=1))
    assert m["sortino_trade"] == pytest.approx(r.mean() / math.sqrt(np.mean(np.minimum(r, 0) ** 2)))
    assert m["recovery_factor"] == pytest.approx(r.sum() / 3.0)


def test_wilson_and_bootstrap():
    lo, hi = wilson_ci(50, 100)
    assert lo == pytest.approx(40.38, abs=0.05) and hi == pytest.approx(59.62, abs=0.05)
    a = bootstrap_mean_ci(np.array(R), seed=1)
    b = bootstrap_mean_ci(np.array(R), seed=1)
    assert a == b and a[0] < np.mean(R) < a[1]
