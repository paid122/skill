// Message bus between ingestion and the WebSocket gateway. Redis Pub/Sub when REDIS_URL is set and
// reachable (so several gateway processes can fan out one ingestion stream), otherwise in-process.
import { Redis } from 'ioredis';
import type { ServerMsg } from '@axon/core';
import { errMsg, log } from './log';

export type BusHandler = (channel: string, payload: string) => void;
export interface Bus {
    readonly kind: 'redis' | 'in-process';
    /** `msg.ch` is the channel. The payload is serialised once and delivered verbatim to subscribers. */
    publish(msg: ServerMsg): void;
    subscribe(handler: BusHandler): void;
    close(): Promise<void>;
}

export class InProcessBus implements Bus {
    readonly kind = 'in-process' as const;
    private handlers: BusHandler[] = [];
    publish(msg: ServerMsg) { const s = JSON.stringify(msg); for (const h of this.handlers) h(msg.ch, s); }
    subscribe(h: BusHandler) { this.handlers.push(h); }
    async close() { this.handlers = []; }
}

// Instances that share a Redis but each run their own ingestion must use different prefixes, or every
// client would receive both instances' frames.
const PREFIX = process.env.AXON_REDIS_PREFIX || 'axon:';
export class RedisBus implements Bus {
    readonly kind = 'redis' as const;
    private handlers: BusHandler[] = [];
    private healthy = true;
    constructor(private pub: Redis, private sub: Redis) {
        sub.on('pmessage', (_p: string, channel: string, payload: string) => { const ch = channel.slice(PREFIX.length); for (const h of this.handlers) h(ch, payload); });
        for (const c of [pub, sub]) {
            c.on('error', (e: Error) => { if (this.healthy) log.error('redis error; delivering in-process until it recovers', { error: errMsg(e) }); this.healthy = false; });
            c.on('ready', () => { if (!this.healthy) log.info('redis recovered'); this.healthy = true; });
        }
    }
    publish(msg: ServerMsg) {
        const s = JSON.stringify(msg);
        // If Redis drops, keep the terminal fed directly rather than going dark.
        if (!this.healthy || this.pub.status !== 'ready' || this.sub.status !== 'ready') { for (const h of this.handlers) h(msg.ch, s); return; }
        this.pub.publish(PREFIX + msg.ch, s).catch(() => { for (const h of this.handlers) h(msg.ch, s); });
    }
    subscribe(h: BusHandler) { this.handlers.push(h); }
    async close() { this.pub.disconnect(); this.sub.disconnect(); }
}

export async function createBus(redisUrl: string | null): Promise<Bus> {
    if (!redisUrl) return new InProcessBus();
    const opts = { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: (n: number) => Math.min(10_000, 200 * 2 ** Math.min(n, 6)) };
    const pub = new Redis(redisUrl, opts), sub = new Redis(redisUrl, opts);
    const quiet = () => {};
    pub.on('error', quiet); sub.on('error', quiet);
    try {
        await Promise.all([pub.connect(), sub.connect()]);
        await sub.psubscribe(PREFIX + '*');
        pub.off('error', quiet); sub.off('error', quiet);
        log.info('bus: redis pub/sub connected');
        return new RedisBus(pub, sub);
    } catch (e) {
        log.warn('bus: redis unavailable, using in-process bus', { error: errMsg(e) });
        pub.disconnect(); sub.disconnect();
        return new InProcessBus();
    }
}
