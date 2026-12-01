"use client";
/**
 * Market data for the order flow page.
 *   Crypto: Binance's free public market data, straight from the trader's browser (trades with the aggressor side,
 *           and the order book). LEDGR's servers never touch or resell it.
 *   Futures: CME data is licensed. It will come from the trader's own Rithmic login once Rithmic approves LEDGR.
 */
import type { BookSnapshot, BookUpdate } from "./book";
import { candlesFromKlines, type Candle, type Trade } from "./engine";

export interface Instrument {
  id: string; label: string; name: string; kind: "crypto" | "futures";
  tick: number; // smallest price step
  groupings: number[]; // price grouping choices (multiples of the tick)
  unit: string; // volume unit
  bigTrade: number; // a "big" single trade, in units
  live: boolean; // false: needs a data connection LEDGR doesn't have yet
}

export const INSTRUMENTS: Instrument[] = [
  { id: "BTCUSDT", label: "BTC", name: "Bitcoin · Binance", kind: "crypto", tick: 0.01, groupings: [1, 5, 10, 25, 50, 100], unit: "BTC", bigTrade: 2, live: true },
  { id: "ETHUSDT", label: "ETH", name: "Ether · Binance", kind: "crypto", tick: 0.01, groupings: [0.1, 0.5, 1, 2, 5, 10], unit: "ETH", bigTrade: 40, live: true },
  { id: "SOLUSDT", label: "SOL", name: "Solana · Binance", kind: "crypto", tick: 0.01, groupings: [0.01, 0.05, 0.1, 0.25, 0.5, 1], unit: "SOL", bigTrade: 800, live: true },
  // CME futures: tick sizes are real; data needs Rithmic (each trader's own login).
  { id: "NQ", label: "NQ", name: "E-mini Nasdaq · CME", kind: "futures", tick: 0.25, groupings: [0.25, 0.5, 1, 2.5, 5], unit: "contracts", bigTrade: 20, live: false },
  { id: "ES", label: "ES", name: "E-mini S&P · CME", kind: "futures", tick: 0.25, groupings: [0.25, 0.5, 1, 2.5], unit: "contracts", bigTrade: 50, live: false },
  { id: "MNQ", label: "MNQ", name: "Micro Nasdaq · CME", kind: "futures", tick: 0.25, groupings: [0.25, 0.5, 1, 2.5, 5], unit: "contracts", bigTrade: 50, live: false },
  { id: "GC", label: "GC", name: "Gold · COMEX", kind: "futures", tick: 0.1, groupings: [0.1, 0.2, 0.5, 1], unit: "contracts", bigTrade: 10, live: false },
  { id: "MGC", label: "MGC", name: "Micro Gold · COMEX", kind: "futures", tick: 0.1, groupings: [0.1, 0.2, 0.5, 1], unit: "contracts", bigTrade: 30, live: false },
  { id: "CL", label: "CL", name: "Crude Oil · NYMEX", kind: "futures", tick: 0.01, groupings: [0.01, 0.02, 0.05, 0.1], unit: "contracts", bigTrade: 20, live: false },
];

export const TIMEFRAMES = [{ id: "1m", ms: 60_000 }, { id: "5m", ms: 300_000 }, { id: "15m", ms: 900_000 }] as const;

const REST = "https://data-api.binance.vision/api/v3";
const WS = "wss://data-stream.binance.vision/stream";

export interface FeedHandlers {
  trade: (t: Trade) => void;
  book: (e: BookUpdate) => void;
  status: (s: "connecting" | "live" | "reconnecting" | "offline") => void;
}

export async function loadCandles(symbol: string, tf: string, limit = 120): Promise<Candle[]> {
  const r = await fetch(`${REST}/klines?symbol=${symbol}&interval=${tf}&limit=${limit}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`Binance answered ${r.status}`);
  return candlesFromKlines(await r.json());
}

export async function loadBook(symbol: string): Promise<BookSnapshot> {
  const r = await fetch(`${REST}/depth?symbol=${symbol}&limit=5000`, { cache: "no-store" });
  if (!r.ok) throw new Error(`Binance answered ${r.status}`);
  return r.json();
}

/** Live trades and order-book updates. Reconnects by itself. Returns a stop function. */
export function connectBinance(symbol: string, h: FeedHandlers): () => void {
  let ws: WebSocket | null = null, stopped = false, retry = 0, timer = 0;
  const s = symbol.toLowerCase();
  const open = () => {
    h.status(retry ? "reconnecting" : "connecting");
    ws = new WebSocket(`${WS}?streams=${s}@aggTrade/${s}@depth@100ms`);
    ws.onopen = () => { retry = 0; h.status("live"); };
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data as string) as { stream: string; data: Record<string, unknown> };
      if (d.stream.endsWith("@aggTrade")) {
        const x = d.data as { p: string; q: string; T: number; m: boolean };
        h.trade({ price: +x.p, qty: +x.q, time: x.T, buy: !x.m }); // m = buyer is the maker → the seller hit the bid
      } else {
        const x = d.data as { U: number; u: number; b: [string, string][]; a: [string, string][] };
        h.book({ U: x.U, u: x.u, b: x.b, a: x.a });
      }
    };
    ws.onclose = () => {
      if (stopped) return;
      h.status(navigator.onLine ? "reconnecting" : "offline");
      timer = window.setTimeout(open, Math.min(15000, 1000 * 2 ** retry++));
    };
    ws.onerror = () => ws?.close();
  };
  open();
  return () => { stopped = true; window.clearTimeout(timer); ws?.close(); };
}
