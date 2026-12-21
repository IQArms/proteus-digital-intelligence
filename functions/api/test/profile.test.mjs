// Automated tests. All data here is SYNTHETIC and exists only for testing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capabilityMap, exportCsv } from '../lib/profile.mjs';
import { registrableDomain } from '../lib/site-scan.mjs';
import { DEFAULT_SETTINGS } from '../lib/categories.mjs';

const run = { config: { categories: ['ai', 'technology', 'innovation'] }, steps: [{ categoryId: 'innovation', status: 'failed' }], gaps: { ai: ['SYNTHETIC gap'] }, opportunities: {} };
const ev = (id, category, evidenceType, verificationStatus, flags = []) => ({
  id, orgId: 'org_synthetic', runId: 'run_synthetic', category, finding: `SYNTHETIC finding ${id}`, evidenceType, verificationStatus,
  flags, sourceIds: flags.includes('unsupported') ? [] : ['src_1'], reviewerComments: [], reliability: { tier: 'official' },
});

test('capability map: statuses without scores', () => {
  const map = capabilityMap(DEFAULT_SETTINGS, run, [
    ev('e1', 'ai', 'observed_fact', 'unverified'),
    ev('e2', 'technology', 'ai_inference', 'unverified', ['unsupported']),
  ]);
  const by = Object.fromEntries(map.map((c) => [c.id, c]));
  assert.equal(by.ai.status, 'evidence_available');
  assert.equal(by.technology.status, 'further_assessment_required');
  assert.equal(by.innovation.status, 'further_assessment_required'); // failed step, no evidence
  assert.ok(!('score' in by.ai));
});

test('capability map: no evidence means not publicly observable; rejected findings do not count', () => {
  const map = capabilityMap(DEFAULT_SETTINGS, { ...run, steps: [] }, [ev('e3', 'ai', 'observed_fact', 'rejected')]);
  assert.equal(map.find((c) => c.id === 'ai').status, 'not_publicly_observable');
  assert.equal(map.find((c) => c.id === 'ai').counts.rejected, 1);
});

test('CSV export escapes quotes and neutralises formulas', () => {
  const e = { ...ev('e4', 'ai', 'organizational_claim', 'verified'), finding: '=HYPERLINK("x")' };
  const csv = exportCsv([e], run);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.split('\r\n')[0].includes('evidenceId,organizationId,researchRunId'));
});

test('registrable domain', () => {
  assert.equal(registrableDomain('www.example.hu'), 'example.hu');
  assert.equal(registrableDomain('portal.agency.gov.hu'), 'agency.gov.hu');
  assert.equal(registrableDomain('shop.example.co.uk'), 'example.co.uk');
});
