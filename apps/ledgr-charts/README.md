# LEDGR Charts

A LEDGR-branded charting and trade-journal app built on
[Vela](https://github.com/LuxAlgo/Vela), LuxAlgo's open-source charting library
(`@luxalgo/vela`, Apache-2.0).

![LEDGR Charts](docs/screenshot.png)

## What it does

- **Full chart app**: Vela's workspace, with symbol search, timeframes, indicators, drawing
  tools and saved layout. Live crypto data comes from Binance and Coinbase's public APIs; no
  API key is needed.
- **LEDGR look**: monochrome brand theme. Candles are white for up and graphite for down,
  volume is greyed to match, and the LEDGR mark is in the top bar.
- **Trade journal**: log trades (long or short, quantity, entry, optional exit, notes).
  Each trade appears on the chart as a pin on the time axis: **L** (long entry), **S** (short
  entry), **X** (exit). Click a pin for its details.
- **Performance**: net P&L, an equity curve, win rate, profit factor, average win and loss,
  and open P&L marked at the live price. You can view all trades or only the current symbol.
- Click a trade in the list to jump to it on the chart. Close open trades at the last price,
  and export everything to CSV.

Trades are stored in the browser's `localStorage` (`ledgr.journal.v1`). Nothing is sent to
a server.

## Run it

```bash
npm install
npm run dev
```

Open the printed URL. Add `?demo=1` for offline synthetic data and sample trades; nothing is
saved in demo mode. You can also pass `?symbol=ETHUSDT&tf=15`.

```bash
npm run build   # static site in dist/
```

## Files

| File | Purpose |
|---|---|
| `index.html` | Page shell: top bar, chart, journal panel |
| `src/main.js` | Vela workspace, LEDGR theme, chart marks, journal UI |
| `src/journal.js` | Trade storage, P&L statistics, CSV export |
| `src/demo-provider.js` | Offline deterministic data provider for `?demo=1` |
| `src/styles.css` | LEDGR design tokens and layout |
| `public/ledgr-mark.svg` | LEDGR logo mark (also the favicon) |

## Licence note

Vela's licence requires a visible attribution: the small Vela mark at the bottom left of the
chart. Keep it, or show an equivalent "Vela" link elsewhere on the page.
