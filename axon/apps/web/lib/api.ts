// Typed REST client for the AXON server (contract: packages/core/src/protocol.ts).
import type {
    AssetId, BacktestRequest, BacktestResponse, Bootstrap, HistoryResponse, HypothesisExecution, MemoryHit, Num, OrderTicket, RiskDecision, RiskLimits,
    StateSnapshot, StrategyInfo, SubmitResponse,
} from '@axon/core';

export const API_BASE = (process.env.NEXT_PUBLIC_AXON_API ?? 'http://localhost:4100').replace(/\/+$/, '');
export const WS_URL = `${API_BASE.replace(/^http/, 'ws')}/ws`;

export class ApiError extends Error {
    constructor(message: string, readonly status: number | null, readonly kind: 'network' | 'timeout' | 'http') { super(message); }
}

async function req<T>(method: string, path: string, body?: unknown, timeoutMs = 10_000): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response;
    try {
        res = await fetch(`${API_BASE}${path}`, { method, signal: ctl.signal, cache: 'no-store', headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') throw new ApiError(`Server did not answer within ${Math.round(timeoutMs / 1000)}s.`, null, 'timeout');
        throw new ApiError('AXON server is unreachable.', null, 'network');
    } finally { clearTimeout(timer); }
    let data: unknown = null;
    try { data = await res.json(); } catch { /* empty or non-JSON body */ }
    if (!res.ok) {
        const msg = data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string' ? (data as { error: string }).error : `Server answered ${res.status}.`;
        throw new ApiError(res.status === 429 ? `Rate limited: ${msg}` : msg, res.status, 'http');
    }
    return data as T;
}
const q = (params: Record<string, string | number | null | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') u.set(k, String(v));
    return u.toString();
};

export const api = {
    bootstrap: () => req<Bootstrap>('GET', '/api/bootstrap', undefined, 6000),
    state: () => req<StateSnapshot>('GET', '/api/state', undefined, 10_000),
    history: (assetId: AssetId, tf: string, limit = 1000) => req<HistoryResponse>('GET', `/api/history?${q({ assetId, tf, limit })}`, undefined, 15_000),
    submit: (t: OrderTicket) => req<SubmitResponse>('POST', '/api/orders', t),
    preview: (t: OrderTicket) => req<RiskDecision>('POST', '/api/orders/preview', t),
    cancel: (id: string) => req<{ ok: boolean }>('DELETE', `/api/orders/${encodeURIComponent(id)}`),
    closePosition: (assetId: AssetId) => req<SubmitResponse>('POST', '/api/positions/close', { assetId }),
    protect: (assetId: AssetId, stopLoss: Num | null, takeProfit: Num | null) => req<{ ok: boolean }>('PUT', '/api/positions/protection', { assetId, stopLoss, takeProfit }),
    setLimits: (l: RiskLimits) => req<RiskLimits>('PUT', '/api/risk/limits', l),
    resetCircuit: () => req<{ ok: boolean }>('POST', '/api/risk/circuit/reset', {}),
    setAutomation: (autoTrade: boolean) => req<{ autoTrade: boolean }>('PUT', '/api/automation', { autoTrade }),
    executeHypothesis: (id: string) => req<HypothesisExecution>('POST', `/api/hypotheses/${encodeURIComponent(id)}/execute`, {}),
    strategies: () => req<StrategyInfo[]>('GET', '/api/strategies'),
    backtest: (r: BacktestRequest) => req<BacktestResponse>('POST', '/api/backtest', r, 120_000),
    memory: (query: string, assetPair?: string | null, agentId?: string | null, limit = 25) => req<MemoryHit[]>('GET', `/api/memory?${q({ query, assetPair, agentId, limit })}`),
    getDrawings: (profileId: string) => req<{ drawings: Record<string, unknown>; updatedAt: number | null }>('GET', `/api/profile/${encodeURIComponent(profileId)}/drawings`, undefined, 6000),
    putDrawings: (profileId: string, drawings: Record<string, unknown>) => req<{ ok: boolean; updatedAt: number }>('PUT', `/api/profile/${encodeURIComponent(profileId)}/drawings`, { drawings }, 6000),
};
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
