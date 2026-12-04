// Reads a LEDGR backup (Settings → Download backup) and turns its trades into chart data.
// Everything happens in the browser; the file is never uploaded anywhere.
import type { OHLCV } from '../src';

export interface Exec { kind: 'entry' | 'exit'; price: number; quantity: number; time: string; fees?: number }
export interface Trade {
    id: string; number: number; symbol: string; direction: 'long' | 'short' | null; date: string;
    executions: Exec[]; pointValue: number; stopPrice: number | null; targetPrice: number | null;
    manualNet: number | null; fees: number; setup?: string; grade?: string | null;
    chart?: { interval: string; bars: { t: number; o: number; h: number; l: number; c: number }[] } | null;
}

export function readBackup(text: string): Trade[] {
    let data: { app?: string; state?: { trades?: unknown } };
    try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
    if (!data || data.app !== 'ledgr' || !data.state) throw new Error('This is not a LEDGR backup. In LEDGR, go to Settings → Download backup.');
    const trades = Array.isArray(data.state.trades) ? (data.state.trades as Trade[]) : [];
    return trades
        .filter((t) => t && typeof t.id === 'string' && Array.isArray(t.executions))
        .map((t) => ({
            id: t.id, number: t.number, symbol: String(t.symbol ?? ''), direction: t.direction ?? null, date: t.date,
            executions: t.executions, pointValue: Number(t.pointValue) || 1, stopPrice: t.stopPrice ?? null, targetPrice: t.targetPrice ?? null,
            manualNet: t.manualNet ?? null, fees: Number(t.fees) || 0, setup: t.setup, grade: t.grade ?? null,
            chart: t.chart?.bars?.length ? { interval: t.chart.interval, bars: t.chart.bars } : null,
        }))
        .sort((a, b) => (b.date + b.number).localeCompare(a.date + a.number));
}

const avg = (xs: Exec[]) => { const q = xs.reduce((s, e) => s + e.quantity, 0); return q ? xs.reduce((s, e) => s + e.price * e.quantity, 0) / q : null; };
export const entries = (t: Trade) => t.executions.filter((e) => e.kind === 'entry');
export const exits = (t: Trade) => t.executions.filter((e) => e.kind === 'exit');
export const avgEntry = (t: Trade) => avg(entries(t));

/** Net P&L in the account's currency, the same way LEDGR works it out. */
export function netPnl(t: Trade): number | null {
    const en = entries(t), ex = exits(t);
    if (!en.length || !ex.length) return t.manualNet;
    const sign = t.direction === 'short' ? -1 : 1;
    const qty = Math.min(en.reduce((s, e) => s + e.quantity, 0), ex.reduce((s, e) => s + e.quantity, 0));
    const gross = sign * ((avg(ex) ?? 0) - (avg(en) ?? 0)) * qty * t.pointValue;
    const fees = t.fees + t.executions.reduce((s, e) => s + (Number(e.fees) || 0), 0);
    return gross - fees;
}

export const money = (v: number | null) => v === null ? '—' : `${v < 0 ? '-' : '+'}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

/** BTCUSD, BTC/USDT, BTC-PERP, BTC → BTCUSDT on Binance; null when it isn't a crypto pair. */
const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC', 'DOT', 'TRX', 'SUI', 'PEPE', 'SHIB', 'TON', 'NEAR', 'APT', 'ARB', 'OP'];
export function cryptoPair(symbol: string): string | null {
    const s = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(PERP|USDTM|USDM)$/, '');
    const coin = COINS.find((c) => s === c || s.startsWith(c + 'USD'));
    return coin ? `${coin}USDT` : null;
}

const TF: Record<string, string> = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
const MS: Record<string, number> = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };

/** The trade's time span (first entry → last exit), or null when it has no times. */
export function span(t: Trade): { from: number; to: number } | null {
    const ts = t.executions.map((e) => Date.parse(e.time)).filter(Number.isFinite);
    return ts.length ? { from: Math.min(...ts), to: Math.max(...ts) } : null;
}

/** Candles for a trade: the ones saved with it in LEDGR, else Binance for crypto. */
export async function candlesFor(t: Trade): Promise<{ bars: OHLCV[]; timeframe: string; source: string } | { error: string }> {
    if (t.chart) {
        return { bars: t.chart.bars.map((b) => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c })), timeframe: TF[t.chart.interval] ?? '5', source: 'saved with the trade in LEDGR' };
    }
    const pair = cryptoPair(t.symbol), s = span(t);
    if (!s) return { error: 'This trade has no entry or exit times, so it can’t be placed on a chart.' };
    if (!pair) return { error: `No candles saved for ${t.symbol}. Open the trade in LEDGR, add a price chart to it, then download a new backup. Free live data here only covers crypto.` };
    const pad = Math.max(3 * 3600e3, (s.to - s.from) * 2);
    const from = s.from - pad, to = Math.min(Date.now(), s.to + pad);
    const interval = (['1m', '5m', '15m', '1h', '4h', '1d'] as const).find((i) => (to - from) / MS[i] <= 900) ?? '1d';
    const u = `https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${interval}&startTime=${from}&endTime=${to}&limit=1000`;
    try {
        const rows = (await (await fetch(u)).json()) as [number, string, string, string, string, string][];
        if (!Array.isArray(rows) || !rows.length) return { error: `Binance has no ${pair} candles for that time.` };
        return { bars: rows.map((r) => ({ time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })), timeframe: TF[interval], source: `Binance ${pair}` };
    } catch {
        return { error: 'Couldn’t reach Binance for candles. Check your connection and try again.' };
    }
}

/** Profit in R (multiples of the risk to the stop), or null without a stop. */
export function rMultiple(t: Trade): number | null {
    const e = avgEntry(t), net = netPnl(t);
    if (e === null || net === null || t.stopPrice === null) return null;
    const qty = entries(t).reduce((s, x) => s + x.quantity, 0);
    const risk = Math.abs(e - t.stopPrice) * qty * t.pointValue;
    return risk > 0 ? net / risk : null;
}

export function duration(t: Trade): string | null {
    const s = span(t);
    if (!s || s.to === s.from) return null;
    const m = Math.round((s.to - s.from) / 60e3);
    return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

/** Clearly labelled sample (not a real trade), so the replay can be tried without a backup. */
export const SAMPLE: Trade = {
    id: 'sample', number: 0, symbol: 'BTCUSD', direction: 'long', date: '2026-12-03',
    executions: [
        { kind: 'entry', price: 52800, quantity: 0.1, time: '2026-12-03T14:52:00Z' },
        { kind: 'exit', price: 54400, quantity: 0.1, time: '2026-12-03T16:00:00Z' },
    ],
    pointValue: 1, stopPrice: 52200, targetPrice: 54600, manualNet: null, fees: 0, setup: 'Sample trade', grade: null, chart: null,
};
