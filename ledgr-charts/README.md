# LEDGR Charts

Live crypto charts and every LEDGR trade replayed on the real candles: entry and exit
markers, the path between them, and the stop and target as a position box. The charts are
drawn by LEDGR's own engine (`app/chart/LedgrChart.ts`): candles, volume, pan and zoom
(mouse, wheel, touch pinch), crosshair, EMA 9 / EMA 21 / VWAP, and picture export.

## Files

- `app/chart/LedgrChart.ts`: the chart engine.
- `app/market.ts`: live data from Binance's public market-data API (history + live stream).
- `app/ledgr.ts`: reads a LEDGR backup (Settings → Download backup) and works out P&L and R.
- `app/auth.ts`, `app/main.ts`: the sign-up / log-in screen (LEDGR accounts).
- `app/app.ts`: the app after sign-in (Live and Replay).

## Accounts (sign-up / log-in)

Uses the same Supabase project as LEDGR, so one account works on both. In the Vercel project
for LEDGR Charts, add two environment variables with the same values as LEDGR's
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Both are public (they ship to the browser). Never put the service-role key here. In Supabase
(Authentication → URL Configuration → Redirect URLs) add this site's address, e.g.
`https://charts.ledgrjournal.app/**`, so Google sign-in comes back here.

## Run it

```bash
npm install
npm run dev     # http://localhost:5191
npm run build   # static site in dist/
```

Deploy: a Vercel project with Root Directory `ledgr-charts` (`vercel.json` sets the rest).

Market data: Binance public API. The backup file is read in the browser and never uploaded.
Not financial advice.

## Forex and metals

EUR/USD, GBP/USD, AUD/USD, NZD/USD, gold (XAU/USD) and silver (XAG/USD) come from Twelve Data through
`api/forex.ts`, a Vercel function, so the key never reaches the browser.

- Vercel env var: `TWELVEDATA_KEY` (Sensitive on, no `VITE_` prefix). Redeploy after adding it.
- The free plan has no tick stream, so the chart asks for the newest candles every 20 seconds while the tab is open.
  Responses are cached at Vercel's edge (15s for the latest candles, 60s for history) so all visitors share them.
- The free plan allows about 8 requests a minute and 800 a day. When it runs out, the chart says so.

## Tools

- **Drawing tools** (left bar): trend line, ray, horizontal line, rectangle, Fib retracement, measure, long and short
  position boxes, price alerts. Magnet snaps to candle highs/lows/opens/closes. Drawings are saved per chart in this browser.
  Shortcuts: Alt+T/R/H/B/F/M/L/S/A, Delete removes the selected drawing, Esc cancels.
- **Indicators**: EMA 9/21/50/200, VWAP, Bollinger Bands, and RSI and MACD in their own panes.
- **Chart types**: candles, Heikin Ashi, line, area. Countdown to candle close on the price tag.
- **Watchlist** with live 24h change, **price alerts** (sound + browser notification while the page is open).
- **Bar replay**: pick a past candle, then play or step the market forward and practise Buy/Sell/Close with a running score.
