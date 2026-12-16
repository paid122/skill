import type { Num } from './decimal';
import type { AssetId } from './symbols';

export type ExecutionMode = 'PAPER_TRADING' | 'LIVE_TRADING';
export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type OrderStatus = 'OPEN' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED';
/** Who asked for the order. Only `operator` is a human; everything else is automation. */
export type OrderSource = 'operator' | 'orchestrator' | 'stop-loss' | 'take-profit' | 'circuit-breaker';

export interface OrderRequest {
    assetId: AssetId; side: Side; type: OrderType; qty: Num;
    limitPrice?: Num | null; stopLoss?: Num | null; takeProfit?: Num | null;
    source: OrderSource; hypothesisId?: string | null; note?: string;
}

export interface Order extends OrderRequest {
    id: string; mode: ExecutionMode; status: OrderStatus;
    filledQty: Num; avgFillPrice: Num | null;
    createdAt: number; updatedAt: number; rejectReason?: string;
}

export interface Fill {
    id: string; orderId: string; assetId: AssetId; side: Side; price: Num; qty: Num;
    fee: Num; liquidity: 'maker' | 'taker';
    /** Signed slippage against the reference price at submit, in basis points (positive = worse). */
    slippageBps: Num;
    realizedPnl: Num; ts: number;
    /** Submit → fill, in milliseconds. */
    latencyMs: number;
    mode: ExecutionMode;
}

export interface Position {
    assetId: AssetId;
    /** Signed: positive long, negative short. */
    qty: Num; avgEntry: Num;
    stopLoss: Num | null; takeProfit: Num | null;
    openedAt: number; realizedPnl: Num; fees: Num;
}

export interface ClosedTrade {
    id: string; assetId: AssetId; direction: 'LONG' | 'SHORT'; qty: Num; entry: Num; exit: Num;
    pnl: Num; fees: Num; openedAt: number; closedAt: number; reason: OrderSource; hypothesisId?: string | null;
}

export interface AccountSnapshot {
    mode: ExecutionMode; startingEquity: Num; cash: Num; equity: Num; unrealizedPnl: Num; realizedPnl: Num; feesPaid: Num;
    grossExposure: Num; leverage: Num;
    dayKey: string; dayStartEquity: Num; dailyPnl: Num; dailyPnlPct: Num;
    positions: (Position & { mark: Num | null; unrealizedPnl: Num; notional: Num })[];
    ts: number;
}

export type AuditKind =
    | 'ORDER_SUBMITTED' | 'RISK_APPROVED' | 'RISK_REJECTED' | 'ORDER_OPEN' | 'ORDER_FILLED' | 'ORDER_PARTIAL' | 'ORDER_CANCELED' | 'ORDER_REJECTED'
    | 'POSITION_CLOSED' | 'STOP_TRIGGERED' | 'TAKE_PROFIT_TRIGGERED' | 'CIRCUIT_BREAKER_TRIPPED' | 'CIRCUIT_BREAKER_RESET'
    | 'RISK_LIMITS_CHANGED' | 'MODE_RESOLVED' | 'HYPOTHESIS' | 'AGENT_ERROR' | 'FEED' | 'SYSTEM';

export interface AuditEvent { id: string; ts: number; kind: AuditKind; actor: string; assetId?: AssetId | null; message: string; data?: Record<string, unknown> }

/** What the Orchestrator emits. It is a proposal: nothing trades until the risk engine approves it. */
export interface TradeHypothesis {
    id: string; ts: number; assetId: AssetId; direction: 'LONG' | 'SHORT';
    entry: Num; stopLoss: Num; takeProfit: Num;
    /** 0..1 */
    confidence: number;
    rationale: string;
    /** agentId → that agent's bias and confidence at the time. */
    votes: Record<string, { bias: 'LONG' | 'SHORT' | 'NEUTRAL'; confidence: number }>;
    mode: 'DETERMINISTIC' | 'LLM';
    status: 'PROPOSED' | 'VALIDATION_FAILED' | 'RISK_REJECTED' | 'EXECUTED' | 'EXPIRED';
    statusDetail?: string;
}
