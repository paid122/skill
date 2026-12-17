'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { D, Decimal, barsChannel, baseOf, display, isCrypto, parseNum, perpOf, practiceFill, practiceStart, practiceUnrealized, tf as tfOf, ZERO, type Bar, type PracticeState } from '@axon/core';
import { AxonChart, type DrawKind, type Drawing, type PriceLine, type Theme } from '@/chart/AxonChart';
import { STUDY_IDS, STUDY_LABELS, computeProfile, computeStudies, toCBar, type StudyId } from '@/chart/studies';
import { api, errText } from '@/lib/api';
import { drawingKey, loadDrawings, onSync, pullDrawings, saveDrawings, syncState } from '@/lib/drawings';
import { fCompact, fDateTime, fNum, fPct, fPrice, fQty, fSigned, fTime, isPositive, numOrNull, signClass } from '@/lib/format';
import { matchFeeds } from '@/lib/hooks';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { onTheme, palette } from '@/lib/theme';
import { DepthChart } from './DepthChart';
import { FeedBadge } from './ui';

const chartTheme = (): Theme => { const p = palette(); return { bg: p.bg, grid: p.grid, text: p.dim, axis: p.line, up: '#00E676', down: '#FF1744', cross: p.cross, accent: p.amber, font: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' }; };
type CType = 'candles' | 'ohlc' | 'heikin' | 'line' | 'area';
const TYPES: [CType, string][] = [['candles', 'CNDL'], ['ohlc', 'OHLC'], ['heikin', 'HA'], ['line', 'LINE'], ['area', 'AREA']];
const TOOLS: [DrawKind, string, string][] = [
    ['trend', 'TREND', 'Trend line'], ['hline', 'S/R', 'Horizontal support/resistance'], ['fib', 'FIB', 'Fibonacci retracement'], ['channel', 'CHAN', 'Parallel channel'],
    ['rect', 'BLOCK', 'Support/resistance block'], ['long', 'LONG', 'Long position calculator'], ['short', 'SHORT', 'Short position calculator'], ['measure', 'MEAS', 'Measure'],
];
const HISTORY_BARS = 1000;

function loadSet(): Set<StudyId> {
    try { const raw = JSON.parse(localStorage.getItem('axon:studies') ?? 'null'); if (Array.isArray(raw)) return new Set(raw.filter((x): x is StudyId => STUDY_IDS.includes(x))); } catch { /* use defaults */ }
    return new Set<StudyId>(['vwap', 'ema20', 'rsi']);
}

export function ChartPanel({ slot = 0 }: { slot?: number }) {
    const asset = useStore((s) => s.slots[slot]?.asset ?? null), tf = useStore((s) => s.slots[slot]?.tf ?? '1m'), timeframes = useStore((s) => s.boot?.timeframes), conn = useStore((s) => s.conn);
    const active = useStore((s) => s.active === slot), layout = useStore((s) => s.layout), setSlot = useStore((s) => s.setSlot), setActive = useStore((s) => s.setActive);
    const priceAlerts = useStore((s) => s.priceAlerts);
    const compact = layout > 1;
    const setTf = (t: string) => setSlot(slot, { tf: t });
    const isActive = useRef(active);
    useEffect(() => { isActive.current = active; });
    const deriv = useStore((s) => s.deriv), liquidations = useStore((s) => s.liquidations), feeds = useStore((s) => s.feeds), account = useStore((s) => s.account), orders = useStore((s) => s.orders);
    const host = useRef<HTMLDivElement>(null), chart = useRef<AxonChart | null>(null), bars = useRef<Bar[]>([]), legend = useRef<HTMLDivElement>(null);
    const [type, setType] = useState<CType>('candles');
    const [studies, setStudies] = useState<Set<StudyId>>(() => new Set<StudyId>(['vwap', 'ema20', 'rsi']));
    const [profile, setProfile] = useState(false), [showLiq, setShowLiq] = useState(true), [view, setView] = useState<'chart' | 'depth'>('chart');
    const [tool, setTool] = useState<DrawKind | null>(null), [selected, setSelected] = useState<Drawing | null>(null);
    const [status, setStatus] = useState<{ source: string | null; error: string | null; loadedAt: number | null; lastBarAt: number | null }>({ source: null, error: null, loadedAt: null, lastBarAt: null });
    const [sync, setSync] = useState(syncState());
    // Replay: the chart is rewound and stepped forward over real history; live bars keep collecting in `rp.full`.
    const rp = useRef<{ full: Bar[]; n: number } | null>(null);
    const [replay, setReplay] = useState<{ n: number; total: number; playing: boolean } | null>(null);
    const [prac, setPrac] = useState<PracticeState>(practiceStart), [rq, setRq] = useState(''), [speed, setSpeed] = useState(600), [rmsg, setRmsg] = useState<string | null>(null);
    const keys = useRef<{ step: () => void; toggle: () => void }>({ step: () => {}, toggle: () => {} });
    const cfg = useRef({ studies, type, profile }); // read by the throttled recompute
    useEffect(() => { cfg.current = { studies, type, profile }; });
    const recompute = useRef<(now?: boolean) => void>(() => {});
    const tfs = timeframes ?? [];
    // Gold, forex and futures are polled: nothing finer than one minute and no order book.
    const polled = !!asset && !isCrypto(asset);
    useEffect(() => {
        if (!polled) return;
        const t = tfs.find((x) => x.id === tf);
        if (t && t.ms < 60_000) setTf('1m');
        setView('chart');
    }, [polled, tf]);
    useEffect(() => { if (compact) setView('chart'); }, [compact]);
    const tfMs = tfOf(tf)?.ms ?? 60_000;

    // Saved indicator set (client only, after hydration).
    useEffect(() => { setStudies(loadSet()); }, []);
    useEffect(() => { try { localStorage.setItem('axon:studies', JSON.stringify([...studies])); } catch { /* private mode */ } }, [studies]);

    // Engine lifetime.
    useEffect(() => {
        const c = new AxonChart(host.current!, chartTheme());
        const offTheme = onTheme(() => c.setTheme(chartTheme()));
        chart.current = c;
        c.onToolChange(setTool);
        c.onSelect(setSelected);
        c.onLegend((_b, _p, i) => {
            const el = legend.current; if (!el) return;
            const b = bars.current[i], p = bars.current[i - 1];
            if (!b) { el.textContent = ''; return; }
            const chg = p ? D(b.c).minus(p.c).div(p.c).times(100) : null;
            el.textContent = `O ${fPrice(b.o)}  H ${fPrice(b.h)}  L ${fPrice(b.l)}  C ${fPrice(b.c)}  ${chg ? fPct(chg) : ''}  V ${fCompact(b.v)}${b.closed ? '' : '  ·forming'}`;
            el.style.color = D(b.c).gte(b.o) ? '#00E676' : '#FF1744';
        });
        // Long/short calculator: R:R and the size that risks maxRiskPerTradePct of equity at the stop. Decimal throughout.
        c.setCalcInfo(({ entry, stop, target }) => {
            const e = D(entry), risk = e.minus(stop).abs(), reward = D(target).minus(e).abs();
            const out = [`R:R ${risk.isZero() ? '—' : reward.div(risk).toFixed(2)}`];
            const s = useStore.getState(), eq = parseNum(s.account?.equity), pct = parseNum(s.limits?.maxRiskPerTradePct);
            if (eq && pct && !risk.isZero()) { const usd = eq.times(pct).div(100); out.push(`qty ${fQty(usd.div(risk))} risks $${usd.toFixed(2)} (${pct.toFixed()}% eq)`); }
            else out.push('qty —  (no account equity / risk limit loaded)');
            return out;
        });
        let timer: ReturnType<typeof setTimeout> | null = null, cost = 0, pending = false;
        const run = () => {
            timer = null; pending = false;
            const t0 = performance.now(), { studies: on, type: ty, profile: pf } = cfg.current;
            c.setStudies(computeStudies(bars.current, on, ty === 'heikin'));
            if (pf) { const r = c.visible(); c.setProfile(computeProfile(bars.current, r.first, r.last)); } else c.setProfile(null);
            cost = performance.now() - t0;
        };
        // At most 4 recomputes a second; fewer when one pass is slow.
        recompute.current = (now) => { if (now) { if (timer) clearTimeout(timer); run(); return; } if (pending) return; pending = true; timer = setTimeout(run, Math.max(250, cost * 4)); };
        c.onVisibleRange(() => { if (cfg.current.profile) recompute.current(); });
        const key = (e: KeyboardEvent) => {
            if (!isActive.current || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
            if (e.key === 'Escape') c.cancel();
            if (e.key === 'Delete' || e.key === 'Backspace') c.deleteSelected();
            if (rp.current && e.key === 'ArrowRight') { e.preventDefault(); keys.current.step(); }
            if (rp.current && e.key === ' ') { e.preventDefault(); keys.current.toggle(); }
        };
        window.addEventListener('keydown', key);
        return () => { offTheme(); window.removeEventListener('keydown', key); if (timer) clearTimeout(timer); c.destroy(); chart.current = null; };
    }, []);

    useEffect(() => { chart.current?.setType(type); recompute.current(true); }, [type, studies, profile]);

    // History + live bars for the selected asset and timeframe.
    useEffect(() => {
        const c = chart.current; if (!c) return;
        bars.current = []; c.setData([], tfMs);
        rp.current = null; setReplay(null); setPrac(practiceStart()); setRmsg(null);
        setStatus({ source: null, error: null, loadedAt: null, lastBarAt: null });
        if (!asset) { c.setMessage(conn === 'LIVE' ? 'No asset selected.' : 'DISCONNECTED: no market data. Waiting for the AXON server…'); return; }
        let dead = false, retry: ReturnType<typeof setTimeout> | null = null;
        const queued: Bar[] = [];
        let loaded = false;
        const apply = (b: Bar) => {
            const arr = rp.current ? rp.current.full : bars.current, last = arr[arr.length - 1];
            if (last && b.t < last.t) return; // late bar for an already-closed period: history is authoritative
            if (last && last.t === b.t) arr[arr.length - 1] = b; else arr.push(b);
            if (rp.current) return; // replaying: keep collecting, do not draw
            c.update(toCBar(b));
            recompute.current();
        };
        const load = async () => {
            c.setMessage(`Loading ${display(asset)} ${tf}…`);
            try {
                const h = await api.history(asset, tf, HISTORY_BARS);
                if (dead) return;
                bars.current = [...h.bars].sort((a, b) => a.t - b.t);
                c.setData(bars.current.map(toCBar), tfMs);
                c.setDrawings(loadDrawings(drawingKey(asset, tf)));
                c.setMessage(h.bars.length ? null : `No ${tf} history available for ${display(asset)} from ${h.source}.`);
                loaded = true;
                for (const b of queued.splice(0)) apply(b);
                recompute.current(true);
                setStatus((s) => ({ ...s, source: h.source, error: null, loadedAt: Date.now() }));
            } catch (e) {
                if (dead) return;
                c.setMessage(`History unavailable: ${errText(e)} Retrying every 5s.`);
                setStatus((s) => ({ ...s, error: errText(e) }));
                retry = setTimeout(load, 5000);
            }
        };
        void load();
        let lastMark = 0;
        const off = live.on<Bar>(`bar:${barsChannel(asset, tf)}`, (b) => {
            if (!loaded) { queued.push(b); return; }
            apply(b);
            const now = Date.now(); if (now - lastMark > 1000) { lastMark = now; setStatus((s) => ({ ...s, lastBarAt: now })); }
        });
        return () => { dead = true; off(); if (retry) clearTimeout(retry); };
        // `conn` is in the deps so a reconnect reloads history and closes any gap left by the outage.
    }, [asset, tf, tfMs, conn === 'LIVE']);

    // Drawings: local save on every change, server profile sync in the background.
    useEffect(() => {
        const c = chart.current; if (!c || !asset) return;
        const key = drawingKey(asset, tf);
        c.onDrawingsChange((d) => saveDrawings(key, d));
        const off = onSync(() => setSync(syncState()));
        return () => { off(); c.onDrawingsChange(() => {}); };
    }, [asset, tf]);
    useEffect(() => {
        if (conn !== 'LIVE') return;
        void pullDrawings().then((changed) => { const s = useStore.getState().slots[slot]; if (changed && s?.asset && bars.current.length) chart.current?.setDrawings(loadDrawings(drawingKey(s.asset, s.tf))); });
    }, [conn]);

    // Liquidation clusters: real events for this asset's base, bucketed by price.
    const liq = useMemo(() => (asset ? liquidations.filter((l) => baseOf(l.assetId) === baseOf(asset)) : []), [liquidations, asset]);
    useEffect(() => {
        const c = chart.current; if (!c) return;
        if (!showLiq || !liq.length) { c.setLiquidations([]); return; }
        const prices = liq.map((l) => D(l.price)), lo = Decimal.min(...prices), hi = Decimal.max(...prices), step = hi.minus(lo).div(40);
        const buckets = new Map<string, { price: number; usd: number; side: 'long' | 'short' }>();
        for (const l of liq) {
            const i = step.isZero() ? 0 : D(l.price).minus(lo).div(step).floor().toNumber(), k = `${l.side}|${i}`;
            const b = buckets.get(k) ?? { price: step.isZero() ? lo.toNumber() : lo.plus(step.times(i + 0.5)).toNumber(), usd: 0, side: l.side };
            b.usd = D(b.usd).plus(l.usd).toNumber(); buckets.set(k, b);
        }
        c.setLiquidations([...buckets.values()]);
    }, [liq, showLiq]);

    // Open position and resting orders as price lines.
    useEffect(() => {
        const c = chart.current; if (!c) return;
        const lines: PriceLine[] = [];
        if (replay) {
            if (!prac.qty.isZero()) lines.push({ id: 'practice', price: prac.avg.toNumber(), color: '#4DA3FF', label: `PRACTICE ${prac.qty.gt(0) ? 'LONG' : 'SHORT'} ${fQty(prac.qty.abs())} @ ${fPrice(prac.avg)}` });
            c.setLines(lines); return;
        }
        const pos = account?.positions.find((p) => p.assetId === asset);
        if (pos && !D(pos.qty).isZero()) {
            lines.push({ id: 'entry', price: Number(pos.avgEntry), color: '#4DA3FF', label: `${D(pos.qty).gt(0) ? 'LONG' : 'SHORT'} ${fQty(D(pos.qty).abs())} @ ${fPrice(pos.avgEntry)}` });
            if (pos.stopLoss) lines.push({ id: 'sl', price: Number(pos.stopLoss), color: '#FF1744', label: 'STOP', dashed: true });
            if (pos.takeProfit) lines.push({ id: 'tp', price: Number(pos.takeProfit), color: '#00E676', label: 'TARGET', dashed: true });
        }
        for (const o of orders) if (o.assetId === asset && (o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED') && o.limitPrice) lines.push({ id: o.id, price: Number(o.limitPrice), color: '#FFD23F', label: `${o.side.toUpperCase()} LMT ${fQty(o.qty)}`, dashed: true });
        for (const a of priceAlerts) if (a.assetId === asset && !a.firedAt) lines.push({ id: a.id, price: Number(a.price), color: '#C77DFF', label: `ALERT ${a.dir === 'above' ? '≥' : '≤'} ${fPrice(a.price)}`, dashed: true });
        c.setLines(lines);
    }, [account, orders, asset, priceAlerts, !!replay, prac]);

    // ───── replay controls ─────
    const closedCount = (xs: Bar[]) => { let n = xs.length; while (n > 0 && !xs[n - 1].closed) n--; return n; };
    const startReplay = (back: number) => {
        const c = chart.current; if (!c) return;
        const full = rp.current ? rp.current.full : bars.current, total = closedCount(full);
        if (total < 60) { setRmsg('Replay needs at least 60 closed bars of history on this chart.'); return; }
        const n = Math.max(30, total - back);
        rp.current = { full, n };
        bars.current = full.slice(0, n);
        c.setData(bars.current.map(toCBar), tfMs); recompute.current(true);
        setPrac(practiceStart()); setRmsg(null); setReplay({ n, total, playing: false });
    };
    const stepReplay = () => {
        const r = rp.current, c = chart.current; if (!r || !c) return;
        const total = closedCount(r.full);
        if (r.n >= total) { setReplay({ n: r.n, total, playing: false }); setRmsg('Reached the present. EXIT returns to the live chart.'); return; }
        const b = r.full[r.n]; r.n++;
        bars.current.push(b); c.update(toCBar(b)); recompute.current();
        setReplay((s) => (s ? { ...s, n: r.n, total } : s));
    };
    const exitReplay = () => {
        const r = rp.current, c = chart.current; if (!r || !c) return;
        rp.current = null; bars.current = r.full;
        c.setData(bars.current.map(toCBar), tfMs); recompute.current(true);
        setReplay(null); setRmsg(null);
    };
    keys.current = { step: stepReplay, toggle: () => setReplay((s) => (s ? { ...s, playing: !s.playing } : s)) };
    useEffect(() => {
        if (!replay?.playing) return;
        const t = setInterval(() => keys.current.step(), speed);
        return () => clearInterval(t);
    }, [replay?.playing, speed]);
    useEffect(() => {
        const on = () => { if (isActive.current) { if (rp.current) exitReplay(); else startReplay(200); } };
        window.addEventListener('axon:replay', on);
        return () => window.removeEventListener('axon:replay', on);
    });
    const rBar = replay ? bars.current[bars.current.length - 1] : null, rPx = rBar ? D(rBar.c) : null;
    const rQty = () => (isPositive(rq) ? D(numOrNull(rq)!) : rPx ? D(10_000).div(rPx).toDecimalPlaces(6, Decimal.ROUND_DOWN) : null);
    const practice = (side: 'buy' | 'sell' | 'flat') => {
        if (!rBar || !rPx) return;
        if (side === 'flat') { if (!prac.qty.isZero()) setPrac(practiceFill(prac, prac.qty.gt(0) ? 'sell' : 'buy', prac.qty.abs(), rPx, rBar.t)); return; }
        const q = rQty(); if (q && q.gt(0)) setPrac(practiceFill(prac, side, q, rPx, rBar.t));
    };
    const rWins = prac.closed.filter((x) => x.gt(0)).length, rUnreal = rPx ? practiceUnrealized(prac, rPx) : ZERO;

    const pickTool = (k: DrawKind) => chart.current?.setTool(tool === k ? null : k);
    const toggle = (id: StudyId) => setStudies((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const toTicket = () => {
        if (!selected || (selected.kind !== 'long' && selected.kind !== 'short')) return;
        const dp = (n: number) => { const d = D(n); return d.toDecimalPlaces(d.gte(100) ? 2 : d.gte(1) ? 4 : 8).toFixed(); };
        useStore.getState().prefillTicket({ side: selected.kind === 'long' ? 'buy' : 'sell', limitPrice: dp(selected.pts[0].p), takeProfit: dp(selected.pts[1].p), stopLoss: dp(selected.pts[2].p) });
    };

    // Derivatives readout for the asset's perpetual.
    const perp = asset ? perpOf(asset) : null;
    const dv = deriv.filter((d) => d.assetId === perp || d.assetId === asset);
    const oi = dv.reduce((a, d) => (d.openInterestUsd ? a.plus(d.openInterestUsd) : a), ZERO), oiN = dv.filter((d) => d.openInterestUsd).length;
    const fund = dv.filter((d) => d.fundingRate);
    const liqFeed = matchFeeds(feeds, ['liquidation']).length > 0;

    return (
        <section className={`flex flex-col h-full min-h-0 min-w-0 bg-panel border ${compact && active ? 'border-amber' : 'border-line'}`} onMouseDownCapture={() => setActive(slot)}>
            <header className="flex items-center gap-1 h-[22px] shrink-0 px-1.5 border-b border-line bg-panel2 overflow-hidden">
                {compact && <span className={`badge ${active ? 'amber' : 'dim'}`} title={`Chart ${slot + 1}: type ${slot + 1} in the command line to focus it`}>{slot + 1}</span>}
                <span className="amber mr-1 whitespace-nowrap">{asset ? display(asset) : 'NO ASSET'}</span>
                {compact && tfs.length > 0 && <select value={tf} onChange={(e) => setTf(e.target.value)} aria-label="Timeframe" style={{ height: 18, padding: '0 2px' }}>{tfs.map((t) => <option key={t.id} value={t.id} disabled={polled && t.ms < 60_000}>{t.id}</option>)}</select>}
                {tfs.length === 0 && <span className="dim">timeframes load with the server</span>}
                {!compact && tfs.map((t) => <button key={t.id} className={`btn ${t.id === tf ? 'on' : ''}`} style={{ padding: '1px 4px' }} title={polled && t.ms < 60_000 ? 'Not available: this source has nothing finer than one minute' : t.native ? 'Exchange-native bars' : 'Built from trade ticks'} disabled={polled && t.ms < 60_000} onClick={() => setTf(t.id)}>{t.id}</button>)}
                <span className="w-px h-3 bg-line mx-1" />
                {TYPES.map(([id, label]) => <button key={id} className={`btn ${view === 'chart' && type === id ? 'on' : ''}`} style={{ padding: '1px 4px' }} onClick={() => { setType(id); setView('chart'); }}>{label}</button>)}
                <button className={`btn ${view === 'depth' ? 'on' : ''}`} style={{ padding: '1px 4px' }} disabled={polled || compact} title={polled ? 'No order book for this instrument' : compact ? 'Depth view is available in the single-chart layout' : undefined} onClick={() => setView(view === 'depth' ? 'chart' : 'depth')}>DEPTH</button>
                <span className="ml-auto flex items-center gap-1.5"><FeedBadge feeds={polled ? [status.source?.startsWith('twelvedata') ? 'twelvedata' : 'yahoo'] : view === 'depth' ? ['book'] : ['klines', 'trades']} /></span>
            </header>
            <div className="flex items-center gap-1 h-[22px] shrink-0 px-1.5 border-b border-line overflow-x-auto overflow-y-hidden noscroll">
                {STUDY_IDS.map((id) => <button key={id} className={`btn ${studies.has(id) ? 'on' : ''}`} style={{ padding: '1px 4px' }} onClick={() => toggle(id)}>{STUDY_LABELS[id]}</button>)}
                <button className={`btn ${profile ? 'on' : ''}`} style={{ padding: '1px 4px' }} title="Volume profile of the visible bars, with point of control" onClick={() => setProfile(!profile)}>VPVR</button>
                <button className={`btn ${showLiq ? 'on' : ''}`} style={{ padding: '1px 4px' }} title="Liquidation clusters from received liquidation events" onClick={() => setShowLiq(!showLiq)}>LIQ</button>
                <span className="w-px h-3 bg-line mx-1" />
                {TOOLS.map(([k, label, title]) => <button key={k} className={`btn ${tool === k ? 'on' : ''}`} style={{ padding: '1px 4px' }} title={title} onClick={() => pickTool(k)}>{label}</button>)}
                {selected && <button className="btn" style={{ padding: '1px 4px' }} onClick={() => chart.current?.deleteSelected()}>DEL</button>}
                {selected && (selected.kind === 'long' || selected.kind === 'short') && <button className="btn amber" style={{ padding: '1px 4px' }} title="Copy entry, stop and target into the order ticket" onClick={toTicket}>→TICKET</button>}
                <span className="w-px h-3 bg-line mx-1" />
                <button className={`btn ${replay ? 'on' : ''}`} style={{ padding: '1px 4px' }} title="Practice mode: rewind this chart and step forward one bar at a time over real history, with a separate practice position" onClick={() => (replay ? exitReplay() : startReplay(200))}>REPLAY</button>
                <button className="btn" style={{ padding: '1px 4px' }} title="Remove every drawing on this asset and timeframe" onClick={() => { if (window.confirm('Remove all drawings on this chart?')) chart.current?.clearDrawings(); }}>CLR</button>
            </div>
            {rmsg && !replay && <div className="px-1.5 h-[18px] shrink-0 border-b border-line warn whitespace-nowrap overflow-hidden">{rmsg}</div>}
            {replay && rBar && (
                <div className="flex items-center gap-1.5 h-[22px] shrink-0 px-1.5 border-b border-amber overflow-x-auto overflow-y-hidden noscroll whitespace-nowrap *:shrink-0" role="toolbar" aria-label="Replay">
                    <span className="amber font-bold">REPLAY</span>
                    <span title="Bar shown, out of the closed bars loaded">{fDateTime(rBar.t)} UTC <span className="dim">· bar {replay.n} of {replay.total}</span></span>
                    <button className="btn" onClick={stepReplay} title="Right arrow">STEP ▶</button>
                    <button className={`btn ${replay.playing ? 'on' : ''}`} onClick={() => keys.current.toggle()} title="Space">{replay.playing ? 'PAUSE' : 'PLAY'}</button>
                    <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Replay speed" style={{ height: 18, padding: '0 2px', width: 66 }}><option value={1200}>slow</option><option value={600}>normal</option><option value={200}>fast</option></select>
                    <select value="" onChange={(e) => { if (e.target.value) startReplay(Number(e.target.value)); }} aria-label="Rewind" style={{ height: 18, padding: '0 2px', width: 84 }}><option value="">rewind…</option><option value={100}>100 bars back</option><option value={200}>200 bars back</option><option value={500}>500 bars back</option></select>
                    <span className="w-px h-3 bg-line mx-1" />
                    <input value={rq} onChange={(e) => setRq(e.target.value)} placeholder={rQty() ? `${rQty()!.toFixed()} ($10k)` : 'qty'} aria-label="Practice quantity" inputMode="decimal" className="text-right" style={{ width: 118, height: 18 }} />
                    <button className="btn up" onClick={() => practice('buy')}>BUY</button><button className="btn down" onClick={() => practice('sell')}>SELL</button><button className="btn" onClick={() => practice('flat')} disabled={prac.qty.isZero()}>FLAT</button>
                    <span><span className="dim">POS </span>{prac.qty.isZero() ? 'flat' : <span className={prac.qty.gt(0) ? 'up' : 'down'}>{prac.qty.gt(0) ? 'LONG' : 'SHORT'} {fQty(prac.qty.abs())}</span>}</span>
                    <span><span className="dim">OPEN </span><span className={signClass(rUnreal)}>{fSigned(rUnreal)}</span></span>
                    <span><span className="dim">CLOSED </span><span className={signClass(prac.realized)}>{fSigned(prac.realized)}</span></span>
                    <span className="dim">{prac.closed.length ? `${rWins} of ${prac.closed.length} closes won` : 'no closes yet'}</span>
                    <button className="btn ml-auto" onClick={exitReplay}>EXIT</button>
                    <span className="dim" title="Practice fills happen at the close of the bar shown, with no fees or slippage, so real results would be somewhat worse. This is separate from your paper account; the order ticket still trades the live market.">practice only: fills at this bar’s close, no fees{rmsg ? ` · ${rmsg}` : ''}</span>
                </div>
            )}
            <div className="flex-1 min-h-0 relative">
                <div ref={host} className="absolute inset-0" style={{ visibility: view === 'chart' ? 'visible' : 'hidden' }} />
                {view === 'depth' && <DepthChart />}
                {view === 'chart' && (
                    <div className="absolute left-1.5 top-1 pointer-events-none leading-[14px]">
                        <div ref={legend} className="whitespace-pre h-[14px]" />
                        {!compact && <div className="whitespace-nowrap">
                            <span className="dim">OI </span>{oiN ? <span>${fCompact(oi)} <span className="dim">({oiN} venue{oiN > 1 ? 's' : ''})</span></span> : <span className="dim">no open-interest feed connected</span>}
                            <span className="dim">  FUNDING </span>{fund.length ? fund.map((f) => <span key={f.venue} className={D(f.fundingRate!).gte(0) ? 'up' : 'down'}>{f.venue} {fPct(D(f.fundingRate!).times(100), 4)} </span>) : <span className="dim">no funding feed connected</span>}
                        </div>}
                        {!compact && showLiq && <div className="whitespace-nowrap"><span className="dim">LIQ </span>{liq.length ? <span>{liq.length} events · ${fCompact(liq.reduce((a, l) => a.plus(l.usd), ZERO))} <span className="dim">(right-edge marks: red = longs liquidated, green = shorts)</span></span> : <span className="dim">{liqFeed ? 'no liquidation events received for this asset yet' : 'no liquidation feed connected'}</span>}</div>}
                    </div>
                )}
            </div>
            <footer className="flex items-center gap-3 h-[18px] shrink-0 px-1.5 border-t border-line dim overflow-hidden whitespace-nowrap">
                <span>source: {status.source ?? '—'}</span>
                {replay && <span className="amber">REPLAY of real history: not live prices. {fNum(D(replay.total - replay.n), 0)} bars to the present.</span>}
                <span>history: {status.loadedAt ? `${bars.current.length} bars @ ${fTime(status.loadedAt)} UTC` : status.error ? <span className="down">{status.error}</span> : '—'}</span>
                <span>last live bar: {status.lastBarAt ? `${fTime(status.lastBarAt)} UTC` : 'none received'}</span>
                <span className="ml-auto" title="Drawings are saved in this browser and synced to the server profile. Wheel zooms, drag pans, double-click resets, Del removes the selected drawing, Esc cancels a tool.">drawings: <span className={sync === 'server-unreachable' ? 'warn' : ''}>{sync}</span></span>
            </footer>
        </section>
    );
}
