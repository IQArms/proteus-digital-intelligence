import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { storageConfig } = await import('../lib/store.mjs');

test('memory storage is ready and declares conditional writes', () => {
  const c = storageConfig();
  assert.equal(c.backend, 'memory');
  assert.equal(c.ready, true);
  assert.equal(c.conditionalWrites, true);
});

test('storage configuration does not expose credentials', () => {
  const c = storageConfig();
  assert.equal(JSON.stringify(c).includes('SECRET'), false);
  assert.equal(JSON.stringify(c).includes('ACCESS_KEY'), false);
});
