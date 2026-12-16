// Applies SQL migrations, then the extension-dependent objects (pgvector, TimescaleDB) when available.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { EMBEDDING_DIM } from '@axon/core';
import { errMsg, log } from '../log';

export interface DbCapabilities { vector: boolean; timescale: boolean }
const here = path.dirname(fileURLToPath(import.meta.url));

async function tryExtension(pool: pg.Pool, name: string): Promise<boolean> {
    const avail = await pool.query('SELECT 1 FROM pg_available_extensions WHERE name = $1', [name]);
    if (!avail.rowCount) return false;
    try { await pool.query(`CREATE EXTENSION IF NOT EXISTS ${name}`); return true; }
    catch (e) { log.warn(`extension ${name} is available but could not be created`, { error: errMsg(e) }); return false; }
}

export async function migrate(pool: pg.Pool): Promise<DbCapabilities> {
    await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const dir = path.join(here, 'migrations');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
        const done = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
        if (done.rowCount) continue;
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query(readFileSync(path.join(dir, file), 'utf8'));
            await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
            await client.query('COMMIT');
            log.info('migration applied', { file });
        } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    }

    // Agent memory: pgvector column + HNSW cosine index when the extension exists, else a float8 array
    // (similarity is then computed in the application).
    const hasVector = await tryExtension(pool, 'vector');
    const existing = await pool.query("SELECT udt_name FROM information_schema.columns WHERE table_name = 'agent_memory' AND column_name = 'embedding' AND table_schema = current_schema()");
    let vector = hasVector;
    if (existing.rowCount) vector = existing.rows[0].udt_name === 'vector';
    else {
        await pool.query(`CREATE TABLE agent_memory (
            id TEXT PRIMARY KEY,
            "timestamp" BIGINT NOT NULL,
            asset_pair TEXT,
            agent_id TEXT NOT NULL,
            observation_type TEXT NOT NULL,
            content TEXT NOT NULL,
            embedding ${hasVector ? `vector(${EMBEDDING_DIM})` : 'DOUBLE PRECISION[]'} NOT NULL,
            metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            outcome_score DOUBLE PRECISION
        )`);
        await pool.query('CREATE INDEX agent_memory_ts_idx ON agent_memory ("timestamp" DESC)');
        await pool.query('CREATE INDEX agent_memory_lookup_idx ON agent_memory (asset_pair, agent_id, observation_type)');
        if (hasVector) await pool.query('CREATE INDEX agent_memory_embedding_idx ON agent_memory USING hnsw (embedding vector_cosine_ops)');
    }

    let timescale = false;
    if (await tryExtension(pool, 'timescaledb')) {
        try {
            // `t` is ms since epoch, so chunks are sized in ms (7 days).
            await pool.query("SELECT create_hypertable('bars', 't', chunk_time_interval => 604800000, if_not_exists => TRUE, migrate_data => TRUE)");
            timescale = true;
        } catch (e) { log.warn('could not create the bars hypertable; using a plain table', { error: errMsg(e) }); }
    }
    return { vector, timescale };
}

// `npm run migrate`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const url = process.env.DATABASE_URL;
    if (!url) { log.error('DATABASE_URL is not set'); process.exit(1); }
    const pool = new pg.Pool({ connectionString: url });
    migrate(pool).then((caps) => { log.info('migrations complete', { ...caps }); return pool.end(); }).catch((e) => { log.error('migration failed', { error: errMsg(e) }); process.exit(1); });
}
