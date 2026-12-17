'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { D, display, quant, screenDaily, signalHistory, type AssetId, type DailyScreen, type Decimal, type SignalStudy } from '@axon/core';
import { buildBrief, type BriefLine, type Peer } from '@/lib/brief';
import { loadDaily } from '@/lib/daily';
import { fPct, fPrice, signClass } from '@/lib/format';
import { useNow } from '@/lib/hooks';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';

function Shell({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
            <section className="w-[1180px] max-w-[96vw] h-[700px] max-h-[90vh] flex flex-col bg-panel border border-amber" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
                <header className="flex items-center h-[22px] shrink-0 px-2 border-b border-line bg-panel2"><span className="amber uppercase tracking-wide">{title}</span><button className="ml-auto dim hover:text-text" onClick={onClose}>ESC ✕</button></header>
                <div className="flex-1 min-h-0 overflow-auto p-2">{children}</div>
            </section>
        </div>
    );
}
const Box = ({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) => (
    <div className={`border border-line min-w-0 ${className}`}><div className="h-[18px] px-1.5 bg-panel2 border-b border-line amber uppercase">{title}</div><div className="p-1.5">{children}</div></div>
);

// ───────── movers ─────────
function Movers() {
    const universe = useStore((s) => s.universe), select = useStore((s) => s.select), setOverlay = useStore((s) => s.setOverlay);
    useNow(2000);
    const rows = universe.map((id) => ({ id, t: live.tickers.get(id) })).filter((r) => r.t).map((r) => ({ id: r.id, last: r.t!.last, chg: D(r.t!.changePct) })).sort((a, b) => b.chg.cmp(a.chg));
    const list = (xs: typeof rows) => (
        <table><tbody>{xs.map((r) => (
            <tr key={r.id} className="cursor-pointer" onClick={() => { select(r.id); setOverlay(null); }}>
                <td className="l amber">{display(r.id)}</td><td>{fPrice(r.last)}</td><td className={signClass(r.chg)}>{fPct(r.chg)}</td>
            </tr>
        ))}</tbody></table>
    );
    if (!rows.length) return <span className="dim">No prices received yet.</span>;
    return <div className="grid grid-cols-2 gap-3"><div><div className="up mb-0.5">GAINERS</div>{list(rows.slice(0, 8))}</div><div><div className="down mb-0.5">LOSERS</div>{list(rows.slice(-8).reverse())}</div></div>;
}

// ───────── sessions ─────────
interface Sess { name: string; zone: string; open: number; close: number; note: string }
const SESSIONS: Sess[] = [
    { name: 'TOKYO', zone: 'Asia/Tokyo', open: 9 * 60, close: 15 * 60 + 30, note: 'TSE 09:00–15:30' },
    { name: 'LONDON', zone: 'Europe/London', open: 8 * 60, close: 16 * 60 + 30, note: 'LSE 08:00–16:30' },
    { name: 'NEW YORK', zone: 'America/New_York', open: 9 * 60 + 30, close: 16 * 60, note: 'NYSE 09:30–16:00' },
];
function local(zone: string, now: number) {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
    const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    return { day: get('weekday'), mins: Number(get('hour')) * 60 + Number(get('minute')), text: `${get('weekday')} ${get('hour')}:${get('minute')}` };
}
function Sessions() {
    const now = useNow(1000);
    const ny = local('America/New_York', now);
    // Forex and CME futures trade from Sunday evening to Friday evening New York time (futures pause 17:00–18:00).
    const weekOpen = (start: number) => (ny.day === 'Sun' ? ny.mins >= start : ny.day === 'Fri' ? ny.mins < 17 * 60 : ny.day !== 'Sat');
    const rows: { name: string; open: boolean; time: string; note: string }[] = SESSIONS.map((s) => { const l = local(s.zone, now); return { name: s.name, open: l.day !== 'Sat' && l.day !== 'Sun' && l.mins >= s.open && l.mins < s.close, time: l.text, note: s.note }; });
    rows.push({ name: 'FOREX', open: weekOpen(17 * 60), time: ny.text, note: 'Sun 17:00 – Fri 17:00 New York' });
    rows.push({ name: 'CME FUTURES', open: weekOpen(18 * 60) && !(ny.mins >= 17 * 60 && ny.mins < 18 * 60), time: ny.text, note: 'Sun 18:00 – Fri 17:00 New York, daily break 17:00–18:00' });
    rows.push({ name: 'CRYPTO', open: true, time: 'always', note: '24 hours, 7 days' });
    return (
        <>
            <table><tbody>{rows.map((r) => (
                <tr key={r.name}><td className="l amber" style={{ width: 110 }}>{r.name}</td><td className="l" style={{ width: 70 }}><span className={`badge ${r.open ? 'up' : 'dim'}`}>{r.open ? 'OPEN' : 'CLOSED'}</span></td><td className="l" style={{ width: 90 }}>{r.time}</td><td className="l dim">{r.note}</td></tr>
            ))}</tbody></table>
            <div className="dim mt-1">Regular hours in each market's local time. Exchange holidays are not taken into account.</div>
        </>
    );
}

// ───────── correlations ─────────
const CORR_PICK = ['CRYPTO:BTC-USDT', 'CRYPTO:ETH-USDT', 'CRYPTO:SOL-USDT', 'CRYPTO:PAXG-USDT', 'FUT:GC-USD', 'FUT:SI-USD', 'FUT:CL-USD', 'FUT:ES-USD', 'FUT:NQ-USD', 'FX:EUR-USD', 'FX:GBP-USD'];
const DAYS = 60;
type Closes = { closes: Map<AssetId, Map<number, Decimal>>; failed: string[] };
async function loadCloses(ids: AssetId[], progress: (n: number) => void): Promise<Closes> {
    const d = await loadDaily(ids, progress);
    const closes = new Map<AssetId, Map<number, Decimal>>();
    for (const [id, bars] of d.bars) closes.set(id, new Map(bars.filter((x) => x.closed).map((x) => [x.t, D(x.c)])));
    return { closes, failed: d.failed };
}
/** Correlation of daily returns over the days both instruments traded (crypto trades weekends, the others do not). */
export function pairCorr(a: Map<number, Decimal> | undefined, b: Map<number, Decimal> | undefined): { r: Decimal; n: number } | null {
    if (!a || !b) return null;
    const ts = [...a.keys()].filter((t) => b.has(t)).sort((x, y) => x - y).slice(-(DAYS + 1));
    if (ts.length < 20) return null;
    const ra: Decimal[] = [], rb: Decimal[] = [];
    for (let i = 1; i < ts.length; i++) { ra.push(a.get(ts[i])!.div(a.get(ts[i - 1])!).minus(1)); rb.push(b.get(ts[i])!.div(b.get(ts[i - 1])!).minus(1)); }
    const r = quant.correlation(ra, rb);
    return r ? { r, n: ra.length } : null;
}
function Correlations() {
    const universe = useStore((s) => s.universe);
    const ids = CORR_PICK.filter((x): x is AssetId => universe.includes(x as AssetId));
    const key = ids.join(',');
    const [data, setData] = useState<Closes | null>(null), [done, setDone] = useState(0);
    useEffect(() => {
        let dead = false;
        if (!ids.length) return;
        void loadCloses(ids, (n) => { if (!dead) setDone(n); }).then((d) => { if (!dead) setData(d); });
        return () => { dead = true; };
    }, [key]);
    if (!ids.length) return <span className="dim">No instruments loaded.</span>;
    if (!data) return <span className="dim">Loading daily history: {done} of {ids.length} instruments…</span>;
    const cell = (c: ReturnType<typeof pairCorr>, same: boolean) => {
        if (same) return <td style={{ textAlign: 'center' }} className="dim">1.00</td>;
        if (!c) return <td style={{ textAlign: 'center' }} className="dim">—</td>;
        const v = c.r.toNumber(), a = Math.min(0.85, Math.abs(v));
        return <td title={`${c.n} shared trading days`} style={{ textAlign: 'center', background: v >= 0 ? `rgba(0,230,118,${a * 0.6})` : `rgba(255,23,68,${a * 0.6})` }}>{c.r.toFixed(2)}</td>;
    };
    return (
        <>
            <table>
                <thead><tr><th className="l" style={{ width: 96 }} />{ids.map((id) => <th key={id} style={{ textAlign: 'center' }}>{display(id).replace('-USDT', '')}</th>)}</tr></thead>
                <tbody>{ids.map((a) => <tr key={a}><td className="l amber">{display(a).replace('-USDT', '')}</td>{ids.map((b) => <Cell key={b}>{cell(a === b ? null : pairCorr(data.closes.get(a), data.closes.get(b)), a === b)}</Cell>)}</tr>)}</tbody>
            </table>
            <div className="dim mt-1">Correlation of daily returns over the last {DAYS} trading days both instruments share. Green moves together, red moves opposite. Hover a cell for the number of days used.</div>
            {data.failed.length > 0 && <div className="warn mt-0.5">No history for: {data.failed.join('; ')}</div>}
        </>
    );
}
const Cell = ({ children }: { children: ReactNode }) => <>{children}</>;

export function Overview() {
    const setOverlay = useStore((s) => s.setOverlay);
    return (
        <Shell title="Market overview" onClose={() => setOverlay(null)}>
            <div className="grid grid-cols-2 gap-2">
                <Box title="Movers (24h change)"><Movers /></Box>
                <Box title="Market sessions"><Sessions /></Box>
                <Box title="Cross-asset correlation" className="col-span-2"><Correlations /></Box>
            </div>
        </Shell>
    );
}

// ───────── briefing ─────────
function closesOf(bars: { t: number; c: string; closed: boolean }[]) { return new Map(bars.filter((x) => x.closed).map((x) => [x.t, D(x.c)])); }
export function Brief() {
    const asset = useStore((s) => s.asset), universe = useStore((s) => s.universe), setOverlay = useStore((s) => s.setOverlay), prefill = useStore((s) => s.prefillTicket);
    const signals = useStore((s) => s.signals), hyps = useStore((s) => s.hypotheses);
    const [st, setSt] = useState<{ id: AssetId; screen: DailyScreen | null; peers: Peer[]; studies: SignalStudy[]; error: string | null } | null>(null);
    useNow(2000);
    useEffect(() => {
        let dead = false;
        if (!asset) return;
        setSt(null);
        const others = CORR_PICK.filter((x): x is AssetId => x !== asset && universe.includes(x as AssetId));
        void loadDaily([asset, ...others]).then((d) => {
            if (dead) return;
            const mine = d.bars.get(asset);
            if (!mine) { setSt({ id: asset, screen: null, peers: [], studies: [], error: d.failed[0] ?? 'No daily history.' }); return; }
            const a = closesOf(mine), peers: Peer[] = [];
            for (const o of others) { const b = d.bars.get(o); const c = b ? pairCorr(a, closesOf(b)) : null; if (c) peers.push({ id: o, r: c.r, n: c.n }); }
            const screen = screenDaily(mine);
            const studies = (screen?.tags ?? []).flatMap((tag) => [5, 20].map((h) => signalHistory(mine, tag, h))).filter((x): x is SignalStudy => !!x);
            setSt({ id: asset, screen, peers, studies, error: screen ? null : 'Fewer than 30 closed daily bars, which is too little to describe.' });
        });
        return () => { dead = true; };
    }, [asset, universe]);
    const t = asset ? live.tickers.get(asset) : undefined;
    const lines: BriefLine[] = st?.screen && asset === st.id ? buildBrief(asset, st.screen, t, st.peers, Object.values(signals), hyps, st.studies) : [];
    const plan = (side: 'buy' | 'sell') => {
        const last = t ? D(t.last) : null, atr = st?.screen?.atr;
        if (!last || !atr) return;
        const d = atr.times(1.5), dp = Math.max(0, -Math.floor(Math.log10(atr.toNumber())) + 1); // decimals for display rounding only
        prefill({ side, stopLoss: (side === 'buy' ? last.minus(d) : last.plus(d)).toDecimalPlaces(dp).toFixed(), takeProfit: (side === 'buy' ? last.plus(d.times(2)) : last.minus(d.times(2))).toDecimalPlaces(dp).toFixed() });
        setOverlay(null);
    };
    return (
        <Shell title={`Briefing: ${asset ? display(asset) : ''}`} onClose={() => setOverlay(null)}>
            {!asset ? <span className="dim">No instrument selected.</span> : !st || st.id !== asset ? <span className="dim">Reading daily history…</span> : st.error ? <span className="warn">{st.error}</span> : (
                <div className="max-w-[900px] text-[12px] leading-[17px]">
                    <table className="brief"><tbody>{lines.map((l) => (
                        <tr key={l.head}><td className="l amber align-top whitespace-nowrap pr-3" style={{ width: 110 }}>{l.head}</td><td className={`l whitespace-normal ${l.tone ?? ''}`} style={{ height: 'auto', paddingBottom: 6 }}>{l.text}</td></tr>
                    ))}</tbody></table>
                    {st.screen?.atr && t && <div className="mt-2 flex items-center gap-2 flex-wrap">
                        <span className="dim">Fill the order ticket with a stop 1.5 typical days away and a target twice as far:</span>
                        <button className="btn up" onClick={() => plan('buy')}>PLAN A LONG</button><button className="btn down" onClick={() => plan('sell')}>PLAN A SHORT</button>
                    </div>}
                    <div className="dim mt-2 whitespace-normal">Computed from {st.screen?.bars} closed daily bars and live state; no language model wrote this and none of it is a forecast or advice. The buttons only fill in the ticket: enter RISK % there to size the trade, and the risk engine still decides.</div>
                </div>
            )}
        </Shell>
    );
}

const K = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
export function Help() {
    const setOverlay = useStore((s) => s.setOverlay);
    const cmd: [string, string][] = [
        ['GOLD', 'Open an instrument in the active chart. Names, tickers and common aliases work: BTC, EUR, SPX, OIL, NASDAQ.'],
        ['GOLD 4H', 'Instrument and timeframe together. A timeframe alone (15M, 1D) changes the active chart.'],
        ['BTC BUY 0.01', 'Fill in the order ticket (BUY, SELL, LONG, SHORT). Nothing is sent until you press the ticket button.'],
        ['ALERT GOLD 3700', 'Price alert: a toast and a sound when the level is reached, and a line on the chart. Also GOLD ALERT 3700.'],
        ['GRID 4', 'Show 1, 2, 4 or 6 charts. Type a chart number (1–6) to make that chart the active one.'],
        ['THEME BLACK', 'Black terminal colours. THEME AXON switches back; THEME alone toggles.'],
        ['OVW', 'Market overview: movers, sessions, correlations.'],
        ['SCAN  SCAN OVERSOLD', 'Scanner: every instrument checked for oversold, breakout, trend and volume conditions on daily bars.'],
        ['REPLAY', 'Practice mode: rewinds the active chart and steps through real history one bar at a time (right arrow, space to play) with a separate practice position.'],
        ['BRIEF  BRIEF GOLD', 'Plain-English briefing for an instrument: trend, momentum, levels, typical daily move, what it moves with.'],
        ['POS  ORD  HIST  PNL', 'Console tabs: positions, orders, trade history, P&L.'],
        ['RISK  AUD  AGT  RES  MEM  LAT  ALERTS', 'Console tabs: risk, audit, agent logs, research, memory, latency, alerts.'],
    ];
    const keys: [string, string][] = [
        ['/  or  Ctrl+K', 'Focus the command line'], ['Enter', 'Run the command'], ['Tab', 'Take the highlighted suggestion'], ['↑ ↓', 'Move through suggestions, or recall earlier commands'],
        ['Esc', 'Close this window, clear the command line, cancel a drawing tool'], ['F1', 'This help'], ['F2', 'Market overview'], ['F3', 'Positions'], ['F4', 'Orders'], ['F6', 'Trade history'], ['F7', 'P&L analytics'], ['F8', 'Risk'], ['F9', 'Jump to the order ticket quantity'],
        ['Del', 'Remove the selected drawing'],
    ];
    return (
        <Shell title="Help: commands and keys" onClose={() => setOverlay(null)}>
            <div className="grid grid-cols-2 gap-2">
                <Box title="Command line"><table><tbody>{cmd.map(([c, d]) => <tr key={c}><td className="l amber" style={{ width: 230, verticalAlign: 'top' }}>{c}</td><td className="l" style={{ whiteSpace: 'normal', height: 'auto' }}>{d}</td></tr>)}</tbody></table></Box>
                <Box title="Keys"><table><tbody>{keys.map(([c, d]) => <tr key={c}><td className="l" style={{ width: 130 }}><K>{c}</K></td><td className="l" style={{ whiteSpace: 'normal', height: 'auto' }}>{d}</td></tr>)}</tbody></table></Box>
            </div>
        </Shell>
    );
}
