import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { createJob, getJob, claimJob, requestCancel, retryJob, closeInterruptedPilot } = await import('../lib/jobs.mjs');
const { writeJson, getJson, keys, listJson } = await import('../lib/store.mjs');

test('job creation is durable and idempotent', async () => {
  const a = await createJob({ organizationId: 'org1', researchRunId: 'run1', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-1', provider: 'mock' });
  const b = await createJob({ organizationId: 'org1', researchRunId: 'run2', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-1', provider: 'mock' });
  assert.equal(a.jobId, b.jobId); assert.equal((await getJob(a.jobId)).status, 'queued');
});

test('only one atomic claim succeeds while lease is valid', async () => {
  const j = await createJob({ organizationId: 'org2', researchRunId: 'run2', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-2', provider: 'mock' });
  const one = await claimJob(j.jobId, 'worker-1', 10000);
  await assert.rejects(() => claimJob(j.jobId, 'worker-2'), /Concurrent/);
  assert.equal(one.leaseOwner, 'worker-1');
});

test('cancellation and bounded retry preserve job state', async () => {
  const j = await createJob({ organizationId: 'org3', researchRunId: 'run3', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-3', provider: 'mock' });
  assert.equal((await requestCancel(j)).status, 'cancelled');
  const failed = { ...j, status: 'failed' }; const retried = await retryJob(failed); assert.equal(retried.status, 'retrying'); assert.equal(retried.retryCount, 1);
});

test('interrupted pilot closure is conditional, terminal and budget-preserving', async () => {
  const orgId = 'org-close-test', runId = 'run-close-test';
  await writeJson(keys.org(orgId), { id: orgId, name: 'Synthetic', website: 'https://synthetic.example', lastRunId: runId });
  const j = await createJob({ organizationId: orgId, researchRunId: runId, createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'close-1', provider: 'gemini' });
  const claimed = await claimJob(j.jobId, 'dead-worker', 1);
  const run = { id: runId, orgId, status: 'running', sealed: false, config: { pilot: true, providerBudget: { tavily: 1, gemini: 0, maxTavily: 1, maxGemini: 3 } }, limitations: [], steps: [] };
  await writeJson(keys.run(orgId, runId), run);
  const closed = await closeInterruptedPilot({ jobId: claimed.jobId, runId, actor: { id: 'admin', name: 'Admin', role: 'admin' }, now: new Date(Date.now() + 10) });
  assert.equal(closed.job.status, 'failed');
  assert.equal(closed.job.errorCode, 'PILOT_INTERRUPTED');
  assert.equal(closed.run.status, 'failed');
  assert.equal(closed.run.config.providerBudget.tavily, 1);
  assert.equal((await getJob(j.jobId)).leaseId, null);
  assert.equal((await getJson(keys.run(orgId, runId))).status, 'failed');
  assert.equal((await listJson(keys.auditPrefix(orgId))).some((x) => x.event === 'pilot_interrupted_closed'), true);
});
