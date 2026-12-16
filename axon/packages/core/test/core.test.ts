import { describe, expect, it } from 'vitest';
import { BarAggregator, D, cosine, embed, ind, InMemoryStore, parseAssetId, quant, rollUp, toCanonical, toDBars, toProvider, validateLimits, DEFAULT_LIMITS } from '../src';
import { bar, BTC, pathBars, tick } from './helpers';

describe('decimal precision', () => {
    it('has no binary float artefacts', () => {
        expect(0.1 + 0.2).not.toBe(0.3); // the problem being avoided
        expect(D('0.1').plus('0.2').toFixed()).toBe('0.3');
        expect(D('0.00000001').times('123456789.12345678').toFixed()).toBe('1.2345678912345678');
        expect(D('1.15').times(100).toFixed()).toBe('115');
    });
});

describe('symbol normalisation', () => {
    it('maps provider spellings to one canonical id', () => {
        for (const s of ['BTCUSDT', 'XBTUSDT', 'BTC-USDT', 'btc/usdt', 'BTC_USDT']) expect(toCanonical(s)).toBe('CRYPTO:BTC-USDT');
        expect(toCanonical('BTC/USD:USDT')).toBe('CRYPTO:BTC-USDT-PERP');
        expect(toCanonical('BTC-USDT-SWAP', 'okx')).toBe('CRYPTO:BTC-USDT-PERP');
        expect(toCanonical('BTCUSDT', 'bybit')).toBe('CRYPTO:BTC-USDT-PERP');
        expect(toCanonical('ETH', 'hyperliquid')).toBe('CRYPTO:ETH-USD-PERP');
        expect(toCanonical('BTC-USD', 'coinbase')).toBe('CRYPTO:BTC-USD');
        expect(toCanonical('EUR/USD?')).toBeNull();
        expect(toCanonical('')).toBeNull();
    });
    it('round-trips to provider symbols', () => {
        expect(toProvider('CRYPTO:BTC-USDT', 'binance')).toBe('BTCUSDT');
        expect(toProvider('CRYPTO:BTC-USDT', 'coinbase')).toBe('BTC-USD');
        expect(toProvider('CRYPTO:BTC-USDT-PERP', 'okx')).toBe('BTC-USDT-SWAP');
        expect(toProvider('CRYPTO:BTC-USDT-PERP', 'binance')).toBeNull();
        expect(parseAssetId('CRYPTO:SOL-USDT-PERP')).toEqual({ cls: 'CRYPTO', base: 'SOL', quote: 'USDT', perp: true });
    });
});

describe('BarAggregator', () => {
    it('builds 5s bars with exact volume and closes on the next bucket', () => {
        const a = new BarAggregator(5000, { latenessMs: 0 });
        a.add(tick(10_000, '100', '0.1', 'buy'));
        a.add(tick(11_000, '102', '0.2', 'sell'));
        a.add(tick(14_999, '99', '0.3', 'buy'));
        const out = a.add(tick(15_000, '101', '1'));
        const closed = out.find((b) => b.closed)!;
        expect(closed).toMatchObject({ t: 10_000, o: '100', h: '102', l: '99', c: '99', v: '0.6', bv: '0.4', n: 3 });
        expect(out[out.length - 1]).toMatchObject({ t: 15_000, closed: false, o: '101' });
    });
    it('sorts out-of-order ticks inside the lateness window before committing', () => {
        const a = new BarAggregator(5000, { latenessMs: 500 });
        a.add(tick(10_100, '100'));
        a.add(tick(10_400, '105'));        // arrives before…
        a.add(tick(10_200, '90'));         // …this earlier trade
        const closed = [...a.add(tick(16_000, '101')), ...a.flush(21_000)].filter((b) => b.closed);
        const first = closed.find((b) => b.t === 10_000)!;
        // Correct order is 100 → 90 → 105, so the close is 105 and the low 90.
        expect(first).toMatchObject({ o: '100', l: '90', h: '105', c: '105', n: 3 });
        expect(a.lateDropped).toBe(0);
    });
    it('drops ticks older than a committed bar instead of rewriting history', () => {
        const a = new BarAggregator(1000, { latenessMs: 0 });
        a.add(tick(1000, '1')); a.add(tick(2500, '2'));
        a.add(tick(1200, '50'));
        expect(a.lateDropped).toBe(1);
    });
    it('never fabricates bars for empty intervals', () => {
        const a = new BarAggregator(1000, { latenessMs: 0 });
        const out = [...a.add(tick(1000, '1')), ...a.add(tick(9000, '2')), ...a.flush(20_000)].filter((b) => b.closed);
        expect(out.map((b) => b.t)).toEqual([1000, 9000]);
    });
    it('flush closes a bar on the clock', () => {
        const a = new BarAggregator(1000, { latenessMs: 100 });
        a.add(tick(1000, '7'));
        expect(a.flush(1500)).toEqual([]);
        expect(a.flush(2200)[0]).toMatchObject({ t: 1000, c: '7', closed: true });
    });
    it('rollUp aggregates 1s bars into 5s', () => {
        const r = rollUp([bar(0, 1, 3, 1, 2, '1.5'), bar(1000, 2, 5, 2, 4, '2.5'), bar(5000, 4, 4, 3, 3, 1)], 5000);
        expect(r).toHaveLength(2);
        expect(r[0]).toMatchObject({ t: 0, o: '1', h: '5', l: '1', c: '4', v: '4' });
    });
});

describe('indicators', () => {
    const closes = (xs: number[]) => xs.map((x) => D(x));
    it('SMA and EMA', () => {
        expect(ind.sma(closes([1, 2, 3, 4, 5]), 3).map((x) => x?.toFixed() ?? null)).toEqual([null, null, '2', '3', '4']);
        // EMA(3): seed 2, then k=0.5 → 3, 4
        expect(ind.ema(closes([1, 2, 3, 4, 5]), 3).map((x) => x?.toFixed() ?? null)).toEqual([null, null, '2', '3', '4']);
    });
    it('RSI extremes and the Wilder reference value', () => {
        const up = ind.rsi(closes(Array.from({ length: 30 }, (_, i) => 100 + i)), 14);
        expect(up[29]!.toFixed()).toBe('100');
        // Wilder's textbook series: first RSI(14) ≈ 70.46
        const w = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
        expect(ind.rsi(closes(w), 14)[14]!.toNumber()).toBeCloseTo(70.46, 1);
    });
    it('Bollinger on a constant series collapses to the price', () => {
        const b = ind.bollinger(closes(new Array(25).fill(50)), 20, 2);
        expect(b.upper[24]!.toFixed()).toBe('50'); expect(b.lower[24]!.toFixed()).toBe('50');
    });
    it('ATR, MACD, StochRSI, Ichimoku, VWAP, CVD, Heikin-Ashi produce sane values', () => {
        const bars = toDBars(pathBars(Array.from({ length: 120 }, (_, i) => (i % 7 < 4 ? 1 : -0.8))));
        expect(ind.atr(bars, 14)[119]!.gt(0)).toBe(true);
        const m = ind.macd(bars.map((b) => b.c));
        expect(m.hist[119]!.toFixed(10)).toBe(m.macd[119]!.minus(m.signal[119]!).toFixed(10));
        const s = ind.stochRsi(bars.map((b) => b.c));
        expect(s.k[119]!.gte(0) && s.k[119]!.lte(100)).toBe(true);
        const ich = ind.ichimoku(bars);
        expect(ich.spanB[119]).not.toBeNull();
        expect(ind.vwap(bars)[119]!.gt(0)).toBe(true);
        expect(ind.cvd(bars)[0]!.toFixed()).toBe('20'); // bv 60 of 100 → +20
        const ha = ind.heikinAshi(bars);
        expect(ha[0].c.toFixed()).toBe(bars[0].o.plus(bars[0].h).plus(bars[0].l).plus(bars[0].c).div(4).toFixed());
    });
    it('volume profile conserves volume', () => {
        const bars = toDBars(pathBars([1, 2, -1, 3, -2, 1]));
        const vp = ind.volumeProfile(bars, 12);
        expect(vp.rows.reduce((a, r) => a.plus(r.volume), D(0)).toFixed(10)).toBe('600.0000000000');
    });
});

describe('quant', () => {
    it('max drawdown', () => {
        const r = quant.maxDrawdown([100, 120, 90, 110, 60, 130].map((x) => D(x)));
        expect(r.maxDd.toFixed()).toBe('0.5');
    });
    it('Sharpe and Sortino', () => {
        const rets = ['0.01', '0.02', '-0.01', '0.03', '0.00'].map((x) => D(x));
        // mean 0.01, sample sd = sqrt(0.00025) → 0.6325 per period
        expect(quant.sharpe(rets, 1)!.toNumber()).toBeCloseTo(0.6325, 3);
        expect(quant.sortino(rets, 1)!.toNumber()).toBeCloseTo(0.01 / Math.sqrt(0.0001 / 5), 3);
        expect(quant.sharpe([D(1), D(1)], 365)).toBeNull();
    });
    it('Hurst separates trending from mean-reverting paths', () => {
        const trend = [D(100)], revert = [D(100)];
        for (let i = 1; i < 300; i++) { trend.push(trend[i - 1].times(i % 40 < 20 ? '1.01' : '0.99')); revert.push(D(100).plus(i % 2 ? 1 : -1)); }
        expect(quant.hurst(trend)!.gt('0.6')).toBe(true);
        expect(quant.hurst(revert)!.lt('0.4')).toBe(true);
    });
    it('half-life exists for a mean-reverting series and not for a trend', () => {
        const mr: ReturnType<typeof D>[] = [D(110)];
        for (let i = 1; i < 100; i++) mr.push(D(100).plus(mr[i - 1].minus(100).times('0.8')).plus(i % 2 ? '0.3' : '-0.3'));
        expect(quant.halfLife(mr)!.gt(0)).toBe(true);
        expect(quant.halfLife(Array.from({ length: 100 }, (_, i) => D(100 + i * i)))).toBeNull();
    });
    it('trade stats', () => {
        const s = quant.tradeStats([10, -5, 20, -5].map((x) => D(x)));
        expect(s.winRate!.toFixed()).toBe('0.5'); expect(s.profitFactor!.toFixed()).toBe('3'); expect(s.expectancy!.toFixed()).toBe('5');
    });
});

describe('memory', () => {
    it('recalls the most similar record and persists outcome scores', async () => {
        const m = new InMemoryStore();
        const base = { timestamp: 1, asset_pair: BTC, agent_id: '09', observation_type: 'hypothesis' as const, metadata_json: {}, outcome_score: null };
        await m.put({ ...base, id: 'a', content: 'BTC long breakout above resistance with rising funding' });
        await m.put({ ...base, id: 'b', content: 'ETH exchange outflow spike and stablecoin issuance' });
        const hits = await m.search({ text: 'breakout above resistance BTC', limit: 1 });
        expect(hits[0].id).toBe('a');
        await m.setOutcome('a', 0.7);
        expect((await m.recent(5)).find((r) => r.id === 'a')!.outcome_score).toBe(0.7);
        expect(cosine(embed('funding rate'), embed('funding rate'))).toBeCloseTo(1, 6);
    });
});

describe('risk limit validation', () => {
    it('accepts defaults, rejects zero/missing', () => {
        expect(validateLimits(DEFAULT_LIMITS)).toEqual([]);
        expect(validateLimits({ ...DEFAULT_LIMITS, maxLeverage: '0' })).toHaveLength(1);
        expect(validateLimits(null).length).toBeGreaterThan(5);
    });
});
