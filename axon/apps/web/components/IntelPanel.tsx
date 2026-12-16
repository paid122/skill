'use client';
import { useEffect, useRef, useState } from 'react';
import { AGENT_NAMES, D, ZERO, baseOf, display, type AgentId, type AgentSignal, type HypothesisExecution } from '@axon/core';
import { api, errText } from '@/lib/api';
import { fAge, fCompact, fPrice, fTime } from '@/lib/format';
import { matchFeeds, useNow } from '@/lib/hooks';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { Empty, Panel } from './ui';

const AGENTS = Object.keys(AGENT_NAMES).sort() as AgentId[];
const biasCls = (b: string) => (b === 'LONG' ? 'up' : b === 'SHORT' ? 'down' : 'dim');
const Scroll = ({ children }: { children: React.ReactNode }) => <div className="absolute inset-0 overflow-y-auto overflow-x-hidden">{children}</div>;

function Signals() {
    const asset = useStore((s) => s.asset), signals = useStore((s) => s.signals);
    const [open, setOpen] = useState<string | null>(null);
    const now = useNow(5000);
    return (
        <Scroll>
            {AGENTS.map((id) => {
                // Asset-specific read first; desk-wide agents (risk, execution) report with no asset.
                const s: AgentSignal | undefined = (asset ? signals[`${id}|${asset}`] : undefined) ?? signals[`${id}|*`];
                return (
                    <div key={id} className="border-b border-line px-1.5 py-[2px]">
                        <button className="flex items-center gap-1.5 w-full text-left" onClick={() => setOpen(open === id ? null : id)} aria-expanded={open === id} disabled={!s}>
                            <span className="dim w-[14px]">{id}</span>
                            <span className="w-[136px] truncate">{AGENT_NAMES[id]}</span>
                            {s ? <>
                                <span className={`w-[46px] ${biasCls(s.bias)}`}>{s.bias}</span>
                                <span className="flex-1 h-[5px] bg-bg" title={`confidence ${(s.confidence * 100).toFixed(0)}%`}><span className="block h-full" style={{ width: `${s.confidence * 100}%`, background: s.bias === 'LONG' ? '#00E676' : s.bias === 'SHORT' ? '#FF1744' : '#6B7689' }} /></span>
                                <span className="w-[26px] text-right">{(s.confidence * 100).toFixed(0)}</span>
                                <span className={`w-[24px] text-right ${s.mode === 'LLM' ? 'text-info' : 'dim'}`} title={s.mode === 'LLM' ? 'Refined by a language model' : 'Computed from market data only'}>{s.mode === 'LLM' ? 'LLM' : 'DET'}</span>
                                <span className="w-[38px] text-right dim">{fAge(now - s.ts)}</span>
                            </> : <span className="dim">no signal received</span>}
                        </button>
                        {s && <div className="pl-[20px] whitespace-normal break-words text-[10.5px] leading-[13px]" style={{ display: open === id ? 'block' : '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{s.summary}</div>}
                        {s?.degraded && <div className="pl-[20px] warn whitespace-normal break-words text-[10.5px] leading-[13px]">DEGRADED: {s.degraded}</div>}
                        {s && open === id && (
                            <div className="pl-[20px] grid grid-cols-[auto_1fr] gap-x-2 text-[10.5px] leading-[13px] pb-0.5">
                                {Object.entries(s.evidence).map(([k, v]) => <div key={k} className="contents"><span className="dim">{k}</span><span className="break-all whitespace-normal">{v === null ? '—' : String(v)}</span></div>)}
                                {Object.keys(s.evidence).length === 0 && <span className="dim">no evidence attached</span>}
                            </div>
                        )}
                    </div>
                );
            })}
        </Scroll>
    );
}

function Hypotheses() {
    const asset = useStore((s) => s.asset), all = useStore((s) => s.hypotheses), mode = useStore((s) => s.boot?.mode), toast = useStore((s) => s.toast);
    const [busy, setBusy] = useState<string | null>(null);
    const [results, setResults] = useState<Record<string, HypothesisExecution | { error: string }>>({});
    const list = [...all.filter((h) => h.assetId === asset), ...all.filter((h) => h.assetId !== asset)].slice(0, 20);
    const send = async (id: string) => {
        if (mode === 'LIVE_TRADING' && !window.confirm('LIVE TRADING: this sends a real order if the risk engine approves it. Continue?')) return;
        setBusy(id);
        try {
            const r = await api.executeHypothesis(id);
            setResults((m) => ({ ...m, [id]: r }));
            useStore.getState().addHypothesis(r.hypothesis);
            toast(r.order && r.order.status !== 'REJECTED' ? { level: 'ok', title: 'HYPOTHESIS SENT', message: `${display(r.hypothesis.assetId)} ${r.hypothesis.direction}: order ${r.order.status}` } : { level: 'warn', title: 'HYPOTHESIS BLOCKED', message: r.reasons.join(' ') || 'Rejected.' });
        } catch (e) { setResults((m) => ({ ...m, [id]: { error: errText(e) } })); }
        setBusy(null);
    };
    if (!list.length) return <Empty>No trade hypotheses yet. The orchestrator proposes one when the agents agree strongly enough; nothing is shown until it does.</Empty>;
    return (
        <Scroll>
            {list.map((h) => {
                const r = results[h.id];
                const stCls = h.status === 'EXECUTED' ? 'up' : h.status === 'PROPOSED' ? 'amber' : h.status === 'EXPIRED' ? 'dim' : 'down';
                return (
                    <div key={h.id} className="border-b border-line px-1.5 py-[2px]">
                        <div className="flex items-center gap-1.5">
                            <span className={h.direction === 'LONG' ? 'up' : 'down'}>{h.direction}</span><span>{display(h.assetId)}</span>
                            <span className="dim">conf</span><span>{(h.confidence * 100).toFixed(0)}%</span>
                            <span className={`badge ${stCls}`}>{h.status}</span>
                            <span className="dim ml-auto">{fTime(h.ts)}</span>
                            {h.status === 'PROPOSED' && <button className="btn" disabled={busy === h.id || !mode} onClick={() => send(h.id)}>{busy === h.id ? 'Sending…' : mode === 'LIVE_TRADING' ? 'Send LIVE' : 'Send to paper'}</button>}
                        </div>
                        <div className="dim">E <span className="text-text">{fPrice(h.entry)}</span> SL <span className="down">{fPrice(h.stopLoss)}</span> TP <span className="up">{fPrice(h.takeProfit)}</span> <span>{h.mode === 'LLM' ? 'LLM' : 'DET'}</span></div>
                        <div className="whitespace-normal break-words text-[10.5px] leading-[13px] line-clamp-2" title={h.rationale}>{h.rationale}</div>
                        {h.statusDetail && <div className="warn whitespace-normal break-words text-[10.5px] leading-[13px]">{h.statusDetail}</div>}
                        {r && ('error' in r ? <div className="down whitespace-normal">{r.error}</div> : (
                            <div className="whitespace-normal break-words text-[10.5px] leading-[13px]">
                                <span className={r.decision?.approved ? 'up' : 'down'}>RISK {r.decision ? (r.decision.approved ? 'APPROVED' : 'REJECTED') : r.validation.ok ? 'NOT EVALUATED' : 'VALIDATION FAILED'}</span>
                                {r.reasons.length > 0 && <span> · {r.reasons.join(' · ')}</span>}
                                {r.order && <span className="dim"> · order {r.order.status}</span>}
                            </div>
                        ))}
                    </div>
                );
            })}
        </Scroll>
    );
}

const TOP_N = 10;
function OrderFlow() {
    const bookBar = useRef<HTMLDivElement>(null), bookTxt = useRef<HTMLSpanElement>(null), tapeBar = useRef<HTMLDivElement>(null), tapeTxt = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const set = (bar: HTMLDivElement | null, txt: HTMLSpanElement | null, buy: typeof ZERO, sell: typeof ZERO, label: string, none: string) => {
            const tot = buy.plus(sell);
            if (bar) bar.style.width = tot.isZero() ? '0' : `${buy.div(tot).times(100).toFixed(1)}%`;
            if (bar?.parentElement) bar.parentElement.style.background = tot.isZero() ? 'var(--color-bg)' : '#FF1744';
            if (txt) txt.textContent = tot.isZero() ? none : `${buy.div(tot).times(100).toFixed(1)}% / ${sell.div(tot).times(100).toFixed(1)}%  ${label}`;
        };
        const paint = () => {
            timer = null;
            const b = live.book;
            const bid = b ? b.bids.slice(0, TOP_N).reduce((a, [, s]) => a.plus(s), ZERO) : ZERO, ask = b ? b.asks.slice(0, TOP_N).reduce((a, [, s]) => a.plus(s), ZERO) : ZERO;
            set(bookBar.current, bookTxt.current, bid, ask, b ? `top ${Math.min(TOP_N, b.bids.length, b.asks.length)} lvls · ${fAge(Date.now() - live.lastBookAt)} ago` : '', 'no order book received');
            let buy = ZERO, sell = ZERO;
            for (const t of live.tape) { if (t.side === 'buy') buy = buy.plus(t.size); else sell = sell.plus(t.size); }
            const span = live.tape.length ? live.tape[live.tape.length - 1].ts - live.tape[0].ts : 0;
            set(tapeBar.current, tapeTxt.current, buy, sell, `${live.tape.length} trades / ${fAge(span)}`, 'no trades received');
        };
        const req = () => { if (!timer) timer = setTimeout(paint, 250); };
        const o1 = live.on('book', req), o2 = live.on('tape', req), iv = setInterval(req, 1000);
        paint();
        return () => { o1(); o2(); clearInterval(iv); if (timer) clearTimeout(timer); };
    }, []);
    const row = (label: string, bar: React.RefObject<HTMLDivElement | null>, txt: React.RefObject<HTMLSpanElement | null>, title: string) => (
        <div className="px-1.5 pt-[3px]" title={title}>
            <div className="flex justify-between"><span className="dim">{label}</span><span ref={txt} className="dim">—</span></div>
            <div className="h-[6px] bg-bg"><div ref={bar} className="h-full bg-up" style={{ width: 0 }} /></div>
        </div>
    );
    return <div>{row('BOOK BID/ASK', bookBar, bookTxt, 'Resting size on the best 10 bid levels vs the best 10 ask levels')}{row('TAPE BUY/SELL', tapeBar, tapeTxt, 'Taker buy volume vs taker sell volume over the trades currently held')}</div>;
}

function Whales() {
    const asset = useStore((s) => s.asset), all = useStore((s) => s.largeTrades);
    const [mine, setMine] = useState(false);
    const list = (mine && asset ? all.filter((t) => baseOf(t.assetId) === baseOf(asset)) : all).slice(0, 60);
    return (
        <Scroll>
            <table>
                <colgroup><col style={{ width: 58 }} /><col style={{ width: 80 }} /><col style={{ width: 36 }} /><col style={{ width: 76 }} /><col /><col style={{ width: 62 }} /></colgroup>
                <thead><tr><th className="l">UTC</th><th className="l"><button onClick={() => setMine(!mine)} className={mine ? 'amber' : ''} title="Toggle: all assets / selected asset">{mine ? 'ASSET•' : 'ASSET'}</button></th><th className="l">SIDE</th><th>PRICE</th><th>USD</th><th className="l">VENUE</th></tr></thead>
                <tbody>{list.map((t, i) => (
                    <tr key={`${t.ts}-${t.venue}-${t.price}-${i}`}><td className="l dim">{fTime(t.ts)}</td><td className="l">{display(t.assetId)}</td><td className={`l ${t.side === 'buy' ? 'up' : 'down'}`}>{t.side.toUpperCase()}</td><td>{fPrice(t.price)}</td><td className={D(t.usd).gte(1e6) ? 'amber' : ''}>${fCompact(t.usd)}</td><td className="l dim">{t.venue}</td></tr>
                ))}</tbody>
            </table>
            {!list.length && <Empty>No trades of $100k or more received{mine ? ' for this asset' : ''} since the server started.</Empty>}
        </Scroll>
    );
}

function News() {
    const news = useStore((s) => s.news), isLive = useStore((s) => s.newsLive), loaded = useStore((s) => s.loaded);
    const now = useNow(30_000);
    if (!news.length) return <Empty>{!loaded ? 'Waiting for the server…' : isLive ? 'News feed connected; no items yet.' : 'News feed is not connected. No headlines are shown rather than stale or invented ones.'}</Empty>;
    return (
        <Scroll>
            {!isLive && <div className="warn px-1.5">NEWS FEED DISCONNECTED — items below are the last ones received.</div>}
            {news.slice(0, 40).map((n) => {
                const safe = /^https?:\/\//i.test(n.url);
                const cls = n.sentiment > 0.15 ? 'up' : n.sentiment < -0.15 ? 'down' : 'dim';
                return (
                    <div key={n.id} className="border-b border-line px-1.5 py-[2px]">
                        <div className="flex gap-1.5 text-[10px] leading-[12px]">
                            <span className="amber truncate max-w-[110px]">{n.source}</span>
                            <span className="dim" title="Source credibility (0–100)">cred {(n.credibility * 100).toFixed(0)}</span>
                            <span className={cls} title="Sentiment score, −1 to +1">{n.sentiment > 0 ? '+' : ''}{n.sentiment.toFixed(2)}</span>
                            <span className="truncate">{n.assets.join(' ')}</span>
                            <span className="dim ml-auto">{fAge(now - n.ts)}</span>
                        </div>
                        {safe ? <a href={n.url} target="_blank" rel="noopener noreferrer" className="block whitespace-normal break-words leading-[13px] hover:text-amber line-clamp-2">{n.title}</a> : <span className="block whitespace-normal leading-[13px] line-clamp-2">{n.title}</span>}
                    </div>
                );
            })}
        </Scroll>
    );
}

function Alerts() {
    const alerts = useStore((s) => s.alerts), onchain = useStore((s) => s.onchain);
    return (
        <Scroll>
            {onchain && (
                <div className="px-1.5 py-[2px] border-b border-line dim whitespace-normal">
                    ON-CHAIN <span className="text-text">stables {onchain.stablecoinSupplyUsd ? `$${fCompact(onchain.stablecoinSupplyUsd)}` : '—'}{onchain.stablecoinChange7dPct ? ` (${D(onchain.stablecoinChange7dPct).toFixed(2)}% 7d)` : ''} · mempool {onchain.btcMempoolTxs ?? '—'} tx · fee {onchain.btcFastFeeSatVb ?? '—'} sat/vB</span> · {fTime(onchain.ts)}
                </div>
            )}
            {alerts.map((a) => (
                <div key={a.id} className="border-b border-line px-1.5 py-[2px] whitespace-normal break-words">
                    <span className="dim">{fTime(a.ts)} </span><span className={a.level === 'critical' ? 'down' : a.level === 'warn' ? 'warn' : 'text-info'}>{a.level.toUpperCase()} {a.title}</span>{a.assetId ? <span className="dim"> {display(a.assetId)}</span> : null}
                    <div className="text-[10.5px] leading-[13px]">{a.message}</div>
                </div>
            ))}
            {!alerts.length && <Empty>No protocol or risk alerts raised.{onchain ? '' : ' On-chain feed not connected.'}</Empty>}
        </Scroll>
    );
}

export function IntelPanel() {
    const asset = useStore((s) => s.asset), feeds = useStore((s) => s.feeds);
    const hasNewsFeed = matchFeeds(feeds, ['news', 'rss']).length > 0;
    return (
        <div className="flex flex-col h-full min-h-0 gap-px">
            <Panel title={`Agent Signals${asset ? ` · ${display(asset)}` : ''}`} className="flex-[42]"><Signals /></Panel>
            <Panel title="Trade Hypotheses" className="flex-[22]" right={<span className="dim">risk engine decides</span>}><Hypotheses /></Panel>
            <Panel title="Order Flow Imbalance" feeds={['book', 'trades']} className="shrink-0"><div className="h-[52px]"><OrderFlow /></div></Panel>
            <Panel title="Large Trades ≥ $100k" feeds={['trades', 'matches']} className="flex-[12]"><Whales /></Panel>
            <Panel title="News Sentiment" feeds={hasNewsFeed ? ['news', 'rss'] : undefined} className="flex-[14]"><News /></Panel>
            <Panel title="Protocol / Risk Alerts" feeds={['onchain']} className="flex-[10]"><Alerts /></Panel>
        </div>
    );
}
