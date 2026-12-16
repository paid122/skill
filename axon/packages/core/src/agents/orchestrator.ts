// Agent 09: aggregates Agents 01–05, resolves conflicts, and proposes a structured TradeHypothesis.
// A hypothesis is only a proposal. It is validated by the quant/TA checks below, then judged by the
// deterministic risk engine (Agent 06). Nothing in this file can place an order.
import { z } from 'zod';
import { D, Decimal, str } from '../decimal';
import { atr, toDBars } from '../indicators';
import type { LlmGuard } from '../llm';
import { uid } from '../portfolio';
import type { TradeHypothesis } from '../trading';
import { signal, type AgentId, type AgentInputs, type AgentSignal, type Bias } from './types';

export const AGENT_WEIGHTS: Partial<Record<AgentId, number>> = { '01': 0.3, '04': 0.3, '03': 0.15, '02': 0.15, '05': 0.1 };
export const MIN_SCORE = 0.3;
const dirOf = (b: Bias) => (b === 'LONG' ? 1 : b === 'SHORT' ? -1 : 0);

export interface OrchestratorResult { signal: AgentSignal; hypothesis: TradeHypothesis | null }

export const LlmVerdict = z.object({
    direction: z.enum(['LONG', 'SHORT', 'NONE']),
    confidence: z.number().min(0).max(1),
    rationale: z.string().min(1).max(600),
});
export type LlmVerdict = z.infer<typeof LlmVerdict>;

export function aggregate(signals: AgentSignal[]): { score: number; conflict: string | null; agreeing: number; votes: TradeHypothesis['votes'] } {
    let num = 0, den = 0;
    const votes: TradeHypothesis['votes'] = {};
    for (const s of signals) {
        const w = AGENT_WEIGHTS[s.agentId];
        if (!w) continue;
        votes[s.agentId] = { bias: s.bias, confidence: s.confidence };
        // An agent that could not see its inputs abstains rather than voting neutral.
        if (s.degraded && s.confidence === 0) continue;
        num += w * dirOf(s.bias) * s.confidence; den += w;
    }
    const score = den ? num / den : 0;
    const m = signals.find((s) => s.agentId === '01'), t = signals.find((s) => s.agentId === '04');
    const conflict = m && t && dirOf(m.bias) * dirOf(t.bias) === -1 && m.confidence > 0.5 && t.confidence > 0.5 ? 'Market structure and technical indicators point in opposite directions with conviction.' : null;
    const agreeing = signals.filter((s) => AGENT_WEIGHTS[s.agentId] && dirOf(s.bias) !== 0 && dirOf(s.bias) === Math.sign(score)).length;
    return { score, conflict, agreeing, votes };
}

/** Builds entry/stop/target from the 1h ATR: stop 1.5 ATR away, target 3 ATR (2R). */
function levelsFor(inp: AgentInputs, dir: 1 | -1): { entry: Decimal; stop: Decimal; target: Decimal } | null {
    const bars = toDBars(inp.bars['1h'] ?? []);
    // Rounded to 6 significant digits so levels are readable prices, not 40-digit decimals.
    const a = atr(bars, 14)[bars.length - 1]?.toSignificantDigits(6);
    if (!bars.length || !a || a.isZero()) return null;
    const entry = bars[bars.length - 1].c;
    return { entry, stop: entry.minus(a.times('1.5').times(dir)), target: entry.plus(a.times(3).times(dir)) };
}

export async function orchestrate(inp: AgentInputs, signals: AgentSignal[], llm: LlmGuard | null = null): Promise<OrchestratorResult> {
    const { score, conflict, agreeing, votes } = aggregate(signals);
    const ev: AgentSignal['evidence'] = { score: score.toFixed(3), agreeing_agents: agreeing, conflict: conflict ?? 'none' };
    for (const [id, v] of Object.entries(votes)) ev[`agent_${id}`] = `${v.bias} ${(v.confidence * 100).toFixed(0)}%`;
    const none = (summary: string, degraded?: string): OrchestratorResult => ({ signal: { ...signal('09', inp.assetId, inp.now, 'NEUTRAL', Math.abs(score), summary, ev, degraded) }, hypothesis: null });

    if (conflict) return none(`No trade: ${conflict}`);
    if (Math.abs(score) < MIN_SCORE) return none(`No trade: combined score ${score.toFixed(2)} is below the ${MIN_SCORE} threshold.`);
    if (agreeing < 2) return none('No trade: fewer than two agents agree on direction.');
    const dir: 1 | -1 = score > 0 ? 1 : -1;
    let confidence = Math.min(1, Math.abs(score)), mode: TradeHypothesis['mode'] = 'DETERMINISTIC';
    let rationale = `${agreeing} agents agree ${dir === 1 ? 'long' : 'short'}; weighted score ${score.toFixed(2)}. ` + signals.filter((s) => AGENT_WEIGHTS[s.agentId] && dirOf(s.bias) === dir).map((s) => `${s.agentName}: ${s.summary}`).join(' ');

    if (llm) {
        const res = await llm.ask(`orchestrator:${inp.assetId}`,
            'You are the orchestrator of a crypto trading research desk. You receive structured findings from specialist agents for one asset. Decide whether they support a trade. You may only agree with the direction the weighted score implies or answer NONE; you cannot size, place or approve orders, and a deterministic risk engine decides independently afterwards. Reply with JSON only: {"direction":"LONG"|"SHORT"|"NONE","confidence":0..1,"rationale":"..."}.',
            JSON.stringify({ asset: inp.assetId, weightedScore: score, impliedDirection: dir === 1 ? 'LONG' : 'SHORT', agents: signals.map((s) => ({ id: s.agentId, name: s.agentName, bias: s.bias, confidence: s.confidence, summary: s.summary, evidence: s.evidence, degraded: s.degraded ?? null })) }),
            LlmVerdict, inp.now);
        if (!res.ok) {
            // Malformed or failed model output never produces a trade.
            ev.llm_error = res.error;
            return none(`No trade: the language model's answer was unusable (${res.error}).${res.value ? ` Last valid verdict was ${res.value.direction}.` : ''}`, 'LLM output invalid');
        }
        const v = res.value;
        if (v.direction === 'NONE') return none(`No trade (model review): ${v.rationale}`);
        if ((v.direction === 'LONG' ? 1 : -1) !== dir) return none('No trade: the model disagreed with the direction of the agents\' weighted score.');
        // The model may lower conviction but not raise it above what the evidence scored.
        confidence = Math.min(confidence, v.confidence); rationale = v.rationale; mode = 'LLM';
    }

    const lv = levelsFor(inp, dir);
    if (!lv) return none('No trade: cannot compute ATR-based stop and target yet.', 'insufficient history');
    const hypothesis: TradeHypothesis = {
        id: uid('hyp'), ts: inp.now, assetId: inp.assetId, direction: dir === 1 ? 'LONG' : 'SHORT', entry: str(lv.entry), stopLoss: str(lv.stop), takeProfit: str(lv.target),
        confidence, rationale, votes, mode, status: 'PROPOSED',
    };
    const s = signal('09', inp.assetId, inp.now, hypothesis.direction, confidence, `Hypothesis: ${hypothesis.direction} ${inp.assetId} at ${lv.entry.toFixed()} / stop ${lv.stop.toFixed()} / target ${lv.target.toFixed()}.`, ev);
    s.mode = mode;
    return { signal: s, hypothesis };
}

/** Step 2 of the workflow: quant and TA sanity checks on a hypothesis before it reaches the risk engine. */
export function validateHypothesis(h: TradeHypothesis, signals: AgentSignal[]): { ok: boolean; reasons: string[] } {
    const reasons: string[] = [];
    const entry = D(h.entry), stop = D(h.stopLoss), tp = D(h.takeProfit), dir = h.direction === 'LONG' ? 1 : -1;
    if (entry.lte(0) || stop.lte(0) || tp.lte(0)) reasons.push('Entry, stop and target must be positive prices.');
    else {
        if (dir === 1 ? !(stop.lt(entry) && tp.gt(entry)) : !(stop.gt(entry) && tp.lt(entry))) reasons.push('Stop and target are not on the correct sides of the entry.');
        const risk = entry.minus(stop).abs(), reward = tp.minus(entry).abs();
        if (risk.isZero() || reward.div(risk).lt('1.5')) reasons.push('Reward-to-risk is below 1.5.');
        const stopPct = risk.div(entry).times(100);
        if (stopPct.lt('0.1') || stopPct.gt(15)) reasons.push(`Stop distance ${stopPct.toFixed(2)}% is outside the 0.1%–15% band.`);
    }
    if (!(h.confidence >= 0 && h.confidence <= 1)) reasons.push('Confidence must be between 0 and 1.');
    for (const id of ['03', '04'] as const) {
        const s = signals.find((x) => x.agentId === id);
        if (s && dirOf(s.bias) === -dir && s.confidence > 0.6) reasons.push(`${s.agentName} is strongly opposed (${s.bias}, ${(s.confidence * 100).toFixed(0)}%).`);
    }
    return { ok: reasons.length === 0, reasons };
}
