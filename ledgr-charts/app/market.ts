// Live crypto data from Binance's public market-data endpoints (no key, no account).
import type { Bar } from './chart/LedgrChart';

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT'];
export const TIMEFRAMES: { id: string; label: string; ms: number }[] = [
    { id: '1m', label: '1m', ms: 60e3 }, { id: '5m', label: '5m', ms: 300e3 }, { id: '15m', label: '15m', ms: 900e3 },
    { id: '1h', label: '1H', ms: 3600e3 }, { id: '4h', label: '4H', ms: 14400e3 }, { id: '1d', label: '1D', ms: 86400e3 },
];

export async function history(symbol: string, interval: string): Promise<Bar[]> {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000`);
    if (!r.ok) throw new Error(`Binance answered ${r.status}`);
    const rows = (await r.json()) as [number, string, string, string, string, string][];
    return rows.map((k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
}

/** Streams the forming candle; returns a stop function. Reconnects if the socket drops. */
export function stream(symbol: string, interval: string, onBar: (b: Bar) => void): () => void {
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
