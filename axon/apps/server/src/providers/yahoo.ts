// Yahoo Finance market data for gold, forex and futures (public, no key, polled).
// Forex is near real time; futures are delayed by about ten minutes at the source. Nothing here is
// tradable for real: these instruments exist in AXON for charts and paper trading only.
import { D, rollUp, str, tf as tfOf, toProvider, type AssetId, type Bar } from '@axon/core';
import type { HttpClient } from '../net/http';
import { asArr, isObj, ts } from './util';

export const YAHOO_REST = 'https://query1.finance.yahoo.com';
export const YAHOO_FEED = 'yahoo:quotes';
/** A quote older than this (against the time it was polled) means the market is closed. Covers the futures delay. */
export const MARKET_OPEN_WINDOW_MS = 20 * 60_000;

type Kind = 'intraday' | 'day' | 'week' | 'month';
interface Spec { iv: string; ivMs: number; kind: Kind; range: string; live: string; rollMs?: number }
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
/** How each chart timeframe is served. Yahoo has no sub-minute, 3m or 4h candles; 3m and 4h are rolled up. */
const SPEC: Record<string, Spec> = {
    '1m': { iv: '1m', ivMs: MIN, kind: 'intraday', range: '5d', live: '1d' },
    '3m': { iv: '1m', ivMs: MIN, kind: 'intraday', range: '5d', live: '1d', rollMs: 3 * MIN },
    '5m': { iv: '5m', ivMs: 5 * MIN, kind: 'intraday', range: '5d', live: '1d' },
    '15m': { iv: '15m', ivMs: 15 * MIN, kind: 'intraday', range: '1mo', live: '1d' },
    '30m': { iv: '30m', ivMs: 30 * MIN, kind: 'intraday', range: '1mo', live: '1d' },
    '1h': { iv: '60m', ivMs: HOUR, kind: 'intraday', range: '3mo', live: '5d' },
    '4h': { iv: '60m', ivMs: HOUR, kind: 'intraday', range: '6mo', live: '5d', rollMs: 4 * HOUR },
    '1D': { iv: '1d', ivMs: DAY, kind: 'day', range: '5y', live: '1mo' },
    '1W': { iv: '1wk', ivMs: 7 * DAY, kind: 'week', range: '10y', live: '3mo' },
    '1M': { iv: '1mo', ivMs: 30 * DAY, kind: 'month', range: 'max', live: '1y' },
};
export const yahooSupports = (tf: string) => tf in SPEC;

/**
 * Yahoo serves prices as 32-bit floats widened to doubles (1.0706599950790405 for 1.07066). Seven
 * significant digits is everything a 32-bit float carries, so rounding there recovers the quoted price.
 */
const price = (v: unknown): string | null => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
    return str(D(String(v)).toSignificantDigits(7));
};

/** Bar open time: intraday bars sit on their interval; daily, weekly and monthly bars on UTC day, Monday, month start. */
function align(t: number, s: Spec): number {
    if (s.kind === 'intraday') return Math.floor(t / s.ivMs) * s.ivMs;
    const d = new Date(t);
    if (s.kind === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return s.kind === 'week' ? day - ((d.getUTCDay() + 6) % 7) * DAY : day;
}
function endOf(t: number, s: Spec): number {
    if (s.kind !== 'month') return t + s.ivMs;
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

export interface YahooMeta { last: string | null; prevClose: string | null; dayHigh: string | null; dayLow: string | null; marketTs: number | null }
export interface YahooChart { bars: Bar[]; meta: YahooMeta }

/**
 * /v8/finance/chart payload → bars. Periods with no trade arrive as nulls and are dropped, never filled.
 * Yahoo stamps the forming bar with the current time, so it is aligned and merged with its own period.
 */
export function normYahooChart(payload: unknown, tf: string, now: number): YahooChart | null {
    const s = SPEC[tf];
    const r = isObj(payload) && isObj(payload.chart) ? asArr(payload.chart.result)[0] : null;
    if (!s || !isObj(r)) return null;
    const m = isObj(r.meta) ? r.meta : {};
    const mt = ts(m.regularMarketTime);
    const meta: YahooMeta = { last: price(m.regularMarketPrice), prevClose: price(m.chartPreviousClose) ?? price(m.previousClose), dayHigh: price(m.regularMarketDayHigh), dayLow: price(m.regularMarketDayLow), marketTs: mt === null ? null : mt * 1000 };
    const q = isObj(r.indicators) ? asArr(r.indicators.quote)[0] : null;
    const times = asArr(r.timestamp), bars: Bar[] = [];
    if (isObj(q)) {
        const O = asArr(q.open), H = asArr(q.high), L = asArr(q.low), C = asArr(q.close), V = asArr(q.volume);
        for (let i = 0; i < times.length; i++) {
            const sec = ts(times[i]), o = price(O[i]), h = price(H[i]), l = price(L[i]), c = price(C[i]);
            if (sec === null || !o || !h || !l || !c) continue;
            const t = align(sec * 1000, s), v = typeof V[i] === 'number' && Number.isFinite(V[i]) && (V[i] as number) > 0 ? String(V[i]) : '0';
            const prev = bars[bars.length - 1];
            if (prev && t < prev.t) continue;
            if (prev && prev.t === t) {
                if (D(h).gt(prev.h)) prev.h = h;
                if (D(l).lt(prev.l)) prev.l = l;
                prev.c = c; prev.v = str(D(prev.v).plus(v));
            } else bars.push({ t, o, h, l, c, v, bv: null, n: null, closed: false });
        }
    }
    for (const b of bars) b.closed = endOf(b.t, s) <= now;
    if (!s.rollMs) return { bars, meta };
    return { bars: rollUp(bars, s.rollMs).map((b) => ({ ...b, closed: b.t + s.rollMs! <= now })), meta };
}

export interface YahooQuote { assetId: AssetId; last: string; prevClose: string | null; high: string; low: string; ts: number }
/**
 * /v8/finance/spark payload (one-minute closes for the current session) → the latest quote per symbol.
 * `high` and `low` are the range of those minute closes; the true session range replaces them when a
 * chart for the asset is loaded.
 */
export function normYahooSpark(payload: unknown, bySymbol: Map<string, AssetId>): YahooQuote[] {
    const out: YahooQuote[] = [];
    if (!isObj(payload)) return out;
    for (const [sym, assetId] of bySymbol) {
        const r = payload[sym];
        if (!isObj(r)) continue;
        const times = asArr(r.timestamp), closes = asArr(r.close);
        let last: string | null = null, at: number | null = null, hi: string | null = null, lo: string | null = null;
        for (let i = 0; i < times.length; i++) {
            const c = price(closes[i]), sec = ts(times[i]);
            if (!c || sec === null) continue;
            last = c; at = sec * 1000;
            if (!hi || D(c).gt(hi)) hi = c;
            if (!lo || D(c).lt(lo)) lo = c;
        }
        if (last && at !== null && hi && lo) out.push({ assetId, last, prevClose: price(r.chartPreviousClose) ?? price(r.previousClose), high: hi, low: lo, ts: at });
    }
    return out;
}

export class YahooRest {
    constructor(private http: HttpClient, private base = YAHOO_REST) {}
    /** Bars for a chart (`live` asks for a short range: enough to refresh the forming bar). */
    async chart(assetId: AssetId, tf: string, live = false): Promise<YahooChart> {
        const sym = toProvider(assetId, 'yahoo'), s = SPEC[tf];
        if (!sym || !s || !tfOf(tf)) throw new Error(`yahoo: no ${tf} candles for ${assetId}`);
        const body = await this.http.json(`${this.base}/v8/finance/chart/${encodeURIComponent(sym)}?interval=${s.iv}&range=${live ? s.live : s.range}`, { feed: YAHOO_FEED });
        const c = normYahooChart(body, tf, Date.now());
        if (!c) throw new Error(`yahoo: unreadable chart response for ${assetId}`);
        return c;
    }
    async quotes(assets: AssetId[]): Promise<YahooQuote[]> {
        const map = new Map<string, AssetId>();
        for (const a of assets) { const s = toProvider(a, 'yahoo'); if (s) map.set(s, a); }
        if (!map.size) return [];
        const body = await this.http.json(`${this.base}/v8/finance/spark?symbols=${[...map.keys()].map(encodeURIComponent).join(',')}&range=1d&interval=1m`, { feed: YAHOO_FEED });
        return normYahooSpark(body, map);
    }
}
