// Chart drawings: saved per asset+timeframe in localStorage and synced to the server profile.
// Each key carries its own updatedAt; when local and server disagree, the newer side wins.
import type { Drawing } from '@/chart/AxonChart';
import { api } from './api';

interface Entry { items: Drawing[]; updatedAt: number }
type Book = Record<string, Entry>;
export type SyncState = 'local-only' | 'syncing' | 'synced' | 'server-unreachable';

const LS_KEY = 'axon:drawings', LS_PROFILE = 'axon:profile';
let book: Book | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let state: SyncState = 'local-only';
const listeners = new Set<() => void>();

const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && Array.isArray((v as Entry).items) && typeof (v as Entry).updatedAt === 'number'
    && (v as Entry).items.every((d) => d && typeof d.id === 'string' && typeof d.kind === 'string' && Array.isArray(d.pts) && d.pts.every((p) => p && Number.isFinite(p.t) && Number.isFinite(p.p)));
function parseBook(raw: unknown): Book {
    const out: Book = {};
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isEntry(v)) out[k] = v;
    return out;
}
function local(): Book {
    if (book) return book;
    try { book = parseBook(JSON.parse(localStorage.getItem(LS_KEY) ?? '{}')); } catch { book = {}; }
    return book;
}
function persist() { try { localStorage.setItem(LS_KEY, JSON.stringify(local())); } catch { /* storage full or blocked: drawings stay in memory */ } }
function setState(s: SyncState) { if (s !== state) { state = s; for (const l of listeners) l(); } }

export function profileId(): string {
    try {
        let id = localStorage.getItem(LS_PROFILE);
        if (!id) { id = crypto.randomUUID(); localStorage.setItem(LS_PROFILE, id); }
        return id;
    } catch { return '00000000-0000-4000-8000-000000000000'; }
}
export const drawingKey = (asset: string, tf: string) => `${asset}|${tf}`;
export const loadDrawings = (key: string): Drawing[] => local()[key]?.items ?? [];
export const syncState = () => state;
export function onSync(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

async function push() {
    setState('syncing');
    try { await api.putDrawings(profileId(), local()); setState('synced'); }
    catch { setState('server-unreachable'); }
}
export function saveDrawings(key: string, items: Drawing[]) {
    local()[key] = { items, updatedAt: Date.now() };
    persist();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void push(); }, 1200);
}

/** Pulls the server copy and merges. Returns true when any local key was replaced by a newer server one. */
export async function pullDrawings(): Promise<boolean> {
    setState('syncing');
    let remote: Book;
    try { remote = parseBook((await api.getDrawings(profileId())).drawings); }
    catch { setState('server-unreachable'); return false; }
    const mine = local();
    let changed = false, ahead = false;
    for (const [k, r] of Object.entries(remote)) if (!mine[k] || r.updatedAt > mine[k].updatedAt) { mine[k] = r; changed = true; }
    for (const [k, m] of Object.entries(mine)) if (!remote[k] || m.updatedAt > remote[k].updatedAt) ahead = true;
    if (changed) { persist(); for (const l of listeners) l(); }
    if (ahead) await push(); else setState('synced');
    return changed;
}
