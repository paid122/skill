'use client';
import { useEffect, useRef, useState } from 'react';
import { D, Decimal, ZERO, display, quant, type AccountSnapshot, type ClosedTrade } from '@axon/core';
import { api, errText } from '@/lib/api';
import { fDateTime, fNum, fPct, fPrice, fQty, fSigned, fTime, numOrNull, signClass } from '@/lib/format';
import { palette } from '@/lib/theme';
import { useStore } from '@/lib/store';
import { Empty } from '../ui';

type Pos = AccountSnapshot['positions'][number];

function PositionRow({ p }: { p: Pos }) {
    const toast = useStore((s) => s.toast), select = useStore((s) => s.select), mode = useStore((s) => s.boot?.mode);
    const [stop, setStop] = useState(p.stopLoss ?? ''), [target, setTarget] = useState(p.takeProfit ?? ''), [busy, setBusy] = useState(false);
    const dirty = (stop.trim() || null) !== (p.stopLoss ?? null) || (target.trim() || null) !== (p.takeProfit ?? null);
    // Follow server-side changes unless the operator is mid-edit.
    const edited = useRef(false);
    useEffect(() => { if (!edited.current) { setStop(p.stopLoss ?? ''); setTarget(p.takeProfit ?? ''); } }, [p.stopLoss, p.takeProfit]);
    const long = D(p.qty).gt(0);
    const run = async (what: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        try { await fn(); edited.current = false; } catch (e) { toast({ level: 'warn', title: `${what} FAILED`, message: errText(e) }); }
        setBusy(false);
    };
    const protect = () => {
        const s = stop.trim() ? numOrNull(stop) : null, t = target.trim() ? numOrNull(target) : null;
        if ((stop.trim() && !s) || (target.trim() && !t)) { toast({ level: 'warn', title: 'PROTECTION NOT SET', message: 'Stop and target must be numbers (or empty to remove).' }); return; }
        void run('PROTECTION', () => api.protect(p.assetId, s, t));
    };
    const close = () => {
        if (mode === 'LIVE_TRADING' && !window.confirm(`LIVE TRADING: close ${display(p.assetId)} at market?`)) return;
        void run('CLOSE', async () => { const r = await api.closePosition(p.assetId); if (r.order.status === 'REJECTED') throw new Error(r.decision.reasons.join(' ') || r.order.rejectReason || 'Rejected.'); toast({ level: 'ok', title: 'POSITION CLOSE SENT', message: `${display(p.assetId)}: order ${r.order.status}` }); });
    };
    const pct = D(p.notional).isZero() ? null : D(p.unrealizedPnl).div(D(p.avgEntry).times(D(p.qty).abs())).times(100);
    return (
        <tr>
            <td className="l"><button className="hover:text-amber" onClick={() => select(p.assetId)}>{display(p.assetId)}</button></td>
            <td className={`l ${long ? 'up' : 'down'}`}>{long ? 'LONG' : 'SHORT'}</td>
            <td>{fQty(D(p.qty).abs())}</td><td>{fPrice(p.avgEntry)}</td>
            <td>{p.mark ? fPrice(p.mark) : <span className="warn" title="No current price for this asset">NO MARK</span>}</td>
            <td>{fNum(p.notional)}</td>
            <td className={signClass(p.unrealizedPnl)}>{fSigned(p.unrealizedPnl)}</td><td className={signClass(pct)}>{fPct(pct)}</td>
            <td><input className="w-full text-right" value={stop} onChange={(e) => { edited.current = true; setStop(e.target.value); }} placeholder="none" aria-label={`Stop loss for ${display(p.assetId)}`} /></td>
            <td><input className="w-full text-right" value={target} onChange={(e) => { edited.current = true; setTarget(e.target.value); }} placeholder="none" aria-label={`Take profit for ${display(p.assetId)}`} /></td>
            <td className="l"><button className={`btn ${dirty ? 'on' : ''}`} disabled={busy || !dirty} onClick={protect}>SET</button> <button className="btn" disabled={busy} onClick={close}>CLOSE</button></td>
            <td className="dim">{fTime(p.openedAt)}</td>
        </tr>
    );
}

export function Positions() {
    const account = useStore((s) => s.account);
    const open = account?.positions.filter((p) => !D(p.qty).isZero()) ?? [];
    return (
        <>
            <table>
                <colgroup><col style={{ width: 110 }} /><col style={{ width: 52 }} /><col style={{ width: 96 }} /><col style={{ width: 96 }} /><col style={{ width: 96 }} /><col style={{ width: 100 }} /><col style={{ width: 96 }} /><col style={{ width: 70 }} /><col style={{ width: 96 }} /><col style={{ width: 96 }} /><col style={{ width: 110 }} /><col /></colgroup>
                <thead><tr><th className="l">ASSET</th><th className="l">SIDE</th><th>QTY</th><th>ENTRY</th><th>MARK</th><th>NOTIONAL</th><th>UPNL</th><th>UPNL%</th><th>STOP</th><th>TARGET</th><th className="l">ACTIONS</th><th>OPENED UTC</th></tr></thead>
                <tbody>{open.map((p) => <PositionRow key={p.assetId} p={p} />)}</tbody>
            </table>
            {!open.length && <Empty>{account ? 'No open positions.' : 'Account not loaded: the server has not answered.'}</Empty>}
        </>
    );
}

export function Orders() {
    const orders = useStore((s) => s.orders), toast = useStore((s) => s.toast);
    const [busy, setBusy] = useState<string | null>(null);
    const [all, setAll] = useState(false);
    const list = all ? orders : orders.filter((o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED');
    const cancel = async (id: string) => { setBusy(id); try { await api.cancel(id); } catch (e) { toast({ level: 'warn', title: 'CANCEL FAILED', message: errText(e) }); } setBusy(null); };
    return (
        <>
            <table>
                <colgroup><col style={{ width: 132 }} /><col style={{ width: 110 }} /><col style={{ width: 44 }} /><col style={{ width: 56 }} /><col style={{ width: 90 }} /><col style={{ width: 90 }} /><col style={{ width: 90 }} /><col style={{ width: 90 }} /><col style={{ width: 120 }} /><col style={{ width: 100 }} /><col style={{ width: 64 }} /><col /></colgroup>
                <thead><tr><th className="l">TIME UTC</th><th className="l">ASSET</th><th className="l">SIDE</th><th className="l">TYPE</th><th>QTY</th><th>FILLED</th><th>LIMIT</th><th>AVG FILL</th><th className="l">STATUS</th><th className="l">SOURCE</th><th className="l"><button className={all ? 'amber' : ''} onClick={() => setAll(!all)}>{all ? 'ALL' : 'ACTIVE'}</button></th><th className="l">NOTE</th></tr></thead>
                <tbody>{list.map((o) => (
                    <tr key={o.id}>
                        <td className="l dim">{fDateTime(o.createdAt)}</td><td className="l">{display(o.assetId)}</td><td className={`l ${o.side === 'buy' ? 'up' : 'down'}`}>{o.side.toUpperCase()}</td><td className="l">{o.type}</td>
                        <td>{fQty(o.qty)}</td><td>{fQty(o.filledQty)}</td><td>{fPrice(o.limitPrice)}</td><td>{fPrice(o.avgFillPrice)}</td>
                        <td className={`l ${o.status === 'REJECTED' ? 'down' : o.status === 'FILLED' ? 'up' : o.status === 'CANCELED' ? 'dim' : 'amber'}`}>{o.status}</td><td className="l dim">{o.source}</td>
                        <td className="l">{(o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED') && <button className="btn" disabled={busy === o.id} onClick={() => cancel(o.id)}>CANCEL</button>}</td>
                        <td className="l dim" title={o.rejectReason ?? o.note}>{o.rejectReason ?? o.note ?? ''}</td>
                    </tr>
                ))}</tbody>
            </table>
            {!list.length && <Empty>{all ? 'No orders yet.' : 'No active orders. Click ACTIVE in the header to list every order.'}</Empty>}
        </>
    );
}

/** Closed trades as CSV. Values are the stored decimal strings, untouched. Every row carries the account mode. */
function exportTrades(trades: ClosedTrade[], mode: string) {
    const head = ['closed_utc', 'opened_utc', 'instrument', 'direction', 'qty', 'entry', 'exit', 'pnl_usd', 'fees_usd', 'exit_reason', 'held_seconds', 'account'];
    const iso = (t: number) => new Date(t).toISOString();
    const rows = [...trades].sort((a, b) => a.closedAt - b.closedAt).map((t) => [iso(t.closedAt), iso(t.openedAt), display(t.assetId), t.direction, t.qty, t.entry, t.exit, t.pnl, t.fees, t.reason, String(Math.max(0, Math.round((t.closedAt - t.openedAt) / 1000))), mode === 'LIVE_TRADING' ? 'LIVE' : 'PAPER']);
    const csv = [head, ...rows].map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `axon-track-record-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
}

export function Trades() {
    const trades = useStore((s) => s.trades), fills = useStore((s) => s.fills);
    const [view, setView] = useState<'closed' | 'fills'>('closed');
    return (
        <>
            <div className="flex gap-1 px-1.5 py-[2px] sticky top-0 bg-panel z-[2]">
                <button className={`btn ${view === 'closed' ? 'on' : ''}`} onClick={() => setView('closed')}>CLOSED TRADES {trades.length}</button>
                <button className={`btn ${view === 'fills' ? 'on' : ''}`} onClick={() => setView('fills')}>FILLS {fills.length}</button>
                <button className="btn ml-auto" disabled={!trades.length} title="Download every closed trade as a spreadsheet file. Each row is marked PAPER or LIVE." onClick={() => exportTrades(trades, useStore.getState().account?.mode ?? 'PAPER_TRADING')}>EXPORT TRACK RECORD (CSV)</button>
            </div>
            {view === 'closed' ? (
                <table>
                    <thead><tr><th className="l">CLOSED UTC</th><th className="l">ASSET</th><th className="l">DIR</th><th>QTY</th><th>ENTRY</th><th>EXIT</th><th>P&amp;L</th><th>FEES</th><th className="l">EXIT REASON</th><th>HELD</th></tr></thead>
                    <tbody>{trades.map((t) => (
                        <tr key={t.id}><td className="l dim">{fDateTime(t.closedAt)}</td><td className="l">{display(t.assetId)}</td><td className={`l ${t.direction === 'LONG' ? 'up' : 'down'}`}>{t.direction}</td><td>{fQty(t.qty)}</td><td>{fPrice(t.entry)}</td><td>{fPrice(t.exit)}</td>
                            <td className={signClass(t.pnl)}>{fSigned(t.pnl)}</td><td>{fNum(t.fees, 4)}</td><td className="l dim">{t.reason}</td><td className="dim">{Math.max(0, Math.round((t.closedAt - t.openedAt) / 1000))}s</td></tr>
                    ))}</tbody>
                </table>
            ) : (
                <table>
                    <thead><tr><th className="l">TIME UTC</th><th className="l">ASSET</th><th className="l">SIDE</th><th>QTY</th><th>PRICE</th><th>FEE</th><th className="l">LIQ</th><th>SLIP BPS</th><th>REAL. P&amp;L</th><th>LATENCY</th><th className="l">MODE</th></tr></thead>
                    <tbody>{fills.map((f) => (
                        <tr key={f.id}><td className="l dim">{fDateTime(f.ts)}</td><td className="l">{display(f.assetId)}</td><td className={`l ${f.side === 'buy' ? 'up' : 'down'}`}>{f.side.toUpperCase()}</td><td>{fQty(f.qty)}</td><td>{fPrice(f.price)}</td><td>{fNum(f.fee, 4)}</td>
                            <td className="l dim">{f.liquidity}</td><td>{fNum(f.slippageBps, 2)}</td><td className={signClass(f.realizedPnl)}>{fSigned(f.realizedPnl)}</td><td>{f.latencyMs}ms</td><td className="l dim">{f.mode === 'LIVE_TRADING' ? 'LIVE' : 'PAPER'}</td></tr>
                    ))}</tbody>
                </table>
            )}
            {(view === 'closed' ? !trades.length : !fills.length) && <Empty>{view === 'closed' ? 'No closed trades yet.' : 'No fills yet.'}</Empty>}
        </>
    );
}

/** A small line chart of a Decimal series; pixel maths only. */
export function Curve({ points, color = '#4DA3FF', base, height = 90 }: { points: { t: number; v: string }[]; color?: string; base?: string; height?: number }) {
    const host = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const draw = () => {
            const el = host.current, c = cv.current, ctx = c?.getContext('2d'); if (!el || !c || !ctx) return;
            const dpr = devicePixelRatio || 1, W = el.clientWidth, H = height;
            c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
            if (points.length < 2) return;
            const v = points.map((p) => Number(p.v)), b = base === undefined ? null : Number(base);
            const lo = Math.min(...v, ...(b === null ? [] : [b])), hi = Math.max(...v, ...(b === null ? [] : [b])), span = hi - lo || 1;
            const X = (i: number) => (i / (v.length - 1)) * (W - 2) + 1, Y = (y: number) => H - 3 - ((y - lo) / span) * (H - 6);
            if (b !== null) { ctx.strokeStyle = palette().line; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, Y(b)); ctx.lineTo(W, Y(b)); ctx.stroke(); ctx.setLineDash([]); }
            ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath();
            v.forEach((y, i) => { if (i) ctx.lineTo(X(i), Y(y)); else ctx.moveTo(X(i), Y(y)); });
            ctx.stroke();
        };
        draw();
        const ro = new ResizeObserver(draw); if (host.current) ro.observe(host.current);
        return () => ro.disconnect();
    }, [points, color, base, height]);
    return <div ref={host} className="w-full bg-bg border border-line" style={{ height }}><canvas ref={cv} style={{ width: '100%', height, display: 'block' }} /></div>;
}

const Stat = ({ label, value, cls = '' }: { label: string; value: string; cls?: string }) => <div className="flex justify-between gap-3 border-b border-line px-1.5"><span className="dim">{label}</span><span className={cls}>{value}</span></div>;

export function Pnl() {
    const a = useStore((s) => s.account), trades = useStore((s) => s.trades), limits = useStore((s) => s.limits);
    if (!a) return <Empty>Account not loaded: the server has not answered.</Empty>;
    const st = quant.tradeStats(trades.map((t) => D(t.pnl)));
    // Realised equity path: starting equity plus each closed trade's P&L in order. Not a mark-to-market curve.
    const asc = [...trades].sort((x, y) => x.closedAt - y.closedAt);
    let acc = D(a.startingEquity);
    const curve = [{ t: asc[0]?.openedAt ?? a.ts, v: acc.toFixed() }, ...asc.map((t) => { acc = acc.plus(t.pnl); return { t: t.closedAt, v: acc.toFixed() }; })];
    // Track-record measures on the realised path. Decimal throughout.
    const eq = curve.map((p) => D(p.v)), dd = eq.length >= 2 ? quant.maxDrawdown(eq).maxDd : null;
    const pnls = asc.map((t) => D(t.pnl)), best = pnls.length ? Decimal.max(...pnls) : null, worst = pnls.length ? Decimal.min(...pnls) : null;
    let streak = 0, worstStreak = 0; for (const p of pnls) { streak = p.lt(0) ? streak + 1 : 0; worstStreak = Math.max(worstStreak, streak); }
    const ret = D(a.startingEquity).gt(0) && eq.length >= 2 ? eq[eq.length - 1].div(a.startingEquity).minus(1).times(100) : null; // net of fees
    const lossLimit = limits ? D(limits.maxDailyLossPct) : null, used = lossLimit && D(a.dailyPnlPct).lt(0) ? D(a.dailyPnlPct).abs().div(lossLimit).times(100) : ZERO;
    return (
        <div className="grid grid-cols-[260px_260px_1fr] gap-2 p-1.5">
            <div>
                <Stat label="EQUITY" value={`$${fNum(a.equity)}`} /><Stat label="STARTING EQUITY" value={`$${fNum(a.startingEquity)}`} /><Stat label="CASH" value={`$${fNum(a.cash)}`} />
                <Stat label="REALISED P&L" value={fSigned(a.realizedPnl)} cls={signClass(a.realizedPnl)} /><Stat label="UNREALISED P&L" value={fSigned(a.unrealizedPnl)} cls={signClass(a.unrealizedPnl)} />
                <Stat label="FEES PAID" value={fNum(a.feesPaid, 4)} /><Stat label="GROSS EXPOSURE" value={`$${fNum(a.grossExposure)}`} /><Stat label="LEVERAGE" value={`${fNum(a.leverage, 3)}×${limits ? ` / ${limits.maxLeverage}× max` : ''}`} />
            </div>
            <div>
                <Stat label={`DAILY P&L (${a.dayKey} UTC)`} value={`${fSigned(a.dailyPnl)} (${fPct(a.dailyPnlPct)})`} cls={signClass(a.dailyPnl)} />
                <Stat label="DAILY LOSS LIMIT" value={lossLimit ? `-${lossLimit.toFixed()}% · ${used.toFixed(1)}% used` : '—'} cls={used.gte(80) ? 'down' : used.gte(50) ? 'warn' : ''} />
                <div className="h-[5px] bg-bg border-b border-line"><div className="h-full" style={{ width: `${Math.min(100, used.toNumber())}%`, background: used.gte(80) ? '#FF1744' : '#FFD23F' }} /></div>
                <Stat label="CLOSED TRADES" value={String(st.trades)} /><Stat label="WIN RATE" value={st.winRate ? `${st.winRate.times(100).toFixed(1)}%` : '—'} />
                <Stat label="PROFIT FACTOR" value={st.profitFactor ? st.profitFactor.toFixed(2) : st.trades ? 'n/a (no losses)' : '—'} /><Stat label="EXPECTANCY / TRADE" value={st.expectancy ? fSigned(st.expectancy) : '—'} cls={signClass(st.expectancy)} />
                <Stat label="NET RETURN (CLOSED TRADES)" value={ret ? fPct(ret, 3) : '—'} cls={signClass(ret)} /><Stat label="MAX DRAWDOWN (REALISED)" value={dd ? `-${dd.times(100).toFixed(2)}%` : '—'} cls={dd && dd.gt(0) ? 'down' : ''} />
                <Stat label="BEST / WORST TRADE" value={`${best ? fSigned(best) : '—'} / ${worst ? fSigned(worst) : '—'}`} /><Stat label="LONGEST LOSING RUN" value={pnls.length ? `${worstStreak} trade${worstStreak === 1 ? '' : 's'}` : '—'} />
                <Stat label="AVG WIN / AVG LOSS" value={`${st.avgWin ? fSigned(st.avgWin) : '—'} / ${st.avgLoss ? fSigned(st.avgLoss) : '—'}`} />
            </div>
            <div className="min-w-0">
                <div className="dim">REALISED EQUITY CURVE <span>(starting equity + closed-trade P&amp;L, in order; open positions not included)</span></div>
                {curve.length >= 2 ? <Curve points={curve} base={a.startingEquity} height={104} /> : <div className="h-[104px] bg-bg border border-line flex items-center justify-center dim">No closed trades yet — nothing to plot.</div>}
            </div>
        </div>
    );
}
