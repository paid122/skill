/**
 * A local copy of the order book, kept in sync from a snapshot plus incremental updates (Binance's documented
 * method): buffer updates, load a snapshot, drop updates older than it, then apply each update in sequence.
 * A gap in the sequence means the copy is out of date and must be reloaded.
 */

export interface BookUpdate { U: number; u: number; b: [string, string][]; a: [string, string][] }
export interface BookSnapshot { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }

export class OrderBook {
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  lastId = 0;
  ready = false;
  private buffer: BookUpdate[] = [];

  /** Feed an update. Returns "gap" when the copy can no longer be trusted (reload a snapshot). */
  update(e: BookUpdate): "ok" | "buffered" | "gap" {
    if (!this.ready) { this.buffer.push(e); if (this.buffer.length > 2000) this.buffer.shift(); return "buffered"; }
    if (e.u <= this.lastId) return "ok"; // already included
    if (e.U > this.lastId + 1) { this.ready = false; this.buffer = [e]; return "gap"; }
    this.apply(e);
    return "ok";
  }

  load(s: BookSnapshot): "ok" | "gap" {
    this.bids.clear(); this.asks.clear();
    for (const [p, q] of s.bids) this.bids.set(+p, +q);
    for (const [p, q] of s.asks) this.asks.set(+p, +q);
    this.lastId = s.lastUpdateId;
    const pending = this.buffer.filter((e) => e.u > s.lastUpdateId);
    this.buffer = [];
    if (pending.length && pending[0].U > s.lastUpdateId + 1) { this.ready = false; return "gap"; }
    this.ready = true;
    for (const e of pending) { if (e.U > this.lastId + 1) { this.ready = false; return "gap"; } this.apply(e); }
    return "ok";
  }

  private apply(e: BookUpdate) {
    for (const [p, q] of e.b) { const pr = +p, qt = +q; if (qt === 0) this.bids.delete(pr); else this.bids.set(pr, qt); }
    for (const [p, q] of e.a) { const pr = +p, qt = +q; if (qt === 0) this.asks.delete(pr); else this.asks.set(pr, qt); }
    this.lastId = e.u;
  }

  bestBid() { let m = -Infinity; for (const p of this.bids.keys()) if (p > m) m = p; return isFinite(m) ? m : null; }
  bestAsk() { let m = Infinity; for (const p of this.asks.keys()) if (p < m) m = p; return isFinite(m) ? m : null; }

  /** Resting size by level index (price / grouping), bids and asks, within [lo, hi] level keys. */
  grouped(g: number, lo: number, hi: number): { bids: Map<number, number>; asks: Map<number, number> } {
    const pack = (src: Map<number, number>, side: "bid" | "ask") => {
      const m = new Map<number, number>();
      for (const [p, q] of src) {
        // bids round down, asks round up, so a level never shows the other side's size
        const k = side === "bid" ? Math.floor(p / g + 1e-7) : Math.ceil(p / g - 1e-7);
        if (k < lo || k > hi) continue;
        m.set(k, (m.get(k) ?? 0) + q);
      }
      return m;
    };
    return { bids: pack(this.bids, "bid"), asks: pack(this.asks, "ask") };
  }
}
