"""Quant Lab REST API."""
from __future__ import annotations

import copy
import io
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import db, jobs
from ..analytics import montecarlo as mcmod
from ..analytics import optimize as opt
from ..analytics.bundle import _clean, build_bundle
from ..analytics.inference import compare_two
from ..analytics.metrics import METRIC_DOCS, compute_metrics
from ..analytics.portfolio import build_portfolio
from ..analytics.regime import DEFAULTS as REGIME_DEFAULTS
from ..analytics.regime import regime_analysis
from ..data import providers
from ..data.loader import DataValidationError, clean_ohlcv, data_hash, read_csv_bytes, resample_ohlcv
from ..engine.runner import exec_from_dict, lookahead_audit, prepare_frame, range_indices, run
from ..instruments import INSTRUMENTS, TIMEFRAMES, tf_seconds
from ..reports import build_pdf, trades_csv
from ..strategy import indicators as ind
from ..strategy.compiler import StrategyError, eval_condition
from ..strategy.expr import Evaluator, ExprError, FUNCS
from ..strategy.sandbox import SandboxError, isolation_status
from ..strategy.templates import TEMPLATES

app = FastAPI(title="Quant Lab", version=db.ENGINE_VERSION)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

USER_ERRORS = (StrategyError, ExprError, SandboxError, DataValidationError, ValueError, KeyError, providers.ProviderError)


@app.exception_handler(Exception)
async def _err(request, exc):
    if isinstance(exc, HTTPException):
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    code = 400 if isinstance(exc, USER_ERRORS) else (404 if isinstance(exc, FileNotFoundError) else 500)
    return JSONResponse({"detail": f"{exc}" if code != 500 else f"Internal error: {type(exc).__name__}: {exc}"}, status_code=code)


def S():
    return db.SessionLocal()


def _get(model, oid):
    with S() as s:
        o = s.get(model, oid)
        if not o:
            raise HTTPException(404, f"{model.__name__} {oid} not found")
        return o


# ================================================================== meta
@app.get("/api/health")
def health():
    return {"ok": True, "version": db.ENGINE_VERSION}


@app.get("/api/meta")
def meta():
    return {
        "instruments": {k: v.to_dict() for k, v in INSTRUMENTS.items()},
        "timeframes": list(TIMEFRAMES),
        "indicators": ind.catalog(),
        "expression_functions": sorted(FUNCS),
        "providers": [p.info().__dict__ for p in providers.PROVIDERS.values()],
        "objectives": opt.OBJECTIVES,
        "metric_docs": METRIC_DOCS,
        "sandbox": {k: v for k, v in isolation_status().items() if k != "prefix"},
        "regime_defaults": REGIME_DEFAULTS,
        "engine_version": db.ENGINE_VERSION,
    }


# ================================================================== datasets
def _store_dataset(df: pd.DataFrame, name: str, symbol: str, instrument: str, timeframe: str, source: str, parent: str | None = None) -> dict:
    df, rep = clean_ohlcv(df, timeframe)
    if len(df) < 50:
        raise ValueError(f"Only {len(df)} valid bars after cleaning; at least 50 are needed")
    ds = db.Dataset(id=db.new_id("ds"), name=name or f"{symbol} {timeframe}", symbol=symbol, instrument=instrument.upper(), timeframe=timeframe,
                    source=source, rows=len(df), start=str(df.index[0]), end=str(df.index[-1]), data_hash=data_hash(df), quality=rep.to_dict(), parent_id=parent)
    db.save_frame(ds.id, df)
    with S() as s:
        s.add(ds)
        s.commit()
    return ds.to_dict()


@app.get("/api/datasets")
def list_datasets():
    with S() as s:
        return [d.to_dict() for d in s.query(db.Dataset).order_by(db.Dataset.created_at.desc()).all()]


@app.post("/api/datasets/upload")
async def upload_dataset(file: UploadFile = File(...), symbol: str = Form(...), instrument: str = Form("STOCK"), timeframe: str = Form(""),
                         name: str = Form(""), source_tz: str = Form("UTC")):
    raw = await file.read()
    if len(raw) > 500 * 2**20:
        raise ValueError("File larger than 500 MB")
    df = read_csv_bytes(raw, source_tz or "UTC")
    from ..data.loader import infer_timeframe
    tf = timeframe or infer_timeframe(df.sort_index().index)
    if tf not in TIMEFRAMES:
        raise ValueError(f"Could not infer a supported timeframe from the file; please choose one of {list(TIMEFRAMES)}")
    return _store_dataset(df, name or f"{symbol} {tf} (CSV)", symbol, instrument, tf, f"csv:{file.filename}")


class FetchReq(BaseModel):
    provider: str
    symbol: str
    timeframe: str
    start: str
    end: str
    instrument: str = "STOCK"
    name: str = ""


@app.post("/api/datasets/fetch")
def fetch_dataset(req: FetchReq):
    df = providers.fetch(req.provider, req.symbol, req.timeframe, datetime.fromisoformat(req.start), datetime.fromisoformat(req.end))
    return _store_dataset(df, req.name or f"{req.symbol} {req.timeframe} ({req.provider})", req.symbol, req.instrument, req.timeframe, f"{req.provider}:{req.symbol}")


class ResampleReq(BaseModel):
    timeframe: str


@app.post("/api/datasets/{ds_id}/resample")
def resample_dataset(ds_id: str, req: ResampleReq):
    d = _get(db.Dataset, ds_id)
    if tf_seconds(req.timeframe) <= tf_seconds(d.timeframe):
        raise ValueError("Target timeframe must be higher than the source timeframe")
    df = resample_ohlcv(db.load_frame(ds_id), req.timeframe)
    return _store_dataset(df, f"{d.symbol} {req.timeframe} (from {d.timeframe})", d.symbol, d.instrument, req.timeframe, f"resample:{ds_id}", parent=ds_id)


@app.patch("/api/datasets/{ds_id}")
def update_dataset(ds_id: str, body: dict):
    with S() as s:
        d = s.get(db.Dataset, ds_id)
        if not d:
            raise HTTPException(404, "not found")
        for k in ["name", "instrument"]:
            if k in body:
                setattr(d, k, body[k])
        s.commit()
        return d.to_dict()


@app.delete("/api/datasets/{ds_id}")
def delete_dataset(ds_id: str):
    with S() as s:
        d = s.get(db.Dataset, ds_id)
        if d:
            s.delete(d)
            s.commit()
    db.drop_frame(ds_id)
    return {"ok": True}


def _candles(df: pd.DataFrame) -> list:
    t = (df.index.as_unit("ns").asi8 // 10**9).tolist()
    return [list(x) for x in zip(t, df.open.tolist(), df.high.tolist(), df.low.tolist(), df.close.tolist(), df.volume.tolist())]


@app.get("/api/datasets/{ds_id}/candles")
def dataset_candles(ds_id: str, tf: str | None = None, start: str | None = None, end: str | None = None, limit: int = 20000):
    d = _get(db.Dataset, ds_id)
    df, tf2 = prepare_frame(db.load_frame(ds_id), d.timeframe, tf)
    s, e = range_indices(df.index, start, end)
    if e - s > limit:
        s = e - limit
    return {"timeframe": tf2, "candles": _candles(df.iloc[s:e]), "total": len(df), "first": str(df.index[0]), "last": str(df.index[-1])}


@app.get("/api/datasets/{ds_id}/summary")
def dataset_summary(ds_id: str):
    d = _get(db.Dataset, ds_id)
    df = db.load_frame(ds_id)
    r = np.log(df.close).diff().dropna()
    step = max(1, len(df) // 2000)
    gaps = np.diff(df.index.as_unit("ns").asi8) / 1e9 / tf_seconds(d.timeframe)
    return _clean({"dataset": d.to_dict(), "close": {"time": [str(x) for x in df.index[::step]], "value": df.close.iloc[::step].tolist()},
                   "returns": {"mean": float(r.mean()), "std": float(r.std()), "skew": float(r.skew()), "kurt": float(r.kurt()),
                               "hist": np.histogram(r.clip(r.quantile(0.001), r.quantile(0.999)), bins=80)[0].tolist(),
                               "edges": np.histogram_bin_edges(r.clip(r.quantile(0.001), r.quantile(0.999)), bins=80).tolist()},
                   "bars_per_weekday": df.groupby(df.index.dayofweek).size().reindex(range(7), fill_value=0).tolist(),
                   "bars_per_hour": df.groupby(df.index.hour).size().reindex(range(24), fill_value=0).tolist(),
                   "largest_gaps": sorted([{"after": str(df.index[i]), "bars": float(g)} for i, g in enumerate(gaps) if g > 1.5],
                                          key=lambda x: -x["bars"])[:15]})


# ================================================================== strategies
@app.get("/api/templates")
def templates():
    return TEMPLATES


@app.get("/api/strategies")
def list_strategies():
    with S() as s:
        return [x.to_dict() for x in s.query(db.Strategy).order_by(db.Strategy.updated_at.desc()).all()]


@app.post("/api/strategies")
def create_strategy(body: dict):
    spec = body.get("spec") or body
    st = db.Strategy(id=db.new_id("st"), name=spec.get("name") or "Untitled", description=spec.get("description", ""), spec=spec)
    with S() as s:
        s.add(st)
        s.commit()
        return st.to_dict()


@app.put("/api/strategies/{sid}")
def update_strategy(sid: str, body: dict):
    spec = body.get("spec") or body
    with S() as s:
        st = s.get(db.Strategy, sid)
        if not st:
            raise HTTPException(404, "not found")
        st.spec = spec
        st.name = spec.get("name") or st.name
        st.description = spec.get("description", "")
        st.version = (st.version or 1) + 1
        st.updated_at = db.now()
        s.commit()
        return st.to_dict()


@app.delete("/api/strategies/{sid}")
def delete_strategy(sid: str):
    with S() as s:
        st = s.get(db.Strategy, sid)
        if st:
            s.delete(st)
            s.commit()
    return {"ok": True}


class ValidateReq(BaseModel):
    spec: dict
    dataset_id: str | None = None


@app.post("/api/strategies/validate")
def validate_strategy(req: ValidateReq):
    if not req.dataset_id:
        return {"ok": True, "note": "Select a dataset to validate signals"}
    d = _get(db.Dataset, req.dataset_id)
    try:
        ctx_df, tf = prepare_frame(db.load_frame(req.dataset_id), d.timeframe, req.spec.get("timeframe"))
        from ..strategy.compiler import compile_strategy
        sig = compile_strategy(ctx_df, tf, req.spec)
    except USER_ERRORS as e:
        return {"ok": False, "error": str(e)}
    return {"ok": True, "bars": len(ctx_df), "long_entry": int(sig.long_entry.sum()), "short_entry": int(sig.short_entry.sum()),
            "long_exit": int(sig.long_exit.sum()), "short_exit": int(sig.short_exit.sum()), "series": sorted(sig.namespace)}


# ================================================================== backtests
class BacktestReq(BaseModel):
    strategy_id: str | None = None
    spec: dict | None = None
    dataset_id: str
    start: str | None = None
    end: str | None = None
    execution: dict = {}
    audit: bool = True
    seed: int = 7
    be_eps: float = 0.05
    notes: str | None = None


def execute_backtest(spec: dict, dataset_id: str, start, end, execution: dict, audit: bool = True, seed: int = 7, be_eps: float = 0.05,
                     strategy_id: str | None = None, strategy_version: int | None = None, notes: str | None = None, overfit: dict | None = None) -> dict:
    d = _get(db.Dataset, dataset_id)
    df = db.load_frame(dataset_id)
    execution = {"instrument": d.instrument, **{k: v for k, v in (execution or {}).items() if v is not None and v != ""}}
    ex = exec_from_dict(execution)
    ctx = run(df, d.timeframe, spec, ex, start, end)
    aud = lookahead_audit(df, d.timeframe, spec, start, end, checkpoints=8) if audit else None
    bundle = build_bundle(ctx, spec, ex, be_eps, aud, overfit)
    m = bundle["metrics"]
    bt = db.Backtest(id=db.new_id("bt"), strategy_id=strategy_id, strategy_name=spec.get("name") or "Untitled", strategy_version=strategy_version,
                     spec=spec, dataset_id=dataset_id, dataset_name=d.name, data_hash=d.data_hash, timeframe=ctx.tf,
                     execution={**ex.__dict__, "resolved": ctx.result.exec_resolved}, range_start=bundle["range"]["start"], range_end=bundle["range"]["end"],
                     seed=seed, classification=bundle["evaluation"]["classification"], notes=notes, engine_version=db.ENGINE_VERSION,
                     summary={k: m.get(k) for k in ["total_trades", "win_rate", "expectancy_r", "net_r", "profit_factor", "max_drawdown_r",
                                                     "max_drawdown_pct", "sharpe_annual", "sortino_annual", "net_profit", "return_pct", "sharpe_trade"]})
    db.save_result(bt.id, bundle)
    with S() as s:
        s.add(bt)
        s.commit()
    return {"backtest": bt.to_dict(), **bundle}


def _resolve_spec(strategy_id, spec):
    if strategy_id:
        st = _get(db.Strategy, strategy_id)
        return copy.deepcopy(st.spec), st.id, st.version
    if not spec:
        raise ValueError("Provide strategy_id or spec")
    return spec, None, None


@app.post("/api/backtests")
def create_backtest(req: BacktestReq):
    spec, sid, ver = _resolve_spec(req.strategy_id, req.spec)
    return execute_backtest(spec, req.dataset_id, req.start, req.end, req.execution, req.audit, req.seed, req.be_eps, sid, ver, req.notes)


@app.get("/api/backtests")
def list_backtests():
    with S() as s:
        return [b.to_dict() for b in s.query(db.Backtest).order_by(db.Backtest.created_at.desc()).all()]


@app.get("/api/backtests/{bid}")
def get_backtest(bid: str):
    bt = _get(db.Backtest, bid)
    return {"backtest": bt.to_dict(), **db.load_result(bid)}


@app.patch("/api/backtests/{bid}")
def patch_backtest(bid: str, body: dict):
    with S() as s:
        b = s.get(db.Backtest, bid)
        if not b:
            raise HTTPException(404, "not found")
        if "notes" in body:
            b.notes = body["notes"]
        s.commit()
        return b.to_dict()


@app.delete("/api/backtests/{bid}")
def delete_backtest(bid: str):
    with S() as s:
        b = s.get(db.Backtest, bid)
        if b:
            s.delete(b)
            s.commit()
    db.drop_result(bid)
    _sig_cache.pop(bid, None)
    return {"ok": True}


_sig_cache: dict[str, Any] = {}


def _bt_context(bid: str):
    if bid in _sig_cache:
        return _sig_cache[bid]
    bt = _get(db.Backtest, bid)
    d = _get(db.Dataset, bt.dataset_id)
    df = db.load_frame(bt.dataset_id)
    ex = exec_from_dict({k: v for k, v in bt.execution.items() if k != "resolved"})
    ctx = run(df, d.timeframe, bt.spec, ex, bt.range_start, bt.range_end)
    if len(_sig_cache) > 6:
        _sig_cache.clear()
    _sig_cache[bid] = (bt, d, ctx)
    return _sig_cache[bid]


def _plot_payload(sig, df_index, s, e):
    out = []
    t = (df_index[s:e].as_unit("ns").asi8 // 10**9).tolist()
    for iid, outs in sig.plots.items():
        meta_ = sig.plot_meta.get(iid, {})
        series = {}
        for k, v in outs.items():
            if k in meta_.get("boolean_outputs", []):
                continue
            arr = np.asarray(v, dtype=float)[s:e]
            if np.all(np.isnan(arr)):
                continue
            series[k] = [None if not np.isfinite(x) else float(x) for x in arr]
        if series:
            out.append({"id": iid, "type": meta_.get("type"), "overlay": meta_.get("overlay", False), "timeframe": meta_.get("timeframe"), "series": series})
    return {"time": t, "plots": out}


@app.get("/api/backtests/{bid}/chart")
def backtest_chart(bid: str, start: str | None = None, end: str | None = None, center: str | None = None, before: int = 150, after: int = 150, limit: int = 20000):
    bt, d, ctx = _bt_context(bid)
    df = ctx.df
    if center:
        c = int(df.index.searchsorted(pd.Timestamp(center)))
        s, e = max(0, c - before), min(len(df), c + after)
    else:
        s, e = range_indices(df.index, start or bt.range_start, end or bt.range_end)
        if e - s > limit:
            s = e - limit
    sig = ctx.signals
    t = df.index.as_unit("ns").asi8 // 10**9
    marks = [{"time": int(t[i]), "kind": k} for k, arr in [("long_entry", sig.long_entry), ("short_entry", sig.short_entry),
                                                           ("long_exit", sig.long_exit), ("short_exit", sig.short_exit)]
             for i in np.nonzero(arr[s:e])[0] + s]
    return _clean({"timeframe": ctx.tf, "candles": _candles(df.iloc[s:e]), "signals": marks, **_plot_payload(sig, df.index, s, e),
                   "range": [str(df.index[s]), str(df.index[e - 1])], "total_bars": len(df)})


class ReplayReq(BaseModel):
    backtest_id: str
    cursor: str
    window: int = 250


@app.post("/api/replay")
def replay(req: ReplayReq):
    """Recompute the strategy on data TRUNCATED at the cursor: the engine cannot see future candles."""
    bt = _get(db.Backtest, req.backtest_id)
    d = _get(db.Dataset, bt.dataset_id)
    df = db.load_frame(bt.dataset_id)
    ex = exec_from_dict({**{k: v for k, v in bt.execution.items() if k != "resolved"}, "close_at_end": False})
    full_df, tf = prepare_frame(df, d.timeframe, bt.spec.get("timeframe"))
    cur = int(full_df.index.searchsorted(pd.Timestamp(req.cursor), side="right")) - 1
    rs = int(full_df.index.searchsorted(pd.Timestamp(bt.range_start)))
    cur = max(cur, rs + 1)
    cursor_time = full_df.index[cur]
    ctx = run(df, d.timeframe, bt.spec, ex, bt.range_start, str(cursor_time))
    k = len(ctx.df) - 1
    s = max(0, k - req.window + 1)
    sig = ctx.signals
    t = ctx.df.index.as_unit("ns").asi8 // 10**9
    marks = [{"time": int(t[i]), "kind": kk} for kk, arr in [("long_entry", sig.long_entry), ("short_entry", sig.short_entry),
                                                            ("long_exit", sig.long_exit), ("short_exit", sig.short_exit)] for i in np.nonzero(arr[s:k + 1])[0] + s]
    res = ctx.result
    trades = [tr.__dict__ for tr in res.trades]
    pos = None
    if res.open_position:
        p = res.open_position
        c = float(ctx.df.close.iloc[k])
        pos = {"direction": "long" if p["dir"] == 1 else "short", "entry_time": str(ctx.df.index[int(p["entry_idx"])]), "entry_price": p["fill"],
               "stop": p["stop"], "stop_initial": p["stop0"], "target": p["target"], "units": p["units"],
               "unrealized_r": (c - p["fill"]) * p["dir"] / p["rpu"] if p["rpu"] else None, "bars_held": k - int(p["entry_idx"]) + 1}
    # condition-level state at the cursor bar
    ev = Evaluator(sig.namespace, len(ctx.df))
    cond_state = {}
    if bt.spec.get("mode") != "code":
        for side in ["long_entry", "short_entry", "long_exit", "short_exit"]:
            g = bt.spec.get(side) or {}
            items = []
            for c_ in (g.get("conditions") or []) if g.get("type", "group") == "group" else [g]:
                try:
                    items.append({"label": _cond_label(c_), "value": bool(eval_condition(c_, ev, len(ctx.df))[k])})
                except Exception as e:  # noqa: BLE001
                    items.append({"label": _cond_label(c_), "value": None, "error": str(e)})
            if items:
                cond_state[side] = {"logic": g.get("logic", "AND"), "items": items, "result": bool(getattr(sig, side)[k])}
    r = np.array([x["r_multiple"] for x in trades]) if trades else np.array([])
    return _clean({"cursor": str(cursor_time), "cursor_index": cur, "first_index": rs, "last_index": len(full_df) - 1,
                   "next_time": str(full_df.index[cur + 1]) if cur + 1 < len(full_df) else None,
                   "prev_time": str(full_df.index[cur - 1]) if cur - 1 >= rs else None,
                   "candles": _candles(ctx.df.iloc[s:k + 1]), "signals": marks, **_plot_payload(sig, ctx.df.index, s, k + 1),
                   "trades": trades[-50:], "position": pos, "conditions": cond_state, "pending_entry_next_bar": bool(sig.long_entry[k] or sig.short_entry[k]) and pos is None,
                   "stats": {"trades": len(trades), "net_r": float(r.sum()) if len(r) else 0.0, "win_rate": float(100 * (r > 0.05).mean()) if len(r) else None,
                             "equity": float(res.equity[k])}})


def _cond_label(c: dict) -> str:
    t = c.get("type", "group")
    if t == "compare":
        def o(x):
            if not x:
                return "?"
            s = x.get("ref") or x.get("expr") or str(x.get("value"))
            return s + (f"[{x['shift']}]" if x.get("shift") else "")
        return f"{o(c.get('left'))} {c.get('op', '').replace('_', ' ')} {o(c.get('right'))}"
    if t == "flag":
        return c.get("ref", "")
    if t == "expr":
        return c.get("expr", "")
    return f"({c.get('logic', 'AND')} group of {len(c.get('conditions', []))})"


@app.get("/api/backtests/{bid}/export/trades.csv")
def export_trades(bid: str):
    b = db.load_result(bid)
    return Response(trades_csv(b["trades"]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{bid}_trades.csv"'})


@app.get("/api/backtests/{bid}/export/equity.csv")
def export_equity(bid: str):
    b = db.load_result(bid)
    te = b["charts"].get("trade_equity", {})
    df = pd.DataFrame({"exit_time": te.get("time", []), "cum_r": te.get("cum_r", []), "drawdown_r": te.get("dd_r", []), "equity": te.get("equity", [])})
    return Response(df.to_csv(index=False), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{bid}_equity.csv"'})


@app.get("/api/backtests/{bid}/export/report.json")
def export_json(bid: str):
    bt = _get(db.Backtest, bid)
    b = db.load_result(bid)
    return JSONResponse({"backtest": bt.to_dict(), **{k: v for k, v in b.items() if k != "metric_docs"}},
                        headers={"Content-Disposition": f'attachment; filename="{bid}_report.json"'})


@app.get("/api/backtests/{bid}/export/report.pdf")
def export_pdf(bid: str, simulation_id: str | None = None):
    bt = _get(db.Backtest, bid)
    mc = db.load_result(simulation_id) if simulation_id else None
    pdf = build_pdf(bt.to_dict(), db.load_result(bid), mc)
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{bid}_report.pdf"'})


class RegimeReq(BaseModel):
    config: dict = {}


@app.post("/api/backtests/{bid}/regimes")
def recompute_regimes(bid: str, req: RegimeReq):
    bt, d, ctx = _bt_context(bid)
    b = db.load_result(bid)
    return _clean(regime_analysis(ctx.df, pd.DataFrame(b["trades"]), req.config))


# ================================================================== Monte Carlo
class MCReq(BaseModel):
    backtest_id: str
    sims: int = 1000
    method: str = "bootstrap"
    block_size: int = 10
    n_trades: int | None = None
    seed: int = 42
    risk_pct: float = 1.0
    initial_capital: float = 100_000
    dd_threshold_r: float = 10.0
    dd_threshold_pct: float = 20.0
    ruin_pct: float = 50.0


@app.post("/api/montecarlo")
def montecarlo(req: MCReq):
    b = db.load_result(req.backtest_id)
    r = np.array([t["r_multiple"] for t in b["trades"]], dtype=float)
    res = mcmod.run_monte_carlo(r, req.sims, req.method, req.n_trades, req.block_size, req.seed, req.risk_pct, req.initial_capital,
                                req.dd_threshold_r, req.dd_threshold_pct, req.ruin_pct, b["metrics"].get("be_eps", 0.05))
    for k, v in res["distributions"].items():
        res["distributions"][k] = v[:10000]
    sim = db.Simulation(id=db.new_id("mc"), backtest_id=req.backtest_id, config=res["config"],
                        summary={"median_r": res["median_r"], "prob_negative": res["prob_negative"], "p5_r": res["final_r"]["p5"], "p95_r": res["final_r"]["p95"],
                                 "p95_dd_r": res["max_dd_r"]["p95"]})
    db.save_result(sim.id, res)
    with S() as s:
        s.add(sim)
        s.commit()
    return {"simulation": sim.to_dict(), **res}


@app.get("/api/simulations")
def list_sims(backtest_id: str | None = None):
    with S() as s:
        q = s.query(db.Simulation)
        if backtest_id:
            q = q.filter(db.Simulation.backtest_id == backtest_id)
        return [x.to_dict() for x in q.order_by(db.Simulation.created_at.desc()).all()]


@app.get("/api/simulations/{sid}")
def get_sim(sid: str):
    return {"simulation": _get(db.Simulation, sid).to_dict(), **db.load_result(sid)}


@app.get("/api/simulations/{sid}/export.csv")
def export_sim(sid: str):
    r = db.load_result(sid)
    df = pd.DataFrame(r["distributions"])
    df.index.name = "simulation"
    return Response(df.to_csv(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{sid}_montecarlo.csv"'})


# ================================================================== comparison
class CompareReq(BaseModel):
    items: list[dict]
    dataset_id: str
    start: str | None = None
    end: str | None = None
    execution: dict = {}
    baseline: int = 0
    save: bool = True


@app.post("/api/compare")
def compare(req: CompareReq):
    if len(req.items) < 2:
        raise ValueError("Select at least two strategies to compare")
    results = []
    for it in req.items:
        if it.get("backtest_id"):
            bt = _get(db.Backtest, it["backtest_id"])
            payload = {"backtest": bt.to_dict(), **db.load_result(bt.id)}
        else:
            spec, sid, ver = _resolve_spec(it.get("strategy_id"), it.get("spec"))
            payload = execute_backtest(spec, req.dataset_id, req.start, req.end, req.execution, audit=False, strategy_id=sid, strategy_version=ver,
                                       notes="comparison run")
        results.append(payload)
    rows, curves, rs = [], [], []
    for p in results:
        m = p["metrics"]
        tr = p["trades"]
        r = np.array([t["r_multiple"] for t in tr], dtype=float)
        rs.append(r)
        oos = p["evaluation"].get("oos", {})
        roll = pd.Series(r).rolling(min(30, max(5, len(r) // 5))).mean() if len(r) else pd.Series(dtype=float)
        rows.append({"backtest_id": p["backtest"]["id"], "name": p["backtest"]["strategy_name"], "trades": m.get("total_trades"), "win_rate": m.get("win_rate"),
                     "expectancy_r": m.get("expectancy_r"), "profit_factor": m.get("profit_factor"), "max_drawdown_r": m.get("max_drawdown_r"),
                     "net_r": m.get("net_r"), "sharpe_annual": m.get("sharpe_annual"), "sortino_annual": m.get("sortino_annual"), "sharpe_trade": m.get("sharpe_trade"),
                     "oos_expectancy_r": (oos.get("out_of_sample") or {}).get("mean_r") if oos.get("available") else None,
                     "is_expectancy_r": (oos.get("in_sample") or {}).get("mean_r") if oos.get("available") else None,
                     "stability_rolling_std": float(roll.std()) if len(roll.dropna()) > 2 else None,
                     "positive_months_pct": p["evaluation"].get("consistency", {}).get("positive_months_pct"),
                     "trades_per_month": m.get("trades_per_month"), "classification": p["evaluation"]["classification"],
                     "p_value": (p["evaluation"]["inference"].get("mean_test") or {}).get("p_value_positive"),
                     "ci95": p["evaluation"]["inference"].get("expectancy_ci95_bootstrap"),
                     "data_hash": p["backtest"]["data_hash"], "execution": p["backtest"]["execution"].get("resolved")})
        curves.append({"name": p["backtest"]["strategy_name"], "time": [t["exit_time"] for t in tr], "cum_r": np.cumsum(r).tolist()})
    base = rs[req.baseline]
    tests = [{"name": rows[i]["name"], "vs": rows[req.baseline]["name"], **compare_two(rs[i], base)} for i in range(len(rs)) if i != req.baseline]
    daily = pd.DataFrame({rows[i]["name"] + f" #{i + 1}": pd.Series([t["r_multiple"] for t in p["trades"]],
                          index=pd.to_datetime([t["exit_time"] for t in p["trades"]]).normalize()).groupby(level=0).sum() for i, p in enumerate(results)}).fillna(0.0)
    corr = daily.corr().fillna(0.0)
    same_data = len({r["data_hash"] for r in rows}) == 1
    return _clean({"rows": rows, "curves": curves, "tests": tests, "correlation": {"names": list(corr.columns), "matrix": corr.to_numpy().tolist()},
                   "fair": same_data, "note": None if same_data else "Warning: compared backtests used different data versions."})


# ================================================================== optimisation
class OptReq(BaseModel):
    strategy_id: str | None = None
    spec: dict | None = None
    dataset_id: str
    start: str | None = None
    end: str | None = None
    execution: dict = {}
    params: list[dict]
    method: str = "grid"
    n_random: int = 60
    seed: int = 1
    objective: str = "expectancy_r"
    min_trades: int = 30
    holdout_frac: float = 0.3
    # walk-forward
    n_folds: int = 5
    train_frac: float = 0.5
    anchored: bool = False


def _opt_job(req: OptReq, kind: str, progress=None):
    spec, sid, ver = _resolve_spec(req.strategy_id, req.spec)
    d = _get(db.Dataset, req.dataset_id)
    df = db.load_frame(req.dataset_id)
    ex = {"instrument": d.instrument, **{k: v for k, v in req.execution.items() if v is not None and v != ""}}
    if kind == "walkforward":
        res = opt.walk_forward(df, d.timeframe, spec, ex, req.params, req.n_folds, req.train_frac, req.anchored, req.objective, req.min_trades,
                               req.start, req.end, progress=progress)
        summary = {"oos_trades": res["oos_trades"], "oos_mean_r": res["oos_mean_r"], "wf_efficiency": res["wf_efficiency"]}
    else:
        res = opt.optimize(df, d.timeframe, spec, ex, req.params, req.method, req.n_random, req.seed, req.objective, req.min_trades,
                           req.start, req.end, req.holdout_frac, progress=progress)
        summary = {"n_combos": res.get("n_combos"), "recommended": res.get("recommended"), "pbo": (res.get("overfitting") or {}).get("pbo")}
    o = db.Optimization(id=db.new_id("opt"), kind=kind, strategy_name=spec.get("name"), dataset_id=req.dataset_id, data_hash=d.data_hash,
                        config=req.model_dump(), summary=_clean(summary))
    db.save_result(o.id, _clean({**res, "spec": spec}))
    with S() as s:
        s.add(o)
        s.commit()
    return o.id


@app.post("/api/optimize")
def optimize_start(req: OptReq):
    return {"job_id": jobs.submit("optimize", _opt_job, req, "optimize")}


@app.post("/api/walkforward")
def walkforward_start(req: OptReq):
    return {"job_id": jobs.submit("walkforward", _opt_job, req, "walkforward")}


@app.get("/api/jobs/{jid}")
def job_status(jid: str):
    j = jobs.get(jid)
    if not j:
        raise HTTPException(404, "job not found")
    return j


@app.get("/api/optimizations")
def list_opts():
    with S() as s:
        return [x.to_dict() for x in s.query(db.Optimization).order_by(db.Optimization.created_at.desc()).all()]


@app.get("/api/optimizations/{oid}")
def get_opt(oid: str):
    return {"optimization": _get(db.Optimization, oid).to_dict(), **db.load_result(oid)}


@app.get("/api/optimizations/{oid}/export.csv")
def export_opt(oid: str):
    r = db.load_result(oid)
    if "rows" in r:
        df = pd.DataFrame([{**x["params"], **{k: v for k, v in x.items() if k not in ("params", "idx")}} for x in r["rows"]])
    else:
        df = pd.DataFrame([{**{"fold": f["fold"], "train": f["train"], "test": f["test"]}, **(f.get("params") or {}),
                            **{k: v for k, v in f.items() if k not in ("params", "fold", "train", "test")}} for f in r["folds"]])
    return Response(df.to_csv(index=False), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{oid}.csv"'})


# ================================================================== portfolio
class PortfolioReq(BaseModel):
    backtest_ids: list[str]
    method: str = "equal"
    weights: list[float] | None = None
    base_risk_pct: float = 0.5
    sizing: str = "fixed_fractional"
    initial_capital: float = 100_000


@app.post("/api/portfolio")
def portfolio(req: PortfolioReq):
    if len(req.backtest_ids) < 1:
        raise ValueError("Select at least one backtest")
    items = []
    for i, bid in enumerate(req.backtest_ids):
        bt = _get(db.Backtest, bid)
        items.append({"id": bid, "name": f"{bt.strategy_name} · {bt.dataset_name} #{i + 1}", "trades": db.load_result(bid)["trades"]})
    return _clean(build_portfolio(items, req.method, req.weights, req.base_risk_pct, req.initial_capital, req.sizing))


# ================================================================== chart preview (no backtest)
class PreviewReq(BaseModel):
    dataset_id: str
    timeframe: str | None = None
    indicators: list[dict] = []
    start: str | None = None
    end: str | None = None
    limit: int = 20000


@app.post("/api/chart/preview")
def chart_preview(req: PreviewReq):
    d = _get(db.Dataset, req.dataset_id)
    df, tf = prepare_frame(db.load_frame(req.dataset_id), d.timeframe, req.timeframe)
    s, e = range_indices(df.index, req.start, req.end)
    if e - s > req.limit:
        s = e - req.limit
    from ..strategy.compiler import compile_rules
    w0 = max(0, s - 1000)  # warm-up history for indicators
    sig = compile_rules(df.iloc[w0:e], tf, {"indicators": req.indicators})
    pl = _plot_payload(sig, df.index[w0:e], s - w0, e - w0)
    return _clean({"timeframe": tf, "candles": _candles(df.iloc[s:e]), **pl})


# ================================================================== forward testing
import threading  # noqa: E402

from ..analytics import forward as fwd  # noqa: E402

_fw_lock = threading.Lock()


class ForwardReq(BaseModel):
    name: str = ""
    strategy_id: str | None = None
    spec: dict | None = None
    provider: str = "yahoo"
    symbol: str = "MGC=F"
    timeframe: str = "5m"
    instrument: str = "MGC"
    execution: dict = {}
    baseline_backtest_id: str | None = None


def _forward_update(fid: str) -> dict:
    with _fw_lock:
        ft = _get(db.ForwardTest, fid)
        now = fwd.utcnow()
        frozen = pd.Timestamp(ft.frozen_at)
        bars_id = f"fwbars_{fid}"
        stored = db.load_frame(bars_id) if db.frame_exists(bars_id) else None
        since = stored.index[-1] if stored is not None and len(stored) else frozen - pd.Timedelta(days=fwd.WARMUP_DAYS)
        error = None
        try:
            new = fwd.fetch_new(ft.provider, ft.symbol, ft.timeframe, since, now)
            bars = fwd.merge_bars(stored, new)
            db.save_frame_fresh(bars_id, bars)
        except Exception as e:  # keep the stored history; report the problem
            error = f"{type(e).__name__}: {e}"
            bars = stored
        prev = db.load_result(fid)["trades"] if db.STORAGE.joinpath("results", f"{fid}.json.gz").exists() else []
        base_r = None
        if ft.baseline_backtest_id:
            try:
                base_r = np.array([t["r_multiple"] for t in db.load_result(ft.baseline_backtest_id)["trades"]], dtype=float)
            except FileNotFoundError:
                base_r = None
        if bars is None or bars.empty:
            res = {"trades": prev, "position": None, "metrics": {"total_trades": 0}, "comparison": None, "bars": 0, "note": "No data yet"}
        else:
            execution = {"instrument": ft.instrument, **(ft.execution or {})}
            res = fwd.evaluate(bars, ft.timeframe, ft.spec, execution, frozen, prev, base_r, now)
        res = _clean(res)
        db.save_result(fid, res)
        with S() as s:
            o = s.get(db.ForwardTest, fid)
            o.last_update = str(now)
            o.last_error = error
            m = res.get("metrics") or {}
            o.summary = {"trades": m.get("total_trades", 0), "net_r": m.get("net_r"), "expectancy_r": m.get("expectancy_r"),
                         "last_bar": res.get("last_bar"), "open_position": bool(res.get("position"))}
            s.commit()
        return res


@app.post("/api/forwardtests")
def create_forward(req: ForwardReq):
    spec, sid, _ = _resolve_spec(req.strategy_id, req.spec)
    if req.provider not in providers.PROVIDERS:
        raise ValueError(f"Unknown provider {req.provider}")
    ft = db.ForwardTest(id=db.new_id("fw"), name=req.name or f"{spec.get('name')} · {req.symbol} live", strategy_id=sid,
                        spec=copy.deepcopy(spec), frozen_at=str(fwd.utcnow().floor("min")), provider=req.provider, symbol=req.symbol,
                        timeframe=req.timeframe, instrument=req.instrument, execution=req.execution or {},
                        baseline_backtest_id=req.baseline_backtest_id, status="active", summary={})
    with S() as s:
        s.add(ft)
        s.commit()
    res = _forward_update(ft.id)
    return {"forward": _get(db.ForwardTest, ft.id).to_dict(), **res}


@app.get("/api/forwardtests")
def list_forward():
    with S() as s:
        return [x.to_dict() for x in s.query(db.ForwardTest).order_by(db.ForwardTest.created_at.desc()).all()]


@app.get("/api/forwardtests/{fid}")
def get_forward(fid: str):
    ft = _get(db.ForwardTest, fid)
    try:
        res = db.load_result(fid)
    except FileNotFoundError:
        res = {}
    return {"forward": ft.to_dict(), **res}


@app.post("/api/forwardtests/{fid}/update")
def update_forward(fid: str):
    res = _forward_update(fid)
    return {"forward": _get(db.ForwardTest, fid).to_dict(), **res}


@app.post("/api/forwardtests/{fid}/status")
def set_forward_status(fid: str, body: dict):
    with S() as s:
        o = s.get(db.ForwardTest, fid)
        if not o:
            raise HTTPException(404, "not found")
        o.status = "active" if body.get("status") == "active" else "stopped"
        s.commit()
        return o.to_dict()


@app.delete("/api/forwardtests/{fid}")
def delete_forward(fid: str):
    with S() as s:
        o = s.get(db.ForwardTest, fid)
        if o:
            s.delete(o)
            s.commit()
    db.drop_result(fid)
    db.drop_frame(f"fwbars_{fid}")
    return {"ok": True}


def _forward_loop():
    import time as _t
    while True:
        _t.sleep(300)
        try:
            with S() as s:
                ids = [x.id for x in s.query(db.ForwardTest).filter(db.ForwardTest.status == "active").all()]
            for fid in ids:
                try:
                    _forward_update(fid)
                except Exception:  # noqa: BLE001 - one failing test must not stop the others
                    pass
        except Exception:  # noqa: BLE001
            pass


@app.on_event("startup")
def _start_forward_loop():
    import os
    if os.environ.get("QUANTLAB_DISABLE_FORWARD_LOOP"):
        return
    threading.Thread(target=_forward_loop, daemon=True, name="forward-tests").start()


# ================================================================== static frontend
DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
