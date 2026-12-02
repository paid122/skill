"""Market regime classification (descriptive, causal) and per-regime performance.

Each bar is labelled with information available at its close; a trade is
attributed to the regime of its SIGNAL bar. Regime labels describe the past —
they are not forecasts of future regimes.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats

from ..strategy import indicators as ind
from .metrics import group_metrics

DEFAULTS = {"adx_period": 14, "adx_trend": 25.0, "adx_range": 20.0, "vol_atr_period": 14, "vol_lookback": 250,
            "vol_high": 70.0, "vol_low": 30.0, "ma_period": 200, "slope_bars": 20}


def classify_bars(df: pd.DataFrame, cfg: dict | None = None) -> pd.DataFrame:
    c = DEFAULTS | (cfg or {})
    adx = ind.compute("ADX", df, {"period": c["adx_period"]})["adx"]
    vp = ind.compute("VOL_PCTL", df, {"atr_period": c["vol_atr_period"], "lookback": c["vol_lookback"]})["value"]
    ma = df.close.rolling(int(c["ma_period"]), min_periods=int(c["ma_period"])).mean()
    slope = ma - ma.shift(int(c["slope_bars"]))
    trend = np.where(adx >= c["adx_trend"], "trending", np.where(adx <= c["adx_range"], "ranging", "transitional"))
    trend = np.where(np.isnan(adx), "unknown", trend)
    vol = np.where(vp >= c["vol_high"], "high_vol", np.where(vp <= c["vol_low"], "low_vol", "normal_vol"))
    vol = np.where(np.isnan(vp), "unknown", vol)
    cl = df.close.to_numpy()
    bull = (cl > ma.to_numpy()) & (slope.to_numpy() > 0)
    bear = (cl < ma.to_numpy()) & (slope.to_numpy() < 0)
    direction = np.where(bull, "bullish", np.where(bear, "bearish", "neutral"))
    direction = np.where(ma.isna().to_numpy() | slope.isna().to_numpy(), "unknown", direction)
    return pd.DataFrame({"trend": trend, "volatility": vol, "direction": direction, "adx": adx, "vol_pctl": vp}, index=df.index)


def regime_analysis(df: pd.DataFrame, trades: pd.DataFrame, cfg: dict | None = None, be_eps: float = 0.05) -> dict:
    lab = classify_bars(df, cfg)
    out = {"config": DEFAULTS | (cfg or {}), "dimensions": {}}
    if trades.empty:
        return out
    sig_idx = df.index.get_indexer(pd.to_datetime(trades["signal_time"]))
    for dim in ["trend", "volatility", "direction"]:
        lbl = pd.Series(lab[dim].to_numpy()[sig_idx], index=trades.index)
        rows = group_metrics(trades, lbl, be_eps)
        share = lab[dim].value_counts(normalize=True)
        for row in rows:
            row["bar_share_pct"] = float(100 * share.get(row["group"], 0.0))
        groups = [trades.loc[lbl == g, "r_multiple"].to_numpy() for g in lbl.unique() if g != "unknown"]
        groups = [g for g in groups if len(g) >= 5]
        test = None
        if len(groups) >= 2:
            try:
                h = stats.kruskal(*groups)
                test = {"kruskal_h": float(h.statistic), "p_value": float(h.pvalue)}
            except ValueError:
                test = None
        out["dimensions"][dim] = {"rows": rows, "test": test}
    # combined trend x volatility matrix
    t = lab["trend"].to_numpy()[sig_idx]
    v = lab["volatility"].to_numpy()[sig_idx]
    m = trades.assign(_t=t, _v=v).groupby(["_t", "_v"])["r_multiple"].agg(["mean", "count"]).reset_index()
    out["matrix"] = [{"trend": a, "volatility": b, "expectancy_r": float(mn), "trades": int(cn)} for a, b, mn, cn in m.itertuples(index=False)]
    step = max(1, len(lab) // 1500)
    out["timeline"] = {"time": [str(x) for x in lab.index[::step]], "trend": lab["trend"].iloc[::step].tolist(),
                       "volatility": lab["volatility"].iloc[::step].tolist(), "direction": lab["direction"].iloc[::step].tolist(),
                       "close": df.close.iloc[::step].tolist()}
    return out


def attach_regimes(df: pd.DataFrame, trades: pd.DataFrame, cfg: dict | None = None) -> pd.DataFrame:
    if trades.empty:
        return trades
    lab = classify_bars(df, cfg)
    sig_idx = df.index.get_indexer(pd.to_datetime(trades["signal_time"]))
    return trades.assign(regime_trend=lab["trend"].to_numpy()[sig_idx], regime_vol=lab["volatility"].to_numpy()[sig_idx],
                         regime_dir=lab["direction"].to_numpy()[sig_idx], vol_pctl=lab["vol_pctl"].to_numpy()[sig_idx])
