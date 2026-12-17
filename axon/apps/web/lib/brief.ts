// A plain-English briefing for one instrument. Every sentence is built from numbers computed on real
// bars and live state; no language model writes it and nothing is forecast.
import { D, display, isCrypto, type AgentSignal, type AssetId, type DailyScreen, type Decimal, type SignalStudy, type TradeHypothesis } from '@axon/core';
import { fPct, fPrice } from './format';

export interface BriefLine { head: string; text: string; tone?: 'up' | 'down' | 'warn' }
export interface Peer { id: AssetId; r: Decimal; n: number }

const f1 = (d: Decimal) => d.toFixed(1);

export function buildBrief(id: AssetId, s: DailyScreen, ticker: { last: string; changePct: string } | undefined, peers: Peer[], signals: AgentSignal[], hyps: TradeHypothesis[], studies: SignalStudy[] = []): BriefLine[] {
    const name = display(id), out: BriefLine[] = [];
    if (ticker) { const c = D(ticker.changePct); out.push({ head: 'NOW', tone: c.gt(0) ? 'up' : c.lt(0) ? 'down' : undefined, text: `${name} is at ${fPrice(ticker.last)}, ${c.isZero() ? 'unchanged' : `${c.gt(0) ? 'up' : 'down'} ${c.abs().toFixed(2)}%`} over 24 hours.` }); }
    const moves = [s.chg5 ? `${fPct(s.chg5, 1)} over 5 days` : null, s.chg20 ? `${fPct(s.chg20, 1)} over 20 days` : null].filter(Boolean).join(', ');
    if (moves) out.push({ head: 'RECENT', text: `At the last daily close (${fPrice(s.close)}): ${moves}.` });

    if (s.ema50 && s.ema200) {
        const a50 = s.close.gt(s.ema50), a200 = s.close.gt(s.ema200), up = a50 && s.ema50.gt(s.ema200), dn = !a50 && s.ema50.lt(s.ema200);
        out.push({ head: 'TREND', tone: up ? 'up' : dn ? 'down' : undefined, text: `${up ? 'Uptrend' : dn ? 'Downtrend' : 'Mixed'}: price is ${a50 ? 'above' : 'below'} its 50-day average (${fPrice(s.ema50)}) and ${a200 ? 'above' : 'below'} its 200-day average (${fPrice(s.ema200)}).${s.tags.includes('GOLDEN CROSS') ? ' The 50-day crossed above the 200-day in the last 5 days.' : s.tags.includes('DEATH CROSS') ? ' The 50-day crossed below the 200-day in the last 5 days.' : ''}` });
    } else if (s.ema50) out.push({ head: 'TREND', text: `Price is ${s.close.gt(s.ema50) ? 'above' : 'below'} its 50-day average (${fPrice(s.ema50)}). There is too little history for a 200-day average.` });

    if (s.rsi) {
        const r = s.rsi, what = r.lt(30) ? 'oversold: sellers have dominated; such readings often come before a bounce but can persist in a downtrend' : r.gt(70) ? 'overbought: buyers have dominated; such readings often come before a pause but can persist in an uptrend' : r.lt(45) ? 'on the weak side of neutral' : r.gt(55) ? 'on the strong side of neutral' : 'neutral';
        out.push({ head: 'MOMENTUM', tone: r.lt(30) || r.gt(70) ? 'warn' : undefined, text: `Daily RSI is ${r.toFixed(0)}, ${what}.` });
    }
    if (s.rangePos && s.hi20 && s.lo20) {
        const brk = s.tags.includes('BREAKOUT') ? ' The last close broke above the previous 20-day high.' : s.tags.includes('BREAKDOWN') ? ' The last close broke below the previous 20-day low.' : '';
        out.push({ head: 'RANGE', tone: s.tags.includes('BREAKOUT') ? 'up' : s.tags.includes('BREAKDOWN') ? 'down' : undefined, text: `Price sits ${s.rangePos.toFixed(0)}% of the way up its 20-day range (${fPrice(s.lo20)} to ${fPrice(s.hi20)}), ${f1(s.fromHiPct.abs())}% below the highest close and ${f1(s.fromLoPct)}% above the lowest close of the last ${s.bars} days.${brk}` });
    }
    if (s.support || s.resistance) out.push({ head: 'LEVELS', text: `${s.support ? `Nearest support (a level price has turned up from before) is ${fPrice(s.support)}, ${f1(s.close.div(s.support).minus(1).times(100))}% below.` : 'No tested support below.'} ${s.resistance ? `Nearest resistance is ${fPrice(s.resistance)}, ${f1(s.resistance.div(s.close).minus(1).times(100))}% above.` : 'No tested resistance above.'}` });
    if (s.atr && s.atrPct) out.push({ head: 'VOLATILITY', text: `A typical day covers about ${s.atrPct.toFixed(2)}% (${fPrice(s.atr)}). A stop closer than that is likely to be hit by ordinary noise.${s.volRatio ? ` The last day traded ${s.volRatio.toFixed(1)} times its 20-day average volume.` : ''}` });

    const strong = peers.filter((p) => p.r.abs().gte(0.5));
    if (peers.length) {
        const top = [...strong].sort((a, b) => b.r.cmp(a.r)).filter((p) => p.r.gt(0)).slice(0, 3), opp = [...strong].sort((a, b) => a.r.cmp(b.r)).filter((p) => p.r.lt(0)).slice(0, 2);
        const fmt = (xs: Peer[]) => xs.map((p) => `${display(p.id)} (${p.r.toFixed(2)})`).join(', ');
        out.push({ head: 'MOVES WITH', text: top.length || opp.length ? `${top.length ? `Over the last 60 shared trading days it has moved with ${fmt(top)}.` : ''}${opp.length ? ` It has moved against ${fmt(opp)}.` : ''} Holding several of the first group is close to holding one bigger position.`.trim() : `No instrument in the watchlist has a daily correlation of 0.5 or more with it over the last 60 shared days (${peers.length} compared).` });
    }

    // What followed each past appearance of the conditions that are true now, in this instrument's own history.
    const byTag = new Map<string, SignalStudy[]>();
    for (const x of studies) byTag.set(x.tag, [...(byTag.get(x.tag) ?? []), x]);
    for (const [tag, xs] of byTag) {
        const n = xs[0].n;
        if (!n) { out.push({ head: `PAST: ${tag}`, text: `${tag} is true now, but it has not newly appeared before in the ${s.bars} days loaded, so there is no past to compare with.` }); continue; }
        const part = xs.filter((x) => x.n > 0 && x.avgPct && x.baseAvgPct).map((x) => `${x.horizon} days later price was higher ${x.up} of ${x.n} times, average ${fPct(x.avgPct, 1)} (any ${x.horizon}-day stretch: higher ${(x.baseUp / x.baseN * 100).toFixed(0)}% of the time, average ${fPct(x.baseAvgPct, 1)})`).join('; ');
        out.push({ head: `PAST: ${tag}`, tone: n < 5 ? 'warn' : undefined, text: `${tag} has newly appeared ${n} time${n === 1 ? '' : 's'} in the last ${s.bars} days. ${part.charAt(0).toUpperCase()}${part.slice(1)}.${n < 5 ? ' That is too few cases to conclude anything.' : n < 15 ? ' A small sample: a hint, not proof.' : ''}` });
    }

    if (isCrypto(id)) {
        const mine = signals.filter((x) => x.assetId === id && !x.degraded);
        if (mine.length) {
            const L = mine.filter((x) => x.bias === 'LONG'), S = mine.filter((x) => x.bias === 'SHORT'), N = mine.length - L.length - S.length;
            out.push({ head: 'AGENTS', tone: L.length > S.length ? 'up' : S.length > L.length ? 'down' : undefined, text: `${L.length} long, ${S.length} short, ${N} neutral of ${mine.length} agents reporting on it. ${[...L, ...S].sort((a, b) => b.confidence - a.confidence).slice(0, 2).map((x) => `${x.agentName}: ${x.summary}`).join(' ')}`.trim() });
        } else out.push({ head: 'AGENTS', text: 'No agent has a current read on this instrument.' });
        const h = hyps.find((x) => x.assetId === id);
        if (h) out.push({ head: 'LAST IDEA', tone: h.status === 'RISK_REJECTED' || h.status === 'VALIDATION_FAILED' ? 'warn' : undefined, text: `${h.direction} at ${fPrice(h.entry)}, stop ${fPrice(h.stopLoss)}, target ${fPrice(h.takeProfit)}, confidence ${(h.confidence * 100).toFixed(0)}%. Status: ${h.status.replace(/_/g, ' ').toLowerCase()}${h.statusDetail ? ` (${h.statusDetail})` : ''}.` });
    } else out.push({ head: 'AGENTS', text: 'The agents analyse crypto only, so there is no agent read for this instrument.' });
    return out;
}
