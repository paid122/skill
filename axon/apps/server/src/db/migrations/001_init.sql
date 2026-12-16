-- AXON relational schema. Money and quantities are NUMERIC and travel as decimal strings.
-- Extension-dependent objects (Timescale hypertable, pgvector column) are created by migrate.ts,
-- which checks what the server actually has and never fails when an extension is missing.

CREATE TABLE IF NOT EXISTS bars (
    asset_id TEXT NOT NULL,
    tf       TEXT NOT NULL,
    t        BIGINT NOT NULL,            -- bar open time, ms since epoch (UTC)
    o NUMERIC NOT NULL, h NUMERIC NOT NULL, l NUMERIC NOT NULL, c NUMERIC NOT NULL,
    v NUMERIC NOT NULL, bv NUMERIC,
    n INTEGER,
    PRIMARY KEY (asset_id, tf, t)
);

CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL, side TEXT NOT NULL, type TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL,
    qty NUMERIC NOT NULL, limit_price NUMERIC, stop_loss NUMERIC, take_profit NUMERIC,
    filled_qty NUMERIC NOT NULL DEFAULT 0, avg_fill_price NUMERIC,
    hypothesis_id TEXT, reject_reason TEXT, note TEXT,
    created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at DESC);

CREATE TABLE IF NOT EXISTS fills (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL, asset_id TEXT NOT NULL, side TEXT NOT NULL, mode TEXT NOT NULL, liquidity TEXT NOT NULL,
    price NUMERIC NOT NULL, qty NUMERIC NOT NULL, fee NUMERIC NOT NULL, slippage_bps NUMERIC NOT NULL, realized_pnl NUMERIC NOT NULL,
    latency_ms DOUBLE PRECISION NOT NULL,
    ts BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS fills_ts_idx ON fills (ts DESC);

CREATE TABLE IF NOT EXISTS closed_trades (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL, direction TEXT NOT NULL, reason TEXT NOT NULL, hypothesis_id TEXT,
    qty NUMERIC NOT NULL, entry NUMERIC NOT NULL, exit NUMERIC NOT NULL, pnl NUMERIC NOT NULL, fees NUMERIC NOT NULL,
    opened_at BIGINT NOT NULL, closed_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS closed_trades_closed_idx ON closed_trades (closed_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    ts BIGINT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, asset_id TEXT, message TEXT NOT NULL, data JSONB
);
CREATE INDEX IF NOT EXISTS audit_ts_idx ON audit_events (ts DESC);

CREATE TABLE IF NOT EXISTS hypotheses (
    id TEXT PRIMARY KEY,
    ts BIGINT NOT NULL, asset_id TEXT NOT NULL, direction TEXT NOT NULL,
    entry NUMERIC NOT NULL, stop_loss NUMERIC NOT NULL, take_profit NUMERIC NOT NULL,
    confidence DOUBLE PRECISION NOT NULL, rationale TEXT NOT NULL, votes JSONB NOT NULL, mode TEXT NOT NULL,
    status TEXT NOT NULL, status_detail TEXT
);
CREATE INDEX IF NOT EXISTS hypotheses_ts_idx ON hypotheses (ts DESC);

CREATE TABLE IF NOT EXISTS agent_signals (
    id BIGSERIAL PRIMARY KEY,
    ts BIGINT NOT NULL, agent_id TEXT NOT NULL, asset_id TEXT, bias TEXT NOT NULL, confidence DOUBLE PRECISION NOT NULL,
    summary TEXT NOT NULL, evidence JSONB NOT NULL, mode TEXT NOT NULL, degraded TEXT
);
CREATE INDEX IF NOT EXISTS agent_signals_idx ON agent_signals (agent_id, asset_id, ts DESC);

-- Single row holding the trading desk between restarts: ledger, open orders, circuit breaker, limits, automation switch.
CREATE TABLE IF NOT EXISTS desk_state (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    state JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles_drawings (
    profile_id TEXT PRIMARY KEY,
    drawings JSONB NOT NULL,
    updated_at BIGINT NOT NULL
);
