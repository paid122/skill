// Agent 02: news. Deduplicates reports, weights by source credibility, scores sentiment and token impact.
import { baseOf } from '../symbols';
import type { NewsItem } from '../types';
import { biasOf, signal, type AgentInputs, type AgentSignal } from './types';

/** 0..1 editorial credibility. Unknown sources get 0.4. */
export const SOURCE_CREDIBILITY: Record<string, number> = {
    coindesk: 0.9, 'the block': 0.9, theblock: 0.9, cointelegraph: 0.75, decrypt: 0.75, blockworks: 0.85, 'bitcoin magazine': 0.7, cryptoslate: 0.6, 'crypto briefing': 0.6, cryptopanic: 0.5,
};
export const credibility = (source: string) => SOURCE_CREDIBILITY[source.trim().toLowerCase()] ?? 0.4;

const POS = ['surge', 'surges', 'rally', 'rallies', 'soar', 'soars', 'gain', 'gains', 'bullish', 'record', 'high', 'approve', 'approved', 'approval', 'adopt', 'adoption', 'inflow', 'inflows', 'upgrade', 'launch', 'launches', 'partnership', 'breakout', 'rebound', 'recover', 'recovers', 'buy', 'buys', 'accumulate', 'accumulates', 'win', 'wins', 'etf'];
const NEG = ['crash', 'crashes', 'plunge', 'plunges', 'drop', 'drops', 'fall', 'falls', 'bearish', 'hack', 'hacked', 'exploit', 'exploited', 'lawsuit', 'sue', 'sues', 'sued', 'ban', 'bans', 'banned', 'outflow', 'outflows', 'liquidation', 'liquidations', 'selloff', 'sell-off', 'fraud', 'scam', 'delist', 'delists', 'delisting', 'halt', 'halts', 'bankrupt', 'bankruptcy', 'reject', 'rejected', 'fine', 'fined', 'depeg', 'depegs', 'dump', 'dumps', 'investigation', 'probe', 'slump', 'slumps', 'tumble', 'tumbles'];
const NAMES: Record<string, string[]> = { BTC: ['bitcoin', 'btc'], ETH: ['ethereum', 'ether', 'eth'], SOL: ['solana', 'sol'], BNB: ['bnb', 'binance coin'], XRP: ['xrp', 'ripple'], DOGE: ['dogecoin', 'doge'], ADA: ['cardano', 'ada'], AVAX: ['avalanche', 'avax'], LINK: ['chainlink', 'link'], TON: ['toncoin', 'ton'], DOT: ['polkadot', 'dot'], LTC: ['litecoin', 'ltc'], NEAR: ['near protocol', 'near'], APT: ['aptos', 'apt'], ARB: ['arbitrum', 'arb'], OP: ['optimism'], SUI: ['sui'], INJ: ['injective', 'inj'], ATOM: ['cosmos', 'atom'], UNI: ['uniswap', 'uni'], AAVE: ['aave'], FIL: ['filecoin', 'fil'], PEPE: ['pepe'], SEI: ['sei'] };

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9$\- ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1);

/** −1..1 from a headline (and summary when present). */
export function sentiment(text: string): number {
    const ws = tokens(text);
    let p = 0, n = 0;
    for (const w of ws) { if (POS.includes(w)) p++; else if (NEG.includes(w)) n++; }
    return p + n === 0 ? 0 : (p - n) / (p + n);
}

/** Drops near-identical reports (token Jaccard ≥ 0.7), keeping the most credible, then the earliest. */
export function dedupe(items: NewsItem[]): NewsItem[] {
    const kept: { item: NewsItem; set: Set<string> }[] = [];
    for (const item of [...items].sort((a, b) => credibility(b.source) - credibility(a.source) || a.ts - b.ts)) {
        const set = new Set(tokens(item.title));
        const dup = kept.some((k) => { let inter = 0; for (const w of set) if (k.set.has(w)) inter++; const uni = set.size + k.set.size - inter; return uni > 0 && inter / uni >= 0.7; });
        if (!dup) kept.push({ item, set });
    }
    return kept.map((k) => k.item).sort((a, b) => b.ts - a.ts);
}

/** Which universe coins a story names. Empty means market-wide. */
export function mentions(text: string): string[] {
    const ws = new Set(tokens(text)), lower = text.toLowerCase();
    return Object.entries(NAMES).filter(([, names]) => names.some((n) => (n.includes(' ') ? lower.includes(n) : ws.has(n)))).map(([b]) => b);
}

export interface ScoredNews extends NewsItem { sentiment: number; credibility: number; assets: string[] }
export const scoreNews = (items: NewsItem[]): ScoredNews[] =>
    dedupe(items).map((n) => { const text = `${n.title}. ${n.summary ?? ''}`; return { ...n, sentiment: sentiment(text), credibility: credibility(n.source), assets: mentions(text) }; });

const HALF_LIFE_MS = 6 * 3600e3;

export function newsIntelligence(inp: AgentInputs): AgentSignal {
    if (!inp.newsLive) return signal('02', inp.assetId, inp.now, 'NEUTRAL', 0, 'News feeds are disconnected; no sentiment read.', {}, 'news feed disconnected');
    const base = baseOf(inp.assetId);
    const scored = scoreNews(inp.news.filter((n) => inp.now - n.ts < 48 * 3600e3));
    let num = 0, den = 0, direct = 0;
    for (const n of scored) {
        const relevant = n.assets.includes(base) ? 1 : n.assets.length === 0 ? 0.4 : 0;
        if (!relevant) continue;
        if (relevant === 1) direct++;
        const w = n.credibility * relevant * Math.pow(0.5, (inp.now - n.ts) / HALF_LIFE_MS);
        num += w * n.sentiment; den += w;
    }
    if (den === 0) return signal('02', inp.assetId, inp.now, 'NEUTRAL', 0, 'No relevant stories in the last 48 hours.', { stories: scored.length, direct_mentions: 0 });
    const score = num / den;
    // Confidence grows with the amount of credible, recent coverage.
    const conf = Math.abs(score) * Math.min(1, den / 1.5);
    const top = scored.find((n) => n.assets.includes(base)) ?? scored[0];
    return signal('02', inp.assetId, inp.now, biasOf(score, 0.15), conf, `Weighted sentiment ${score.toFixed(2)} across ${scored.length} deduplicated stories (${direct} naming ${base}).`, { stories: scored.length, direct_mentions: direct, weighted_sentiment: score.toFixed(3), top_headline: top?.title ?? null, top_source: top?.source ?? null });
}
