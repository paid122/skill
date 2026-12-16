// A WebSocket that looks after itself: exponential backoff with jitter, heartbeats, resubscribe on
// reconnect, and a forced reconnect when a feed that should be talking goes silent.
import { HttpsProxyAgent } from 'https-proxy-agent';
import WebSocket from 'ws';
import { HEARTBEAT_TIMEOUT_MS, STALE_AFTER_MS } from '@axon/core';
import { errMsg, log } from '../log';
import type { FeedMonitor } from './feeds';

export interface SocketOptions {
    feed: string; venue: string; url: string | (() => string);
    monitor: FeedMonitor;
    /** Called on every (re)connect: send subscriptions here. */
    onOpen: (send: (msg: string | object) => void) => void;
    onMessage: (text: string, recvTs: number) => void;
    /** No inbound activity (message or pong) for this long forces a reconnect. Default 5000 ms. */
    heartbeatTimeoutMs?: number;
    /** Send a ping every N ms. 'frame' uses a WebSocket ping frame; otherwise the given payload is sent as a message. */
    ping?: { everyMs: number; payload: 'frame' | string | (() => string) };
    /** STALE_FEED threshold for data messages; null for feeds that are legitimately quiet. */
    staleAfterMs?: number | null;
    /** Messages that are heartbeats, not data (do not count against staleness). */
    isHeartbeat?: (text: string) => boolean;
    proxy?: string | null;
    backoff?: { baseMs: number; maxMs: number };
}

const LOCAL = /^(localhost|127\.|\[::1\])/;

export class ResilientSocket {
    private ws: WebSocket | null = null;
    private stopped = false;
    private attempts = 0;
    private everConnected = false;
    private lastActivity = 0;
    private hbTimer: ReturnType<typeof setInterval> | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    connects = 0;

    constructor(private o: SocketOptions) {
        o.monitor.register(o.feed, o.venue, o.staleAfterMs === undefined ? STALE_AFTER_MS : o.staleAfterMs);
    }

    start() { this.stopped = false; this.connect(); return this; }

    stop() {
        this.stopped = true;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.clearTimers();
        this.ws?.removeAllListeners(); this.ws?.on('error', () => {});
        try { this.ws?.terminate(); } catch { /* already gone */ }
        this.ws = null;
        this.o.monitor.set(this.o.feed, 'DISCONNECTED', 'stopped');
    }

    /** Sends when open; returns false otherwise (subscriptions are replayed by onOpen after reconnect). */
    send(msg: string | object): boolean {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
        try { this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); return true; } catch { return false; }
    }
    get isOpen() { return this.ws?.readyState === WebSocket.OPEN; }

    private clearTimers() { if (this.hbTimer) clearInterval(this.hbTimer); if (this.pingTimer) clearInterval(this.pingTimer); this.hbTimer = this.pingTimer = null; }

    private connect() {
        if (this.stopped) return;
        const { o } = this;
        const url = typeof o.url === 'function' ? o.url() : o.url;
        let host = '';
        try { host = new URL(url).host; } catch { /* reported below by ws */ }
        const proxy = o.proxy && !LOCAL.test(host) ? new HttpsProxyAgent(o.proxy) : undefined;
        if (this.attempts === 0 && !this.everConnected) o.monitor.set(o.feed, 'CONNECTING');
        let ws: WebSocket;
        try { ws = new WebSocket(url, { agent: proxy, handshakeTimeout: 10_000 }); }
        catch (e) { this.scheduleReconnect(errMsg(e)); return; }
        this.ws = ws;
        let closed = false;
        const down = (why: string) => {
            if (closed) return; closed = true;
            this.clearTimers();
            ws.removeAllListeners(); ws.on('error', () => {});
            try { ws.terminate(); } catch { /* already gone */ }
            if (this.ws === ws) this.ws = null;
            this.scheduleReconnect(why);
        };
        ws.on('open', () => {
            this.connects++; this.attempts = 0; this.everConnected = true; this.lastActivity = Date.now();
            o.monitor.set(o.feed, 'LIVE');
            try { o.onOpen((m) => this.send(m)); } catch (e) { log.error('socket onOpen failed', { feed: o.feed, error: errMsg(e) }); }
            const timeout = o.heartbeatTimeoutMs ?? HEARTBEAT_TIMEOUT_MS;
            this.hbTimer = setInterval(() => { if (Date.now() - this.lastActivity > timeout) down(`no heartbeat for ${Date.now() - this.lastActivity} ms`); }, Math.min(1000, Math.max(50, timeout / 4)));
            if (o.ping) {
                const p = o.ping;
                this.pingTimer = setInterval(() => {
                    if (ws.readyState !== WebSocket.OPEN) return;
                    try { if (p.payload === 'frame') ws.ping(); else ws.send(typeof p.payload === 'function' ? p.payload() : p.payload); } catch { /* close handler deals with it */ }
                }, p.everyMs);
            }
        });
        ws.on('message', (data) => {
            const now = Date.now();
            this.lastActivity = now;
            const text = data.toString();
            if (o.isHeartbeat?.(text)) return;
            o.monitor.touch(o.feed, now);
            try { o.onMessage(text, now); } catch (e) { log.throttled('error', `msg:${o.feed}`, 10_000, 'feed message handler failed', { feed: o.feed, error: errMsg(e) }); }
        });
        ws.on('pong', () => { this.lastActivity = Date.now(); });
        ws.on('ping', () => { this.lastActivity = Date.now(); });
        ws.on('error', (e) => down(errMsg(e)));
        ws.on('close', (code) => down(`closed (${code})`));
        ws.on('unexpected-response', (_req, res) => down(`HTTP ${res.statusCode} on connect`));
    }

    private scheduleReconnect(why: string) {
        if (this.stopped) return;
        const { o } = this;
        this.attempts++;
        const base = o.backoff?.baseMs ?? 500, cap = o.backoff?.maxMs ?? 30_000;
        // A venue that has never answered (blocked, wrong region) is retried far less often than a dropped one.
        const max = !this.everConnected && this.attempts > 4 ? Math.max(cap, cap * 4) : cap;
        const delay = Math.round(Math.min(max, base * 2 ** Math.min(this.attempts - 1, 16)) * (0.75 + Math.random() * 0.5));
        const state = this.everConnected || this.attempts < 3 ? 'RECONNECTING' : 'DISCONNECTED';
        o.monitor.set(o.feed, state, why, this.attempts);
        if (this.attempts === 1 || this.attempts % 20 === 0) log.warn('feed down, reconnecting', { feed: o.feed, reason: why, attempt: this.attempts, retryInMs: delay });
        this.retryTimer = setTimeout(() => this.connect(), delay);
        this.retryTimer.unref?.();
    }
}
