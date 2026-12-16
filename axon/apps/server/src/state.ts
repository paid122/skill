// In-memory view of everything the terminal shows. Bounded rings; the database holds the long history.
import type { AgentSignal, Alert, AuditEvent, ClosedTrade, DerivStat, Fill, LargeTrade, Liquidation, NewsItem, OnChainStats, Order, ResearchReport, ScoredNews, TradeHypothesis } from '@axon/core';

export const push = <T>(ring: T[], item: T, cap: number) => { ring.unshift(item); if (ring.length > cap) ring.length = cap; };

export class AppState {
    signals = new Map<string, AgentSignal>();
    hypotheses: TradeHypothesis[] = [];
    newsRaw: NewsItem[] = [];
    news: ScoredNews[] = [];
    newsLive = false;
    largeTrades: LargeTrade[] = [];
    liquidations: Liquidation[] = [];
    alerts: Alert[] = [];
    onchain: OnChainStats | null = null;
    deriv = new Map<string, DerivStat>();
    research = new Map<string, ResearchReport>();
    orders = new Map<string, Order>();
    fills: Fill[] = [];
    trades: ClosedTrade[] = [];
    audit: AuditEvent[] = [];
    autoTrade = false;

    setSignal(s: AgentSignal) { this.signals.set(`${s.agentId}:${s.assetId ?? '*'}`, s); }
    signalsFor(assetId: string): AgentSignal[] { return [...this.signals.values()].filter((s) => s.assetId === assetId); }
    recentOrders(n = 200): Order[] { return [...this.orders.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, n); }
    trimOrders(cap = 500) {
        if (this.orders.size <= cap) return;
        const done = [...this.orders.values()].filter((o) => o.status !== 'OPEN' && o.status !== 'PARTIALLY_FILLED').sort((a, b) => a.createdAt - b.createdAt);
        for (const o of done.slice(0, this.orders.size - cap)) this.orders.delete(o.id);
    }
}
