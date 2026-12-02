import numpy as np
import pytest

from conftest import make_bars
from quantlab.engine.backtest import ExecutionConfig, compute_size, run_backtest
from quantlab.strategy.compiler import Signals


def sig(df, le=(), se=(), lx=(), sx=()):
    n = len(df)

    def arr(ix):
        a = np.zeros(n, bool)
        a[list(ix)] = True
        return a

    return Signals(df.index, arr(le), arr(se), arr(lx), arr(sx), {})


NOCOST = dict(instrument="STOCK", spread=0.0, slippage=0.0, commission_per_unit=0.0, point_value=1.0, initial_capital=100_000)
SPEC = {"risk": {"stop": {"type": "points", "value": 2.0}, "target": {"type": "r_multiple", "value": 2.0}},
        "sizing": {"method": "fixed_fractional", "risk_pct": 1.0}}

FLAT = (100, 100.5, 99.5, 100)


def test_entry_next_open_and_target():
    df = make_bars([FLAT, FLAT, (100, 101, 99.5, 100.5), (100.5, 105, 100.2, 104.5), FLAT])
    res = run_backtest(df, sig(df, le=[1]), SPEC, ExecutionConfig(**NOCOST))
    assert len(res.trades) == 1
    t = res.trades[0]
    assert t.entry_idx == 2 and t.entry_price == 100.0  # signal at close of bar 1 -> open of bar 2
    assert t.stop_initial == 98.0 and t.target == 104.0
    assert t.exit_reason == "target" and t.exit_price == 104.0 and t.exit_idx == 3
    assert t.units == pytest.approx(500)  # 1% of 100k / 2 points
    assert t.pnl_net == pytest.approx(2000)
    assert t.r_multiple == pytest.approx(2.0)


def test_ambiguous_bar_is_conservative():
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (100, 105, 97, 101), FLAT])
    res = run_backtest(df, sig(df, le=[1]), SPEC, ExecutionConfig(**NOCOST))
    t = res.trades[0]
    assert t.exit_reason == "stop" and t.r_multiple == pytest.approx(-1.0) and t.ambiguous_bar
    assert res.diagnostics["ambiguous_bars"] == 1
    # path heuristic: up bar (close>open) assumed O-L-H-C -> stop first for a long as well
    res2 = run_backtest(df, sig(df, le=[1]), SPEC, ExecutionConfig(**NOCOST, intrabar="ohlc_path"))
    assert res2.trades[0].exit_reason == "stop"
    df3 = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (100, 105, 97, 99), FLAT])  # down bar: O-H-L-C -> target first
    res3 = run_backtest(df3, sig(df3, le=[1]), SPEC, ExecutionConfig(**NOCOST, intrabar="ohlc_path"))
    assert res3.trades[0].exit_reason == "target"


def test_entry_bar_range_counts():
    # stop touched inside the entry bar itself
    df = make_bars([FLAT, FLAT, (100, 100.5, 97.5, 99), FLAT])
    res = run_backtest(df, sig(df, le=[1]), SPEC, ExecutionConfig(**NOCOST))
    assert res.trades[0].exit_idx == 2 and res.trades[0].exit_reason == "stop"


def test_gap_through_stop_fills_at_open():
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (95, 96, 94, 95.5), FLAT])
    res = run_backtest(df, sig(df, le=[1]), SPEC, ExecutionConfig(**NOCOST))
    t = res.trades[0]
    assert t.exit_reason == "stop_gap" and t.exit_price == 95.0
    assert t.r_multiple == pytest.approx(-2.5)


def test_costs_spread_slippage_commission():
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (100, 100.2, 97, 97.5), FLAT])
    ex = ExecutionConfig(instrument="STOCK", spread=0.2, slippage=0.1, commission_per_unit=1.0, point_value=1.0)
    spec = {**SPEC, "sizing": {"method": "fixed_units", "units": 10}}
    t = run_backtest(df, sig(df, le=[1]), spec, ex).trades[0]
    assert t.entry_price == pytest.approx(100.2)
    assert t.stop_initial == pytest.approx(98.2)
    assert t.exit_price == pytest.approx(98.0)
    assert t.commission == pytest.approx(20.0)
    assert t.pnl_net == pytest.approx(-22.0 - 20.0)
    assert t.r_multiple == pytest.approx(-42.0 / 20.0)


def test_short_trade():
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (100, 100.5, 95.5, 96), FLAT])
    t = run_backtest(df, sig(df, se=[1]), SPEC, ExecutionConfig(**NOCOST)).trades[0]
    assert t.direction == "short" and t.stop_initial == 102 and t.target == 96 and t.exit_reason == "target"
    assert t.r_multiple == pytest.approx(2.0)


def test_no_duplicate_entries_and_max_trades():
    rows = [FLAT] * 30
    df = make_bars(rows)
    s = sig(df, le=range(0, 29))
    spec = {"risk": {"stop": {"type": "points", "value": 5}, "target": {"type": "none"}, "max_bars": 3},
            "sizing": {"method": "fixed_units", "units": 1}}
    res = run_backtest(df, s, spec, ExecutionConfig(**NOCOST))
    # never more than one position: each trade starts after the previous one ended
    for a, b in zip(res.trades, res.trades[1:]):
        assert b.entry_idx > a.exit_idx or (b.entry_idx == a.exit_idx and a.exit_reason == "time_exit")
    assert res.diagnostics["ignored_in_position"] > 0
    res2 = run_backtest(df, s, spec, ExecutionConfig(**NOCOST, max_trades=2))
    assert len(res2.trades) == 2 and res2.diagnostics["stopped_at_sample_size"]


def test_signal_on_last_bar_does_not_trade():
    df = make_bars([FLAT] * 5)
    res = run_backtest(df, sig(df, le=[4]), SPEC, ExecutionConfig(**NOCOST))
    assert res.trades == []


def test_exit_signal_next_open():
    df = make_bars([FLAT, FLAT, (100, 101, 99.5, 100.5), (101, 101.5, 100.5, 101), (101.2, 102, 101, 101.5), FLAT])
    spec = {**SPEC, "risk": {"stop": {"type": "points", "value": 2}, "target": {"type": "none"}}}
    t = run_backtest(df, sig(df, le=[1], lx=[3]), spec, ExecutionConfig(**NOCOST)).trades[0]
    assert t.exit_idx == 4 and t.exit_price == 101.2 and t.exit_reason == "signal_exit"


def test_breakeven_move():
    df = make_bars([FLAT, FLAT, (100, 102.5, 99.8, 102), (102, 102.2, 99.5, 99.8), FLAT])
    spec = {"risk": {"stop": {"type": "points", "value": 2}, "target": {"type": "r_multiple", "value": 3},
                     "breakeven": {"enabled": True, "trigger_r": 1.0, "offset_r": 0.0}}, "sizing": {"method": "fixed_units", "units": 1}}
    t = run_backtest(df, sig(df, le=[1]), spec, ExecutionConfig(**NOCOST)).trades[0]
    assert t.exit_reason == "breakeven_stop" and t.exit_price == pytest.approx(100.0) and t.r_multiple == pytest.approx(0.0)


def test_trailing_stop():
    df = make_bars([FLAT, FLAT, (100, 103, 99.9, 102.5), (102.5, 106, 102, 105.5), (105.5, 105.6, 102, 102.5), FLAT])
    spec = {"risk": {"stop": {"type": "points", "value": 2}, "target": {"type": "none"},
                     "trailing": {"enabled": True, "type": "r", "value": 1.0, "activate_r": 0.0}}, "sizing": {"method": "fixed_units", "units": 1}}
    t = run_backtest(df, sig(df, le=[1]), spec, ExecutionConfig(**NOCOST)).trades[0]
    # after bar 3 extreme=106 -> stop 104; bar 4 low 102 hits 104
    assert t.exit_reason == "trailing_stop" and t.exit_price == pytest.approx(104.0) and t.r_multiple == pytest.approx(2.0)


def test_position_sizing_methods():
    assert compute_size({"method": "fixed_units", "units": 3}, 1e5, 2, 1, 100, 1, 1e5) == 3
    assert compute_size({"method": "fixed_fractional", "risk_pct": 2}, 50_000, 5, 1, 100, 10, 1e5) == pytest.approx(20)
    assert compute_size({"method": "fixed_fractional", "risk_pct": 1, "lot_step": 1}, 10_000, 3, 1, 100, 20, 1e5) == 1
    assert compute_size({"method": "volatility", "vol_pct": 1}, 100_000, 5, 4, 100, 50, 1e5) == pytest.approx(5)
    assert compute_size({"method": "custom", "formula": "equity * 0.01 / (risk_per_unit * point_value) / 2"}, 100_000, 2, 1, 100, 1, 1e5) == pytest.approx(250)
    assert compute_size({"method": "fixed_fractional", "risk_pct": 1, "max_units": 10}, 1e6, 1, 1, 1, 1, 1e5) == 10


def test_compounding_uses_realised_equity():
    df = make_bars([FLAT, FLAT, (100, 104.5, 99.5, 104), FLAT, (100, 104.5, 99.5, 104), FLAT])
    res = run_backtest(df, sig(df, le=[1, 3]), SPEC, ExecutionConfig(**NOCOST))
    assert len(res.trades) == 2
    assert res.trades[1].equity_before == pytest.approx(102_000)
    assert res.trades[1].units == pytest.approx(1020 / 2)


def test_target_gap_not_credited_better_open():
    # short, target 96; next bar opens at 94 (beyond target) -> fill at target price, not the better open
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (94, 95, 93.5, 94.5), FLAT])
    t = run_backtest(df, sig(df, se=[1]), SPEC, ExecutionConfig(**NOCOST)).trades[0]
    assert t.exit_reason == "target" and t.exit_price == pytest.approx(96.0) and t.r_multiple == pytest.approx(2.0)


def test_target_gap_with_stop_touch_is_conservative():
    # bad-print bar: opens beyond the short target but its high also takes out the stop -> stop first
    df = make_bars([FLAT, FLAT, (100, 100.5, 99.5, 100), (94, 102.5, 94, 102), FLAT])
    res = run_backtest(df, sig(df, se=[1]), SPEC, ExecutionConfig(**NOCOST))
    t = res.trades[0]
    assert t.exit_reason == "stop" and t.r_multiple == pytest.approx(-1.0) and t.ambiguous_bar
    assert res.diagnostics["gap_target_bars"] == 1
    # MFE includes favourable excursions on the exit bar
    assert t.mfe_r >= 0


def test_suspect_print_flagged():
    from quantlab.data.loader import clean_ohlcv
    rows = [(100 + i * 0.01, 100.3 + i * 0.01, 99.8 + i * 0.01, 100.1 + i * 0.01) for i in range(80)]
    rows[60] = (90.0, 100.9, 90.0, 100.8)  # spike open that instantly reverts
    _, rep = clean_ohlcv(make_bars(rows, freq="5min"), "5m")
    assert rep.suspect_prints == 1 and "likely bad prints" in " ".join(rep.warnings)


def test_dukascopy_record_decoding():
    """Decoder for Dukascopy .bi5 candle files (LZMA 'alone' + 24-byte big-endian records)."""
    import lzma
    import struct
    from datetime import datetime
    from quantlab.data.providers import DukascopyProvider
    recs = struct.pack(">IIIIIf", 0, 2050120, 2050500, 2049800, 2051000, 12.5) + struct.pack(">IIIIIf", 60, 2050500, 2050700, 2050100, 2050900, 3.0)
    raw = lzma.compress(recs, format=lzma.FORMAT_ALONE)
    rows = DukascopyProvider.decode(raw, datetime(2024, 1, 15), 1000)
    assert rows[0][1:] == (2050.12, 2051.0, 2049.8, 2050.5, 12.5)  # open, high, low, close, volume
    assert rows[1][0] - rows[0][0] == 60 and rows[1][4] == 2050.7
    import calendar
    assert rows[0][0] == calendar.timegm((2024, 1, 15, 0, 0, 0))


def test_metatrader_exports_parse():
    from quantlab.data.loader import read_csv_bytes
    mt5 = ("<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>\n"
           "2024.07.15\t10:00:00\t2050.1\t2051\t2049.8\t2050.5\t120\t0\t15\n2024.07.15\t10:05:00\t2050.5\t2050.9\t2050.1\t2050.7\t98\t0\t15\n")
    d = read_csv_bytes(mt5.encode(), "MT_SERVER")
    assert str(d.index[0]) == "2024-07-15 07:00:00" and d.volume.iloc[0] == 120
    mt4 = "2024.01.15,10:00,1,2,0.5,1.5,7\n2024.01.15,10:05,1,2,0.5,1.5,8\n"
    d = read_csv_bytes(mt4.encode(), "MT_SERVER")
    assert str(d.index[0]) == "2024-01-15 08:00:00" and d.volume.iloc[1] == 8
