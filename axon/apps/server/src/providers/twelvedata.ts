// Twelve Data: spot gold (XAU/USD) and forex, polled with the operator's own API key.
// The key is sent in a header, never in a URL, so it cannot end up in a log line. The free plan allows
// about 8 requests a minute and 800 a day, so the poller is deliberately frugal (see ingest.ts).
import { D, rollUp, str, tf as tfOf, toProvider, type AssetId, type Bar } from '@axon/core';
import { RateLimitedError, type HttpClient } from '../net/http';
import { isObj, pos, ts } from './util';

export const TWELVE_REST = 'https://api.twelvedata.com';
export const TWELVE_FEED = 'twelvedata:quotes';

const MIN = 60_000, DAY = 86_400_000;
interface Spec { iv: string; ms: number; kind: 'intraday' | 'day' | 'week' | 'month'; rollMs?: number }
const SPEC: Record<string, Spec> = {
    '1m': { iv: '1min', ms: MIN, kind: 'intraday' }, '3m': { iv: '1min', ms: MIN, kind: 'intraday', rollMs: 3 * MIN },
    '5m': { iv: '5min', ms: 5 * MIN, kind: 'intraday' }, '15m': { iv: '15min', ms: 15 * MIN, kind: 'intraday' }, '30m': { iv: '30min', ms: 30 * MIN, kind: 'intraday' },
    '1h': { iv: '1h', ms: 60 * MIN, kind: 'intraday' }, '4h': { iv: '4h', ms: 240 * MIN, kind: 'intraday' },
    '1D': { iv: '1day', ms: DAY, kind: 'day' }, '1W': { iv: '1week', ms: 7 * DAY, kind: 'week' }, '1M': { iv: '1month', ms: 30 * DAY, kind: 'month' },
};
export const twelveSupports = (tf: string) => tf in SPEC;

/** "2026-12-16 11:40:00" or "2026-12-16", both UTC (the request asks for timezone=UTC). */
const when = (v: unknown): number | null => {
    if (typeof v !== 'string') return null;
    const t = Date.parse(`${v.length === 10 ? `${v}T00:00:00` : v.replace(' ', 'T')}Z`);
    return Number.isFinite(t) ? t : null;
};
function align(t: number, s: Spec): number {
    if (s.kind === 'intraday') return Math.floor(t / s.ms) * s.ms;
    const d = new Date(t);
    if (s.kind === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return s.kind === 'week' ? day - ((d.getUTCDay() + 6) % 7) * DAY : day;
}
const endOf = (t: number, s: Spec) => { if (s.kind !== 'month') return t + s.ms; const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

/** Twelve Data reports errors, including exhausted credits, as HTTP 200 with a status field. */
export function twelveError(payload: unknown): { code: number; message: string } | null {
    if (!isObj(payload) || payload.status !== 'error') return null;
    return { code: typeof payload.code === 'number' ? payload.code : 0, message: typeof payload.message === 'string' ? payload.message : 'Twelve Data error' };
}

/** /time_series payload → bars, oldest first. Rows with a bad number or date are dropped. */
export function normTwelveSeries(payload: unknown, tf: string, now: number): Bar[] | null {
    const s = SPEC[tf];
    if (!s || !isObj(payload) || !Array.isArray(payload.values)) return null;
    const bars: Bar[] = [];
    for (const v of payload.values) {
        if (!isObj(v)) continue;
        const at = when(v.datetime), o = pos(v.open), h = pos(v.high), l = pos(v.low), c = pos(v.close);
        if (at === null || !o || !h || !l || !c) continue;
        bars.push({ t: align(at, s), o: str(o), h: str(h), l: str(l), c: str(c), v: '0', bv: null, n: null, closed: false });
    }
    bars.sort((a, b) => a.t - b.t);
    const uniq = bars.filter((b, i) => i === bars.length - 1 || bars[i + 1].t !== b.t);
    for (const b of uniq) b.closed = endOf(b.t, s) <= now;
    return s.rollMs ? rollUp(uniq, s.rollMs).map((b) => ({ ...b, closed: b.t + s.rollMs! <= now })) : uniq;
}

export interface TwelveQuote { last: string; changePct: string; high: string | null; low: string | null; ts: number | null; open: boolean }
/** /quote payload → last price, day range and whether the market is open. */
export function normTwelveQuote(payload: unknown): TwelveQuote | null {
    if (!isObj(payload)) return null;
    const last = pos(payload.close), prev = pos(payload.previous_close), hi = pos(payload.high), lo = pos(payload.low), sec = ts(payload.timestamp);
    if (!last) return null;
    return { last: str(last), changePct: prev ? last.minus(prev).div(prev).times(100).toFixed(4) : '0', high: hi ? str(hi) : null, low: lo ? str(lo) : null, ts: sec === null ? null : sec * 1000, open: payload.is_market_open === true };
}

export class TwelveRest {
    constructor(private http: HttpClient, private key: string, private base = TWELVE_REST) {}
    private async get(path: string): Promise<unknown> {
        const body = await this.http.json(`${this.base}${path}`, { feed: TWELVE_FEED, headers: { authorization: `apikey ${this.key}` } });
        const err = twelveError(body);
        if (!err) return body;
        // Out of credits for the minute or the day: back off for a minute and say so.
        if (err.code === 429) throw new RateLimitedError('api.twelvedata.com', Date.now() + 60_000, 'Twelve Data credit limit reached');
        throw new Error(`twelvedata: ${err.code === 401 ? 'the API key was rejected' : err.message}`);
    }
    async series(assetId: AssetId, tf: string, size: number): Promise<Bar[]> {
        const sym = toProvider(assetId, 'twelvedata'), s = SPEC[tf];
        if (!sym || !s || !tfOf(tf)) throw new Error(`twelvedata: no ${tf} candles for ${assetId}`);
        const n = Math.min(5000, Math.max(1, s.rollMs ? size * Math.round(s.rollMs / s.ms) : size));
        const bars = normTwelveSeries(await this.get(`/time_series?symbol=${encodeURIComponent(sym)}&interval=${s.iv}&outputsize=${n}&timezone=UTC`), tf, Date.now());
        if (!bars) throw new Error(`twelvedata: unreadable response for ${assetId}`);
        return bars;
    }
    async quote(assetId: AssetId): Promise<TwelveQuote> {
        const sym = toProvider(assetId, 'twelvedata');
        if (!sym) throw new Error(`twelvedata: ${assetId} is not available`);
        const q = normTwelveQuote(await this.get(`/quote?symbol=${encodeURIComponent(sym)}&timezone=UTC`));
        if (!q) throw new Error(`twelvedata: unreadable quote for ${assetId}`);
        return q;
    }
}
export { D };
