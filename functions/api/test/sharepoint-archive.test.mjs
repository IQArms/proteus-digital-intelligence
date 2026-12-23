import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveIdentity, createArchivePackage, archivePackage, createGraphArchiveClient, ARCHIVE_SCHEMA_VERSION } from '../lib/archive/sharepoint-archive.mjs';

const records = () => ({ org: { id: 'org_1', name: 'Example' }, run: { id: 'run_1', orgId: 'org_1', status: 'completed', sealed: true, sealedAt: '2026-01-01T00:00:00.000Z', methodologyVersion: 'm1' }, evidence: [{ id: 'ev_1', sourceIds: ['src_1'], verificationStatus: 'verified' }], sources: [{ id: 'src_1', url: 'https://example.test', title: 'Example' }], hypotheses: [], reviews: [{ evidenceId: 'ev_1', decision: 'verified' }], audit: [{ event: 'research_run_sealed' }] });

test('creates a deterministic package and manifest checksums', () => {
  const a = createArchivePackage({ ...records(), now: new Date('2026-02-01T00:00:00.000Z') });
  const b = createArchivePackage({ ...records(), now: new Date('2026-02-01T00:00:00.000Z') });
  assert.equal(a.identity, `org_1/run_1/${ARCHIVE_SCHEMA_VERSION}`);
  assert.deepEqual(a.files, b.files);
  assert.equal(a.manifest.files['evidence.json'].sha256.length, 64);
  assert.ok(!JSON.stringify(a).match(/token|secret|password/i));
});

test('rejects unsealed, incomplete and cross-organization runs', () => {
  assert.throws(() => createArchivePackage({ ...records(), run: { ...records().run, sealed: false } }), /sealed/);
  assert.throws(() => createArchivePackage({ ...records(), run: { ...records().run, status: 'running' } }), /incomplete/);
  assert.throws(() => createArchivePackage({ ...records(), run: { ...records().run, orgId: 'org_2' } }), /isolation/);
});

test('uploads files, verifies read-back, then commits manifest last', async () => {
  const pkg = createArchivePackage({ ...records() });
  const map = new Map(); const order = [];
  const graph = { uploadFile: async (path, content) => { order.push(path); if (map.has(path)) return { conflict: true }; map.set(path, content); return { conflict: false }; }, readArchive: async (path) => map.get(path) ?? null };
  const result = await archivePackage(pkg, graph);
  assert.equal(result.status, 'archived');
  assert.equal(order.at(-1), `${pkg.path}/manifest.json`);
  assert.equal(map.get(`${pkg.path}/evidence.json`), pkg.files['evidence.json']);
});

test('detects existing conflicting archive without overwriting it', async () => {
  const pkg = createArchivePackage({ ...records() });
  const graph = { uploadFile: async () => ({ conflict: true }), readArchive: async () => null };
  const result = await archivePackage(pkg, graph, { verify: false });
  assert.equal(result.status, 'conflict');
});

test('returns already_archived for an existing matching manifest', async () => {
  const pkg = createArchivePackage({ ...records() });
  const existing = JSON.stringify({ ...pkg.manifest, status: 'archived' });
  let uploads = 0;
  const graph = { uploadFile: async () => { uploads++; return { conflict: false }; }, readArchive: async (path) => path.endsWith('/manifest.json') ? existing : null };
  const result = await archivePackage(pkg, graph, { verify: false });
  assert.equal(result.status, 'already_archived');
  assert.equal(uploads, 0);
});

test('serializes the complete deterministic manifest inventory', () => {
  const a = createArchivePackage({ ...records(), now: new Date('2026-02-01T00:00:00.000Z') });
  const b = createArchivePackage({ ...records(), now: new Date('2026-02-01T00:00:00.000Z') });
  assert.deepEqual(JSON.parse(a.files['manifest.json']).files, JSON.parse(b.files['manifest.json']).files);
  assert.equal(Object.keys(JSON.parse(a.files['manifest.json']).files).length, 6);
  assert.deepEqual(Object.keys(JSON.parse(a.files['manifest.json']).files), ['audit.json', 'evidence.json', 'hypotheses.json', 'research-run.json', 'reviews.json', 'sources.json']);
});

test('rejects malformed, missing and checksum-invalid manifests before upload', async () => {
  const pkg = createArchivePackage({ ...records() });
  const graph = { uploadFile: async () => { throw new Error('must not upload'); }, readArchive: async () => null };
  for (const manifest of [{ ...pkg.manifest, files: {} }, { ...pkg.manifest, files: { ...pkg.manifest.files, 'evidence.json': undefined } }, { ...pkg.manifest, files: { ...pkg.manifest.files, 'evidence.json': { ...pkg.manifest.files['evidence.json'], sha256: '0'.repeat(64) } } }]) {
    const result = await archivePackage({ ...pkg, manifest }, graph);
    assert.equal(result.status, 'failed');
  }
});

test('does not treat a malformed existing archive as idempotent or overwrite it', async () => {
  const pkg = createArchivePackage({ ...records() }); let uploads = 0;
  const graph = { uploadFile: async () => { uploads++; }, readArchive: async () => JSON.stringify({ ...pkg.manifest, status: 'archived', files: {} }) };
  const result = await archivePackage(pkg, graph);
  assert.equal(result.status, 'conflict'); assert.equal(uploads, 0); assert.match(result.error, /malformed|incomplete/i);
});

test('retries 429 with Retry-After and renews the token', async () => {
  let calls = 0; let tokens = 0;
  const fetchImpl = async () => { calls++; if (calls === 1) return new Response('', { status: 429, headers: { 'retry-after': '0' } }); return new Response(JSON.stringify({ id: 'x' }), { status: 200 }); };
  const client = createGraphArchiveClient({ fetchImpl, tokenProvider: async () => `token-${++tokens}`, driveId: 'drive', enabled: true });
  const result = await client.uploadFile('org/run/file.json', '{}');
  assert.equal(result.conflict, false); assert.equal(calls, 2); assert.equal(tokens, 2);
});
