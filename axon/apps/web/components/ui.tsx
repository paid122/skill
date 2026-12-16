'use client';
import { Component, useEffect, useRef, type ReactNode } from 'react';
import { fAge } from '@/lib/format';
import { matchFeeds, serverNow, worstFeed } from '@/lib/hooks';
import { live } from '@/lib/live';
import { useStore } from '@/lib/store';

export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
    state = { error: null as string | null };
    static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) }; }
    componentDidCatch(e: unknown) { console.error(`[${this.props.name}]`, e); }
    render() {
        if (this.state.error === null) return this.props.children;
        return (
            <div className="h-full w-full bg-panel border border-down p-2 overflow-auto">
                <div className="down">{this.props.name}: PANEL ERROR</div>
                <div className="dim whitespace-pre-wrap break-words my-1">{this.state.error}</div>
                <button className="btn" onClick={() => this.setState({ error: null })}>Reload panel</button>
            </div>
        );
    }
}

/**
 * Shows nothing while the feeds behind a panel are healthy. Otherwise a badge with the state and the time
 * since the last message, updated in place. A gateway outage flags every panel.
 */
export function FeedBadge({ feeds: patterns, always }: { feeds: string[]; always?: boolean }) {
    const ref = useRef<HTMLSpanElement>(null);
    const key = patterns.join(',');
    useEffect(() => {
        const paint = () => {
            const el = ref.current; if (!el) return;
            const s = useStore.getState();
            let text = '', cls = '';
            if (s.conn !== 'LIVE') {
                const since = s.connInfo.lastMsgAt;
                text = `GATEWAY ${s.conn}${since ? ` ${fAge(Date.now() - since)}` : ''}`; cls = s.conn === 'CONNECTING' ? 'warn' : 'down';
            } else {
                const mine = matchFeeds(s.feeds, key.split(',')), w = worstFeed(mine);
                if (w && w.state !== 'LIVE') {
                    text = `${w.state}${w.lastMsgTs ? ` ${fAge(serverNow() - w.lastMsgTs)}` : ''}`; cls = w.state === 'CONNECTING' || w.state === 'STALE_FEED' ? 'warn' : 'down';
                    el.title = `${w.feed}${w.detail ? `: ${w.detail}` : ''}`;
                } else if (always && w) { text = 'LIVE'; cls = 'up'; el.title = mine.map((f) => f.feed).join(', '); }
                else if (always && s.loaded) { text = 'NO FEED'; cls = 'dim'; el.title = 'The server reports no feed for this panel.'; }
            }
            if (el.textContent !== text) el.textContent = text;
            const c = text ? `badge ${cls}` : 'hidden';
            if (el.className !== c) el.className = c;
        };
        paint();
        const t = setInterval(paint, 200);
        return () => clearInterval(t);
    }, [key, always]);
    return <span ref={ref} className="hidden" />;
}

export function Panel({ title, feeds, right, children, className = '' }: { title: string; feeds?: string[]; right?: ReactNode; children: ReactNode; className?: string }) {
    return (
        <section className={`flex flex-col min-h-0 min-w-0 bg-panel border border-line ${className}`}>
            <header className="flex items-center gap-2 h-[20px] shrink-0 px-1.5 border-b border-line bg-panel2">
                <span className="amber uppercase tracking-wide">{title}</span>
                {feeds && <FeedBadge feeds={feeds} />}
                <span className="ml-auto flex items-center gap-1.5 min-w-0">{right}</span>
            </header>
            <div className="flex-1 min-h-0 min-w-0 relative">{children}</div>
        </section>
    );
}

/** Text bound to the live store: written with textContent so React never re-renders on a tick. */
export function LiveText({ ev, get, className = '' }: { ev: string; get: () => { text: string; cls?: string }; className?: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    const getRef = useRef(get);
    useEffect(() => { getRef.current = get; });
    useEffect(() => {
        const paint = () => {
            const el = ref.current; if (!el) return;
            const { text, cls } = getRef.current();
            if (el.textContent !== text) el.textContent = text;
            const c = `${className} ${cls ?? ''}`.trim();
            if (el.className !== c) el.className = c;
        };
        paint();
        return live.on(ev, paint);
    }, [ev, className]);
    return <span ref={ref} className={className}>—</span>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="dim px-2 py-1.5 whitespace-normal">{children}</div>;

export function Toasts() {
    const toasts = useStore((s) => s.toasts), dismiss = useStore((s) => s.dismissToast);
    useEffect(() => {
        // Critical toasts (circuit breaker) stay until the operator dismisses them.
        const timers = toasts.filter((t) => t.level !== 'critical').map((t) => setTimeout(() => dismiss(t.id), Math.max(500, 6000 - (Date.now() - t.ts))));
        return () => timers.forEach(clearTimeout);
    }, [toasts, dismiss]);
    const col = { info: 'border-info', warn: 'border-warn', critical: 'border-down', ok: 'border-up' } as const;
    return (
        <div className="fixed right-2 top-[52px] z-50 flex flex-col gap-1 w-[340px] pointer-events-none" role="status" aria-live="polite">
            {toasts.map((t) => (
                <div key={t.id} className={`pointer-events-auto bg-panel2 border border-l-4 ${col[t.level]} px-2 py-1`} style={{ animation: 'toast-in .15s ease-out' }}>
                    <div className="flex items-start gap-2">
                        <span className={t.level === 'critical' ? 'down' : t.level === 'warn' ? 'warn' : t.level === 'ok' ? 'up' : 'text-info'}>{t.title}</span>
                        <button className="ml-auto dim hover:text-text" aria-label="Dismiss" onClick={() => dismiss(t.id)}>✕</button>
                    </div>
                    <div className="whitespace-normal break-words">{t.message}</div>
                </div>
            ))}
        </div>
    );
}
