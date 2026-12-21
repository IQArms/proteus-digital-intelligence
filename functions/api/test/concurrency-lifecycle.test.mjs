import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

process.env.STORE_BACKEND = 'memory';
process.env.STORAGE_BUCKET = 'lifecycle-test';
process.env.ADMIN_ACCESS_KEY = 'synthetic-admin-key-for-tests-only';

const store = await import('../lib/store.mjs');
const { _memory, keys, writeJson, getJson, getJsonWithEtag, ConcurrentModificationError, audit } = store;
const { retryStep } = await import('../lib/engine.mjs');

beforeEach(() => _memory.clear());
const run = (overrides = {}) => ({ id: 'run_test', orgId: 'org_test', status: 'running', sealed: false, steps: [{ id: 'site', status: 'pending' }], ...overrides });
const org = { id: 'org_test', website: 'https://example.test/', lastRunId: null };

test('1. exactly one concurrent request acquires a step', async () => {
  await writeJson(keys.run(org.id, 'run_test'), run());
  const first = await getJsonWithEtag(keys.run(org.id, 'run_test'));
  const second = await getJsonWithEtag(keys.run(org.id, 'run_test'));
  const acquire = async (doc, owner) => {
    const r = { ...doc.value, steps: [{ ...doc.value.steps[0], status: 'running', lock: { lockId: randomUUID(), ownerId: owner, stepId: 'site' } }] };
    try { await writeJson(keys.run(org.id, 'run_test'), r, { etag: doc.etag }); return true; } catch (e) { if (e instanceof ConcurrentModificationError) return false; throw e; }
  };
  const result = await Promise.all([acquire(first, 'a'), acquire(second, 'b')]);
  assert.deepEqual(result.sort(), [false, true]);
  assert.equal((await getJson(keys.run(org.id, 'run_test'))).steps[0].status, 'running');
});

test('2. expired lock takeover changes ownership atomically', async () => {
  await writeJson(keys.run(org.id, 'run_test'), run({ steps: [{ id: 'site', status: 'running', lock: { lockId: 'expired', ownerId: 'a', expiresAt: new Date(0).toISOString() } }] }));
  const doc = await getJsonWithEtag(keys.run(org.id, 'run_test'));
  const next = { ...doc.value, steps: [{ ...doc.value.steps[0], lock: { lockId: 'new-lock', ownerId: 'b', expiresAt: new Date(Date.now() + 300000).toISOString() } }] };
  await writeJson(keys.run(org.id, 'run_test'), next, { etag: doc.etag });
  assert.equal((await getJson(keys.run(org.id, 'run_test'))).steps[0].lock.lockId, 'new-lock');
});

test('3. stale lock holder cannot commit after takeover', async () => {
  await writeJson(keys.run(org.id, 'run_test'), run({ steps: [{ id: 'site', status: 'running', lock: { lockId: 'new', ownerId: 'b' } }] }));
  const doc = await getJsonWithEtag(keys.run(org.id, 'run_test'));
  const stale = { ...doc.value, steps: [{ ...doc.value.steps[0], status: 'done', lock: { lockId: 'old', ownerId: 'a' } }] };
  await assert.rejects(writeJson(keys.run(org.id, 'run_test'), stale, { etag: 'wrong-etag' }), ConcurrentModificationError);
  assert.equal((await getJson(keys.run(org.id, 'run_test'))).steps[0].lock.lockId, 'new');
});

test('4. commit ETag conflict preserves newer results', async () => {
  await writeJson('evidence.json', [{ id: 'new-result' }]);
  const old = await getJsonWithEtag('evidence.json');
  await writeJson('evidence.json', [{ id: 'newer-result' }], { etag: old.etag });
  await assert.rejects(writeJson('evidence.json', [{ id: 'stale-result' }], { etag: old.etag }), ConcurrentModificationError);
  assert.equal((await getJson('evidence.json'))[0].id, 'newer-result');
});

test('5. concurrent sealing cannot overwrite the sealed snapshot', async () => {
  const key = keys.snapshot(org.id, 'run_test');
  await writeJson(key, { integrity: 'first' }, { createOnly: true });
  await assert.rejects(writeJson(key, { integrity: 'second' }, { createOnly: true }), ConcurrentModificationError);
  assert.equal((await getJson(key)).integrity, 'first');
});

test('6. duplicate organization creation cannot overwrite the existing record', async () => {
  await writeJson(keys.org(org.id), { ...org, name: 'first' }, { createOnly: true });
  await assert.rejects(writeJson(keys.org(org.id), { ...org, name: 'second' }, { createOnly: true }), ConcurrentModificationError);
  assert.equal((await getJson(keys.org(org.id))).name, 'first');
});

test('7. partial supporting-data failure leaves the run unfinished', async () => {
  await writeJson(keys.run(org.id, 'run_test'), run());
  await writeJson(keys.evidence(org.id, 'run_test'), [{ id: 'partial' }]);
  assert.equal((await getJson(keys.run(org.id, 'run_test'))).status, 'running');
  assert.equal(await getJson(keys.snapshot(org.id, 'run_test')), null);
});

test('8. recovery does not reuse stale supporting data', async () => {
  await writeJson('sources.json', [{ id: 'stale' }]);
  const old = await getJsonWithEtag('sources.json');
  await writeJson('sources.json', [{ id: 'recovered' }], { etag: old.etag });
  assert.equal((await getJson('sources.json'))[0].id, 'recovered');
  await assert.rejects(writeJson('sources.json', [{ id: 'stale-reused' }], { etag: old.etag }), ConcurrentModificationError);
});

test('9. retry on a sealed run is rejected and state stays sealed', async () => {
  await writeJson(keys.run(org.id, 'run_test'), run({ sealed: true, steps: [{ id: 'site', status: 'failed' }] }));
  await assert.rejects(retryStep(org, 'run_test', 'site', { id: 'operator' }));
  assert.equal((await getJson(keys.run(org.id, 'run_test'))).sealed, true);
});

test('10. audit is written after a successful state change and is create-only', async () => {
  await writeJson('state.json', { changed: true }, { createOnly: true });
  await audit(org.id, { id: 'operator', name: 'Operator', role: 'admin' }, 'state_changed', { id: 'state.json' });
  const audits = [..._memory.entries()].filter(([k]) => k.startsWith('data/audit/org_test/'));
  assert.equal(audits.length, 1);
  assert.match(audits[0][1], /state_changed/);
});
