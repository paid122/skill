"""Starter strategy definitions. These are rule sets only — no results are bundled."""
from __future__ import annotations

import copy


def _g(logic, *conds):
    return {"type": "group", "logic": logic, "conditions": list(conds)}


def _c(left, op, right):
    def opnd(x):
        if isinstance(x, (int, float)):
            return {"value": x}
        if isinstance(x, dict):
            return x
        return {"ref": x}
    return {"type": "compare", "left": opnd(left), "op": op, "right": opnd(right)}


def _f(ref, **kw):
    return {"type": "flag", "ref": ref, **kw}


def _e(expr):
    return {"type": "expr", "expr": expr}


EMPTY = _g("AND")
RISK = {"stop": {"type": "atr", "value": 1.5, "atr_period": 14}, "target": {"type": "r_multiple", "value": 2.0},
        "trailing": {"enabled": False, "type": "atr", "value": 3.0, "activate_r": 1.0, "atr_period": 14},
        "breakeven": {"enabled": False, "trigger_r": 1.0, "offset_r": 0.0}, "max_bars": None, "exit_on_opposite": False}
SIZING = {"method": "fixed_fractional", "risk_pct": 1.0, "units": 1, "vol_pct": 1.0, "formula": "", "lot_step": 0, "max_units": None}


def base(**kw):
    s = {"name": "", "description": "", "mode": "rules", "direction": "both", "timeframe": None, "indicators": [],
         "long_entry": EMPTY, "short_entry": EMPTY, "long_exit": EMPTY, "short_exit": EMPTY,
         "risk": copy.deepcopy(RISK), "sizing": copy.deepcopy(SIZING), "code": ""}
    s.update(kw)
    return s


def _risk(**kw):
    r = copy.deepcopy(RISK)
    for k, v in kw.items():
        if isinstance(v, dict) and isinstance(r.get(k), dict):
            r[k].update(v)
        else:
            r[k] = v
    return r


TEMPLATES = [
    base(name="EMA crossover + RSI + volume", description="Long when EMA 20 crosses above EMA 50, RSI > 50 and volume above its 20-bar average. Short mirrored.",
         indicators=[{"id": "ema20", "type": "EMA", "params": {"period": 20}}, {"id": "ema50", "type": "EMA", "params": {"period": 50}},
                     {"id": "rsi14", "type": "RSI", "params": {"period": 14}}, {"id": "vol20", "type": "VOLUME_SMA", "params": {"period": 20}}],
         long_entry=_g("AND", _c("ema20", "crosses_above", "ema50"), _c("rsi14", ">", 50), _c("volume", ">", "vol20")),
         short_entry=_g("AND", _c("ema20", "crosses_below", "ema50"), _c("rsi14", "<", 50), _c("volume", ">", "vol20"))),
    base(name="RSI(2) mean reversion", description="Connors-style: buy deep short-term oversold in a long-term uptrend, exit on a bounce above the 5-bar SMA.",
         indicators=[{"id": "rsi2", "type": "RSI", "params": {"period": 2}}, {"id": "sma200", "type": "SMA", "params": {"period": 200}},
                     {"id": "sma5", "type": "SMA", "params": {"period": 5}}],
         long_entry=_g("AND", _c("rsi2", "<", 10), _c("close", ">", "sma200")),
         short_entry=_g("AND", _c("rsi2", ">", 90), _c("close", "<", "sma200")),
         long_exit=_g("AND", _c("close", ">", "sma5")), short_exit=_g("AND", _c("close", "<", "sma5")),
         risk=_risk(stop={"type": "atr", "value": 2.5}, target={"type": "none", "value": 0}, max_bars=10)),
    base(name="Donchian breakout (trend following)", description="Close breaks the prior 20-bar high/low; ATR trailing stop, no fixed target.",
         indicators=[{"id": "brk", "type": "BREAKOUT", "params": {"period": 20}}, {"id": "adx", "type": "ADX", "params": {"period": 14}}],
         long_entry=_g("AND", _f("brk.up"), _c("adx.adx", ">", 20)), short_entry=_g("AND", _f("brk.down"), _c("adx.adx", ">", 20)),
         risk=_risk(stop={"type": "atr", "value": 2.0}, target={"type": "none", "value": 0},
                    trailing={"enabled": True, "type": "atr", "value": 3.0, "activate_r": 0.0})),
    base(name="Bollinger band reversion in ranges", description="Fade closes back inside the bands when ADX shows no trend; target the middle band via 1.5R.",
         indicators=[{"id": "bb", "type": "BBANDS", "params": {"period": 20, "std": 2.0}}, {"id": "adx", "type": "ADX", "params": {"period": 14}}],
         long_entry=_g("AND", _c("close", "crosses_above", "bb.lower"), _c("adx.adx", "<", 20)),
         short_entry=_g("AND", _c("close", "crosses_below", "bb.upper"), _c("adx.adx", "<", 20)),
         risk=_risk(target={"type": "r_multiple", "value": 1.5})),
    base(name="MACD trend + ADX + EMA200", description="MACD signal-line cross in the direction of the 200 EMA, only when ADX > 25.",
         indicators=[{"id": "macd", "type": "MACD", "params": {}}, {"id": "adx", "type": "ADX", "params": {"period": 14}},
                     {"id": "ema200", "type": "EMA", "params": {"period": 200}}],
         long_entry=_g("AND", _c("macd.macd", "crosses_above", "macd.signal"), _c("adx.adx", ">", 25), _c("close", ">", "ema200")),
         short_entry=_g("AND", _c("macd.macd", "crosses_below", "macd.signal"), _c("adx.adx", ">", 25), _c("close", "<", "ema200"))),
    base(name="Liquidity sweep reversal", description="Stop run below the last confirmed swing low that closes back above it, with a bullish candle. Stop below the sweep wick.",
         indicators=[{"id": "sweep", "type": "LIQ_SWEEP", "params": {"left": 5, "right": 3}}, {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND", _f("sweep.bull"), _c("close", ">", "open")), short_entry=_g("AND", _f("sweep.bear"), _c("close", "<", "open")),
         risk=_risk(stop={"type": "level_expr", "long_expr": "low - 0.1 * atr14", "short_expr": "high + 0.1 * atr14"},
                    target={"type": "r_multiple", "value": 2.0})),
    base(name="CRT + AMD session sweep", description="Accumulation = Asian range (00–07 UTC). Manipulation = London sweep of the range low that closes back inside, "
         "coinciding with a sweep of the previous day's low (Candle Range Theory). Distribution target = Asian range high.",
         indicators=[{"id": "asia", "type": "SESSION_RANGE", "params": {"start_hour": 0, "end_hour": 7}},
                     {"id": "crt", "type": "PREV_RANGE", "params": {"period": "1D"}},
                     {"id": "sess", "type": "SESSION", "params": {}}, {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND", _f("asia.sweep_low"), _f("sess.london"), _f("crt.crt_bull", within=6)),
         short_entry=_g("AND", _f("asia.sweep_high"), _f("sess.london"), _f("crt.crt_bear", within=6)),
         risk=_risk(stop={"type": "level_expr", "long_expr": "lowest(low, 4) - 0.1 * atr14", "short_expr": "highest(high, 4) + 0.1 * atr14"},
                    target={"type": "level_expr", "long_expr": "asia.range_high", "short_expr": "asia.range_low"}, max_bars=24)),
    base(name="SMC: FVG retracement with structure", description="Bullish market structure (last break up), price trades back into an active bullish fair value gap and closes bullish.",
         indicators=[{"id": "ms", "type": "STRUCTURE", "params": {"left": 3, "right": 3}}, {"id": "fvg", "type": "FVG", "params": {"min_size_atr": 0.2}},
                     {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND", _c("ms.trend", "==", 1), _f("fvg.in_bull"), _c("close", ">", "open")),
         short_entry=_g("AND", _c("ms.trend", "==", -1), _f("fvg.in_bear"), _c("close", "<", "open")),
         risk=_risk(stop={"type": "level_expr", "long_expr": "fvg.bull_bottom - 0.2 * atr14", "short_expr": "fvg.bear_top + 0.2 * atr14"})),
    base(name="SMC: order block retest", description="After a bullish break of structure, buy the first return into the order block with a bullish close.",
         indicators=[{"id": "ob", "type": "ORDER_BLOCK", "params": {"left": 3, "right": 3}}, {"id": "ms", "type": "STRUCTURE", "params": {"left": 3, "right": 3}},
                     {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND", _f("ob.in_bull"), _c("ms.trend", "==", 1), _c("close", ">", "open")),
         short_entry=_g("AND", _f("ob.in_bear"), _c("ms.trend", "==", -1), _c("close", "<", "open")),
         risk=_risk(stop={"type": "level_expr", "long_expr": "ob.bull_low - 0.1 * atr14", "short_expr": "ob.bear_high + 0.1 * atr14"},
                    target={"type": "r_multiple", "value": 2.5})),
    base(name="Gold CRT + AMD + Turtle Soup (5m)",
         description="Daily and 4H Candle Range Theory set the bias (the last completed candle swept the previous candle's low/high and closed back "
                     "inside its range). AMD: the Asian session (00–07 UTC) is accumulation; a sweep of the Asian low/high is manipulation. "
                     "Entry on 5m: a Turtle Soup sweep of the prior 20-bar low/high that closes back inside with a confirming candle, "
                     "07–16 UTC. Stop beyond the sweep wick, target 2R.",
         timeframe="5m",
         indicators=[{"id": "crt_d", "type": "PREV_RANGE", "params": {"period": "1D"}, "timeframe": "1d"},
                     {"id": "crt_4h", "type": "PREV_RANGE", "params": {"period": "4h"}, "timeframe": "4h"},
                     {"id": "asia", "type": "SESSION_RANGE", "params": {"start_hour": 0, "end_hour": 7}},
                     {"id": "tbs_low", "type": "LOWEST", "params": {"period": 20, "source": "low"}},
                     {"id": "tbs_high", "type": "HIGHEST", "params": {"period": 20, "source": "high"}},
                     {"id": "sess", "type": "SESSION", "params": {}},
                     {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND",
                       _f("crt_d.crt_bull"),                      # daily bias: yesterday swept the prior day's low and closed back inside
                       _f("crt_4h.crt_bull"),                     # 4H bias: last 4H candle did the same
                       _f("asia.sweep_low", within=12),           # AMD manipulation: Asian low taken in the last hour
                       _e("low < tbs_low and close > tbs_low"),   # Turtle Soup sweep of the 20-bar low
                       _c("close", ">", "open"),                  # confirmation candle
                       _e("sess.hour >= 7 and sess.hour < 16")),
         short_entry=_g("AND",
                        _f("crt_d.crt_bear"), _f("crt_4h.crt_bear"), _f("asia.sweep_high", within=12),
                        _e("high > tbs_high and close < tbs_high"), _c("close", "<", "open"),
                        _e("sess.hour >= 7 and sess.hour < 16")),
         risk=_risk(stop={"type": "level_expr", "long_expr": "lowest(low, 3) - 0.1 * atr14", "short_expr": "highest(high, 3) + 0.1 * atr14"},
                    target={"type": "r_multiple", "value": 2.0}, max_bars=96)),
    base(name="Gold CRT + AMD + Turtle Soup + order flow (5m)",
         description="Same as 'Gold CRT + AMD + Turtle Soup (5m)', plus order-flow confirmation: the entry candle must close with net "
                     "aggressive buying (delta ratio ≥ +0.10) for longs, net aggressive selling (≤ −0.10) for shorts. Uses real taker-buy volume "
                     "when the dataset has it (Binance, e.g. PAXGUSDT); otherwise an estimate.",
         timeframe="5m",
         indicators=[{"id": "crt_d", "type": "PREV_RANGE", "params": {"period": "1D"}, "timeframe": "1d"},
                     {"id": "crt_4h", "type": "PREV_RANGE", "params": {"period": "4h"}, "timeframe": "4h"},
                     {"id": "asia", "type": "SESSION_RANGE", "params": {"start_hour": 0, "end_hour": 7}},
                     {"id": "tbs_low", "type": "LOWEST", "params": {"period": 20, "source": "low"}},
                     {"id": "tbs_high", "type": "HIGHEST", "params": {"period": 20, "source": "high"}},
                     {"id": "sess", "type": "SESSION", "params": {}},
                     {"id": "of", "type": "ORDERFLOW", "params": {"lookback": 20}},
                     {"id": "atr14", "type": "ATR", "params": {"period": 14}}],
         long_entry=_g("AND", _f("crt_d.crt_bull"), _f("crt_4h.crt_bull"), _f("asia.sweep_low", within=12),
                       _e("low < tbs_low and close > tbs_low"), _c("close", ">", "open"), _e("sess.hour >= 7 and sess.hour < 16"),
                       _c("of.delta_ratio", ">=", 0.10)),
         short_entry=_g("AND", _f("crt_d.crt_bear"), _f("crt_4h.crt_bear"), _f("asia.sweep_high", within=12),
                        _e("high > tbs_high and close < tbs_high"), _c("close", "<", "open"), _e("sess.hour >= 7 and sess.hour < 16"),
                        _c("of.delta_ratio", "<=", -0.10)),
         risk=_risk(stop={"type": "level_expr", "long_expr": "lowest(low, 3) - 0.1 * atr14", "short_expr": "highest(high, 3) + 0.1 * atr14"},
                    target={"type": "r_multiple", "value": 2.0}, max_bars=96)),
    *[base(name=n, description=d, timeframe="5m",
           indicators=[{"id": "of", "type": "ORDERFLOW", "params": {"lookback": 20, "ratio_threshold": 0.3, "volume_mult": 2.0}},
                       {"id": "atr14", "type": "ATR", "params": {"period": 14}}, {"id": "sess", "type": "SESSION", "params": {}}],
           long_entry=_g("AND", *le, _e("sess.hour >= 7 and sess.hour < 16")),
           short_entry=_g("AND", *se, _e("sess.hour >= 7 and sess.hour < 16")),
           risk=_risk(stop=st, target={"type": "r_multiple", "value": 2.0}, max_bars=48))
      for n, d, le, se, st in [
          ("Order flow: absorption reversal",
           "Pure order flow. A candle sweeps the prior 20-bar low but closes with positive delta (passive buyers absorbed the selling) and closes "
           "bullish; short mirrored. 07–16 UTC. Needs real buy volume (Binance) to be meaningful.",
           [_f("of.bull_absorb"), _c("close", ">", "open")], [_f("of.bear_absorb"), _c("close", "<", "open")],
           {"type": "level_expr", "long_expr": "low - 0.1 * atr14", "short_expr": "high + 0.1 * atr14"}),
          ("Order flow: CVD divergence",
           "Pure order flow. Price makes a lower low than the prior 20 bars while cumulative delta is higher than at that earlier low "
           "(sellers failing), with a bullish close; short mirrored. 07–16 UTC.",
           [_f("of.bull_div"), _c("close", ">", "open")], [_f("of.bear_div"), _c("close", "<", "open")],
           {"type": "level_expr", "long_expr": "lowest(low, 3) - 0.1 * atr14", "short_expr": "highest(high, 3) + 0.1 * atr14"}),
          ("Order flow: aggressive initiative",
           "Pure order flow momentum. A candle with at least 30% net aggressive buying on 2x average volume that closes above the prior "
           "20-bar high; short mirrored. 07–16 UTC.",
           [_f("of.aggressive_buy"), _e("close > highest(high, 20)[1]")], [_f("of.aggressive_sell"), _e("close < lowest(low, 20)[1]")],
           {"type": "atr", "value": 1.5}),
      ]],
    base(name="Multi-timeframe trend pullback", description="4h EMA 50 slope defines the trend; enter 1h pullbacks to the 20 EMA in that direction.",
         timeframe="1h",
         indicators=[{"id": "h4ema", "type": "EMA", "params": {"period": 50}, "timeframe": "4h"},
                     {"id": "pb", "type": "PULLBACK", "params": {"fast": 20, "slow": 50}}],
         long_entry=_g("AND", _f("pb.long"), _c("close", ">", "h4ema"), _e("h4ema > h4ema[4]")),
         short_entry=_g("AND", _f("pb.short"), _c("close", "<", "h4ema"), _e("h4ema < h4ema[4]"))),
    base(name="Custom Python: z-score reversion", description="Example of a custom Python module running in the sandbox.", mode="code",
         code='''# Custom strategy module. Runs in an isolated subprocess (no network, no files).
# Available: np, pd, math, ta (indicator helpers: ta.rsi(df, period=14), ta.atr(df), ta.ema(df, period=20) ...)
# generate(df) receives OHLCV bars up to the current bar and must be CAUSAL
# (never use shift(-n) or future rows). The look-ahead audit will flag leaks.

def generate(df):
    mean = df.close.rolling(50).mean()
    sd = df.close.rolling(50).std()
    z = (df.close - mean) / sd
    rsi = ta.rsi(df, period=14)
    long_entry = (z < -2.0) & (z.shift(1) >= -2.0) & (rsi < 35)
    short_entry = (z > 2.0) & (z.shift(1) <= 2.0) & (rsi > 65)
    long_exit = z > 0
    short_exit = z < 0
    return {
        "long_entry": long_entry, "short_entry": short_entry,
        "long_exit": long_exit, "short_exit": short_exit,
        "plots": {"mean": mean},          # optional overlays
        # optional: "stop": array of stop levels, "target": array of target levels
    }
'''),
]
