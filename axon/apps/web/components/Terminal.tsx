'use client';
import { useEffect } from 'react';
import { API_BASE } from '@/lib/api';
import { startSession } from '@/lib/session';
import { useStore } from '@/lib/store';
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

export function Terminal() {
    useEffect(() => { startSession(); }, []);
    return (
        <div className="h-screen w-screen flex flex-col bg-bg text-text overflow-hidden min-w-[1280px]">
            <div className="h-[34px] shrink-0"><ErrorBoundary name="Top bar"><TopBar /></ErrorBoundary></div>
            <Offline />
            <div className="flex-1 min-h-0 grid gap-px p-px" style={{ gridTemplateColumns: '460px minmax(0,1fr) 400px', gridTemplateRows: 'minmax(0,1fr) 268px' }}>
                <div className="min-h-0 row-span-1"><ErrorBoundary name="Watchlist"><Watchlist /></ErrorBoundary></div>
                <div className="min-h-0 min-w-0"><ErrorBoundary name="Chart"><ChartPanel /></ErrorBoundary></div>
                <div className="min-h-0"><ErrorBoundary name="Intelligence"><IntelPanel /></ErrorBoundary></div>
                <div className="min-h-0 min-w-0 col-span-2"><ErrorBoundary name="Console"><Console /></ErrorBoundary></div>
                <div className="min-h-0"><ErrorBoundary name="Order ticket"><OrderTicket /></ErrorBoundary></div>
            </div>
            <Toasts />
        </div>
    );
}
