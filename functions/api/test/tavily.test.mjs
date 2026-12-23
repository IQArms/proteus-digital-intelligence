import test from 'node:test';
import assert from 'node:assert/strict';
import { createTavilyProvider } from '../lib/providers/tavily.mjs';
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('Tavily normalizes public search results and preserves URLs', async () => {
  const p = createTavilyProvider({ env: { TAVILY_API_KEY: 'synthetic', TAVILY_SEARCH_DEPTH: 'basic' }, fetchImpl: async (url, init) => { assert.equal(url, 'https://api.tavily.com/search'); assert.match(init.headers.Authorization, /synthetic/); return res({ results: [{ url: 'https://example.org/a', title: 'A', content: 'snippet', published_date: '2026-01-01' }] }); } });
  const r = await p.discover(['planned query']);
  assert.equal(r.links[0].url, 'https://example.org/a'); assert.equal(r.links[0].snippet, 'snippet'); assert.equal(r.credits, 1);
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
