// The contract between the AXON server and the terminal UI. Both sides import these types.
//
// REST (JSON, prefix /api):
//   GET    /api/health
//   GET    /api/bootstrap                        → Bootstrap
//   GET    /api/state                            → StateSnapshot (everything needed to paint the terminal once)
//   GET    /api/history?assetId&tf&limit         → HistoryResponse
//   POST   /api/orders            OrderTicket    → SubmitResponse
//   POST   /api/orders/preview    OrderTicket    → RiskDecision
//   DELETE /api/orders/:id                       → { ok }
//   POST   /api/positions/close   { assetId }    → SubmitResponse
//   PUT    /api/positions/protection { assetId, stopLoss, takeProfit } → { ok }
//   GET    /api/risk/limits                      → RiskLimits
//   PUT    /api/risk/limits       RiskLimits     → RiskLimits          (operator only)
//   POST   /api/risk/circuit/reset               → { ok }              (operator only)
//   PUT    /api/automation        { autoTrade }  → { autoTrade }
//   POST   /api/hypotheses/:id/execute           → HypothesisExecution
//   GET    /api/strategies                       → StrategyInfo[]
//   POST   /api/backtest          BacktestRequest → BacktestResponse
//   GET    /api/memory?query&assetPair&agentId&limit → MemoryHit[]
//   GET    /api/profile/:profileId/drawings      → { drawings: Record<string, unknown>, updatedAt }
//   PUT    /api/profile/:profileId/drawings  { drawings } → { ok, updatedAt }
// Errors: non-2xx with { error: string }.
//
// WebSocket /ws: the client sends ClientMsg, the server sends ServerMsg. Channels:
//   tickers | top | feeds | intel | exec | bars:<assetId>:<tf> | book:<assetId> | trades:<assetId>
import type { BacktestConfig, BacktestResult, Params, WalkForwardResult } from './backtest';
import type { Num } from './decimal';
import type { MemoryRecord } from './memory';
import type { CircuitState, RiskDecision, RiskLimits } from './risk';
import type { AssetId } from './symbols';
import type { AccountSnapshot, AuditEvent, ClosedTrade, ExecutionMode, Fill, Order, OrderType, Side, TradeHypothesis } from './trading';
import type { Bar, BookSnapshot, DerivStat, FeedStatus, GlobalStats, LargeTrade, Liquidation, OnChainStats, Tick, Timeframe } from './types';
import type { AgentSignal, Bias } from './agents/types';
import type { ResearchReport } from './agents/desk-agents';
import type { ScoredNews } from './agents/news';

export interface Bootstrap {
    universe: AssetId[]; timeframes: Timeframe[];
    mode: ExecutionMode; modeReasons: string[];
    limits: RiskLimits;
    persistence: { db: 'postgres' | 'memory'; durable: boolean; vector: 'pgvector' | 'array' | 'memory'; timescale: boolean };
    bus: 'redis' | 'in-process';
    llm: { enabled: boolean; model: string | null };
    autoTrade: boolean;
    serverTime: number; version: string;
}

export interface TickerRow {
    assetId: AssetId; last: Num; changePct: Num; volumeQuote: Num; high: Num; low: Num; ts: number;
    /** Last 24 hourly closes, oldest first. Empty until history has loaded. */
    spark: Num[];
    /** RSI(14) on 1h closes; null until computed. */
    momentum: Num | null;
    /** Orchestrator's current bias for the asset. */
    bias: Bias | null; biasConfidence: number | null;
}

/** Top ticker bar. Any field is null while its provider is disconnected: the UI shows that, not a guess. */
export interface TopBar {
    global: GlobalStats | null;
    /** Open-interest-weighted mean funding rate across venues and assets, as a fraction. */
    fundingAvg: Num | null; fundingVenues: number;
    /** USD liquidated since `liqWindowStart` (at most 24h back). */
    liquidationsUsd: Num | null; liqWindowStart: number | null;
    /** BTC 30-day realised volatility, annualised, in percent. */
    btcRv30: Num | null;
    ts: number;
}

export interface Alert { id: string; ts: number; level: 'info' | 'warn' | 'critical'; title: string; message: string; assetId?: AssetId | null }

export interface LatencyStats { feedMs: number | null; execP50Ms: number | null; execP95Ms: number | null; samples: number }

export interface StateSnapshot {
    tickers: TickerRow[]; top: TopBar; feeds: FeedStatus[]; deriv: DerivStat[];
    signals: AgentSignal[]; hypotheses: TradeHypothesis[]; news: ScoredNews[]; newsLive: boolean;
    largeTrades: LargeTrade[]; liquidations: Liquidation[]; alerts: Alert[]; onchain: OnChainStats | null;
    research: ResearchReport[];
    account: AccountSnapshot; orders: Order[]; fills: Fill[]; trades: ClosedTrade[]; audit: AuditEvent[];
    latency: LatencyStats; circuit: CircuitState; limits: RiskLimits; autoTrade: boolean; automationFrozen: boolean;
    serverTime: number;
}

export interface HistoryResponse { assetId: AssetId; tf: string; bars: Bar[]; source: string }

export interface OrderTicket { assetId: AssetId; side: Side; type: OrderType; qty: Num; limitPrice?: Num | null; stopLoss?: Num | null; takeProfit?: Num | null }
export interface SubmitResponse { order: Order; decision: RiskDecision; fills: Fill[] }
export interface HypothesisExecution { hypothesis: TradeHypothesis; validation: { ok: boolean; reasons: string[] }; decision: RiskDecision | null; order: Order | null; reasons: string[] }

export interface StrategyInfo { id: string; name: string; description: string; defaults: Params; grid: Record<string, number[]> }
export interface BacktestRequest {
    assetId: AssetId; tf: string; strategyId: string; bars?: number;
    mode: 'single' | 'walk-forward'; params?: Params; trainBars?: number; testBars?: number;
    config?: Partial<Omit<BacktestConfig, 'tfMs'>>;
}
export type BacktestResponse = { mode: 'single'; result: BacktestResult; bars: number; from: number; to: number } | { mode: 'walk-forward'; result: WalkForwardResult; bars: number; from: number; to: number };

export type MemoryHit = Omit<MemoryRecord, 'embedding'> & { similarity: number | null };

export type ClientMsg = { op: 'subscribe'; channels: string[] } | { op: 'unsubscribe'; channels: string[] } | { op: 'ping'; t: number };

export type IntelMsg =
    | { type: 'signal'; data: AgentSignal } | { type: 'hypothesis'; data: TradeHypothesis } | { type: 'news'; data: ScoredNews[]; live: boolean }
    | { type: 'largeTrade'; data: LargeTrade } | { type: 'liquidation'; data: Liquidation } | { type: 'alert'; data: Alert }
    | { type: 'research'; data: ResearchReport } | { type: 'onchain'; data: OnChainStats | null } | { type: 'deriv'; data: DerivStat[] };
export type ExecMsg =
    | { type: 'account'; data: AccountSnapshot } | { type: 'order'; data: Order } | { type: 'fill'; data: Fill } | { type: 'trade'; data: ClosedTrade }
    | { type: 'audit'; data: AuditEvent } | { type: 'circuit'; data: CircuitState; automationFrozen: boolean } | { type: 'latency'; data: LatencyStats }
    | { type: 'limits'; data: RiskLimits } | { type: 'automation'; autoTrade: boolean };

export type ServerMsg =
    | { ch: 'tickers'; data: TickerRow[] }
    | { ch: 'top'; data: TopBar }
    | { ch: 'feeds'; data: FeedStatus[] }
    | ({ ch: 'intel' } & IntelMsg)
    | ({ ch: 'exec' } & ExecMsg)
    | { ch: `bars:${string}`; bar: Bar }
    | { ch: `book:${string}`; book: BookSnapshot }
    | { ch: `trades:${string}`; ticks: Tick[] }
    | { ch: 'pong'; t: number; serverTime: number };

export const barsChannel = (assetId: string, tf: string) => `bars:${assetId}:${tf}` as const;
export const bookChannel = (assetId: string) => `book:${assetId}` as const;
export const tradesChannel = (assetId: string) => `trades:${assetId}` as const;
