// Binance spot market data (public, no key). REST: data-api.binance.vision, WS: data-stream.binance.vision.
import { D, str, toCanonical, toProvider, type AssetId, type Bar, type BookSnapshot, type Ticker24h, type Tick } from '@axon/core';
import type { HttpClient } from '../net/http';
import { asArr, isObj, levels, num, pos, ts } from './util';

export const BINANCE_REST = 'https://data-api.binance.vision';
export const BINANCE_WS = 'wss://data-stream.binance.vision/stream';
const INTERVAL: Record<string, string> = { '1s': '1s', '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w', '1M': '1M' };
export const binanceInterval = (tf: string): string | null => INTERVAL[tf] ?? null;
export const streamSymbol = (id: string) => toProvider(id, 'binance')?.toLowerCase() ?? null;

/** aggTrade event → Tick. `m` true means the buyer was the maker, so the taker sold. */
export function normAggTrade(d: unknown, recvTs: number): Tick | null {
    if (!isObj(d) || d.e !== 'aggTrade') return null;
    const assetId = typeof d.s === 'string' ? toCanonical(d.s, 'binance') : null;
    const price = pos(d.p), size = pos(d.q), t = ts(d.T);
    if (!assetId || !price || !size || t === null) return null;
    return { assetId, venue: 'binance', price: str(price), size: str(size), side: d.m ? 'sell' : 'buy', ts: t, recvTs, tradeId: `binance:${String(d.a)}` };
}

/** One REST kline row → Bar. Rows with a bad number are dropped, never patched. */
export function normKlineRow(r: unknown, now: number): Bar | null {
    if (!Array.isArray(r) || r.length < 10) return null;
    const t = ts(r[0]), close = ts(r[6]);
    const o = pos(r[1]), h = pos(r[2]), l = pos(r[3]), c = pos(r[4]), v = num(r[5]), bv = num(r[9]);
    if (t === null || !o || !h || !l || !c || v === null) return null;
    return { t, o: str(o), h: str(h), l: str(l), c: str(c), v, bv, n: typeof r[8] === 'number' ? r[8] : null, closed: close !== null && close < now };
}
export const normKlines = (rows: unknown, now: number): Bar[] => asArr(rows).map((r) => normKlineRow(r, now)).filter((b): b is Bar => b !== null);

/** kline stream event → { assetId, interval, bar }. */
export function normKlineEvent(d: unknown): { assetId: AssetId; interval: string; bar: Bar } | null {
    if (!isObj(d) || d.e !== 'kline' || !isObj(d.k)) return null;
    const k = d.k, assetId = typeof d.s === 'string' ? toCanonical(d.s, 'binance') : null;
    const t = ts(k.t), o = pos(k.o), h = pos(k.h), l = pos(k.l), c = pos(k.c), v = num(k.v);
    if (!assetId || t === null || !o || !h || !l || !c || v === null || typeof k.i !== 'string') return null;
    return { assetId, interval: k.i, bar: { t, o: str(o), h: str(h), l: str(l), c: str(c), v, bv: num(k.V), n: typeof k.n === 'number' ? k.n : null, closed: k.x === true } };
}

/** Partial book depth (depth20) → BookSnapshot. The payload has no event time, so `recvTs` is used. */
export function normDepth(streamName: string, d: unknown, recvTs: number): BookSnapshot | null {
    if (!isObj(d)) return null;
    const assetId = toCanonical(streamName.split('@')[0], 'binance');
    const bids = levels(d.bids), asks = levels(d.asks);
    if (!assetId || !bids.length || !asks.length) return null;
    return { assetId, venue: 'binance', ts: recvTs, bids, asks };
}

function ticker(sym: unknown, last: unknown, open: unknown, high: unknown, low: unknown, vol: unknown, quote: unknown, t: unknown, fallbackTs: number): Ticker24h | null {
    const assetId = typeof sym === 'string' ? toCanonical(sym, 'binance') : null;
    const c = pos(last), o = pos(open), h = pos(high), l = pos(low), v = num(vol), q = num(quote);
    if (!assetId || !c || !o || !h || !l || v === null || q === null) return null;
    return { assetId, venue: 'binance', last: str(c), open: str(o), high: str(h), low: str(l), changePct: c.minus(o).div(o).times(100).toFixed(4), volumeBase: v, volumeQuote: q, ts: ts(t) ?? fallbackTs };
}
/** !miniTicker@arr → tickers (all symbols; the caller filters to its universe). */
export const normMiniTickers = (arr: unknown, recvTs: number): Ticker24h[] =>
    asArr(arr).map((x) => (isObj(x) ? ticker(x.s, x.c, x.o, x.h, x.l, x.v, x.q, x.E, recvTs) : null)).filter((x): x is Ticker24h => x !== null);
/** REST /api/v3/ticker/24hr rows. */
export const normTicker24h = (arr: unknown, recvTs: number): Ticker24h[] =>
    asArr(arr).map((x) => (isObj(x) ? ticker(x.symbol, x.lastPrice, x.openPrice, x.highPrice, x.lowPrice, x.volume, x.quoteVolume, x.closeTime, recvTs) : null)).filter((x): x is Ticker24h => x !== null);

export class BinanceRest {
    constructor(private http: HttpClient, private base = BINANCE_REST) {}
    async klines(assetId: AssetId, tf: string, limit = 1000, endTime?: number): Promise<Bar[]> {
        const sym = toProvider(assetId, 'binance'), iv = binanceInterval(tf);
        if (!sym || !iv) throw new Error(`binance: no ${tf} candles for ${assetId}`);
        const rows = await this.http.json(`${this.base}/api/v3/klines?symbol=${sym}&interval=${iv}&limit=${Math.min(1000, Math.max(1, limit))}${endTime ? `&endTime=${endTime}` : ''}`, { feed: 'binance:rest' });
        return normKlines(rows, Date.now());
    }
    async tickers(assets: AssetId[]): Promise<Ticker24h[]> {
        const syms = assets.map((a) => toProvider(a, 'binance')).filter((s): s is string => !!s);
        const rows = await this.http.json(`${this.base}/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`, { feed: 'binance:rest' });
        return normTicker24h(rows, Date.now());
    }
}
export { D };
