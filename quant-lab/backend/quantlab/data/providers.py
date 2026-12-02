"""Historical market-data providers.

Every provider returns a raw OHLCV DataFrame in the Quant Lab convention
(UTC bar-open index, float columns). Results are then passed through
``clean_ohlcv`` and stored with a content hash so each backtest records
exactly which data version it used.

Providers that need credentials read them from environment variables; the
API exposes which ones are configured so the UI can explain what is missing.
"""
from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone

import httpx
import pandas as pd

from ..instruments import tf_seconds

UA = {"User-Agent": "Mozilla/5.0 (QuantLab research client)"}


class ProviderError(RuntimeError):
    pass


@dataclass
class ProviderInfo:
    id: str
    name: str
    asset_classes: list[str]
    timeframes: list[str]
    requires_key: bool
    env_var: str | None
    configured: bool
    notes: str
    symbol_examples: list[str] = field(default_factory=list)


def _to_frame(rows: list[tuple], unit: str = "s") -> pd.DataFrame:
    cols = ["time", "open", "high", "low", "close", "volume"] + (["buy_volume"] if rows and len(rows[0]) == 7 else [])
    df = pd.DataFrame(rows, columns=cols)
    df["time"] = pd.to_datetime(df["time"], unit=unit, utc=True).dt.tz_localize(None)
    df = df.set_index("time").astype(float)
    df.index.name = "time"
    return df


# --------------------------------------------------------------------------- Yahoo
class YahooProvider:
    id = "yahoo"
    INTERVALS = {"1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "60m", "4h": "60m", "1d": "1d"}
    # Yahoo limits how far back intraday data goes
    MAX_DAYS = {"1m": 7, "5m": 59, "15m": 59, "30m": 59, "1h": 729, "4h": 729, "1d": 365 * 40}

    def info(self) -> ProviderInfo:
        return ProviderInfo(
            self.id, "Yahoo Finance (public chart endpoint)", ["stocks", "futures", "forex", "metals", "crypto"],
            list(self.INTERVALS), False, None, True,
            "No key required. Intraday history is limited by Yahoo: 1m ≈ 7 days, 5m–30m ≈ 60 days, 1h ≈ 730 days. "
            "4h is built by resampling 1h. Futures are continuous front-month (not back-adjusted).",
            ["GC=F (gold fut)", "MGC=F", "NQ=F", "ES=F", "EURUSD=X", "SPY", "AAPL", "BTC-USD"],
        )

    def fetch(self, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
        interval = self.INTERVALS[timeframe]
        max_days = self.MAX_DAYS[timeframe]
        now = datetime.now(timezone.utc)
        earliest = now.timestamp() - max_days * 86400
        p1 = max(int(start.replace(tzinfo=timezone.utc).timestamp()), int(earliest))
        p2 = int(end.replace(tzinfo=timezone.utc).timestamp())
        if p1 >= p2:
            raise ProviderError(f"Yahoo only provides about {max_days} days of {timeframe} history")
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        frames = []
        chunk = 7 * 86400 if timeframe == "1m" else max_days * 86400
        a = p1
        with httpx.Client(timeout=30, headers=UA) as c:
            while a < p2:
                b = min(a + chunk, p2)
                r = c.get(url, params={"period1": a, "period2": b, "interval": interval, "includePrePost": "false"})
                if r.status_code != 200:
                    raise ProviderError(f"Yahoo HTTP {r.status_code}: {r.text[:200]}")
                j = r.json()["chart"]
                if j.get("error"):
                    raise ProviderError(str(j["error"]))
                res = j["result"][0]
                ts = res.get("timestamp") or []
                q = res["indicators"]["quote"][0]
                rows = [
                    (t, o, h, l, cl, v or 0)
                    for t, o, h, l, cl, v in zip(ts, q["open"], q["high"], q["low"], q["close"], q["volume"])
                    if None not in (o, h, l, cl)
                ]
                if rows:
                    frames.append(_to_frame(rows))
                a = b
        if not frames:
            raise ProviderError("Yahoo returned no data for that symbol/range")
        df = pd.concat(frames)
        df = df[~df.index.duplicated(keep="last")].sort_index()
        if timeframe == "1d":
            df.index = df.index.normalize()
            df = df[~df.index.duplicated(keep="last")]
        else:
            # Yahoo appends the live, still-forming bar with an off-grid timestamp (e.g. 19:55:50): drop it,
            # together with any bar whose period has not finished yet
            step = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 3600}[timeframe]
            secs = df.index.as_unit("ns").asi8 // 10**9
            now = pd.Timestamp.now(tz="UTC").tz_localize(None)
            df = df[(secs % 60 == 0) & (df.index + pd.Timedelta(seconds=step) <= now)]
        return df


# --------------------------------------------------------------------------- Binance
class BinanceProvider:
    id = "binance"
    BASE = "https://data-api.binance.vision/api/v3/klines"

    def info(self) -> ProviderInfo:
        return ProviderInfo(
            self.id, "Binance public market data", ["crypto"], ["1m", "5m", "15m", "30m", "1h", "4h", "1d"],
            False, None, True,
            "No key required. Full spot kline history from the public data mirror (data-api.binance.vision). "
            "Includes taker-buy volume per candle, so order-flow (delta / CVD) is REAL, not estimated.",
            ["BTCUSDT", "ETHUSDT", "SOLUSDT"],
        )

    def fetch(self, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
        s = int(start.replace(tzinfo=timezone.utc).timestamp() * 1000)
        e = int(end.replace(tzinfo=timezone.utc).timestamp() * 1000)
        step = tf_seconds(timeframe) * 1000
        rows: list[tuple] = []
        with httpx.Client(timeout=30, headers=UA) as c:
            cur = s
            n_req = 0
            while cur < e:
                r = c.get(self.BASE, params={"symbol": symbol.upper(), "interval": timeframe, "startTime": cur, "endTime": e, "limit": 1000})
                if r.status_code != 200:
                    raise ProviderError(f"Binance HTTP {r.status_code}: {r.text[:200]}")
                batch = r.json()
                if not batch:
                    break
                rows.extend((k[0], k[1], k[2], k[3], k[4], k[5], k[9]) for k in batch)  # k[9] = taker buy base volume
                cur = batch[-1][0] + step
                n_req += 1
                if n_req > 2000:
                    raise ProviderError("Range too large (>2M bars)")
                time.sleep(0.05)
        if not rows:
            raise ProviderError("Binance returned no data")
        df = _to_frame(rows, unit="ms")
        now = pd.Timestamp.utcnow().tz_localize(None)
        # drop the still-forming bar: it is not a completed historical candle
        df = df[df.index + pd.Timedelta(seconds=tf_seconds(timeframe)) <= now]
        return df


# --------------------------------------------------------------------------- Polygon
class PolygonProvider:
    id = "polygon"
    ENV = "POLYGON_API_KEY"
    TF = {"1m": (1, "minute"), "5m": (5, "minute"), "15m": (15, "minute"), "30m": (30, "minute"), "1h": (1, "hour"), "4h": (4, "hour"), "1d": (1, "day")}

    def info(self) -> ProviderInfo:
        return ProviderInfo(
            self.id, "Polygon.io aggregates", ["stocks", "forex", "crypto"], list(self.TF), True, self.ENV,
            bool(os.environ.get(self.ENV)),
            "Requires an API key in POLYGON_API_KEY. Forex symbols use the C: prefix (C:XAUUSD, C:EURUSD), crypto X:BTCUSD.",
            ["AAPL", "SPY", "C:XAUUSD", "C:EURUSD", "X:BTCUSD"],
        )

    def fetch(self, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
        key = os.environ.get(self.ENV)
        if not key:
            raise ProviderError(f"Set {self.ENV} in the backend environment to use Polygon.io")
        mult, span = self.TF[timeframe]
        url = f"https://api.polygon.io/v2/aggs/ticker/{symbol}/range/{mult}/{span}/{start:%Y-%m-%d}/{end:%Y-%m-%d}"
        rows: list[tuple] = []
        params = {"adjusted": "true", "sort": "asc", "limit": 50000, "apiKey": key}
        with httpx.Client(timeout=60) as c:
            while url:
                r = c.get(url, params=params)
                if r.status_code != 200:
                    raise ProviderError(f"Polygon HTTP {r.status_code}: {r.text[:200]}")
                j = r.json()
                rows.extend((a["t"], a["o"], a["h"], a["l"], a["c"], a.get("v", 0)) for a in j.get("results", []))
                url = j.get("next_url")
                params = {"apiKey": key}
        if not rows:
            raise ProviderError("Polygon returned no data")
        return _to_frame(rows, unit="ms")


# --------------------------------------------------------------------------- Twelve Data
class TwelveDataProvider:
    id = "twelvedata"
    ENV = "TWELVEDATA_API_KEY"
    TF = {"1m": "1min", "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h", "1d": "1day"}

    def info(self) -> ProviderInfo:
        return ProviderInfo(
            self.id, "Twelve Data time series", ["forex", "metals", "stocks", "crypto"], list(self.TF), True, self.ENV,
            bool(os.environ.get(self.ENV)),
            "Requires an API key in TWELVEDATA_API_KEY. Good source for XAU/USD and FX intraday. Max 5000 bars per request (paged).",
            ["XAU/USD", "EUR/USD", "AAPL", "BTC/USD"],
        )

    def fetch(self, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
        key = os.environ.get(self.ENV)
        if not key:
            raise ProviderError(f"Set {self.ENV} in the backend environment to use Twelve Data")
        rows: list[tuple] = []
        cur_end = end
        with httpx.Client(timeout=60) as c:
            for _ in range(200):
                r = c.get("https://api.twelvedata.com/time_series", params={
                    "symbol": symbol, "interval": self.TF[timeframe], "start_date": f"{start:%Y-%m-%d %H:%M:%S}",
                    "end_date": f"{cur_end:%Y-%m-%d %H:%M:%S}", "outputsize": 5000, "timezone": "UTC", "order": "desc", "apikey": key})
                j = r.json()
                if j.get("status") == "error":
                    if rows:
                        break
                    raise ProviderError(j.get("message", "Twelve Data error"))
                vals = j.get("values", [])
                if not vals:
                    break
                for v in vals:
                    t = pd.Timestamp(v["datetime"]).timestamp()
                    rows.append((t, v["open"], v["high"], v["low"], v["close"], v.get("volume", 0) or 0))
                oldest = pd.Timestamp(vals[-1]["datetime"])
                if len(vals) < 5000 or oldest <= pd.Timestamp(start):
                    break
                cur_end = (oldest - pd.Timedelta(seconds=1)).to_pydatetime()
        if not rows:
            raise ProviderError("Twelve Data returned no data")
        return _to_frame(rows).sort_index()


# --------------------------------------------------------------------------- Dukascopy
class DukascopyProvider:
    """Free historical candles from Dukascopy Bank's public datafeed (real spot XAUUSD / FX, back to ~2003).

    One LZMA-compressed file per UTC day of 1-minute BID candles:
      https://datafeed.dukascopy.com/datafeed/{SYM}/{YYYY}/{MM-1:02d}/{DD:02d}/BID_candles_min_1.bi5
    Each record is 24 bytes, big-endian: seconds-from-midnight (u32), open, close, low, high (u32, price × scale),
    volume (f32). Higher timeframes are built by resampling the 1-minute bars.
    """
    id = "dukascopy"
    BASE = "https://datafeed.dukascopy.com/datafeed"
    SCALE = {"XAUUSD": 1000, "XAGUSD": 1000, "EURUSD": 100000, "GBPUSD": 100000, "AUDUSD": 100000, "NZDUSD": 100000,
             "USDCAD": 100000, "USDCHF": 100000, "EURGBP": 100000, "USDJPY": 1000, "EURJPY": 1000, "GBPJPY": 1000}

    def info(self) -> ProviderInfo:
        return ProviderInfo(
            self.id, "Dukascopy historical datafeed", ["metals", "forex"], ["1m", "5m", "15m", "30m", "1h", "4h", "1d"], False, None, True,
            "No key required. Real spot XAUUSD and FX majors back to ~2003 (bid prices, UTC). Downloads one file per day, so "
            "several years take a few minutes. Volume is Dukascopy's own tick volume. If downloads fail, your network may block "
            "datafeed.dukascopy.com — use a MetaTrader CSV export instead.",
            list(self.SCALE),
        )

    @staticmethod
    def decode(raw: bytes, day: datetime, scale: int) -> list[tuple]:
        import lzma
        import struct
        if not raw:
            return []
        data = lzma.decompress(raw)
        out = []
        base = int(day.replace(tzinfo=timezone.utc).timestamp())
        for off in range(0, len(data) - len(data) % 24, 24):
            t, o, c, lo, h, v = struct.unpack(">IIIIIf", data[off:off + 24])
            out.append((base + t, o / scale, h / scale, lo / scale, c / scale, float(v)))
        return out

    def fetch(self, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
        from concurrent.futures import ThreadPoolExecutor
        sym = symbol.upper().replace("/", "")
        if sym not in self.SCALE:
            raise ProviderError(f"Dukascopy symbol {sym} not configured. Supported: {', '.join(self.SCALE)}")
        scale = self.SCALE[sym]
        days = pd.date_range(pd.Timestamp(start).normalize(), pd.Timestamp(end).normalize(), freq="D")
        if len(days) > 366 * 25:
            raise ProviderError("Range too long (max 25 years per download)")

        def one(d):
            url = f"{self.BASE}/{sym}/{d.year}/{d.month - 1:02d}/{d.day:02d}/BID_candles_min_1.bi5"
            for attempt in range(4):
                try:
                    r = client.get(url)
                    if r.status_code == 404:
                        return []
                    r.raise_for_status()
                    return self.decode(r.content, d.to_pydatetime(), scale)
                except Exception as e:  # noqa: BLE001
                    if attempt == 3:
                        raise ProviderError(f"Dukascopy download failed for {d.date()}: {e}") from e
                    time.sleep(1.5 * (attempt + 1))
            return []

        with httpx.Client(timeout=30, headers=UA) as client, ThreadPoolExecutor(max_workers=8) as pool:
            rows = [r for chunk in pool.map(one, days) for r in chunk]
        if not rows:
            raise ProviderError("Dukascopy returned no data for that range")
        df = _to_frame(rows)
        df = df[(df.index >= pd.Timestamp(start)) & (df.index < pd.Timestamp(end) + pd.Timedelta(days=1))]
        # Dukascopy writes flat zero-volume minutes over weekends/holidays: drop them, they are not traded bars
        flat = (df.volume <= 0) & (df.high == df.low)
        df = df[~flat]
        med = float(df.close.median())
        if sym == "XAUUSD" and not (200 < med < 20000):
            raise ProviderError(f"Price scale check failed (median {med}); refusing to store possibly mis-scaled data")
        if timeframe != "1m":
            from .loader import resample_ohlcv
            df = resample_ohlcv(df, timeframe)
        return df


PROVIDERS = {p.id: p for p in [YahooProvider(), BinanceProvider(), DukascopyProvider(), PolygonProvider(), TwelveDataProvider()]}


def fetch(provider: str, symbol: str, timeframe: str, start: datetime, end: datetime) -> pd.DataFrame:
    if provider not in PROVIDERS:
        raise ProviderError(f"Unknown provider {provider}")
    p = PROVIDERS[provider]
    if provider == "yahoo" and timeframe == "4h":
        from .loader import resample_ohlcv
        return resample_ohlcv(p.fetch(symbol, "1h", start, end), "4h")
    return p.fetch(symbol, timeframe, start, end)
