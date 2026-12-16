// Schedules the nine agents. Agents 01–05 analyse live data, Agent 09 proposes, the quant/TA validation and
// Agent 06 (the deterministic risk engine's voice) judge, and only then may an order be routed, always
// through TradingDesk.submit. A model, when enabled, can only veto or lower conviction.
import {
    D, LlmGuard, marketIntelligence, newsIntelligence, onChainIntelligence, orchestrate, outcomeScore, perpOf, planExecution, quantAnalysis, researchSignal, riskIntelligence, riskReview,
    signal, technicalAnalysis, uid, validateHypothesis,
    type AgentId, type AgentInputs, type AgentSignal, type AssetId, type Bar, type ClosedTrade, type HypothesisExecution, type LargeTrade, type NewMemory, type ObservationType, type ResearchReport, type TradeHypothesis,
} from '@axon/core';
import type { Bus } from '../bus';
import type { Config } from '../config';
import type { Store } from '../db/store';
import type { Ingest } from '../ingest';
import { runJob } from '../jobs';
import { AnthropicLlm, llmCredentialPresent } from '../llm/anthropic';
import { errMsg, log } from '../log';
import { AppState, push } from '../state';
import type { Trading } from '../trading';

const HYPOTHESIS_TTL_MS = 15 * 60_000;
const RESEARCH_EVERY_MS = 30 * 60_000;
const TFS = ['15m', '1h', '4h', '1D'] as const;
const memId = (hypothesisId: string) => `mem_${hypothesisId}`;

export class AgentRunner {
    readonly llm: LlmGuard | null;
    private timers: (ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>)[] = [];
    private running = new Set<string>();
    private lastSaved = new Map<string, { bias: string; ts: number }>();
    private lastDesk = new Map<string, string>();
    private lastEventMemory = new Map<string, number>();
    private stopped = false;

    constructor(private cfg: Config, private bus: Bus, private state: AppState, private store: Store, private ingest: Ingest, private trading: Trading) {
        let llm: LlmGuard | null = null;
        if (cfg.llmOn && llmCredentialPresent()) {
            try {
                llm = new LlmGuard(new AnthropicLlm(cfg.llmModel), (key, error) => {
                    log.throttled('warn', `llm:${key}`, 60_000, 'language model answer unusable; no trade produced from it', { key, error });
                    this.trading.audit('AGENT_ERROR', 'agent-09', `Language model output rejected (${key}): ${error}`);
                });
            } catch (e) { log.warn('language model client could not be created; agents stay deterministic', { error: errMsg(e) }); }
        } else if (cfg.llmOn) log.warn('AXON_LLM=on but no API credential is configured; agents stay deterministic');
        this.llm = llm;
    }

    start() {
        const assets = this.cfg.agentAssets, step = Math.max(250, Math.floor(this.cfg.agentIntervalMs / Math.max(1, assets.length)));
        assets.forEach((a, i) => {
            this.ingest.pinBook(a, true);
            // Staggered so the provider is not hit with every asset's history at once.
            this.timers.push(setTimeout(() => {
                void this.runAsset(a);
                const t = setInterval(() => void this.runAsset(a), this.cfg.agentIntervalMs); t.unref?.(); this.timers.push(t);
            }, 3000 + Math.min(i * step, i * 4000)));
            this.timers.push(setTimeout(() => {
                void this.research(a);
                const t = setInterval(() => void this.research(a), RESEARCH_EVERY_MS); t.unref?.(); this.timers.push(t);
            }, 45_000 + i * 20_000));
        });
        const every = (ms: number, fn: () => void) => { const t = setInterval(() => { try { fn(); } catch (e) { log.throttled('error', `agents:${ms}`, 10_000, 'agent timer failed', { error: errMsg(e) }); } }, ms); t.unref?.(); this.timers.push(t); };
        every(15_000, () => this.deskAgents());
        every(30_000, () => this.expire());
        this.timers.push(setTimeout(() => this.deskAgents(), 2000));
    }
    stop() { this.stopped = true; for (const t of this.timers) { clearTimeout(t); clearInterval(t); } }

    // ───────── publishing ─────────
    private remember(r: Omit<NewMemory, 'id' | 'outcome_score'> & { id?: string; outcome_score?: number | null }) {
        this.store.memory.put({ id: r.id ?? uid('mem'), outcome_score: r.outcome_score ?? null, ...r } as NewMemory)
            .catch((e) => log.throttled('error', 'memory:put', 30_000, 'could not write agent memory', { error: errMsg(e) }));
    }
    private emitSignal(s: AgentSignal) {
        const key = `${s.agentId}:${s.assetId ?? '*'}`, prev = this.state.signals.get(key);
        this.state.setSignal(s);
        this.bus.publish({ ch: 'intel', type: 'signal', data: s });
        // The relational log keeps bias changes plus a sample every 15 minutes, not every tick of the clock.
        const saved = this.lastSaved.get(key);
        if (!saved || saved.bias !== s.bias || s.ts - saved.ts >= 15 * 60_000) { this.lastSaved.set(key, { bias: s.bias, ts: s.ts }); this.store.saveSignal(s); }
        if (!s.assetId || (prev ? prev.bias === s.bias : s.bias === 'NEUTRAL')) return;
        const type: ObservationType = s.agentId === '02' ? 'sentiment' : 'agent_observation', assetId = s.assetId;
        const write = () => this.remember({ timestamp: s.ts, asset_pair: assetId, agent_id: s.agentId, observation_type: type, content: `${s.agentName} turned ${s.bias} on ${assetId} (${(s.confidence * 100).toFixed(0)}%): ${s.summary}`, metadata_json: { bias: s.bias, previous: prev?.bias ?? null, confidence: s.confidence, evidence: s.evidence, mode: s.mode } });
        if (prev) { write(); return; }
        // First cycle after a start: this is only news if the stored memory does not already say the same.
        this.store.memory.recent(1, { assetPair: assetId, agentId: s.agentId, observationType: type })
            .then(([last]) => { if (last?.metadata_json?.bias !== s.bias) write(); })
            .catch((e) => { log.throttled('warn', 'memory:recent', 30_000, 'could not read agent memory; writing the observation anyway', { error: errMsg(e) }); write(); });
    }
    private emitHypothesis(h: TradeHypothesis) {
        const i = this.state.hypotheses.findIndex((x) => x.id === h.id);
        if (i >= 0) this.state.hypotheses[i] = h; else push(this.state.hypotheses, h, 100);
        this.store.saveHypothesis(h);
        this.bus.publish({ ch: 'intel', type: 'hypothesis', data: h });
    }

    // ───────── agents 01–05 and 09 ─────────
    private async inputs(assetId: AssetId, now: number): Promise<AgentInputs> {
        const bars: Record<string, Bar[]> = {};
        for (const tf of TFS) bars[tf] = (await this.ingest.bars(assetId, tf, 500)).filter((b) => b.closed);
        const btc = this.cfg.universe.find((a) => a.startsWith('CRYPTO:BTC-'));
        const btcBars = btc ? (btc === assetId ? bars['1h'] : (await this.ingest.bars(btc, '1h', 500)).filter((b) => b.closed)) : [];
        const perp = perpOf(assetId), ids = new Set<string>([assetId, ...(perp ? [perp] : [])]);
        const book = this.ingest.books.get(assetId) ?? null;
        return {
            assetId, now, bars, btcBars, news: this.state.newsRaw, newsLive: this.state.newsLive, onchain: this.state.onchain,
            largeTrades: this.state.largeTrades, deriv: [...this.state.deriv.values()].filter((d) => ids.has(d.assetId)), liquidations: this.state.liquidations.filter((l) => ids.has(l.assetId)),
            book: book && now - book.ts <= 5000 ? book : null, account: this.trading.desk.snapshot(), closedTrades: this.state.trades,
        };
    }

    async runAsset(assetId: AssetId) {
        if (this.stopped || this.running.has(assetId)) return;
        this.running.add(assetId);
        try {
            const now = Date.now(), inp = await this.inputs(assetId, now);
            const analysts: [AgentId, (i: AgentInputs) => AgentSignal][] = [['01', marketIntelligence], ['02', newsIntelligence], ['03', quantAnalysis], ['04', technicalAnalysis], ['05', onChainIntelligence]];
            const signals: AgentSignal[] = [];
            for (const [id, fn] of analysts) {
                let s: AgentSignal;
                try { s = fn(inp); }
                catch (e) {
                    s = signal(id, assetId, now, 'NEUTRAL', 0, 'Agent failed on this cycle; it abstains.', {}, `error: ${errMsg(e)}`);
                    log.throttled('error', `agent:${id}:${assetId}`, 60_000, 'agent failed', { agentId: id, assetId, error: errMsg(e) });
                    this.trading.audit('AGENT_ERROR', `agent-${id}`, `Agent ${id} failed on ${assetId}: ${errMsg(e)}`, undefined, assetId);
                }
                signals.push(s); this.emitSignal(s);
            }
            const out = await orchestrate(inp, signals, this.llm);
            this.emitSignal(out.signal);
            this.ingest.setBias(assetId, out.signal.bias, out.signal.confidence);
            if (out.hypothesis) await this.onHypothesis(out.hypothesis, signals);
        } catch (e) {
            log.throttled('error', `agents:${assetId}`, 60_000, 'agent cycle failed', { assetId, error: errMsg(e) });
            this.trading.audit('AGENT_ERROR', 'agent-09', `Agent cycle failed for ${assetId}: ${errMsg(e)}`, undefined, assetId);
        } finally { this.running.delete(assetId); }
    }

    private async onHypothesis(h: TradeHypothesis, signals: AgentSignal[]) {
        const now = h.ts, desk = this.trading.desk;
        // One live idea per asset and direction: do not re-propose what is already proposed or already held.
        if (this.state.hypotheses.some((x) => x.assetId === h.assetId && x.direction === h.direction && now - x.ts < HYPOTHESIS_TTL_MS)) return;
        const held = desk.portfolio.qty(h.assetId);
        if (!held.isZero() && held.isPositive() === (h.direction === 'LONG')) return;

        const validation = validateHypothesis(h, signals);
        let review = null as ReturnType<typeof riskReview> | null;
        if (!validation.ok) { h.status = 'VALIDATION_FAILED'; h.statusDetail = validation.reasons.join(' '); }
        else {
            review = riskReview(h, desk);
            if (review.verdict === 'REJECT') { h.status = 'RISK_REJECTED'; h.statusDetail = review.reasons.join(' '); }
        }
        this.emitHypothesis(h);
        this.trading.audit('HYPOTHESIS', 'agent-09', `${h.direction} ${h.assetId} entry ${h.entry} stop ${h.stopLoss} target ${h.takeProfit}, confidence ${(h.confidence * 100).toFixed(0)}%: ${h.status}${h.statusDetail ? ` (${h.statusDetail})` : ''}`, { hypothesisId: h.id, mode: h.mode, votes: h.votes }, h.assetId);
        this.remember({ id: memId(h.id), timestamp: now, asset_pair: h.assetId, agent_id: '09', observation_type: 'hypothesis', content: `Hypothesis ${h.direction} ${h.assetId} at ${h.entry}, stop ${h.stopLoss}, target ${h.takeProfit}, confidence ${(h.confidence * 100).toFixed(0)}%. ${h.rationale}`, metadata_json: { hypothesisId: h.id, status: h.status, statusDetail: h.statusDetail ?? null, votes: h.votes, mode: h.mode } });
        if (h.status === 'RISK_REJECTED') this.remember({ timestamp: now, asset_pair: h.assetId, agent_id: '06', observation_type: 'risk_event', content: `Risk engine rejected ${h.direction} ${h.assetId} (confidence ${(h.confidence * 100).toFixed(0)}%): ${h.statusDetail}`, metadata_json: { hypothesisId: h.id, checks: review?.decision?.checks.filter((c) => !c.passed) ?? [] } });
        if (h.status === 'PROPOSED' && this.state.autoTrade) await this.execute(h.id, 'auto');
    }

    /**
     * Routes a proposed hypothesis to the desk. Called by the operator (POST /api/hypotheses/:id/execute) or,
     * when auto-trading is on, straight after a proposal. Either way the order is sized by Agent 06 from the
     * risk limits and then judged again by the risk engine inside `desk.submit`.
     */
    async execute(id: string, by: 'operator' | 'auto'): Promise<HypothesisExecution> {
        const h = this.state.hypotheses.find((x) => x.id === id);
        if (!h) throw Object.assign(new Error('Hypothesis not found'), { statusCode: 404 });
        const fail = (reasons: string[], validation = { ok: false, reasons }): HypothesisExecution => ({ hypothesis: h, validation, decision: null, order: null, reasons });
        if (h.status !== 'PROPOSED') return fail([`Hypothesis is ${h.status}${h.statusDetail ? `: ${h.statusDetail}` : ''}.`]);
        if (Date.now() - h.ts > HYPOTHESIS_TTL_MS) { h.status = 'EXPIRED'; h.statusDetail = 'Older than 15 minutes'; this.emitHypothesis(h); return fail(['Hypothesis expired.']); }

        const validation = validateHypothesis(h, this.state.signalsFor(h.assetId));
        if (!validation.ok) { h.status = 'VALIDATION_FAILED'; h.statusDetail = validation.reasons.join(' '); this.emitHypothesis(h); return fail(validation.reasons, validation); }
        const desk = this.trading.desk, review = riskReview(h, desk);
        if (review.verdict === 'REJECT' || !review.order) {
            h.status = 'RISK_REJECTED'; h.statusDetail = review.reasons.join(' '); this.emitHypothesis(h);
            this.remember({ timestamp: Date.now(), asset_pair: h.assetId, agent_id: '06', observation_type: 'risk_event', content: `Risk engine rejected execution of ${h.direction} ${h.assetId}: ${h.statusDetail}`, metadata_json: { hypothesisId: h.id, by } });
            return { hypothesis: h, validation, decision: review.decision, order: null, reasons: review.reasons };
        }
        // Agent 07's read of the book is recorded with the order; the order itself is the one risk previewed.
        const book = this.ingest.books.get(h.assetId) ?? null;
        const plan = planExecution(review.order.side, D(review.order.qty), book && Date.now() - book.ts <= 5000 ? book : null, { maxSlippageBps: desk.risk.getLimits().maxSlippageBps });
        const res = await desk.submit({ ...review.order, note: `${by === 'auto' ? 'Auto-executed' : 'Operator-approved'} hypothesis. Execution plan: ${plan.style}. ${plan.reason}` });
        if (D(res.order.filledQty).gt(0)) { h.status = 'EXECUTED'; h.statusDetail = `Order ${res.order.id} filled ${res.order.filledQty} @ ${res.order.avgFillPrice}`; }
        else { h.status = 'RISK_REJECTED'; h.statusDetail = res.order.rejectReason ?? res.decision.reasons.join(' ') ?? 'Order was not filled'; }
        this.emitHypothesis(h);
        return { hypothesis: h, validation, decision: res.decision, order: res.order, reasons: res.decision.approved ? (res.order.rejectReason ? [res.order.rejectReason] : []) : res.decision.reasons };
    }

    private expire() {
        const now = Date.now();
        for (const h of this.state.hypotheses) if (h.status === 'PROPOSED' && now - h.ts > HYPOTHESIS_TTL_MS) { h.status = 'EXPIRED'; h.statusDetail = 'Not acted on within 15 minutes'; this.emitHypothesis(h); }
    }

    setAutoTrade(on: boolean) {
        this.state.autoTrade = on;
        this.bus.publish({ ch: 'exec', type: 'automation', autoTrade: on });
        this.trading.audit('SYSTEM', 'operator', `Automated execution of approved hypotheses turned ${on ? 'ON' : 'OFF'}.`);
        void this.trading.save();
    }

    // ───────── agents 06, 07 ─────────
    private deskAgents() {
        const now = Date.now();
        for (const s of [riskIntelligence(this.trading.desk, now), this.trading.executionSignal(now)]) {
            const key = s.summary + JSON.stringify(s.evidence), prev = this.lastDesk.get(s.agentId), last = this.state.signals.get(`${s.agentId}:*`);
            if (prev === key && last && now - last.ts < 60_000) continue;
            this.lastDesk.set(s.agentId, key);
            this.emitSignal(s);
        }
    }

    // ───────── agent 08 ─────────
    async research(assetId: AssetId) {
        if (this.stopped || this.running.has(`r:${assetId}`)) return;
        this.running.add(`r:${assetId}`);
        try {
            const bars = (await this.ingest.bars(assetId, '1h', 1000, 20 * 60_000)).filter((b) => b.closed);
            const report: ResearchReport = await runJob({ kind: 'research', assetId, bars, tfMs: 3600e3, closed: this.state.trades.filter((t) => t.assetId === assetId), now: Date.now() });
            this.state.research.set(assetId, report);
            this.bus.publish({ ch: 'intel', type: 'research', data: report });
            this.emitSignal(researchSignal(report));
        } catch (e) {
            log.throttled('warn', `research:${assetId}`, 60_000, 'strategy research failed', { assetId, error: errMsg(e) });
        } finally { this.running.delete(`r:${assetId}`); }
    }

    // ───────── memory hooks ─────────
    onTrade(t: ClosedTrade) {
        const score = outcomeScore(t);
        this.remember({ timestamp: t.closedAt, asset_pair: t.assetId, agent_id: '08', observation_type: 'post_trade', outcome_score: score,
            content: `Post-trade review: ${t.direction} ${t.qty} ${t.assetId} entered ${t.entry}, exited ${t.exit} via ${t.reason}; net P&L ${D(t.pnl).toFixed(4)} after ${D(t.fees).toFixed(4)} fees; held ${Math.round((t.closedAt - t.openedAt) / 60_000)} min.`,
            metadata_json: { tradeId: t.id, hypothesisId: t.hypothesisId ?? null, reason: t.reason, pnl: t.pnl, fees: t.fees, entry: t.entry, exit: t.exit, qty: t.qty } });
        if (t.hypothesisId) this.store.memory.setOutcome(memId(t.hypothesisId), score).catch((e) => log.warn('could not score hypothesis memory', { error: errMsg(e) }));
    }
    onCircuit(reason: string) {
        this.remember({ timestamp: Date.now(), asset_pair: null, agent_id: '06', observation_type: 'risk_event', content: `Circuit breaker tripped: ${reason}. Pending orders canceled, automated trading frozen.`, metadata_json: { circuit: { ...this.trading.desk.risk.getCircuit() } } });
    }
    /** Very large prints are kept as market events (at most one per asset per minute). */
    onLargeTrade(t: LargeTrade) {
        if (D(t.usd).lt(D(this.cfg.largeTradeUsd).times(10))) return;
        const last = this.lastEventMemory.get(t.assetId) ?? 0;
        if (t.ts - last < 60_000) return;
        this.lastEventMemory.set(t.assetId, t.ts);
        this.remember({ timestamp: t.ts, asset_pair: t.assetId, agent_id: '05', observation_type: 'market_event', content: `Large ${t.side} print on ${t.venue}: ${t.size} ${t.assetId} at ${t.price} (${D(t.usd).toFixed(0)} USD).`, metadata_json: { ...t } });
    }
}
