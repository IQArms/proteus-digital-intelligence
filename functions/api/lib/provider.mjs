// AI provider boundary. Providers return the existing search.mjs result shapes;
// evidence admission and human review remain in engine.mjs and review.mjs.
import { discover, analyzePages, semanticValidate, synthesize } from './search.mjs';
import { createGeminiProvider } from './providers/gemini.mjs';

export const AI_PROVIDER_OPERATIONS = Object.freeze([
  'discover', 'analyzePages', 'semanticValidate', 'synthesize', 'health', 'usage',
]);

export function createOpenKbsProvider() {
  return {
    name: 'openkbs', discover, analyzePages, semanticValidate, synthesize,
    async health() { return { ok: true, provider: 'openkbs' }; },
    async usage(result) { return result?.usage || null; },
  };
}

export function createMockProvider(overrides = {}) {
  const empty = async () => ({ usage: null, credits: 0, creditsBasis: 'synthetic' });
  return {
    name: 'mock',
    discover: overrides.discover || (async () => ({ executed: [], links: [], ...await empty() })),
    analyzePages: overrides.analyzePages || (async () => ({ pages: [], parseOk: true, ...await empty() })),
    semanticValidate: overrides.semanticValidate || (async () => ({ results: [], ...await empty() })),
    synthesize: overrides.synthesize || (async () => ({ conflicts: [], summary: '', opportunities: {}, ...await empty() })),
    health: overrides.health || (async () => ({ ok: true, provider: 'mock' })),
    usage: overrides.usage || (async (result) => result?.usage || null),
  };
}

export function assertProvider(provider) {
  for (const operation of AI_PROVIDER_OPERATIONS) {
    if (typeof provider?.[operation] !== 'function') throw new TypeError(`AI provider missing ${operation}()`);
  }
  return provider;
}

export const AI_PROVIDER_VALUES = Object.freeze(['openkbs', 'gemini', 'mock']);
export function createConfiguredAIProvider(env = process.env) {
  const value = env.AI_PROVIDER;
  const localPilot = env.STORAGE_BACKEND === 'sqlite' || env.LOCAL_PILOT_MODE === 'true';
  if (!value) {
    if (localPilot) throw new Error('AI_PROVIDER must be explicitly configured in local pilot mode');
    return createOpenKbsProvider();
  }
  if (!AI_PROVIDER_VALUES.includes(value)) throw new Error(`Unknown AI_PROVIDER: ${value}`);
  return value === 'mock' ? createMockProvider() : value === 'gemini' ? createGeminiProvider({ env }) : createOpenKbsProvider();
}

export const defaultProvider = assertProvider(createConfiguredAIProvider());
