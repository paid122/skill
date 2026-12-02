# Quant Lab

A research terminal for one question: **does this trading strategy have a repeatable, statistically defensible edge?**

Quant Lab can test any rule-based strategy that you can express as indicator conditions, price-action events, expressions or a Python module. It runs the strategy on real historical candles with a conservative execution model. It then analyses the result with statistical tests, Monte Carlo resampling, regime attribution, walk-forward optimisation and overfitting diagnostics.

Nothing in the application invents trades or prices. The only synthetic bars are the fixtures in `backend/tests/`, which check the engine's mechanics.

---

## Run it

Requirements: Python ≥ 3.11 and Node ≥ 18.

```bash
./run.sh
```

This installs the dependencies, builds the frontend and serves the whole app at <http://127.0.0.1:8000>.

Development mode, with hot reload on two ports:

```bash
cd backend && pip install -r requirements.txt && uvicorn quantlab.api.main:app --reload --port 8000
cd frontend && npm install && npm run dev        # http://localhost:5173 (proxies /api to :8000)
```

Tests:

```bash
cd backend && python -m pytest -q
```

The suite has 80 tests. They cover win rate, expectancy, profit factor, drawdown, R calculation, position sizing, costs, intrabar ambiguity, gaps, Monte Carlo, multi-timeframe alignment, historical replay, look-ahead prevention for every indicator, PBO and the sandbox.

### First session

1. **Data Management**: download real history, for example Yahoo `GC=F` at 1h (gold futures) or Binance `BTCUSDT`. You can also upload a CSV.
2. **Strategy Builder**: load a template or build rules, then click **Validate signals**.
3. **Historical Backtester**: run the backtest. Every run is stored with an ID, a timestamp, the data hash, the full configuration and the seed.
4. **Interactive Chart**, **Trade Replay**, **Statistical Analysis**, **Monte Carlo**, **Optimization**, **Regimes**, **Portfolio** and **Reports**.

---

## Data sources

| Provider | Key | Notes |
|---|---|---|
| Yahoo Finance (public chart endpoint) | none | Stocks, futures (`GC=F`, `MGC=F`, `NQ=F`, `ES=F`), FX (`EURUSD=X`), crypto. Intraday history is limited by Yahoo: 1m ≈ 7 days, 5–30m ≈ 60 days, 1h ≈ 730 days. 4h is resampled from 1h. Futures are continuous front-month and **not back-adjusted**, so roll gaps exist. |
| Binance public data (`data-api.binance.vision`) | none | Full spot kline history for crypto pairs. The still-forming candle is dropped. |
| Dukascopy historical datafeed | none | Real spot **XAUUSD** and FX majors back to ~2003, 1-minute bid candles resampled to any timeframe. One file per day, so years take a few minutes. Decoder is unit-tested, but live downloads could **not be exercised from the development environment** (host blocked there). |
| Polygon.io | `POLYGON_API_KEY` | Stocks, FX (`C:XAUUSD`), crypto. Implemented against the documented REST API but **not exercised here because no key was available**. |
| Twelve Data | `TWELVEDATA_API_KEY` | Good for `XAU/USD` and FX intraday. Implemented to spec but **not exercised here (no key)**. |
| CSV upload | none | Flexible columns (time/date, open, high, low, close, volume, optional buy_volume). Accepts epoch s/ms or ISO timestamps, **MetaTrader 4 (headerless) and MetaTrader 5 (`<DATE>`/`<TIME>`) exports**, and a source time zone including "MetaTrader server time" (GMT+2 winter / GMT+3 summer). |

To use a keyed provider, export the variable before starting the backend. The Data page shows which providers are configured. To add another provider, write a class with `info()` and `fetch()` in `backend/quantlab/data/providers.py` and register it in `PROVIDERS`.

Every import is cleaned without inventing data. The cleaning step:

- sorts the bars and removes duplicates;
- drops rows with missing or non-positive prices;
- repairs OHLC that is internally inconsistent;
- reports gaps but never fills them.

The result is stored as Parquet and versioned by a SHA-256 content hash.

---

## Execution model (look-ahead free)

* Signals use information up to the **close of bar i**. Market orders fill at the **open of bar i+1**.
* Stops and targets are resting orders, checked against each bar's high and low. A gap through the stop fills at the open. A gap through the target fills at the open, which is the better price.
* **Stop and target inside the same bar**: by default the engine assumes the stop filled first. An optional heuristic instead assumes the path O→L→H→C on up bars and O→H→L→C on down bars. Ambiguous trades are flagged and counted.
* Trailing-stop and break-even updates use bar i's range and take effect from bar i+1.
* Only one position is open at a time. Entry signals while a position is open are ignored and counted. Opposite-signal reversal is optional.
* **Costs**: half the spread is paid on every fill. Slippage applies to market and stop fills. Commission can be charged per unit and/or as a percentage of notional, on both sides. Defaults come from the instrument spec. **R-multiples are net of every cost.**
* **Multi-timeframe**: a higher-timeframe value becomes visible to a lower-timeframe bar only once that higher-timeframe bar has fully closed.
* Pivot-based concepts (swings, structure, order blocks, sweeps, equal highs/lows) are emitted on the bar where they become *confirmed*, never on the pivot bar itself.
* **Look-ahead audit**, run on every backtest by default: signals are recomputed on truncated histories and compared with the full run. Any difference fails the audit. Custom Python is audited the same way.
* **Sample size**: "100 / 500 / 10,000 trades" stops the engine after N closed trades. If the data runs out first you get fewer trades. Trades are never padded.

## Strategy language

* **More than 40 causal building blocks**:
  * Moving averages: SMA, EMA, WMA, session VWAP.
  * Momentum and oscillators: RSI, MACD, Stochastic, CCI, ROC, Williams %R.
  * Volatility: ATR, NATR, Bollinger, Keltner, Donchian, historical volatility, volatility percentile.
  * Trend strength: ADX/DI, efficiency ratio, regression slope.
  * Volume: OBV, MFI, volume average and z-score.
  * Price action: swings, support/resistance, breakouts, pullbacks, equal highs/lows, liquidity sweeps, market structure (BOS/CHoCH), fair value gaps, order blocks, 17 candle patterns.
  * Time and range: sessions, session range and manipulation (AMD), previous-period range (CRT).
* **Rules**: nested AND/OR/NOT groups of comparisons (`>`, `crosses above` …), events with a "within N bars" window, and free expressions such as `crossover(ema20, ema50) and volume > 1.5 * sma(volume, 20)`. Expressions are parsed into an AST whitelist; there is no `eval`. Negative offsets such as `x[-1]` are rejected.
* **Any indicator on a higher timeframe**, and custom expression indicators.
* **Risk**:
  * Stops: ATR, %, points, or a level expression such as `swings.last_low - 0.1*atr14`.
  * Targets: R multiple, ATR, %, points, level expression, or none.
  * Trailing stop (ATR, %, R) with an activation threshold, a break-even rule, a time exit, and exit on opposite signal.
* **Sizing**: fixed units, fixed fractional risk, volatility-adjusted, or a custom formula. Lot-step rounding and a maximum size are supported.

### Custom Python strategies

A custom strategy defines `generate(df)` and returns boolean arrays. It can optionally also return stop and target levels and plots. The code **never runs inside the API process**. The layers of protection are:

1. A static AST screen. It blocks dunder attributes, `eval`/`exec`/`open`/`getattr`, file and pickle I/O helpers, and imports other than math/numpy/pandas.
2. A separate `python -I` process with an empty environment.
3. A Linux network namespace (`unshare -n`) when one is available, so the process has no network.
4. Privileges dropped to `nobody`.
5. CPU, memory and zero-file-size rlimits, plus a wall-clock timeout.
6. Results parsed as a numeric `.npz` with `allow_pickle=False`.

Python-level sandboxes are defence in depth, not a security boundary. For a multi-user or internet-facing deployment, run the API in a container and set `QUANTLAB_SANDBOX_PREFIX`, for example `docker run --rm -i --network none <image>`.

## Statistics

* **Metrics**: every metric shows its formula on click. Expectancy is `E = P(win)·AvgWin − P(loss)·AvgLoss`. Profit factor is `Gross profit / Gross loss`, computed in R. Win rate is `wins / total × 100`. Break-even trades are those with |R| ≤ ε, and ε is configurable.
* **Inference**:
  * t-test and Wilcoxon on mean R, a bootstrap CI for expectancy, and a Wilson CI for the win rate;
  * a binomial test of the win rate against the break-even win rate implied by the realised payoff;
  * the number of trades needed for 80% power;
  * the probabilistic Sharpe ratio.
* **Evaluation**: eleven research questions are answered automatically. The evidence is classed as *strong*, *promising but insufficient*, *inconclusive* or *negative expectancy*. "Strong" requires all of the following: ≥100 trades, p < 0.01, a bootstrap CI above 0, a positive hold-out, survival at 2× costs, PSR > 0.95 and a passed audit.
* **Monte Carlo**: standard bootstrap, block bootstrap or shuffle of the **historical** trade R values. Paths are reproducible from the seed, and simulated outputs are labelled as simulated. The output covers percentiles, P(loss), P(drawdown ≥ X), ruin probability and streak distributions.
* **Optimisation**: grid or random search, ranked by **neighbourhood-averaged** score rather than the raw maximum. Overfitting is measured with:
  * hold-out retention;
  * IS→OOS rank correlation;
  * **Probability of Backtest Overfitting** (CSCV, Bailey et al. 2015);
  * the **Deflated Sharpe ratio**.

  Walk-forward runs rolling or anchored windows and stitches the out-of-sample trades together.
* **Regimes**: each bar is labelled causally (ADX trend or range, ATR-percentile volatility, MA position and slope for direction). A trade takes the regime of its signal bar. A Kruskal-Wallis test checks for regime dependence. Regime labels are descriptive, not forecasts.
* **Portfolio**: daily R is booked at exit and allocated by equal weight, inverse volatility, equal risk contribution or custom weights. The output covers correlation, risk contribution, diversification ratio, and portfolio Sharpe and drawdown.

## Forward testing

The **Forward Test** page freezes a saved strategy at the moment you start it and paper-trades it on live candles: MGC=F or GC=F from Yahoo, or PAXGUSDT from Binance.

- The server fetches new **completed** candles every 5 minutes. Yahoo's still-forming, off-grid bar is dropped.
- Candles are stored in the test's own store, which keeps growing past Yahoo's 60-day limit. A stored candle is **never overwritten**, so vendor revisions can't improve past results.
- Each trade records when the server first saw it.
- Forward results are compared with a chosen baseline backtest: forward expectancy against historical expectancy, and a 5–95% bootstrap band of what the backtest predicted for the same number of trades.
- The server must be running for updates. Candles missed while it was off are filled in on the next update; they are still out of sample because the rules were frozen first.

Set `QUANTLAB_DISABLE_FORWARD_LOOP=1` to turn off the background updater.

## Exports

From **Research Reports** you can export:

- trades CSV, equity CSV and a full JSON report per backtest;
- a PDF report that can include a Monte Carlo run;
- Monte Carlo distributions CSV and optimisation results CSV;
- all strategies and all backtest configurations as JSON.

## Architecture

```
backend/quantlab/
  data/        loader (validation, resampling, hashing) · providers (Yahoo, Binance, Polygon, Twelve Data)
  strategy/    indicators (causal library) · expr (safe expression language) · compiler (rules → signals, MTF)
               sandbox + sandbox_runner (isolated Python) · templates
  engine/      backtest (event-driven engine) · runner (orchestration, look-ahead audit)
  analytics/   metrics · inference · evaluation · montecarlo · optimize · regime · portfolio · bundle
  api/         FastAPI app (also serves the built frontend)
  db.py        SQLAlchemy + SQLite; large results as gzip JSON, datasets as Parquet (backend/storage/)
frontend/src/  React + TypeScript + Tailwind · Plotly · TradingView Lightweight Charts · CodeMirror
```

The engine does not depend on the frontend. You can call it directly:

```python
from quantlab.engine.runner import run
ctx = run(df, "1h", strategy_spec, {"instrument": "MGC"})
ctx.result.trades_df()
```

## Known limitations

* Yahoo intraday depth is short, and its futures are unadjusted continuous contracts. For serious futures work, import back-adjusted data from your own vendor as CSV.
* Fills are bar-based. Without tick data the order of events inside a bar is unknown, so the engine resolves ambiguity conservatively and flags it rather than guessing in your favour.
* Polygon and Twelve Data adapters are written to their public API docs but were not tested against live keys.
* One position per strategy at a time; no pyramiding.
