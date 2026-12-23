import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteStore, SqliteConcurrentModificationError } from '../lib/sqlite-store.mjs';

const fixture = () => { const dir = mkdtempSync(join(tmpdir(), 'proteus-sqlite-')); return { dir, path: join(dir, 'pilot.sqlite') }; };

test('SQLite storage persists JSON and version tokens across reopen', () => {
  const f = fixture(); const a = createSqliteStore({ dbPath: f.path, clock: () => '2026-01-01T00:00:00.000Z' }); const created = a.writeJson('orgs/o1.json', { id: 'o1' }, { createOnly: true }); assert.deepEqual(a.getJson('orgs/o1.json'), { id: 'o1' }); assert.equal(created.etag, '"sqlite-v1"'); a.close(); const b = createSqliteStore({ dbPath: f.path }); assert.deepEqual(b.getJson('orgs/o1.json'), { id: 'o1' }); b.close(); rmSync(f.dir, { recursive: true, force: true });
});

test('conditional updates, stale conflicts and create-only are atomic', () => {
  const f = fixture(); const s = createSqliteStore({ dbPath: f.path }); const a = s.writeJson('jobs/j.json', { n: 1 }, { createOnly: true }); const b = s.writeJson('jobs/j.json', { n: 2 }, { etag: a.etag }); assert.equal(b.etag, '"sqlite-v2"'); assert.throws(() => s.writeJson('jobs/j.json', { n: 3 }, { etag: a.etag }), SqliteConcurrentModificationError); assert.throws(() => s.writeJson('jobs/j.json', { n: 4 }, { createOnly: true }), SqliteConcurrentModificationError); s.close(); rmSync(f.dir, { recursive: true, force: true });
});

test('prefix listing is deterministic and audit records are append-only', () => {
  const f = fixture(); const s = createSqliteStore({ dbPath: f.path, clock: () => '2026-01-01T00:00:00.000Z' }); s.writeJson('orgs/b.json', { id: 'b' }); s.writeJson('orgs/a.json', { id: 'a' }); s.appendAudit('o1', { id: 'u', name: 'U', role: 'analyst' }, 'test'); assert.deepEqual(s.listKeys('orgs/'), ['orgs/a.json', 'orgs/b.json']); assert.equal(s.listKeys('audit/o1/').length, 1); s.close(); rmSync(f.dir, { recursive: true, force: true });
});

test('sealed runs and snapshots cannot be overwritten; unsafe paths fail closed', () => {
  const f = fixture(); const s = createSqliteStore({ dbPath: f.path }); s.writeJson('runs/o/r.json', { sealed: true, id: 'r' }, { createOnly: true }); assert.throws(() => s.writeJson('runs/o/r.json', { sealed: true, id: 'changed' }), SqliteConcurrentModificationError); s.writeJson('snapshots/o/r.json', { id: 'r' }, { createOnly: true }); assert.throws(() => s.writeJson('snapshots/o/r.json', { id: 'r2' }), SqliteConcurrentModificationError); s.close(); rmSync(f.dir, { recursive: true, force: true }); assert.throws(() => createSqliteStore({ dbPath: join(process.cwd(), 'public', 'bad.sqlite') }), /private pilot path/);
});
