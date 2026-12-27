import test from 'node:test';
import assert from 'node:assert/strict';
import { createTavilyProvider } from '../lib/providers/tavily.mjs';
import { ResearchUnavailableError } from '../lib/search.mjs';

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: [], async json() { return body; } });
const env = { TAVILY_API_KEY: 'synthetic-secret', TAVILY_SEARCH_DEPTH: 'basic', TAVILY_TIMEOUT_MS: '15000' };

test('Tavily diagnostics are safe and allowlisted for network and response failures', async () => {
  const cases = [
    ['ENOTFOUND', Object.assign(new Error('secret query and key'), { code: 'ENOTFOUND' }), 'network_failure'],
    ['EAI_AGAIN', Object.assign(new Error('hidden'), { code: 'EAI_AGAIN' }), 'network_failure'],
    ['ECONNREFUSED', Object.assign(new Error('hidden'), { code: 'ECONNREFUSED' }), 'network_failure'],
    ['ECONNRESET', Object.assign(new Error('hidden'), { code: 'ECONNRESET' }), 'network_failure'],
    ['ETIMEDOUT', Object.assign(new Error('hidden'), { code: 'ETIMEDOUT' }), 'network_failure'],
    ['AbortError', Object.assign(new Error('hidden'), { name: 'AbortError' }), 'timeout'],
    ['TimeoutError', Object.assign(new Error('hidden'), { name: 'TimeoutError' }), 'timeout'],
  ];
  for (const [label, failure, category] of cases) {
    const p = createTavilyProvider({ env, fetchImpl: async () => { throw failure; } });
    await assert.rejects(() => p.discover(['synthetic query']), (e) => {
      assert.equal(e.code, category); assert.deepEqual(e.details.diagnostic, { provider: 'tavily', operation: 'discover', normalizedCategory: category, errorName: label === 'AbortError' || label === 'TimeoutError' ? label : 'Error', networkCode: label === 'AbortError' || label === 'TimeoutError' ? null : label, fetchErrorClass: 'Error', causeDepth: 0, unrecognizedCodePresent: false, failurePhase: 'FETCH_FAILURE', ...(label === 'AbortError' || label === 'TimeoutError' ? { timeout: true } : {}) });
      assert.doesNotMatch(JSON.stringify(e), /synthetic-secret|synthetic query|secret query/); return true;
    });
  }
  for (const status of [400, 401, 403, 429, 500, 503]) {
    const p = createTavilyProvider({ env, fetchImpl: async () => response(status, {}) });
    await assert.rejects(() => p.discover(['synthetic query']), (e) => { assert.equal(e.details.diagnostic.httpStatus, status); assert.equal(e.details.diagnostic.failurePhase, 'HTTP_ERROR'); assert.equal(e.details.diagnostic.provider, 'tavily'); return true; });
  }
  const malformed = createTavilyProvider({ env, fetchImpl: async () => response(200, { invalid: true }) });
  await assert.rejects(() => malformed.discover(['synthetic query']), (e) => e.details.diagnostic.responseParseError === true && e.details.diagnostic.failurePhase === 'JSON_PARSE_FAILURE');
  const unknown = createTavilyProvider({ env, fetchImpl: async () => { throw new Error('arbitrary secret query'); } });
  await assert.rejects(() => unknown.discover(['synthetic query']), (e) => e.details.diagnostic.errorName === 'Error' && !JSON.stringify(e).includes('arbitrary'));
  const bodyRead = createTavilyProvider({ env, fetchImpl: async () => ({ ok: true, status: 200, async text() { throw new Error('secret body'); } }) });
  await assert.rejects(() => bodyRead.discover(['synthetic query']), (e) => e.details.diagnostic.failurePhase === 'RESPONSE_READ_FAILURE');
});

test('Tavily diagnostics do not imply retry or fallback', async () => {
  let calls = 0;
  const p = createTavilyProvider({ env, fetchImpl: async () => { calls++; throw Object.assign(new Error('network'), { code: 'ECONNRESET' }); } });
  await assert.rejects(() => p.discover(['synthetic query']), (e) => e.code === 'network_failure');
  assert.equal(calls, 1);
  assert.equal(p.name, 'tavily');
  assert.equal(typeof p.health, 'function');
});

test('Tavily safely classifies bounded nested causes, cycles and aggregates', async () => {
  const nested = new Error('outer secret'); nested.cause = Object.assign(new Error('inner secret'), { code: 'ECONNRESET' });
  const p = createTavilyProvider({ env, fetchImpl: async () => { throw nested; } });
  await assert.rejects(() => p.discover(['secret query']), (e) => e.details.diagnostic.networkCode === 'ECONNRESET' && e.details.diagnostic.causeDepth === 1 && e.details.diagnostic.causeType === 'network' && !JSON.stringify(e).includes('secret'));
  const cyclic = new Error('cycle'); cyclic.cause = cyclic;
  const c = createTavilyProvider({ env, fetchImpl: async () => { throw cyclic; } });
  await assert.rejects(() => c.discover(['q']), (e) => e.details.diagnostic.normalizedCategory === 'provider_unavailable' && e.details.diagnostic.networkCode === null);
  const aggregate = new AggregateError([new Error('first'), Object.assign(new Error('tls'), { code: 'CERT_HAS_EXPIRED' })], 'aggregate');
  const a = createTavilyProvider({ env, fetchImpl: async () => { throw aggregate; } });
  await assert.rejects(() => a.discover(['q']), (e) => e.details.diagnostic.normalizedCategory === 'tls_failure' && e.details.diagnostic.networkCode === 'CERT_HAS_EXPIRED' && e.details.diagnostic.causeType === 'tls');
  const primitive = new Error('primitive'); primitive.cause = 'not-an-error';
  const x = createTavilyProvider({ env, fetchImpl: async () => { throw primitive; } });
  await assert.rejects(() => x.discover(['q']), (e) => e.details.diagnostic.networkCode === null);
});
