import { D, type AssetId, type Bar, type BookSnapshot, type Tick } from '../src';
export const BTC = 'CRYPTO:BTC-USDT' as AssetId, ETH = 'CRYPTO:ETH-USDT' as AssetId;
export const tick = (ts: number, price: string, size = '1', side: 'buy' | 'sell' = 'buy'): Tick => ({ assetId: BTC, venue: 'binance', price, size, side, ts, recvTs: ts, tradeId: String(ts) + price });
export const bar = (t: number, o: number | string, h: number | string, l: number | string, c: number | string, v: number | string = 10): Bar => ({ t, o: String(o), h: String(h), l: String(l), c: String(c), v: String(v), bv: D(v).div(2).toFixed(), n: 1, closed: true });
/** Deterministic test fixture (unit tests only): a price path from a fixed list of step sizes. */
export function pathBars(steps: number[], start = 100, tfMs = 3600e3, t0 = Date.UTC(2025, 0, 1)): Bar[] {
    const out: Bar[] = []; let p = D(start);
    steps.forEach((s, i) => { const o = p, c = p.plus(s), h = (o.gt(c) ? o : c).plus('0.5'), l = (o.lt(c) ? o : c).minus('0.5'); out.push({ t: t0 + i * tfMs, o: o.toFixed(), h: h.toFixed(), l: l.toFixed(), c: c.toFixed(), v: '100', bv: s >= 0 ? '60' : '40', n: 10, closed: true }); p = c; });
    return out;
}
export const book = (mid: number, ts: number, levels = 10, size = '5', step = 1, assetId: AssetId = BTC): BookSnapshot => ({
    assetId, venue: 'binance', ts,
    bids: Array.from({ length: levels }, (_, i) => [String(mid - step * (i + 0.5)), size] as [string, string]),
    asks: Array.from({ length: levels }, (_, i) => [String(mid + step * (i + 0.5)), size] as [string, string]),
});
