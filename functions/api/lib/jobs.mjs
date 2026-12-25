import { randomUUID, createHash } from 'node:crypto';
import { getJson, getJsonWithEtag, writeJson, listJson, keys, newId, audit, ConcurrentModificationError } from './store.mjs';

export const JOB_STATUSES = ['queued', 'running', 'retrying', 'completed', 'failed', 'cancel_requested', 'cancelled'];
JOB_STATUSES.push('waiting_for_quota');
const MAX_RETRIES = 3;
export class LeaseConflictError extends Error { constructor(message = 'Worker lease conflict') { super(message); this.name = 'LeaseConflictError'; this.code = 'LEASE_CONFLICT'; } }
export async function findJobByIdempotency(organizationId, idempotencyKey) { return (await listJson(keys.jobsPrefix(), 500)).find((j) => j.idempotencyKey === idempotencyKey && j.organizationId === organizationId) || null; }
export async function createJob({ organizationId, researchRunId, createdBy, provider, idempotencyKey }) {
  const existing = await findJobByIdempotency(organizationId, idempotencyKey);
  if (existing) return existing;
  const now = new Date().toISOString();
  const jobId = process.env.STORAGE_BACKEND === 'sqlite' ? `job_${createHash('sha256').update(`${organizationId}\0${idempotencyKey}`).digest('hex').slice(0, 32)}` : newId('job');
  const job = { jobId, organizationId, researchRunId, createdBy: { id: createdBy.id, name: createdBy.name }, createdAt: now, updatedAt: now, status: 'queued', currentStep: null, completedSteps: [], failedSteps: [], retryCount: 0, idempotencyKey, leaseId: null, leaseOwner: null, leaseExpiresAt: null, provider: provider || process.env.AI_PROVIDER || 'openkbs', errorCode: null, errorMessage: null, completionTimestamp: null };
  await writeJson(keys.job(job.jobId), job, { createOnly: true });
  return job;
}
export async function getJob(jobId) { return getJson(keys.job(jobId)); }
export async function updateJob(jobId, change) {
  const current = await getJsonWithEtag(keys.job(jobId));
  if (!current.value) return null;
  const next = { ...current.value, ...change, updatedAt: new Date().toISOString() };
  return (await writeJson(keys.job(jobId), next, { etag: current.etag })).value;
}
export async function updateJobOwned(jobId, lease, change, now = new Date()) {
  const current = await getJsonWithEtag(keys.job(jobId)); const j = current.value;
  if (!j || !['running', 'cancel_requested'].includes(j.status) || j.leaseId !== lease.leaseId || j.leaseOwner !== lease.leaseOwner || !j.leaseExpiresAt || Date.parse(j.leaseExpiresAt) <= now.getTime()) throw new LeaseConflictError();
  if (j.status === 'cancel_requested' && change.status === 'completed') throw new LeaseConflictError('Cancellation prevents completion');
  const next = { ...j, ...change, updatedAt: now.toISOString() };
  return (await writeJson(keys.job(jobId), next, { etag: current.etag })).value;
}
export async function renewLease(jobId, lease, leaseMs = 300000, now = new Date()) { return updateJobOwned(jobId, lease, { leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString() }, now); }
export async function withLeaseWatchdog(jobId, lease, operation, { leaseMs = 300000, intervalMs = 30_000, now = () => new Date() } = {}) {
  let lost = false; let timer;
  const renew = async () => { try { await renewLease(jobId, lease, leaseMs, now()); } catch { lost = true; } };
  timer = setInterval(() => { renew().catch(() => { lost = true; }); }, Math.max(1000, Math.min(intervalMs, Math.floor(leaseMs / 2))));
  try { const result = await operation(() => lost); if (lost) throw new LeaseConflictError('Lease was lost during operation'); return result; } finally { clearInterval(timer); }
}
export async function pauseForQuota(jobId, lease, info, now = new Date()) { const current = await getJsonWithEtag(keys.job(jobId)); const j = current.value; if (!j || j.status !== 'running' || j.leaseId !== lease.leaseId || j.leaseOwner !== lease.leaseOwner || Date.parse(j.leaseExpiresAt) <= now.getTime()) throw new LeaseConflictError(); const next = { ...j, status: 'waiting_for_quota', waitingProvider: info.provider, waitingReason: info.category, nextAttemptAt: info.nextAttemptAt || null, quotaPeriod: info.quotaPeriod || null, lastProviderError: info.error, pauseCount: (j.pauseCount || 0) + 1, leaseId: null, leaseOwner: null, leaseExpiresAt: null, updatedAt: now.toISOString() }; return (await writeJson(keys.job(jobId), next, { etag: current.etag })).value; }
export async function resumeWaiting(jobId, now = new Date()) { const current = await getJsonWithEtag(keys.job(jobId)); const j = current.value; if (!j || j.status !== 'waiting_for_quota' || (j.nextAttemptAt && Date.parse(j.nextAttemptAt) > now.getTime())) return null; return (await writeJson(keys.job(jobId), { ...j, status: 'queued', updatedAt: now.toISOString() }, { etag: current.etag })).value; }
export async function claimJob(jobId, owner, leaseMs = 300000) {
  const current = await getJsonWithEtag(keys.job(jobId));
  const j = current.value;
  if (!j || !['queued', 'retrying', 'running'].includes(j.status) || (j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) > Date.now())) throw new ConcurrentModificationError(jobId);
  const leaseId = randomUUID();
  const next = { ...j, status: 'running', leaseId, leaseOwner: owner, leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString(), updatedAt: new Date().toISOString() };
  return (await writeJson(keys.job(jobId), next, { etag: current.etag })).value;
}
export async function requestCancel(job) { return updateJob(job.jobId, { status: job.status === 'queued' ? 'cancelled' : 'cancel_requested' }); }
export async function retryJob(job) { if (job.retryCount >= MAX_RETRIES) throw new Error('Retry limit reached'); return updateJob(job.jobId, { status: 'retrying', retryCount: job.retryCount + 1, errorCode: null, errorMessage: null, leaseId: null, leaseOwner: null, leaseExpiresAt: null }); }

export async function closeInterruptedPilot({ jobId, runId, actor, now = new Date() }) {
  const jobDoc = await getJsonWithEtag(keys.job(jobId));
  const job = jobDoc.value;
  if (!job || job.researchRunId !== runId || job.status !== 'running') throw new Error('Only the specified running pilot job can be closed.');
  if (job.leaseExpiresAt && Date.parse(job.leaseExpiresAt) > now.getTime()) throw new LeaseConflictError('The pilot worker lease is still active.');
  const runDoc = await getJsonWithEtag(keys.run(job.organizationId, runId));
  const run = runDoc.value;
  if (!run || run.orgId !== job.organizationId || run.sealed || run.status !== 'running' || run.config?.pilot !== true) throw new Error('Pilot run is not eligible for interrupted closure.');
  const [evidence, sources, hypotheses] = await Promise.all([
    getJson(keys.evidence(job.organizationId, runId), []), getJson(keys.sources(job.organizationId, runId), []), getJson(keys.hypotheses(job.organizationId, runId), []),
  ]);
  if (evidence.length || sources.length || hypotheses.length) throw new Error('Interrupted pilot has persisted research output; manual review is required.');
  const closedAt = now.toISOString();
  const closedRun = { ...run, status: 'failed', completedAt: closedAt, limitations: [...(run.limitations || []), 'Pilot closed after worker interruption; provider outcome remained unknown.'] };
  const closedJob = { ...job, status: 'failed', errorCode: 'PILOT_INTERRUPTED', errorMessage: 'Pilot closed safely after an expired worker lease.', leaseId: null, leaseOwner: null, leaseExpiresAt: null, completionTimestamp: closedAt, updatedAt: closedAt };
  const runWrite = await writeJson(keys.run(job.organizationId, runId), closedRun, { etag: runDoc.etag });
  try { await writeJson(keys.job(jobId), closedJob, { etag: jobDoc.etag }); }
  catch (error) {
    try { await writeJson(keys.run(job.organizationId, runId), run, { etag: runWrite.etag }); } catch { /* preserve the original error; operator must inspect */ }
    throw error;
  }
  await audit(job.organizationId, actor, 'pilot_interrupted_closed', { jobId, runId, reason: 'expired_lease_unknown_provider_outcome', tavilyReservationPreserved: run.config?.providerBudget?.tavily ?? null });
  return { job: closedJob, run: closedRun };
}
