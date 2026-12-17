'use client';
import { useEffect, useMemo, useState } from 'react';
import { SCREEN_TAGS, display, screenDaily, signalHistory, type AssetId, type Bar, type DailyScreen, type ScreenTag } from '@axon/core';
import { loadDaily } from '@/lib/daily';
import { fAge, fPct, fPrice, signClass } from '@/lib/format';
import { useStore } from '@/lib/store';

type Row = { id: AssetId; s: DailyScreen; bars: Bar[] };
type SortKey = 'name' | 'chg1' | 'chg5' | 'chg20' | 'rsi' | 'range' | 'atr' | 'vol' | 'hi';
const TAG_CLASS: Partial<Record<ScreenTag, string>> = { OVERSOLD: 'up', BREAKOUT: 'up', UPTREND: 'up', 'GOLDEN CROSS': 'up', 'NEAR HIGH': 'up', OVERBOUGHT: 'down', BREAKDOWN: 'down', DOWNTREND: 'down', 'DEATH CROSS': 'down', 'NEAR LOW': 'down', 'HIGH VOLUME': 'amber' };
const num = (r: Row, k: SortKey): number | null => {
    const s = r.s, v = k === 'chg1' ? s.chg1 : k === 'chg5' ? s.chg5 : k === 'chg20' ? s.chg20 : k === 'rsi' ? s.rsi : k === 'range' ? s.rangePos : k === 'atr' ? s.atrPct : k === 'vol' ? s.volRatio : k === 'hi' ? s.fromHiPct : null;
    return v ? v.toNumber() : null; // display ordering only
};

/** Every instrument checked against the same daily conditions, from real closed daily bars. */
export function Scanner() {
    const universe = useStore((s) => s.universe), select = useStore((s) => s.select), setOverlay = useStore((s) => s.setOverlay), filter = useStore((s) => s.scanFilter), setFilter = useStore((s) => s.setScanFilter);
    const [rows, setRows] = useState<Row[] | null>(null), [failed, setFailed] = useState<string[]>([]), [short, setShort] = useState<string[]>([]), [prog, setProg] = useState<[number, number]>([0, 0]), [at, setAt] = useState(0), [run, setRun] = useState(0);
    const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'chg1', dir: -1 });
    const key = universe.join(',');
    useEffect(() => {
        let dead = false;
        if (!universe.length) return;
        setRows(null);
        void loadDaily(universe, (d, t) => { if (!dead) setProg([d, t]); }, run > 0).then((d) => {
            if (dead) return;
            const out: Row[] = [], few: string[] = [];
            for (const [id, bars] of d.bars) { const s = screenDaily(bars); if (s) out.push({ id, s, bars }); else few.push(display(id)); }
            setRows(out); setFailed(d.failed); setShort(few); setAt(d.at);
        });
        return () => { dead = true; };
    }, [key, run]);

    const counts = useMemo(() => { const c: Record<string, number> = {}; for (const r of rows ?? []) for (const t of r.s.tags) c[t] = (c[t] ?? 0) + 1; return c; }, [rows]);
    const shown = useMemo(() => {
        const xs = (rows ?? []).filter((r) => filter === 'ALL' || r.s.tags.includes(filter as ScreenTag));
        return xs.sort((a, b) => {
            if (sort.k === 'name') return display(a.id).localeCompare(display(b.id)) * sort.dir;
            const x = num(a, sort.k), y = num(b, sort.k);
            return x === null ? 1 : y === null ? -1 : (x - y) * sort.dir;
        });
    }, [rows, filter, sort]);
    const testable = filter !== 'ALL' && filter !== 'NEAR HIGH' && filter !== 'NEAR LOW';
    const past = useMemo(() => new Map(testable ? shown.map((r) => [r.id, signalHistory(r.bars, filter as ScreenTag, 5)]) : []), [shown, filter, testable]);
    const th = (k: SortKey, label: string, title?: string) => <th title={title} className="cursor-pointer hover:text-text" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (s.dir === 1 ? -1 : 1) : -1 }))}>{label}{sort.k === k ? (sort.dir === 1 ? '▲' : '▼') : ''}</th>;

    return (
        <div className="flex flex-col h-full min-h-0">
            <div className="flex items-center gap-1 px-1.5 h-[22px] shrink-0 border-b border-line overflow-x-auto noscroll whitespace-nowrap">
                <button className={`btn ${filter === 'ALL' ? 'on' : ''}`} onClick={() => setFilter('ALL')}>ALL {rows?.length ?? ''}</button>
                {SCREEN_TAGS.map(({ tag, means }) => <button key={tag} title={means} className={`btn ${filter === tag ? 'on' : ''}`} disabled={!counts[tag]} style={!counts[tag] ? { opacity: 0.4 } : undefined} onClick={() => setFilter(tag)}>{tag} {counts[tag] ?? 0}</button>)}
                <span className="ml-auto dim">{rows ? `daily bars, loaded ${fAge(Date.now() - at)} ago` : ''}</span>
                <button className="btn" onClick={() => setRun((n) => n + 1)} disabled={!rows}>RESCAN</button>
            </div>
            <div className="flex-1 min-h-0 overflow-auto">
                {!rows ? <div className="dim p-2">Scanning daily history: {prog[0]} of {prog[1] || universe.length} instruments…</div> : (
                    <table>
                        <thead><tr>
                            <th className="l cursor-pointer" onClick={() => setSort((s) => ({ k: 'name', dir: s.k === 'name' && s.dir === 1 ? -1 : 1 }))}>INSTRUMENT</th><th>CLOSE</th>
                            {th('chg1', '1D')}{th('chg5', '5D')}{th('chg20', '20D')}{th('rsi', 'RSI', 'RSI(14) on daily closes')}{th('range', '20D RANGE', '0 = at the 20-day low, 100 = at the 20-day high')}
                            {th('atr', 'DAY MOVE', 'Average true range (14) as a share of price: a typical day’s travel')}{th('vol', 'VOL×', 'Last day’s volume over its 20-day average')}{th('hi', 'FROM HIGH', 'Distance from the highest close in the history loaded')}
                            {testable && <th title={`What followed each earlier time ${filter} newly appeared on this instrument: how often the close 5 days later was higher, and the average move, against the same measure for any 5-day stretch.`}>5 DAYS AFTER, IN THE PAST</th>}
                            <th className="l">SIGNALS</th><th />
                        </tr></thead>
                        <tbody>{shown.map(({ id, s }) => (
                            <tr key={id} className="cursor-pointer hover:bg-hover" onClick={() => select(id)}>
                                <td className="l amber">{display(id)}</td><td>{fPrice(s.close)}</td>
                                <td className={signClass(s.chg1)}>{fPct(s.chg1)}</td><td className={signClass(s.chg5)}>{fPct(s.chg5)}</td><td className={signClass(s.chg20)}>{fPct(s.chg20)}</td>
                                <td className={s.rsi?.lt(30) ? 'up' : s.rsi?.gt(70) ? 'down' : ''}>{s.rsi ? s.rsi.toFixed(0) : '—'}</td>
                                <td>{s.rangePos ? s.rangePos.toFixed(0) : '—'}</td><td>{s.atrPct ? `${s.atrPct.toFixed(2)}%` : '—'}</td>
                                <td className={s.volRatio?.gt(2) ? 'amber' : ''}>{s.volRatio ? `${s.volRatio.toFixed(2)}×` : '—'}</td><td className="dim">{s.fromHiPct.toFixed(1)}%</td>
                                {testable && (() => { const h = past.get(id); return <td className={!h || !h.n ? 'dim' : h.n < 5 ? 'warn' : ''} style={{ maxWidth: 'none' }}>{!h ? '—' : !h.n ? 'never before' : `up ${h.up}/${h.n}, avg ${fPct(h.avgPct, 1)} (any: ${fPct(h.baseAvgPct, 1)})`}</td>; })()}
                                <td className="l" style={{ maxWidth: 'none', overflow: 'visible', width: 330 }}>{s.tags.length ? s.tags.map((t) => <span key={t} className={`${TAG_CLASS[t] ?? ''} mr-2`}>{t}</span>) : <span className="dim">none</span>}</td>
                                <td><button className="btn" onClick={(e) => { e.stopPropagation(); select(id); setOverlay('brief'); }}>BRIEF</button></td>
                            </tr>
                        ))}</tbody>
                    </table>
                )}
                {rows && shown.length === 0 && <div className="dim p-2">No instrument matches {filter} at the last daily close.</div>}
                {rows && <div className="dim px-1.5 py-1 whitespace-normal">Conditions are checked on closed daily bars, so today’s unfinished day is not counted. Hover a filter for its exact rule. These describe what price has done; they are not predictions.
                    {short.length > 0 && <> Too little history to screen: {short.join(', ')}.</>}{failed.length > 0 && <span className="warn"> No history for: {failed.join('; ')}</span>}</div>}
            </div>
        </div>
    );
}
