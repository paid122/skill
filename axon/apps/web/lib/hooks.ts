'use client';
import { useEffect, useRef, useState } from 'react';
import type { FeedState, FeedStatus } from '@axon/core';
import { useStore } from './store';

/** Re-renders the caller every `ms`. Use only in small leaf components. */
export function useNow(ms = 1000) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
    return now;
}
/** Server clock estimate from the gateway's ping/pong. */
export const serverNow = () => Date.now() + (useStore.getState().connInfo.clockSkewMs ?? 0);

const RANK: Record<FeedState, number> = { LIVE: 0, CONNECTING: 1, STALE_FEED: 2, RATE_LIMITED: 3, RECONNECTING: 4, DISCONNECTED: 5 };
/** Feeds whose name contains any of the patterns. */
export const matchFeeds = (feeds: FeedStatus[], patterns: string[]) => feeds.filter((f) => patterns.some((p) => f.feed.includes(p)));
export const worstFeed = (feeds: FeedStatus[]) => feeds.reduce<FeedStatus | null>((w, f) => (!w || RANK[f.state] > RANK[w.state] ? f : w), null);

export function useLatest<T>(v: T) { const r = useRef(v); useEffect(() => { r.current = v; }); return r; }
