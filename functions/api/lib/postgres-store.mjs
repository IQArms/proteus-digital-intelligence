import { Pool } from 'pg';
import { createHash } from 'node:crypto';

export class PostgresConcurrentModificationError extends Error {
  constructor(key) { super('Concurrent modification detected'); this.name = 'ConcurrentModificationError'; this.code = 'CONCURRENT_MODIFICATION'; this.key = key; }
}

const etag = (version) => `"postgres-v${version}"`;
const serialise = (value) => JSON.stringify(value);
const immutable = (key, previous, next) => {
  if ((key.startsWith('snapshots/') || key.startsWith('audit/')) && previous) throw new PostgresConcurrentModificationError(key);
  if (key.startsWith('runs/') && previous?.sealed && serialise(previous) !== serialise(next)) throw new PostgresConcurrentModificationError(key);
};

export function createPostgresStore({ connectionString = process.env.DATABASE_URL } = {}) {
  if (!connectionString) throw new Error('DATABASE_URL is required for the Neon PostgreSQL storage backend.');
  const pool = new Pool({ connectionString, max: Number(process.env.PG_POOL_MAX || 5), maxUses: 1000, application_name: 'proteus-pillar2' });
  let ready;
  const init = async () => {
    if (!ready) ready = pool.query(`CREATE TABLE IF NOT EXISTS proteus_documents (
      key text PRIMARY KEY, value_json jsonb NOT NULL, version bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    ); CREATE INDEX IF NOT EXISTS proteus_documents_key_prefix_idx ON proteus_documents (key);`);
    await ready;
  };
  const checkKey = (key) => {
    if (typeof key !== 'string' || !key || key.includes('..') || key.startsWith('/') || key.includes('\\')) throw new Error('Invalid storage key.');
    return key;
  };
  const read = async (key) => (await pool.query('SELECT key, value_json, version FROM proteus_documents WHERE key = $1', [checkKey(key)])).rows[0] || null;
  return {
    async getJsonWithEtag(key, fallback = null) { await init(); const row = await read(key); return row ? { value: row.value_json, etag: etag(row.version), version: Number(row.version) } : { value: fallback, etag: null, version: null }; },
    async getJson(key, fallback = null) { return (await this.getJsonWithEtag(key, fallback)).value; },
    async writeJson(key, value, { etag: expected = null, createOnly = false } = {}) {
      await init(); const client = await pool.connect(); const k = checkKey(key);
      try {
        await client.query('BEGIN');
        const current = (await client.query('SELECT value_json, version FROM proteus_documents WHERE key = $1 FOR UPDATE', [k])).rows[0] || null;
        immutable(k, current?.value_json, value);
        if (createOnly && current) throw new PostgresConcurrentModificationError(k);
        if (expected !== null && (!current || etag(current.version) !== expected)) throw new PostgresConcurrentModificationError(k);
        const nextVersion = current ? Number(current.version) + 1 : 1;
        if (current) await client.query('UPDATE proteus_documents SET value_json = $1::jsonb, version = $2, updated_at = now() WHERE key = $3', [serialise(value), nextVersion, k]);
        else await client.query('INSERT INTO proteus_documents (key, value_json, version) VALUES ($1, $2::jsonb, $3)', [k, serialise(value), nextVersion]);
        await client.query('COMMIT');
        return { value, etag: etag(nextVersion), version: nextVersion };
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); if (error?.code === '23505' || error instanceof PostgresConcurrentModificationError) throw new PostgresConcurrentModificationError(k); throw error; } finally { client.release(); }
    },
    async putJson(key, value, options) { return this.writeJson(key, value, options); },
    async deleteJson(key) { await init(); await pool.query('DELETE FROM proteus_documents WHERE key = $1', [checkKey(key)]); },
    async listKeys(prefix, limit = 1000) { await init(); if (typeof prefix !== 'string' || prefix.includes('..')) throw new Error('Invalid storage prefix.'); return (await pool.query('SELECT key FROM proteus_documents WHERE key LIKE $1 ORDER BY key LIMIT $2', [`${prefix}%`, limit])).rows.map((row) => row.key); },
    async listJson(prefix, limit = 500) { return Promise.all(await this.listKeys(prefix, limit).then((keys) => keys.map((key) => this.getJson(key)))); },
    async close() { await pool.end(); },
  };
}
