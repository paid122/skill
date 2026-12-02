"""SQLite persistence (SQLAlchemy). Large payloads are stored as gzip JSON / parquet files."""
from __future__ import annotations

import gzip
import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from sqlalchemy import JSON, Column, DateTime, Float, Integer, String, Text, create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

STORAGE = Path(os.environ.get("QUANTLAB_STORAGE", Path(__file__).resolve().parents[1] / "storage"))
(STORAGE / "datasets").mkdir(parents=True, exist_ok=True)
(STORAGE / "results").mkdir(parents=True, exist_ok=True)

engine = create_engine(f"sqlite:///{STORAGE / 'quantlab.db'}", connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
Base = declarative_base()


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class Dataset(Base):
    __tablename__ = "datasets"
    id = Column(String, primary_key=True)
    name = Column(String)
    symbol = Column(String)
    instrument = Column(String)
    timeframe = Column(String)
    source = Column(String)
    rows = Column(Integer)
    start = Column(String)
    end = Column(String)
    data_hash = Column(String)
    quality = Column(JSON)
    parent_id = Column(String, nullable=True)
    created_at = Column(DateTime, default=now)

    def to_dict(self):
        return {c.name: (getattr(self, c.name).isoformat() if isinstance(getattr(self, c.name), datetime) else getattr(self, c.name)) for c in self.__table__.columns}


class Strategy(Base):
    __tablename__ = "strategies"
    id = Column(String, primary_key=True)
    name = Column(String)
    description = Column(Text)
    spec = Column(JSON)
    version = Column(Integer, default=1)
    created_at = Column(DateTime, default=now)
    updated_at = Column(DateTime, default=now)

    def to_dict(self):
        return {"id": self.id, "name": self.name, "description": self.description, "spec": self.spec, "version": self.version,
                "created_at": self.created_at.isoformat(), "updated_at": self.updated_at.isoformat()}


class Backtest(Base):
    __tablename__ = "backtests"
    id = Column(String, primary_key=True)
    created_at = Column(DateTime, default=now)
    strategy_id = Column(String, nullable=True)
    strategy_name = Column(String)
    strategy_version = Column(Integer, nullable=True)
    spec = Column(JSON)
    dataset_id = Column(String)
    dataset_name = Column(String)
    data_hash = Column(String)
    timeframe = Column(String)
    execution = Column(JSON)
    range_start = Column(String)
    range_end = Column(String)
    seed = Column(Integer)
    summary = Column(JSON)
    classification = Column(String)
    notes = Column(Text, nullable=True)
    engine_version = Column(String)

    def to_dict(self):
        return {c.name: (getattr(self, c.name).isoformat() if isinstance(getattr(self, c.name), datetime) else getattr(self, c.name)) for c in self.__table__.columns}


class Simulation(Base):
    __tablename__ = "simulations"
    id = Column(String, primary_key=True)
    created_at = Column(DateTime, default=now)
    backtest_id = Column(String)
    config = Column(JSON)
    summary = Column(JSON)

    def to_dict(self):
        return {"id": self.id, "created_at": self.created_at.isoformat(), "backtest_id": self.backtest_id, "config": self.config, "summary": self.summary}


class Optimization(Base):
    __tablename__ = "optimizations"
    id = Column(String, primary_key=True)
    created_at = Column(DateTime, default=now)
    kind = Column(String)
    strategy_name = Column(String)
    dataset_id = Column(String)
    data_hash = Column(String)
    config = Column(JSON)
    summary = Column(JSON)

    def to_dict(self):
        return {"id": self.id, "created_at": self.created_at.isoformat(), "kind": self.kind, "strategy_name": self.strategy_name,
                "dataset_id": self.dataset_id, "data_hash": self.data_hash, "config": self.config, "summary": self.summary}


class ForwardTest(Base):
    __tablename__ = "forward_tests"
    id = Column(String, primary_key=True)
    created_at = Column(DateTime, default=now)
    name = Column(String)
    strategy_id = Column(String, nullable=True)
    spec = Column(JSON)  # frozen snapshot
    frozen_at = Column(String)
    provider = Column(String)
    symbol = Column(String)
    timeframe = Column(String)
    instrument = Column(String)
    execution = Column(JSON)
    baseline_backtest_id = Column(String, nullable=True)
    status = Column(String, default="active")
    last_update = Column(String, nullable=True)
    last_error = Column(Text, nullable=True)
    summary = Column(JSON)

    def to_dict(self):
        return {c.name: (getattr(self, c.name).isoformat() if isinstance(getattr(self, c.name), datetime) else getattr(self, c.name)) for c in self.__table__.columns}


Base.metadata.create_all(engine)

ENGINE_VERSION = "1.0.0"


# ------------------------------------------------------------------ files
def save_frame(ds_id: str, df: pd.DataFrame) -> None:
    df.to_parquet(STORAGE / "datasets" / f"{ds_id}.parquet")


_frame_cache: dict[str, pd.DataFrame] = {}


def load_frame(ds_id: str) -> pd.DataFrame:
    if ds_id in _frame_cache:
        return _frame_cache[ds_id]
    p = STORAGE / "datasets" / f"{ds_id}.parquet"
    if not p.exists():
        raise FileNotFoundError(f"Dataset {ds_id} file missing")
    df = pd.read_parquet(p)
    df.index = pd.DatetimeIndex(df.index).as_unit("ns")
    if len(_frame_cache) > 8:
        _frame_cache.clear()
    _frame_cache[ds_id] = df
    return df


def save_frame_fresh(ds_id: str, df: pd.DataFrame) -> None:
    save_frame(ds_id, df)
    _frame_cache.pop(ds_id, None)


def frame_exists(ds_id: str) -> bool:
    return (STORAGE / "datasets" / f"{ds_id}.parquet").exists()


def drop_frame(ds_id: str):
    _frame_cache.pop(ds_id, None)
    p = STORAGE / "datasets" / f"{ds_id}.parquet"
    if p.exists():
        p.unlink()


def save_result(rid: str, payload: dict) -> None:
    with gzip.open(STORAGE / "results" / f"{rid}.json.gz", "wt", encoding="utf-8") as f:
        json.dump(payload, f, default=str)


def load_result(rid: str) -> dict:
    p = STORAGE / "results" / f"{rid}.json.gz"
    if not p.exists():
        raise FileNotFoundError(rid)
    with gzip.open(p, "rt", encoding="utf-8") as f:
        return json.load(f)


def drop_result(rid: str):
    p = STORAGE / "results" / f"{rid}.json.gz"
    if p.exists():
        p.unlink()
