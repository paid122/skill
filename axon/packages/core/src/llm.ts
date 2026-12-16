// The optional language-model layer. Core stays provider-agnostic: the server supplies an LlmClient.
// Whatever a model returns is parsed against a zod schema here. A response that fails the schema is
// never used: the caller gets the last answer that did validate (marked as a fallback), or nothing.
import type { ZodType } from 'zod';

export interface LlmClient {
    readonly model: string;
    /** Returns the model's raw answer, expected to be JSON (string or already-parsed object). May throw. */
    complete(req: { system: string; user: string; schema: ZodType<unknown>; maxTokens?: number }): Promise<unknown>;
}

export type LlmOutcome<T> =
    | { ok: true; value: T; source: 'LLM' }
    | { ok: false; value: T | null; source: 'FALLBACK_LAST_VALID' | 'NONE'; error: string };

/** Extracts and validates a JSON answer. Throws with a readable reason when it does not fit the schema. */
export function parseStructured<T>(raw: unknown, schema: ZodType<T>): T {
    let obj = raw;
    if (typeof raw === 'string') {
        const s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        try { obj = JSON.parse(s); } catch { throw new Error('response is not valid JSON'); }
    }
    const r = schema.safeParse(obj);
    if (!r.success) throw new Error(`response failed schema: ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`);
    return r.data;
}

/** Remembers the last schema-valid answer per key so a malformed reply can fall back to it. */
export class LlmGuard {
    private lastValid = new Map<string, { value: unknown; ts: number }>();
    constructor(private client: LlmClient, private onError?: (key: string, error: string) => void, private maxAgeMs = 30 * 60e3) {}
    get model() { return this.client.model; }

    async ask<T>(key: string, system: string, user: string, schema: ZodType<T>, now = Date.now()): Promise<LlmOutcome<T>> {
        try {
            const value = parseStructured(await this.client.complete({ system, user, schema }), schema);
            this.lastValid.set(key, { value, ts: now });
            return { ok: true, value, source: 'LLM' };
        } catch (e) {
            const error = e instanceof Error ? e.message : String(e);
            this.onError?.(key, error);
            const prev = this.lastValid.get(key);
            if (prev && now - prev.ts <= this.maxAgeMs) return { ok: false, value: prev.value as T, source: 'FALLBACK_LAST_VALID', error };
            return { ok: false, value: null, source: 'NONE', error };
        }
    }
}
