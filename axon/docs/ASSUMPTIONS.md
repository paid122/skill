# Assumptions log

Substantive choices made where the repository or the specification left a decision open.

## Scope and structure

- **A1. AXON is a new workspace (`axon/`), not a rewrite of `ledgr-charts/`.** The repository had no AXON
  code. `ledgr-charts/` is a separately deployed product with real users' accounts and saved state, and it
  includes forex/metals, which AXON must not. Replacing it in place would have destroyed working code
  without justification, so it is untouched and AXON sits beside it.
- **A2. Stack.** npm workspaces; `packages/core` (pure TypeScript domain logic), `apps/server` (Node 22,
  Fastify, `ws`), `apps/web` (Next.js App Router, Tailwind, zustand). PostgreSQL (TimescaleDB + pgvector
  when the extensions are installed) and Redis pub/sub. One TypeScript backend rather than Python
  micro-services, so the risk engine, indicators and wire types are shared verbatim with the UI.
- **A3. Chart engine.** The existing canvas engine was ported and extended instead of adopting
  TradingView Lightweight Charts: it already had the drawing tools and persistence the spec asks for, and a
  canvas we own can draw depth, volume profile and liquidation clusters without plugin limits.

## Data

- **A4. Primary venue is Binance spot** (public market-data hosts). Coinbase, Bybit, OKX, Hyperliquid,
  Binance Futures and CoinGecko adapters are implemented and unit-tested against recorded payload shapes,
  but the build environment's network policy only allowed Binance's public data hosts, so only Binance was
  exercised against a live endpoint. See the README's verification table.
- **A5. Canonical IDs** are `CRYPTO:BASE-QUOTE` for spot and `CRYPTO:BASE-QUOTE-PERP` for perpetuals.
  Hyperliquid coins map to `-USD-PERP`. `XBT` is normalised to `BTC`.
- **A6. Sub-minute bars.** 1s comes natively from Binance. 5s/15s/30s are built from the tick stream by
  `BarAggregator`; history for them is back-filled by rolling up real 1s candles. Intervals with no trades
  produce no bar (nothing is invented), so sparse markets show gaps.
- **A7. Out-of-order ticks** are held for 250 ms in a timestamp-ordered heap before being committed. A tick
  older than an already-closed bar is counted and dropped rather than rewriting a published candle.
- **A8. No synthetic data.** When a provider is down the UI shows the feed state and the time since its
  last message. The only generated price paths in the repository are fixtures inside unit tests.
- **A9. "Whale transactions > $100k"** are large single trades on the exchange tape (configurable
  threshold), which is what the public feeds can prove. True wallet-level whale tracking needs a paid
  on-chain provider; the on-chain agent uses DefiLlama stablecoin supply and mempool.space.
- **A10. Volatility index** is BTC 30-day realised volatility (annualised) computed from daily closes. It is
  labelled RV30, not presented as an implied-vol index.
- **A11. Total liquidations** is the USD sum of liquidation events actually received since the server
  started (up to 24h), shown with its window. It is blank when no liquidation feed is connected.

## Trading and risk

- **A12. Account model.** One collateral account (USDT-margined style): opening costs only the fee, P&L is
  realised into cash on reduction, positions are netted per asset, shorts are allowed.
  `equity = cash + Σ (mark − entry) × qty`.
- **A13. Default risk limits** (all editable by the operator, none by any agent): order ≤ 10% of equity,
  asset concentration ≤ 25%, leverage ≤ 2x, daily loss 5%, risk at stop ≤ 1% of equity, slippage ≤ 25 bps,
  ≤ 20% of visible book depth, ≤ 8 open positions, price no older than 5 s.
- **A14. Orders that only reduce a position always pass risk.** De-risking must never be blocked, including
  while the circuit breaker is tripped.
- **A15. Circuit breaker.** Trips when equity is down `maxDailyLossPct` from the UTC-day start. It cancels
  all pending orders, freezes automated order generation, and blocks any new risk (manual included) until
  the operator resets it. It does not force-close positions: liquidating into a fall is the operator's
  call. Resetting re-bases the day's starting equity so it does not re-trip instantly.
- **A16. Automated orders must carry a stop.** Manual orders may omit one.
- **A17. Paper fills** walk the live order book level by level (taker fee 5 bps); without a book they use
  the last trade ± 2 bps. Resting limits fill at their price as maker (2 bps) only when a trade prints
  strictly through them. Stops fill as market orders at the triggering price.
- **A18. LIVE_TRADING** needs all of: `AXON_EXECUTION_MODE=LIVE_TRADING`,
  `AXON_LIVE_CONFIRM=I_UNDERSTAND_REAL_FUNDS`, API credentials whose key is proven to have trade
  permission **and not** withdrawal permission, a confirmed non-zero balance, and a full set of non-zero
  risk limits. Anything else, including an exchange error during validation, resolves to PAPER_TRADING.
  The Binance live adapter could not be exercised against a real or test exchange from the build
  environment and must be validated on testnet before any real use.
- **A19. Auto-trading is off by default** even in paper mode. Hypotheses are shown with the risk verdict
  and the operator sends them, or switches automation on.

## Agents and AI

- **A20. Agents are deterministic first.** Each agent computes its read from live data with ordinary code
  and reports its evidence. A language model (Claude, `claude-opus-5-5` by default) is optional
  (`AXON_LLM=on` plus an Anthropic credential) and can only veto or lower the orchestrator's conviction;
  it cannot raise confidence above what the evidence scored, change direction, size, or place orders.
- **A21. Malformed model output** (fails the zod schema, non-JSON, refusal, timeout) never produces a
  trade. The last schema-valid answer is kept for display, and the failure is written to the audit log.
- **A22. Agent 06 has no discretion.** Its verdict is the deterministic engine's verdict. Confidence is not
  an input to the risk engine.
- **A23. Hypothesis levels.** Entry is the last 1h close, stop 1.5 × ATR(14), target 3 × ATR (2R). A
  hypothesis needs a weighted score ≥ 0.3, two agreeing agents, and no strong market-vs-TA conflict.
- **A24. Embeddings** are a local 256-dimension feature-hashing vector, so memory works with no external
  model or key. It captures word overlap, not deep semantics; `Embedder` is the seam for a hosted model.
- **A25. Agent 08's proposals are advice.** It never changes parameters on a running system.

## Backtesting

- **A26.** Signals are taken at a bar's close and filled at the next bar's open. Slippage is 5% of the fill
  bar's range, bounded to 1–5 bps. Funding is charged at each 8h boundary (default 1 bp, longs pay).
  Walk-forward optimises on a training window and reports only the chained out-of-sample segments.

## Order book and restart behaviour

- **A27. Local order book.** The 20-level partial book was too thin for the 20% book-participation limit
  (it rejected 0.2 BTC orders). The server now keeps a full local book per subscribed asset from a
  1000-level REST snapshot plus `@depth@100ms` diffs, following Binance's documented sync procedure; a
  sequence gap, a crossed book or a reconnect forces a resync. Risk, paper fills and agents see the top
  500 levels per side; the `book:<asset>` channel publishes the top 50.
- **A28. Auto-trade flag** is persisted with the paper ledger and restored on boot. Switching between
  paper and live starts from the environment default instead.
- **A29. Memory writes after a restart** are skipped when the last stored observation for that agent and
  asset has the same bias, so restarts do not duplicate rows.
- **A30. Shared Redis.** Two server instances on one Redis must use different `AXON_REDIS_PREFIX` values
  (default `axon:`), or each one's clients receive the other's frames.

## Gold, forex and futures (added at the operator's request)

The original brief was crypto-only. The operator later asked for gold, forex and futures, so that rule now
applies to the exchanges, agents and live trading, and these instruments sit beside them as a separate class.

- **A31. Source.** Yahoo Finance's public chart endpoints (no key). It is an unofficial API with no
  published rate limit or uptime promise; a 429 or an outage shows as `RATE_LIMITED` / `DISCONNECTED` on
  the `yahoo:quotes` feed. Forex is close to real time; futures are delayed about ten minutes at the
  source, and the chart footer and order ticket say so.
- **A32. Asset IDs.** `FX:EUR-USD` for a currency pair and `FUT:GC-USD` for a front-month future by root
  symbol. Defaults: gold, silver, crude oil, S&P 500 and Nasdaq 100 futures, and EUR, GBP, AUD and NZD
  against USD (`AXON_TRADFI` changes the list, `none` removes it). PAXG-USDT, the gold-backed token, was
  added to the crypto list.
- **A33. USD-quoted only.** The ledger has one account currency and no conversion, so pairs such as
  USD/JPY are refused at start-up. USD and USDT are treated as one unit for the paper account.
- **A34. Paper only.** No live adapter accepts these IDs, so a live order for one cannot be sent. A
  position is plain price exposure in units of the underlying (1 = one ounce of gold, one euro): no
  contract multiplier, margin schedule, roll or swap charge is modelled.
- **A35. Polled quotes and the price-age limit.** Yahoo quotes are polled every 15 s (it answered 429 at
  5 s during testing; a rate limit slows the poll further). While the market is open (its last quote is
  within 20 minutes of the poll, which covers the futures delay) and the last poll is under 35 s old, the
  price is re-asserted to the desk each second so the 5 s price-age check passes.
  When the market is closed or the feed is down nothing is sent and the risk engine refuses orders.
  Every other limit applies unchanged. There is no order book, so the slippage and liquidity checks do
  not run and fills use the last price plus the fixed no-book slippage.
- **A36. Charts.** One minute is the finest timeframe; 3m and 4h are rolled up from 1m and 1h. Periods
  with no trade are left out. Volume is contracts for futures and absent for forex, so the watchlist
  shows no volume for these rows.
- **A37. Agents** still analyse crypto assets only.
- **A38. Spot gold through Twelve Data (optional).** With `TWELVEDATA_API_KEY` set, `FX:XAU-USD` ("GOLD
  SPOT") is added; Yahoo has no spot gold, so there is no fallback for it. The key is sent in a header
  and never placed in a URL. The free plan allows about 8 requests a minute and 800 a day, so the server
  asks for one full quote every 5 minutes, and the last two bars every 15 s only while a chart of the
  asset is open. That is roughly two hours of live chart a day on the free plan; after that the feed shows
  `RATE_LIMITED` until the quota resets. Orders are accepted only while its chart is open and refreshing
  (the 5-minute idle quote is too old to trade on) and Twelve Data reports the market open.
  `AXON_TWELVEDATA_POLL_MS`, `AXON_TWELVEDATA_IDLE_MS` and `AXON_TWELVEDATA_SYMBOLS` adjust this for paid
  plans. Built from Twelve Data's documented response shapes and checked against a local stand-in, not
  against the real service.
- **A39. `.env` file.** The server reads `axon/.env` at start-up if it exists; variables already set in
  the environment win.
- **A40. Command line.** A command bar under the top bar (`/` or Ctrl+K) opens instruments, sets
  timeframes, switches tabs, grid and theme, and sets alerts. `BTC BUY 0.01` only fills in the order
  ticket; an order is still sent from the ticket button after the risk preview, so the command line
  cannot bypass anything.
- **A41. Themes.** The palette in the brief stays the default ("AXON"). "BLACK" (black background, amber
  labels) is a second theme chosen with `THEME` and remembered in the browser.
- **A42. Chart grid.** 1, 2, 4 or 6 charts, each with its own instrument and timeframe, saved in the
  browser. The order ticket, depth view and drawings follow the active chart; DEPTH is available only in
  the single-chart layout.
- **A43. Price alerts are client-side.** They are stored in the browser, checked against the live ticker
  stream while the terminal is open, and fire once (toast and sound). They do not fire while the page is
  closed and do not place orders.
- **A44. Market overview.** Session open/closed uses regular local hours and ignores exchange holidays.
  Correlations are of daily returns over the last 60 days both instruments share, from real daily
  history; a pair with too little shared history shows a dash.
- **A45. Gentler Yahoo use.** Chart history from Yahoo is cached (1 to 10 minutes by timeframe) and live
  bars are refreshed one chart per 8 s, so several open charts do not multiply requests. If Yahoo refuses,
  the last real bars are served and labelled with their age; nothing is invented.
- **A46. Scanner.** `SCAN` checks every instrument against fixed conditions (RSI below 30 or above 70,
  20-day breakout or breakdown, 50/200-day trend and crosses, volume over twice its 20-day average,
  within 3% of the highest or lowest close loaded) on closed daily bars from the real providers. The rules
  live in `packages/core/src/screen.ts`. They describe past bars and predict nothing. Daily history is
  fetched one instrument at a time and cached for 15 minutes in the browser.
- **A47. Briefing.** `BRIEF` writes a plain-English summary of one instrument from those same numbers,
  the 60-day correlations and the agents' current signals. It is assembled by code from templates, not
  written by a language model, and says so on screen. "PLAN A LONG/SHORT" only fills the ticket with a
  stop 1.5 average true ranges away and a target twice as far; 1.5 and 2 are a convention, not a finding.
- **A48. Size by risk.** `RISK %` in the ticket sets quantity to equity times risk% divided by the
  distance from entry to stop, rounded down to 6 decimals, in decimal arithmetic. It ignores fees and
  slippage, so the real loss at the stop is slightly larger. The deterministic risk engine still checks
  the resulting order and can reject it.
- **A49. Past evidence for a signal.** For each condition true now, the briefing and the scanner show what
  followed its earlier appearances in the same instrument's loaded daily history (about 400 days): how
  often the close 5 or 20 days later was higher, and the average move, beside the same measure for every
  day. An appearance is counted once, on the day the condition becomes true. Each day is judged only on
  bars up to that day. Samples are small, and the screen says so when there are fewer than 15 cases.
- **A50. Replay (practice mode).** `REPLAY` rewinds a chart over the real history already loaded and steps
  forward one closed bar at a time. Its practice position fills at the close of the bar shown with no
  fees, slippage or liquidity limit, so real results would be worse; it is kept in the browser, is
  separate from the paper account, and is discarded on exit. Live bars keep being collected meanwhile.
- **A51. Track record.** The P&L tab adds net return on closed trades, realised maximum drawdown, best and
  worst trade and the longest losing run. `EXPORT TRACK RECORD (CSV)` writes every closed trade with its
  stored decimal values and marks each row PAPER or LIVE. A paper record is not proof of real trading.
