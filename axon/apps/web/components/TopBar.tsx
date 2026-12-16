'use client';
import { useEffect, useRef } from 'react';
import { D, baseOf, type AssetId } from '@axon/core';
import { fAge, fCompact, fPct, fPrice, fTime, signClass, DASH } from '@/lib/format';
import { serverNow } from '@/lib/hooks';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';
import { FeedBadge, LiveText } from './ui';

function Cell({ label, w, children, title }: { label: string; w: number; children: React.ReactNode; title?: string }) {
    return (
        <div className="flex flex-col justify-center px-2 border-r border-line shrink-0 overflow-hidden" style={{ width: w }} title={title}>
            <span className="dim text-[10px] leading-[12px] whitespace-nowrap">{label}</span>
            <span className="leading-[15px] whitespace-nowrap">{children}</span>
        </div>
    );
}

function Coin({ id, label }: { id: AssetId | null; label: string }) {
    const select = useStore((s) => s.select);
    return (
        <button className="flex flex-col justify-center px-2 border-r border-line shrink-0 w-[140px] text-left hover:bg-panel" onClick={() => id && select(id)} disabled={!id}>
            <span className="dim text-[10px] leading-[12px]">{label}</span>
            <span className="leading-[15px] whitespace-nowrap flex gap-2">
                {id ? <>
                    <LiveText ev={`ticker:${id}`} get={() => ({ text: fPrice(live.tickers.get(id)?.last) })} />
                    <LiveText ev={`ticker:${id}`} get={() => { const t = live.tickers.get(id); return { text: fPct(t?.changePct), cls: signClass(t?.changePct) }; }} />
                </> : <span className="dim">{DASH} not in universe</span>}
            </span>
        </button>
    );
}

function Clock() {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const paint = () => { if (ref.current) ref.current.textContent = `${fTime(serverNow())} UTC`; };
        paint(); const t = setInterval(paint, 250); return () => clearInterval(t);
    }, []);
    return <span ref={ref} />;
}

function Gateway() {
    const conn = useStore((s) => s.conn), info = useStore((s) => s.connInfo), bootError = useStore((s) => s.bootError), loaded = useStore((s) => s.loaded);
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const paint = () => {
            if (!ref.current) return;
            const since = useStore.getState().connInfo.lastMsgAt;
            ref.current.textContent = conn === 'LIVE' ? (info.rttMs !== null ? `${info.rttMs}ms` : '') : `${since ? `last msg ${fAge(Date.now() - since)} ago` : 'never connected'}${info.attempts ? ` · try ${info.attempts}` : ''}`;
        };
        paint(); const t = setInterval(paint, 200); return () => clearInterval(t);
    }, [conn, info.rttMs, info.attempts]);
    const cls = conn === 'LIVE' ? 'up' : conn === 'CONNECTING' ? 'warn' : 'down';
    return (
        <Cell label="GATEWAY" w={214} title={bootError ?? undefined}>
            <span className={`badge ${cls}`}>{conn}</span> <span ref={ref} className="dim" />
            {conn === 'LIVE' && !loaded && <span className="warn"> snapshot…</span>}
        </Cell>
    );
}

export function TopBar() {
    const universe = useStore((s) => s.universe), boot = useStore((s) => s.boot), circuit = useStore((s) => s.circuit), frozen = useStore((s) => s.automationFrozen), autoTrade = useStore((s) => s.autoTrade);
    const find = (b: string) => universe.find((u) => baseOf(u) === b && !u.endsWith('PERP')) ?? universe.find((u) => baseOf(u) === b) ?? null;
    const top = () => live.top;
    const live_ = boot?.mode === 'LIVE_TRADING';
    return (
        <div className="flex h-full bg-panel2 border-b border-line overflow-hidden">
            <div className="flex items-center px-3 border-r border-line shrink-0 amber font-bold tracking-[0.2em] text-[13px]">AXON</div>
            <Coin id={find('BTC')} label="BTC" /><Coin id={find('ETH')} label="ETH" /><Coin id={find('SOL')} label="SOL" />
            <Cell label="MKT CAP" w={84}><LiveText ev="top" get={() => ({ text: top()?.global ? `$${fCompact(top()!.global!.marketCapUsd)}` : DASH })} /></Cell>
            <Cell label="BTC DOM" w={70}><LiveText ev="top" get={() => ({ text: top()?.global ? `${D(top()!.global!.btcDominancePct).toFixed(2)}%` : DASH })} /></Cell>
            <Cell label="24H VOL" w={84}><LiveText ev="top" get={() => ({ text: top()?.global ? `$${fCompact(top()!.global!.volume24hUsd)}` : DASH })} /></Cell>
            <Cell label="FUNDING OI-WTD" w={128} title="Open-interest-weighted mean funding rate for the current interval">
                <LiveText ev="top" get={() => { const t = top(); return t?.fundingAvg ? { text: `${fPct(D(t.fundingAvg).times(100), 4)} · ${t.fundingVenues}v`, cls: signClass(t.fundingAvg) } : { text: `${DASH} no funding feed`, cls: 'dim' }; }} />
            </Cell>
            <Cell label="LIQUIDATIONS" w={150} title="USD liquidated since the start of the window (at most 24h)">
                <LiveText ev="top" get={() => { const t = top(); return t?.liquidationsUsd && t.liqWindowStart ? { text: `$${fCompact(t.liquidationsUsd)} / ${fAge(serverNow() - t.liqWindowStart)}` } : { text: 'no liquidation feed', cls: 'dim' }; }} />
            </Cell>
            <Cell label="BTC RV30" w={72} title="BTC 30-day realised volatility, annualised"><LiveText ev="top" get={() => ({ text: top()?.btcRv30 ? `${D(top()!.btcRv30!).toFixed(1)}%` : DASH })} /></Cell>
            <div className="flex items-center px-1"><FeedBadge feeds={['coingecko', 'tickers']} /></div>
            <div className="ml-auto flex">
                <Cell label="AUTO / BREAKER" w={150} title={circuit?.tripped ? circuit.reason ?? '' : 'Automated trading state / daily-loss circuit breaker'}>
                    <span className={frozen ? 'down' : autoTrade ? 'up' : 'dim'}>{frozen ? 'FROZEN' : autoTrade ? 'ON' : 'OFF'}</span><span className="dim"> / </span>
                    {circuit ? <span className={circuit.tripped ? 'badge down font-bold' : 'up'}>{circuit.tripped ? 'TRIPPED' : 'ARMED'}</span> : <span className="dim">unknown</span>}
                </Cell>
                <Cell label="DB / BUS / LLM" w={206} title={boot ? `db ${boot.persistence.db} (durable: ${boot.persistence.durable}), vector ${boot.persistence.vector}, timescale ${boot.persistence.timescale}; bus ${boot.bus}; llm ${boot.llm.model ?? 'off'}` : ''}>
                    {boot ? <>
                        <span className={boot.persistence.durable ? 'up' : 'warn'}>{boot.persistence.db}{boot.persistence.durable ? '' : '!'}</span><span className="dim"> / </span>
                        <span className={boot.bus === 'redis' ? 'up' : 'warn'}>{boot.bus}</span><span className="dim"> / </span>
                        <span className={boot.llm.enabled ? 'up' : 'dim'}>{boot.llm.enabled ? 'llm on' : 'llm off'}</span>
                    </> : <span className="dim">{DASH}</span>}
                </Cell>
                <Gateway />
                <Cell label="MODE" w={118} title={boot?.modeReasons.join('\n')}>
                    {boot ? <span className={`badge ${live_ ? 'down font-bold' : 'up'}`}>{live_ ? 'LIVE TRADING' : 'PAPER TRADING'}</span> : <span className="badge dim">UNKNOWN</span>}
                </Cell>
                <Cell label="CLOCK" w={112}><Clock /></Cell>
            </div>
        </div>
    );
}
