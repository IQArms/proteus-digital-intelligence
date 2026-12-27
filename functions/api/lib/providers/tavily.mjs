import { ResearchUnavailableError } from '../search.mjs';
import { normalizeProviderError } from '../quota-errors.mjs';

export class TavilyProviderError extends ResearchUnavailableError {
  constructor(message, code = 'provider_unavailable', details = {}) { super(message); this.name = 'TavilyProviderError'; this.code = code; this.details = details; }
}

const NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);
const ALLOWED_CODES = new Set([...NETWORK_CODES, 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID']);
const TLS_CODES = new Set(['CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID']);
const MAX_CAUSE_DEPTH = 6;
const errorClass = (error) => {
  if (error?.name === 'AggregateError' || error instanceof AggregateError) return 'AggregateError';
  if (error?.name === 'TypeError' || error instanceof TypeError) return 'TypeError';
  if (error?.name === 'Error' || error instanceof Error) return 'Error';
  return 'Other';
};
const timeoutValue = (value, fallback = 15_000) => {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 120_000) throw new RangeError('Tavily timeout must be an integer between 1 and 120000 ms');
  return n;
};
const networkDiagnostic = (error) => {
  const seen = new Set(); const queue = [{ node: error, depth: 0 }]; let found = null; let maxDepth = 0; let unrecognizedCodePresent = false;
  while (queue.length) {
    const { node, depth } = queue.shift();
    if (!node || (typeof node !== 'object' && typeof node !== 'function') || depth > MAX_CAUSE_DEPTH || seen.has(node)) continue;
    seen.add(node);
    maxDepth = Math.max(maxDepth, depth);
    const name = node.name === 'AbortError' || node.name === 'TimeoutError' ? node.name : null;
    const rawCode = typeof node.code === 'string' ? node.code : null;
    if (rawCode && !ALLOWED_CODES.has(rawCode)) unrecognizedCodePresent = true;
    const code = rawCode && ALLOWED_CODES.has(rawCode) ? rawCode : null;
    if (!found && (name || code)) found = { name, code, depth, type: name || (TLS_CODES.has(code) ? 'tls' : 'network') };
    if (node.cause && (typeof node.cause === 'object' || typeof node.cause === 'function')) queue.push({ node: node.cause, depth: depth + 1 });
    if (Array.isArray(node.errors)) for (const nested of node.errors) if (nested && (typeof nested === 'object' || typeof nested === 'function')) queue.push({ node: nested, depth: depth + 1 });
  }
  const errorName = found?.name || (error?.name === 'Error' ? 'Error' : 'UnknownError');
  const networkCode = found?.code || null;
  const category = found?.name ? 'timeout' : found?.code && TLS_CODES.has(found.code) ? 'tls_failure' : found?.code ? 'network_failure' : 'provider_unavailable';
  return { errorName, networkCode, category, fetchErrorClass: errorClass(error), causeDepth: found?.depth ?? maxDepth, unrecognizedCodePresent, ...(found && found.depth > 0 ? { causeType: found.type } : {}) };
};
const safeDiagnostic = ({ category = 'provider_unavailable', status = null, errorName = null, networkCode = null, fetchErrorClass = null, causeDepth = null, unrecognizedCodePresent = null, timeout = false, responseParseError = false, failurePhase = 'UNKNOWN', causeType = null } = {}) => ({
  provider: 'tavily', operation: 'discover', normalizedCategory: category,
  ...(Number.isInteger(status) ? { httpStatus: status } : {}),
  errorName: errorName || null, networkCode: networkCode || null,
  ...(typeof fetchErrorClass === 'string' && ['TypeError', 'Error', 'AggregateError', 'Other'].includes(fetchErrorClass) ? { fetchErrorClass } : {}),
  ...(Number.isInteger(causeDepth) && causeDepth >= 0 && causeDepth <= MAX_CAUSE_DEPTH ? { causeDepth } : {}),
  ...(typeof unrecognizedCodePresent === 'boolean' ? { unrecognizedCodePresent } : {}),
  failurePhase: ['FETCH_FAILURE', 'RESPONSE_READ_FAILURE', 'JSON_PARSE_FAILURE', 'HTTP_ERROR', 'UNKNOWN'].includes(failurePhase) ? failurePhase : 'UNKNOWN',
  ...(Number.isInteger(causeDepth) && causeDepth > 0 ? { causeDepth } : {}), ...(causeType === 'network' || causeType === 'tls' ? { causeType } : {}),
  ...(timeout ? { timeout: true } : {}), ...(responseParseError ? { responseParseError: true } : {}),
});

export function createTavilyProvider({ env = process.env, fetchImpl = globalThis.fetch, now = () => new Date().toISOString() } = {}) {
  const key = env.TAVILY_API_KEY;
  const depth = env.TAVILY_SEARCH_DEPTH || 'basic';
  const monthlyLimit = Number(env.TAVILY_MONTHLY_CREDIT_LIMIT || 1000);
  const maxPerRun = Number(env.TAVILY_MAX_SEARCHES_PER_RUN || 30);
  const defaultTimeoutMs = timeoutValue(env.TAVILY_TIMEOUT_MS);
  let requests = 0;
  return {
    name: 'tavily',
    async discover(queries, { timeoutMs = defaultTimeoutMs } = {}) {
      if (!key) throw new TavilyProviderError('Tavily API key is not configured', 'missing_configuration');
      if (!Array.isArray(queries) || !queries.length) return { executed: [], links: [], usage: { provider: 'tavily', requests: 0, credits: 0 }, credits: 0 };
      if (requests >= maxPerRun || requests >= monthlyLimit) throw new TavilyProviderError('Tavily search budget exhausted', 'quota_exhausted');
      requests++;
      const boundedTimeoutMs = timeoutValue(timeoutMs, defaultTimeoutMs);
      let response, json;
      try {
        const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(boundedTimeoutMs) : undefined;
        response = await fetchImpl('https://api.tavily.com/search', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ query: queries.join('\n'), search_depth: depth, max_results: 10, include_answer: false, include_raw_content: false }) });
      } catch (e) { const diagnostic = networkDiagnostic(e); throw new TavilyProviderError('Tavily request failed', diagnostic.category, { diagnostic: safeDiagnostic({ ...diagnostic, timeout: diagnostic.category === 'timeout', failurePhase: 'FETCH_FAILURE' }) }); }
      try {
        if (typeof response.text === 'function') {
          const text = await response.text();
          try { json = text ? JSON.parse(text) : null; } catch { throw new TavilyProviderError('Tavily returned malformed results', 'malformed_response', { diagnostic: safeDiagnostic({ category: 'malformed_response', status: response.status, responseParseError: true, failurePhase: 'JSON_PARSE_FAILURE' }) }); }
        } else json = await response.json();
      } catch (e) {
        if (e instanceof TavilyProviderError) throw e;
        throw new TavilyProviderError('Tavily response body could not be read', 'provider_unavailable', { diagnostic: safeDiagnostic({ category: 'provider_unavailable', status: response.status, errorName: e?.name === 'Error' ? 'Error' : 'UnknownError', failurePhase: 'RESPONSE_READ_FAILURE' }) });
      }
      if (!response.ok) { const normalized = normalizeProviderError({ provider: 'tavily', status: response.status, body: json || {}, headers: Object.fromEntries(response.headers || []) }); const category = normalized.category === 'unknown_quota_limit' || normalized.category.endsWith('quota_exhausted') ? 'quota_exhausted' : normalized.category; throw new TavilyProviderError(normalized.safeMessage, category, { diagnostic: safeDiagnostic({ category, status: response.status, failurePhase: 'HTTP_ERROR' }) }); }
      if (!json || !Array.isArray(json.results)) throw new TavilyProviderError('Tavily returned malformed results', 'malformed_response', { diagnostic: safeDiagnostic({ category: 'malformed_response', responseParseError: true, failurePhase: 'JSON_PARSE_FAILURE' }) });
      const rawResults = json.results.length;
      const urlResults = json.results.filter((r) => typeof r.url === 'string').length;
      const links = json.results.filter((r) => typeof r.url === 'string').map((r) => ({ url: r.url, searchTitle: r.title || null, snippet: r.content || null, publishedAt: r.published_date || null, searchDomain: (() => { try { return new URL(r.url).hostname; } catch { return null; } })() }));
      return { executed: queries, links, diagnostics: { rawResults, urlResults, linksMapped: links.length }, usage: { provider: 'tavily', requests: 1, credits: 1, timestamp: now() }, credits: 1, creditsBasis: 'tavily_request', provider: 'tavily' };
    },
    async health() { return { ok: !!key, provider: 'tavily', configured: !!key, searchDepth: depth }; },
    async usage(result) { return result?.usage || null; },
  };
}
