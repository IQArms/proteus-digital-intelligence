import test from 'node:test';
import assert from 'node:assert/strict';
const { startRun, runNextStep } = await import('../lib/engine.mjs');
const { getJson, writeJson, keys } = await import('../lib/store.mjs');
const { ResearchUnavailableError } = await import('../lib/search.mjs');
const { DEFAULT_SETTINGS } = await import('../lib/categories.mjs');

const setup = async (searchProvider) => {
  const org = { id: `org-discovery-${Date.now()}-${Math.random()}`, name: 'Synthetic', website: 'https://synthetic.example', country: 'HU', lastRunId: null };
  await writeJson(keys.org(org.id), org, { createOnly: true });
  const cat = DEFAULT_SETTINGS.categories.find((c) => c.id === 'data_governance');
  const run = await startRun(org, { id: 'operator', name: 'Operator' }, { ...DEFAULT_SETTINGS, categories: [cat] }, 'hu', { categories: [cat], pilot: true });
  const current = await getJson(keys.run(org.id, run.id));
  current.steps = current.steps.map((s) => s.id === 'site' ? { ...s, status: 'done' } : s);
  current.identity = { name: org.name, domain: 'synthetic.example' };
  current.queryPlan = [{ id: 'data_governance:1', categoryId: 'data_governance', query: 'synthetic governance' }];
  await writeJson(keys.run(org.id, run.id), current);
  return { org, run, searchProvider };
};

const ai = { name: 'gemini', async analyzePages() { return { pages: [], parseOk: true, usage: null, credits: 0 }; }, async semanticValidate() { return { results: [], usage: null, credits: 0 }; }, async synthesize() { return { conflicts: [], summary: '', opportunities: {}, usage: null, credits: 0 }; } };

test('mocked discovery success persists result, step completion and budget', async () => {
  let calls = 0;
  const fixture = await setup({ name: 'tavily', async discover() { calls++; return { executed: ['synthetic governance'], links: [], usage: { provider: 'tavily', requests: 1 }, credits: 1, creditsBasis: 'tavily_request', provider: 'tavily' }; } });
  const result = await runNextStep(fixture.org, fixture.run.id, DEFAULT_SETTINGS, { id: 'operator' }, { searchProvider: fixture.searchProvider, aiProvider: ai });
  const persisted = await getJson(keys.run(fixture.org.id, fixture.run.id));
  assert.equal(calls, 1);
  assert.equal(result.steps.find((s) => s.id === 'disc:data_governance').status, 'done');
  assert.equal(persisted.steps.find((s) => s.id === 'disc:data_governance').status, 'done');
  assert.equal(persisted.config.providerBudget.tavily, 1);
  assert.equal(persisted.usage.calls[0].role, 'discovery');
});

test('mocked Tavily failure reaches a persisted terminal step with safe diagnostics without refund', async () => {
  let calls = 0;
  const fixture = await setup({ name: 'tavily', async discover() { calls++; const e = new ResearchUnavailableError('synthetic unavailable'); e.code = 'network_failure'; e.details = { diagnostic: { provider: 'tavily', operation: 'discover', normalizedCategory: 'network_failure', errorName: 'Error', networkCode: 'ECONNRESET', failurePhase: 'FETCH_FAILURE' } }; throw e; } });
  const result = await runNextStep(fixture.org, fixture.run.id, DEFAULT_SETTINGS, { id: 'operator' }, { searchProvider: fixture.searchProvider, aiProvider: ai });
  const persisted = await getJson(keys.run(fixture.org.id, fixture.run.id));
  assert.equal(calls, 1);
  assert.equal(result.steps.find((s) => s.id === 'disc:data_governance').status, 'failed');
  assert.equal(persisted.steps.find((s) => s.id === 'disc:data_governance').status, 'failed');
  assert.equal(persisted.config.providerBudget.tavily, 1);
  assert.deepEqual(persisted.steps.find((s) => s.id === 'disc:data_governance').diagnostic, { provider: 'tavily', operation: 'discover', normalizedCategory: 'network_failure', errorName: 'Error', networkCode: 'ECONNRESET', failurePhase: 'FETCH_FAILURE' });
  assert.doesNotMatch(JSON.stringify(persisted), /synthetic unavailable|Authorization|TAVILY_API_KEY/);
});
