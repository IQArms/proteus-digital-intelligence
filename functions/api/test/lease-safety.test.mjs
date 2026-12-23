import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { createJob, claimJob, updateJob, updateJobOwned, renewLease, LeaseConflictError } = await import('../lib/jobs.mjs');

test('valid owner can update and renew, stale owner cannot', async () => {
  const j = await createJob({ organizationId: 'lease-org', researchRunId: 'r', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'lease-1' });
  const claimed = await claimJob(j.jobId, 'w1', 10000); const lease = { leaseId: claimed.leaseId, leaseOwner: 'w1' };
  const updated = await updateJobOwned(j.jobId, lease, { currentStep: 'site' }); assert.equal(updated.currentStep, 'site');
  await assert.rejects(() => updateJobOwned(j.jobId, { leaseId: 'wrong', leaseOwner: 'w2' }, { currentStep: 'bad' }), LeaseConflictError);
  const renewed = await renewLease(j.jobId, lease, 10000); assert.ok(Date.parse(renewed.leaseExpiresAt) > Date.now());
});

test('expired lease cannot renew or update', async () => {
  const j = await createJob({ organizationId: 'lease-org', researchRunId: 'r', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'lease-2' });
  const claimed = await claimJob(j.jobId, 'w1', 10000); const lease = { leaseId: claimed.leaseId, leaseOwner: 'w1' };
  await updateJob(j.jobId, { leaseExpiresAt: new Date(0).toISOString() });
  await assert.rejects(() => renewLease(j.jobId, lease), LeaseConflictError);
});
