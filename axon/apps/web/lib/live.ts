// High-frequency market data lives here, outside React. Components subscribe and write straight to the
// DOM (textContent / className) so a price tick never re-renders a React tree or moves the layout.
import type { Bar, BookSnapshot, Tick, TickerRow, TopBar } from '@axon/core';

type Fn<T> = (v: T) => void;
class Emitter {
    private m = new Map<string, Set<Fn<unknown>>>();
    on<T>(ev: string, fn: Fn<T>): () => void {
        let s = this.m.get(ev);
        if (!s) this.m.set(ev, (s = new Set()));
        s.add(fn as Fn<unknown>);
        return () => { s!.delete(fn as Fn<unknown>); };
    }
    emit<T>(ev: string, v: T) { const s = this.m.get(ev); if (s) for (const fn of [...s]) fn(v); }
}

export const TAPE_MAX = 300;

class Live extends Emitter {
    tickers = new Map<string, TickerRow>();
    top: TopBar | null = null;
    /** Order book and tape of the selected asset only. */
    book: BookSnapshot | null = null;
    tape: Tick[] = [];
    /** When the last message of each kind arrived (client clock), for stale display. */
    lastTickerAt = 0; lastBookAt = 0; lastTapeAt = 0;

    setTickers(rows: TickerRow[], now: number) {
        for (const r of rows) { this.tickers.set(r.assetId, r); this.emit(`ticker:${r.assetId}`, r); }
        if (rows.length) { this.lastTickerAt = now; this.emit('tickers', rows); }
    }
    setTop(t: TopBar) { this.top = t; this.emit('top', t); }
    setBook(b: BookSnapshot | null, now: number) { this.book = b; if (b) this.lastBookAt = now; this.emit('book', b); }
    addTicks(ticks: Tick[], now: number) {
        if (!ticks.length) return;
        this.tape.push(...ticks);
        if (this.tape.length > TAPE_MAX) this.tape.splice(0, this.tape.length - TAPE_MAX);
        this.lastTapeAt = now;
        this.emit('tape', ticks);
    }
    bar(channel: string, bar: Bar) { this.emit(`bar:${channel}`, bar); }
    clearAsset() { this.book = null; this.tape = []; this.emit('book', null); this.emit('tape', []); }
}
export const live = new Live();
