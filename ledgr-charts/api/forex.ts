// Forex and metals candles from Twelve Data. The key stays on the server (Vercel env var TWELVEDATA_KEY).
// Responses are cached at Vercel's edge, so every visitor shares the same few requests (the free plan
// allows about 8 a minute and 800 a day).
declare const process: { env: Record<string, string | undefined> };

const SYMBOLS = new Set(['EUR/USD', 'GBP/USD', 'AUD/USD', 'NZD/USD', 'XAU/USD', 'XAG/USD']);
const INTERVALS: Record<string, string> = { '1m': '1min', '5m': '5min', '15m': '15min', '1h': '1h', '4h': '4h', '1d': '1day' };

const json = (body: unknown, status: number, cache?: string) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache ?? 'no-store' } });

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams;
    const symbol = q.get('symbol') ?? '', interval = INTERVALS[q.get('interval') ?? ''];
    const size = Math.min(1000, Math.max(1, Number(q.get('size')) || 2));
    if (!SYMBOLS.has(symbol) || !interval) return json({ error: 'Unknown symbol or timeframe.' }, 400);
    const key = (process.env.TWELVEDATA_KEY ?? '').trim();
    if (!key) return json({ error: 'Forex isn’t connected yet. Add TWELVEDATA_KEY in Vercel and redeploy.' }, 500);

    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=${interval}&outputsize=${size}&timezone=UTC&order=asc&apikey=${encodeURIComponent(key)}`;
    let data: { status?: string; code?: number; message?: string; values?: { datetime: string; open: string; high: string; low: string; close: string }[] };
    try { data = await (await fetch(url)).json(); } catch { return json({ error: 'Twelve Data didn’t answer. Try again in a moment.' }, 502); }
    if (data.status !== 'ok' || !data.values) {
        const busy = data.code === 429;
        return json({ error: busy ? 'Free forex limit reached for now. Prices come back within a minute (or tomorrow if the daily limit is used up).' : (data.message ?? 'No data.'), busy }, busy ? 429 : 502);
    }
    const bars = data.values.map((v) => ({
        t: Date.parse((v.datetime.length === 10 ? v.datetime + 'T00:00:00' : v.datetime.replace(' ', 'T')) + 'Z'),
        o: +v.open, h: +v.high, l: +v.low, c: +v.close,
    })).filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c));
    // Big history loads change slowly; the 2-candle "latest" calls refresh every 15s.
    return json({ bars }, 200, size > 10 ? 'public, s-maxage=60, stale-while-revalidate=60' : 'public, s-maxage=15, stale-while-revalidate=10');
}
