import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_PROVIDER_OPERATIONS, createMockProvider, assertProvider } from '../lib/provider.mjs';

test('provider interface exposes all portable operations', async () => {
  const provider = createMockProvider();
  assertProvider(provider);
  assert.deepEqual(Object.keys(provider).filter((k) => AI_PROVIDER_OPERATIONS.includes(k)).sort(), [...AI_PROVIDER_OPERATIONS].sort());
  assert.equal((await provider.health()).provider, 'mock');
});

test('mock provider returns deterministic synthetic result shapes', async () => {
  const provider = createMockProvider();
  assert.deepEqual(await provider.discover([]), { executed: [], links: [], usage: null, credits: 0, creditsBasis: 'synthetic' });
  assert.deepEqual(await provider.analyzePages(), { pages: [], parseOk: true, usage: null, credits: 0, creditsBasis: 'synthetic' });
  assert.deepEqual(await provider.semanticValidate([]), { results: [], usage: null, credits: 0, creditsBasis: 'synthetic' });
  assert.deepEqual(await provider.synthesize({}, []), { conflicts: [], summary: '', opportunities: {}, usage: null, credits: 0, creditsBasis: 'synthetic' });
});

test('invalid provider is rejected before research execution', () => {
  assert.throws(() => assertProvider({ discover() {} }), /missing analyzePages/);
});
