import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { createJob, getJob, claimJob, requestCancel, retryJob } = await import('../lib/jobs.mjs');

test('job creation is durable and idempotent', async () => {
  const a = await createJob({ organizationId: 'org1', researchRunId: 'run1', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-1', provider: 'mock' });
  const b = await createJob({ organizationId: 'org1', researchRunId: 'run2', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-1', provider: 'mock' });
  assert.equal(a.jobId, b.jobId); assert.equal((await getJob(a.jobId)).status, 'queued');
});

test('only one atomic claim succeeds and stale lease can be recovered', async () => {
  const j = await createJob({ organizationId: 'org2', researchRunId: 'run2', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-2', provider: 'mock' });
  const one = await claimJob(j.jobId, 'worker-1', 1);
  await assert.rejects(() => claimJob(j.jobId, 'worker-2'), /Concurrent/);
  await new Promise((r) => setTimeout(r, 5));
  const two = await claimJob(j.jobId, 'worker-2'); assert.notEqual(one.leaseId, two.leaseId); assert.equal(two.leaseOwner, 'worker-2');
});

test('cancellation and bounded retry preserve job state', async () => {
  const j = await createJob({ organizationId: 'org3', researchRunId: 'run3', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'key-3', provider: 'mock' });
  assert.equal((await requestCancel(j)).status, 'cancelled');
  const failed = { ...j, status: 'failed' }; const retried = await retryJob(failed); assert.equal(retried.status, 'retrying'); assert.equal(retried.retryCount, 1);
});
