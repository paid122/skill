'use client';
import { D } from '@axon/core';
import { fNum, fSigned, signClass } from '@/lib/format';
import { useStore, type ConsoleTab } from '@/lib/store';
import { ErrorBoundary } from './ui';
import { AgentLogs, Audit, Latency, Memory, Research, Risk } from './console/System';
import { Orders, Pnl, Positions, Trades } from './console/Trading';
import { Alerts } from './console/Alerts';
import { Scanner } from './console/Scanner';

const TABS: [ConsoleTab, string][] = [['positions', 'POSITIONS'], ['orders', 'ORDERS'], ['trades', 'TRADE HISTORY'], ['pnl', 'P&L ANALYTICS'], ['latency', 'EXEC LATENCY'], ['agents', 'AGENT LOGS'], ['audit', 'AUDIT'], ['research', 'RESEARCH'], ['risk', 'RISK'], ['memory', 'MEMORY'], ['alerts', 'ALERTS'], ['scan', 'SCANNER']];

export function Console() {
    const tab = useStore((s) => s.tab), setTab = useStore((s) => s.setTab), account = useStore((s) => s.account), orders = useStore((s) => s.orders), circuit = useStore((s) => s.circuit);
    const nPos = account?.positions.filter((p) => !D(p.qty).isZero()).length ?? 0, nOrd = orders.filter((o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED').length;
    const nAl = useStore((s) => s.priceAlerts.filter((a) => !a.firedAt).length);
    const count = (t: ConsoleTab) => (t === 'positions' && nPos ? ` ${nPos}` : t === 'orders' && nOrd ? ` ${nOrd}` : t === 'alerts' && nAl ? ` ${nAl}` : '');
    return (
        <section className="flex flex-col h-full min-h-0 min-w-0 bg-panel border border-line">
            <header className="flex items-stretch h-[20px] shrink-0 border-b border-line bg-panel2 overflow-hidden" role="tablist">
                {TABS.map(([id, label]) => (
                    <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`px-2 border-r border-line whitespace-nowrap ${tab === id ? 'amber bg-panel' : 'dim hover:text-text'} ${id === 'risk' && circuit?.tripped ? 'down' : ''}`}>{label}{count(id)}</button>
                ))}
                <span className="ml-auto flex items-center gap-3 px-2 whitespace-nowrap">
                    {account ? <>
                        <span><span className="dim">EQ </span>${fNum(account.equity)}</span>
                        <span><span className="dim">uPnL </span><span className={signClass(account.unrealizedPnl)}>{fSigned(account.unrealizedPnl)}</span></span>
                        <span><span className="dim">DAY </span><span className={signClass(account.dailyPnl)}>{fSigned(account.dailyPnl)}</span></span>
                        <span><span className="dim">LEV </span>{fNum(account.leverage, 2)}×</span>
                    </> : <span className="dim">account not loaded</span>}
                </span>
            </header>
            <div className="flex-1 min-h-0 overflow-auto" role="tabpanel">
                <ErrorBoundary name={tab} key={tab}>
                    {tab === 'positions' && <Positions />}{tab === 'orders' && <Orders />}{tab === 'trades' && <Trades />}{tab === 'pnl' && <Pnl />}{tab === 'latency' && <Latency />}
                    {tab === 'agents' && <AgentLogs />}{tab === 'audit' && <Audit />}{tab === 'research' && <Research />}{tab === 'risk' && <Risk />}{tab === 'memory' && <Memory />}{tab === 'scan' && <Scanner />}{tab === 'alerts' && <Alerts />}
                </ErrorBoundary>
            </div>
        </section>
    );
}
