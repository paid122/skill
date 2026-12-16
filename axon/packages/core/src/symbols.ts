// Canonical asset IDs. Every provider symbol is mapped to `CRYPTO:BASE-QUOTE` (spot)
// or `CRYPTO:BASE-QUOTE-PERP` (perpetual swap) before it enters the system.
// Two further classes are quoted through Yahoo Finance and are paper-trading only:
// `FX:EUR-USD` (spot currency pair) and `FUT:GC-USD` (front-month future, by its root symbol).
export type Venue = 'binance' | 'binance-futures' | 'coinbase' | 'bybit' | 'okx' | 'hyperliquid' | 'coingecko' | 'yahoo' | 'twelvedata';
export type AssetClass = 'CRYPTO' | 'FX' | 'FUT';
export type AssetId = `${AssetClass}:${string}`;

export interface Asset { cls: AssetClass; base: string; quote: string; perp: boolean }

const ALIAS: Record<string, string> = { XBT: 'BTC', XDG: 'DOGE' };
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'USD', 'BTC', 'ETH', 'EUR'];
const norm = (s: string) => ALIAS[s] ?? s;

export const assetId = (base: string, quote: string, perp = false): AssetId =>
    `CRYPTO:${norm(base.toUpperCase())}-${quote.toUpperCase()}${perp ? '-PERP' : ''}`;

export function parseAssetId(id: string): Asset | null {
    const m = /^(CRYPTO|FX|FUT):([A-Z0-9]+)-([A-Z0-9]+)(-PERP)?$/.exec(id);
    if (!m || (m[4] && m[1] !== 'CRYPTO')) return null;
    return { cls: m[1] as AssetClass, base: m[2], quote: m[3], perp: !!m[4] };
}
export const classOf = (id: string): AssetClass | null => parseAssetId(id)?.cls ?? null;
export const isCrypto = (id: string) => classOf(id) === 'CRYPTO';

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
    if (/^(CRYPTO|FX|FUT):/.test(raw)) return parseAssetId(raw) ? (raw as AssetId) : null;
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
    if (venue === 'yahoo') return a.cls === 'FX' ? `${a.base}${a.quote}=X` : a.cls === 'FUT' ? `${a.base}=F` : null;
    if (venue === 'twelvedata') return a.cls === 'FX' ? `${a.base}/${a.quote}` : null;
    if (a.cls !== 'CRYPTO') return null;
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
export const spotOf = (id: string): AssetId | null => { const a = parseAssetId(id); return a && a.cls === 'CRYPTO' ? assetId(a.base, a.quote, false) : null; };
export const perpOf = (id: string): AssetId | null => { const a = parseAssetId(id); return a && a.cls === 'CRYPTO' ? assetId(a.base, a.quote, true) : null; };
export const baseOf = (id: string) => parseAssetId(id)?.base ?? id;
/** Futures roots shown by name; anything else is shown as `ROOT FUT`. */
export const FUTURE_NAMES: Record<string, string> = { GC: 'GOLD', SI: 'SILVER', HG: 'COPPER', CL: 'CRUDE OIL', NG: 'NAT GAS', ES: 'S&P 500', NQ: 'NASDAQ 100', YM: 'DOW', RTY: 'RUSSELL 2K' };
/** Spot metals are quoted like currency pairs (XAU/USD) but shown by name. */
export const METAL_NAMES: Record<string, string> = { XAU: 'GOLD SPOT', XAG: 'SILVER SPOT' };
export const display = (id: string) => {
    const a = parseAssetId(id);
    if (!a) return id;
    if (a.cls === 'FX') return a.quote === 'USD' && METAL_NAMES[a.base] ? METAL_NAMES[a.base] : `${a.base}/${a.quote}`;
    if (a.cls === 'FUT') return FUTURE_NAMES[a.base] ?? `${a.base} FUT`;
    return `${a.base}-${a.quote}${a.perp ? ' PERP' : ''}`;
};

/** Default crypto universe (PAXG is the gold-backed token); the server can be given another list with AXON_UNIVERSE. */
export const DEFAULT_UNIVERSE: AssetId[] = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'TON', 'DOT', 'LTC', 'NEAR', 'APT', 'ARB', 'OP', 'SUI', 'INJ', 'ATOM', 'UNI', 'AAVE', 'FIL', 'PEPE', 'SEI', 'PAXG']
    .map((b) => assetId(b, 'USDT'));

/**
 * Default gold, forex and futures list (AXON_TRADFI overrides it). Every instrument is quoted in USD so
 * that P&L lands in the account currency without a conversion.
 */
export const TRADFI_UNIVERSE: AssetId[] = ['FUT:GC-USD', 'FUT:SI-USD', 'FUT:CL-USD', 'FUT:ES-USD', 'FUT:NQ-USD', 'FX:EUR-USD', 'FX:GBP-USD', 'FX:AUD-USD', 'FX:NZD-USD'];
