'use client';
import { useEffect, useRef, useState } from 'react';
import { D, Decimal, display, parseNum, sizeByRisk, type OrderTicket as Ticket, type RiskDecision, isCrypto } from '@axon/core';
import { api, errText } from '@/lib/api';
import { fNum, fPrice, isPositive, numOrNull } from '@/lib/format';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { LiveText, Panel } from './ui';

const F = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="flex items-center gap-1.5"><span className="dim w-[52px] shrink-0">{label}</span>{children}</label>;

export function OrderTicket() {
    const equity = useStore((s) => s.account?.equity ?? null);
    const asset = useStore((s) => s.asset), mode = useStore((s) => s.boot?.mode), conn = useStore((s) => s.conn), prefill = useStore((s) => s.ticketPrefill), circuit = useStore((s) => s.circuit), toast = useStore((s) => s.toast);
    const [side, setSide] = useState<'buy' | 'sell'>('buy'), [type, setType] = useState<'market' | 'limit'>('market');
    const [qty, setQty] = useState(''), [usd, setUsd] = useState(''), [limit, setLimit] = useState(''), [stop, setStop] = useState(''), [target, setTarget] = useState(''), [riskPct, setRiskPct] = useState('');
    const [preview, setPreview] = useState<{ decision: RiskDecision | null; error: string | null; pending: boolean }>({ decision: null, error: null, pending: false });
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
    const seq = useRef(0);

    useEffect(() => {
        if (!prefill) return;
        if (prefill.side) setSide(prefill.side);
        if (prefill.qty) { setQty(prefill.qty); setUsd(''); }
        if (prefill.limitPrice) { setLimit(prefill.limitPrice); setType('limit'); }
        if (prefill.stopLoss !== undefined) setStop(prefill.stopLoss);
        if (prefill.takeProfit !== undefined) setTarget(prefill.takeProfit);
    }, [prefill]);
    useEffect(() => { setResult(null); setPreview({ decision: null, error: null, pending: false }); }, [asset]);

    const problems: string[] = [];
    if (!asset) problems.push('No asset selected.');
    if (qty.trim() && !isPositive(qty)) problems.push('Quantity must be a number above zero.');
    if (type === 'limit' && !isPositive(limit)) problems.push('A limit order needs a limit price above zero.');
    if (stop.trim() && !isPositive(stop)) problems.push('Stop must be a number above zero.');
    if (target.trim() && !isPositive(target)) problems.push('Target must be a number above zero.');
    const ready = !!asset && isPositive(qty) && problems.length === 0;
    const ticketJson = ready ? JSON.stringify({ assetId: asset!, side, type, qty: numOrNull(qty)!, limitPrice: type === 'limit' ? numOrNull(limit) : null, stopLoss: numOrNull(stop), takeProfit: numOrNull(target) } satisfies Ticket) : null;

    // Live risk preview, debounced. The server's deterministic engine is the only judge.
    useEffect(() => {
        const n = ++seq.current;
        if (!ticketJson || conn !== 'LIVE') { setPreview({ decision: null, error: null, pending: false }); return; }
        setPreview((p) => ({ ...p, pending: true }));
        const t = setTimeout(async () => {
            try { const d = await api.preview(JSON.parse(ticketJson) as Ticket); if (n === seq.current) setPreview({ decision: d, error: null, pending: false }); }
            catch (e) { if (n === seq.current) setPreview({ decision: null, error: errText(e), pending: false }); }
        }, 350);
        return () => clearTimeout(t);
    }, [ticketJson, conn]);

    const sizeByUsd = (v: string) => {
        setUsd(v); setRiskPct('');
        const u = parseNum(v.trim()), px = type === 'limit' && isPositive(limit) ? D(limit) : parseNum(asset ? live.tickers.get(asset)?.last : null);
        if (u && u.gt(0) && px && px.gt(0)) setQty(u.div(px).toDecimalPlaces(6, Decimal.ROUND_DOWN).toFixed());
    };
    const entryPx = () => (type === 'limit' && isPositive(limit) ? numOrNull(limit) && D(numOrNull(limit)!) : parseNum(asset ? live.tickers.get(asset)?.last : null)) || null;
    // Size by risk: quantity that loses RISK % of equity if price goes from entry to the stop.
    const riskQty = (() => {
        const p = parseNum(riskPct.trim()), e = entryPx(), st = numOrNull(stop), eq = parseNum(equity);
        return p && e && st && eq ? sizeByRisk(eq, p, e, D(st), side) : null;
    })();
    const riskQtyStr = riskQty ? riskQty.toDecimalPlaces(6, Decimal.ROUND_DOWN).toFixed() : null;
    useEffect(() => { if (riskPct.trim() && riskQtyStr && D(riskQtyStr).gt(0)) { setQty(riskQtyStr); setUsd(''); } }, [riskQtyStr, riskPct]);
    const plan = (() => {
        const e = entryPx(), st = numOrNull(stop), q = numOrNull(qty), tg = numOrNull(target), eq = parseNum(equity);
        if (!e || !st) return null;
        const dist = side === 'buy' ? e.minus(D(st)) : D(st).minus(e);
        if (dist.lte(0)) return { bad: `For a ${side === 'buy' ? 'BUY the stop must be below' : 'SELL the stop must be above'} the entry price.` };
        const loss = q ? dist.times(D(q)) : null, rew = tg ? (side === 'buy' ? D(tg).minus(e) : e.minus(D(tg))) : null;
        return { text: `${loss ? `Stop loses $${fNum(loss)}${eq && eq.gt(0) ? ` (${loss.div(eq).times(100).toFixed(2)}%)` : ''}` : `Stop ${dist.div(e).times(100).toFixed(2)}% away`}${rew ? (rew.gt(0) ? `, target ${rew.div(dist).toFixed(1)}x risk` : ', target on wrong side') : ''}` };
    })();
    const submit = async () => {
        if (!ticketJson) return;
        if (mode === 'LIVE_TRADING' && !window.confirm(`LIVE TRADING: send a real ${side.toUpperCase()} order for ${qty} ${display(asset!)}?`)) return;
        setBusy(true); setResult(null);
        try {
            const r = await api.submit(JSON.parse(ticketJson) as Ticket);
            if (r.order.status === 'REJECTED' || !r.decision.approved) {
                const why = r.decision.reasons.length ? r.decision.reasons.join(' ') : r.order.rejectReason ?? 'Rejected.';
                setResult({ ok: false, text: `REJECTED: ${why}` }); toast({ level: 'warn', title: 'ORDER REJECTED', message: why });
            } else {
                const text = `${r.order.status}${r.order.avgFillPrice ? ` @ ${fPrice(r.order.avgFillPrice)}` : ''} · ${r.fills.length} fill${r.fills.length === 1 ? '' : 's'}`;
                setResult({ ok: true, text }); toast({ level: 'ok', title: `${r.order.mode === 'LIVE_TRADING' ? 'LIVE' : 'PAPER'} ORDER ${r.order.status}`, message: `${side.toUpperCase()} ${qty} ${display(asset!)} ${text}` });
            }
        } catch (e) { setResult({ ok: false, text: errText(e) }); toast({ level: 'warn', title: 'ORDER NOT SENT', message: errText(e) }); }
        setBusy(false);
    };

    const failed = preview.decision?.checks.filter((c) => !c.passed) ?? [];
    const live_ = mode === 'LIVE_TRADING';
    return (
        <Panel title="Order Ticket" feeds={[asset && !isCrypto(asset) ? (display(asset).endsWith('SPOT') ? 'twelvedata' : 'yahoo') : 'tickers']} right={<span className={`badge ${!mode ? 'dim' : live_ ? 'down font-bold' : 'up'}`}>{!mode ? 'MODE UNKNOWN' : live_ ? 'LIVE TRADING' : 'PAPER TRADING'}</span>} className="h-full">
            <div className="absolute inset-0 overflow-y-auto p-1.5 flex flex-col gap-[3px]">
                {asset && !isCrypto(asset) && <div className="dim whitespace-nowrap overflow-hidden text-ellipsis shrink-0" title="Paper trading only. The quote is polled; futures are delayed about 10 minutes at the source. There is no order book, so fills use the last price. Orders are refused while the market is closed.">Paper only · {asset.startsWith('FUT:') ? 'quote delayed ~10 min' : 'polled quote'} · fills at last price</div>}
                <div className="flex items-center gap-1.5">
                    <span className="amber">{asset ? display(asset) : '—'}</span>
                    <span className="dim">last</span>{asset ? <LiveText ev={`ticker:${asset}`} get={() => ({ text: fPrice(live.tickers.get(asset)?.last) })} /> : <span>—</span>}
                    <span className="ml-auto flex gap-px">
                        <button className={`btn ${type === 'market' ? 'on' : ''}`} onClick={() => setType('market')}>MARKET</button>
                        <button className={`btn ${type === 'limit' ? 'on' : ''}`} onClick={() => setType('limit')}>LIMIT</button>
                    </span>
                </div>
                <div className="grid grid-cols-2 gap-px">
                    <button className="h-[20px] border" style={side === 'buy' ? { background: '#00E676', color: '#0A0D12', borderColor: '#00E676' } : { borderColor: 'var(--color-line)', color: 'var(--color-dim)' }} onClick={() => setSide('buy')} aria-pressed={side === 'buy'}>BUY / LONG</button>
                    <button className="h-[20px] border" style={side === 'sell' ? { background: '#FF1744', color: '#fff', borderColor: '#FF1744' } : { borderColor: 'var(--color-line)', color: 'var(--color-dim)' }} onClick={() => setSide('sell')} aria-pressed={side === 'sell'}>SELL / SHORT</button>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-[3px]">
                    <F label="QTY"><input className="w-full text-right" inputMode="decimal" value={qty} onChange={(e) => { setQty(e.target.value); setUsd(''); setRiskPct(''); }} placeholder="0.00" aria-label="Quantity" /></F>
                    <F label="≈ USD"><input className="w-full text-right" inputMode="decimal" value={usd} onChange={(e) => sizeByUsd(e.target.value)} placeholder="size by $" aria-label="Size by USD" title="Fills quantity from a dollar amount at the last (or limit) price" /></F>
                    <F label="LIMIT"><input className="w-full text-right" inputMode="decimal" value={type === 'limit' ? limit : ''} onChange={(e) => setLimit(e.target.value)} disabled={type !== 'limit'} placeholder={type === 'limit' ? 'price' : 'market'} aria-label="Limit price" /></F>
                    <F label="RISK %"><input className="w-full text-right" inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} placeholder="size by risk" aria-label="Risk percent" title="With a stop set: fills quantity so that hitting the stop loses this percentage of your equity. 1 is a common choice." /></F>
                    <F label="STOP"><input className="w-full text-right" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} placeholder="optional" aria-label="Stop loss" /></F>
                    <F label="TARGET"><input className="w-full text-right" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="optional" aria-label="Take profit" /></F>
                </div>
                <div className={`h-[13px] shrink-0 text-[10.5px] leading-[13px] whitespace-nowrap overflow-hidden text-ellipsis ${plan && 'bad' in plan ? 'warn' : 'dim'}`} title={plan ? ('bad' in plan ? plan.bad : plan.text) : undefined}>{plan ? ('bad' in plan ? plan.bad : plan.text) : riskPct.trim() ? 'RISK % needs a stop price to size from.' : 'Set a stop to see what the trade risks.'}</div>
                <div className="border border-line bg-bg px-1.5 py-[2px] h-[70px] shrink-0 overflow-y-auto whitespace-normal break-words text-[10.5px] leading-[13px]">
                    <span className="dim">RISK PREVIEW </span>
                    {problems.length > 0 ? <span className="warn">{problems.join(' ')}</span>
                        : !ready ? <span className="dim">Enter a quantity to check the order against the risk limits.</span>
                        : conn !== 'LIVE' ? <span className="down">GATEWAY {conn}: the risk engine cannot be reached, so the order cannot be checked or sent.</span>
                        : preview.error ? <span className="down">{preview.error}</span>
                        : !preview.decision ? <span className="dim">checking…</span>
                        : preview.decision.approved ? <span className="up">PASSES all {preview.decision.checks.length} checks{preview.decision.reducing ? ' (reduces exposure)' : ''}.{preview.pending ? ' …' : ''}</span>
                        : <><span className="down">WOULD BE REJECTED ({failed.length} of {preview.decision.checks.length} checks fail)</span>{failed.map((c) => <div key={c.rule}><span className="down">✕ {c.rule}</span> {c.message} <span className="dim">[{c.value} vs limit {c.limit}]</span></div>)}{failed.length === 0 && preview.decision.reasons.map((r, i) => <div key={i} className="down">{r}</div>)}</>}
                </div>
                {circuit?.tripped && <div className="down whitespace-normal">CIRCUIT BREAKER TRIPPED: only orders that reduce exposure will be accepted.</div>}
                <button className="h-[22px] shrink-0 border font-bold disabled:opacity-40 disabled:cursor-not-allowed" style={{ borderColor: side === 'buy' ? '#00E676' : '#FF1744', color: side === 'buy' ? '#00E676' : '#FF1744' }} disabled={!ready || busy || conn !== 'LIVE' || !mode} onClick={submit}>
                    {busy ? 'SENDING…' : !mode ? 'EXECUTION MODE UNKNOWN — CANNOT SEND' : `${live_ ? 'LIVE' : 'PAPER'} ${side.toUpperCase()} ${type.toUpperCase()}${isPositive(qty) && asset ? ` ${fNum(qty, 6).replace(/\.?0+$/, '')}` : ''}`}
                </button>
                {result && <div className={`whitespace-normal break-words ${result.ok ? 'up' : 'down'}`} role="status">{result.text}</div>}
            </div>
        </Panel>
    );
}
