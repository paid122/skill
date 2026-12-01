import { describe, expect, it } from "vitest";
import { OrderBook } from "../src/lib/orderflow/book";
import { barLevels, candlesFromKlines, Footprint, levelKey, poc, profile, stacked, type Trade } from "../src/lib/orderflow/engine";

const T0 = Date.UTC(2026, 11, 1, 10, 0);
const tr = (price: number, qty: number, buy: boolean, sec = 0): Trade => ({ price, qty, buy, time: T0 + sec * 1000 });

describe("footprint", () => {
  it("builds bars with buy/sell volume per level, delta and CVD", () => {
    const fp = new Footprint(60_000, 1);
    [tr(100.2, 2, true), tr(100.7, 1, false, 5), tr(101.1, 3, true, 10), tr(100.4, 4, false, 20)].forEach((t) => fp.add(t));
    fp.add(tr(102, 1, true, 61)); // next minute
    expect(fp.bars).toHaveLength(2);
    const [b, b2] = fp.bars;
    expect([b.o, b.h, b.l, b.c, b.vol, b.buy, b.sell, b.delta, b.trades]).toEqual([100.2, 101.1, 100.2, 100.4, 10, 5, 5, 0, 4]);
    expect(b.levels!.get(100)).toEqual({ buy: 2, sell: 5 });
    expect(b.levels!.get(101)).toEqual({ buy: 3, sell: 0 });
    expect([b2.delta, b2.cvd]).toEqual([1, 1]);
  });

  it("ignores trades older than the newest bar", () => {
    const fp = new Footprint(60_000, 1);
    fp.add(tr(100, 1, true, 65));
    fp.add(tr(99, 5, false, 10));
    expect(fp.bars).toHaveLength(1);
    expect(fp.bars[0].vol).toBe(1);
  });

  it("regroups footprints from the stored trades", () => {
    const fp = new Footprint(60_000, 1);
    [tr(100.2, 1, true), tr(101.3, 2, true), tr(104.9, 3, false)].forEach((t) => fp.add(t));
    fp.regroup(5);
    expect([...fp.bars[0].levels!.entries()]).toEqual([[20, { buy: 3, sell: 3 }]]);
    expect(levelKey(0.3, 0.1)).toBe(3); // float-safe
  });

  it("seeds history candles with delta from taker-buy volume, then continues live", () => {
    const fp = new Footprint(60_000, 1);
    const kl = [[T0 - 120_000, "99", "101", "98", "100", "10", 0, "0", 50, "7", "0", "0"], [T0 - 60_000, "100", "100", "99", "99.5", "4", 0, "0", 20, "1", "0", "0"]];
    fp.seed(candlesFromKlines(kl));
    expect(fp.bars.map((b) => [b.delta, b.cvd, b.levels])).toEqual([[4, 4, null], [-2, 2, null]]);
    fp.add(tr(99.5, 2, true, 3));
    expect(fp.bars).toHaveLength(3);
    expect(fp.bars[2].cvd).toBe(4);
  });
});

describe("imbalances, POC and profile", () => {
  const fp = new Footprint(60_000, 1);
  // level 100: sell 1 / buy 1; 101: buy 6 (vs sell 1 below → 6×); 102: buy 7 (vs sell 2 below → 3.5×) ; 103: buy 9 (vs sell 1 → 9×)
  [[100, 1, false], [100, 1, true], [101, 2, false], [101, 6, true], [102, 1, false], [102, 7, true], [103, 9, true], [103, 1, false]].forEach(([p, q, b], i) => fp.add(tr(p as number, q as number, b as boolean, i)));
  const lv = barLevels(fp.bars[0], 3);

  it("marks diagonal buy imbalances (buy ≥ 3× the selling one level down)", () => {
    expect(lv.map((l) => [l.key, l.buyImb])).toEqual([[100, false], [101, true], [102, true], [103, true]]);
  });
  it("finds 3+ stacked imbalances and the POC", () => {
    expect(stacked(lv)).toEqual([[101, 103, "buy"]]);
    expect(poc(lv)).toBe(103);
  });
  it("builds a volume profile with a value area around the POC", () => {
    const p = profile(fp.bars, 0.7);
    expect(p.poc).toBe(103);
    expect(p.max).toBe(10);
    expect(p.val! <= 103 && p.vah! >= 103).toBe(true);
    expect(p.vah).toBe(103);
    expect(p.val).toBe(101);
  });
});

describe("order book sync", () => {
  const snap = { lastUpdateId: 100, bids: [["99", "5"], ["98", "2"]] as [string, string][], asks: [["101", "4"], ["102", "1"]] as [string, string][] };

  it("buffers updates until the snapshot, then applies the newer ones in order", () => {
    const b = new OrderBook();
    expect(b.update({ U: 95, u: 99, b: [["99", "7"]], a: [] })).toBe("buffered"); // older than the snapshot: dropped
    b.update({ U: 100, u: 102, b: [["99", "8"]], a: [["101", "0"]] });
    expect(b.load(snap)).toBe("ok");
    expect([b.bids.get(99), b.asks.has(101), b.bestAsk(), b.bestBid()]).toEqual([8, false, 102, 99]);
    expect(b.update({ U: 103, u: 103, b: [["100", "3"]], a: [] })).toBe("ok");
    expect(b.bestBid()).toBe(100);
  });

  it("asks for a reload when an update is missing", () => {
    const b = new OrderBook();
    b.load(snap);
    expect(b.update({ U: 105, u: 106, b: [], a: [] })).toBe("gap");
    expect(b.ready).toBe(false);
  });

  it("groups resting size by level, bids down and asks up", () => {
    const b = new OrderBook();
    b.load({ lastUpdateId: 1, bids: [["99.4", "1"], ["99.1", "2"], ["98.9", "4"]], asks: [["99.6", "3"], ["100.2", "5"]] });
    const g = b.grouped(1, 90, 110);
    expect([...g.bids.entries()].sort()).toEqual([[98, 4], [99, 3]]);
    expect([...g.asks.entries()].sort()).toEqual([[100, 3], [101, 5]]);
  });
});
