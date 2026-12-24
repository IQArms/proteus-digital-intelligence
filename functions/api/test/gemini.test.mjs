import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiProvider } from '../lib/providers/gemini.mjs';

const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const grounded = { candidates: [{ content: { parts: [{ text: '{"pages":[]}' }] }, groundingMetadata: { webSearchQueries: ['q'], groundingChunks: [{ web: { uri: 'https://public.example/source', title: 'Source', domain: 'public.example' } }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } };

test('Gemini provider returns grounded source references without real network', async () => {
  const provider = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'test-model' }, fetchImpl: async (url) => { assert.match(url, /test-model/); return response(grounded); } });
  const result = await provider.discover(['digital capability']);
  assert.equal(result.links[0].url, 'https://public.example/source');
  assert.equal(result.provider, 'gemini');
});

test('missing grounding is provider-unavailable and produces no links', async () => {
  const provider = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, fetchImpl: async () => response({ candidates: [{ content: { parts: [{ text: 'invented URL' }] } }] }) });
  await assert.rejects(() => provider.discover(['q']), (e) => e.code === 'search_unavailable');
});

test('structured analysis and semantic validation are parsed and tagged', async () => {
  let calls = 0;
  const provider = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic', GEMINI_VALIDATION_MODEL: 'validation' }, fetchImpl: async () => { calls++; return response({ candidates: [{ content: { parts: [{ text: calls === 1 ? '{"pages":[{"findings":[]}]}' : '{"results":[{"id":"F1","verdict":"supports","rationale":"quote supports statement","overstated":false}]}' }] } }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } }); } });
  assert.equal((await provider.analyzePages({ name: 'Org' }, [], [], { lang: 'en' })).pages.length, 1);
  const result = await provider.semanticValidate([{ id: 'F1', quote: 'q', statement: 's' }]);
  assert.equal(result.results[0].model, 'validation');
  assert.equal(result.results[0].verdict, 'supports');
});

test('quota, timeout, malformed response and missing configuration are normalized', async () => {
  const quota = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, fetchImpl: async () => response({}, 429) });
  await assert.rejects(() => quota.discover(['q']), (e) => e.code === 'quota_exhausted');
  const missing = createGeminiProvider({ env: {}, fetchImpl: async () => response(grounded) });
  await assert.rejects(() => missing.discover(['q']), (e) => e.code === 'missing_configuration');
  const malformed = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, fetchImpl: async () => response({ nope: true }) });
  await assert.rejects(() => malformed.analyzePages({}, [], [], { lang: 'en' }), (e) => e.code === 'malformed_response');
});

test('Gemini uses x-goog-api-key and preserves sanitized model/operation diagnostics', async () => {
  const provider = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'test-model' }, fetchImpl: async (url, init) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent');
    assert.equal(init.headers['x-goog-api-key'], 'synthetic');
    assert.equal(init.headers.Authorization, undefined);
    return response({ error: { status: 'INVALID_ARGUMENT', message: 'do not retain this detail' } }, 400);
  } });
  await assert.rejects(() => provider.analyzePages({}, [], [], { lang: 'en' }), (e) => e.details.model === 'test-model' && e.details.operation === 'analyzePages' && e.details.providerStatus === 'INVALID_ARGUMENT' && e.message === 'Gemini request failed');
});

test('Gemini smoke output limit is explicit and normal behavior remains unchanged', async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => { bodies.push(JSON.parse(init.body)); return response({ candidates: [{ content: { parts: [{ text: '{"pages":[]}' }] } }] }); };
  const smoke = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, outputTokenLimit: 256, fetchImpl });
  await smoke.analyzePages({}, [], [], { lang: 'en' });
  assert.equal(bodies[0].generationConfig.maxOutputTokens, 256);
  const normal = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, fetchImpl });
  await normal.analyzePages({}, [], [], { lang: 'en' });
  assert.equal(bodies[1].generationConfig.maxOutputTokens, undefined);
  assert.throws(() => createGeminiProvider({ env: { GEMINI_API_KEY: 'x' }, outputTokenLimit: 0 }), /between 1 and 8192/);
  assert.throws(() => createGeminiProvider({ env: { GEMINI_API_KEY: 'x' }, outputTokenLimit: -1 }), /between 1 and 8192/);
  assert.throws(() => createGeminiProvider({ env: { GEMINI_API_KEY: 'x' }, outputTokenLimit: 9000 }), /between 1 and 8192/);
});

test('Gemini preserves sanitized fetch cause diagnostics only', async () => {
  const p = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic' }, fetchImpl: async () => { const e = new Error('sensitive transport detail'); e.cause = Object.assign(new Error('secret cause'), { code: 'ECONNRESET' }); throw e; } });
  await assert.rejects(() => p.analyzePages({}, [], [], { lang: 'en' }), (e) => e.code === 'service_unavailable' && e.details.diagnostic.causeCode === 'ECONNRESET' && e.details.diagnostic.causeName === 'Error' && !e.message.includes('sensitive'));
});
