import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getJson, listJson, keys } from './lib/store.mjs';
import { claimJob, updateJob, updateJobOwned, pauseForQuota, resumeWaiting, withLeaseWatchdog, LeaseConflictError } from './lib/jobs.mjs';
import { runNextStep } from './lib/engine.mjs';
import { DEFAULT_SETTINGS } from './lib/categories.mjs';
import { defaultProvider } from './lib/provider.mjs';
import { defaultSearchProvider } from './lib/search-provider.mjs';
import { acquireLocalWorkerLock } from './lib/local-worker-lock.mjs';

export async function processJob(job, { owner = `worker-${randomUUID()}`, settings, provider } = {}) {
  const claimed = await claimJob(job.jobId, owner);
  const org = await getJson(keys.org(claimed.organizationId));
  const run = await getJson(keys.run(claimed.organizationId, claimed.researchRunId));
  if (!org || !run || run.sealed) return updateJob(claimed.jobId, { status: 'failed', errorCode: 'INVALID_RUN', errorMessage: 'Research run is unavailable or sealed.' });
  let current = claimed;
  const lease = { leaseId: claimed.leaseId, leaseOwner: claimed.leaseOwner };
  try {
    while (true) {
      current = await updateJobOwned(current.jobId, lease, { currentStep: run.steps.find((s) => s.status === 'pending')?.id || null });
      const result = await withLeaseWatchdog(current.jobId, lease, () => runNextStep(org, claimed.researchRunId, settings, { id: claimed.createdBy.id, name: claimed.createdBy.name, role: 'analyst', orgIds: [org.id] }, { aiProvider: provider || defaultProvider, searchProvider: defaultSearchProvider }));
      const next = result?.steps?.find((s) => s.status === 'pending');
      if (!next) return updateJobOwned(current.jobId, lease, { status: 'completed', currentStep: null, completionTimestamp: new Date().toISOString(), leaseId: null, leaseOwner: null, leaseExpiresAt: null });
      current = await updateJobOwned(current.jobId, lease, { completedSteps: result.steps.filter((s) => s.status === 'completed').map((s) => s.id), currentStep: next.id });
      if (current.status === 'cancel_requested') return updateJobOwned(current.jobId, lease, { status: 'cancelled', leaseId: null, leaseOwner: null, leaseExpiresAt: null });
    }
  } catch (error) { if (error instanceof LeaseConflictError) throw error; const normalized = error.normalized || error.details?.normalized; if (normalized?.retryable && !['invalid_configuration'].includes(normalized.category)) { const delay = normalized.retryAfterMs ?? Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(current.pauseCount || 0, 10)); return pauseForQuota(current.jobId, lease, { provider: normalized.provider, category: normalized.category, nextAttemptAt: new Date(Date.now() + delay).toISOString(), error: normalized.safeMessage }); } try { return await updateJobOwned(current.jobId, lease, { status: 'failed', errorCode: error.code || 'WORKER_ERROR', errorMessage: 'Research worker failed safely.', leaseId: null, leaseOwner: null, leaseExpiresAt: null }); } catch (leaseError) { throw leaseError; } }
}

export async function recoverQueuedJobs({ settings, provider } = {}) { const jobs = await listJson(keys.jobsPrefix(), 500); const eligible = []; for (const j of jobs) { if (j.status === 'waiting_for_quota') { const resumed = await resumeWaiting(j.jobId); if (resumed) eligible.push(resumed); } else if (['queued', 'retrying'].includes(j.status) || (j.status === 'running' && j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) <= Date.now())) eligible.push(j); } return Promise.all(eligible.map((j) => processJob(j, { settings, provider }))); }

export const isDirectWorkerExecution = (argvPath, moduleUrl = import.meta.url) => Boolean(argvPath) && pathToFileURL(resolve(argvPath)).href === moduleUrl;

export function startWorker({ settings, provider = defaultProvider, intervalMs = 5000, lockPath = process.env.WORKER_LOCK_PATH, recover = recoverQueuedJobs } = {}) {
  const resolvedSettings = settings || DEFAULT_SETTINGS;
  const lock = lockPath ? acquireLocalWorkerLock(lockPath) : null;
  let stopping = false;
  const tick = () => stopping ? Promise.resolve([]) : recover({ settings: resolvedSettings, provider });
  const timer = setInterval(() => { tick().catch((e) => console.error('worker recovery failed', e.message)); }, intervalMs);
  const stop = () => { if (stopping) return; stopping = true; clearInterval(timer); if (lock) lock.release(); };
  return { tick, stop };
}

if (isDirectWorkerExecution(process.argv[1])) {
  const s = await getJson(keys.settings(), {});
  const settings = { ...DEFAULT_SETTINGS, ...s };
  const worker = startWorker({ settings });
  const stop = () => { worker.stop(); process.exitCode = 0; };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  process.once('exit', () => worker.stop());
}
