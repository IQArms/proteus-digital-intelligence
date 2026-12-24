import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, selectCategories } from '../lib/categories.mjs';
import { startRun } from '../lib/engine.mjs';
import { getJson, writeJson, keys } from '../lib/store.mjs';
import { runNextStep } from '../lib/engine.mjs';

const settings = { ...DEFAULT_SETTINGS, categories: DEFAULT_SETTINGS.categories.map((c) => ({ ...c })) };

test('pilot accepts one enabled existing category', () => {
  const selected = selectCategories(settings, { pilot: true, categories: ['data_governance'] });
  assert.deepEqual(selected.categories.map((c) => c.id), ['data_governance']);
  assert.equal(selected.pilot, true);
});

test('pilot rejects unknown, duplicate, empty and multiple categories', () => {
  for (const categories of [[], ['unknown'], ['ai', 'ai'], ['ai', 'data_governance']]) {
    assert.throws(() => selectCategories(settings, { pilot: true, categories }), /category|Duplicate|non-empty/i);
  }
});

test('pilot rejects disabled categories and normal mode retains all enabled categories', () => {
  const disabled = { ...settings, categories: settings.categories.map((c) => c.id === 'ai' ? { ...c, enabled: false } : c) };
  assert.throws(() => selectCategories(disabled, { pilot: true, categories: ['ai'] }), /Disabled/);
  const normal = selectCategories(disabled, {});
  assert.equal(normal.pilot, false);
  assert.equal(normal.categories.length, 6);
});

test('pilot run durably records partial scope and bounded provider budget', async () => {
  const run = await startRun(
    { id: `pilot-org-${Date.now()}`, lastRunId: null },
    { id: 'synthetic-operator', name: 'Synthetic operator' },
    { ...settings, categories: [settings.categories.find((c) => c.id === 'data_governance')] },
    'en',
    { categories: [settings.categories.find((c) => c.id === 'data_governance')], pilot: true },
  );
  assert.deepEqual(run.config.categories, ['data_governance']);
  assert.equal(run.config.pilot, true);
  assert.equal(run.pilot.partial, true);
  assert.deepEqual(run.pilot.unexecutedCategories, []);
  assert.deepEqual(run.config.providerBudget, { tavily: 0, gemini: 0, maxTavily: 1, maxGemini: 3 });
});

async function pilotFixture(searchProvider, aiProvider = { name: 'gemini', async analyzePages() { return { pages: [], parseOk: true, usage: null, credits: 0 }; }, async semanticValidate() { return { results: [], usage: null, credits: 0 }; }, async synthesize() { return { conflicts: [], summary: '', opportunities: {}, usage: null, credits: 0 }; } }) {
  const org = { id: `budget-org-${Date.now()}-${Math.random()}`, name: 'Synthetic', website: 'https://synthetic.example', lastRunId: null };
  await writeJson(keys.org(org.id), org, { createOnly: true });
  const cat = settings.categories.find((c) => c.id === 'data_governance');
  const run = await startRun(org, { id: 'operator', name: 'Operator' }, { ...settings, categories: [cat] }, 'en', { categories: [cat], pilot: true });
  const current = await getJson(keys.run(org.id, run.id));
  current.steps = current.steps.map((s) => s.id === 'site' ? { ...s, status: 'done' } : s);
  current.identity = { name: 'Synthetic' };
  current.queryPlan = [{ id: 'q1', categoryId: 'data_governance', query: 'synthetic governance' }];
  await writeJson(keys.run(org.id, run.id), current);
  return { org, runId: run.id, searchProvider, aiProvider };
}

test('worker restart preserves Tavily reservation and blocks a duplicate request', async () => {
  let calls = 0;
  const fixture = await pilotFixture({ name: 'tavily', async discover() { calls++; return { executed: [], links: [], credits: 0 }; } });
  await runNextStep(fixture.org, fixture.runId, settings, { id: 'worker-a' }, { searchProvider: fixture.searchProvider, aiProvider: fixture.aiProvider });
  const afterFirst = await getJson(keys.run(fixture.org.id, fixture.runId));
  const reset = { ...afterFirst, steps: afterFirst.steps.map((s) => s.id === 'disc:data_governance' ? { ...s, status: 'pending', lock: null, finishedAt: null } : s) };
  await writeJson(keys.run(fixture.org.id, fixture.runId), reset);
  await runNextStep(fixture.org, fixture.runId, settings, { id: 'worker-b' }, { searchProvider: fixture.searchProvider, aiProvider: fixture.aiProvider });
  const final = await getJson(keys.run(fixture.org.id, fixture.runId));
  assert.equal(calls, 1);
  assert.equal(final.config.providerBudget.tavily, 1);
  assert.equal(final.config.categories[0], 'data_governance');
  assert.equal(final.pilot.partial, true);
});

test('unknown provider outcome consumes the reservation and is not replayed', async () => {
  let calls = 0;
  const fixture = await pilotFixture({ name: 'tavily', async discover() { calls++; throw new Error('synthetic network failure after dispatch'); } });
  await runNextStep(fixture.org, fixture.runId, settings, { id: 'worker-a' }, { searchProvider: fixture.searchProvider, aiProvider: fixture.aiProvider });
  const afterFailure = await getJson(keys.run(fixture.org.id, fixture.runId));
  const reset = { ...afterFailure, steps: afterFailure.steps.map((s) => s.id === 'disc:data_governance' ? { ...s, status: 'pending', lock: null, finishedAt: null, error: null } : s) };
  await writeJson(keys.run(fixture.org.id, fixture.runId), reset);
  await runNextStep(fixture.org, fixture.runId, settings, { id: 'worker-b' }, { searchProvider: fixture.searchProvider, aiProvider: fixture.aiProvider });
  const final = await getJson(keys.run(fixture.org.id, fixture.runId));
  assert.equal(calls, 1);
  assert.equal(final.config.providerBudget.tavily, 1);
  assert.equal(final.steps.find((s) => s.id === 'disc:data_governance').status, 'failed');
});
