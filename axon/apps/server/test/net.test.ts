// Network resilience against real local servers: stale-feed detection, socket reconnect and heartbeat
// timeout, HTTP 429 backoff and provider fallback.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import type { FeedState, FeedStatus } from '@axon/core';
import { FeedMonitor } from '../src/net/feeds';
import { HttpClient, HttpError, RateLimitedError, poll, withFallback } from '../src/net/http';
import { ResilientSocket } from '../src/net/socket';

const until = async (cond: () => boolean, ms = 4000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('condition not met in time'); await new Promise((r) => setTimeout(r, 10)); } };

describe('FeedMonitor', () => {
    afterEach(() => vi.useRealTimers());
    it('flags STALE_FEED after 3000 ms of silence, republishes while stale, and recovers on the next message', () => {
        vi.useFakeTimers(); vi.setSystemTime(1_000_000);
        const published: FeedStatus[][] = [], transitions: [string, FeedState, FeedState][] = [];
        const m = new FeedMonitor((all) => published.push(all), (s, prev) => transitions.push([s.feed, prev, s.state]));
        m.register('binance:trades', 'binance');
        m.start();
        m.touch('binance:trades');
        expect(m.get('binance:trades')?.state).toBe('LIVE');

        vi.advanceTimersByTime(2900);
        expect(m.get('binance:trades')?.state).toBe('LIVE');
        vi.advanceTimersByTime(700);
        const stale = m.get('binance:trades')!;
        expect(stale.state).toBe('STALE_FEED');
        expect(stale.lastMsgTs).toBe(1_000_000);
        expect(stale.detail).toMatch(/no data for 3\d\d\d ms/);

        const before = published.length;
        vi.advanceTimersByTime(3000);
        expect(published.length - before).toBeGreaterThanOrEqual(2);
        expect(published.at(-1)![0].state).toBe('STALE_FEED');

        m.touch('binance:trades');
        expect(m.get('binance:trades')).toMatchObject({ state: 'LIVE', detail: undefined });
        expect(transitions).toEqual([['binance:trades', 'CONNECTING', 'LIVE'], ['binance:trades', 'LIVE', 'STALE_FEED'], ['binance:trades', 'STALE_FEED', 'LIVE']]);
        m.stop();
    });
    it('never marks a quiet-by-design feed stale, and does not un-stale on a state it was not in', () => {
        vi.useFakeTimers(); vi.setSystemTime(5_000_000);
        const m = new FeedMonitor(() => {});
        m.register('coingecko:global', 'coingecko', null);
        m.touch('coingecko:global');
        m.tick(5_000_000 + 60_000);
        expect(m.get('coingecko:global')?.state).toBe('LIVE');
        m.set('coingecko:global', 'RATE_LIMITED', 'HTTP 429');
        m.touch('coingecko:global');
        expect(m.get('coingecko:global')?.state).toBe('RATE_LIMITED');
    });
});

describe('ResilientSocket', () => {
    let wss: WebSocketServer | null = null, sock: ResilientSocket | null = null;
    afterEach(async () => { sock?.stop(); sock = null; await new Promise<void>((r) => (wss ? wss.close(() => r()) : r())); wss = null; });
    const listen = () => new Promise<number>((resolve) => { wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }, () => resolve((wss!.address() as AddressInfo).port)); });

    it('reconnects with backoff after the server drops it, resubscribes, and reports RECONNECTING then LIVE', async () => {
        const port = await listen();
        const subs: string[] = [], states: FeedState[] = [], got: string[] = [];
        let conns = 0;
        wss!.on('connection', (ws) => {
            const n = ++conns;
            ws.on('message', (m) => { subs.push(m.toString()); ws.send(JSON.stringify({ hello: n })); if (n === 1) setTimeout(() => ws.terminate(), 20); });
        });
        const monitor = new FeedMonitor(() => {}, (s) => states.push(s.state));
        sock = new ResilientSocket({ feed: 't:feed', venue: 't', url: `ws://127.0.0.1:${port}`, monitor, onOpen: (send) => send({ op: 'subscribe', args: ['trades'] }), onMessage: (t) => got.push(t), backoff: { baseMs: 20, maxMs: 100 } }).start();
        await until(() => got.length >= 2);
        expect(sock.connects).toBe(2);
        expect(subs).toEqual(['{"op":"subscribe","args":["trades"]}', '{"op":"subscribe","args":["trades"]}']);
        expect(got.map((g) => JSON.parse(g).hello)).toEqual([1, 2]);
        expect(states).toEqual(['LIVE', 'RECONNECTING', 'LIVE']);
        expect(monitor.get('t:feed')).toMatchObject({ state: 'LIVE', attempts: undefined });
    });

    it('forces a reconnect when the connection stays open but goes silent (heartbeat timeout)', async () => {
        const port = await listen();
        let conns = 0;
        wss!.on('connection', () => { conns++; /* accept and say nothing */ });
        const reasons: (string | undefined)[] = [];
        const monitor = new FeedMonitor(() => {}, (s) => { if (s.state === 'RECONNECTING') reasons.push(s.detail); });
        sock = new ResilientSocket({ feed: 't:silent', venue: 't', url: `ws://127.0.0.1:${port}`, monitor, onOpen: () => {}, onMessage: () => {}, heartbeatTimeoutMs: 200, backoff: { baseMs: 20, maxMs: 50 } }).start();
        await until(() => conns >= 2);
        expect(reasons[0]).toMatch(/no heartbeat for \d+ ms/);
    });

    it('stays up when the server answers ping frames, and keeps retrying a dead address without throwing', async () => {
        const port = await listen();
        let conns = 0;
        wss!.on('connection', () => { conns++; });
        const monitor = new FeedMonitor(() => {});
        sock = new ResilientSocket({ feed: 't:ping', venue: 't', url: `ws://127.0.0.1:${port}`, monitor, onOpen: () => {}, onMessage: () => {}, heartbeatTimeoutMs: 200, ping: { everyMs: 50, payload: 'frame' }, staleAfterMs: null }).start();
        await new Promise((r) => setTimeout(r, 700));
        expect(conns).toBe(1);
        expect(monitor.get('t:ping')?.state).toBe('LIVE');
        sock.stop();

        const m2 = new FeedMonitor(() => {});
        const dead = new ResilientSocket({ feed: 't:dead', venue: 't', url: 'ws://127.0.0.1:9', monitor: m2, onOpen: () => {}, onMessage: () => {}, backoff: { baseMs: 10, maxMs: 30 } }).start();
        await until(() => (m2.get('t:dead')?.attempts ?? 0) >= 3);
        expect(m2.get('t:dead')?.state).toBe('DISCONNECTED');
        expect(dead.send('x')).toBe(false);
        dead.stop();
    });
});

describe('HttpClient', () => {
    let server: Server | null = null;
    afterEach(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = null; });
    const serve = (handler: (path: string, n: number) => { status: number; headers?: Record<string, string>; body?: string }) => new Promise<{ base: string; hits: () => number }>((resolve) => {
        let n = 0;
        server = createServer((req, res) => { const r = handler(req.url ?? '', ++n); res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers }); res.end(r.body ?? '{}'); });
        server.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits: () => n }));
    });

    it('honours Retry-After on a 429: marks the feed RATE_LIMITED, stops calling, then recovers', async () => {
        const { base, hits } = await serve((_p, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '7' } } : { status: 200, body: '{"ok":true}' }));
        let now = 1_000_000;
        const monitor = new FeedMonitor(() => {});
        monitor.register('x:rest', 'x', null, 'LIVE');
        const http = new HttpClient(monitor, 100, 100, () => now);
        await expect(http.json(`${base}/a`, { feed: 'x:rest' })).rejects.toBeInstanceOf(RateLimitedError);
        expect(monitor.get('x:rest')).toMatchObject({ state: 'RATE_LIMITED', detail: 'HTTP 429; retry in 7s' });
        expect(http.blockedUntil(new URL(base).host)).toBe(1_007_000);
        // While blocked, requests fail fast without touching the provider.
        await expect(http.json(`${base}/a`)).rejects.toBeInstanceOf(RateLimitedError);
        expect(hits()).toBe(1);
        now += 7001;
        await expect(http.json(`${base}/a`)).resolves.toEqual({ ok: true });
        expect(hits()).toBe(2);
    });

    it('backs off exponentially when a 429/418 carries no Retry-After', async () => {
        const { base } = await serve((_p, n) => ({ status: n === 1 ? 429 : 418 }));
        let now = 0;
        const http = new HttpClient(null, 100, 100, () => now), host = new URL(base).host;
        await expect(http.json(base)).rejects.toBeInstanceOf(RateLimitedError);
        expect(http.blockedUntil(host)).toBe(2000);
        now = 2001;
        await expect(http.json(base)).rejects.toBeInstanceOf(RateLimitedError);
        expect(http.blockedUntil(host)).toBe(2001 + 4000);
    });

    it('fails over to the backup provider on a rate limit or an outage, and reports who answered', async () => {
        const { base } = await serve((p) => (p === '/limited' ? { status: 429 } : { status: 503 }));
        // The backup venue is a different host, so the primary's rate-limit block does not apply to it.
        const backup = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('[1,2,3]'); });
        const backupBase = await new Promise<string>((r) => backup.listen(0, '127.0.0.1', () => r(`http://localhost:${(backup.address() as AddressInfo).port}`)));
        try {
            const http = new HttpClient(null, 100, 100), down = new HttpClient(null, 100, 100);
            const r = await withFallback<number[]>([
                { name: 'primary', run: () => http.json(`${base}/limited`) },
                { name: 'second', run: () => down.json(`${base}/down`) },
                { name: 'empty', run: async () => [] },
                { name: 'backup', run: () => http.json(`${backupBase}/candles`) },
            ], (v) => v.length > 0);
            expect(r.value).toEqual([1, 2, 3]);
            expect(r.source).toBe('backup');
            expect(r.errors).toEqual([expect.stringMatching(/^primary: .* answered 429$/), expect.stringMatching(/^second: .* answered 503$/), 'empty: empty result']);
            await expect(down.json(`${base}/down`)).rejects.toBeInstanceOf(HttpError);
            await expect(withFallback([{ name: 'a', run: async () => { throw new Error('boom'); } }])).rejects.toThrow(/All providers failed \(a: boom\)/);
        } finally { await new Promise<void>((r) => backup.close(() => r())); }
    });

    it('times out a hung request and reports an unreachable host as an HttpError, never an unhandled rejection', async () => {
        server = createServer(() => { /* never answers */ });
        const port = await new Promise<number>((r) => server!.listen(0, '127.0.0.1', () => r((server!.address() as AddressInfo).port)));
        const http = new HttpClient(null, 100, 100);
        await expect(http.json(`http://127.0.0.1:${port}/hang`, { timeoutMs: 150 })).rejects.toBeInstanceOf(HttpError);
        server.closeAllConnections();
        await expect(http.json('http://127.0.0.1:9/nothing', { timeoutMs: 500 })).rejects.toBeInstanceOf(HttpError);
    });

    it('poll() degrades a non-critical feed after a 429 and reports its state', async () => {
        const { base, hits } = await serve((_p, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '1' } } : { status: 200 }));
        const monitor = new FeedMonitor(() => {});
        const http = new HttpClient(monitor, 100, 100);
        const stop = poll(monitor, { feed: 'x:poll', venue: 'x', intervalMs: 30 }, async () => { await http.json(base, { feed: 'x:poll' }); });
        await until(() => monitor.get('x:poll')?.state === 'RATE_LIMITED');
        await new Promise((r) => setTimeout(r, 300));
        // Still inside the provider's Retry-After window: no further calls were made.
        expect(hits()).toBe(1);
        await until(() => monitor.get('x:poll')?.state === 'LIVE', 3000);
        stop();
    });
});
