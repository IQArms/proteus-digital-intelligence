import { randomUUID } from 'node:crypto';
import { getJson, listJson, keys } from './lib/store.mjs';
import { claimJob, updateJob, updateJobOwned, LeaseConflictError } from './lib/jobs.mjs';
import { runNextStep } from './lib/engine.mjs';
import { DEFAULT_SETTINGS } from './lib/categories.mjs';
import { defaultProvider } from './lib/provider.mjs';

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
      const result = await runNextStep(org, claimed.researchRunId, settings, { id: claimed.createdBy.id, name: claimed.createdBy.name, role: 'analyst', orgIds: [org.id] }, { searchProvider: provider });
      const next = result?.steps?.find((s) => s.status === 'pending');
      if (!next) return updateJobOwned(current.jobId, lease, { status: 'completed', currentStep: null, completionTimestamp: new Date().toISOString(), leaseId: null, leaseOwner: null, leaseExpiresAt: null });
      current = await updateJobOwned(current.jobId, lease, { completedSteps: result.steps.filter((s) => s.status === 'completed').map((s) => s.id), currentStep: next.id });
      if (current.status === 'cancel_requested') return updateJobOwned(current.jobId, lease, { status: 'cancelled', leaseId: null, leaseOwner: null, leaseExpiresAt: null });
    }
  } catch (error) { if (error instanceof LeaseConflictError) throw error; try { return await updateJobOwned(current.jobId, lease, { status: 'failed', errorCode: error.code || 'WORKER_ERROR', errorMessage: 'Research worker failed safely.', leaseId: null, leaseOwner: null, leaseExpiresAt: null }); } catch (leaseError) { throw leaseError; } }
}

export async function recoverQueuedJobs({ settings, provider } = {}) { const jobs = await listJson(keys.jobsPrefix(), 500); return Promise.all(jobs.filter((j) => ['queued', 'retrying'].includes(j.status) || (j.status === 'running' && j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) <= Date.now())).map((j) => processJob(j, { settings, provider }))); }

if (import.meta.url === `file://${process.argv[1]?.replaceAll('\\', '/')}`) {
  const s = await getJson(keys.settings(), {});
  const settings = { ...DEFAULT_SETTINGS, ...s };
  setInterval(() => recoverQueuedJobs({ settings, provider: defaultProvider }).catch((e) => console.error('worker recovery failed', e.message)), 5000);
}
