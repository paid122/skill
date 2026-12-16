// The local order book's sync rules (Binance's documented procedure) against fixtures.
import { describe, expect, it } from 'vitest';
import { LocalBook, normDepthDiff, normDepthSnapshot, priceKey, trimNum, type DepthDiff } from '../src/providers/book';

const diff = (U: number, u: number, bids: [string, string][] = [], asks: [string, string][] = []): DepthDiff => ({ U, u, bids, asks });
const SNAP = { lastUpdateId: 100, bids: [['100.00000000', '1.50000000'], ['99.50000000', '2.00000000'], ['99.00000000', '3.00000000']] as [string, string][], asks: [['100.10000000', '0.50000000'], ['100.50000000', '4.00000000'], ['1000.00000000', '9.00000000']] as [string, string][] };

describe('normalisers', () => {
    it('parses a depthUpdate event and rejects malformed ones', () => {
        // Shape from <symbol>@depth@100ms
        expect(normDepthDiff({ e: 'depthUpdate', E: 1797417700000, s: 'BTCUSDT', U: 157, u: 160, b: [['43714.42000000', '0.10000000'], ['bad', '1'], [1, 2]], a: [['43714.43000000', '0.00000000']] }))
            .toEqual({ U: 157, u: 160, bids: [['43714.42000000', '0.10000000']], asks: [['43714.43000000', '0.00000000']] });
        expect(normDepthDiff({ e: 'depthUpdate', U: 5, u: 4, b: [], a: [] })).toBeNull();
        expect(normDepthDiff({ e: 'depthUpdate', U: '5', u: 6 })).toBeNull();
        expect(normDepthDiff({ e: 'aggTrade' })).toBeNull();
        expect(normDepthDiff({ lastUpdateId: 1, bids: [], asks: [] })).toBeNull();
    });
    it('parses a REST snapshot', () => {
        expect(normDepthSnapshot({ lastUpdateId: 100, bids: SNAP.bids, asks: SNAP.asks })).toEqual(SNAP);
        expect(normDepthSnapshot({ lastUpdateId: 100, bids: [], asks: SNAP.asks })).toBeNull();
        expect(normDepthSnapshot({ code: -1003, msg: 'Too many requests' })).toBeNull();
    });
    it('orders prices exactly, without floats', () => {
        expect(trimNum('43714.42000000')).toBe('43714.42'); expect(trimNum('100.00000000')).toBe('100'); expect(trimNum('0.00000000')).toBe('0'); expect(trimNum('1200')).toBe('1200');
        expect(priceKey('0.1') + priceKey('0.2')).toBe(priceKey('0.3'));
        expect(priceKey('9007199254740993.00000001') > priceKey('9007199254740993')).toBe(true);
        expect(priceKey('10') > priceKey('9.99999999')).toBe(true);
        expect(priceKey('0.00000100')).toBe(priceKey('0.000001'));
    });
});

describe('LocalBook sync', () => {
    it('buffers until the snapshot, drops old events, and applies the first event that straddles lastUpdateId + 1', () => {
        const b = new LocalBook();
        expect(b.onDiff(diff(90, 95, [['98.00000000', '7']]))).toBe('buffered');       // u <= 100: dropped
        expect(b.onDiff(diff(96, 100, [['97.00000000', '7']]))).toBe('buffered');      // u <= 100: dropped
        expect(b.onDiff(diff(99, 103, [['100.00000000', '1.25000000']], [['100.10000000', '0.00000000']]))).toBe('buffered'); // U <= 101 <= u: first applied
        expect(b.onDiff(diff(104, 105, [['99.75000000', '0.40000000']]))).toBe('buffered');
        expect(b.snapshot('CRYPTO:BTC-USDT', 1, 10)).toBeNull();
        expect(b.onSnapshot(SNAP)).toBe('synced');
        expect(b.synced).toBe(true);
        expect(b.lastUpdateId).toBe(105);
        expect(b.snapshot('CRYPTO:BTC-USDT', 42, 10)).toEqual({
            assetId: 'CRYPTO:BTC-USDT', venue: 'binance', ts: 42,
            bids: [['100', '1.25'], ['99.75', '0.4'], ['99.5', '2'], ['99', '3']],
            asks: [['100.5', '4'], ['1000', '9']],
        });
    });

    it('applies live events in sequence: update, insert in order, remove on zero, ignore replays', () => {
        const b = new LocalBook();
        expect(b.onSnapshot(SNAP)).toBe('synced');
        expect(b.onDiff(diff(101, 102, [['100.05000000', '0.30000000']], [['100.20000000', '1.00000000']]))).toBe('applied');
        expect(b.onDiff(diff(103, 103, [['99.50000000', '0.00000000'], ['12.00000000', '0.00000000']], [['100.10000000', '0.75000000']]))).toBe('applied');
        expect(b.onDiff(diff(101, 103, [['1.00000000', '99']]))).toBe('ignored');
        expect(b.top(10)).toEqual({ bids: [['100.05', '0.3'], ['100', '1.5'], ['99', '3']], asks: [['100.1', '0.75'], ['100.2', '1'], ['100.5', '4'], ['1000', '9']] });
        expect(b.top(1)).toEqual({ bids: [['100.05', '0.3']], asks: [['100.1', '0.75']] });
        expect(b.depth).toEqual({ bids: 3, asks: 4 });
        expect(b.crossed).toBe(false);
    });

    it('detects a sequence gap, resets, and resyncs from a fresh snapshot', () => {
        const b = new LocalBook();
        b.onSnapshot(SNAP);
        expect(b.onDiff(diff(101, 102, [['100.05000000', '0.3']]))).toBe('applied');
        // 103 is missing.
        expect(b.onDiff(diff(104, 106, [['100.06000000', '5']]))).toBe('gap');
        expect(b.synced).toBe(false);
        expect(b.snapshot('CRYPTO:BTC-USDT', 1, 10)).toBeNull();
        expect(b.depth).toEqual({ bids: 0, asks: 0 });
        // Stream continues while the new snapshot is fetched.
        expect(b.onDiff(diff(107, 108, [['100.07000000', '1']]))).toBe('buffered');
        expect(b.onDiff(diff(109, 111, [], [['100.09000000', '2']]))).toBe('buffered');
        expect(b.onSnapshot({ lastUpdateId: 108, bids: [['100.07000000', '1.00000000'], ['100.00000000', '1.50000000']], asks: [['100.10000000', '0.50000000']] })).toBe('synced');
        expect(b.top(5)).toEqual({ bids: [['100.07', '1'], ['100', '1.5']], asks: [['100.09', '2'], ['100.1', '0.5']] });
        expect(b.lastUpdateId).toBe(111);
        // After the first applied event the rule is strict: U must equal previous u + 1.
        expect(b.onDiff(diff(111, 113))).toBe('gap');
    });

    it('rejects a snapshot older than the buffered stream and keeps buffering for a newer one', () => {
        const b = new LocalBook();
        b.onDiff(diff(205, 207, [['100.01000000', '1']]));
        b.onDiff(diff(208, 210, [['100.02000000', '1']]));
        expect(b.onSnapshot(SNAP)).toBe('stale');           // lastUpdateId 100 < 205 - 1
        expect(b.synced).toBe(false);
        expect(b.buffered).toBe(2);
        expect(b.onDiff(diff(211, 212, [['100.03000000', '1']]))).toBe('buffered');
        expect(b.onSnapshot({ ...SNAP, lastUpdateId: 206 })).toBe('synced');
        expect(b.top(2).bids).toEqual([['100.03', '1'], ['100.02', '1']]);
        expect(b.lastUpdateId).toBe(212);
    });

    it('a hole inside the buffer forces another resync', () => {
        const b = new LocalBook();
        b.onDiff(diff(99, 101)); b.onDiff(diff(105, 106));
        expect(b.onSnapshot(SNAP)).toBe('gap');
        expect(b.synced).toBe(false);
        expect(b.buffered).toBe(0);
    });

    it('syncs on a quiet market (no buffered events) and requires the first live event to straddle the snapshot', () => {
        const b = new LocalBook();
        expect(b.onSnapshot(SNAP)).toBe('synced');
        expect(b.onDiff(diff(95, 100))).toBe('ignored');
        expect(b.onDiff(diff(98, 104, [['100.01000000', '2']]))).toBe('applied');
        const c = new LocalBook();
        c.onSnapshot(SNAP);
        expect(c.onDiff(diff(102, 104))).toBe('gap');
    });

    it('reports a crossed book and bounds memory by pruning the far levels', () => {
        const b = new LocalBook(10);
        b.onSnapshot(SNAP);
        const far: [string, string][] = Array.from({ length: 40 }, (_, i) => [`${50 - i}.00000000`, '1']);
        expect(b.onDiff(diff(101, 101, far))).toBe('applied');
        expect(b.depth.bids).toBe(10);
        expect(b.top(3).bids).toEqual([['100', '1.5'], ['99.5', '2'], ['99', '3']]);
        expect(b.onDiff(diff(102, 102, [['100.20000000', '1']]))).toBe('applied');
        expect(b.crossed).toBe(true);
    });
});
