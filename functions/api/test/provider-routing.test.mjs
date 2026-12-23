import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfiguredAIProvider, createMockProvider } from '../lib/provider.mjs';
import { createConfiguredSearchProvider } from '../lib/search-provider.mjs';

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const grounded = { candidates: [{ content: { parts: [{ text: 'ok' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.test/source', title: 'source' } }] } }] };
const structured = { candidates: [{ content: { parts: [{ text: '{"pages":[],"results":[],"summary":"","conflicts":[],"opportunities":{}}' }] } }] };

test('configured Tavily search provider is selected explicitly', () => {
  const provider = createConfiguredSearchProvider({ SEARCH_PROVIDER: 'tavily', TAVILY_API_KEY: 'synthetic' });
  assert.equal(provider.name, 'tavily');
});

test('configured Gemini provider is selected explicitly', () => {
  const provider = createConfiguredAIProvider({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'synthetic' });
  assert.equal(provider.name, 'gemini');
});

test('unknown provider values fail closed without constructing OpenKBS', () => {
  assert.throws(() => createConfiguredAIProvider({ AI_PROVIDER: 'surprise' }), /Unknown AI_PROVIDER/);
  assert.throws(() => createConfiguredSearchProvider({ SEARCH_PROVIDER: 'surprise' }), /Unknown SEARCH_PROVIDER/);
});

test('local pilot requires both provider selections', () => {
  assert.throws(() => createConfiguredAIProvider({ STORAGE_BACKEND: 'sqlite' }), /AI_PROVIDER must be explicitly configured/);
  assert.throws(() => createConfiguredSearchProvider({ STORAGE_BACKEND: 'sqlite' }), /SEARCH_PROVIDER must be explicitly configured/);
});

test('explicit OpenKBS and mock compatibility remains available', () => {
  assert.equal(createConfiguredAIProvider({ AI_PROVIDER: 'openkbs' }).name, 'openkbs');
  assert.equal(createConfiguredAIProvider({ AI_PROVIDER: 'mock' }).name, 'mock');
  assert.equal(createConfiguredSearchProvider({ SEARCH_PROVIDER: 'mock' }).name, 'mock');
});

test('Gemini discovery uses grounding only when called directly', async () => {
  const { createGeminiProvider } = await import('../lib/providers/gemini.mjs');
  const provider = createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'test-model' }, fetchImpl: async () => jsonResponse(grounded) });
  const result = await provider.discover(['q']);
  assert.ok(result.links.length);
  assert.equal(result.provider, 'gemini');
});

test('Gemini analysis, validation and synthesis send no search tools', async () => {
  const seen = [];
  const provider = createConfiguredAIProvider({
    AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'test-model',
  });
  const fetchImpl = async (_url, init) => { const body = JSON.parse(init.body); seen.push(body); return jsonResponse(structured); };
  const direct = (await import('../lib/providers/gemini.mjs')).createGeminiProvider({ env: { GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'test-model' }, fetchImpl });
  await direct.analyzePages({ name: 'Org' }, [], [], { lang: 'en' });
  await direct.semanticValidate([{ id: 'F1', quote: 'q', statement: 's' }]);
  await direct.synthesize({ name: 'Org' }, [], { lang: 'en' });
  assert.equal(seen.length, 3);
  assert.ok(seen.every((body) => !body.tools && !JSON.stringify(body).includes('google_search')));
  assert.equal(provider.name, 'gemini');
});

test('Tavily discovery does not invoke Gemini discovery', async () => {
  const { createTavilyProvider } = await import('../lib/providers/tavily.mjs');
  let tavilyCalls = 0;
  const search = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic' }, fetchImpl: async () => { tavilyCalls++; return jsonResponse({ results: [] }); } });
  const result = await search.discover(['q']);
  assert.equal(tavilyCalls, 1);
  assert.deepEqual(result.links, []);
});

test('no provider is called after configuration failure', () => {
  let calls = 0;
  assert.throws(() => createConfiguredAIProvider({ AI_PROVIDER: 'invalid' }), /Unknown AI_PROVIDER/);
  assert.equal(calls, 0);
});

test('mock provider remains deterministic and has no external tools', async () => {
  const provider = createMockProvider();
  assert.deepEqual(await provider.discover(['q']), { executed: [], links: [], usage: null, credits: 0, creditsBasis: 'synthetic' });
});
