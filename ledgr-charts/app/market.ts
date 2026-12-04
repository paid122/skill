// Live crypto data from Binance's public market-data endpoints (no key, no account).
// Forex and metals come from Twelve Data through our own /api/forex route, which keeps the key hidden.
import type { Bar } from './chart/LedgrChart';

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT'];
export const FOREX = ['EUR/USD', 'GBP/USD', 'AUD/USD', 'NZD/USD', 'XAU/USD', 'XAG/USD'];
export const isForex = (s: string) => s.includes('/');
export const FOREX_NAMES: Record<string, string> = { 'XAU/USD': 'Gold (XAU/USD)', 'XAG/USD': 'Silver (XAG/USD)' };

export const TIMEFRAMES: { id: string; label: string; ms: number }[] = [
    { id: '1m', label: '1m', ms: 60e3 }, { id: '5m', label: '5m', ms: 300e3 }, { id: '15m', label: '15m', ms: 900e3 },
    { id: '1h', label: '1H', ms: 3600e3 }, { id: '4h', label: '4H', ms: 14400e3 }, { id: '1d', label: '1D', ms: 86400e3 },
];

async function forex(symbol: string, interval: string, size: number): Promise<Bar[]> {
    const r = await fetch(`/api/forex?symbol=${encodeURIComponent(symbol)}&interval=${interval}&size=${size}`);
    const body = (await r.json().catch(() => ({}))) as { bars?: Bar[]; error?: string };
    if (!r.ok || !body.bars) throw new Error(body.error ?? `Forex prices answered ${r.status}`);
    return body.bars;
}

/** Latest forex price, for paper positions on a pair that isn't on screen. */
export async function forexPrice(symbol: string): Promise<number | null> {
    const bars = await forex(symbol, '1m', 2).catch(() => []);
    return bars.length ? bars[bars.length - 1].c : null;
}

export async function history(symbol: string, interval: string): Promise<Bar[]> {
    if (isForex(symbol)) return forex(symbol, interval, 1000);
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000`);
    if (!r.ok) throw new Error(`Binance answered ${r.status}`);
    const rows = (await r.json()) as [number, string, string, string, string, string][];
    return rows.map((k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
}

/** Streams the forming candle; returns a stop function. Reconnects if the socket drops. */
export function stream(symbol: string, interval: string, onBar: (b: Bar) => void): () => void {
    if (isForex(symbol)) {
        // The free plan has no tick stream, so ask for the newest candles every 20s while the tab is open.
        let stopped = false;
        const tick = async () => {
            if (stopped || document.hidden) return;
            for (const b of await forex(symbol, interval, 2).catch(() => [])) if (!stopped) onBar(b);
        };
        const id = setInterval(tick, 20000);
        const wake = () => { if (!document.hidden) void tick(); };
        document.addEventListener('visibilitychange', wake);
        return () => { stopped = true; clearInterval(id); document.removeEventListener('visibilitychange', wake); };
    }
    let ws: WebSocket | null = null, stopped = false, retry = 0;
    const open = () => {
        ws = new WebSocket(`wss://data-stream.binance.vision/ws/${symbol.toLowerCase()}@kline_${interval}`);
        ws.onmessage = (e) => {
            retry = 0;
            const k = JSON.parse(e.data).k;
            if (k) onBar({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v });
        };
        ws.onclose = () => { if (!stopped) setTimeout(open, Math.min(15000, 1000 * 2 ** retry++)); };
    };
    open();
    return () => { stopped = true; ws?.close(); };
}
