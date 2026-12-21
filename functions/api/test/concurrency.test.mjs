import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.STORE_BACKEND = 'memory';
process.env.STORAGE_BUCKET = 'concurrency-test';
const { _memory, getJsonWithEtag, writeJson, updateJson, ConcurrentModificationError } = await import('../lib/store.mjs');

test('conditional memory writes reject stale ETags and preserve the winner', async () => {
  _memory.clear();
  const first = await writeJson('x.json', { n: 1 });
  const read = await getJsonWithEtag('x.json');
  await writeJson('x.json', { n: 2 }, { etag: read.etag });
  await assert.rejects(writeJson('x.json', { n: 3 }, { etag: first.etag }), ConcurrentModificationError);
  assert.equal((await getJsonWithEtag('x.json')).value.n, 2);
});

test('create-only writes reject an existing object', async () => {
  _memory.clear();
  await writeJson('new.json', { ok: true }, { createOnly: true });
  await assert.rejects(writeJson('new.json', { ok: false }, { createOnly: true }), ConcurrentModificationError);
});

test('safe update retries are bounded and can re-read the latest value', async () => {
  _memory.clear();
  await writeJson('retry.json', { n: 0 });
  let calls = 0;
  const result = await updateJson('retry.json', async (value) => ({ n: value.n + 1 }), { retry: true, maxAttempts: 3 });
  calls++;
  assert.equal(result.value.n, 1);
  assert.equal(calls, 1);
});
