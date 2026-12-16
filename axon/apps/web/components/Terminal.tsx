'use client';
import { useEffect } from 'react';
import { API_BASE } from '@/lib/api';
import { startSession } from '@/lib/session';
import { startAlerts } from '@/lib/alerts';
import { useStore, type ConsoleTab } from '@/lib/store';
import { CommandBar } from './CommandBar';
import { Brief, Help, Overview } from './Overlays';
import { Tape } from './Tape';
import { ChartPanel } from './ChartPanel';
import { Console } from './Console';
import { IntelPanel } from './IntelPanel';
import { OrderTicket } from './OrderTicket';
import { TopBar } from './TopBar';
import { Watchlist } from './Watchlist';
import { ErrorBoundary, Toasts } from './ui';

function Offline() {
    const conn = useStore((s) => s.conn), bootError = useStore((s) => s.bootError), loaded = useStore((s) => s.loaded);
    if (conn === 'LIVE' && (loaded || !bootError)) return null;
    if (conn === 'CONNECTING' && !bootError) return null;
    return (
        <div className="h-[18px] shrink-0 flex items-center gap-2 px-2 bg-[#2a0a12] border-b border-down text-down whitespace-nowrap overflow-hidden" role="alert">
            <b>{conn === 'LIVE' ? 'SNAPSHOT FAILED' : conn === 'CONNECTING' ? 'DISCONNECTED' : conn}</b>
            <span>{bootError ?? 'Connection to the AXON server lost.'} Server: {API_BASE}. Retrying automatically. Prices and panels below are {loaded ? 'the last values received and are no longer updating' : 'empty because nothing has been received'}.</span>
        </div>
    );
}

/** 1, 2, 4 or 6 charts. Each keeps its own instrument and timeframe; the amber-edged one is active. */
function ChartGrid() {
    const layout = useStore((s) => s.layout);
    const cols = layout === 1 ? 1 : layout === 6 ? 3 : 2, rows = layout <= 2 ? 1 : 2;
    return (
        <div className="h-full grid gap-px" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
            {Array.from({ length: layout }, (_, i) => <div key={i} className="min-h-0 min-w-0"><ErrorBoundary name={`Chart ${i + 1}`}><ChartPanel slot={i} /></ErrorBoundary></div>)}
        </div>
    );
}

const FKEYS: Record<string, ConsoleTab> = { F3: 'positions', F4: 'orders', F6: 'trades', F7: 'pnl', F8: 'risk' };
function useHotkeys() {
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            const s = useStore.getState(), typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
            if (e.key === 'Escape' && s.overlay) { s.setOverlay(null); return; }
            if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); window.dispatchEvent(new Event('axon:command')); return; }
            if (e.key === 'F1') { e.preventDefault(); s.setOverlay(s.overlay === 'help' ? null : 'help'); }
            else if (e.key === 'F2') { e.preventDefault(); s.setOverlay(s.overlay === 'overview' ? null : 'overview'); }
            else if (FKEYS[e.key]) { e.preventDefault(); s.setOverlay(null); s.setTab(FKEYS[e.key]); }
            else if (e.key === 'F9') { e.preventDefault(); s.setOverlay(null); (document.querySelector('[aria-label="Quantity"]') as HTMLInputElement | null)?.focus(); }
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, []);
}

export function Terminal() {
    const overlay = useStore((s) => s.overlay);
    useEffect(() => { useStore.getState().loadClientState(); startSession(); startAlerts(); }, []);
    useHotkeys();
    return (
        <div className="h-screen w-screen flex flex-col bg-bg text-text overflow-hidden min-w-[1280px]">
            <div className="h-[34px] shrink-0"><ErrorBoundary name="Top bar"><TopBar /></ErrorBoundary></div>
            <CommandBar />
            <Offline />
            <div className="flex-1 min-h-0 grid gap-px p-px" style={{ gridTemplateColumns: '460px minmax(0,1fr) 400px', gridTemplateRows: 'minmax(0,1fr) 268px' }}>
                <div className="min-h-0 row-span-1"><ErrorBoundary name="Watchlist"><Watchlist /></ErrorBoundary></div>
                <div className="min-h-0 min-w-0"><ChartGrid /></div>
                <div className="min-h-0"><ErrorBoundary name="Intelligence"><IntelPanel /></ErrorBoundary></div>
                <div className="min-h-0 min-w-0 col-span-2"><ErrorBoundary name="Console"><Console /></ErrorBoundary></div>
                <div className="min-h-0"><ErrorBoundary name="Order ticket"><OrderTicket /></ErrorBoundary></div>
            </div>
            <ErrorBoundary name="Ticker tape"><Tape /></ErrorBoundary>
            {overlay === 'overview' && <ErrorBoundary name="Overview"><Overview /></ErrorBoundary>}
            {overlay === 'help' && <Help />}
            {overlay === 'brief' && <ErrorBoundary name="Briefing"><Brief /></ErrorBoundary>}
            <Toasts />
        </div>
    );
}
