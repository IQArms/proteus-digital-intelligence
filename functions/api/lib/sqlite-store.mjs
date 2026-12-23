import { mkdirSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export class SqliteStoreError extends Error { constructor(message, code = 'SQLITE_STORE_ERROR') { super(message); this.name = 'SqliteStoreError'; this.code = code; } }
export class SqliteConcurrentModificationError extends SqliteStoreError { constructor(key) { super('Concurrent modification detected', 'CONCURRENT_MODIFICATION'); this.name = 'ConcurrentModificationError'; this.key = key; } }

const etag = (version) => `"sqlite-v${version}"`;
const text = (value) => { try { return JSON.stringify(value); } catch { throw new SqliteStoreError('Value is not JSON serializable.', 'INVALID_JSON'); } };
const checkKey = (key) => { if (typeof key !== 'string' || !key || key.includes('..') || key.startsWith('/') || key.includes('\\')) throw new SqliteStoreError('Invalid storage key.', 'INVALID_KEY'); return key; };
const checkPath = (dbPath) => {
  if (typeof dbPath !== 'string' || !isAbsolute(dbPath)) throw new SqliteStoreError('SQLITE_DB_PATH must be an absolute path.', 'INVALID_PATH');
  const p = resolve(dbPath).toLowerCase();
  if (p.includes(`${sep}public${sep}`) || p.includes(`${sep}.git${sep}`) || p.includes(`${sep}functions${sep}api${sep}`)) throw new SqliteStoreError('SQLite database path is not a private pilot path.', 'INVALID_PATH');
  return resolve(dbPath);
};

export function createSqliteStore({ dbPath, clock = () => new Date().toISOString() } = {}) {
  const path = checkPath(dbPath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS storage_objects (
      key TEXT PRIMARY KEY, value_json TEXT NOT NULL, version INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS storage_objects_key_prefix ON storage_objects(key);`);
  const row = (key) => db.prepare('SELECT key, value_json, version, created_at, updated_at FROM storage_objects WHERE key = ?').get(checkKey(key));
  const result = (r) => r ? { value: JSON.parse(r.value_json), etag: etag(r.version), version: r.version } : { value: null, etag: null, version: null };
  const immutable = (key, previous, next) => {
    if ((key.startsWith('snapshots/') || key.startsWith('audit/')) && previous) throw new SqliteConcurrentModificationError(key);
    if (key.startsWith('runs/') && previous?.sealed && JSON.stringify(previous) !== JSON.stringify(next)) throw new SqliteConcurrentModificationError(key);
  };
  return {
    getJsonWithEtag(key, fallback = null) { const r = row(key); return r ? result(r) : { value: fallback, etag: null, version: null }; },
    getJson(key, fallback = null) { return this.getJsonWithEtag(key, fallback).value; },
    writeJson(key, value, { etag: expected = null, createOnly = false } = {}) {
      const k = checkKey(key), serialized = text(value), now = clock(), current = row(k);
      immutable(k, current && JSON.parse(current.value_json), value);
      if (createOnly) { if (current) throw new SqliteConcurrentModificationError(k); db.prepare('INSERT INTO storage_objects (key,value_json,version,created_at,updated_at) VALUES (?,?,?,?,?)').run(k, serialized, 1, now, now); return { value, etag: etag(1), version: 1 }; }
      if (expected !== null && (!current || etag(current.version) !== expected)) throw new SqliteConcurrentModificationError(k);
      const version = current ? current.version + 1 : 1;
      if (current) db.prepare('UPDATE storage_objects SET value_json=?, version=?, updated_at=? WHERE key=? AND version=?').run(serialized, version, now, k, current.version);
      else db.prepare('INSERT INTO storage_objects (key,value_json,version,created_at,updated_at) VALUES (?,?,?,?,?)').run(k, serialized, version, now, now);
      return { value, etag: etag(version), version };
    },
    putJson(key, value, options) { return this.writeJson(key, value, options); },
    updateJson(key, change, { fallback = null, maxAttempts = 3, retry = false } = {}) {
      for (let attempt = 1; attempt <= Math.min(3, maxAttempts); attempt++) { const current = this.getJsonWithEtag(key, fallback); const next = change(current.value, { etag: current.etag, attempt }); try { return this.writeJson(key, next, { etag: current.etag, createOnly: current.etag === null && current.value === null }); } catch (e) { if (!(e instanceof SqliteConcurrentModificationError) || !retry || attempt === Math.min(3, maxAttempts)) throw e; } }
      throw new SqliteConcurrentModificationError(key);
    },
    listKeys(prefix, limit = 1000) { if (typeof prefix !== 'string' || prefix.includes('..')) throw new SqliteStoreError('Invalid storage prefix.', 'INVALID_KEY'); return db.prepare('SELECT key FROM storage_objects WHERE key LIKE ? ESCAPE \'\\\' ORDER BY key LIMIT ?').all(`${prefix}%`, limit).map((r) => r.key); },
    listJson(prefix, limit = 500) { return this.listKeys(prefix, limit).map((key) => this.getJson(key)); },
    appendAudit(scope, actor, event, details = {}) { const id = `${clock().replace(/[:.]/g, '-')}_${createHash('sha256').update(`${scope}:${event}:${clock()}`).digest('hex').slice(0, 12)}`; return this.writeJson(`audit/${scope}/${id}`, { id, at: clock(), scope, event, details, actor: actor ? { id: actor.id, name: actor.name, role: actor.role } : null }, { createOnly: true }); },
    close() { db.close(); },
    databasePath: path,
  };
}
