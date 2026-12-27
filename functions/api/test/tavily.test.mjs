import test from 'node:test';
import assert from 'node:assert/strict';
import { createTavilyProvider } from '../lib/providers/tavily.mjs';
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('Tavily normalizes public search results and preserves URLs', async () => {
  const p = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic', TAVILY_SEARCH_DEPTH: 'basic' }, fetchImpl: async (url, init) => { assert.equal(url, 'https://api.tavily.com/search'); assert.match(init.headers.Authorization, /synthetic/); return res({ results: [{ url: 'https://example.org/a', title: 'A', content: 'snippet', published_date: '2026-01-01' }] }); } });
  const r = await p.discover(['planned query']);
  assert.equal(r.links[0].url, 'https://example.org/a'); assert.equal(r.links[0].snippet, 'snippet'); assert.equal(r.credits, 1);
  assert.deepEqual(r.diagnostics, { rawResults: 1, urlResults: 1, linksMapped: 1 });
});

test('Tavily discovery diagnostics contain counts only', async () => {
  const p = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic' }, fetchImpl: async () => res({ results: [{ url: 'https://example.org/a' }, { title: 'no-url' }] }) });
  const result = await p.discover(['q']);
  assert.deepEqual(result.diagnostics, { rawResults: 2, urlResults: 1, linksMapped: 1 });
  assert.doesNotMatch(JSON.stringify(result.diagnostics), /example|q|no-url/);
});

test('Tavily handles missing key, empty results and malformed responses', async () => {
  await assert.rejects(() => createTavilyProvider({ env: {} }).discover(['q']), /not configured/);
  const empty = createTavilyProvider({ env: { TAVILY_API_KEY: 'x' }, fetchImpl: async () => res({ results: [] }) });
  assert.deepEqual((await empty.discover(['q'])).links, []);
  const bad = createTavilyProvider({ env: { TAVILY_API_KEY: 'x' }, fetchImpl: async () => res({ nope: true }) });
  await assert.rejects(() => bad.discover(['q']), /malformed/);
});

test('Tavily quota errors and local run budget stop further searches', async () => {
  const quota = createTavilyProvider({ env: { TAVILY_API_KEY: 'x' }, fetchImpl: async () => res({}, 429) });
  await assert.rejects(() => quota.discover(['q']), (e) => e.code === 'quota_exhausted');
  const limited = createTavilyProvider({ env: { TAVILY_API_KEY: 'x', TAVILY_MAX_SEARCHES_PER_RUN: '1' }, fetchImpl: async () => res({ results: [] }) });
  await limited.discover(['q']); await assert.rejects(() => limited.discover(['q']), (e) => e.code === 'quota_exhausted');
});

test('Tavily preserves only allowlisted network diagnostics', async () => {
  const provider = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic' }, fetchImpl: async () => { const e = new Error('secret URL and query'); e.code = 'ENOTFOUND'; throw e; } });
  await assert.rejects(() => provider.discover(['q']), (e) => e.code === 'network_failure' && e.details.diagnostic.networkCode === 'ENOTFOUND' && !e.message.includes('secret'));
  const unknown = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic' }, fetchImpl: async () => { const e = new Error('arbitrary'); e.code = 'SENSITIVE_CODE'; throw e; } });
  await assert.rejects(() => unknown.discover(['q']), (e) => e.details.diagnostic.networkCode === null);
});

test('Tavily applies bounded default and configured timeouts without retry', async () => {
  const signals = [];
  const p = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic', TAVILY_TIMEOUT_MS: '1200' }, fetchImpl: async (_url, init) => { signals.push(init.signal); return res({ results: [] }); } });
  await p.discover(['q']);
  await p.discover(['q'], { timeoutMs: 800 });
  assert.equal(signals.length, 2);
  assert.equal(typeof signals[0]?.aborted, 'boolean');
  assert.throws(() => createTavilyProvider({ env: { TAVILY_API_KEY: 'x', TAVILY_TIMEOUT_MS: '0' } }), /timeout/);
  assert.throws(() => createTavilyProvider({ env: { TAVILY_API_KEY: 'x', TAVILY_TIMEOUT_MS: 'not-a-number' } }), /timeout/);
});

test('Tavily timeout is normalized and does not retry or fallback', async () => {
  let calls = 0;
  const p = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic' }, fetchImpl: async () => { calls++; const e = new Error('aborted'); e.name = 'AbortError'; throw e; } });
  await assert.rejects(() => p.discover(['q']), (e) => e.code === 'timeout' && e.details.diagnostic.errorName === 'AbortError');
  assert.equal(calls, 1);
});
