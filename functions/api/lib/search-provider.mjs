import { defaultProvider } from './provider.mjs';
import { createTavilyProvider } from './providers/tavily.mjs';

export const defaultSearchProvider = process.env.SEARCH_PROVIDER === 'tavily' ? createTavilyProvider() : process.env.SEARCH_PROVIDER === 'mock' ? { name: 'mock', discover: async () => ({ executed: [], links: [], usage: null, credits: 0 }) } : { name: 'openkbs', discover: defaultProvider.discover, usage: defaultProvider.usage };
