import type { Num } from './decimal';
import type { AssetId, Venue } from './symbols';

/** One executed trade on a venue, normalised. `side` is the taker's side. */
export interface Tick {
    assetId: AssetId; venue: Venue; price: Num; size: Num; side: 'buy' | 'sell';
    /** Exchange timestamp, ms since epoch (UTC). */
    ts: number;
    /** When our process received it; ts and recvTs together give feed latency. */
    recvTs: number;
    tradeId: string;
}

export interface Bar {
    /** Bar open time, ms since epoch (UTC), aligned to the timeframe. */
    t: number;
    o: Num; h: Num; l: Num; c: Num;
    /** Base volume. */
    v: Num;
    /** Taker-buy base volume; v - bv is taker-sell. Null when the source does not say. */
    bv: Num | null;
    /** Trade count, when known. */
    n: number | null;
    closed: boolean;
}

export type Level = [price: Num, size: Num];
export interface BookSnapshot { assetId: AssetId; venue: Venue; ts: number; bids: Level[]; asks: Level[] }

export interface Ticker24h {
    assetId: AssetId; venue: Venue; last: Num; open: Num; high: Num; low: Num;
    changePct: Num; volumeBase: Num; volumeQuote: Num; ts: number;
}

export interface DerivStat {
    assetId: AssetId; venue: Venue;
    /** Funding rate for the current interval as a fraction (0.0001 = 1 bp). */
    fundingRate: Num | null;
    openInterestUsd: Num | null;
    markPrice: Num | null;
    ts: number;
}

export interface Liquidation { assetId: AssetId; venue: Venue; side: 'long' | 'short'; price: Num; size: Num; usd: Num; ts: number }

export interface GlobalStats { marketCapUsd: Num; volume24hUsd: Num; btcDominancePct: Num; ts: number; source: string }

export interface NewsItem { id: string; source: string; title: string; url: string; ts: number; summary?: string }

export interface LargeTrade { assetId: AssetId; venue: Venue; side: 'buy' | 'sell'; price: Num; size: Num; usd: Num; ts: number }

export interface OnChainStats {
    /** Total USD-pegged stablecoin supply and its change. */
    stablecoinSupplyUsd: Num | null; stablecoinChange7dPct: Num | null;
    /** Bitcoin mempool. */
    btcMempoolTxs: number | null; btcFastFeeSatVb: number | null;
    ts: number; sources: string[];
}

export type FeedState = 'LIVE' | 'STALE_FEED' | 'RECONNECTING' | 'DISCONNECTED' | 'RATE_LIMITED' | 'CONNECTING';
export interface FeedStatus {
    /** e.g. `binance:trades`, `coingecko:global`. */
    feed: string; venue: string; state: FeedState;
    lastMsgTs: number | null; since: number; detail?: string;
    /** Reconnect attempts since the feed was last healthy. */
    attempts?: number;
}

export interface Timeframe { id: string; ms: number; native: boolean }
/** `native` means Binance serves it directly; the rest are built from ticks / 1s bars. */
export const TIMEFRAMES: Timeframe[] = [
    { id: '1s', ms: 1e3, native: true }, { id: '5s', ms: 5e3, native: false }, { id: '15s', ms: 15e3, native: false }, { id: '30s', ms: 30e3, native: false },
    { id: '1m', ms: 60e3, native: true }, { id: '3m', ms: 180e3, native: true }, { id: '5m', ms: 300e3, native: true }, { id: '15m', ms: 900e3, native: true },
    { id: '30m', ms: 1800e3, native: true }, { id: '1h', ms: 3600e3, native: true }, { id: '4h', ms: 14400e3, native: true },
    { id: '1D', ms: 86400e3, native: true }, { id: '1W', ms: 604800e3, native: true }, { id: '1M', ms: 2592000e3, native: true },
];
export const tf = (id: string) => TIMEFRAMES.find((t) => t.id === id) ?? null;

/** Feeds older than this are flagged STALE_FEED. */
export const STALE_AFTER_MS = 3000;
/** No heartbeat for this long forces a reconnect. */
export const HEARTBEAT_TIMEOUT_MS = 5000;
