"""Statistical inference on trade outcomes."""
from __future__ import annotations

import math

import numpy as np
from scipy import stats


def wilson_ci(k: int, n: int, conf: float = 0.95) -> tuple[float, float]:
    if n == 0:
        return (float("nan"), float("nan"))
    z = stats.norm.ppf(1 - (1 - conf) / 2)
    p = k / n
    den = 1 + z ** 2 / n
    centre = (p + z ** 2 / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z ** 2 / (4 * n ** 2)) / den
    return (100 * (centre - half), 100 * (centre + half))


def bootstrap_mean_ci(x: np.ndarray, n_boot: int = 10_000, conf: float = 0.95, seed: int = 7) -> tuple[float, float]:
    if len(x) < 2:
        return (float("nan"), float("nan"))
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(x), size=(n_boot, len(x)))
    means = x[idx].mean(axis=1)
    a = (1 - conf) / 2
    return (float(np.quantile(means, a)), float(np.quantile(means, 1 - a)))


def mean_test(x: np.ndarray) -> dict:
    """One-sample t-test of H0: mean R = 0, plus a sign-flip permutation-free Wilcoxon check."""
    n = len(x)
    if n < 3:
        return {"n": n}
    t, p_two = stats.ttest_1samp(x, 0.0)
    p_greater = p_two / 2 if t > 0 else 1 - p_two / 2
    p_less = p_two / 2 if t < 0 else 1 - p_two / 2
    se = x.std(ddof=1) / math.sqrt(n)
    tcrit = stats.t.ppf(0.975, n - 1)
    try:
        w = stats.wilcoxon(x[x != 0], alternative="greater") if (x != 0).sum() > 10 else None
    except ValueError:
        w = None
    return {"n": n, "t_stat": float(t), "p_value_two_sided": float(p_two), "p_value_positive": float(p_greater),
            "p_value_negative": float(p_less), "mean": float(x.mean()), "se": float(se),
            "ci95": (float(x.mean() - tcrit * se), float(x.mean() + tcrit * se)),
            "wilcoxon_p_positive": float(w.pvalue) if w is not None else None}


def breakeven_win_rate(avg_win: float, avg_loss: float) -> float | None:
    if avg_win <= 0 or avg_loss <= 0:
        return None
    return avg_loss / (avg_win + avg_loss)


def win_rate_test(k: int, n: int, p0: float | None) -> dict:
    """Binomial test: is the observed win rate above the win rate needed to break even?"""
    if p0 is None or n == 0:
        return {}
    res = stats.binomtest(k, n, p0, alternative="greater")
    return {"breakeven_win_rate": 100 * p0, "p_value": float(res.pvalue), "observed": 100 * k / n}


def required_sample_size(mean: float, sd: float, alpha: float = 0.05, power: float = 0.8) -> int | None:
    """Trades needed for a one-sided t-test to detect the observed mean with given power (normal approx.)."""
    if mean <= 0 or not sd or sd <= 0:
        return None
    z = stats.norm.ppf(1 - alpha) + stats.norm.ppf(power)
    return int(math.ceil((z * sd / mean) ** 2))


def probabilistic_sharpe(x: np.ndarray, sr_benchmark: float = 0.0) -> float | None:
    """Bailey & López de Prado PSR: P(true per-trade Sharpe > benchmark)."""
    n = len(x)
    if n < 10:
        return None
    sd = x.std(ddof=1)
    if sd == 0:
        return None
    sr = x.mean() / sd
    g3 = stats.skew(x)
    g4 = stats.kurtosis(x, fisher=False)
    den = 1 - g3 * sr + (g4 - 1) / 4 * sr ** 2
    if den <= 0:
        return None
    return float(stats.norm.cdf((sr - sr_benchmark) * math.sqrt(n - 1) / math.sqrt(den)))


def expected_max_sharpe(n_trials: int, var_sr: float) -> float:
    """Expected maximum Sharpe of n_trials unskilled strategies (False Strategy Theorem)."""
    if n_trials < 2:
        return 0.0
    em = 0.5772156649
    return math.sqrt(var_sr) * ((1 - em) * stats.norm.ppf(1 - 1 / n_trials) + em * stats.norm.ppf(1 - 1 / (n_trials * math.e)))


def deflated_sharpe(x: np.ndarray, n_trials: int, var_sr_trials: float) -> float | None:
    if n_trials < 2:
        return probabilistic_sharpe(x)
    return probabilistic_sharpe(x, expected_max_sharpe(n_trials, var_sr_trials))


def compare_two(a: np.ndarray, b: np.ndarray, seed: int = 11, n_boot: int = 5000) -> dict:
    """Is strategy A's mean R different from B's? Welch t, Mann-Whitney and bootstrap CI of the difference."""
    if len(a) < 3 or len(b) < 3:
        return {}
    t = stats.ttest_ind(a, b, equal_var=False)
    try:
        mw = stats.mannwhitneyu(a, b, alternative="two-sided")
        mwp = float(mw.pvalue)
    except ValueError:
        mwp = None
    rng = np.random.default_rng(seed)
    da = a[rng.integers(0, len(a), (n_boot, len(a)))].mean(1)
    db = b[rng.integers(0, len(b), (n_boot, len(b)))].mean(1)
    diff = da - db
    return {"mean_a": float(a.mean()), "mean_b": float(b.mean()), "diff": float(a.mean() - b.mean()),
            "welch_t": float(t.statistic), "welch_p": float(t.pvalue), "mannwhitney_p": mwp,
            "diff_ci95": (float(np.quantile(diff, 0.025)), float(np.quantile(diff, 0.975))),
            "prob_a_better": float((diff > 0).mean())}


def summarize_inference(r: np.ndarray, eps: float, seed: int = 7) -> dict:
    n = len(r)
    if n == 0:
        return {"n": 0}
    w = r > eps
    lo = r < -eps
    avg_w = r[w].mean() if w.any() else 0.0
    avg_l = -r[lo].mean() if lo.any() else 0.0
    p0 = breakeven_win_rate(avg_w, avg_l)
    mt = mean_test(r)
    out = {
        "n": n,
        "win_rate_ci95": wilson_ci(int(w.sum()), n),
        "expectancy_ci95_bootstrap": bootstrap_mean_ci(r, seed=seed),
        "mean_test": mt,
        "win_rate_test": win_rate_test(int(w.sum()), n, p0),
        "required_trades_80pct_power": required_sample_size(float(r.mean()), float(r.std(ddof=1)) if n > 1 else 0.0),
        "psr": probabilistic_sharpe(r),
    }
    return out
