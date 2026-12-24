import { ResearchUnavailableError } from '../search.mjs';
import { normalizeProviderError } from '../quota-errors.mjs';

const endpoint = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
const textOf = (j) => (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
const parseJson = (text) => { try { return JSON.parse(text); } catch { const m = String(text).match(/\{[\s\S]*\}|\[[\s\S]*\]/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } } };
const tokenLimit = (value) => {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 8192) throw new RangeError('Gemini output token limit must be an integer between 1 and 8192');
  return n;
};
const NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);
const networkDiagnostic = (error) => {
  const name = error?.name === 'AbortError' || error?.name === 'TimeoutError' ? error.name : null;
  const code = NETWORK_CODES.has(error?.code) ? error.code : null;
  const causeName = error?.cause?.name === 'AbortError' || error?.cause?.name === 'TimeoutError' || error?.cause?.name === 'Error' ? error.cause.name : null;
  const causeCode = NETWORK_CODES.has(error?.cause?.code) ? error.cause.code : null;
  return { errorName: name || (error?.name === 'Error' ? 'Error' : 'UnknownError'), networkCode: code, causeName, causeCode };
};

export class GeminiProviderError extends ResearchUnavailableError {
  constructor(message, code = 'provider_unavailable', details = {}) { super(message); this.name = 'GeminiProviderError'; this.code = code; this.details = details; this.normalized = details.normalized || null; }
}

export function createGeminiProvider({ env = process.env, fetchImpl = globalThis.fetch, now = () => new Date().toISOString(), outputTokenLimit = null } = {}) {
  const key = env.GEMINI_API_KEY;
  const model = env.GEMINI_MODEL || 'gemini-2.0-flash';
  const validationModel = env.GEMINI_VALIDATION_MODEL || model;
  const boundedOutputTokenLimit = tokenLimit(outputTokenLimit);
  const call = async (selectedModel, body, timeoutMs = 60000, operation = 'unknown') => {
    if (!key) throw new GeminiProviderError('Gemini API key is not configured', 'missing_configuration');
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const response = await fetchImpl(endpoint(selectedModel), { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const status = response.status;
        const normalized = normalizeProviderError({ provider: 'gemini', status, body: json || {}, headers: Object.fromEntries(response.headers || []) });
        const providerStatus = normalized.providerStatus && ['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'UNAUTHENTICATED', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE'].includes(normalized.providerStatus) ? normalized.providerStatus : 'UNKNOWN';
        throw new GeminiProviderError('Gemini request failed', normalized.category === 'unknown_quota_limit' || normalized.category.endsWith('quota_exhausted') ? 'quota_exhausted' : normalized.category, { status, model: selectedModel, operation, providerStatus, normalized: { ...normalized, safeMessage: 'Gemini request failed', providerStatus } });
      }
      if (!json?.candidates?.length) throw new GeminiProviderError('Gemini returned no candidates', 'malformed_response');
      const usage = json.usageMetadata || null;
      return { json, usage, model: selectedModel, timestamp: now() };
    } catch (error) {
      if (error instanceof GeminiProviderError) throw error;
      const diagnostic = networkDiagnostic(error);
      throw new GeminiProviderError(error.name === 'AbortError' ? 'Gemini request timed out' : 'Gemini service unavailable', error.name === 'AbortError' ? 'timeout' : 'service_unavailable', { diagnostic });
    } finally { clearTimeout(timer); }
  };
  const structured = async (prompt, selectedModel = model, extra = {}, operation = 'structured') => {
    const generationConfig = { temperature: 0, responseMimeType: 'application/json', ...(boundedOutputTokenLimit == null ? {} : { maxOutputTokens: boundedOutputTokenLimit }) };
    const result = await call(selectedModel, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig, ...extra }, 60000, operation);
    const parsed = parseJson(textOf(result.json));
    if (!parsed) throw new GeminiProviderError('Gemini returned malformed structured output', 'malformed_response');
    return { parsed, ...result };
  };
  return {
    name: 'gemini',
    async discover(queries) {
      const result = await call(model, { contents: [{ role: 'user', parts: [{ text: `Search these queries on the public web and return only grounded results: ${queries.join('\n')}` }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0, maxOutputTokens: 1500 } }, 60000, 'discover');
      const grounding = result.json.candidates?.[0]?.groundingMetadata;
      const chunks = grounding?.groundingChunks || [];
      if (!grounding || !chunks.some((c) => c.web?.uri)) throw new GeminiProviderError('Gemini response has no grounding metadata', 'search_unavailable');
      return { executed: grounding.webSearchQueries || queries, links: chunks.filter((c) => c.web?.uri).map((c) => ({ url: c.web.uri, searchTitle: c.web.title || null, searchDomain: c.web.domain || null })), usage: result.usage, credits: 0, creditsBasis: 'provider_usage', provider: 'gemini', timestamp: result.timestamp };
    },
    async analyzePages(identity, categories, pages, { lang }) {
      const { parsed, usage, timestamp } = await structured(`Extract only exact, contiguous quotes and grounded findings about ${identity.name}. Use only these pages. Return JSON {"pages":[]}. Language: ${lang}. Pages: ${JSON.stringify(pages)}`, model, {}, 'analyzePages');
      return { pages: Array.isArray(parsed.pages) ? parsed.pages : [], parseOk: true, usage, credits: 0, creditsBasis: 'provider_usage', provider: 'gemini', timestamp };
    },
    async semanticValidate(items) {
      if (!items.length) return { results: [], usage: null, credits: 0, provider: 'gemini' };
      const { parsed, usage, timestamp } = await structured(`Judge whether each quote supports its statement. Return JSON {"results":[{"id":"","verdict":"supports|partially_supports|does_not_support|contradicts","rationale":"","overstated":false}]}. Items: ${JSON.stringify(items)}`, validationModel, {}, 'semanticValidate');
      return { results: Array.isArray(parsed.results) ? parsed.results.map((r) => ({ ...r, model: validationModel, timestamp })) : [], usage, credits: 0, creditsBasis: 'provider_usage', provider: 'gemini', timestamp };
    },
    async synthesize(org, findings, { lang }) {
      const { parsed, usage, timestamp } = await structured(`Summarize only these admitted findings for ${org.name} in ${lang}. Return JSON with conflicts, summary, opportunities. Findings: ${JSON.stringify(findings)}`, model, {}, 'synthesize');
      return { conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [], summary: typeof parsed.summary === 'string' ? parsed.summary : '', opportunities: parsed.opportunities || {}, usage, credits: 0, creditsBasis: 'provider_usage', provider: 'gemini', timestamp };
    },
    async health() { return { ok: !!key, provider: 'gemini', configured: !!key }; },
    async usage(result) { return result?.usage || null; },
  };
}
