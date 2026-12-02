"""Automatic statistical evaluation of a backtest.

Produces answers to the eleven research questions and an evidence class.
Language is deliberately conservative: historical evidence never implies
future profitability.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .inference import compare_two, summarize_inference
from .metrics import compute_metrics

CLASSES = {
    "strong": "Strong evidence of a positive edge",
    "promising": "Promising but insufficient evidence",
    "inconclusive": "Inconclusive",
    "negative": "Evidence of negative expectancy",
}


def _fmt(x, d=2, suffix=""):
    if x is None or (isinstance(x, float) and not np.isfinite(x)):
        return "n/a"
    return f"{x:.{d}f}{suffix}"


def oos_split(trades: pd.DataFrame, frac: float = 0.3, eps: float = 0.05) -> dict:
    n = len(trades)
    if n < 20:
        return {"available": False, "reason": "fewer than 20 trades"}
    cut = int(round(n * (1 - frac)))
    a = trades.iloc[:cut]
    b = trades.iloc[cut:]
    ma = compute_metrics(a, eps=eps)
    mb = compute_metrics(b, eps=eps)
    cmp_ = compare_two(b["r_multiple"].to_numpy(), a["r_multiple"].to_numpy())
    return {"available": True, "split_time": str(b["entry_time"].iloc[0]), "in_sample": ma, "out_of_sample": mb,
            "difference_test": cmp_, "fraction": frac}


def consistency(trades: pd.DataFrame) -> dict:
    t = pd.to_datetime(trades["exit_time"])
    monthly = trades.groupby(t.dt.to_period("M"))["r_multiple"].sum()
    yearly = trades.groupby(t.dt.year)["r_multiple"].agg(["sum", "count", "mean"])
    q = trades.groupby(t.dt.to_period("Q"))["r_multiple"].sum()
    return {
        "months": len(monthly), "positive_months_pct": float(100 * (monthly > 0).mean()) if len(monthly) else None,
        "positive_quarters_pct": float(100 * (q > 0).mean()) if len(q) else None,
        "yearly": [{"year": int(y), "net_r": float(r["sum"]), "trades": int(r["count"]), "expectancy_r": float(r["mean"])} for y, r in yearly.iterrows()],
        "monthly_r_std": float(monthly.std()) if len(monthly) > 1 else None,
    }


def evaluate(trades: pd.DataFrame, metrics: dict, cost_sensitivity: list[dict] | None = None, regimes: dict | None = None,
             audit: dict | None = None, overfit: dict | None = None, eps: float = 0.05, seed: int = 7) -> dict:
    n = len(trades)
    qs: list[dict] = []
    if n == 0:
        return {"classification": "inconclusive", "label": CLASSES["inconclusive"], "questions": [
            {"q": "Is the strategy historically profitable?", "a": "No trades were generated, nothing can be evaluated.", "status": "bad"}],
            "inference": {}, "score_card": {}}
    r = trades["r_multiple"].to_numpy(float)
    inf = summarize_inference(r, eps, seed)
    mt = inf.get("mean_test", {})
    ci_lo, ci_hi = inf["expectancy_ci95_bootstrap"]
    p_pos = mt.get("p_value_positive")
    p_neg = mt.get("p_value_negative")
    oos = oos_split(trades, 0.3, eps)
    cons = consistency(trades)

    # 1 profitability
    prof = metrics.get("net_r", 0) > 0
    qs.append({"id": 1, "q": "Is the strategy historically profitable?",
               "a": f"{'Yes' if prof else 'No'}: net {_fmt(metrics.get('net_r'))}R over {n} trades "
                    f"(net P&L {_fmt(metrics.get('net_profit'), 0)}, profit factor {_fmt(metrics.get('profit_factor'))}). All figures are after modelled costs.",
               "status": "good" if prof else "bad"})
    # 2 expectancy
    qs.append({"id": 2, "q": "What is its expectancy?",
               "a": f"E = {_fmt(metrics.get('expectancy_r'), 3)}R per trade (mean R {_fmt(metrics.get('mean_r'), 3)}). "
                    f"95% bootstrap interval for the mean: [{_fmt(ci_lo, 3)}, {_fmt(ci_hi, 3)}]R. "
                    f"One-sided t-test H0: mean ≤ 0 → p = {_fmt(p_pos, 4)}.",
               "status": "good" if ci_lo > 0 else ("bad" if ci_hi < 0 else "warn")})
    # 3 win rate meaningful
    wr = inf.get("win_rate_test") or {}
    wlo, whi = inf["win_rate_ci95"]
    if wr:
        a3 = (f"Win rate {_fmt(metrics.get('win_rate'), 1)}% (95% Wilson CI {_fmt(wlo, 1)}–{_fmt(whi, 1)}%). With the realised payoff "
              f"ratio the break-even win rate is {_fmt(wr['breakeven_win_rate'], 1)}%; binomial test that the true win rate exceeds it: p = {_fmt(wr['p_value'], 4)}.")
        st3 = "good" if wr["p_value"] < 0.05 else "warn"
    else:
        a3 = f"Win rate {_fmt(metrics.get('win_rate'), 1)}% (CI {_fmt(wlo, 1)}–{_fmt(whi, 1)}%). Not enough wins and losses to test against break-even."
        st3 = "warn"
    qs.append({"id": 3, "q": "Is its win rate statistically meaningful?", "a": a3, "status": st3})
    # 4 sample size
    req = inf.get("required_trades_80pct_power")
    if n < 30:
        a4, st4 = f"No. {n} trades is too few for any reliable inference (≥ 30 is a bare minimum, ≥ 100 preferred).", "bad"
    elif req is None:
        a4, st4 = f"{n} trades. The observed mean is ≤ 0, so no sample size would confirm a positive edge at this effect size.", "warn"
    elif n >= req:
        a4, st4 = f"Yes for the observed effect: {n} trades vs ≈{req} needed for 80% power at α = 5% (one-sided).", "good" if n >= 100 else "warn"
    else:
        a4, st4 = f"Not yet: {n} trades vs ≈{req} needed to detect the observed mean R with 80% power at α = 5%.", "warn"
    qs.append({"id": 4, "q": "Is the sample size sufficient?", "a": a4, "status": st4})
    # 5 drawdown
    mdd = metrics.get("max_drawdown_r") or 0
    ddp = metrics.get("max_drawdown_pct")
    rf = metrics.get("recovery_factor")
    sev = "bad" if (ddp or 0) > 30 or mdd > 20 else ("warn" if (ddp or 0) > 15 or mdd > 10 else "good")
    qs.append({"id": 5, "q": "How severe is the maximum drawdown?",
               "a": f"Max drawdown {_fmt(mdd)}R ({_fmt(ddp, 1, '%')} of equity under the configured sizing), longest drawdown "
                    f"{metrics.get('longest_drawdown_trades', 0)} trades, recovery factor {_fmt(rf)}. Max losing streak {metrics.get('max_consec_losses')}. "
                    "Use the Monte Carlo simulator for the distribution of drawdowns you could plausibly have seen.",
               "status": sev})
    # 6 consistency
    pm = cons.get("positive_months_pct")
    neg_years = [y for y in cons["yearly"] if y["net_r"] < 0]
    qs.append({"id": 6, "q": "How consistent are the results?",
               "a": f"{_fmt(pm, 0, '%')} of {cons['months']} months and {_fmt(cons.get('positive_quarters_pct'), 0, '%')} of quarters were profitable. "
                    f"Losing years: {', '.join(str(y['year']) for y in neg_years) or 'none'}.",
               "status": "good" if (pm or 0) >= 60 and not neg_years else ("warn" if (pm or 0) >= 45 else "bad")})
    # 7 OOS
    if oos["available"]:
        mi, mo = oos["in_sample"], oos["out_of_sample"]
        dt = oos["difference_test"]
        st7 = "good" if (mo.get("mean_r") or 0) > 0 else "bad"
        a7 = (f"Chronological hold-out (last 30% of trades, from {oos['split_time'][:10]}): expectancy {_fmt(mi.get('mean_r'), 3)}R in-sample vs "
              f"{_fmt(mo.get('mean_r'), 3)}R out-of-sample ({mo.get('total_trades')} trades). Welch test of the difference p = {_fmt(dt.get('welch_p'), 3)}. "
              "If parameters were tuned on the whole period this hold-out is NOT truly unseen — use walk-forward optimisation for a clean OOS estimate.")
    else:
        a7, st7 = "Not enough trades for a hold-out split.", "warn"
    qs.append({"id": 7, "q": "How does it perform out of sample?", "a": a7, "status": st7})
    # 8 overfitting
    if overfit:
        pbo = overfit.get("pbo")
        a8 = (f"From the optimisation run: probability of backtest overfitting (CSCV) = {_fmt(pbo, 2) if pbo is not None else 'n/a'}, "
              f"deflated Sharpe probability = {_fmt(overfit.get('dsr'), 2)}, IS→OOS rank correlation = {_fmt(overfit.get('rank_corr'), 2)}.")
        st8 = "bad" if (pbo or 0) > 0.5 else ("warn" if (pbo or 0) > 0.25 else "good")
    else:
        deg = None
        if oos["available"] and (oos["in_sample"].get("mean_r") or 0) > 0:
            deg = (oos["out_of_sample"].get("mean_r") or 0) / oos["in_sample"]["mean_r"]
        a8 = ("No optimisation run is linked to this backtest, so selection bias cannot be measured directly. "
              f"IS→OOS expectancy retention: {_fmt(deg * 100 if deg is not None else None, 0, '%')}. "
              "Every parameter you tried by hand is an additional trial: run the optimiser (PBO / deflated Sharpe) to quantify this.")
        st8 = "warn" if deg is None or deg < 0.5 else "neutral"
    qs.append({"id": 8, "q": "Is there evidence of overfitting?", "a": a8, "status": st8})
    # 9 regimes
    if regimes and regimes.get("dimensions"):
        parts = []
        dep = False
        for dim, d in regimes["dimensions"].items():
            rows = [x for x in d["rows"] if x["group"] != "unknown" and x["trades"] >= 5]
            if len(rows) == 1:
                parts.append(f"{dim}: all qualifying trades fell in {rows[0]['group']} ({_fmt(rows[0]['expectancy_r'], 2)}R, n={rows[0]['trades']}), "
                             "so performance in other conditions is untested")
            elif rows:
                best = max(rows, key=lambda x: x["expectancy_r"])
                worst = min(rows, key=lambda x: x["expectancy_r"])
                parts.append(f"{dim}: best {best['group']} ({_fmt(best['expectancy_r'], 2)}R, n={best['trades']}), worst {worst['group']} ({_fmt(worst['expectancy_r'], 2)}R, n={worst['trades']})")
                if d.get("test") and d["test"]["p_value"] < 0.05:
                    dep = True
        a9 = "; ".join(parts) + (". Performance differs significantly between regimes (Kruskal-Wallis p < 0.05): the edge may be regime-dependent." if dep else ". No statistically significant regime dependence detected.")
        st9 = "warn" if dep else "good"
    else:
        a9, st9 = "Regime analysis unavailable.", "neutral"
    qs.append({"id": 9, "q": "How does it perform under different market regimes?", "a": a9, "status": st9})
    # 10 costs
    if cost_sensitivity:
        cs = {round(x["multiplier"], 2): x for x in cost_sensitivity}
        e1 = cs.get(1.0, {}).get("expectancy_r")
        e2 = cs.get(2.0, {}).get("expectancy_r")
        e0 = cs.get(0.0, {}).get("expectancy_r")
        be_mult = None
        xs = sorted(cs)
        for a_, b_ in zip(xs, xs[1:]):
            ea, eb = cs[a_]["expectancy_r"], cs[b_]["expectancy_r"]
            if ea is not None and eb is not None and ea > 0 >= eb:
                be_mult = a_ + (b_ - a_) * ea / (ea - eb)
        a10 = (f"Expectancy with zero costs {_fmt(e0, 3)}R, with modelled costs {_fmt(e1, 3)}R, with 2× costs {_fmt(e2, 3)}R. "
               + (f"The edge disappears at ≈{be_mult:.1f}× the modelled costs." if be_mult else ""))
        st10 = "good" if (e2 or -1) > 0 else ("warn" if (e1 or -1) > 0 else "bad")
    else:
        a10, st10 = "Cost sensitivity not computed.", "neutral"
    qs.append({"id": 10, "q": "How sensitive is it to transaction costs?", "a": a10, "status": st10})

    # classification
    psr = inf.get("psr")
    audit_ok = audit is None or audit.get("passed", True)
    oos_ok = oos["available"] and (oos["out_of_sample"].get("mean_r") or 0) > 0
    cost_ok = not cost_sensitivity or (({round(x["multiplier"], 2): x for x in cost_sensitivity}.get(2.0, {}).get("expectancy_r") or -1) > 0)
    reasons = []
    if (ci_hi < 0) or (p_neg is not None and p_neg < 0.05 and r.mean() < 0):
        cls = "negative"
        reasons.append("mean R is significantly below zero")
    elif n >= 100 and p_pos is not None and p_pos < 0.01 and ci_lo > 0 and oos_ok and cost_ok and audit_ok and (psr or 0) > 0.95 and not (overfit and (overfit.get("pbo") or 0) > 0.5):
        cls = "strong"
        reasons += ["≥100 trades", "p < 0.01", "bootstrap CI above zero", "positive hold-out", "survives 2× costs", "look-ahead audit passed"]
    elif r.mean() > 0 and p_pos is not None and p_pos < 0.10:
        cls = "promising"
        if n < 100:
            reasons.append("fewer than 100 trades")
        if p_pos >= 0.01:
            reasons.append(f"p = {p_pos:.3f} (not < 0.01)")
        if ci_lo <= 0:
            reasons.append("bootstrap CI includes zero")
        if not oos_ok:
            reasons.append("hold-out not positive")
        if not cost_ok:
            reasons.append("does not survive 2× costs")
        if not audit_ok:
            reasons.append("look-ahead audit FAILED")
    else:
        cls = "inconclusive"
        reasons.append("the data cannot distinguish the expectancy from zero" if r.mean() > 0 else "mean R ≤ 0 but not significantly negative")
    if not audit_ok and cls == "strong":
        cls = "promising"
    a11 = (f"{CLASSES[cls]}. Basis: {', '.join(reasons)}. Probabilistic Sharpe (P[true per-trade Sharpe > 0]) = {_fmt(psr, 3)}. "
           "This is a statement about the historical sample only; it is not a forecast of future profitability.")
    qs.append({"id": 11, "q": "Does the strategy have a statistically defensible edge?", "a": a11,
               "status": {"strong": "good", "promising": "warn", "inconclusive": "neutral", "negative": "bad"}[cls]})
    if audit is not None and not audit.get("passed", True):
        qs.append({"id": 12, "q": "Look-ahead audit", "a": f"FAILED: {len(audit['mismatches'])} values changed when future bars were removed. Results are not valid.", "status": "bad"})
    return {"classification": cls, "label": CLASSES[cls], "reasons": reasons, "questions": qs, "inference": inf,
            "oos": oos, "consistency": cons}
