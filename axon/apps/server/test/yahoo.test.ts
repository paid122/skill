import { describe, expect, it } from 'vitest';
import { classOf, display, parseAssetId, perpOf, spotOf, toCanonical, toProvider, type AssetId } from '@axon/core';
import { normYahooChart, normYahooSpark, yahooSupports } from '../src/providers/yahoo';

const chart = (timestamp: number[], q: Record<string, (number | null)[]>, meta: Record<string, unknown> = {}) => ({ chart: { result: [{ meta, timestamp, indicators: { quote: [q] } }] } });
const MIN = 60;

describe('gold, forex and futures asset IDs', () => {
    it('parses the new classes and keeps perps crypto-only', () => {
        expect(parseAssetId('FX:EUR-USD')).toEqual({ cls: 'FX', base: 'EUR', quote: 'USD', perp: false });
        expect(classOf('FUT:GC-USD')).toBe('FUT');
        expect(parseAssetId('FX:EUR-USD-PERP')).toBeNull();
        expect(toCanonical('fut:gc-usd')).toBe('FUT:GC-USD');
        expect(spotOf('FUT:GC-USD')).toBeNull();
        expect(perpOf('FX:EUR-USD')).toBeNull();
    });
    it('maps only to Yahoo, never to a crypto exchange', () => {
        expect(toProvider('FX:EUR-USD', 'yahoo')).toBe('EURUSD=X');
        expect(toProvider('FUT:GC-USD', 'yahoo')).toBe('GC=F');
        expect(toProvider('FUT:GC-USD', 'binance')).toBeNull();
        expect(toProvider('FX:EUR-USD', 'okx')).toBeNull();
        expect(toProvider('CRYPTO:BTC-USDT', 'yahoo')).toBeNull();
    });
    it('shows readable names', () => {
        expect(display('FUT:GC-USD')).toBe('GOLD');
        expect(display('FX:EUR-USD')).toBe('EUR/USD');
        expect(display('FUT:ZZ-USD')).toBe('ZZ FUT');
    });
});

describe('Yahoo chart normaliser', () => {
    it('recovers the quoted price from widened 32-bit floats', () => {
        const t = 1_797_420_000;
        const c = normYahooChart(chart([t], { open: [1.0706599950790405], high: [1.0707000494003296], low: [1.0705000162124634], close: [1.0706000328063965], volume: [0] }), '1m', (t + 120) * 1000)!;
        expect(c.bars).toEqual([{ t: t * 1000, o: '1.07066', h: '1.0707', l: '1.0705', c: '1.0706', v: '0', bv: null, n: null, closed: true }]);
    });
    it('drops periods with no trade instead of filling them', () => {
        const t = 1_797_420_000;
        const c = normYahooChart(chart([t, t + MIN, t + 2 * MIN], { open: [10, null, 12], high: [11, null, 13], low: [9, null, 11], close: [10.5, null, 12.5], volume: [5, null, 7] }), '1m', (t + 10 * MIN) * 1000)!;
        expect(c.bars.map((b) => b.t)).toEqual([t * 1000, (t + 2 * MIN) * 1000]);
    });
    it('merges the live point Yahoo appends into its own period and leaves it forming', () => {
        const mon = Date.UTC(2026, 11, 14) / 1000, wed = Date.UTC(2026, 11, 16, 11, 37) / 1000;
        const c = normYahooChart(chart([mon, wed], { open: [1.29, 1.2763], high: [1.2924, 1.2763], low: [1.2761, 1.2763], close: [1.2849, 1.2763], volume: [0, 0] }), '1W', wed * 1000)!;
        expect(c.bars).toHaveLength(1);
        expect(c.bars[0]).toMatchObject({ t: mon * 1000, o: '1.29', h: '1.2924', l: '1.2761', c: '1.2763', closed: false });
    });
    it('aligns daily bars to the UTC day and monthly bars to the first of the month', () => {
        const d = Date.UTC(2026, 11, 15, 5) / 1000;
        expect(normYahooChart(chart([d], { open: [1], high: [2], low: [1], close: [2], volume: [1] }), '1D', Date.UTC(2026, 11, 20))!.bars[0]).toMatchObject({ t: Date.UTC(2026, 11, 15), closed: true });
        const m = Date.UTC(2026, 11, 1, 5) / 1000;
        expect(normYahooChart(chart([m], { open: [1], high: [2], low: [1], close: [2], volume: [1] }), '1M', Date.UTC(2026, 11, 20))!.bars[0]).toMatchObject({ t: Date.UTC(2026, 11, 1), closed: false });
    });
    it('rolls one-minute bars up to 3m and one-hour bars up to 4h', () => {
        const t = Math.floor(1_797_420_000 / 180) * 180;
        const c = normYahooChart(chart([t, t + MIN, t + 2 * MIN, t + 3 * MIN], { open: [1, 2, 3, 4], high: [2, 3, 5, 4], low: [1, 2, 3, 4], close: [2, 3, 4, 4], volume: [1, 1, 1, 1] }), '3m', (t + 4 * MIN) * 1000)!;
        expect(c.bars).toHaveLength(2);
        expect(c.bars[0]).toMatchObject({ t: t * 1000, o: '1', h: '5', l: '1', c: '4', v: '3', closed: true });
        expect(c.bars[1].closed).toBe(false);
    });
    it('reads the session high, low and market time, and rejects junk', () => {
        const c = normYahooChart(chart([], {}, { regularMarketPrice: 3674.5, regularMarketDayHigh: 3727.2, regularMarketDayLow: 3666.9, chartPreviousClose: 3738.1, regularMarketTime: 1_797_420_229 }), '1m', 0)!;
        expect(c.meta).toEqual({ last: '3674.5', prevClose: '3738.1', dayHigh: '3727.2', dayLow: '3666.9', marketTs: 1_797_420_229_000 });
        expect(normYahooChart({ chart: { result: null, error: { code: 'Not Found' } } }, '1m', 0)).toBeNull();
        expect(normYahooChart(chart([1], { open: [1], high: [1], low: [1], close: [1], volume: [1] }), '5s', 0)).toBeNull();
    });
    it('has no sub-minute timeframes', () => {
        expect(['1s', '5s', '15s', '30s'].some(yahooSupports)).toBe(false);
        expect(['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'].every(yahooSupports)).toBe(true);
    });
});

describe('Yahoo batch quotes', () => {
    it('takes the last real minute close and its time; symbols with no data are left out', () => {
        const map = new Map<string, AssetId>([['GC=F', 'FUT:GC-USD'], ['EURUSD=X', 'FX:EUR-USD'], ['SI=F', 'FUT:SI-USD']]);
        const out = normYahooSpark({
            'GC=F': { timestamp: [100, 160, 220], close: [3674.10009765625, 3680.5, null], chartPreviousClose: 3738.1 },
            'EURUSD=X': { timestamp: [100], close: [null] },
        }, map);
        expect(out).toEqual([{ assetId: 'FUT:GC-USD', last: '3680.5', prevClose: '3738.1', high: '3680.5', low: '3674.1', ts: 160_000 }]);
    });
});

// ───────────────────────── Twelve Data ─────────────────────────
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpClient, RateLimitedError } from '../src/net/http';
import { TwelveRest, normTwelveQuote, normTwelveSeries, twelveError } from '../src/providers/twelvedata';

describe('Twelve Data normalisers', () => {
    it('turns a time series (newest first, decimal strings) into exact bars, oldest first', () => {
        const now = Date.UTC(2026, 11, 16, 11, 41, 30);
        const bars = normTwelveSeries({ status: 'ok', values: [
            { datetime: '2026-12-16 11:41:00', open: '3651.12000', high: '3651.90000', low: '3650.80000', close: '3651.45000' },
            { datetime: '2026-12-16 11:40:00', open: '3650.10000', high: '3651.30000', low: '3649.95000', close: '3651.12000' },
            { datetime: 'garbage', open: '1', high: '1', low: '1', close: '1' },
            { datetime: '2026-12-16 11:39:00', open: '3650', high: 'x', low: '3650', close: '3650' },
        ] }, '1m', now)!;
        expect(bars).toEqual([
            { t: Date.UTC(2026, 11, 16, 11, 40), o: '3650.1', h: '3651.3', l: '3649.95', c: '3651.12', v: '0', bv: null, n: null, closed: true },
            { t: Date.UTC(2026, 11, 16, 11, 41), o: '3651.12', h: '3651.9', l: '3650.8', c: '3651.45', v: '0', bv: null, n: null, closed: false },
        ]);
    });
    it('reads daily dates as UTC days and has no sub-minute data', () => {
        expect(normTwelveSeries({ values: [{ datetime: '2026-12-15', open: '1', high: '2', low: '1', close: '2' }] }, '1D', Date.UTC(2026, 11, 17))![0]).toMatchObject({ t: Date.UTC(2026, 11, 15), closed: true });
        expect(normTwelveSeries({ values: [] }, '5s', 0)).toBeNull();
        expect(normTwelveSeries({ status: 'error', code: 429 }, '1m', 0)).toBeNull();
    });
    it('reads a quote, its change and whether the market is open', () => {
        expect(normTwelveQuote({ close: '3651.45', previous_close: '3700.00', high: '3705.1', low: '3640.2', timestamp: 1_797_421_260, is_market_open: true }))
            .toEqual({ last: '3651.45', changePct: '-1.3122', high: '3705.1', low: '3640.2', ts: 1_797_421_260_000, open: true });
        expect(normTwelveQuote({ close: '3651.45', is_market_open: false })).toMatchObject({ open: false, changePct: '0' });
        expect(normTwelveQuote({ close: 'n/a' })).toBeNull();
    });
    it('recognises errors delivered with HTTP 200', () => {
        expect(twelveError({ status: 'error', code: 429, message: 'You have run out of API credits for the current minute.' })).toEqual({ code: 429, message: 'You have run out of API credits for the current minute.' });
        expect(twelveError({ status: 'ok', values: [] })).toBeNull();
    });
});

describe('TwelveRest', () => {
    it('sends the key in a header (never in the URL) and maps credit exhaustion to a rate-limit error', async () => {
        const seen: { url: string; auth: string | undefined }[] = [];
        let exhausted = false;
        const srv = createServer((req, res) => {
            seen.push({ url: req.url ?? '', auth: req.headers.authorization });
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(exhausted ? { status: 'error', code: 429, message: 'out of credits' } : { close: '3651.45', previous_close: '3700', is_market_open: true, timestamp: 1 }));
        });
        await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
        try {
            const tw = new TwelveRest(new HttpClient(), 'SECRET-KEY', `http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
            expect((await tw.quote('FX:XAU-USD')).last).toBe('3651.45');
            expect(seen[0].auth).toBe('apikey SECRET-KEY');
            expect(seen[0].url).toBe('/quote?symbol=XAU%2FUSD&timezone=UTC');
            expect(seen[0].url).not.toContain('SECRET');
            exhausted = true;
            await expect(tw.quote('FX:XAU-USD')).rejects.toBeInstanceOf(RateLimitedError);
            await expect(tw.series('CRYPTO:BTC-USDT', '1m', 2)).rejects.toThrow(/no 1m candles/);
        } finally { srv.close(); }
    });
});
