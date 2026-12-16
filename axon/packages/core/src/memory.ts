// Shared agent memory. Records carry an embedding so agents can recall similar past situations.
// The embedding here is a local feature-hashing vector (no external model needed); the store interface
// lets the server swap in pgvector, and a hosted embedding model could replace `embed` behind `Embedder`.
import type { AssetId } from './symbols';

export const EMBEDDING_DIM = 256;
export type ObservationType = 'market_event' | 'agent_observation' | 'hypothesis' | 'post_trade' | 'sentiment' | 'risk_event';

export interface MemoryRecord {
    id: string; timestamp: number; asset_pair: AssetId | null; agent_id: string; observation_type: ObservationType;
    content: string; embedding: number[]; metadata_json: Record<string, unknown>;
    /** −1..1 once the outcome is known (e.g. the trade a hypothesis led to); null until then. */
    outcome_score: number | null;
}
export type NewMemory = Omit<MemoryRecord, 'embedding'> & { embedding?: number[] };

export interface MemoryQuery { text: string; assetPair?: AssetId | null; agentId?: string; observationType?: ObservationType; limit?: number }
export interface MemoryStore {
    readonly kind: string;
    /** True when records survive a restart. */
    readonly durable: boolean;
    put(r: NewMemory): Promise<void>;
    search(q: MemoryQuery): Promise<(MemoryRecord & { similarity: number })[]>;
    recent(limit: number, filter?: Omit<MemoryQuery, 'text' | 'limit'>): Promise<MemoryRecord[]>;
    setOutcome(id: string, outcome: number): Promise<void>;
    count(): Promise<number>;
}

export type Embedder = (text: string) => number[];

function fnv1a(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
}

/** Signed feature hashing over words and word bigrams, L2-normalised. Deterministic. */
export const embed: Embedder = (text) => {
    const v = new Array<number>(EMBEDDING_DIM).fill(0);
    const words = text.toLowerCase().replace(/[^a-z0-9.%+\- ]+/g, ' ').split(/\s+/).filter(Boolean);
    const feats = [...words, ...words.slice(1).map((w, i) => `${words[i]}_${w}`)];
    for (const f of feats) { const h = fnv1a(f); v[h % EMBEDDING_DIM] += (h >>> 31) & 1 ? -1 : 1; }
    const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
    return norm ? v.map((x) => x / norm) : v;
};

export function cosine(a: number[], b: number[]): number {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const matches = (r: MemoryRecord, f?: Omit<MemoryQuery, 'text' | 'limit'>) =>
    (!f?.assetPair || r.asset_pair === f.assetPair) && (!f?.agentId || r.agent_id === f.agentId) && (!f?.observationType || r.observation_type === f.observationType);

/** Volatile store for tests and for running without a database. The UI flags it as non-durable. */
export class InMemoryStore implements MemoryStore {
    readonly kind = 'in-memory'; readonly durable = false;
    private rows: MemoryRecord[] = [];
    constructor(private embedder: Embedder = embed, private cap = 5000) {}
    async put(r: NewMemory) { this.rows.push({ ...r, embedding: r.embedding ?? this.embedder(r.content) }); if (this.rows.length > this.cap) this.rows.shift(); }
    async search(q: MemoryQuery) {
        const e = this.embedder(q.text);
        return this.rows.filter((r) => matches(r, q)).map((r) => ({ ...r, similarity: cosine(e, r.embedding) })).sort((a, b) => b.similarity - a.similarity).slice(0, q.limit ?? 10);
    }
    async recent(limit: number, f?: Omit<MemoryQuery, 'text' | 'limit'>) { return this.rows.filter((r) => matches(r, f)).slice(-limit).reverse(); }
    async setOutcome(id: string, outcome: number) { const r = this.rows.find((x) => x.id === id); if (r) r.outcome_score = outcome; }
    async count() { return this.rows.length; }
}
