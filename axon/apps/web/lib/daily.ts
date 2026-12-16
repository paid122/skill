// Daily bars for many instruments, fetched one at a time so a polled provider is not hammered.
// Shared by the scanner, the briefing and the correlation grid. Cached for 15 minutes per instrument.
import { display, type AssetId, type Bar } from '@axon/core';
import { api, errText } from './api';

const TTL = 15 * 60_000, GAP_MS = 350, LIMIT = 400;
const cache = new Map<AssetId, { at: number; bars: Bar[]; source: string }>();
const errors = new Map<AssetId, string>();
let chain: Promise<unknown> = Promise.resolve();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fresh = (id: AssetId) => { const c = cache.get(id); return c && Date.now() - c.at < TTL ? c : null; };

export interface DailySet { bars: Map<AssetId, Bar[]>; failed: string[]; at: number }

export const dailyCached = (id: AssetId): Bar[] | null => fresh(id)?.bars ?? null;

/** Loads what is missing, in order, behind any load already running. */
export function loadDaily(ids: AssetId[], progress?: (done: number, total: number) => void, force = false): Promise<DailySet> {
    const run = async (): Promise<DailySet> => {
        let done = 0;
        for (const id of ids) {
            if (force || !fresh(id)) {
                try { const h = await api.history(id, '1D', LIMIT); cache.set(id, { at: Date.now(), bars: h.bars, source: h.source }); errors.delete(id); }
                catch (e) { errors.set(id, errText(e)); }
                await sleep(GAP_MS);
            }
            progress?.(++done, ids.length);
        }
        const bars = new Map<AssetId, Bar[]>(), failed: string[] = [];
        let at = Date.now();
        for (const id of ids) {
            const c = cache.get(id);
            if (c) { bars.set(id, c.bars); at = Math.min(at, c.at); } else failed.push(`${display(id)}: ${errors.get(id) ?? 'no history'}`);
        }
        return { bars, failed, at };
    };
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
}
