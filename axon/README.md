# AXON

AI-native cryptocurrency market intelligence and quantitative trading terminal. Paper trading by default.
Gold, forex and index/commodity futures are also charted and paper-tradable through Yahoo Finance
(polled, futures delayed about 10 minutes, never live); the exchanges, agents and live trading are crypto only.

```
exchange WebSockets / REST ─► provider adapters ─► canonical normaliser ─┬─► Redis pub/sub ─► WS gateway ─► terminal UI
                                                                        └─► PostgreSQL (bars, ledger, audit, agent memory)
agents 01–05 ─► 09 orchestrator ─► hypothesis ─► validation ─► deterministic risk engine ─► paper / live engine ─► audit trail
```

| Workspace | What it holds |
| --- | --- |
| `packages/core` | Domain logic with no I/O: decimal math, symbol normalisation, tick→bar aggregation, indicators, quant statistics, ledger, **risk engine**, paper/live execution, backtester, the nine agents, memory, and the server↔UI protocol types. |
| `apps/server` | Node service: exchange adapters, resilient sockets, rate-limited HTTP with fallback, ingestion, Redis bus, PostgreSQL store, agent runner, REST + WebSocket API. |
| `apps/web` | Next.js terminal: top ticker bar, watchlist + heatmap, chart engine, intelligence panel, execution console, order ticket. |
| `docs/` | [`AUDIT.md`](docs/AUDIT.md) (what was in the repository), [`ASSUMPTIONS.md`](docs/ASSUMPTIONS.md) (every substantive decision). |

## Run it

```bash
npm install
```

```bash
docker compose up -d        # PostgreSQL (TimescaleDB + pgvector) and Redis; optional
```

```bash
cp .env.example .env        # optional; every variable has a safe default
```

```bash
npm run dev:server          # http://localhost:4100
```

```bash
npm run dev:web             # http://localhost:3100
```

Without `DATABASE_URL` the server keeps state in memory and the terminal flags persistence as volatile.
Without `REDIS_URL` it uses an in-process bus. The server reads `.env` from the environment
(`node --env-file=.env --import tsx src/main.ts`, or export the variables).

## Driving it

Press `/` (or Ctrl+K) and type: `GOLD 4H`, `BTC BUY 0.01` (fills the ticket only), `ALERT GOLD 3700`,
`GRID 4`, `THEME BLACK`, `OVW`, `RISK`, `HELP`. F1 help, F2 market overview, F3 positions, F4 orders,
F6 trades, F7 P&L, F8 risk, F9 ticket quantity. Type a chart number (1 to 6) to make it the active chart.

`SCAN` (or `SCAN OVERSOLD`) screens every instrument on daily bars; `BRIEF GOLD` explains one instrument in
plain English; `RISK %` in the order ticket sizes a trade from its stop.
`REPLAY` rewinds the active chart for bar-by-bar practice. TRADE HISTORY exports the track record as CSV.

## Checks

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test                    # set AXON_TEST_DATABASE_URL to include the PostgreSQL tests
```

```bash
npm run build
```

## Safety properties

- **Money is never a float.** Prices, quantities, balances, fees, P&L and indicators use `decimal.js`;
  values travel as decimal strings and are stored as `NUMERIC`. `parseFloat` is a lint error. Floats are
  used only for canvas pixels and for agent confidence scores (which are not money).
- **The risk engine is deterministic code** (`packages/core/src/risk.ts`). Every order from every source
  passes through it. Confidence is not one of its inputs. Limits can be changed only by the operator
  (`PUT /api/risk/limits`); there is no agent-facing path, and the engine throws if any other actor tries.
- **Paper trading is the default** and is what every failed live precondition resolves to
  (`resolveExecutionMode` in `packages/core/src/execution.ts`).
- **No synthetic market data.** A missing or broken feed is shown as such, with the time since its last
  message. Generated price paths exist only as fixtures inside unit tests.
- **Model output is untrusted.** It is schema-validated; anything malformed produces no trade.

## Failure handling

| Case | Detection | What happens |
| --- | --- | --- |
| WebSocket drops | no message for 5 s, or socket close | Reconnect with exponential backoff and jitter, resubscribe; feed shows `RECONNECTING`; dependent panels are flagged. |
| Stale feed | no message for 3 s | `STALE_FEED` badge with a running elapsed time; the risk engine refuses orders priced off a quote older than `maxPriceAgeMs`. |
| HTTP 429 / 418 | status code | Honour `Retry-After`, back off, mark `RATE_LIMITED`, slow non-critical polling, try the next provider in the fallback chain. |
| Out-of-order ticks | tick older than the watermark | Sorted in a timestamp heap before bars are committed; too-late ticks are counted and dropped. |
| Invalid model output | schema parse fails | Last valid signal kept for display, error logged to the audit trail, no order. |
| Daily loss limit | equity vs. day-start equity | Circuit breaker: cancel pending orders, freeze automation, block new risk, critical alert; operator reset required. |

## What was verified, and how

The decisions behind each item are in [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md).

| Area | Status |
| --- | --- |
| Binance spot: ticks, books, tickers, candles (all 14 timeframes), history | Exercised against the live public endpoints. |
| 5s/15s/30s bars | Tick-built bars compared with rolled-up 1s exchange candles: identical OHLCV. |
| Risk limits, circuit breaker, paper fills, restart recovery | Unit tests plus an end-to-end run on the live server with PostgreSQL and Redis. |
| Terminal UI | Driven in a headless browser against the live server: no console errors, no layout movement on ticks. |
| Coinbase, Bybit, OKX, Hyperliquid, Binance Futures, CoinGecko, news RSS, DefiLlama, mempool.space | Normalisers unit-tested on recorded payload shapes. **Not exercised live**: the build environment blocked these hosts. They showed `DISCONNECTED` with backoff and did not disturb the rest. |
| pgvector and TimescaleDB paths | **Not exercised**: the local PostgreSQL had neither extension, so the `double precision[]` embedding and plain-table paths ran. |
| Claude (LLM) layer | **Not exercised against the API** (no credential in the build environment). The validation/fallback logic is unit-tested with stub clients. |
| Live order placement (Binance) | **Not exercised against an exchange.** Signing and parsing tested against a local mock only. Use the testnet first. |
| `docker-compose.yml` | **Not run** (no Docker daemon in the build environment). |
