# Phase 1: Repository audit (baseline before AXON)

Audited at commit `93743a1` on 2026-12-16.

## What the repository contained

| Path | What it is |
| --- | --- |
| `ledgr-charts/` | "LEDGR Charts": a static browser app deployed as its own Vercel project. |
| `skills/frontend-design`, `skills/ui-ux-pro-max` | Third-party design skill packs (reference data, not application code). |

There was no code, configuration or branch named AXON. AXON is therefore built as a new workspace in
`axon/`, next to the existing app, which is left untouched (see `ASSUMPTIONS.md` A1).

## Dependency inventory of the existing app (`ledgr-charts/`)

| Area | Found | Notes |
| --- | --- | --- |
| Frontend framework | Vite 8, vanilla TypeScript, no component framework | Single page, DOM manipulated by hand (`app/app.ts`, `app/main.ts`). |
| State management | Module-level variables + `localStorage` | No store library. |
| Charting | Own canvas engine, `app/chart/LedgrChart.ts` (781 lines) | Candles, Heikin-Ashi, line, area, EMA/VWAP/Bollinger, RSI and MACD panes, drawing tools (trend line, ray, horizontal, rectangle, Fib, measure, long/short boxes, alerts) persisted in `localStorage`. |
| Styling | One hand-written stylesheet (`app/style.css`) | No Tailwind. |
| Backend | None, except one Vercel function `api/forex.ts` | Proxies Twelve Data for forex/metals (non-crypto). |
| WebSockets / queues | Browser-side Binance kline socket with simple reconnect | No server, no Redis, no queue. |
| Database / ORM / migrations | None | Supabase is used only for sign-in (`app/auth.ts`). No time-series or vector storage. |
| AI integrations | None | No LLM bindings, agents, prompts or vector index. |
| Exchange adapters | Binance public REST + kline stream (`app/market.ts`) | One venue, six timeframes, floats. |
| Paper trading | `app/paper.ts`, browser-only | Uses JavaScript `number` for cash, quantity and P&L; no risk engine, no order types beyond market, no audit trail. |
| Tests / lint | None | `tsc --noEmit` only. |

## Findings that shaped the build

1. **Floats in accounting.** `paper.ts` and `ledgr.ts` compute balances and P&L with `number`. AXON's
   ledger, risk engine, execution and indicators use `decimal.js` end to end.
2. **Non-crypto instruments.** LEDGR Charts serves forex and metals. AXON's universe and adapters are
   crypto-only; none of the forex code is carried over.
3. **A working chart engine with drawing tools already existed.** Rather than discard it, AXON's chart is a
   port of that engine, extended with the additional chart types, indicators and drawing tools in the spec.
4. **No backend.** Everything server-side (ingestion, normalisation, persistence, agents, risk, execution)
   is new, on the stack the specification names as the default.
