import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, selectCategories } from '../lib/categories.mjs';
import { startRun } from '../lib/engine.mjs';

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
