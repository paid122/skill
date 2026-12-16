// Resilient WebSocket client: exponential backoff, ping/pong heartbeat, resubscribe on reconnect.
import type { ClientMsg, ServerMsg } from '@axon/core';
import { WS_URL } from './api';

export type ConnState = 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'DISCONNECTED';
const PING_MS = 2000, HEARTBEAT_TIMEOUT_MS = 5000, MAX_BACKOFF_MS = 15_000;

export interface GatewayHandlers {
    message: (m: ServerMsg) => void;
    state: (s: ConnState, info: { attempts: number; lastMsgAt: number | null; rttMs: number | null; clockSkewMs: number | null }) => void;
    /** Fired every time the socket (re)opens, after subscriptions are re-sent. */
    open: (reconnect: boolean) => void;
}

export class Gateway {
    private ws: WebSocket | null = null;
    private subs = new Set<string>();
    private attempts = 0;
    private everOpen = false;
    private stopped = false;
    private lastMsgAt: number | null = null;
    private rttMs: number | null = null;
    private skewMs: number | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private state: ConnState = 'CONNECTING';

    constructor(private h: GatewayHandlers) {}

    start() { this.stopped = false; this.connect(); }
    stop() {
        this.stopped = true;
        if (this.pingTimer) clearInterval(this.pingTimer);
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.ws?.close();
        this.ws = null;
    }
    getState() { return this.state; }

    subscribe(channels: string[]) {
        const fresh = channels.filter((c) => !this.subs.has(c));
        for (const c of fresh) this.subs.add(c);
        if (fresh.length) this.send({ op: 'subscribe', channels: fresh });
    }
    unsubscribe(channels: string[]) {
        const had = channels.filter((c) => this.subs.delete(c));
        if (had.length) this.send({ op: 'unsubscribe', channels: had });
    }

    private send(m: ClientMsg) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try { this.ws.send(JSON.stringify(m)); } catch { /* the close handler will reconnect */ }
        }
    }
    private set(s: ConnState) {
        this.state = s;
        this.h.state(s, { attempts: this.attempts, lastMsgAt: this.lastMsgAt, rttMs: this.rttMs, clockSkewMs: this.skewMs });
    }

    private connect() {
        if (this.stopped) return;
        this.set(this.everOpen || this.attempts > 0 ? 'RECONNECTING' : 'CONNECTING');
        let ws: WebSocket;
        try { ws = new WebSocket(WS_URL); } catch { this.schedule(); return; }
        this.ws = ws;
        ws.onopen = () => {
            if (this.ws !== ws) return;
            const reconnect = this.everOpen;
            this.everOpen = true; this.attempts = 0; this.lastMsgAt = Date.now();
            if (this.subs.size) this.send({ op: 'subscribe', channels: [...this.subs] });
            this.set('LIVE');
            this.h.open(reconnect);
            if (this.pingTimer) clearInterval(this.pingTimer);
            this.pingTimer = setInterval(() => {
                const now = Date.now();
                if (this.lastMsgAt !== null && now - this.lastMsgAt > HEARTBEAT_TIMEOUT_MS) { ws.close(); return; }
                this.send({ op: 'ping', t: now });
            }, PING_MS);
        };
        ws.onmessage = (e) => {
            if (this.ws !== ws) return;
            const now = Date.now();
            this.lastMsgAt = now;
            let m: ServerMsg;
            try { m = JSON.parse(String(e.data)) as ServerMsg; } catch { return; }
            if (!m || typeof m !== 'object' || typeof (m as { ch?: unknown }).ch !== 'string') return;
            if (m.ch === 'pong') {
                const p = m as Extract<ServerMsg, { ch: 'pong' }>;
                this.rttMs = now - p.t; this.skewMs = p.serverTime - (p.t + this.rttMs / 2);
                this.h.state(this.state, { attempts: this.attempts, lastMsgAt: this.lastMsgAt, rttMs: this.rttMs, clockSkewMs: this.skewMs });
                return;
            }
            try { this.h.message(m); } catch (err) { console.error('[axon] failed to handle gateway message', m.ch, err); }
        };
        ws.onerror = () => { /* onclose follows */ };
        ws.onclose = () => {
            if (this.ws !== ws) return;
            this.ws = null;
            if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
            this.schedule();
        };
    }
    private schedule() {
        if (this.stopped) return;
        this.attempts++;
        this.set('RECONNECTING');
        const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** Math.min(this.attempts - 1, 6));
        this.retryTimer = setTimeout(() => this.connect(), delay);
    }
}
