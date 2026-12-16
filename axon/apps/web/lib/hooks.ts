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

const bestFeed = (feeds: FeedStatus[]) => feeds.reduce<FeedStatus | null>((w, f) => (!w || RANK[f.state] < RANK[w.state] ? f : w), null);
/**
 * The feed that decides a panel's badge. Each pattern is one kind of data the panel needs; venues that
 * serve the same kind are redundant, so a kind is as healthy as its healthiest venue, and the panel is as
 * healthy as its least healthy kind. (One venue being down must not flag a panel another venue still feeds.)
 */
export function panelFeed(feeds: FeedStatus[], patterns: string[]): FeedStatus | null {
    const perKind = patterns.map((p) => bestFeed(matchFeeds(feeds, [p]))).filter((f): f is FeedStatus => f !== null);
    return worstFeed(perKind);
}

export function useLatest<T>(v: T) { const r = useRef(v); useEffect(() => { r.current = v; }); return r; }
