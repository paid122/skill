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
