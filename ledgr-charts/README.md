# LEDGR Charts

Live charts plus your LEDGR trades replayed on the real candles: entry and exit markers,
and the stop and target as a long/short position box.

This folder is a copy of [Vela](https://github.com/LuxAlgo/Vela) by LuxAlgo (open source,
Apache-2.0), with a LEDGR app added on top. The original Vela README is in
[VELA-README.md](VELA-README.md).

## What's ours

- `app/`: the LEDGR Charts web app (black LEDGR theme, "Import LEDGR backup", the trade list,
  trade replay). Everything else is Vela's code, unchanged.
- `vite.app.config.ts`, `vercel.json`, and the `app` / `app:build` scripts in `package.json`.

## How the trade replay gets candles

1. Candles saved with the trade in LEDGR (the trade's price chart), any market.
2. Otherwise, for crypto symbols (BTC, ETH, SOL…), Binance's free public data.
3. Otherwise it says so. Futures like NQ need the candles saved in LEDGR first.

The backup file is read in the browser and never uploaded.

## Accounts (sign-up / log-in)

The app opens on a sign-up / log-in screen and uses the **same Supabase project as LEDGR**, so one
account works on both. In the Vercel project for LEDGR Charts, add two environment variables, with
the same values as LEDGR's `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

These two are public (they ship to the browser). Never put the service-role key here.

In Supabase (Authentication → URL Configuration → Redirect URLs), add this site's address
(e.g. `https://charts.ledgrjournal.app/**`) so Google sign-in comes back here. Email confirmation
links go to ledgrjournal.app; the sign-up screen logs itself in once the email is confirmed.

## Run it

```bash
npm install --ignore-scripts
npm run app        # http://localhost:5191
npm run app:build  # static site in dist-app/
```

## Deploy (separate Vercel project)

New Vercel project from this repo, **Root Directory** `ledgr-charts`. `vercel.json` sets the
install, build and output. Optional domain: `charts.ledgrjournal.app`.

## License and attribution

Vela is Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The NOTICE requires a visible
Vela credit wherever a chart shows. The chart's built-in Vela mark is left on, and the footer
also says "Charts by Vela". Don't remove both. LEDGR Charts is not affiliated with LuxAlgo,
and the Vela name and logo belong to them.
