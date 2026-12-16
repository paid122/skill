'use client';
import { useEffect, useMemo, useState } from 'react';
import { AGENT_NAMES, D, DEFAULT_BACKTEST, display, validateLimits, type AgentId, type BacktestMetrics, type BacktestResponse, type MemoryHit, type RiskLimits, type StrategyInfo } from '@axon/core';
import { api, errText } from '@/lib/api';
import { fAge, fDateTime, fNum, fPct, fSigned, fTime, isPositive, signClass } from '@/lib/format';
import { serverNow, useNow } from '@/lib/hooks';
import { useStore } from '@/lib/store';
import { Empty } from '../ui';
import { Curve } from './Trading';

export function Latency() {
    const lat = useStore((s) => s.latency), info = useStore((s) => s.connInfo), feeds = useStore((s) => s.feeds), fills = useStore((s) => s.fills), conn = useStore((s) => s.conn);
    useNow(500);
    const ms = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(0)} ms`);
    return (
        <div className="grid grid-cols-[250px_1fr_360px] gap-2 p-1.5 h-full min-h-0">
            <div>
                {[['EXCHANGE → SERVER (feed)', ms(lat?.feedMs)], ['EXEC SUBMIT → FILL p50', ms(lat?.execP50Ms)], ['EXEC SUBMIT → FILL p95', ms(lat?.execP95Ms)], ['EXEC SAMPLES', lat ? String(lat.samples) : '—'],
                    ['TERMINAL ↔ SERVER RTT', ms(info.rttMs)], ['CLOCK SKEW vs SERVER', ms(info.clockSkewMs)], ['GATEWAY', conn], ['RECONNECT ATTEMPTS', String(info.attempts)]].map(([k, v]) => (
                    <div key={k} className="flex justify-between border-b border-line px-1.5"><span className="dim">{k}</span><span>{v}</span></div>
                ))}
            </div>
            <div className="min-h-0 overflow-y-auto border border-line">
                <table>
                    <thead><tr><th className="l">FEED</th><th className="l">VENUE</th><th className="l">STATE</th><th>LAST MSG</th><th>IN STATE</th><th>RETRIES</th><th className="l">DETAIL</th></tr></thead>
                    <tbody>{feeds.map((f) => (
                        <tr key={f.feed}><td className="l">{f.feed}</td><td className="l dim">{f.venue}</td>
                            <td className={`l ${f.state === 'LIVE' ? 'up' : f.state === 'CONNECTING' || f.state === 'STALE_FEED' ? 'warn' : 'down'}`}>{f.state}</td>
                            <td>{f.lastMsgTs ? `${fAge(serverNow() - f.lastMsgTs)} ago` : 'never'}</td><td className="dim">{fAge(serverNow() - f.since)}</td><td>{f.attempts ?? 0}</td><td className="l dim" title={f.detail}>{f.detail ?? ''}</td></tr>
                    ))}</tbody>
                </table>
                {!feeds.length && <Empty>No feed status received from the server.</Empty>}
            </div>
            <div className="min-h-0 overflow-y-auto border border-line">
                <table>
                    <thead><tr><th className="l">FILL UTC</th><th className="l">ASSET</th><th>LATENCY</th><th>SLIP BPS</th></tr></thead>
                    <tbody>{fills.slice(0, 50).map((f) => <tr key={f.id}><td className="l dim">{fTime(f.ts)}</td><td className="l">{display(f.assetId)}</td><td>{f.latencyMs} ms</td><td>{fNum(f.slippageBps, 2)}</td></tr>)}</tbody>
                </table>
                {!fills.length && <Empty>No fills yet, so no execution latency samples.</Empty>}
            </div>
        </div>
    );
}

export function AgentLogs() {
    const log = useStore((s) => s.signalLog);
    const [agent, setAgent] = useState('');
    const list = (agent ? log.filter((s) => s.agentId === agent) : log).slice(0, 200);
    return (
        <>
            <table>
                <colgroup><col style={{ width: 132 }} /><col style={{ width: 190 }} /><col style={{ width: 110 }} /><col style={{ width: 64 }} /><col style={{ width: 44 }} /><col style={{ width: 44 }} /><col /></colgroup>
                <thead><tr><th className="l">TIME UTC</th><th className="l"><select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Filter by agent" style={{ height: 16, padding: 0 }}><option value="">ALL AGENTS</option>{(Object.keys(AGENT_NAMES) as AgentId[]).sort().map((id) => <option key={id} value={id}>{id} {AGENT_NAMES[id]}</option>)}</select></th><th className="l">ASSET</th><th className="l">BIAS</th><th>CONF</th><th className="l">MODE</th><th className="l">SUMMARY</th></tr></thead>
                <tbody>{list.map((s, i) => (
                    <tr key={`${s.agentId}-${s.assetId}-${s.ts}-${i}`}><td className="l dim">{fDateTime(s.ts)}</td><td className="l">{s.agentId} {s.agentName}</td><td className="l">{s.assetId ? display(s.assetId) : 'desk'}</td>
                        <td className={`l ${s.bias === 'LONG' ? 'up' : s.bias === 'SHORT' ? 'down' : 'dim'}`}>{s.bias}</td><td>{(s.confidence * 100).toFixed(0)}</td><td className={`l ${s.mode === 'LLM' ? 'text-info' : 'dim'}`}>{s.mode === 'LLM' ? 'LLM' : 'DET'}</td>
                        <td className="l" title={s.summary + (s.degraded ? `\nDEGRADED: ${s.degraded}` : '')}>{s.degraded && <span className="warn">[DEGRADED: {s.degraded}] </span>}{s.summary}</td></tr>
                ))}</tbody>
            </table>
            {!list.length && <Empty>No agent output received yet.</Empty>}
        </>
    );
}

export function Audit() {
    const audit = useStore((s) => s.audit);
    const [kind, setKind] = useState('');
    const kinds = useMemo(() => [...new Set(audit.map((a) => a.kind))].sort(), [audit]);
    const list = (kind ? audit.filter((a) => a.kind === kind) : audit).slice(0, 300);
    const cls = (k: string) => (k.includes('REJECT') || k.includes('TRIPPED') || k === 'AGENT_ERROR' ? 'down' : k.includes('APPROVED') || k.includes('FILLED') ? 'up' : k.includes('STOP') || k.includes('CHANGED') ? 'warn' : '');
    return (
        <>
            <table>
                <colgroup><col style={{ width: 132 }} /><col style={{ width: 200 }} /><col style={{ width: 120 }} /><col style={{ width: 110 }} /><col /></colgroup>
                <thead><tr><th className="l">TIME UTC</th><th className="l"><select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filter by event kind" style={{ height: 16, padding: 0 }}><option value="">ALL KINDS</option>{kinds.map((k) => <option key={k}>{k}</option>)}</select></th><th className="l">ACTOR</th><th className="l">ASSET</th><th className="l">MESSAGE</th></tr></thead>
                <tbody>{list.map((a) => <tr key={a.id} title={a.data ? JSON.stringify(a.data) : undefined}><td className="l dim">{fDateTime(a.ts)}</td><td className={`l ${cls(a.kind)}`}>{a.kind}</td><td className="l dim">{a.actor}</td><td className="l">{a.assetId ? display(a.assetId) : ''}</td><td className="l" title={a.message}>{a.message}</td></tr>)}</tbody>
            </table>
            {!list.length && <Empty>No audit events{kind ? ` of kind ${kind}` : ''}.</Empty>}
        </>
    );
}

const M: [keyof BacktestMetrics, string, 'pct' | 'num' | 'usd' | 'int'][] = [
    ['netReturnPct', 'NET RETURN', 'pct'], ['maxDrawdownPct', 'MAX DRAWDOWN', 'pct'], ['sharpe', 'SHARPE', 'num'], ['sortino', 'SORTINO', 'num'], ['profitFactor', 'PROFIT FACTOR', 'num'], ['winRatePct', 'WIN RATE', 'pct'],
    ['expectancy', 'EXPECTANCY', 'usd'], ['trades', 'TRADES', 'int'], ['feesPaid', 'FEES', 'usd'], ['fundingPaid', 'FUNDING', 'usd'], ['slippagePaid', 'SLIPPAGE', 'usd'], ['finalEquity', 'FINAL EQUITY', 'usd'],
];
const metric = (m: BacktestMetrics, k: keyof BacktestMetrics, f: string) => { const v = m[k]; return v === null ? '—' : f === 'int' ? String(v) : f === 'pct' ? `${D(v).toFixed(2)}%` : f === 'usd' ? fNum(String(v)) : D(v).toFixed(2); };

export function Research() {
    const asset = useStore((s) => s.asset), tf = useStore((s) => s.tf), conn = useStore((s) => s.conn), reports = useStore((s) => s.research);
    const [strategies, setStrategies] = useState<StrategyInfo[] | null>(null), [loadErr, setLoadErr] = useState<string | null>(null);
    const [sid, setSid] = useState(''), [mode, setMode] = useState<'single' | 'walk-forward'>('single'), [btf, setBtf] = useState('1h');
    const [fee, setFee] = useState(DEFAULT_BACKTEST.takerFeeRate), [minSlip, setMinSlip] = useState(DEFAULT_BACKTEST.minSlippageBps), [maxSlip, setMaxSlip] = useState(DEFAULT_BACKTEST.maxSlippageBps), [funding, setFunding] = useState(DEFAULT_BACKTEST.fundingRatePer8h);
    const [barsN, setBarsN] = useState('1000'), [train, setTrain] = useState('300'), [test, setTest] = useState('100');
    const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [res, setRes] = useState<(BacktestResponse & { asset: string; tf: string }) | null>(null);
    useEffect(() => { setBtf(tf); }, [tf]);
    useEffect(() => {
        if (strategies || conn !== 'LIVE') return;
        let dead = false;
        api.strategies().then((s) => { if (dead) return; setStrategies(s); setLoadErr(null); if (s[0]) setSid((cur) => cur || s[0].id); }).catch((e) => { if (!dead) setLoadErr(errText(e)); });
        return () => { dead = true; };
    }, [conn, strategies]);
    const int = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : null);
    const bad = [!asset && 'no asset', !sid && 'no strategy', !isPositive(fee) && fee !== '0' && 'fee', !D(isPositive(maxSlip) ? maxSlip : 0).gte(isPositive(minSlip) || minSlip === '0' ? minSlip : 1e9) && 'slippage range', int(barsN) === null && 'bars',
        mode === 'walk-forward' && (int(train) === null || int(test) === null) && 'train/test bars'].filter(Boolean);
    const run = async () => {
        if (!asset || bad.length) return;
        setBusy(true); setErr(null);
        try {
            let f = '0'; try { f = D(funding.trim() || '0').toFixed(); } catch { throw new Error('Funding rate must be a number.'); }
            const r = await api.backtest({ assetId: asset, tf: btf, strategyId: sid, mode, bars: int(barsN)!, ...(mode === 'walk-forward' ? { trainBars: int(train)!, testBars: int(test)! } : {}), config: { takerFeeRate: fee.trim(), minSlippageBps: minSlip.trim(), maxSlippageBps: maxSlip.trim(), fundingRatePer8h: f } });
            setRes({ ...r, asset: display(asset), tf: btf });
        } catch (e) { setErr(errText(e)); }
        setBusy(false);
    };
    const metrics = res ? (res.mode === 'single' ? res.result.metrics : res.result.outOfSample) : null;
    const eq = res?.result.equity ?? [];
    const report = reports.find((r) => r.assetId === asset);
    const In = ({ label, value, set, w = 62, title }: { label: string; value: string; set: (v: string) => void; w?: number; title?: string }) => <label className="flex items-center gap-1" title={title}><span className="dim">{label}</span><input style={{ width: w }} className="text-right" value={value} onChange={(e) => set(e.target.value)} /></label>;
    return (
        <div className="p-1.5 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="amber">{asset ? display(asset) : '—'}</span>
                <label className="flex items-center gap-1"><span className="dim">STRATEGY</span>
                    <select value={sid} onChange={(e) => setSid(e.target.value)} disabled={!strategies} style={{ width: 190 }}>{!strategies && <option value="">{loadErr ?? 'not loaded'}</option>}{strategies?.map((s) => <option key={s.id} value={s.id} title={s.description}>{s.name}</option>)}</select></label>
                <label className="flex items-center gap-1"><span className="dim">TF</span><select value={btf} onChange={(e) => setBtf(e.target.value)}>{['1m', '5m', '15m', '1h', '4h', '1D'].concat(['1m', '5m', '15m', '1h', '4h', '1D'].includes(btf) ? [] : [btf]).map((t) => <option key={t}>{t}</option>)}</select></label>
                <span className="flex gap-px"><button className={`btn ${mode === 'single' ? 'on' : ''}`} onClick={() => setMode('single')}>SINGLE</button><button className={`btn ${mode === 'walk-forward' ? 'on' : ''}`} onClick={() => setMode('walk-forward')} title="Optimise on each training window, then test on the unseen window after it">WALK-FORWARD</button></span>
                {In({ label: 'BARS', value: barsN, set: setBarsN, w: 52 })}
                {mode === 'walk-forward' && <>{In({ label: 'TRAIN', value: train, set: setTrain, w: 46 })}{In({ label: 'TEST', value: test, set: setTest, w: 46 })}</>}
                {In({ label: 'TAKER FEE', value: fee, set: setFee, title: 'Fraction per fill: 0.0005 = 5 bps' })}
                {In({ label: 'SLIP BPS', value: minSlip, set: setMinSlip, w: 34, title: 'Slippage floor, bps' })}{In({ label: '–', value: maxSlip, set: setMaxSlip, w: 34, title: 'Slippage cap, bps' })}
                {In({ label: 'FUNDING/8H', value: funding, set: setFunding, title: 'Fraction per 8h; longs pay when positive. 0 for spot.' })}
                <button className="btn on" disabled={busy || bad.length > 0 || conn !== 'LIVE'} onClick={run}>{busy ? 'RUNNING…' : 'RUN BACKTEST'}</button>
                {bad.length > 0 && <span className="warn">check: {bad.join(', ')}</span>}
                {conn !== 'LIVE' && <span className="down">GATEWAY {conn}</span>}
            </div>
            {err && <div className="down whitespace-normal">{err}</div>}
            {!res && !err && <div className="dim whitespace-normal">Backtests run on the server against real exchange history for the selected asset. Results appear here; nothing is shown until a run completes.</div>}
            {res && metrics && (
                <div className="grid grid-cols-[230px_1fr_1fr] gap-2">
                    <div>
                        <div className="dim">{res.asset} {res.tf} · {res.bars} bars · {fDateTime(res.from).slice(0, 10)} → {fDateTime(res.to).slice(0, 10)}{res.mode === 'walk-forward' ? ' · OUT-OF-SAMPLE' : ''}</div>
                        {M.map(([k, label, f]) => <div key={k} className="flex justify-between border-b border-line px-1.5"><span className="dim">{label}</span><span className={k === 'netReturnPct' ? signClass(String(metrics[k])) : k === 'maxDrawdownPct' ? 'down' : ''}>{metric(metrics, k, f)}</span></div>)}
                    </div>
                    <div className="min-w-0">
                        <div className="dim">EQUITY</div><Curve points={eq.map((e) => ({ t: e.t, v: e.equity }))} base={eq[0]?.equity} height={92} />
                        <div className="dim mt-1">DRAWDOWN %</div><Curve points={eq.map((e) => ({ t: e.t, v: D(e.drawdownPct).abs().neg().toFixed() }))} base="0" color="#FF1744" height={56} />
                    </div>
                    <div className="min-w-0 max-h-[190px] overflow-y-auto border border-line">
                        {res.mode === 'walk-forward' ? (
                            <table>
                                <thead><tr><th className="l">TEST WINDOW</th><th className="l">PARAMS</th><th>IS RET</th><th>OOS RET</th><th>OOS DD</th><th>OOS SHARPE</th><th>TRADES</th></tr></thead>
                                <tbody>{res.result.folds.map((f, i) => <tr key={i}><td className="l dim">{fDateTime(f.testFrom).slice(5, 16)}→{fDateTime(f.testTo).slice(5, 16)}</td><td className="l" title={JSON.stringify(f.params)}>{Object.entries(f.params).map(([k, v]) => `${k}=${v}`).join(' ')}</td>
                                    <td className={signClass(f.inSample.netReturnPct)}>{fPct(f.inSample.netReturnPct)}</td><td className={signClass(f.outOfSample.netReturnPct)}>{fPct(f.outOfSample.netReturnPct)}</td><td>{D(f.outOfSample.maxDrawdownPct).toFixed(2)}%</td><td>{f.outOfSample.sharpe ? D(f.outOfSample.sharpe).toFixed(2) : '—'}</td><td>{f.outOfSample.trades}</td></tr>)}</tbody>
                            </table>
                        ) : (
                            <table>
                                <thead><tr><th className="l">EXIT UTC</th><th className="l">DIR</th><th>ENTRY</th><th>EXIT</th><th>P&amp;L</th><th>FEES</th><th>FUNDING</th><th className="l">REASON</th></tr></thead>
                                <tbody>{res.result.trades.slice(-100).reverse().map((t, i) => <tr key={i}><td className="l dim">{fDateTime(t.exitT).slice(5, 16)}</td><td className={`l ${t.direction === 'LONG' ? 'up' : 'down'}`}>{t.direction}</td><td>{fNum(t.entry, 4)}</td><td>{fNum(t.exit, 4)}</td><td className={signClass(t.pnl)}>{fSigned(t.pnl)}</td><td>{fNum(t.fees, 2)}</td><td>{fNum(t.funding, 2)}</td><td className="l dim">{t.reason}</td></tr>)}</tbody>
                            </table>
                        )}
                        {res.mode === 'walk-forward' && !res.result.folds.length && <Empty>Not enough bars for one train+test fold.</Empty>}
                    </div>
                </div>
            )}
            {report && (
                <div className="border-t border-line pt-1">
                    <div className="amber">AGENT 08 STRATEGY RESEARCH · {display(report.assetId)} · {fDateTime(report.ts)} UTC</div>
                    <div className="dim">post-trade review: {report.review.trades} trades · win {report.review.winRatePct ?? '—'}% · PF {report.review.profitFactor ?? '—'} · expectancy {report.review.expectancy ?? '—'} · net {report.review.netPnl}</div>
                    {report.proposals.map((p) => <div key={p.strategyId} className="whitespace-normal">{p.name}: <span className="dim">{JSON.stringify(p.currentParams)} → </span>{JSON.stringify(p.proposedParams)} <span className="dim">IS {fPct(p.inSample.netReturnPct)} / OOS </span><span className={signClass(p.outOfSample.netReturnPct)}>{fPct(p.outOfSample.netReturnPct)}</span> <span className="dim">{p.note}</span></div>)}
                </div>
            )}
        </div>
    );
}

const LIMIT_FIELDS: [keyof RiskLimits, string, string][] = [
    ['maxPositionPct', 'MAX ORDER SIZE', '% of equity'], ['maxLeverage', 'MAX LEVERAGE', '× gross / equity'], ['maxConcentrationPct', 'MAX CONCENTRATION', '% of equity per asset'], ['maxDailyLossPct', 'MAX DAILY LOSS', '% → circuit breaker'],
    ['maxSlippageBps', 'MAX SLIPPAGE', 'bps on entry'], ['maxRiskPerTradePct', 'MAX RISK / TRADE', '% of equity at stop'], ['maxBookParticipationPct', 'MAX BOOK SHARE', '% of visible depth'], ['maxOpenPositions', 'MAX OPEN POSITIONS', 'count'], ['maxPriceAgeMs', 'MAX PRICE AGE', 'ms'],
];
export function Risk() {
    const limits = useStore((s) => s.limits), circuit = useStore((s) => s.circuit), frozen = useStore((s) => s.automationFrozen), autoTrade = useStore((s) => s.autoTrade), boot = useStore((s) => s.boot), toast = useStore((s) => s.toast), conn = useStore((s) => s.conn);
    const [draft, setDraft] = useState<Record<string, string> | null>(null), [errors, setErrors] = useState<string[]>([]), [busy, setBusy] = useState(false);
    const val = (k: keyof RiskLimits) => draft?.[k] ?? (limits ? String(limits[k]) : '');
    const dirty = !!draft && !!limits && LIMIT_FIELDS.some(([k]) => draft[k] !== undefined && draft[k] !== String(limits[k]));
    const save = async () => {
        if (!limits) return;
        const next: Record<string, string | number> = {};
        for (const [k] of LIMIT_FIELDS) { const v = val(k).trim(); next[k] = k === 'maxOpenPositions' || k === 'maxPriceAgeMs' ? (/^\d+$/.test(v) ? Number(v) : v) : v; }
        const problems = validateLimits(next as unknown as RiskLimits);
        for (const k of ['maxOpenPositions', 'maxPriceAgeMs'] as const) if (typeof next[k] !== 'number') problems.push(`${k} must be a whole number`);
        setErrors(problems);
        if (problems.length) return;
        setBusy(true);
        try { const saved = await api.setLimits(next as unknown as RiskLimits); useStore.getState().setLimits(saved); setDraft(null); toast({ level: 'ok', title: 'RISK LIMITS SAVED', message: 'The deterministic risk engine now enforces the new limits.' }); }
        catch (e) { setErrors([errText(e)]); }
        setBusy(false);
    };
    const act = async (title: string, fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast({ level: 'warn', title: `${title} FAILED`, message: errText(e) }); } setBusy(false); };
    return (
        <div className="grid grid-cols-[430px_1fr] gap-3 p-1.5">
            <div>
                <div className="amber">RISK LIMITS <span className="dim">(deterministic engine; no agent can change or bypass these)</span></div>
                {!limits ? <Empty>Limits not loaded: the server has not answered.</Empty> : LIMIT_FIELDS.map(([k, label, unit]) => (
                    <label key={k} className="flex items-center gap-2 border-b border-line px-1.5 h-[20px]"><span className="dim w-[150px]">{label}</span><input className="w-[90px] text-right" style={{ height: 17 }} value={val(k)} onChange={(e) => setDraft({ ...(draft ?? {}), [k]: e.target.value })} /><span className="dim">{unit}</span></label>
                ))}
                <div className="flex items-center gap-1.5 mt-1"><button className="btn on" disabled={!dirty || busy || conn !== 'LIVE'} onClick={save}>SAVE LIMITS</button><button className="btn" disabled={!draft} onClick={() => { setDraft(null); setErrors([]); }}>REVERT</button>{dirty && <span className="warn">unsaved changes</span>}</div>
                {errors.map((e, i) => <div key={i} className="down whitespace-normal">{e}</div>)}
            </div>
            <div className="flex flex-col gap-2 min-w-0">
                <div>
                    <div className="amber">CIRCUIT BREAKER</div>
                    {circuit?.tripped ? <div className="whitespace-normal"><span className="badge down">TRIPPED</span> <span className="dim">{fDateTime(circuit.at)} UTC · </span>{circuit.reason}<div className="dim">Pending orders were cancelled and automated trading is frozen. Resetting is an operator decision.</div>
                        <button className="btn mt-1" disabled={busy} onClick={() => { if (window.confirm('Reset the circuit breaker and allow new risk-increasing orders?')) void act('RESET', async () => { await api.resetCircuit(); }); }}>OPERATOR RESET</button></div>
                        : <div><span className={`badge ${circuit ? 'up' : 'dim'}`}>{circuit ? 'ARMED' : 'UNKNOWN'}</span> <span className="dim">{circuit ? `Trips when the daily loss reaches ${limits?.maxDailyLossPct ?? '—'}% of day-start equity.` : 'State not loaded.'}</span></div>}
                </div>
                <div>
                    <div className="amber">AUTOMATED TRADING</div>
                    <div className="flex items-center gap-2"><span className={`badge ${frozen ? 'down' : autoTrade ? 'up' : 'dim'}`}>{frozen ? 'FROZEN BY CIRCUIT BREAKER' : autoTrade ? 'ON' : 'OFF'}</span>
                        <button className="btn" disabled={busy || conn !== 'LIVE'} onClick={() => act('AUTOMATION', async () => { const r = await api.setAutomation(!autoTrade); useStore.getState().setAutoTrade(r.autoTrade); })}>{autoTrade ? 'TURN OFF' : 'TURN ON'}</button></div>
                    <div className="dim whitespace-normal">When on, orchestrator hypotheses that pass validation are sent to the risk engine automatically. Every order still has to pass every limit on the left.</div>
                </div>
                <div>
                    <div className="amber">EXECUTION MODE</div>
                    <div><span className={`badge ${boot?.mode === 'LIVE_TRADING' ? 'down' : boot ? 'up' : 'dim'}`}>{boot ? boot.mode : 'UNKNOWN'}</span></div>
                    {boot?.modeReasons.map((r, i) => <div key={i} className="dim whitespace-normal">· {r}</div>)}
                </div>
            </div>
        </div>
    );
}

export function Memory() {
    const asset = useStore((s) => s.asset), boot = useStore((s) => s.boot);
    const [query, setQuery] = useState(''), [onlyAsset, setOnlyAsset] = useState(false), [agent, setAgent] = useState('');
    const [hits, setHits] = useState<MemoryHit[] | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
    const search = async () => { setBusy(true); setErr(null); try { setHits(await api.memory(query.trim(), onlyAsset ? asset : null, agent || null, 50)); } catch (e) { setErr(errText(e)); } setBusy(false); };
    return (
        <div className="flex flex-col h-full min-h-0">
            <form className="flex items-center gap-2 px-1.5 py-[3px] shrink-0" onSubmit={(e) => { e.preventDefault(); void search(); }}>
                <input className="w-[360px]" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="search agent memory (similarity search)…" aria-label="Memory query" />
                <label className="flex items-center gap-1"><input type="checkbox" checked={onlyAsset} onChange={(e) => setOnlyAsset(e.target.checked)} />{asset ? display(asset) : 'asset'} only</label>
                <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent"><option value="">any agent</option>{(Object.keys(AGENT_NAMES) as AgentId[]).sort().map((id) => <option key={id} value={id}>{id} {AGENT_NAMES[id]}</option>)}</select>
                <button className="btn on" disabled={busy}>{busy ? 'SEARCHING…' : 'SEARCH'}</button>
                <span className="dim ml-auto">store: {boot ? `${boot.persistence.db} / ${boot.persistence.vector}${boot.persistence.durable ? '' : ' (NOT durable: lost on restart)'}` : '—'}</span>
            </form>
            {err && <div className="down px-1.5">{err}</div>}
            <div className="flex-1 min-h-0 overflow-y-auto">
                {hits && (
                    <table>
                        <colgroup><col style={{ width: 132 }} /><col style={{ width: 50 }} /><col style={{ width: 60 }} /><col style={{ width: 110 }} /><col style={{ width: 130 }} /><col style={{ width: 64 }} /><col /></colgroup>
                        <thead><tr><th className="l">TIME UTC</th><th>SIM</th><th className="l">AGENT</th><th className="l">ASSET</th><th className="l">TYPE</th><th>OUTCOME</th><th className="l">CONTENT</th></tr></thead>
                        <tbody>{hits.map((h) => <tr key={h.id} title={`${h.content}\n${JSON.stringify(h.metadata_json)}`}><td className="l dim">{fDateTime(h.timestamp)}</td><td>{h.similarity === null ? '—' : h.similarity.toFixed(3)}</td><td className="l">{h.agent_id}</td><td className="l">{h.asset_pair ? display(h.asset_pair) : ''}</td><td className="l dim">{h.observation_type}</td>
                            <td className={h.outcome_score === null ? 'dim' : h.outcome_score > 0 ? 'up' : h.outcome_score < 0 ? 'down' : ''}>{h.outcome_score === null ? 'pending' : h.outcome_score.toFixed(2)}</td><td className="l">{h.content}</td></tr>)}</tbody>
                    </table>
                )}
                {hits && !hits.length && <Empty>No memory records match.</Empty>}
                {!hits && !err && <Empty>Search the agents’ persistent memory: market events, observations, hypotheses, post-trade reviews and sentiment logs. An empty query lists the most recent records.</Empty>}
            </div>
        </div>
    );
}
