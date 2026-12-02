"""Historical OHLCV ingestion, validation, resampling and versioning.

Conventions used everywhere in Quant Lab:
  * index: tz-naive UTC ``DatetimeIndex`` named ``time`` holding the bar OPEN time
  * columns: open, high, low, close, volume (float64)
  * a bar's information is only available at its CLOSE time (open time + timeframe)
"""
from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from ..instruments import PANDAS_FREQ, TIMEFRAMES, tf_seconds

COLUMN_ALIASES = {
    "time": ["time", "timestamp", "date", "datetime", "date_time", "open_time", "opentime", "ts", "gmt time", "local time"],
    "open": ["open", "o", "open_price"],
    "high": ["high", "h", "high_price"],
    "low": ["low", "l", "low_price"],
    "close": ["close", "c", "close_price", "last", "adj close"],
    "volume": ["volume", "vol", "v", "tick_volume", "tickvol", "real_volume"],
    "buy_volume": ["buy_volume", "taker_buy_volume", "ask_volume", "buyvolume", "buy_vol"],
}


class DataValidationError(ValueError):
    pass


@dataclass
class QualityReport:
    rows: int
    start: str | None
    end: str | None
    duplicates_removed: int = 0
    unsorted_fixed: bool = False
    nan_rows_removed: int = 0
    ohlc_violations_fixed: int = 0
    nonpositive_prices_removed: int = 0
    gaps: int = 0
    largest_gap_bars: float = 0.0
    inferred_timeframe: str | None = None
    zero_volume_bars: int = 0
    suspect_prints: int = 0
    suspect_examples: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return self.__dict__.copy()


def _find_column(cols: list[str], key: str) -> str | None:
    lower = {c.lower().strip(): c for c in cols}
    for alias in COLUMN_ALIASES[key]:
        if alias in lower:
            return lower[alias]
    return None


def _parse_time(series: pd.Series, tz: str | None) -> pd.DatetimeIndex:
    s = series
    if pd.api.types.is_numeric_dtype(s):
        v = float(pd.Series(s).dropna().iloc[0])
        unit = "s"
        if v > 1e17:
            unit = "ns"
        elif v > 1e14:
            unit = "us"
        elif v > 1e11:
            unit = "ms"
        idx = pd.to_datetime(s, unit=unit, utc=True)
    else:
        idx = pd.to_datetime(s, utc=False, errors="coerce", format="mixed")
        if idx.isna().all():
            raise DataValidationError("Could not parse any timestamps")
        if getattr(idx.dt, "tz", None) is None and tz in ("MT_SERVER", "mt_server"):
            # typical MetaTrader broker server time: GMT+2 (winter) / GMT+3 (summer), switching with US DST,
            # i.e. New York time + 7 hours
            idx = (idx - pd.Timedelta(hours=7)).dt.tz_localize("America/New_York", ambiguous="NaT", nonexistent="NaT")
        elif getattr(idx.dt, "tz", None) is None:
            idx = idx.dt.tz_localize(tz or "UTC", ambiguous="NaT", nonexistent="NaT")
        idx = idx.dt.tz_convert("UTC")
    return pd.DatetimeIndex(idx).tz_localize(None)


def infer_timeframe(index: pd.DatetimeIndex) -> str | None:
    if len(index) < 3:
        return None
    diffs = np.diff(index.as_unit("ns").asi8) / 1e9
    diffs = diffs[diffs > 0]
    if len(diffs) == 0:
        return None
    mode = pd.Series(diffs).mode().iloc[0]
    for tf, secs in TIMEFRAMES.items():
        if abs(mode - secs) < 1:
            return tf
    return None


def read_csv_bytes(raw: bytes, source_tz: str | None = None) -> pd.DataFrame:
    text = raw.decode("utf-8-sig", errors="replace")
    sample = text[:4096]
    sep = ","
    if sample.count(";") > sample.count(","):
        sep = ";"
    elif sample.count("\t") > sample.count(","):
        sep = "\t"
    first = text.lstrip().split("\n", 1)[0]
    first_field = first.split(sep)[0].strip().strip('"')
    headerless = bool(first_field) and (first_field[0].isdigit())
    if headerless:
        # MetaTrader 4 history export: date,time,open,high,low,close,volume (no header)
        df = pd.read_csv(io.StringIO(text), sep=sep, header=None)
        n = df.shape[1]
        names = {7: ["date", "time", "open", "high", "low", "close", "volume"],
                 6: ["time", "open", "high", "low", "close", "volume"],
                 5: ["time", "open", "high", "low", "close"]}.get(n)
        if names is None:
            if n > 7:
                names = ["date", "time", "open", "high", "low", "close", "volume"] + [f"extra{i}" for i in range(n - 7)]
            else:
                raise DataValidationError(f"Headerless file with {n} columns: expected date,time,open,high,low,close,volume")
        df.columns = names
    else:
        df = pd.read_csv(io.StringIO(text), sep=sep)
        # MetaTrader 5 export headers look like <DATE> <TIME> <OPEN> ... <TICKVOL> <VOL> <SPREAD>
        df.columns = [str(c).strip().strip("<>").strip() for c in df.columns]
        lower = {c.lower(): c for c in df.columns}
        if "vol" in lower and "tickvol" in lower and float(pd.to_numeric(df[lower["vol"]], errors="coerce").fillna(0).abs().sum()) == 0:
            df = df.drop(columns=[lower["vol"]])  # real volume empty for OTC gold: use tick volume
    cols = list(df.columns)
    # MetaTrader style separate date + time columns
    if _find_column(cols, "time") is None or (
        "date" in [c.lower() for c in cols] and "time" in [c.lower() for c in cols]
    ):
        lower = {c.lower(): c for c in cols}
        if "date" in lower and "time" in lower:
            df["__dt"] = df[lower["date"]].astype(str) + " " + df[lower["time"]].astype(str)
            df = df.drop(columns=[lower["date"], lower["time"]]).rename(columns={"__dt": "time"})
            cols = list(df.columns)
    mapping = {}
    for key in ["time", "open", "high", "low", "close", "volume", "buy_volume"]:
        c = _find_column(cols, key)
        if c is None and key not in ("volume", "buy_volume"):
            raise DataValidationError(f"Missing required column '{key}'. Found columns: {cols}")
        if c is not None:
            mapping[c] = key
    df = df[list(mapping)].rename(columns=mapping)
    if "volume" not in df:
        df["volume"] = 0.0
    idx = _parse_time(df["time"], source_tz)
    out = df.drop(columns=["time"]).astype(float)
    out.index = idx
    out.index.name = "time"
    return out[["open", "high", "low", "close", "volume"] + (["buy_volume"] if "buy_volume" in out else [])]


def clean_ohlcv(df: pd.DataFrame, timeframe: str | None = None) -> tuple[pd.DataFrame, QualityReport]:
    """Validate and repair OHLCV data. Never fabricates bars: gaps are reported, not filled."""
    rep = QualityReport(rows=0, start=None, end=None)
    df = df.copy()
    df = df[~df.index.isna()]
    if not df.index.is_monotonic_increasing:
        rep.unsorted_fixed = True
        df = df.sort_index(kind="mergesort")
    dup = df.index.duplicated(keep="last")
    rep.duplicates_removed = int(dup.sum())
    df = df[~dup]
    before = len(df)
    df = df.dropna(subset=["open", "high", "low", "close"])
    rep.nan_rows_removed = before - len(df)
    df["volume"] = df["volume"].fillna(0.0)
    if "buy_volume" in df:
        df["buy_volume"] = df["buy_volume"].fillna(0.0).clip(lower=0.0)
        df["buy_volume"] = np.minimum(df["buy_volume"], df["volume"])
    nonpos = (df[["open", "high", "low", "close"]] <= 0).any(axis=1)
    rep.nonpositive_prices_removed = int(nonpos.sum())
    df = df[~nonpos]
    hi = df[["open", "high", "low", "close"]].max(axis=1)
    lo = df[["open", "high", "low", "close"]].min(axis=1)
    viol = (df["high"] < hi - 1e-12) | (df["low"] > lo + 1e-12)
    rep.ohlc_violations_fixed = int(viol.sum())
    df["high"] = np.maximum(df["high"], hi)
    df["low"] = np.minimum(df["low"], lo)
    rep.zero_volume_bars = int((df["volume"] <= 0).sum())
    # Suspect prints: an open far away from both the previous close and the bar's own close
    # (a spike that immediately reverts). Reported, never altered.
    if len(df) > 50:
        rng = (df["high"] - df["low"]).replace(0, np.nan)
        typical = rng.rolling(200, min_periods=20).median().bfill()
        pc = df["close"].shift(1)
        jump = (df["open"] - pc).abs()
        revert = (df["open"] - df["close"]).abs()
        sus = (jump > 8 * typical) & (revert > 6 * typical) & (np.sign(df["open"] - pc) != np.sign(df["close"] - pc))
        rep.suspect_prints = int(sus.sum())
        rep.suspect_examples = [str(t) for t in df.index[sus.fillna(False).to_numpy()][:10]]
    if len(df) == 0:
        raise DataValidationError("No valid rows after cleaning")
    tf = timeframe or infer_timeframe(df.index)
    rep.inferred_timeframe = infer_timeframe(df.index)
    if tf:
        step = tf_seconds(tf)
        d = np.diff(df.index.as_unit("ns").asi8) / 1e9
        if tf == "1d":
            gaps = d > 4 * 86400  # weekends/holidays are normal for daily data
        else:
            gaps = d > step * 1.5
        rep.gaps = int(gaps.sum())
        rep.largest_gap_bars = float((d.max() / step) if len(d) else 0.0)
        if timeframe and rep.inferred_timeframe and rep.inferred_timeframe != timeframe:
            rep.warnings.append(
                f"Declared timeframe {timeframe} differs from inferred {rep.inferred_timeframe}"
            )
    if rep.duplicates_removed:
        rep.warnings.append(f"{rep.duplicates_removed} duplicate timestamps removed (kept last)")
    if rep.ohlc_violations_fixed:
        rep.warnings.append(f"{rep.ohlc_violations_fixed} bars had high/low inconsistent with open/close")
    if rep.suspect_prints:
        rep.warnings.append(f"{rep.suspect_prints} bar(s) open far from both the previous and their own close (likely bad prints), e.g. "
                            + ", ".join(rep.suspect_examples[:3]) + ". Trades touching them should be inspected.")
    if rep.zero_volume_bars > 0.5 * len(df):
        rep.warnings.append("Most bars have zero volume: volume-based rules will be unreliable")
    df.index = pd.DatetimeIndex(df.index).as_unit("ns")
    df.index.name = "time"
    rep.rows = len(df)
    rep.start = str(df.index[0])
    rep.end = str(df.index[-1])
    return df.astype(float), rep


def resample_ohlcv(df: pd.DataFrame, target_tf: str) -> pd.DataFrame:
    """Aggregate to a higher timeframe. Output index = HTF bar OPEN time (left label, left closed)."""
    rule = PANDAS_FREQ[target_tf]
    agg = df.resample(rule, label="left", closed="left").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum",
         **({"buy_volume": "sum"} if "buy_volume" in df else {})}
    )
    agg = agg.dropna(subset=["open", "high", "low", "close"])
    agg.index = pd.DatetimeIndex(agg.index).as_unit("ns")
    return agg


def data_hash(df: pd.DataFrame) -> str:
    h = hashlib.sha256()
    h.update(np.ascontiguousarray(df.index.as_unit("ns").asi8).tobytes())
    cols = ["open", "high", "low", "close", "volume"] + (["buy_volume"] if "buy_volume" in df else [])
    h.update(np.ascontiguousarray(df[cols].to_numpy(np.float64)).tobytes())
    return h.hexdigest()[:16]
