import { forexPrice } from './market';
// Paper trading: practice money only. No real orders, no exchange account, nothing leaves the browser.
export const START = 10_000;
export const FEE = 0.001; // 0.1% per side, like a typical crypto spot fee

export interface PaperPosition { id: string; symbol: string; side: 'long' | 'short'; qty: number; entry: number; openedAt: number; stop: number | null; target: number | null; fees: number }
export interface PaperTrade extends PaperPosition { exit: number; closedAt: number; pnl: number; reason: 'manual' | 'stop' | 'target' }
export interface PaperAccount { cash: number; start: number; positions: PaperPosition[]; history: PaperTrade[] }

const KEY = 'ledgr-charts:paper';
export function loadAccount(): PaperAccount {
    try { const a = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (a && typeof a.cash === 'number') return a; } catch { /* fresh */ }
    return { cash: START, start: START, positions: [], history: [] };
}
export function saveAccount(a: PaperAccount) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* private mode */ } }

/** What a position is worth now (collateral back plus open P&L). */
export const value = (p: PaperPosition, price: number) => p.side === 'long' ? p.qty * price : p.qty * p.entry + (p.entry - price) * p.qty;
export const openPnl = (p: PaperPosition, price: number) => (p.side === 'long' ? price - p.entry : p.entry - price) * p.qty - p.fees;
export function equity(a: PaperAccount, prices: Record<string, number>) {
    return a.cash + a.positions.reduce((s, p) => s + value(p, prices[p.symbol] ?? p.entry), 0);
}
export function rOf(t: { side: 'long' | 'short'; entry: number; stop: number | null; qty: number; pnl: number }) {
    if (t.stop === null) return null;
    const risk = Math.abs(t.entry - t.stop) * t.qty;
    return risk > 0 ? t.pnl / risk : null;
}

/** Checks a stop or target makes sense for the side; returns an error message or null. */
export function checkLevels(side: 'long' | 'short', price: number, stop: number | null, target: number | null): string | null {
    if (stop !== null && (side === 'long' ? stop >= price : stop <= price)) return side === 'long' ? 'For a buy, the stop must be below the price.' : 'For a sell, the stop must be above the price.';
    if (target !== null && (side === 'long' ? target <= price : target >= price)) return side === 'long' ? 'For a buy, the target must be above the price.' : 'For a sell, the target must be below the price.';
    return null;
}

export function open(a: PaperAccount, symbol: string, side: 'long' | 'short', usd: number, price: number, stop: number | null, target: number | null): string | null {
    if (!(usd > 0)) return 'Enter an amount.';
    const fee = usd * FEE;
    if (usd + fee > a.cash + 1e-9) return `Not enough practice cash. You have $${a.cash.toFixed(2)}.`;
    const bad = checkLevels(side, price, stop, target);
    if (bad) return bad;
    a.cash -= usd + fee;
    a.positions.push({ id: Math.random().toString(36).slice(2, 10), symbol, side, qty: usd / price, entry: price, openedAt: Date.now(), stop, target, fees: fee });
    saveAccount(a);
    return null;
}

export function close(a: PaperAccount, id: string, price: number, reason: PaperTrade['reason']): PaperTrade | null {
    const i = a.positions.findIndex((p) => p.id === id);
    if (i < 0) return null;
    const p = a.positions[i], fee = p.qty * price * FEE;
    a.cash += value(p, price) - fee;
    const t: PaperTrade = { ...p, fees: p.fees + fee, exit: price, closedAt: Date.now(), reason, pnl: (p.side === 'long' ? price - p.entry : p.entry - price) * p.qty - p.fees - fee };
    a.positions.splice(i, 1);
    a.history.unshift(t);
    saveAccount(a);
    return t;
}

/** Closes positions whose stop or target the price reached. Fills at the level itself. */
export function checkTriggers(a: PaperAccount, symbol: string, price: number): PaperTrade[] {
    const done: PaperTrade[] = [];
    for (const p of [...a.positions]) {
        if (p.symbol !== symbol) continue;
        const long = p.side === 'long';
        if (p.stop !== null && (long ? price <= p.stop : price >= p.stop)) { const t = close(a, p.id, p.stop, 'stop'); if (t) done.push(t); }
        else if (p.target !== null && (long ? price >= p.target : price <= p.target)) { const t = close(a, p.id, p.target, 'target'); if (t) done.push(t); }
    }
    return done;
}

/** Completed trades as a CSV LEDGR's importer reads ("Completed trades" format). */
export function toCsv(h: PaperTrade[]): string {
    const iso = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);
    const rows = [['Symbol', 'Direction', 'Qty', 'Entry Price', 'Exit Price', 'Entry Time', 'Exit Time', 'PnL', 'Fees']];
    for (const t of [...h].reverse()) rows.push([t.symbol, t.side === 'long' ? 'Long' : 'Short', String(+t.qty.toFixed(8)), String(t.entry), String(t.exit), iso(t.openedAt), iso(t.closedAt), t.pnl.toFixed(2), t.fees.toFixed(2)]);
    return rows.map((r) => r.join(',')).join('\n');
}

export async function prices(symbols: string[]): Promise<Record<string, number>> {
    const fx = symbols.filter((s) => s.includes('/'));
    symbols = symbols.filter((s) => !s.includes('/'));
    const out: Record<string, number> = {};
    for (const s of fx) { const p = await forexPrice(s); if (p !== null) out[s] = p; }
    if (!symbols.length) return out;
    const r = await fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(symbols))}`);
    if (!r.ok) return out;
    const rows = (await r.json()) as { symbol: string; price: string }[];
    return { ...out, ...Object.fromEntries(rows.map((x) => [x.symbol, +x.price])) };
}
