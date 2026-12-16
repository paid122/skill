// Every setting comes from the environment; see /.env.example for the documented list.
import { DEFAULT_LIMITS, DEFAULT_UNIVERSE, toCanonical, validateLimits, type AssetId, type RiskLimits } from '@axon/core';

const env = process.env;
const int = (k: string, d: number) => { const v = Number.parseInt(env[k] ?? '', 10); return Number.isFinite(v) && v > 0 ? v : d; };
const list = (k: string) => (env[k] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export const ALL_VENUES = ['binance', 'binance-futures', 'bybit', 'okx', 'coinbase', 'hyperliquid', 'coingecko', 'news', 'onchain'] as const;
export type VenueName = (typeof ALL_VENUES)[number];

function universe(): AssetId[] {
    const ids = list('AXON_UNIVERSE').map((s) => toCanonical(s)).filter((x): x is AssetId => x !== null && !x.endsWith('-PERP'));
    return ids.length ? [...new Set(ids)] : DEFAULT_UNIVERSE;
}

/** Limits from AXON_RISK_* overrides on top of the defaults. Invalid overrides are ignored with a warning. */
export function envLimits(): { limits: RiskLimits; warnings: string[] } {
    const map: [keyof RiskLimits, string][] = [
        ['maxPositionPct', 'AXON_RISK_MAX_POSITION_PCT'], ['maxLeverage', 'AXON_RISK_MAX_LEVERAGE'], ['maxConcentrationPct', 'AXON_RISK_MAX_CONCENTRATION_PCT'],
        ['maxDailyLossPct', 'AXON_RISK_MAX_DAILY_LOSS_PCT'], ['maxSlippageBps', 'AXON_RISK_MAX_SLIPPAGE_BPS'], ['maxRiskPerTradePct', 'AXON_RISK_MAX_RISK_PER_TRADE_PCT'],
        ['maxBookParticipationPct', 'AXON_RISK_MAX_BOOK_PARTICIPATION_PCT'], ['maxOpenPositions', 'AXON_RISK_MAX_OPEN_POSITIONS'], ['maxPriceAgeMs', 'AXON_RISK_MAX_PRICE_AGE_MS'],
    ];
    const next: Record<string, unknown> = { ...DEFAULT_LIMITS }, warnings: string[] = [];
    for (const [k, e] of map) {
        const v = env[e];
        if (v === undefined || v === '') continue;
        next[k] = k === 'maxOpenPositions' || k === 'maxPriceAgeMs' ? Number(v) : v;
    }
    const bad = validateLimits(next as unknown as RiskLimits);
    if (bad.length) { warnings.push(`Ignoring AXON_RISK_* overrides: ${bad.join('; ')}`); return { limits: DEFAULT_LIMITS, warnings }; }
    return { limits: next as unknown as RiskLimits, warnings };
}

const uni = universe();
const venues = list('AXON_VENUES').filter((v): v is VenueName => (ALL_VENUES as readonly string[]).includes(v));

export const config = {
    version: '0.1.0',
    port: int('AXON_PORT', 4100),
    host: env.AXON_HOST ?? '0.0.0.0',
    universe: uni,
    venues: new Set<VenueName>(venues.length ? venues : ALL_VENUES),
    databaseUrl: env.DATABASE_URL || null,
    redisUrl: env.REDIS_URL || null,
    largeTradeUsd: env.AXON_LARGE_TRADE_USD && /^\d+(\.\d+)?$/.test(env.AXON_LARGE_TRADE_USD) ? env.AXON_LARGE_TRADE_USD : '100000',
    paperEquity: env.AXON_PAPER_EQUITY && /^\d+(\.\d+)?$/.test(env.AXON_PAPER_EQUITY) ? env.AXON_PAPER_EQUITY : '100000',
    executionMode: env.AXON_EXECUTION_MODE ?? null,
    liveConfirm: env.AXON_LIVE_CONFIRM ?? null,
    binanceKey: env.BINANCE_API_KEY || null,
    binanceSecret: env.BINANCE_API_SECRET || null,
    binanceBaseUrl: env.BINANCE_BASE_URL || 'https://api.binance.com',
    autoTrade: env.AXON_AUTOTRADE === 'true',
    agentIntervalMs: int('AXON_AGENT_INTERVAL_MS', 60_000),
    agentAssets: (() => { const a = list('AXON_AGENT_ASSETS').map((s) => toCanonical(s)).filter((x): x is AssetId => x !== null && uni.includes(x)); return a.length ? a : uni.slice(0, 8); })(),
    llmOn: env.AXON_LLM === 'on',
    llmModel: env.AXON_LLM_MODEL || 'claude-opus-5-5',
    proxy: env.HTTPS_PROXY || env.https_proxy || null,
};
export type Config = typeof config;
