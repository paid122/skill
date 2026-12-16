// WebSocket gateway: clients subscribe to channels; the bus delivers pre-serialised frames.
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { bookChannel, tf as tfOf, type AssetId, type ClientMsg, type ServerMsg } from '@axon/core';
import type { Bus } from '../bus';
import type { Ingest } from '../ingest';
import { errMsg, log } from '../log';
import type { FeedMonitor } from '../net/feeds';
import { safeJson } from '../providers/util';

const STATIC = new Set(['tickers', 'top', 'feeds', 'intel', 'exec']);
const MAX_CHANNELS = 300;
/** Above this much unsent data a slow client stops receiving market-data frames (never exec/intel). */
const SLOW_CLIENT_BYTES = 2 * 1024 * 1024;

interface Client { ws: WebSocket; channels: Set<string>; alive: boolean }

export class Gateway {
    private byChannel = new Map<string, Set<Client>>();
    private clients = new Set<Client>();
    private timer: ReturnType<typeof setInterval> | null = null;

    constructor(private bus: Bus, private ingest: Ingest, private monitor: FeedMonitor, private universe: Set<AssetId>) {
        bus.subscribe((channel, payload) => this.deliver(channel, payload));
    }

    get connections() { return this.clients.size; }

    private deliver(channel: string, payload: string) {
        const subs = this.byChannel.get(channel);
        if (!subs) return;
        const critical = channel === 'exec' || channel === 'intel';
        for (const c of subs) {
            if (c.ws.readyState !== 1) continue;
            if (!critical && c.ws.bufferedAmount > SLOW_CLIENT_BYTES) continue;
            c.ws.send(payload, (e) => { if (e) log.debug('ws send failed', { error: errMsg(e) }); });
        }
    }

    /** Only well-formed channels for assets and timeframes this server actually carries. */
    private valid(ch: string): boolean {
        if (STATIC.has(ch)) return true;
        const i = ch.indexOf(':');
        if (i < 0) return false;
        const kind = ch.slice(0, i), rest = ch.slice(i + 1);
        if (kind === 'book' || kind === 'trades') return this.universe.has(rest as AssetId);
        if (kind === 'bars') { const j = rest.lastIndexOf(':'); return j > 0 && this.universe.has(rest.slice(0, j) as AssetId) && !!tfOf(rest.slice(j + 1)); }
        return false;
    }

    private send(c: Client, msg: ServerMsg) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); }

    private subscribe(c: Client, ch: string) {
        if (c.channels.has(ch) || !this.valid(ch) || c.channels.size >= MAX_CHANNELS) return;
        c.channels.add(ch);
        let set = this.byChannel.get(ch);
        if (!set) this.byChannel.set(ch, (set = new Set()));
        set.add(c);
        if (!STATIC.has(ch)) this.ingest.demandChannel(ch, 1);
        // Current state straight away, so a panel paints without waiting for the next change.
        if (ch === 'tickers') this.send(c, { ch: 'tickers', data: this.ingest.tickers() });
        else if (ch === 'top') this.send(c, { ch: 'top', data: this.ingest.topBar() });
        else if (ch === 'feeds') this.send(c, { ch: 'feeds', data: this.monitor.all() });
        else if (ch.startsWith('book:')) {
            const assetId = ch.slice(5) as AssetId, b = this.ingest.books.get(assetId);
            if (b && Date.now() - b.ts < 3000) this.send(c, { ch: bookChannel(assetId), book: b });
        }
    }
    private unsubscribe(c: Client, ch: string) {
        if (!c.channels.delete(ch)) return;
        const set = this.byChannel.get(ch);
        set?.delete(c);
        if (set && !set.size) this.byChannel.delete(ch);
        if (!STATIC.has(ch)) this.ingest.demandChannel(ch, -1);
    }

    register(app: FastifyInstance) {
        app.get('/ws', { websocket: true }, (ws: WebSocket) => {
            const c: Client = { ws, channels: new Set(), alive: true };
            this.clients.add(c);
            ws.on('pong', () => { c.alive = true; });
            ws.on('message', (raw) => {
                c.alive = true;
                const text = raw.toString();
                if (text.length > 64_000) return;
                const m = safeJson(text) as ClientMsg | null;
                if (!m || typeof m !== 'object') return;
                try {
                    if (m.op === 'ping') this.send(c, { ch: 'pong', t: Number(m.t) || 0, serverTime: Date.now() });
                    else if ((m.op === 'subscribe' || m.op === 'unsubscribe') && Array.isArray(m.channels)) {
                        for (const ch of m.channels.slice(0, MAX_CHANNELS)) if (typeof ch === 'string') { if (m.op === 'subscribe') this.subscribe(c, ch); else this.unsubscribe(c, ch); }
                    }
                } catch (e) { log.warn('ws message handling failed', { error: errMsg(e) }); }
            });
            const drop = () => { if (!this.clients.delete(c)) return; for (const ch of [...c.channels]) this.unsubscribe(c, ch); };
            ws.on('close', drop);
            ws.on('error', (e) => { log.debug('ws client error', { error: errMsg(e) }); drop(); });
        });
        // Drop clients that stop answering pings, so their subscriptions do not keep upstream streams open.
        this.timer = setInterval(() => {
            for (const c of this.clients) {
                if (!c.alive) { c.ws.terminate(); continue; }
                c.alive = false;
                try { c.ws.ping(); } catch { /* closing */ }
            }
        }, 30_000);
        this.timer.unref?.();
    }
    stop() { if (this.timer) clearInterval(this.timer); for (const c of this.clients) c.ws.close(1001, 'server shutting down'); }
}
