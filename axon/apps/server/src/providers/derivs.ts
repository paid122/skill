// Derivatives and secondary venues: Binance Futures, Bybit v5, OKX v5, Coinbase Exchange, Hyperliquid.
// Each `norm*` function is pure and fixture-tested. Prices and sizes stay decimal strings end to end.
import { D, str, toCanonical, toProvider, type AssetId, type Bar, type DerivStat, type Liquidation, type Tick, type Venue } from '@axon/core';
import type { HttpClient } from '../net/http';
import { asArr, isObj, num, pos, ts } from './util';

const liq = (assetId: AssetId, venue: Venue, side: 'long' | 'short', price: ReturnType<typeof pos>, size: ReturnType<typeof pos>, t: number | null): Liquidation | null =>
    price && size && t !== null ? { assetId, venue, side, price: str(price), size: str(size), usd: price.times(size).toFixed(2), ts: t } : null;
const bar = (t: number | null, o: unknown, h: unknown, l: unknown, c: unknown, v: unknown, tfMs: number, now: number): Bar | null => {
    const O = pos(o), H = pos(h), L = pos(l), C = pos(c), V = num(v);
    return t !== null && O && H && L && C && V !== null ? { t, o: str(O), h: str(H), l: str(L), c: str(C), v: V, bv: null, n: null, closed: t + tfMs <= now } : null;
};
const sorted = (bars: (Bar | null)[]) => bars.filter((b): b is Bar => b !== null).sort((a, b) => a.t - b.t);

// ───────── Binance USDⓈ-M futures ─────────
export const BINANCE_F_REST = 'https://fapi.binance.com';
export const BINANCE_F_WS = 'wss://fstream.binance.com/ws/!forceOrder@arr';

/** GET /fapi/v1/premiumIndex (one object or an array) → funding + mark. Open interest is joined separately. */
export function normPremiumIndex(payload: unknown, now: number): DerivStat[] {
    return (Array.isArray(payload) ? payload : [payload]).map((x): DerivStat | null => {
        if (!isObj(x) || typeof x.symbol !== 'string') return null;
        const assetId = toCanonical(x.symbol, 'binance-futures');
        if (!assetId) return null;
        return { assetId, venue: 'binance-futures', fundingRate: num(x.lastFundingRate), openInterestUsd: null, markPrice: num(x.markPrice), ts: ts(x.time) ?? now };
    }).filter((x): x is DerivStat => x !== null);
}
/** GET /fapi/v1/openInterest → contracts (base units). USD value = contracts × mark. */
export function normOpenInterest(x: unknown): { assetId: AssetId; contracts: string } | null {
    if (!isObj(x) || typeof x.symbol !== 'string') return null;
    const assetId = toCanonical(x.symbol, 'binance-futures'), oi = num(x.openInterest);
    return assetId && oi !== null ? { assetId, contracts: oi } : null;
}
/** forceOrder event. A liquidation SELL order closes a long. */
export function normForceOrder(d: unknown): Liquidation | null {
    if (!isObj(d) || d.e !== 'forceOrder' || !isObj(d.o)) return null;
    const o = d.o, assetId = typeof o.s === 'string' ? toCanonical(o.s, 'binance-futures') : null;
    if (!assetId || (o.S !== 'SELL' && o.S !== 'BUY')) return null;
    return liq(assetId, 'binance-futures', o.S === 'SELL' ? 'long' : 'short', pos(o.ap) ?? pos(o.p), pos(o.z) ?? pos(o.q), ts(o.T));
}

// ───────── Bybit v5 (linear perps) ─────────
export const BYBIT_WS = 'wss://stream.bybit.com/v5/public/linear';
export const BYBIT_REST = 'https://api.bybit.com';
const BYBIT_TF: Record<string, string> = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1D': 'D', '1W': 'W', '1M': 'M' };

export function normBybitTrades(msg: unknown, recvTs: number): Tick[] {
    if (!isObj(msg) || typeof msg.topic !== 'string' || !msg.topic.startsWith('publicTrade.')) return [];
    return asArr(msg.data).map((x): Tick | null => {
        if (!isObj(x) || typeof x.s !== 'string') return null;
        const assetId = toCanonical(x.s, 'bybit'), price = pos(x.p), size = pos(x.v), t = ts(x.T);
        if (!assetId || !price || !size || t === null || (x.S !== 'Buy' && x.S !== 'Sell')) return null;
        return { assetId, venue: 'bybit', price: str(price), size: str(size), side: x.S === 'Buy' ? 'buy' : 'sell', ts: t, recvTs, tradeId: `bybit:${String(x.i)}` };
    }).filter((x): x is Tick => x !== null);
}
/** Bybit `tickers` sends a snapshot then deltas carrying only changed fields; this keeps the merged view. */
export class BybitTickerState {
    private state = new Map<string, Record<string, unknown>>();
    apply(msg: unknown, now: number): DerivStat | null {
        if (!isObj(msg) || typeof msg.topic !== 'string' || !msg.topic.startsWith('tickers.') || !isObj(msg.data)) return null;
        const sym = typeof msg.data.symbol === 'string' ? msg.data.symbol : msg.topic.slice(8);
        const merged = msg.type === 'snapshot' ? { ...msg.data } : { ...(this.state.get(sym) ?? {}), ...msg.data };
        this.state.set(sym, merged);
        const assetId = toCanonical(sym, 'bybit');
        if (!assetId) return null;
        return { assetId, venue: 'bybit', fundingRate: num(merged.fundingRate), openInterestUsd: num(merged.openInterestValue), markPrice: num(merged.markPrice), ts: ts(msg.ts) ?? now };
    }
}
/** `allLiquidation.<symbol>`: S is the side of the liquidated POSITION ("Buy" = a long was liquidated). */
export function normBybitLiquidations(msg: unknown): Liquidation[] {
    if (!isObj(msg) || typeof msg.topic !== 'string' || !msg.topic.startsWith('allLiquidation.')) return [];
    return asArr(msg.data).map((x): Liquidation | null => {
        if (!isObj(x) || typeof x.s !== 'string' || (x.S !== 'Buy' && x.S !== 'Sell')) return null;
        const assetId = toCanonical(x.s, 'bybit');
        return assetId ? liq(assetId, 'bybit', x.S === 'Buy' ? 'long' : 'short', pos(x.p), pos(x.v), ts(x.T)) : null;
    }).filter((x): x is Liquidation => x !== null);
}
/** GET /v5/market/kline → rows [start, open, high, low, close, volume, turnover], newest first. */
export const normBybitKlines = (payload: unknown, tfMs: number, now: number): Bar[] =>
    sorted(asArr(isObj(payload) && isObj(payload.result) ? payload.result.list : null).map((r) => (Array.isArray(r) ? bar(ts(r[0]), r[1], r[2], r[3], r[4], r[5], tfMs, now) : null)));

// ───────── OKX v5 ─────────
export const OKX_WS = 'wss://ws.okx.com:8443/ws/v5/public';
export const OKX_REST = 'https://www.okx.com';
const OKX_TF: Record<string, string> = { '1s': '1s', '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1D': '1Dutc', '1W': '1Wutc', '1M': '1Mutc' };

export function normOkxTrades(msg: unknown, recvTs: number): Tick[] {
    if (!isObj(msg) || !isObj(msg.arg) || msg.arg.channel !== 'trades') return [];
    return asArr(msg.data).map((x): Tick | null => {
        if (!isObj(x) || typeof x.instId !== 'string') return null;
        const assetId = toCanonical(x.instId, 'okx'), price = pos(x.px), size = pos(x.sz), t = ts(x.ts);
        if (!assetId || !price || !size || t === null || (x.side !== 'buy' && x.side !== 'sell')) return null;
        return { assetId, venue: 'okx', price: str(price), size: str(size), side: x.side, ts: t, recvTs, tradeId: `okx:${String(x.tradeId)}` };
    }).filter((x): x is Tick => x !== null);
}
/** funding-rate and open-interest channels each carry half of a DerivStat; the caller merges by asset. */
export function normOkxDeriv(msg: unknown, now: number): (Partial<DerivStat> & { assetId: AssetId })[] {
    if (!isObj(msg) || !isObj(msg.arg)) return [];
    const ch = msg.arg.channel;
    if (ch !== 'funding-rate' && ch !== 'open-interest') return [];
    return asArr(msg.data).map((x): (Partial<DerivStat> & { assetId: AssetId }) | null => {
        if (!isObj(x) || typeof x.instId !== 'string') return null;
        const assetId = toCanonical(x.instId, 'okx');
        if (!assetId) return null;
        return ch === 'funding-rate' ? { assetId, fundingRate: num(x.fundingRate), ts: ts(x.ts) ?? now } : { assetId, openInterestUsd: num(x.oiUsd), ts: ts(x.ts) ?? now };
    }).filter((x): x is Partial<DerivStat> & { assetId: AssetId } => x !== null);
}
/** GET /api/v5/market/candles → rows [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm], newest first. */
export const normOkxCandles = (payload: unknown, tfMs: number, now: number): Bar[] =>
    sorted(asArr(isObj(payload) ? payload.data : null).map((r) => (Array.isArray(r) ? bar(ts(r[0]), r[1], r[2], r[3], r[4], r[5], tfMs, now) : null)));

// ───────── Coinbase Exchange ─────────
export const COINBASE_WS = 'wss://ws-feed.exchange.coinbase.com';
export const COINBASE_REST = 'https://api.exchange.coinbase.com';
const CB_GRAN: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1D': 86400 };

/** `match` messages report the MAKER side, so the taker is the opposite. */
export function normCoinbaseMatch(msg: unknown, recvTs: number): Tick | null {
    if (!isObj(msg) || (msg.type !== 'match' && msg.type !== 'last_match') || typeof msg.product_id !== 'string') return null;
    const assetId = toCanonical(msg.product_id, 'coinbase'), price = pos(msg.price), size = pos(msg.size);
    const t = typeof msg.time === 'string' ? Date.parse(msg.time) : NaN;
    if (!assetId || !price || !size || !Number.isFinite(t) || (msg.side !== 'buy' && msg.side !== 'sell')) return null;
    return { assetId, venue: 'coinbase', price: str(price), size: str(size), side: msg.side === 'buy' ? 'sell' : 'buy', ts: t, recvTs, tradeId: `coinbase:${String(msg.trade_id)}` };
}
/**
 * GET /products/{id}/candles → rows [time(s), low, high, open, close, volume], newest first. The API returns
 * JSON numbers; they are converted through their shortest decimal text, never used in arithmetic as floats.
 */
export const normCoinbaseCandles = (payload: unknown, tfMs: number, now: number): Bar[] =>
    sorted(asArr(payload).map((r) => { if (!Array.isArray(r)) return null; const s = ts(r[0]); return bar(s === null ? null : s * 1000, r[3], r[2], r[1], r[4], r[5], tfMs, now); }));

// ───────── Hyperliquid ─────────
export const HL_WS = 'wss://api.hyperliquid.xyz/ws';
export const HL_REST = 'https://api.hyperliquid.xyz/info';

export function normHyperliquidTrades(msg: unknown, recvTs: number): Tick[] {
    if (!isObj(msg) || msg.channel !== 'trades') return [];
    return asArr(msg.data).map((x): Tick | null => {
        if (!isObj(x) || typeof x.coin !== 'string') return null;
        const assetId = toCanonical(x.coin, 'hyperliquid'), price = pos(x.px), size = pos(x.sz), t = ts(x.time);
        if (!assetId || !price || !size || t === null || (x.side !== 'B' && x.side !== 'A')) return null;
        return { assetId, venue: 'hyperliquid', price: str(price), size: str(size), side: x.side === 'B' ? 'buy' : 'sell', ts: t, recvTs, tradeId: `hyperliquid:${String(x.tid)}` };
    }).filter((x): x is Tick => x !== null);
}
/** POST /info {type:"metaAndAssetCtxs"} → [meta{universe[]}, ctxs[]] aligned by index. OI is in coins. */
export function normHyperliquidCtxs(payload: unknown, now: number): DerivStat[] {
    if (!Array.isArray(payload) || !isObj(payload[0])) return [];
    const uni = asArr(payload[0].universe), ctxs = asArr(payload[1]), out: DerivStat[] = [];
    uni.forEach((u, i) => {
        const c = ctxs[i];
        if (!isObj(u) || typeof u.name !== 'string' || !isObj(c)) return;
        const assetId = toCanonical(u.name, 'hyperliquid');
        if (!assetId) return;
        const mark = pos(c.markPx), oi = pos(c.openInterest);
        out.push({ assetId, venue: 'hyperliquid', fundingRate: num(c.funding), openInterestUsd: mark && oi ? mark.times(oi).toFixed(2) : null, markPrice: mark ? str(mark) : null, ts: now });
    });
    return out;
}

// ───────── REST fallbacks for candles ─────────
export class FallbackRest {
    constructor(private http: HttpClient) {}
    async okx(assetId: AssetId, tf: string, tfMs: number, limit: number): Promise<Bar[]> {
        const inst = toProvider(assetId, 'okx'), b = OKX_TF[tf];
        if (!inst || !b) throw new Error(`okx: no ${tf} candles for ${assetId}`);
        return normOkxCandles(await this.http.json(`${OKX_REST}/api/v5/market/candles?instId=${inst}&bar=${b}&limit=${Math.min(300, limit)}`, { feed: 'okx:rest' }), tfMs, Date.now());
    }
    async bybit(assetId: AssetId, tf: string, tfMs: number, limit: number): Promise<Bar[]> {
        const sym = toProvider(assetId, 'bybit'), iv = BYBIT_TF[tf];
        if (!sym || !iv) throw new Error(`bybit: no ${tf} candles for ${assetId}`);
        return normBybitKlines(await this.http.json(`${BYBIT_REST}/v5/market/kline?category=spot&symbol=${sym}&interval=${iv}&limit=${Math.min(1000, limit)}`, { feed: 'bybit:rest' }), tfMs, Date.now());
    }
    async coinbase(assetId: AssetId, tf: string, tfMs: number): Promise<Bar[]> {
        const prod = toProvider(assetId, 'coinbase'), g = CB_GRAN[tf];
        if (!prod || !g) throw new Error(`coinbase: no ${tf} candles for ${assetId}`);
        return normCoinbaseCandles(await this.http.json(`${COINBASE_REST}/products/${prod}/candles?granularity=${g}`, { feed: 'coinbase:rest' }), tfMs, Date.now());
    }
}
export { D };
