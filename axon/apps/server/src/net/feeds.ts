// Feed health registry. Every provider connection reports here; the terminal shows exactly this.
// A LIVE streaming feed with no message for `staleAfterMs` (default 3000 ms) becomes STALE_FEED and
// returns to LIVE on the next message. Nothing here ever invents data to cover a gap.
import { STALE_AFTER_MS, type FeedState, type FeedStatus } from '@axon/core';

interface Entry extends FeedStatus { staleAfterMs: number | null }

export class FeedMonitor {
    private feeds = new Map<string, Entry>();
    private timer: ReturnType<typeof setInterval> | null = null;
    private dirty = false;
    private lastPublish = 0;
    constructor(private onChange: (all: FeedStatus[]) => void, private onTransition?: (s: FeedStatus, prev: FeedState) => void) {}

    start() { if (!this.timer) { this.timer = setInterval(() => this.tick(), 500); this.timer.unref?.(); } }
    stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

    /** `staleAfterMs: null` is for feeds that are legitimately quiet (polled data, liquidations). */
    register(feed: string, venue: string, staleAfterMs: number | null = STALE_AFTER_MS, state: FeedState = 'CONNECTING') {
        if (this.feeds.has(feed)) return;
        this.feeds.set(feed, { feed, venue, state, lastMsgTs: null, since: Date.now(), staleAfterMs });
        this.dirty = true;
    }
    setStaleAfter(feed: string, ms: number | null) { const f = this.feeds.get(feed); if (f) f.staleAfterMs = ms; }

    /** A message arrived. */
    touch(feed: string, ts = Date.now()) {
        const f = this.feeds.get(feed);
        if (!f) return;
        f.lastMsgTs = ts;
        if (f.state === 'STALE_FEED' || f.state === 'CONNECTING') this.transition(f, 'LIVE');
    }

    set(feed: string, state: FeedState, detail?: string, attempts?: number) {
        const f = this.feeds.get(feed);
        if (!f) return;
        if (f.state === state && f.detail === detail && f.attempts === attempts) return;
        f.detail = detail; f.attempts = attempts;
        if (f.state !== state) this.transition(f, state); else this.dirty = true;
    }

    get(feed: string): FeedStatus | null { const f = this.feeds.get(feed); return f ? this.view(f) : null; }
    isLive(feed: string) { return this.feeds.get(feed)?.state === 'LIVE'; }
    all(): FeedStatus[] { return [...this.feeds.values()].map((f) => this.view(f)); }

    private view({ staleAfterMs: _s, ...rest }: Entry): FeedStatus { return rest; }
    private transition(f: Entry, state: FeedState) {
        const prev = f.state;
        f.state = state; f.since = Date.now(); this.dirty = true;
        if (state === 'LIVE') { f.detail = undefined; f.attempts = undefined; }
        this.onTransition?.(this.view(f), prev);
    }

    tick(now = Date.now()) {
        let anyStale = false;
        for (const f of this.feeds.values()) {
            if (f.state === 'LIVE' && f.staleAfterMs !== null && f.lastMsgTs !== null && now - f.lastMsgTs > f.staleAfterMs) {
                f.detail = `no data for ${now - f.lastMsgTs} ms`;
                this.transition(f, 'STALE_FEED');
            }
            if (f.state === 'STALE_FEED') anyStale = true;
        }
        // Republish every second while something is stale so clients stay in step.
        if (this.dirty || (anyStale && now - this.lastPublish >= 1000)) {
            this.dirty = false; this.lastPublish = now;
            this.onChange(this.all());
        }
    }
}
