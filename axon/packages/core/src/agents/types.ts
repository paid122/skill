import type { AssetId } from '../symbols';
import type { AccountSnapshot, ClosedTrade } from '../trading';
import type { Bar, BookSnapshot, DerivStat, LargeTrade, Liquidation, NewsItem, OnChainStats } from '../types';

export type Bias = 'LONG' | 'SHORT' | 'NEUTRAL';
export type AgentId = '01' | '02' | '03' | '04' | '05' | '06' | '07' | '08' | '09';
export const AGENT_NAMES: Record<AgentId, string> = {
    '01': 'Market Intelligence', '02': 'News Intelligence', '03': 'Quantitative Analysis', '04': 'Technical Analysis', '05': 'On-Chain Intelligence',
    '06': 'Risk Intelligence', '07': 'Execution Intelligence', '08': 'Strategy Research', '09': 'AXON Orchestrator',
};

export interface AgentSignal {
    agentId: AgentId; agentName: string; assetId: AssetId | null; ts: number;
    bias: Bias;
    /** 0..1. A score, not money: plain number. */
    confidence: number;
    summary: string;
    evidence: Record<string, string | number | null>;
    /** DETERMINISTIC = computed from market data only. LLM = a language model refined the read. */
    mode: 'DETERMINISTIC' | 'LLM';
    /** Set when inputs were missing or the model's answer was unusable; says why. */
    degraded?: string;
}

/** Everything the analysts may look at for one asset. All of it is live provider data. */
export interface AgentInputs {
    assetId: AssetId; now: number;
    bars: Record<string, Bar[]>;
    /** 1h bars of BTC for cross-asset correlation. */
    btcBars: Bar[];
    news: NewsItem[]; newsLive: boolean;
    onchain: OnChainStats | null;
    largeTrades: LargeTrade[];
    deriv: DerivStat[]; liquidations: Liquidation[];
    book: BookSnapshot | null;
    account: AccountSnapshot | null;
    closedTrades: ClosedTrade[];
}

export const signal = (agentId: AgentId, assetId: AssetId | null, ts: number, bias: Bias, confidence: number, summary: string, evidence: AgentSignal['evidence'], degraded?: string): AgentSignal =>
    ({ agentId, agentName: AGENT_NAMES[agentId], assetId, ts, bias, confidence: Math.max(0, Math.min(1, Number.isFinite(confidence) ? confidence : 0)), summary, evidence, mode: 'DETERMINISTIC', ...(degraded ? { degraded } : {}) });

/** Turns a score in [-1, 1] into a bias once it clears the threshold. */
export const biasOf = (score: number, threshold = 0.2): Bias => (score >= threshold ? 'LONG' : score <= -threshold ? 'SHORT' : 'NEUTRAL');
export const fx = (d: { toFixed(n: number): string } | null | undefined, n = 2) => (d ? d.toFixed(n) : null);
