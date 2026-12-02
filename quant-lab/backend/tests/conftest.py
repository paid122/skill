"""Test fixtures. Synthetic bars are used ONLY to unit-test the mechanics
of the engine (known inputs → known outputs); they are never shown as results."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def make_bars(rows, start="2024-01-01", freq="1h"):
    """rows: list of (open, high, low, close[, volume])"""
    idx = pd.date_range(start, periods=len(rows), freq=freq)
    data = [tuple(r) + ((1000.0,) if len(r) == 4 else ()) for r in rows]
    df = pd.DataFrame(data, columns=["open", "high", "low", "close", "volume"], index=idx, dtype=float)
    df.index.name = "time"
    return df


@pytest.fixture
def random_walk():
    rng = np.random.default_rng(123)
    n = 3000
    ret = rng.normal(0, 0.004, n)
    close = 100 * np.exp(np.cumsum(ret))
    open_ = np.concatenate([[100], close[:-1]]) * (1 + rng.normal(0, 0.0005, n))
    hi = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.002, n)))
    lo = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.002, n)))
    vol = rng.integers(100, 1000, n).astype(float)
    idx = pd.date_range("2023-01-02", periods=n, freq="1h")
    df = pd.DataFrame({"open": open_, "high": hi, "low": lo, "close": close, "volume": vol}, index=idx)
    df.index.name = "time"
    return df
