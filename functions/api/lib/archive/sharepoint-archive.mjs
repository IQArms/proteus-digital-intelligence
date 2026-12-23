import { createHash } from 'node:crypto';

export const ARCHIVE_SCHEMA_VERSION = 'proteus-pillar2/sharepoint-archive/1';
export const ARCHIVE_STATES = ['pending', 'uploading', 'verifying', 'archived', 'failed', 'conflict'];

const json = (value) => JSON.stringify(value, Object.keys(value || {}).sort());
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const safeName = (value) => String(value).replace(/[^a-zA-Z0-9._-]/g, '_');

export function archiveIdentity({ organizationId, researchRunId, archiveSchemaVersion = ARCHIVE_SCHEMA_VERSION }) {
  return `${organizationId}/${researchRunId}/${archiveSchemaVersion}`;
}

export function archivePath({ organizationId, researchRunId, archiveSchemaVersion = ARCHIVE_SCHEMA_VERSION, root = 'proteus-archives' }) {
  return `${String(root).replace(/^\/|\/$/g, '')}/${safeName(organizationId)}/${safeName(researchRunId)}/${safeName(archiveSchemaVersion)}`;
}

function assertArchivable({ org, run, evidence, sources }) {
  if (!org?.id || !run?.id) throw new Error('Archive requires an organization and research run.');
  if (run.orgId && run.orgId !== org.id) throw new Error('Organization isolation violation.');
  if (!run.sealed || !run.sealedAt) throw new Error('Only sealed research runs may be archived.');
  if (!['completed', 'completed_with_limitations'].includes(run.status)) throw new Error('Research run is incomplete.');
  if (!Array.isArray(evidence) || !Array.isArray(sources)) throw new Error('Required provenance records are missing.');
  for (const source of sources) if (!source?.id || !source?.url) throw new Error('Source provenance is incomplete.');
}

export function createArchivePackage({ org, run, evidence, sources, hypotheses = [], reviews = [], audit = [], now = new Date() }) {
  assertArchivable({ org, run, evidence, sources });
  const files = {
    'research-run.json': run,
    'sources.json': sources,
    'evidence.json': evidence,
    'hypotheses.json': hypotheses,
    'reviews.json': reviews,
    'audit.json': audit,
  };
  const inventory = Object.fromEntries(Object.entries(files).map(([name, value]) => {
    const content = json(value);
    return [name, { sha256: sha256(content), bytes: Buffer.byteLength(content), content }];
  }));
  const manifest = {
    archiveSchemaVersion: ARCHIVE_SCHEMA_VERSION,
    archiveIdentity: archiveIdentity({ organizationId: org.id, researchRunId: run.id }),
    organizationId: org.id,
    researchRunId: run.id,
    createdAt: now.toISOString(),
    sealingTimestamp: run.sealedAt,
    methodologyVersion: run.methodologyVersion || null,
    status: 'pending',
    files: Object.fromEntries(Object.entries(inventory).map(([name, item]) => [name, { sha256: item.sha256, bytes: item.bytes }])),
  };
  const manifestContent = json(manifest);
  return {
    identity: manifest.archiveIdentity,
    path: archivePath({ organizationId: org.id, researchRunId: run.id }),
    manifest: { ...manifest, sha256: sha256(manifestContent) },
    files: { 'manifest.json': manifestContent, ...Object.fromEntries(Object.entries(inventory).map(([name, item]) => [name, item.content])) },
  };
}

export function createGraphArchiveClient({ fetchImpl = globalThis.fetch, tokenProvider, siteId, driveId, root = 'proteus-archives', enabled = false, retry = {} } = {}) {
  const maxAttempts = Math.max(1, Math.min(3, retry.maxAttempts || 3));
  async function request(url, init = {}) {
    if (!enabled) throw new Error('SharePoint archive integration is disabled.');
    if (!tokenProvider) throw new Error('SharePoint archive token provider is not configured.');
    let last;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const token = await tokenProvider();
      const response = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${token}` } });
      if (response.status !== 401 && response.status !== 429 && response.status < 500) return response;
      last = response;
      const retryAfter = Number(response.headers?.get?.('retry-after') || 0);
      if (attempt < maxAttempts && retryAfter > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(retryAfter * 1000, 30_000)));
    }
    return last;
  }
  const base = `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/root:/${String(root).replace(/^\/|\/$/g, '')}`;
  return {
    async readArchive(path) {
      const response = await request(`${base}/${path}:/content`);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`SharePoint archive read failed: ${response.status}`);
      return response.text();
    },
    async uploadFile(path, content, { conflictBehavior = 'fail' } = {}) {
      const response = await request(`${base}/${path}:/content?@microsoft.graph.conflictBehavior=${conflictBehavior}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: content });
      if (response.status === 409 || response.status === 412) return { conflict: true, status: response.status };
      if (!response.ok) throw new Error(`SharePoint archive upload failed: ${response.status}`);
      return { conflict: false, status: response.status, item: await response.json() };
    },
    siteId,
  };
}

export async function archivePackage(pkg, graph, { verify = true } = {}) {
  const prefix = `${pkg.path}`;
  const existingManifest = await graph.readArchive(`${prefix}/manifest.json`);
  if (existingManifest) {
    try {
      const existing = JSON.parse(existingManifest);
      const expected = { ...pkg.manifest, status: 'archived' };
      if (existing.archiveIdentity === expected.archiveIdentity && JSON.stringify(existing.files) === JSON.stringify(expected.files)) {
        return { status: 'already_archived', identity: pkg.identity, manifest: existing };
      }
      return { status: 'conflict', identity: pkg.identity };
    } catch {
      return { status: 'conflict', identity: pkg.identity };
    }
  }
  for (const [name, content] of Object.entries(pkg.files)) {
    if (name === 'manifest.json') continue;
    const result = await graph.uploadFile(`${prefix}/${name}`, content);
    if (result.conflict) return { status: 'conflict', identity: pkg.identity };
  }
  if (verify) {
    for (const [name, content] of Object.entries(pkg.files)) {
      if (name === 'manifest.json') continue;
      const readBack = await graph.readArchive(`${prefix}/${name}`);
      if (readBack !== content) return { status: 'failed', identity: pkg.identity, error: `Integrity verification failed for ${name}` };
    }
  }
  const manifest = { ...pkg.manifest, status: 'archived' };
  const manifestContent = JSON.stringify(manifest, Object.keys(manifest).sort());
  const result = await graph.uploadFile(`${prefix}/manifest.json`, manifestContent);
  if (result.conflict) return { status: 'conflict', identity: pkg.identity };
  return { status: 'archived', identity: pkg.identity, manifest };
}
