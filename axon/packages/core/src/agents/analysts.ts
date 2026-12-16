// Agents 01 (Market), 03 (Quant) and 04 (Technical). Pure functions of live bars.
import { D, Decimal, ZERO } from '../decimal';
import { atr, bollinger, ema, ichimoku, levels, macd, pivots, rsi, stochRsi, toDBars, type DBar } from '../indicators';
import { correlation, halfLife, hurst, returns, sharpe, sortino, volClustering, zScore, realizedVol } from '../quant';
import { TIMEFRAMES } from '../types';
import { biasOf, fx, signal, type AgentInputs, type AgentSignal } from './types';

const last = <T>(xs: T[]): T | undefined => xs[xs.length - 1];
const closes = (b: DBar[]) => b.map((x) => x.c);
const tfMs = (id: string) => TIMEFRAMES.find((t) => t.id === id)?.ms ?? 3600e3;

/** Trend read for one timeframe: +1 up, −1 down, 0 mixed. */
function trend(bars: DBar[]): { dir: number; momentumPct: Decimal | null } {
    if (bars.length < 55) return { dir: 0, momentumPct: null };
    const c = closes(bars), e20 = last(ema(c, 20)), e50 = last(ema(c, 50)), px = last(c)!;
    const mom = px.div(c[c.length - 11]).minus(1).times(100);
    if (!e20 || !e50) return { dir: 0, momentumPct: mom };
    const dir = e20.gt(e50) && px.gt(e20) ? 1 : e20.lt(e50) && px.lt(e20) ? -1 : 0;
    return { dir, momentumPct: mom };
}

/** Agent 01: multi-timeframe price action, regime, momentum, correlation to BTC. */
export function marketIntelligence(inp: AgentInputs): AgentSignal {
    const weights: [string, number][] = [['15m', 0.15], ['1h', 0.3], ['4h', 0.35], ['1D', 0.2]];
    let score = 0, used = 0;
    const ev: AgentSignal['evidence'] = {};
    for (const [tf, w] of weights) {
        const bars = toDBars(inp.bars[tf] ?? []);
        if (bars.length < 55) { ev[`trend_${tf}`] = null; continue; }
        const t = trend(bars);
        score += t.dir * w; used += w;
        ev[`trend_${tf}`] = t.dir === 1 ? 'up' : t.dir === -1 ? 'down' : 'mixed';
        ev[`momentum10_${tf}_pct`] = fx(t.momentumPct);
    }
    if (used === 0) return signal('01', inp.assetId, inp.now, 'NEUTRAL', 0, 'Not enough candle history to read the market.', ev, 'insufficient history');
    score /= used;

    const h1 = toDBars(inp.bars['1h'] ?? []);
    let regime = 'UNKNOWN';
    if (h1.length >= 70) {
        const a = atr(h1, 14).filter((x): x is Decimal => x !== null);
        const cur = last(a)!, base = a.slice(-50).reduce((s, x) => s.plus(x), ZERO).div(Math.min(50, a.length));
        const ratio = base.isZero() ? D(1) : cur.div(base);
        regime = ratio.gt('1.5') ? 'HIGH_VOLATILITY' : Math.abs(score) >= 0.6 ? 'TRENDING' : 'RANGING';
        ev.atr_vs_50bar_avg = fx(ratio);
        ev.realized_vol_1h_annual_pct = fx(realizedVol(closes(h1).slice(-168), (365 * 86400e3) / tfMs('1h'))?.times(100));
    }
    ev.regime = regime;
    const btc = toDBars(inp.btcBars);
    if (btc.length > 50 && h1.length > 50 && !inp.assetId.includes(':BTC-')) {
        ev.corr_btc_1h = fx(correlation(returns(closes(h1).slice(-200)), returns(closes(btc).slice(-200))), 3);
    }
    // A violent regime makes any directional read less trustworthy.
    const conf = Math.abs(score) * (regime === 'HIGH_VOLATILITY' ? 0.7 : 1);
    const bias = biasOf(score, 0.25);
    return signal('01', inp.assetId, inp.now, bias, conf, `${regime.replace('_', ' ').toLowerCase()} regime; timeframe trend score ${score.toFixed(2)} (${bias.toLowerCase()}).`, ev);
}

/** Agent 03: return statistics on 1h closes. */
export function quantAnalysis(inp: AgentInputs): AgentSignal {
    const bars = toDBars(inp.bars['1h'] ?? []);
    if (bars.length < 120) return signal('03', inp.assetId, inp.now, 'NEUTRAL', 0, 'Not enough 1h history for statistics.', {}, 'insufficient history');
    const c = closes(bars).slice(-500), r = returns(c), ppy = (365 * 86400e3) / tfMs('1h');
    const H = hurst(c), hl = halfLife(c.slice(-200)), z = zScore(c, 20), sh = sharpe(r, ppy), so = sortino(r, ppy), vc = volClustering(r);
    const meanRet = r.slice(-48).reduce((a, b) => a.plus(b), ZERO);
    const ev = { hurst: fx(H, 3), half_life_bars: fx(hl, 1), zscore_20: fx(z), sharpe_annual: fx(sh), sortino_annual: fx(so), vol_clustering: fx(vc, 3), return_48h_pct: fx(meanRet.times(100)) };
    let score = 0, why = 'No statistical edge: returns look close to a random walk.';
    if (H && H.gt('0.55') && !meanRet.isZero()) {
        score = (meanRet.gt(0) ? 1 : -1) * Math.min(1, (H.toNumber() - 0.5) * 5);
        why = `Persistent returns (Hurst ${H.toFixed(2)}): favour continuation of the ${meanRet.gt(0) ? 'up' : 'down'} move.`;
    } else if (H && H.lt('0.45') && z && z.abs().gt('1.5')) {
        score = (z.gt(0) ? -1 : 1) * Math.min(1, z.abs().toNumber() / 3);
        why = `Mean-reverting (Hurst ${H.toFixed(2)}) and stretched ${z.toFixed(1)}σ from the 20-bar mean: favour a fade.`;
    }
    return signal('03', inp.assetId, inp.now, biasOf(score), Math.abs(score), why, ev);
}

/** Agent 04: indicator convergence, support/resistance and divergence on 1h, confirmed on 4h. */
export function technicalAnalysis(inp: AgentInputs): AgentSignal {
    const bars = toDBars(inp.bars['1h'] ?? []);
    if (bars.length < 80) return signal('04', inp.assetId, inp.now, 'NEUTRAL', 0, 'Not enough 1h history for indicators.', {}, 'insufficient history');
    const c = closes(bars), px = last(c)!;
    const R = rsi(c, 14), M = macd(c), B = bollinger(c), S = stochRsi(c), I = ichimoku(bars);
    const votes: [string, number][] = [];
    const r = last(R), h = last(M.hist), hPrev = M.hist[M.hist.length - 2], k = last(S.k), d = last(S.d), up = last(B.upper), lo = last(B.lower);
    if (r) votes.push(['rsi', r.gt(70) ? -0.5 : r.lt(30) ? 0.5 : r.gt(55) ? 0.5 : r.lt(45) ? -0.5 : 0]);
    if (h && hPrev) votes.push(['macd', h.gt(0) ? (h.gt(hPrev) ? 1 : 0.5) : h.lt(hPrev) ? -1 : -0.5]);
    if (k && d) votes.push(['stoch_rsi', k.gt(80) && k.lt(d) ? -0.5 : k.lt(20) && k.gt(d) ? 0.5 : 0]);
    if (up && lo) votes.push(['bollinger', px.gt(up) ? -0.25 : px.lt(lo) ? 0.25 : 0]);
    // Cloud as it applies to the current bar: spans computed `displacement` bars ago.
    const i = bars.length - 1 - I.displacement, a = I.spanA[i], b = I.spanB[i];
    if (a && b) votes.push(['ichimoku', px.gt(Decimal.max(a, b)) ? 1 : px.lt(Decimal.min(a, b)) ? -1 : 0]);
    // Bullish/bearish RSI divergence between the last two swing lows/highs.
    const pv = pivots(bars.slice(-120), 4), off = Math.max(0, bars.length - 120);
    let divergence = 'none';
    if (pv.lows.length >= 2) { const [p, q] = pv.lows.slice(-2); const rp = R[p.i + off], rq = R[q.i + off]; if (rp && rq && q.price.lt(p.price) && rq.gt(rp)) { divergence = 'bullish'; votes.push(['divergence', 0.75]); } }
    if (pv.highs.length >= 2 && divergence === 'none') { const [p, q] = pv.highs.slice(-2); const rp = R[p.i + off], rq = R[q.i + off]; if (rp && rq && q.price.gt(p.price) && rq.lt(rp)) { divergence = 'bearish'; votes.push(['divergence', -0.75]); } }
    const h4 = toDBars(inp.bars['4h'] ?? []);
    if (h4.length >= 55) votes.push(['trend_4h', trend(h4).dir * 0.75]);

    const lv = levels(bars.slice(-300));
    const sup = lv.filter((l) => l.kind === 'support').sort((x, y) => y.price.cmp(x.price))[0], res = lv.filter((l) => l.kind === 'resistance').sort((x, y) => x.price.cmp(y.price))[0];
    const score = votes.length ? votes.reduce((s, [, v]) => s + v, 0) / votes.length : 0;
    const ev: AgentSignal['evidence'] = { rsi_14: fx(r, 1), macd_hist: fx(h, 4), stoch_k: fx(k, 1), stoch_d: fx(d, 1), divergence, nearest_support: sup ? sup.price.toFixed() : null, nearest_resistance: res ? res.price.toFixed() : null, atr_14: fx(last(atr(bars, 14)), 4) };
    for (const [n, v] of votes) ev[`vote_${n}`] = v;
    const agree = votes.filter(([, v]) => Math.sign(v) === Math.sign(score) && v !== 0).length;
    return signal('04', inp.assetId, inp.now, biasOf(score, 0.2), Math.min(1, Math.abs(score) * 1.5), `${agree} of ${votes.length} indicators agree (score ${score.toFixed(2)}); divergence: ${divergence}.`, ev);
}
