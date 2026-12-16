// Structured JSON logging (one object per line). Repeated messages are rate-limited per key.
type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min = ORDER[(process.env.AXON_LOG_LEVEL as Level) ?? 'info'] ?? 20;
const lastByKey = new Map<string, number>();

function emit(level: Level, msg: string, data?: Record<string, unknown>) {
    if (ORDER[level] < min) return;
    const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
    (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
}

export const log = {
    debug: (msg: string, data?: Record<string, unknown>) => emit('debug', msg, data),
    info: (msg: string, data?: Record<string, unknown>) => emit('info', msg, data),
    warn: (msg: string, data?: Record<string, unknown>) => emit('warn', msg, data),
    error: (msg: string, data?: Record<string, unknown>) => emit('error', msg, data),
    /** Logs at most once per `everyMs` for the same key, so a dead venue cannot flood the log. */
    throttled(level: Level, key: string, everyMs: number, msg: string, data?: Record<string, unknown>) {
        const now = Date.now(), last = lastByKey.get(key) ?? 0;
        if (now - last < everyMs) return;
        lastByKey.set(key, now);
        emit(level, msg, data);
    },
};
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
