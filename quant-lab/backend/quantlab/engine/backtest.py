"""Event-driven, bar-by-bar backtesting engine.

Timing model (no look-ahead):
  * strategy signals are evaluated with information up to the CLOSE of bar i
  * market orders created at the close of bar i fill at the OPEN of bar i+1
  * protective stops / targets are resting orders checked against bar ranges
  * trailing-stop and break-even adjustments use bar i's range and take effect
    from bar i+1 (the order of highs/lows inside a bar is unknown)

Intrabar ambiguity: if a bar's range contains both the stop and the target the
engine assumes the STOP filled first (``intrabar = "conservative"``, default).
``"ohlc_path"`` instead assumes O→L→H→C for up bars and O→H→L→C for down bars.

Costs: half the spread is paid on every fill, slippage (price units) is paid on
market and stop fills, commission is charged per unit and/or as % of notional
on both sides. R-multiples are NET of all costs and measured against the
initial risk ``|entry fill - initial stop| × units × point value``.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd

from ..instruments import get_instrument
from ..strategy.compiler import Signals
from ..strategy.expr import Evaluator, ExprError
from ..strategy.indicators import rma, true_range


@dataclass
class ExecutionConfig:
    instrument: str = "STOCK"
    point_value: float | None = None
    spread: float | None = None  # full spread, price units
    slippage: float = 0.0  # price units per market/stop fill
    commission_per_unit: float | None = None  # currency per unit per side
    commission_pct: float | None = None  # % of notional per side (None = instrument default)
    initial_capital: float = 100_000.0
    intrabar: str = "conservative"
    max_trades: int | None = None
    close_at_end: bool = True
    cost_multiplier: float = 1.0  # used by cost-sensitivity analysis

    def resolved(self) -> dict:
        spec = get_instrument(self.instrument)
        m = self.cost_multiplier
        return {
            "point_value": self.point_value if self.point_value is not None else spec.point_value,
            "spread": (self.spread if self.spread is not None else spec.default_spread) * m,
            "slippage": self.slippage * m,
            "commission_per_unit": (self.commission_per_unit if self.commission_per_unit is not None else spec.default_commission) * m,
            "commission_pct": (self.commission_pct if self.commission_pct is not None else spec.default_commission_pct) * m,
            "tick_size": spec.tick_size,
        }


@dataclass
class Trade:
    id: int
    direction: str
    signal_time: str
    entry_time: str
    entry_idx: int
    entry_price: float
    exit_time: str
    exit_idx: int
    exit_price: float
    exit_reason: str
    stop_initial: float
    stop_final: float
    target: float | None
    units: float
    risk_amount: float
    pnl_gross: float
    commission: float
    spread_cost: float
    slippage_cost: float
    pnl_net: float
    r_multiple: float
    bars_held: int
    duration_hours: float
    mfe_r: float
    mae_r: float
    equity_before: float
    equity_after: float
    ambiguous_bar: bool
    entry_atr: float
    return_pct: float


@dataclass
class BacktestResult:
    trades: list[Trade]
    equity: np.ndarray  # mark-to-market equity at each bar close
    index: pd.DatetimeIndex
    diagnostics: dict
    exec_resolved: dict
    last_bar: int  # index of the last processed bar (sample-size cut-off)
    open_position: dict | None = None

    def trades_df(self) -> pd.DataFrame:
        return pd.DataFrame([asdict(t) for t in self.trades])


def _round_units(u: float, step: float) -> float:
    if step <= 0:
        return u
    return math.floor(u / step + 1e-9) * step


def compute_size(sizing: dict, equity: float, risk_per_unit: float, atr: float, price: float, pv: float, initial_capital: float) -> float:
    method = sizing.get("method", "fixed_fractional")
    if method == "fixed_units":
        u = float(sizing.get("units", 1))
    elif method == "fixed_fractional":
        risk_cash = equity * float(sizing.get("risk_pct", 1.0)) / 100.0
        u = risk_cash / (risk_per_unit * pv) if risk_per_unit > 0 else 0.0
    elif method == "volatility":
        budget = equity * float(sizing.get("vol_pct", 1.0)) / 100.0
        u = budget / (atr * pv) if atr and atr > 0 else 0.0
    elif method == "custom":
        expr = sizing.get("formula") or "1"
        ns = {k: np.array([v]) for k, v in dict(equity=equity, risk_per_unit=risk_per_unit, atr=atr, price=price,
                                                   point_value=pv, initial_capital=initial_capital).items()}
        try:
            u = float(Evaluator(ns, 1).eval(expr)[0])
        except ExprError as e:
            raise ValueError(f"Sizing formula error: {e}") from e
    else:
        raise ValueError(f"Unknown sizing method {method}")
    if not np.isfinite(u):
        u = 0.0
    mx = sizing.get("max_units")
    if mx:
        u = min(u, float(mx))
    u = _round_units(max(u, 0.0), float(sizing.get("lot_step", 0) or 0))
    mn = float(sizing.get("min_units", 0) or 0)
    return u if u >= max(mn, 1e-12) else 0.0


def run_backtest(df: pd.DataFrame, sig: Signals, spec: dict, ex: ExecutionConfig, start_idx: int = 0, end_idx: int | None = None) -> BacktestResult:
    o = df.open.to_numpy(float)
    h = df.high.to_numpy(float)
    l = df.low.to_numpy(float)
    c = df.close.to_numpy(float)
    times = df.index
    n = len(df)
    end = n if end_idx is None else min(end_idx, n)
    R = ex.resolved()
    pv, spread, slip = R["point_value"], R["spread"], R["slippage"]
    cpu, cpct = R["commission_per_unit"], R["commission_pct"] / 100.0
    half = spread / 2.0

    risk = spec.get("risk") or {}
    sizing = spec.get("sizing") or {"method": "fixed_fractional", "risk_pct": 1.0}
    st = risk.get("stop") or {"type": "atr", "value": 2.0}
    tg = risk.get("target") or {"type": "r_multiple", "value": 2.0}
    trail = risk.get("trailing") or {}
    be = risk.get("breakeven") or {}
    max_bars = int(risk.get("max_bars") or 0)
    exit_opp = bool(risk.get("exit_on_opposite", False))
    atr_period = int(st.get("atr_period", 14) or 14)
    atr = rma(true_range(df), atr_period).to_numpy(float)
    trail_atr = rma(true_range(df), int(trail.get("atr_period", atr_period) or atr_period)).to_numpy(float)
    dt_hours = np.diff(times.as_unit("ns").asi8) / 3.6e12 if n > 1 else np.array([0.0])

    le, se, lx, sx = sig.long_entry, sig.short_entry, sig.long_exit, sig.short_exit
    diag = {"signals_long": int(le[start_idx:end].sum()), "signals_short": int(se[start_idx:end].sum()),
            "ignored_in_position": 0, "conflicting_signals": 0, "skipped_invalid_stop": 0, "skipped_zero_size": 0,
            "skipped_no_atr": 0, "ambiguous_bars": 0, "gap_stop_fills": 0, "gap_target_bars": 0, "closed_at_end": 0, "stopped_at_sample_size": False}

    equity_real = ex.initial_capital
    eq = np.full(n, np.nan)
    trades: list[Trade] = []
    pos: dict | None = None
    pend_entry: tuple[int, int] | None = None  # (direction, signal bar)
    pend_exit: str | None = None
    last = start_idx - 1
    max_trades = ex.max_trades

    def stop_level(d: int, i_sig: int, fill: float):
        t = st.get("type", "atr")
        v = float(st.get("value", 2.0) or 0)
        if t == "atr":
            a = atr[i_sig]
            if not np.isfinite(a) or a <= 0:
                return None, "no_atr"
            return fill - d * v * a, None
        if t == "percent":
            return fill * (1 - d * v / 100.0), None
        if t == "points":
            return fill - d * v, None
        if t in ("level_expr", "code") and sig.stop_level is not None:
            lv = sig.stop_level["long" if d == 1 else "short"][i_sig]
            buf = float(st.get("buffer_atr", 0) or 0) * (atr[i_sig] if np.isfinite(atr[i_sig]) else 0)
            return (lv - d * buf) if np.isfinite(lv) else None, None
        raise ValueError(f"Unsupported stop type {t}")

    def target_level(d: int, i_sig: int, fill: float, rpu: float):
        t = tg.get("type", "r_multiple")
        v = float(tg.get("value", 0) or 0)
        if t == "none":
            return None
        if t == "r_multiple":
            return fill + d * v * rpu
        if t == "atr":
            return fill + d * v * atr[i_sig] if np.isfinite(atr[i_sig]) else None
        if t == "percent":
            return fill * (1 + d * v / 100.0)
        if t == "points":
            return fill + d * v
        if t in ("level_expr", "code") and sig.target_level is not None:
            lv = sig.target_level["long" if d == 1 else "short"][i_sig]
            return lv if np.isfinite(lv) and (lv - fill) * d > 0 else None
        raise ValueError(f"Unsupported target type {t}")

    def close_pos(i: int, raw_price: float, reason: str, kind: str):
        """kind: market | stop | limit | close"""
        nonlocal pos, equity_real
        d = pos["dir"]
        # excursions include the move to the exit price on the exit bar
        pos["mfe"] = max(pos["mfe"], (raw_price - pos["fill"]) * d)
        pos["mae"] = max(pos["mae"], (pos["fill"] - raw_price) * d)
        cost_px = half + (slip if kind in ("market", "stop", "close") else 0.0)
        fill = raw_price - d * cost_px
        u = pos["units"]
        comm_exit = cpu * u + cpct * fill * u * pv
        gross_mid = (raw_price - pos["mid_entry"]) * d * u * pv
        pnl_gross = (fill - pos["fill"]) * d * u * pv  # after spread/slippage
        commission = pos["comm_entry"] + comm_exit
        pnl_net = pnl_gross - commission
        spread_cost = (half * 2) * u * pv
        slip_cost = (pos["slip_entry"] + (slip if kind in ("market", "stop", "close") else 0.0)) * u * pv
        risk_amt = pos["rpu"] * u * pv
        r_mult = pnl_net / risk_amt if risk_amt > 0 else 0.0
        eb = equity_real
        equity_real += pnl_net
        ei = pos["entry_idx"]
        trades.append(Trade(
            id=len(trades) + 1, direction="long" if d == 1 else "short", signal_time=str(times[pos["sig_idx"]]),
            entry_time=str(times[ei]), entry_idx=int(ei), entry_price=float(pos["fill"]), exit_time=str(times[i]), exit_idx=int(i),
            exit_price=float(fill), exit_reason=reason, stop_initial=float(pos["stop0"]), stop_final=float(pos["stop"]),
            target=None if pos["target"] is None else float(pos["target"]), units=float(u), risk_amount=float(risk_amt),
            pnl_gross=float(gross_mid), commission=float(commission), spread_cost=float(spread_cost), slippage_cost=float(slip_cost),
            pnl_net=float(pnl_net), r_multiple=float(r_mult), bars_held=int(i - ei + 1),
            duration_hours=float((times[i].value - times[ei].value) / 3.6e12 + (dt_hours[min(i, len(dt_hours) - 1)] if len(dt_hours) else 0)),
            mfe_r=float(pos["mfe"] / pos["rpu"]) if pos["rpu"] > 0 else 0.0, mae_r=float(pos["mae"] / pos["rpu"]) if pos["rpu"] > 0 else 0.0,
            equity_before=float(eb), equity_after=float(equity_real), ambiguous_bar=bool(pos["ambiguous"]),
            entry_atr=float(atr[pos["sig_idx"]]) if np.isfinite(atr[pos["sig_idx"]]) else float("nan"),
            return_pct=float(100 * pnl_net / eb) if eb > 0 else 0.0,
        ))
        pos = None

    for i in range(start_idx, end):
        last = i
        # ---------------------------------------------------------- open: pending market orders
        if pos is not None and pend_exit:
            close_pos(i, o[i], pend_exit, "market")
        pend_exit = None
        if pend_entry is not None and pos is None:
            d, i_sig = pend_entry
            fill = o[i] + d * (half + slip)
            stop0, why = stop_level(d, i_sig, fill)
            if why == "no_atr":
                diag["skipped_no_atr"] += 1
            elif stop0 is None or not np.isfinite(stop0) or (fill - stop0) * d <= 0:
                diag["skipped_invalid_stop"] += 1
            else:
                rpu = abs(fill - stop0)
                units = compute_size(sizing, equity_real, rpu, atr[i_sig], fill, pv, ex.initial_capital)
                if units <= 0:
                    diag["skipped_zero_size"] += 1
                else:
                    tgt = target_level(d, i_sig, fill, rpu)
                    pos = {"dir": d, "sig_idx": i_sig, "entry_idx": i, "fill": fill, "mid_entry": o[i], "units": units,
                           "stop": stop0, "stop0": stop0, "target": tgt, "rpu": rpu, "mfe": 0.0, "mae": 0.0,
                           "comm_entry": cpu * units + cpct * fill * units * pv, "slip_entry": slip, "ambiguous": False,
                           "be_done": False, "extreme": fill}
        pend_entry = None

        # ---------------------------------------------------------- intrabar: resting stop / target
        if pos is not None:
            d = pos["dir"]
            stop, tgt = pos["stop"], pos["target"]
            fresh = pos["entry_idx"] == i
            if not fresh and (o[i] - stop) * d <= 0:  # gapped through the stop
                diag["gap_stop_fills"] += 1
                close_pos(i, o[i], "stop_gap", "stop")
            else:
                # A bar that OPENS beyond the target is not credited with the better open price: the
                # limit order is filled at its own price, and if the same bar also touched the stop the
                # bar is treated as ambiguous (stop first by default). Gaps in vendor data are often
                # missing bars or bad prints, so the favourable gap is never assumed.
                if not fresh and tgt is not None and (o[i] - tgt) * d >= 0:
                    diag["gap_target_bars"] += 1
                stop_hit = (l[i] <= stop) if d == 1 else (h[i] >= stop)
                tgt_hit = tgt is not None and ((h[i] >= tgt) if d == 1 else (l[i] <= tgt))
                if stop_hit and tgt_hit:
                    diag["ambiguous_bars"] += 1
                    pos["ambiguous"] = True
                    stop_first = True
                    if ex.intrabar == "ohlc_path":
                        up_bar = c[i] >= o[i]
                        # up bar: O-L-H-C (low first); down bar: O-H-L-C (high first)
                        stop_first = up_bar if d == 1 else not up_bar
                    if stop_first:
                        close_pos(i, stop, "stop" if pos["stop"] == pos["stop0"] else "trailing_stop", "stop")
                    else:
                        close_pos(i, tgt, "target", "limit")
                elif stop_hit:
                    reason = "stop"
                    if pos["stop"] != pos["stop0"]:
                        reason = "breakeven_stop" if pos["be_done"] and abs(pos["stop"] - pos["be_level"]) < 1e-12 else "trailing_stop"
                    close_pos(i, stop, reason, "stop")
                elif tgt_hit:
                    close_pos(i, tgt, "target", "limit")

        # ---------------------------------------------------------- close: update position state
        if pos is not None:
            d = pos["dir"]
            fav = (h[i] - pos["fill"]) if d == 1 else (pos["fill"] - l[i])
            adv = (pos["fill"] - l[i]) if d == 1 else (h[i] - pos["fill"])
            pos["mfe"] = max(pos["mfe"], fav)
            pos["mae"] = max(pos["mae"], adv)
            pos["extreme"] = max(pos["extreme"], h[i]) if d == 1 else min(pos["extreme"], l[i])
            rpu = pos["rpu"]
            if be.get("enabled") and not pos["be_done"] and pos["mfe"] >= float(be.get("trigger_r", 1.0)) * rpu:
                lvl = pos["fill"] + d * float(be.get("offset_r", 0.0)) * rpu
                if (lvl - pos["stop"]) * d > 0:
                    pos["stop"] = lvl
                pos["be_done"] = True
                pos["be_level"] = pos["stop"]
            if trail.get("enabled") and pos["mfe"] >= float(trail.get("activate_r", 0.0)) * rpu:
                tt = trail.get("type", "atr")
                v = float(trail.get("value", 2.0))
                if tt == "atr":
                    dist = v * trail_atr[i] if np.isfinite(trail_atr[i]) else None
                elif tt == "percent":
                    dist = pos["extreme"] * v / 100.0
                else:  # "r"
                    dist = v * rpu
                if dist is not None:
                    lvl = pos["extreme"] - d * dist
                    if (lvl - pos["stop"]) * d > 0:
                        pos["stop"] = lvl
            if max_bars and (i - pos["entry_idx"] + 1) >= max_bars:
                pend_exit = "time_exit"
            elif (d == 1 and (lx[i] or (exit_opp and se[i]))) or (d == -1 and (sx[i] or (exit_opp and le[i]))):
                pend_exit = "signal_exit" if ((d == 1 and lx[i]) or (d == -1 and sx[i])) else "opposite_signal"

        # ---------------------------------------------------------- mark-to-market equity
        if pos is not None:
            eq[i] = equity_real + (c[i] - pos["fill"]) * pos["dir"] * pos["units"] * pv - pos["comm_entry"]
        else:
            eq[i] = equity_real

        if max_trades and len(trades) >= max_trades and pos is None:
            diag["stopped_at_sample_size"] = True
            break

        # ---------------------------------------------------------- new entries (one position at a time)
        if i + 1 < end:
            want_l, want_s = bool(le[i]), bool(se[i])
            if want_l and want_s:
                diag["conflicting_signals"] += 1
            elif want_l or want_s:
                d = 1 if want_l else -1
                if pos is None:
                    pend_entry = (d, i)
                elif pend_exit and pos["dir"] != d and exit_opp:
                    pend_entry = (d, i)  # reverse: exit then enter at the next open
                else:
                    diag["ignored_in_position"] += 1

    open_info = None
    if pos is not None:
        if ex.close_at_end:
            diag["closed_at_end"] = 1
            close_pos(last, c[last], "end_of_data", "close")
            eq[last] = equity_real
        else:
            open_info = {k: (float(v) if isinstance(v, (int, float, np.floating)) else v) for k, v in pos.items()}
    eqs = pd.Series(eq).ffill().fillna(ex.initial_capital).to_numpy()
    return BacktestResult(trades, eqs, times, diag, R, last, open_info)
