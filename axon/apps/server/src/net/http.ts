// Outbound HTTP for provider REST APIs: proxy-aware, rate limited per host, and honest about 429s.
import { EnvHttpProxyAgent, fetch as ufetch, type Dispatcher } from 'undici';
import { errMsg, log } from '../log';
import type { FeedMonitor } from './feeds';

export class HttpError extends Error { constructor(readonly status: number, readonly host: string, message: string) { super(message); this.name = 'HttpError'; } }
export class RateLimitedError extends Error { constructor(readonly host: string, readonly until: number, message: string) { super(message); this.name = 'RateLimitedError'; } }

interface Bucket { tokens: number; last: number; blockedUntil: number; strikes: number }
export interface HttpOptions { timeoutMs?: number; method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string>; /** Feed to mark RATE_LIMITED on a 429. */ feed?: string; as?: 'json' | 'text' }

// EnvHttpProxyAgent reads HTTPS_PROXY / NO_PROXY itself. TLS trust comes from NODE_EXTRA_CA_CERTS.
const dispatcher: Dispatcher = new EnvHttpProxyAgent();

export class HttpClient {
    private buckets = new Map<string, Bucket>();
    /** `ratePerSec` tokens per second per host, burst of `burst`. */
    constructor(private monitor: FeedMonitor | null = null, private ratePerSec = 10, private burst = 20, private now: () => number = Date.now) {}

    private bucket(host: string): Bucket {
        let b = this.buckets.get(host);
        if (!b) { b = { tokens: this.burst, last: this.now(), blockedUntil: 0, strikes: 0 }; this.buckets.set(host, b); }
        const t = this.now();
        b.tokens = Math.min(this.burst, b.tokens + ((t - b.last) / 1000) * this.ratePerSec); b.last = t;
        return b;
    }
    blockedUntil(host: string) { return this.buckets.get(host)?.blockedUntil ?? 0; }

    async request<T = unknown>(url: string, opts: HttpOptions = {}): Promise<T> {
        const host = new URL(url).host, b = this.bucket(host);
        if (b.blockedUntil > this.now()) throw new RateLimitedError(host, b.blockedUntil, `${host} is rate limited for another ${Math.ceil((b.blockedUntil - this.now()) / 1000)}s`);
        if (b.tokens < 1) {
            const waitMs = ((1 - b.tokens) / this.ratePerSec) * 1000;
            if (waitMs > 5000) throw new RateLimitedError(host, this.now() + waitMs, `local rate limit for ${host}`);
            await new Promise((r) => setTimeout(r, waitMs));
            this.bucket(host);
        }
        b.tokens -= 1;
        let res: Awaited<ReturnType<typeof ufetch>>;
        try {
            res = await ufetch(url, {
                method: opts.method ?? 'GET', dispatcher, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
                headers: { accept: 'application/json', 'user-agent': 'axon-terminal/0.1', ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers },
                body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
            });
        } catch (e) {
            const cause = (e as { cause?: unknown }).cause;
            throw new HttpError(0, host, `${host}: ${errMsg(cause ?? e)}`);
        }
        if (res.status === 429 || res.status === 418) {
            const ra = Number(res.headers.get('retry-after'));
            b.strikes++;
            // Server's Retry-After when given, else exponential backoff: 2s, 4s, 8s … capped at 5 min.
            const waitMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(300_000, 1000 * 2 ** b.strikes);
            b.blockedUntil = this.now() + waitMs;
            await res.body?.cancel().catch(() => {});
            if (opts.feed) this.monitor?.set(opts.feed, 'RATE_LIMITED', `HTTP ${res.status}; retry in ${Math.ceil(waitMs / 1000)}s`);
            log.throttled('warn', `429:${host}`, 30_000, 'provider rate limit', { host, status: res.status, retryInMs: waitMs });
            throw new RateLimitedError(host, b.blockedUntil, `${host} answered ${res.status}`);
        }
        if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new HttpError(res.status, host, `${host} answered ${res.status}`); }
        b.strikes = 0;
        return (opts.as === 'text' ? await res.text() : await res.json()) as T;
    }
    json<T = unknown>(url: string, opts: HttpOptions = {}) { return this.request<T>(url, opts); }
    text(url: string, opts: HttpOptions = {}) { return this.request<string>(url, { ...opts, as: 'text', headers: { accept: '*/*', ...opts.headers } }); }
}

export interface Provider<T> { name: string; run: () => Promise<T> }
/** Tries each provider in order; a failed or rate-limited one hands over to the next. */
export async function withFallback<T>(providers: Provider<T>[], accept: (v: T) => boolean = () => true): Promise<{ value: T; source: string; errors: string[] }> {
    const errors: string[] = [];
    for (const p of providers) {
        try {
            const value = await p.run();
            if (accept(value)) return { value, source: p.name, errors };
            errors.push(`${p.name}: empty result`);
        } catch (e) { errors.push(`${p.name}: ${errMsg(e)}`); }
    }
    throw new Error(`All providers failed (${errors.join(' | ')})`);
}

export interface PollOptions {
    feed: string; venue: string; intervalMs: number;
    /** Non-critical feeds double their interval after a rate limit so they stop competing for quota. */
    critical?: boolean; maxIntervalMs?: number; initialDelayMs?: number;
}
/** Runs `fn` on an interval with backoff, reporting LIVE / RATE_LIMITED / DISCONNECTED to the monitor. Returns stop(). */
export function poll(monitor: FeedMonitor, o: PollOptions, fn: () => Promise<void>): () => void {
    let stopped = false, fails = 0, slow = 1, timer: ReturnType<typeof setTimeout> | null = null;
    monitor.register(o.feed, o.venue, null);
    const max = o.maxIntervalMs ?? Math.max(o.intervalMs * 16, 300_000);
    const run = async () => {
        if (stopped) return;
        let delay = o.intervalMs * slow;
        try {
            await fn();
            fails = 0;
            if (slow > 1) slow = Math.max(1, slow / 2);
            monitor.set(o.feed, 'LIVE'); monitor.touch(o.feed);
        } catch (e) {
            fails++;
            if (e instanceof RateLimitedError) {
                if (!o.critical) slow = Math.min(8, slow * 2);
                monitor.set(o.feed, 'RATE_LIMITED', errMsg(e), fails);
                delay = Math.max(o.intervalMs * slow, e.until - Date.now() + 250);
            } else {
                monitor.set(o.feed, 'DISCONNECTED', errMsg(e), fails);
                delay = Math.min(max, o.intervalMs * 2 ** Math.min(fails, 6));
                log.throttled('warn', `poll:${o.feed}`, 10 * 60_000, 'provider poll failed', { feed: o.feed, error: errMsg(e), attempts: fails, retryInMs: delay });
            }
        }
        if (!stopped) { timer = setTimeout(run, Math.min(max, delay)); timer.unref?.(); }
    };
    timer = setTimeout(run, o.initialDelayMs ?? 0); timer.unref?.();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
}
