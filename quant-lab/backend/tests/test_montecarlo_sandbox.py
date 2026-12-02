import numpy as np
import pytest

from quantlab.analytics.montecarlo import run_monte_carlo
from quantlab.analytics.optimize import neighbourhood_scores, pbo_cscv
from quantlab.analytics.portfolio import build_portfolio
from quantlab.strategy.compiler import compile_strategy
from quantlab.strategy.sandbox import SandboxError, screen_code

R = np.array([2.0, -1, -1, 3, 0, -1, 2, -1, -1, -1, 1.5, -1, 2.5, -1, -1, 0.5])


def test_mc_reproducible_seed():
    a = run_monte_carlo(R, sims=500, seed=9)
    b = run_monte_carlo(R, sims=500, seed=9)
    c = run_monte_carlo(R, sims=500, seed=10)
    assert a["final_r"] == b["final_r"]
    assert a["final_r"] != c["final_r"]


def test_mc_shuffle_preserves_total():
    m = run_monte_carlo(R, sims=300, method="shuffle", seed=1)
    assert np.allclose(m["distributions"]["final_r"], R.sum())
    # but drawdowns vary with sequence, and the historical drawdown lies within the range
    assert m["max_dd_r"]["min"] <= m["historical"]["max_dd_r"] <= m["max_dd_r"]["max"]


def test_mc_percentiles_ordered_and_bounded():
    m = run_monte_carlo(R, sims=2000, method="bootstrap", seed=3)
    q = m["final_r"]
    assert q["p5"] <= q["p25"] <= q["p50"] <= q["p75"] <= q["p95"]
    n = len(R)
    assert q["min"] >= R.min() * n - 1e-9 and q["max"] <= R.max() * n + 1e-9
    assert 0 <= m["prob_negative"] <= 1
    assert m["max_losing_streak"]["max"] <= n
    # mean of bootstrap final R ~ n * mean R
    assert q["mean"] == pytest.approx(n * R.mean(), abs=0.3)


def test_mc_block_bootstrap_uses_history_only():
    m = run_monte_carlo(R, sims=200, method="block", block_size=4, seed=2, n_trades=40)
    assert set(np.round(np.diff(np.concatenate([[0], m["paths"]["r"][0]])), 6)) <= set(np.round(R, 6)) | {0.0}


def test_neighbourhood_penalises_spikes():
    idx = np.array([[i] for i in range(7)])
    scores = np.array([0.1, 0.1, 0.1, 1.0, 0.1, 0.4, 0.4])
    mean, _ = neighbourhood_scores(idx, scores)
    assert np.argmax(scores) == 3
    assert np.argmax(mean) != 3 or mean[3] < scores[3]


def test_pbo_extremes():
    rng = np.random.default_rng(0)
    noise = rng.normal(size=(10, 30))
    p = pbo_cscv(noise)
    assert 0.2 < p["pbo"] < 0.8  # pure noise -> selection is a coin flip
    skill = noise.copy()
    skill[:, 0] += 5  # one config genuinely better in every block
    assert pbo_cscv(skill)["pbo"] < 0.05


def test_portfolio_weights_and_correlation():
    t = lambda days, r: [{"exit_time": f"2024-01-{d:02d}", "r_multiple": x} for d, x in zip(days, r)]
    s = [{"name": "A", "trades": t([2, 3, 4, 5, 8], [1, -1, 2, -1, 1])}, {"name": "B", "trades": t([2, 3, 4, 5, 9], [1, -1, 2, -1, -1])}]
    p = build_portfolio(s, "equal", base_risk_pct=1.0)
    assert p["weights"] == [0.5, 0.5]
    assert p["correlation"]["matrix"][0][1] > 0.5
    c = build_portfolio(s, "custom", weights=[3, 1], base_risk_pct=1.0)
    assert c["weights"] == pytest.approx([0.75, 0.25])
    assert sum(x["risk_contribution_pct"] for x in p["strategies"]) == pytest.approx(100.0)


def test_sandbox_screen_blocks_escape():
    bad = [
        "import os\ndef generate(df): return {}",
        "def generate(df):\n    return df.__class__",
        "def generate(df):\n    open('/etc/passwd')\n    return {}",
        "def generate(df):\n    return pd.read_csv('/etc/passwd')",
        "def generate(df):\n    return eval('1')",
        "x = 1",
    ]
    for code in bad:
        assert screen_code(code), code
    assert screen_code("import numpy as np\ndef generate(df):\n    return {'long_entry': df.close > df.close.shift(1)}") == []


def test_code_strategy_runs_in_subprocess(random_walk):
    code = """
def generate(df):
    fast = df.close.ewm(span=10, adjust=False).mean()
    slow = df.close.ewm(span=30, adjust=False).mean()
    up = (fast > slow) & (fast.shift(1) <= slow.shift(1))
    return {"long_entry": up, "plots": {"fast": fast}}
"""
    s = compile_strategy(random_walk.iloc[:500], "1h", {"mode": "code", "code": code, "direction": "long"})
    assert s.long_entry.sum() > 0 and "fast" in s.namespace


def test_code_strategy_cannot_import_os(random_walk):
    code = "def generate(df):\n    m = __builtins__\n    return {}"
    with pytest.raises(SandboxError):
        compile_strategy(random_walk.iloc[:100], "1h", {"mode": "code", "code": code})
