import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { createJob, claimJob, pauseForQuota, resumeWaiting, getJob } = await import('../lib/jobs.mjs');

test('quota pause persists waiting state and resumes only when eligible', async () => {
  const j = await createJob({ organizationId: 'wait-org', researchRunId: 'run', createdBy: { id: 'u', name: 'U' }, idempotencyKey: 'wait-1' });
  const c = await claimJob(j.jobId, 'worker');
  const paused = await pauseForQuota(j.jobId, { leaseId: c.leaseId, leaseOwner: c.leaseOwner }, { provider: 'gemini', category: 'rate_limited', nextAttemptAt: new Date(Date.now() + 60000).toISOString(), error: 'rate limited' });
  assert.equal(paused.status, 'waiting_for_quota'); assert.equal((await resumeWaiting(j.jobId)), null);
  const forced = await getJob(j.jobId); forced.nextAttemptAt = new Date(0).toISOString();
  await (await import('../lib/store.mjs')).writeJson((await import('../lib/store.mjs')).keys.job(j.jobId), forced, { etag: (await (await import('../lib/store.mjs')).getJsonWithEtag((await import('../lib/store.mjs')).keys.job(j.jobId))).etag });
  assert.equal((await resumeWaiting(j.jobId)).status, 'queued');
});
