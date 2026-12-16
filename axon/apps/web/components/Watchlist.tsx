'use client';
import { memo, useEffect, useRef, useState } from 'react';
import { D, display, parseNum, type AssetId, type TickerRow, isCrypto } from '@axon/core';
import { fCompact, fPct, fPrice, signClass, DASH } from '@/lib/format';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { Empty, Panel } from './ui';

type SortKey = 'symbol' | 'last' | 'changePct' | 'volumeQuote' | 'momentum' | 'bias';

function drawSpark(cv: HTMLCanvasElement, spark: string[]) {
    const dpr = devicePixelRatio || 1, w = 56, h = 14;
    if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    const c = cv.getContext('2d'); if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    if (spark.length < 2) return;
    const v = spark.map(Number), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
    c.strokeStyle = v[v.length - 1] >= v[0] ? '#00E676' : '#FF1744'; c.lineWidth = 1; c.beginPath();
    v.forEach((y, i) => { const px = (i / (v.length - 1)) * (w - 2) + 1, py = h - 2 - ((y - lo) / span) * (h - 4); if (i) c.lineTo(px, py); else c.moveTo(px, py); });
    c.stroke();
}

const Row = memo(function Row({ id, selected }: { id: AssetId; selected: boolean }) {
    const select = useStore((s) => s.select);
    const price = useRef<HTMLTableCellElement>(null), chg = useRef<HTMLTableCellElement>(null), vol = useRef<HTMLTableCellElement>(null);
    const mom = useRef<HTMLDivElement>(null), momT = useRef<HTMLSpanElement>(null), spark = useRef<HTMLCanvasElement>(null), bias = useRef<HTMLTableCellElement>(null);
    useEffect(() => {
        let lastSpark = '', lastPrice: string | undefined;
        const paint = (t: TickerRow | undefined) => {
            if (price.current) {
                price.current.textContent = fPrice(t?.last);
                // Flash on a change: background only, restarted by re-adding the class, so nothing moves.
                if (lastPrice !== undefined && t?.last !== undefined && t.last !== lastPrice) {
                    const up = D(t.last).gt(lastPrice), el = price.current;
                    el.classList.remove('flash-up', 'flash-down'); void el.offsetWidth; el.classList.add(up ? 'flash-up' : 'flash-down');
                }
                lastPrice = t?.last;
            }
            if (chg.current) { chg.current.textContent = fPct(t?.changePct); chg.current.className = signClass(t?.changePct); }
            // Gold, forex and futures come without a quote-currency volume.
            if (vol.current) vol.current.textContent = isCrypto(id) ? fCompact(t?.volumeQuote, 1) : DASH;
            const m = parseNum(t?.momentum);
            if (mom.current) { mom.current.style.width = m ? `${Math.max(0, Math.min(100, m.toNumber()))}%` : '0'; mom.current.style.background = m ? (m.gte(70) ? '#FF1744' : m.lte(30) ? '#00E676' : '#4DA3FF') : 'transparent'; }
            if (momT.current) momT.current.textContent = m ? m.toFixed(0) : DASH;
            const sk = t?.spark.join(',') ?? '';
            if (spark.current && sk !== lastSpark) { lastSpark = sk; drawSpark(spark.current, t?.spark ?? []); }
            if (bias.current) {
                bias.current.textContent = t?.bias ? `${t.bias === 'NEUTRAL' ? 'NEUT' : t.bias}${t.biasConfidence !== null ? ` ${Math.round(t.biasConfidence * 100)}` : ''}` : DASH;
                bias.current.className = t?.bias === 'LONG' ? 'up' : t?.bias === 'SHORT' ? 'down' : 'dim';
            }
        };
        paint(live.tickers.get(id));
        return live.on<TickerRow>(`ticker:${id}`, paint);
    }, [id]);
    return (
        <tr onClick={() => select(id)} className={`cursor-pointer ${selected ? 'bg-line' : ''}`} aria-selected={selected}>
            <td className={`l ${selected ? 'amber' : ''}`}>{display(id)}</td>
            <td ref={price}>{DASH}</td><td ref={chg}>{DASH}</td><td ref={vol}>{DASH}</td>
            <td><div className="flex items-center gap-1"><div className="flex-1 h-[5px] bg-bg"><div ref={mom} className="h-full" style={{ width: 0 }} /></div><span ref={momT} className="w-[16px] dim">{DASH}</span></div></td>
            <td style={{ padding: '2px 4px' }}><canvas ref={spark} style={{ width: 56, height: 14, display: 'block' }} /></td>
            <td ref={bias} className="dim">{DASH}</td>
        </tr>
    );
});

function sortIds(ids: AssetId[], key: SortKey, dir: 1 | -1): AssetId[] {
    if (key === 'symbol') return dir === 1 ? ids : [...ids].reverse();
    const val = (id: AssetId) => {
        const t = live.tickers.get(id); if (!t) return null;
        if (key === 'bias') return t.bias === null ? null : D((t.bias === 'LONG' ? 1 : t.bias === 'SHORT' ? -1 : 0) * (t.biasConfidence ?? 0));
        return parseNum(t[key]);
    };
    // Assets without data always sink to the bottom.
    return [...ids].sort((a, b) => { const x = val(a), y = val(b); if (!x && !y) return 0; if (!x) return 1; if (!y) return -1; return x.cmp(y) * dir; });
}

function Heatmap() {
    const universe = useStore((s) => s.universe), select = useStore((s) => s.select);
    const host = useRef<HTMLDivElement>(null);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const paint = () => {
            timer = null;
            host.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((el) => {
                const p = parseNum(live.tickers.get(el.dataset.id!)?.changePct);
                // Colour saturates at ±8% on the day.
                const a = p ? Math.min(1, Math.abs(p.toNumber()) / 8) * 0.75 + 0.1 : 0;
                el.style.background = !p ? 'var(--color-panel2)' : p.gte(0) ? `rgba(0,230,118,${a})` : `rgba(255,23,68,${a})`;
                (el.lastElementChild as HTMLElement).textContent = p ? fPct(p, 1) : DASH;
            });
        };
        paint();
        const off = live.on('tickers', () => { if (!timer) timer = setTimeout(paint, 1000); });
        return () => { off(); if (timer) clearTimeout(timer); };
    }, [universe]);
    return (
        <div ref={host} className="grid grid-cols-6 gap-px p-px h-full content-start overflow-hidden">
            {universe.map((id) => (
                <button key={id} data-id={id} onClick={() => select(id)} className="h-[26px] flex flex-col items-center justify-center leading-[11px] text-[10px] text-white overflow-hidden" title={display(id)}>
                    <span>{display(id).split('-')[0]}</span><span>{DASH}</span>
                </button>
            ))}
        </div>
    );
}

const COLS: { key: SortKey; label: string; w: number; left?: boolean }[] = [
    { key: 'symbol', label: 'SYMBOL', w: 80, left: true }, { key: 'last', label: 'PRICE', w: 84 }, { key: 'changePct', label: '24H%', w: 56 }, { key: 'volumeQuote', label: 'VOL', w: 56 },
    { key: 'momentum', label: 'RSI', w: 50 }, { key: 'symbol', label: '24H', w: 64 }, { key: 'bias', label: 'AI', w: 68 },
];

export function Watchlist() {
    const universe = useStore((s) => s.universe), asset = useStore((s) => s.asset), bootError = useStore((s) => s.bootError);
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'symbol', dir: 1 });
    const [order, setOrder] = useState<AssetId[]>([]);
    useEffect(() => {
        const apply = () => setOrder((prev) => { const next = sortIds(universe, sort.key, sort.dir); return next.length === prev.length && next.every((x, i) => x === prev[i]) ? prev : next; });
        apply();
        if (sort.key === 'symbol') return;
        const t = setInterval(apply, 5000); // re-rank a live sort every 5s, not on every tick
        return () => clearInterval(t);
    }, [universe, sort]);
    const heatRows = Math.max(1, Math.ceil(universe.length / 6));
    return (
        <div className="flex flex-col h-full min-h-0 gap-px">
            <Panel title="Watchlist" feeds={['tickers']} className="flex-1" right={<span className="dim">{universe.length} instruments</span>}>
                <div className="absolute inset-0 overflow-y-auto overflow-x-hidden">
                    {universe.length === 0 ? <Empty>{bootError ? `DISCONNECTED: ${bootError} The watchlist loads when the server answers.` : 'Waiting for the server…'}</Empty> : (
                        <table>
                            <colgroup>{COLS.map((c, i) => <col key={i} style={{ width: c.w }} />)}</colgroup>
                            <thead><tr>{COLS.map((c, i) => (
                                <th key={i} className={c.left ? 'l' : ''}>
                                    {c.label === '24H' ? c.label : (
                                        <button onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : c.key === 'symbol' ? 1 : -1 }))} className={sort.key === c.key ? 'amber' : ''}>
                                            {c.label}{sort.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}
                                        </button>
                                    )}
                                </th>
                            ))}</tr></thead>
                            <tbody>{order.map((id) => <Row key={id} id={id} selected={id === asset} />)}</tbody>
                        </table>
                    )}
                </div>
            </Panel>
            <Panel title="24h Heatmap" feeds={['tickers']} className="shrink-0" >
                <div style={{ height: Math.min(6, heatRows) * 27 + 1 }}>{universe.length ? <Heatmap /> : <Empty>No universe loaded.</Empty>}</div>
            </Panel>
        </div>
    );
}
