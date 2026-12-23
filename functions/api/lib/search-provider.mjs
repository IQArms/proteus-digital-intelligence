import { defaultProvider } from './provider.mjs';
import { createTavilyProvider } from './providers/tavily.mjs';

export const SEARCH_PROVIDER_VALUES = Object.freeze(['openkbs', 'tavily', 'mock']);
const mockSearchProvider = { name: 'mock', discover: async () => ({ executed: [], links: [], usage: null, credits: 0 }) };
export function createConfiguredSearchProvider(env = process.env) {
  const value = env.SEARCH_PROVIDER;
  const localPilot = env.STORAGE_BACKEND === 'sqlite' || env.LOCAL_PILOT_MODE === 'true';
  if (!value) {
    if (localPilot) throw new Error('SEARCH_PROVIDER must be explicitly configured in local pilot mode');
    return { name: 'openkbs', discover: defaultProvider.discover, usage: defaultProvider.usage };
  }
  if (!SEARCH_PROVIDER_VALUES.includes(value)) throw new Error(`Unknown SEARCH_PROVIDER: ${value}`);
  if (value === 'tavily') return createTavilyProvider({ env });
  if (value === 'mock') return mockSearchProvider;
  return { name: 'openkbs', discover: defaultProvider.discover, usage: defaultProvider.usage };
}
export const defaultSearchProvider = createConfiguredSearchProvider();
