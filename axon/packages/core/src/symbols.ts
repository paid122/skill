// Canonical asset IDs. Every provider symbol is mapped to `CRYPTO:BASE-QUOTE` (spot)
// or `CRYPTO:BASE-QUOTE-PERP` (perpetual swap) before it enters the system.
export type Venue = 'binance' | 'binance-futures' | 'coinbase' | 'bybit' | 'okx' | 'hyperliquid' | 'coingecko';
export type AssetId = `CRYPTO:${string}`;

export interface Asset { base: string; quote: string; perp: boolean }

const ALIAS: Record<string, string> = { XBT: 'BTC', XDG: 'DOGE' };
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'USD', 'BTC', 'ETH', 'EUR'];
const norm = (s: string) => ALIAS[s] ?? s;

export const assetId = (base: string, quote: string, perp = false): AssetId =>
    `CRYPTO:${norm(base.toUpperCase())}-${quote.toUpperCase()}${perp ? '-PERP' : ''}`;

export function parseAssetId(id: string): Asset | null {
    const m = /^CRYPTO:([A-Z0-9]+)-([A-Z0-9]+)(-PERP)?$/.exec(id);
    return m ? { base: m[1], quote: m[2], perp: !!m[3] } : null;
}

/** Splits a concatenated pair such as BTCUSDT or XBTUSDT. */
function splitConcat(s: string): { base: string; quote: string } | null {
    for (const q of QUOTES) if (s.length > q.length && s.endsWith(q)) return { base: s.slice(0, -q.length), quote: q };
    return null;
}

/**
 * Maps any provider spelling to the canonical ID, or null when it is not a recognisable crypto pair.
 * Handles BTCUSDT, XBTUSDT, BTC-USDT, BTC-USDT-SWAP, BTC/USDT, BTC/USD:USDT, BTC_USDT, BTC-PERP and bare
 * Hyperliquid coins (BTC → USD-margined perp).
 */
export function toCanonical(symbol: string, venue?: Venue): AssetId | null {
    const raw = symbol.trim().toUpperCase();
    if (!raw) return null;
    if (raw.startsWith('CRYPTO:')) return parseAssetId(raw) ? (raw as AssetId) : null;
    // ccxt unified: BASE/QUOTE:SETTLE means a perp settled in SETTLE.
    const ccxt = /^([A-Z0-9]+)\/([A-Z0-9]+)(?::([A-Z0-9]+))?$/.exec(raw);
    if (ccxt) return assetId(ccxt[1], ccxt[3] ? ccxt[3] : ccxt[2], !!ccxt[3]);
    const parts = raw.split(/[-_]/);
    if (parts.length >= 2) {
        const tail = parts[parts.length - 1];
        const perp = tail === 'SWAP' || tail === 'PERP' || tail === 'PERPETUAL';
        if (parts.length === 2 && perp) return assetId(parts[0], venue === 'hyperliquid' ? 'USD' : 'USDT', true);
        if (/^[A-Z0-9]+$/.test(parts[0]) && /^[A-Z0-9]+$/.test(parts[1])) return assetId(parts[0], parts[1], perp);
        return null;
    }
    if (!/^[A-Z0-9]+$/.test(raw)) return null;
    const perpVenue = venue === 'binance-futures' || venue === 'bybit';
    const split = splitConcat(raw.replace(/PERP$/, ''));
    if (split) return assetId(split.base, split.quote, perpVenue || raw.endsWith('PERP'));
    if (venue === 'hyperliquid') return assetId(raw, 'USD', true);
    return null;
}

/** The symbol a venue expects for a canonical asset, or null when the venue cannot list it. */
export function toProvider(id: string, venue: Venue): string | null {
    const a = parseAssetId(id);
    if (!a) return null;
    switch (venue) {
        case 'binance': return a.perp ? null : `${a.base}${a.quote}`;
        case 'binance-futures': return `${a.base}${a.quote}`;
        case 'bybit': return `${a.base}${a.quote}`;
        case 'coinbase': return a.perp ? null : `${a.base}-${a.quote === 'USDT' ? 'USD' : a.quote}`;
        case 'okx': return `${a.base}-${a.quote}${a.perp ? '-SWAP' : ''}`;
        case 'hyperliquid': return a.base;
        case 'coingecko': return a.base.toLowerCase();
    }
}

/** The spot twin of a perp and vice versa, used to join funding/OI to the spot chart. */
export const spotOf = (id: string): AssetId | null => { const a = parseAssetId(id); return a ? assetId(a.base, a.quote, false) : null; };
export const perpOf = (id: string): AssetId | null => { const a = parseAssetId(id); return a ? assetId(a.base, a.quote, true) : null; };
export const baseOf = (id: string) => parseAssetId(id)?.base ?? id;
export const display = (id: string) => { const a = parseAssetId(id); return a ? `${a.base}-${a.quote}${a.perp ? ' PERP' : ''}` : id; };

/** Default universe. All crypto; the server can be given another list with AXON_UNIVERSE. */
export const DEFAULT_UNIVERSE: AssetId[] = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'TON', 'DOT', 'LTC', 'NEAR', 'APT', 'ARB', 'OP', 'SUI', 'INJ', 'ATOM', 'UNI', 'AAVE', 'FIL', 'PEPE', 'SEI']
    .map((b) => assetId(b, 'USDT'));
