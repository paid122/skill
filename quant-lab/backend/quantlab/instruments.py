"""Instrument specifications.

`point_value` is the currency value of a 1.0 price move for ONE unit of position
size (one contract, one lot, one share, one coin).  P&L = price_move * units * point_value.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class InstrumentSpec:
    symbol: str
    asset_class: str
    point_value: float
    tick_size: float
    unit_name: str
    default_spread: float  # in price units
    default_commission: float  # currency per unit per side
    description: str
    default_commission_pct: float = 0.0  # % of notional per side

    def to_dict(self) -> dict:
        return asdict(self)


INSTRUMENTS: dict[str, InstrumentSpec] = {
    "XAUUSD": InstrumentSpec("XAUUSD", "metal_cfd", 100.0, 0.01, "lot (100 oz)", 0.20, 0.0, "Spot gold vs USD, 1 lot = 100 oz"),
    "MGC": InstrumentSpec("MGC", "future", 10.0, 0.10, "contract", 0.10, 0.62, "COMEX Micro Gold futures, 10 oz"),
    "GC": InstrumentSpec("GC", "future", 100.0, 0.10, "contract", 0.10, 2.25, "COMEX Gold futures, 100 oz"),
    "NQ": InstrumentSpec("NQ", "future", 20.0, 0.25, "contract", 0.25, 2.25, "CME E-mini Nasdaq-100 futures"),
    "MNQ": InstrumentSpec("MNQ", "future", 2.0, 0.25, "contract", 0.25, 0.62, "CME Micro E-mini Nasdaq-100"),
    "ES": InstrumentSpec("ES", "future", 50.0, 0.25, "contract", 0.25, 2.25, "CME E-mini S&P 500 futures"),
    "MES": InstrumentSpec("MES", "future", 5.0, 0.25, "contract", 0.25, 0.62, "CME Micro E-mini S&P 500"),
    "FOREX": InstrumentSpec("FOREX", "forex", 100000.0, 0.00001, "standard lot", 0.00010, 3.5, "USD-quoted FX major (EURUSD, GBPUSD…), 1 lot = 100k base; P&L in USD"),
    "FOREX_JPY": InstrumentSpec("FOREX_JPY", "forex", 100000.0, 0.001, "standard lot", 0.010, 3.5, "JPY-quoted FX pair, 1 lot = 100k base; P&L in JPY (quote currency)"),
    "CRYPTO": InstrumentSpec("CRYPTO", "crypto", 1.0, 0.01, "coin", 0.0, 0.0, "Spot crypto; default 0.10% taker fee per side, spread set per pair", 0.10),
    "STOCK": InstrumentSpec("STOCK", "equity", 1.0, 0.01, "share", 0.01, 0.005, "Cash equity"),
}


def get_instrument(key: str | None) -> InstrumentSpec:
    if not key:
        return INSTRUMENTS["STOCK"]
    key = key.upper()
    if key in INSTRUMENTS:
        return INSTRUMENTS[key]
    raise KeyError(f"Unknown instrument '{key}'. Known: {', '.join(INSTRUMENTS)}")


TIMEFRAMES: dict[str, int] = {  # seconds
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
}

PANDAS_FREQ = {"1m": "1min", "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h", "1d": "1D"}


def tf_seconds(tf: str) -> int:
    if tf not in TIMEFRAMES:
        raise ValueError(f"Unsupported timeframe '{tf}'. Supported: {list(TIMEFRAMES)}")
    return TIMEFRAMES[tf]
