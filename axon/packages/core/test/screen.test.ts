import { describe, expect, it } from 'vitest';
import { D, practiceFill, practiceStart, practiceUnrealized, screenDaily, signalHistory, sizeByRisk, type Bar } from '../src';

const DAY = 86_400_000;
/** Deterministic test bars from a list of closes: high/low 1% either side, fixed volume unless given. */
const mk = (closes: number[], vols?: number[]): Bar[] => closes.map((c, i) => ({
    t: i * DAY, o: String(i ? closes[i - 1] : c), h: String(c * 1.01), l: String(c * 0.99), c: String(c), v: String(vols?.[i] ?? 100), bv: null, n: 1, closed: true,
} as unknown as Bar));
const ramp = (n: number, from: number, step: number) => Array.from({ length: n }, (_, i) => from + i * step);

describe('screenDaily', () => {
    it('needs 30 closed bars', () => { expect(screenDaily(mk(ramp(29, 100, 1)))).toBeNull(); });
    it('ignores the unfinished day', () => {
        const bars = mk(ramp(60, 100, 1)); bars.push({ ...bars[59], t: 60 * DAY, c: '1', closed: false });
        expect(screenDaily(bars)!.close.toFixed()).toBe('159');
    });
    it('tags a steady rise as overbought, uptrend and near the high', () => {
        const s = screenDaily(mk(ramp(260, 100, 1)))!;
        expect(s.tags).toEqual(expect.arrayContaining(['OVERBOUGHT', 'UPTREND', 'NEAR HIGH']));
        expect(s.tags).not.toContain('OVERSOLD');
        expect(s.chg1!.toFixed(4)).toBe(D(359).div(358).minus(1).times(100).toFixed(4));
        expect(s.fromHiPct.toFixed()).toBe('0');
    });
    it('tags a steady fall as oversold, downtrend and near the low', () => {
        const s = screenDaily(mk(ramp(260, 400, -1)))!;
        expect(s.tags).toEqual(expect.arrayContaining(['OVERSOLD', 'DOWNTREND', 'NEAR LOW']));
    });
    it('tags a close beyond the previous 20 days as a breakout or breakdown, and not a close inside them', () => {
        const flat = Array.from({ length: 50 }, () => 100);
        expect(screenDaily(mk([...flat, 105]))!.tags).toContain('BREAKOUT');
        expect(screenDaily(mk([...flat, 95]))!.tags).toContain('BREAKDOWN');
        const inside = screenDaily(mk([...flat, 100.5]))!.tags;
        expect(inside).not.toContain('BREAKOUT'); expect(inside).not.toContain('BREAKDOWN');
    });
    it('flags a day with more than twice the average volume, and reports none where volume is zero', () => {
        const closes = ramp(60, 100, 0.1), vols = closes.map((_, i) => (i === 59 ? 250 : 100));
        expect(screenDaily(mk(closes, vols))!.tags).toContain('HIGH VOLUME');
        expect(screenDaily(mk(closes, closes.map(() => 0)))!.volRatio).toBeNull();
    });
    it('puts the range position between 0 and 100', () => {
        const s = screenDaily(mk([...ramp(40, 100, 1), 130, 125, 128]))!;
        expect(s.rangePos!.gte(0) && s.rangePos!.lte(100)).toBe(true);
    });
});

describe('sizeByRisk', () => {
    it('sizes so the stop loses exactly the chosen share of equity', () => {
        const q = sizeByRisk(D(100000), D(1), D(50000), D(49000), 'buy')!;
        expect(q.toFixed()).toBe('1');
        expect(q.times(D(50000).minus(49000)).toFixed()).toBe('1000');
        expect(sizeByRisk(D(100000), D('0.5'), D('1.07'), D('1.08'), 'sell')!.toFixed()).toBe('50000');
    });
    it('refuses a stop on the wrong side or at the entry', () => {
        expect(sizeByRisk(D(100000), D(1), D(100), D(101), 'buy')).toBeNull();
        expect(sizeByRisk(D(100000), D(1), D(100), D(99), 'sell')).toBeNull();
        expect(sizeByRisk(D(100000), D(1), D(100), D(100), 'buy')).toBeNull();
        expect(sizeByRisk(D(0), D(1), D(100), D(99), 'buy')).toBeNull();
    });
});

describe('signalHistory', () => {
    // Flat at 100, then a jump to 110 on three days (two of them breakouts), each followed by a fixed path.
    const closes: number[] = Array.from({ length: 200 }, () => 100);
    for (const d of [60, 100, 140]) { closes[d] = 110; for (let k = 1; k <= 30; k++) closes[d + k] = 110 + (d === 100 ? -k * 0.2 : k * 0.2); }
    const bars = mk(closes);
    it('counts each new appearance once and measures the close N days later', () => {
        const h = signalHistory(bars, 'BREAKOUT', 5)!;
        expect(h.n).toBe(2); // day 100's jump stays under the earlier run's highs, so it is not a breakout
        const first = signalHistory(mk(closes.slice(0, 95)), 'BREAKOUT', 5)!;
        expect(first.n).toBe(1); expect(first.up).toBe(1);
        expect(first.avgPct!.toFixed(4)).toBe(D(111).div(110).minus(1).times(100).toFixed(4));
        expect(first.baseN).toBe(95 - 21 - 5);
    });
    it('does not look ahead: a later bar cannot change an earlier count', () => {
        const a = signalHistory(mk(closes.slice(0, 95)), 'BREAKOUT', 5)!, b = signalHistory(mk([...closes.slice(0, 95), 500, 500, 500, 500, 500, 500]), 'BREAKOUT', 5)!;
        expect(b.n).toBeGreaterThanOrEqual(a.n); expect(b.up).toBeGreaterThanOrEqual(a.up);
    });
    it('has no past to test for conditions defined against the whole history, or with too few bars', () => {
        expect(signalHistory(bars, 'NEAR HIGH', 5)).toBeNull();
        expect(signalHistory(mk(closes.slice(0, 40)), 'BREAKOUT', 5)).toBeNull();
    });
});

describe('practice account', () => {
    const T = 0;
    it('realises profit on a long closed higher and a short closed lower', () => {
        let s = practiceFill(practiceStart(), 'buy', D(2), D(100), T);
        expect(practiceUnrealized(s, D(110)).toFixed()).toBe('20');
        s = practiceFill(s, 'sell', D(2), D(110), T);
        expect(s.realized.toFixed()).toBe('20'); expect(s.qty.isZero()).toBe(true); expect(s.closed.length).toBe(1);
        s = practiceFill(s, 'sell', D(1), D(110), T); s = practiceFill(s, 'buy', D(1), D(100), T);
        expect(s.realized.toFixed()).toBe('30');
    });
    it('averages adds, realises only the closed part, and re-opens at the fill price on a flip', () => {
        let s = practiceFill(practiceStart(), 'buy', D(1), D(100), T);
        s = practiceFill(s, 'buy', D(1), D(110), T);
        expect(s.avg.toFixed()).toBe('105');
        s = practiceFill(s, 'sell', D(3), D(115), T);
        expect(s.realized.toFixed()).toBe('20'); expect(s.qty.toFixed()).toBe('-1'); expect(s.avg.toFixed()).toBe('115');
        expect(practiceUnrealized(s, D(120)).toFixed()).toBe('-5');
    });
    it('ignores a zero quantity or price', () => { const s0 = practiceStart(); expect(practiceFill(s0, 'buy', D(0), D(100), T)).toBe(s0); });
});
