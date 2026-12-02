"""Causal indicator and price-action library.

Every function receives an OHLCV DataFrame and returns ``dict[str, np.ndarray]``
of equal length. RULE: the value at index i may only depend on bars 0..i
(information available at the CLOSE of bar i). Concepts that need right-hand
confirmation (swing pivots, order blocks...) are emitted on the bar where they
become knowable, never on the pivot bar itself. ``tests/test_lookahead.py``
verifies this for every registered indicator by truncating the data.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

import numpy as np
import pandas as pd

Arr = np.ndarray


@dataclass
class Param:
    name: str
    default: float | int | str
    kind: str = "int"  # int | float | str | choice
    choices: list[str] | None = None
    min: float | None = None
    max: float | None = None


@dataclass
class IndicatorDef:
    type: str
    label: str
    category: str
    description: str
    params: list[Param]
    outputs: list[str]
    fn: Callable[..., dict[str, Arr]]
    overlay: bool = False  # plotted on the price pane
    boolean_outputs: list[str] = field(default_factory=list)


REGISTRY: dict[str, IndicatorDef] = {}


def register(type_, label, category, description, params, outputs, overlay=False, boolean_outputs=None):
    def deco(fn):
        REGISTRY[type_] = IndicatorDef(type_, label, category, description, params, outputs, fn, overlay, boolean_outputs or [])
        return fn
    return deco


SOURCES = ["close", "open", "high", "low", "hl2", "hlc3", "ohlc4", "volume"]


def src(df: pd.DataFrame, name: str) -> pd.Series:
    if name in df.columns:
        return df[name]
    if name == "hl2":
        return (df.high + df.low) / 2
    if name == "hlc3":
        return (df.high + df.low + df.close) / 3
    if name == "ohlc4":
        return (df.open + df.high + df.low + df.close) / 4
    raise KeyError(f"Unknown source {name}")


def _f(x) -> Arr:
    return np.asarray(x, dtype=float)


def _b(x) -> Arr:
    return np.asarray(x, dtype=bool).astype(float)


def rma(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(alpha=1.0 / n, adjust=False, min_periods=n).mean()


def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False, min_periods=n).mean()


def true_range(df: pd.DataFrame) -> pd.Series:
    pc = df.close.shift(1)
    return pd.concat([df.high - df.low, (df.high - pc).abs(), (df.low - pc).abs()], axis=1).max(axis=1)


P = Param
SRC = P("source", "close", "choice", SOURCES)

# ============================================================== Moving averages
@register("SMA", "Simple Moving Average", "Trend", "Arithmetic mean of the last N values.", [P("period", 20, min=1), SRC], ["value"], overlay=True)
def _sma(df, period=20, source="close"):
    return {"value": _f(src(df, source).rolling(int(period), min_periods=int(period)).mean())}


@register("EMA", "Exponential Moving Average", "Trend", "EMA with alpha = 2/(N+1).", [P("period", 20, min=1), SRC], ["value"], overlay=True)
def _ema(df, period=20, source="close"):
    return {"value": _f(ema(src(df, source), int(period)))}


@register("WMA", "Weighted Moving Average", "Trend", "Linearly weighted mean of the last N values.", [P("period", 20, min=1), SRC], ["value"], overlay=True)
def _wma(df, period=20, source="close"):
    n = int(period)
    w = np.arange(1, n + 1, dtype=float)
    return {"value": _f(src(df, source).rolling(n, min_periods=n).apply(lambda x: np.dot(x, w) / w.sum(), raw=True))}


@register("VWAP", "Session VWAP", "Volume", "Volume-weighted average price, reset each UTC day (or anchored session start hour).",
          [P("reset_hour_utc", 0, min=0, max=23), P("band_mult", 1.0, "float")], ["value", "upper", "lower"], overlay=True)
def _vwap(df, reset_hour_utc=0, band_mult=1.0):
    tp = (df.high + df.low + df.close) / 3
    v = df.volume.where(df.volume > 0, 1.0)  # if no volume, degrade to TWAP rather than divide by zero
    session = (df.index - pd.Timedelta(hours=int(reset_hour_utc))).floor("1D")
    g = pd.Series(session, index=df.index)
    cpv = (tp * v).groupby(g.values).cumsum()
    cv = v.groupby(g.values).cumsum()
    vw = cpv / cv
    var = ((tp ** 2) * v).groupby(g.values).cumsum() / cv - vw ** 2
    sd = np.sqrt(var.clip(lower=0))
    return {"value": _f(vw), "upper": _f(vw + band_mult * sd), "lower": _f(vw - band_mult * sd)}


# ============================================================== Momentum
@register("RSI", "Relative Strength Index", "Momentum", "Wilder RSI: 100 - 100/(1+RS), RS = RMA(gains)/RMA(losses).", [P("period", 14, min=2), SRC], ["value"])
def _rsi(df, period=14, source="close"):
    d = src(df, source).diff()
    up = rma(d.clip(lower=0), int(period))
    dn = rma((-d).clip(lower=0), int(period))
    rs = up / dn.replace(0, np.nan)
    r = 100 - 100 / (1 + rs)
    r = r.where(dn != 0, 100.0).where(up.notna())
    return {"value": _f(r)}


@register("MACD", "MACD", "Momentum", "MACD = EMA(fast) - EMA(slow); signal = EMA(MACD, signal); hist = MACD - signal.",
          [P("fast", 12, min=1), P("slow", 26, min=2), P("signal", 9, min=1), SRC], ["macd", "signal", "hist"])
def _macd(df, fast=12, slow=26, signal=9, source="close"):
    s = src(df, source)
    m = ema(s, int(fast)) - ema(s, int(slow))
    sig = m.ewm(span=int(signal), adjust=False, min_periods=int(signal)).mean()
    return {"macd": _f(m), "signal": _f(sig), "hist": _f(m - sig)}


@register("STOCH", "Stochastic Oscillator", "Momentum", "%K = 100*(C-LL)/(HH-LL) smoothed; %D = SMA(%K).",
          [P("k", 14, min=1), P("smooth", 3, min=1), P("d", 3, min=1)], ["k", "d"])
def _stoch(df, k=14, smooth=3, d=3):
    ll = df.low.rolling(int(k), min_periods=int(k)).min()
    hh = df.high.rolling(int(k), min_periods=int(k)).max()
    raw = 100 * (df.close - ll) / (hh - ll).replace(0, np.nan)
    kk = raw.rolling(int(smooth), min_periods=int(smooth)).mean()
    dd = kk.rolling(int(d), min_periods=int(d)).mean()
    return {"k": _f(kk), "d": _f(dd)}


@register("CCI", "Commodity Channel Index", "Momentum", "(TP - SMA(TP)) / (0.015 * mean abs deviation).", [P("period", 20, min=2)], ["value"])
def _cci(df, period=20):
    n = int(period)
    tp = (df.high + df.low + df.close) / 3
    sma = tp.rolling(n, min_periods=n).mean()
    mad = tp.rolling(n, min_periods=n).apply(lambda x: np.mean(np.abs(x - x.mean())), raw=True)
    return {"value": _f((tp - sma) / (0.015 * mad.replace(0, np.nan)))}


@register("ROC", "Rate of Change", "Momentum", "100 * (x / x[n] - 1).", [P("period", 10, min=1), SRC], ["value"])
def _roc(df, period=10, source="close"):
    s = src(df, source)
    return {"value": _f(100 * (s / s.shift(int(period)) - 1))}


@register("WILLR", "Williams %R", "Momentum", "-100 * (HH - C) / (HH - LL).", [P("period", 14, min=1)], ["value"])
def _willr(df, period=14):
    n = int(period)
    hh = df.high.rolling(n, min_periods=n).max()
    ll = df.low.rolling(n, min_periods=n).min()
    return {"value": _f(-100 * (hh - df.close) / (hh - ll).replace(0, np.nan))}


# ============================================================== Volatility
@register("ATR", "Average True Range", "Volatility", "Wilder RMA of true range.", [P("period", 14, min=1)], ["value"])
def _atr(df, period=14):
    return {"value": _f(rma(true_range(df), int(period)))}


@register("NATR", "Normalized ATR %", "Volatility", "100 * ATR / close.", [P("period", 14, min=1)], ["value"])
def _natr(df, period=14):
    return {"value": _f(100 * rma(true_range(df), int(period)) / df.close)}


@register("BBANDS", "Bollinger Bands", "Volatility", "SMA ± k·σ (population σ). %B and bandwidth included.",
          [P("period", 20, min=2), P("std", 2.0, "float"), SRC], ["upper", "middle", "lower", "pctb", "width"], overlay=True)
def _bb(df, period=20, std=2.0, source="close"):
    s = src(df, source)
    n = int(period)
    m = s.rolling(n, min_periods=n).mean()
    sd = s.rolling(n, min_periods=n).std(ddof=0)
    up, lo = m + std * sd, m - std * sd
    return {"upper": _f(up), "middle": _f(m), "lower": _f(lo), "pctb": _f((s - lo) / (up - lo).replace(0, np.nan)), "width": _f((up - lo) / m)}


@register("KELTNER", "Keltner Channels", "Volatility", "EMA ± mult·ATR.", [P("period", 20, min=1), P("mult", 2.0, "float"), P("atr_period", 10, min=1)],
          ["upper", "middle", "lower"], overlay=True)
def _kelt(df, period=20, mult=2.0, atr_period=10):
    m = ema(df.close, int(period))
    a = rma(true_range(df), int(atr_period))
    return {"upper": _f(m + mult * a), "middle": _f(m), "lower": _f(m - mult * a)}


@register("DONCHIAN", "Donchian Channel", "Volatility", "Highest high / lowest low of the last N bars (including current).",
          [P("period", 20, min=1)], ["upper", "lower", "middle"], overlay=True)
def _don(df, period=20):
    n = int(period)
    up = df.high.rolling(n, min_periods=n).max()
    lo = df.low.rolling(n, min_periods=n).min()
    return {"upper": _f(up), "lower": _f(lo), "middle": _f((up + lo) / 2)}


@register("STDEV", "Standard Deviation", "Volatility", "Rolling sample standard deviation.", [P("period", 20, min=2), SRC], ["value"])
def _std(df, period=20, source="close"):
    n = int(period)
    return {"value": _f(src(df, source).rolling(n, min_periods=n).std())}


@register("HV", "Historical Volatility", "Volatility", "Rolling σ of log returns (per bar, %).", [P("period", 20, min=2)], ["value"])
def _hv(df, period=20):
    n = int(period)
    r = np.log(df.close).diff()
    return {"value": _f(100 * r.rolling(n, min_periods=n).std())}


@register("VOL_PCTL", "Volatility Percentile", "Volatility", "Percentile rank of ATR% within the trailing lookback window (0-100).",
          [P("atr_period", 14, min=1), P("lookback", 250, min=20)], ["value"])
def _volp(df, atr_period=14, lookback=250):
    natr = rma(true_range(df), int(atr_period)) / df.close
    n = int(lookback)
    r = natr.rolling(n, min_periods=max(20, n // 4)).apply(lambda x: 100.0 * (x[:-1] < x[-1]).mean() if len(x) > 1 else np.nan, raw=True)
    return {"value": _f(r)}


# ============================================================== Trend strength
@register("ADX", "Average Directional Index", "Trend", "Wilder ADX with +DI / -DI.", [P("period", 14, min=2)], ["adx", "plus_di", "minus_di"])
def _adx(df, period=14):
    n = int(period)
    up = df.high.diff()
    dn = -df.low.diff()
    pdm = pd.Series(np.where((up > dn) & (up > 0), up, 0.0), index=df.index)
    mdm = pd.Series(np.where((dn > up) & (dn > 0), dn, 0.0), index=df.index)
    tr = rma(true_range(df), n)
    pdi = 100 * rma(pdm, n) / tr
    mdi = 100 * rma(mdm, n) / tr
    dx = 100 * (pdi - mdi).abs() / (pdi + mdi).replace(0, np.nan)
    adx = rma(dx, n)
    return {"adx": _f(adx), "plus_di": _f(pdi), "minus_di": _f(mdi)}


@register("ER", "Kaufman Efficiency Ratio", "Trend", "|net change| / sum |bar changes| over N bars (1 = straight trend, 0 = noise).",
          [P("period", 20, min=2)], ["value"])
def _er(df, period=20):
    n = int(period)
    ch = (df.close - df.close.shift(n)).abs()
    vol = df.close.diff().abs().rolling(n, min_periods=n).sum()
    return {"value": _f(ch / vol.replace(0, np.nan))}


@register("SLOPE", "Linear Regression Slope", "Trend", "OLS slope of source over N bars, in % of price per bar.", [P("period", 20, min=2), SRC], ["value"])
def _slope(df, period=20, source="close"):
    n = int(period)
    x = np.arange(n, dtype=float)
    x -= x.mean()
    den = (x ** 2).sum()
    s = src(df, source)
    sl = s.rolling(n, min_periods=n).apply(lambda y: np.dot(x, y - y.mean()) / den, raw=True)
    return {"value": _f(100 * sl / s)}


# ============================================================== Volume
@register("VOLUME_SMA", "Volume Average", "Volume", "SMA of volume; ratio = volume / average.", [P("period", 20, min=1)], ["value", "ratio"])
def _vsma(df, period=20):
    n = int(period)
    m = df.volume.rolling(n, min_periods=n).mean()
    return {"value": _f(m), "ratio": _f(df.volume / m.replace(0, np.nan))}


@register("ORDERFLOW", "Order Flow (delta / CVD)", "Volume",
          "Aggressive buy vs sell volume per candle. REAL when the data has taker-buy volume (Binance, or a CSV 'buy_volume' column); "
          "otherwise ESTIMATED from where the close sits in the candle's range (output 'real' = 0). "
          "delta = buy − sell; delta_ratio = delta / volume (−1…+1); cvd = cumulative delta reset each UTC day; delta_sum = delta over the last N bars. "
          "bull_div: price makes a lower low than the prior N bars but cumulative delta is higher than at that earlier low (sellers failing). "
          "bull_absorb: candle sweeps the prior N-bar low yet closes with positive delta. aggressive_buy: delta_ratio ≥ threshold on above-average volume.",
          [P("lookback", 20, min=2), P("ratio_threshold", 0.2, "float"), P("volume_mult", 1.5, "float"), P("reset_hour_utc", 0, min=0, max=23)],
          ["buy_volume", "sell_volume", "delta", "delta_ratio", "cvd", "delta_sum", "bull_div", "bear_div", "bull_absorb", "bear_absorb",
           "aggressive_buy", "aggressive_sell", "real"],
          boolean_outputs=["bull_div", "bear_div", "bull_absorb", "bear_absorb", "aggressive_buy", "aggressive_sell", "real"])
def _orderflow(df, lookback=20, ratio_threshold=0.2, volume_mult=1.5, reset_hour_utc=0):
    n = int(lookback)
    vol = df.volume.astype(float)
    real = "buy_volume" in df.columns and float(df["buy_volume"].sum()) > 0
    if real:
        buy = df["buy_volume"].astype(float).clip(lower=0).combine(vol, min)
    else:
        rng = (df.high - df.low).replace(0, np.nan)
        clv = ((df.close - df.low) / rng).fillna(0.5)
        buy = vol * clv
    sell = vol - buy
    delta = buy - sell
    ratio = (delta / vol.replace(0, np.nan)).fillna(0.0)
    session = (df.index - pd.Timedelta(hours=int(reset_hour_utc))).floor("1D")
    cvd = delta.groupby(session.values).cumsum()
    dsum = delta.rolling(n, min_periods=n).sum()
    cd = delta.cumsum().to_numpy()
    lo, hi = df.low.to_numpy(), df.high.to_numpy()
    m = len(df)
    bull_div = np.zeros(m)
    bear_div = np.zeros(m)
    if m > n:
        from numpy.lib.stride_tricks import sliding_window_view
        wl = sliding_window_view(lo[:-1], n)  # window ending at i-1 for i = n..m-1
        wh = sliding_window_view(hi[:-1], n)
        jl = np.argmin(wl, axis=1) + np.arange(len(wl))
        jh = np.argmax(wh, axis=1) + np.arange(len(wh))
        i = np.arange(n, m)
        bull_div[n:] = (lo[i] < lo[jl]) & (cd[i] > cd[jl])
        bear_div[n:] = (hi[i] > hi[jh]) & (cd[i] < cd[jh])
    prior_low = df.low.shift(1).rolling(n, min_periods=n).min()
    prior_high = df.high.shift(1).rolling(n, min_periods=n).max()
    big = vol > volume_mult * vol.rolling(n, min_periods=n).mean()
    return {"buy_volume": _f(buy), "sell_volume": _f(sell), "delta": _f(delta), "delta_ratio": _f(ratio), "cvd": _f(cvd),
            "delta_sum": _f(dsum), "bull_div": bull_div, "bear_div": bear_div,
            "bull_absorb": _b((df.low < prior_low) & (delta > 0)), "bear_absorb": _b((df.high > prior_high) & (delta < 0)),
            "aggressive_buy": _b((ratio >= ratio_threshold) & big), "aggressive_sell": _b((ratio <= -ratio_threshold) & big),
            "real": np.full(m, 1.0 if real else 0.0)}


@register("OBV", "On-Balance Volume", "Volume", "Cumulative signed volume.", [], ["value"])
def _obv(df):
    return {"value": _f((np.sign(df.close.diff().fillna(0)) * df.volume).cumsum())}


@register("MFI", "Money Flow Index", "Volume", "Volume-weighted RSI of typical price.", [P("period", 14, min=2)], ["value"])
def _mfi(df, period=14):
    n = int(period)
    tp = (df.high + df.low + df.close) / 3
    mf = tp * df.volume
    pos = mf.where(tp.diff() > 0, 0.0).rolling(n, min_periods=n).sum()
    neg = mf.where(tp.diff() < 0, 0.0).rolling(n, min_periods=n).sum()
    return {"value": _f(100 - 100 / (1 + pos / neg.replace(0, np.nan)))}


@register("VOL_ZSCORE", "Volume Z-Score", "Volume", "(volume - mean) / σ over N bars.", [P("period", 20, min=2)], ["value"])
def _vz(df, period=20):
    n = int(period)
    m = df.volume.rolling(n, min_periods=n).mean()
    s = df.volume.rolling(n, min_periods=n).std()
    return {"value": _f((df.volume - m) / s.replace(0, np.nan))}


# ============================================================== Statistics
@register("ZSCORE", "Price Z-Score", "Statistics", "(x - SMA) / σ over N bars. Mean-reversion building block.", [P("period", 20, min=2), SRC], ["value"])
def _z(df, period=20, source="close"):
    n = int(period)
    s = src(df, source)
    return {"value": _f((s - s.rolling(n, min_periods=n).mean()) / s.rolling(n, min_periods=n).std().replace(0, np.nan))}


@register("HIGHEST", "Highest", "Statistics", "Highest value of source over the N bars BEFORE the current bar (excludes current).",
          [P("period", 20, min=1), P("source", "high", "choice", SOURCES)], ["value"], overlay=True)
def _hh(df, period=20, source="high"):
    n = int(period)
    return {"value": _f(src(df, source).shift(1).rolling(n, min_periods=n).max())}


@register("LOWEST", "Lowest", "Statistics", "Lowest value of source over the N bars BEFORE the current bar (excludes current).",
          [P("period", 20, min=1), P("source", "low", "choice", SOURCES)], ["value"], overlay=True)
def _ll(df, period=20, source="low"):
    n = int(period)
    return {"value": _f(src(df, source).shift(1).rolling(n, min_periods=n).min())}


# ============================================================== Price action
def _pivots(high: Arr, low: Arr, left: int, right: int):
    """Return arrays (sh_conf, sl_conf) holding the pivot price at the CONFIRMATION
    bar (pivot index + right) and NaN elsewhere, plus pivot indices."""
    n = len(high)
    sh = np.full(n, np.nan)
    sl = np.full(n, np.nan)
    sh_idx = np.full(n, -1)
    sl_idx = np.full(n, -1)
    for p in range(left, n - right):
        c = p + right
        h = high[p]
        if h > high[p - left:p].max(initial=-np.inf) and h >= high[p + 1:c + 1].max(initial=-np.inf):
            sh[c] = h
            sh_idx[c] = p
        lw = low[p]
        if lw < low[p - left:p].min(initial=np.inf) and lw <= low[p + 1:c + 1].min(initial=np.inf):
            sl[c] = lw
            sl_idx[c] = p
    return sh, sl, sh_idx, sl_idx


SWING = [P("left", 3, min=1), P("right", 3, min=1)]


@register("SWINGS", "Swing Highs / Lows", "Price Action",
          "Fractal pivots. A pivot is only known `right` bars after it forms, so levels update on the confirmation bar (no repainting).",
          SWING, ["last_high", "last_low", "new_high", "new_low", "prev_high", "prev_low"], overlay=True, boolean_outputs=["new_high", "new_low"])
def _swings(df, left=3, right=3):
    sh, sl, _, _ = _pivots(df.high.to_numpy(), df.low.to_numpy(), int(left), int(right))
    lh = pd.Series(sh).ffill()
    ll = pd.Series(sl).ffill()
    # previous swing (the one before the current last one)
    ph = pd.Series(np.where(~np.isnan(sh), lh.shift(1), np.nan)).ffill()
    pl = pd.Series(np.where(~np.isnan(sl), ll.shift(1), np.nan)).ffill()
    return {"last_high": _f(lh), "last_low": _f(ll), "new_high": _b(~np.isnan(sh)), "new_low": _b(~np.isnan(sl)),
            "prev_high": _f(ph), "prev_low": _f(pl)}


@register("SR", "Support / Resistance", "Price Action",
          "Nearest confirmed swing level above (resistance) and below (support) the close, from the last `lookback` confirmed pivots.",
          SWING + [P("lookback", 10, min=1)], ["resistance", "support", "dist_res_atr", "dist_sup_atr"], overlay=True)
def _sr(df, left=3, right=3, lookback=10):
    sh, sl, _, _ = _pivots(df.high.to_numpy(), df.low.to_numpy(), int(left), int(right))
    close = df.close.to_numpy()
    atr = _f(rma(true_range(df), 14))
    levels: list[float] = []
    n = len(df)
    res = np.full(n, np.nan)
    sup = np.full(n, np.nan)
    k = int(lookback)
    for i in range(n):
        if not np.isnan(sh[i]):
            levels.append(sh[i])
        if not np.isnan(sl[i]):
            levels.append(sl[i])
        if len(levels) > 2 * k:
            levels = levels[-2 * k:]
        if levels:
            arr = np.array(levels)
            above = arr[arr > close[i]]
            below = arr[arr <= close[i]]
            if above.size:
                res[i] = above.min()
            if below.size:
                sup[i] = below.max()
    return {"resistance": res, "support": sup, "dist_res_atr": (res - close) / atr, "dist_sup_atr": (close - sup) / atr}


@register("BREAKOUT", "Range Breakout", "Price Action",
          "up = close breaks above the highest high of the prior N bars; down = close breaks below the lowest low.",
          [P("period", 20, min=1)], ["up", "down", "range_high", "range_low"], overlay=False, boolean_outputs=["up", "down"])
def _brk(df, period=20):
    n = int(period)
    hh = df.high.shift(1).rolling(n, min_periods=n).max()
    ll = df.low.shift(1).rolling(n, min_periods=n).min()
    return {"up": _b(df.close > hh), "down": _b(df.close < ll), "range_high": _f(hh), "range_low": _f(ll)}


@register("PULLBACK", "Trend Pullback", "Price Action",
          "Trend defined by fast EMA vs slow EMA. long = uptrend and low touches fast EMA then close back above it; short mirrored.",
          [P("fast", 20, min=1), P("slow", 50, min=2)], ["long", "short"], boolean_outputs=["long", "short"])
def _pb(df, fast=20, slow=50):
    f = ema(df.close, int(fast))
    s = ema(df.close, int(slow))
    up = (f > s) & (df.low <= f) & (df.close > f)
    dn = (f < s) & (df.high >= f) & (df.close < f)
    return {"long": _b(up), "short": _b(dn)}


@register("EQUAL_LEVELS", "Equal Highs / Lows", "Price Action",
          "Two consecutive confirmed swing highs (lows) within tolerance × ATR: a resting liquidity pool.",
          SWING + [P("tolerance_atr", 0.1, "float")], ["equal_highs", "equal_lows", "eqh_level", "eql_level"], overlay=False,
          boolean_outputs=["equal_highs", "equal_lows"])
def _eq(df, left=3, right=3, tolerance_atr=0.1):
    sh, sl, _, _ = _pivots(df.high.to_numpy(), df.low.to_numpy(), int(left), int(right))
    atr = _f(rma(true_range(df), 14))
    n = len(df)
    eqh = np.zeros(n)
    eql = np.zeros(n)
    eqh_lvl = np.full(n, np.nan)
    eql_lvl = np.full(n, np.nan)
    last_h = last_l = np.nan
    cur_h = cur_l = np.nan
    for i in range(n):
        if not np.isnan(sh[i]):
            if not np.isnan(last_h) and not np.isnan(atr[i]) and abs(sh[i] - last_h) <= tolerance_atr * atr[i]:
                eqh[i] = 1
                cur_h = max(sh[i], last_h)
            last_h = sh[i]
        if not np.isnan(sl[i]):
            if not np.isnan(last_l) and not np.isnan(atr[i]) and abs(sl[i] - last_l) <= tolerance_atr * atr[i]:
                eql[i] = 1
                cur_l = min(sl[i], last_l)
            last_l = sl[i]
        if not np.isnan(cur_h) and df.high.iat[i] > cur_h and eqh[i] == 0:
            cur_h = np.nan  # pool taken
        if not np.isnan(cur_l) and df.low.iat[i] < cur_l and eql[i] == 0:
            cur_l = np.nan
        eqh_lvl[i] = cur_h
        eql_lvl[i] = cur_l
    return {"equal_highs": eqh, "equal_lows": eql, "eqh_level": eqh_lvl, "eql_level": eql_lvl}


@register("LIQ_SWEEP", "Liquidity Sweep", "Price Action",
          "bull = wick trades below the last confirmed swing low and the bar closes back above it (stop run). bear mirrored.",
          SWING, ["bull", "bear", "swept_level"], boolean_outputs=["bull", "bear"])
def _sweep(df, left=3, right=3):
    sh, sl, _, _ = _pivots(df.high.to_numpy(), df.low.to_numpy(), int(left), int(right))
    lh = pd.Series(sh).ffill().shift(1).to_numpy()  # level known BEFORE this bar
    ll = pd.Series(sl).ffill().shift(1).to_numpy()
    h, l, c = df.high.to_numpy(), df.low.to_numpy(), df.close.to_numpy()
    bull = (l < ll) & (c > ll)
    bear = (h > lh) & (c < lh)
    lvl = np.where(bull, ll, np.where(bear, lh, np.nan))
    return {"bull": _b(bull), "bear": _b(bear), "swept_level": lvl}


def _structure(df, left, right):
    sh, sl, sh_idx, sl_idx = _pivots(df.high.to_numpy(), df.low.to_numpy(), int(left), int(right))
    c = df.close.to_numpy()
    n = len(c)
    trend = np.zeros(n)
    bos_up = np.zeros(n)
    bos_dn = np.zeros(n)
    choch_up = np.zeros(n)
    choch_dn = np.zeros(n)
    hi_lvl = lo_lvl = np.nan
    hi_broken = lo_broken = True
    t = 0
    for i in range(n):
        if not np.isnan(sh[i]):
            hi_lvl, hi_broken = sh[i], False
        if not np.isnan(sl[i]):
            lo_lvl, lo_broken = sl[i], False
        if not hi_broken and c[i] > hi_lvl:
            hi_broken = True
            if t == -1:
                choch_up[i] = 1
            else:
                bos_up[i] = 1
            t = 1
        if not lo_broken and c[i] < lo_lvl:
            lo_broken = True
            if t == 1:
                choch_dn[i] = 1
            else:
                bos_dn[i] = 1
            t = -1
        trend[i] = t
    return trend, bos_up, bos_dn, choch_up, choch_dn


@register("STRUCTURE", "Market Structure (BOS / CHoCH)", "Price Action",
          "Close beyond the last confirmed swing = break of structure. A break against the prevailing trend = change of character. trend: +1 / -1 / 0.",
          SWING, ["trend", "bos_up", "bos_down", "choch_up", "choch_down"], boolean_outputs=["bos_up", "bos_down", "choch_up", "choch_down"])
def _struct(df, left=3, right=3):
    t, bu, bd, cu, cd = _structure(df, left, right)
    return {"trend": t, "bos_up": bu, "bos_down": bd, "choch_up": cu, "choch_down": cd}


@register("FVG", "Fair Value Gap", "Price Action",
          "Bullish FVG at bar i: low[i] > high[i-2] (3-candle imbalance), known at close of i. Tracks the most recent unfilled gap; "
          "in_bull = price trades back into an active bullish gap.",
          [P("min_size_atr", 0.0, "float"), P("max_age", 50, min=1)],
          ["bull_new", "bear_new", "bull_top", "bull_bottom", "bear_top", "bear_bottom", "in_bull", "in_bear"],
          boolean_outputs=["bull_new", "bear_new", "in_bull", "in_bear"])
def _fvg(df, min_size_atr=0.0, max_age=50):
    h, l, c = df.high.to_numpy(), df.low.to_numpy(), df.close.to_numpy()
    atr = _f(rma(true_range(df), 14))
    n = len(c)
    out = {k: np.zeros(n) for k in ["bull_new", "bear_new", "in_bull", "in_bear"]}
    for k in ["bull_top", "bull_bottom", "bear_top", "bear_bottom"]:
        out[k] = np.full(n, np.nan)
    bt = bb = st = sb = np.nan
    bage = sage = 0
    for i in range(n):
        # interaction with gaps that existed BEFORE this bar
        if not np.isnan(bt):
            bage += 1
            if l[i] <= bt:
                out["in_bull"][i] = 1
            if c[i] < bb or bage > max_age:
                bt = bb = np.nan
        if not np.isnan(st):
            sage += 1
            if h[i] >= sb:
                out["in_bear"][i] = 1
            if c[i] > st or sage > max_age:
                st = sb = np.nan
        if i >= 2:
            thr = (min_size_atr * atr[i]) if not np.isnan(atr[i]) else 0.0
            if l[i] > h[i - 2] and (l[i] - h[i - 2]) >= thr:
                out["bull_new"][i] = 1
                bt, bb, bage = l[i], h[i - 2], 0
            if h[i] < l[i - 2] and (l[i - 2] - h[i]) >= thr:
                out["bear_new"][i] = 1
                st, sb, sage = l[i - 2], h[i], 0
        out["bull_top"][i], out["bull_bottom"][i] = bt, bb
        out["bear_top"][i], out["bear_bottom"][i] = st, sb
    return out


@register("ORDER_BLOCK", "Order Blocks", "Price Action",
          "Bullish OB: the last bearish candle before a bullish break of structure; becomes active when the BOS is confirmed. "
          "in_bull = price returns into the block. Invalidated by a close through it.",
          SWING + [P("max_age", 100, min=1)], ["bull_high", "bull_low", "bear_high", "bear_low", "in_bull", "in_bear"],
          boolean_outputs=["in_bull", "in_bear"])
def _ob(df, left=3, right=3, max_age=100):
    o, h, l, c = (df[k].to_numpy() for k in ["open", "high", "low", "close"])
    _, bu, bd, cu, cd = _structure(df, left, right)
    n = len(c)
    out = {k: np.full(n, np.nan) for k in ["bull_high", "bull_low", "bear_high", "bear_low"]}
    out["in_bull"] = np.zeros(n)
    out["in_bear"] = np.zeros(n)
    bh = bl = sh_ = sl_ = np.nan
    bage = sage = 0
    for i in range(n):
        if not np.isnan(bh):
            bage += 1
            if l[i] <= bh and c[i] >= bl:
                out["in_bull"][i] = 1
            if c[i] < bl or bage > max_age:
                bh = bl = np.nan
        if not np.isnan(sh_):
            sage += 1
            if h[i] >= sl_ and c[i] <= sh_:
                out["in_bear"][i] = 1
            if c[i] > sh_ or sage > max_age:
                sh_ = sl_ = np.nan
        if bu[i] or cu[i]:
            for j in range(i - 1, max(-1, i - 30), -1):
                if c[j] < o[j]:
                    bh, bl, bage = h[j], l[j], 0
                    break
        if bd[i] or cd[i]:
            for j in range(i - 1, max(-1, i - 30), -1):
                if c[j] > o[j]:
                    sh_, sl_, sage = h[j], l[j], 0
                    break
        out["bull_high"][i], out["bull_low"][i] = bh, bl
        out["bear_high"][i], out["bear_low"][i] = sh_, sl_
    return out


CANDLE_OUTPUTS = ["bullish_engulfing", "bearish_engulfing", "hammer", "shooting_star", "doji", "inside_bar", "outside_bar",
                  "bull_pin", "bear_pin", "morning_star", "evening_star", "three_white_soldiers", "three_black_crows",
                  "bull_marubozu", "bear_marubozu", "bullish", "bearish"]


@register("CANDLES", "Candle Patterns", "Price Action", "Classic single and multi-candle patterns, evaluated at the close of the last candle.",
          [P("doji_ratio", 0.1, "float"), P("wick_ratio", 2.0, "float")], CANDLE_OUTPUTS, boolean_outputs=CANDLE_OUTPUTS)
def _candles(df, doji_ratio=0.1, wick_ratio=2.0):
    o, h, l, c = df.open, df.high, df.low, df.close
    rng = (h - l).replace(0, np.nan)
    body = (c - o).abs()
    upw = h - np.maximum(o, c)
    low_w = np.minimum(o, c) - l
    bull = c > o
    bear = c < o
    po, pc = o.shift(1), c.shift(1)
    out = {
        "bullish": bull, "bearish": bear,
        "bullish_engulfing": bull & (pc < po) & (c >= po) & (o <= pc),
        "bearish_engulfing": bear & (pc > po) & (c <= po) & (o >= pc),
        "hammer": (low_w >= wick_ratio * body) & (upw <= body) & (body / rng > 0.05),
        "shooting_star": (upw >= wick_ratio * body) & (low_w <= body) & (body / rng > 0.05),
        "doji": body / rng <= doji_ratio,
        "inside_bar": (h < h.shift(1)) & (l > l.shift(1)),
        "outside_bar": (h > h.shift(1)) & (l < l.shift(1)),
        "bull_pin": (low_w / rng >= 0.6) & (np.minimum(o, c) > l + 0.6 * (h - l)),
        "bear_pin": (upw / rng >= 0.6) & (np.maximum(o, c) < l + 0.4 * (h - l)),
        "morning_star": (c.shift(2) < o.shift(2)) & (body.shift(1) < 0.5 * body.shift(2)) & bull & (c > (o.shift(2) + c.shift(2)) / 2),
        "evening_star": (c.shift(2) > o.shift(2)) & (body.shift(1) < 0.5 * body.shift(2)) & bear & (c < (o.shift(2) + c.shift(2)) / 2),
        "three_white_soldiers": bull & bull.shift(1, fill_value=False) & bull.shift(2, fill_value=False) & (c > c.shift(1)) & (c.shift(1) > c.shift(2)),
        "three_black_crows": bear & bear.shift(1, fill_value=False) & bear.shift(2, fill_value=False) & (c < c.shift(1)) & (c.shift(1) < c.shift(2)),
        "bull_marubozu": bull & (body / rng >= 0.9),
        "bear_marubozu": bear & (body / rng >= 0.9),
    }
    return {k: _b(v.fillna(False) if hasattr(v, "fillna") else v) for k, v in out.items()}


@register("SESSION", "Time & Session", "Time",
          "Calendar features in UTC: hour, minute, day of week (0=Mon), and boolean session windows (Asia 00-07, London 07-12, New York 12-21 UTC by default).",
          [P("asia_start", 0, min=0, max=23), P("asia_end", 7, min=0, max=24), P("london_start", 7, min=0, max=23), P("london_end", 12, min=0, max=24),
           P("ny_start", 12, min=0, max=23), P("ny_end", 21, min=0, max=24)],
          ["hour", "minute", "dow", "asia", "london", "newyork"], boolean_outputs=["asia", "london", "newyork"])
def _sess(df, asia_start=0, asia_end=7, london_start=7, london_end=12, ny_start=12, ny_end=21):
    hr = df.index.hour.to_numpy()

    def win(a, b):
        return (hr >= a) & (hr < b) if a <= b else (hr >= a) | (hr < b)

    return {"hour": _f(hr), "minute": _f(df.index.minute), "dow": _f(df.index.dayofweek),
            "asia": _b(win(asia_start, asia_end)), "london": _b(win(london_start, london_end)), "newyork": _b(win(ny_start, ny_end))}


@register("SESSION_RANGE", "Session Range & Manipulation (AMD)", "Price Action",
          "Builds the high/low of a daily UTC window (e.g. Asia = accumulation). After the window closes, the range is known. "
          "sweep_high/sweep_low = later price trades beyond the range and closes back inside (manipulation). broke_up/broke_down = close outside (expansion).",
          [P("start_hour", 0, min=0, max=23), P("end_hour", 7, min=1, max=24)],
          ["range_high", "range_low", "sweep_high", "sweep_low", "broke_up", "broke_down", "in_window"],
          overlay=False, boolean_outputs=["sweep_high", "sweep_low", "broke_up", "broke_down", "in_window"])
def _srange(df, start_hour=0, end_hour=7):
    hr = df.index.hour.to_numpy()
    day = df.index.floor("1D")
    h, l, c = df.high.to_numpy(), df.low.to_numpy(), df.close.to_numpy()
    n = len(c)
    inwin = (hr >= start_hour) & (hr < end_hour)
    rh = np.full(n, np.nan)
    rl = np.full(n, np.nan)
    sw_h = np.zeros(n)
    sw_l = np.zeros(n)
    bu = np.zeros(n)
    bd = np.zeros(n)
    cur_day = None
    run_h = run_l = np.nan
    fin_h = fin_l = np.nan
    for i in range(n):
        if day[i] != cur_day:
            cur_day = day[i]
            run_h = run_l = np.nan
            fin_h = fin_l = np.nan
        if inwin[i]:
            run_h = h[i] if np.isnan(run_h) else max(run_h, h[i])
            run_l = l[i] if np.isnan(run_l) else min(run_l, l[i])
        elif not np.isnan(run_h) and hr[i] >= end_hour:
            fin_h, fin_l = run_h, run_l
            if h[i] > fin_h and c[i] <= fin_h:
                sw_h[i] = 1
            if l[i] < fin_l and c[i] >= fin_l:
                sw_l[i] = 1
            if c[i] > fin_h:
                bu[i] = 1
            if c[i] < fin_l:
                bd[i] = 1
        rh[i], rl[i] = fin_h, fin_l
    return {"range_high": rh, "range_low": rl, "sweep_high": sw_h, "sweep_low": sw_l, "broke_up": bu, "broke_down": bd, "in_window": _b(inwin)}


@register("PREV_RANGE", "Previous Period Range (CRT)", "Price Action",
          "High/low of the previous COMPLETED period (4h, day or week). crt_bull = price sweeps the previous low and closes back above it; "
          "crt_bear mirrored (Candle Range Theory). Values switch only once the prior period has closed.",
          [P("period", "1D", "choice", ["1h", "4h", "1D", "1W"])],
          ["prev_high", "prev_low", "prev_mid", "crt_bull", "crt_bear", "period_high", "period_low"], overlay=False, boolean_outputs=["crt_bull", "crt_bear"])
def _prev(df, period="1D"):
    rule = {"1h": "1h", "4h": "4h", "1D": "1D", "1W": "W-SUN"}[period]
    key = df.index.floor(rule) if rule != "W-SUN" else df.index.to_period("W-SUN").start_time
    g = pd.Series(np.arange(len(df)), index=df.index).groupby(key)
    run_h = df.high.groupby(key).cummax()
    run_l = df.low.groupby(key).cummin()
    per = df.groupby(key).agg(high=("high", "max"), low=("low", "min"))
    prev = per.shift(1)
    ph = pd.Series(key, index=df.index).map(prev["high"])
    pl = pd.Series(key, index=df.index).map(prev["low"])
    del g
    bull = (df.low < pl) & (df.close > pl)
    bear = (df.high > ph) & (df.close < ph)
    return {"prev_high": _f(ph), "prev_low": _f(pl), "prev_mid": _f((ph + pl) / 2), "crt_bull": _b(bull), "crt_bear": _b(bear),
            "period_high": _f(run_h), "period_low": _f(run_l)}


def compute(type_: str, df: pd.DataFrame, params: dict) -> dict[str, Arr]:
    if type_ not in REGISTRY:
        raise KeyError(f"Unknown indicator type {type_}")
    d = REGISTRY[type_]
    kwargs = {}
    for p in d.params:
        v = params.get(p.name, p.default)
        if p.kind == "int":
            v = int(v)
        elif p.kind == "float":
            v = float(v)
        kwargs[p.name] = v
    return d.fn(df, **kwargs)


def catalog() -> list[dict]:
    return [
        {"type": d.type, "label": d.label, "category": d.category, "description": d.description, "overlay": d.overlay,
         "outputs": d.outputs, "boolean_outputs": d.boolean_outputs,
         "params": [{"name": p.name, "default": p.default, "kind": p.kind, "choices": p.choices, "min": p.min, "max": p.max} for p in d.params]}
        for d in REGISTRY.values()
    ]
