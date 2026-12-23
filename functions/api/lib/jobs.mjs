import { randomUUID, createHash } from 'node:crypto';
import { getJson, getJsonWithEtag, writeJson, listJson, keys, newId, ConcurrentModificationError } from './store.mjs';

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
