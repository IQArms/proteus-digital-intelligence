import { createHash } from 'node:crypto';

export const ARCHIVE_SCHEMA_VERSION = 'proteus-pillar2/sharepoint-archive/1';
export const ARCHIVE_STATES = ['pending', 'uploading', 'verifying', 'archived', 'failed', 'conflict'];

const json = (value) => JSON.stringify(sortJson(value));
const sortJson = (value) => {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])]));
  return value;
};
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const safeName = (value) => String(value).replace(/[^a-zA-Z0-9._-]/g, '_');
const EXPECTED_FILES = ['audit.json', 'evidence.json', 'hypotheses.json', 'research-run.json', 'reviews.json', 'sources.json'];

const validateManifest = (manifest, files, { allowPending = false } = {}) => {
  if (!manifest || typeof manifest !== 'object' || typeof manifest.archiveIdentity !== 'string' || typeof manifest.organizationId !== 'string' || typeof manifest.researchRunId !== 'string' || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) throw new Error('Archive manifest is malformed.');
  const names = Object.keys(manifest.files).sort();
  if (names.length !== EXPECTED_FILES.length || names.some((name, index) => name !== EXPECTED_FILES[index])) throw new Error('Archive manifest file inventory is incomplete.');
  for (const name of names) {
    const item = manifest.files[name];
    if (!item || !/^[0-9a-f]{64}$/.test(item.sha256) || !Number.isInteger(item.bytes) || item.bytes < 0) throw new Error(`Archive manifest checksum is invalid for ${name}.`);
    if (files && typeof files[name] !== 'string') throw new Error(`Archive manifest file is missing: ${name}.`);
    if (files && (sha256(files[name]) !== item.sha256 || Buffer.byteLength(files[name]) !== item.bytes)) throw new Error(`Archive manifest checksum mismatch for ${name}.`);
  }
  if (!allowPending && manifest.status !== 'archived') throw new Error('Archive manifest is not archived.');
  return true;
};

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
  validateManifest(manifest, Object.fromEntries(Object.entries(inventory).map(([name, item]) => [name, item.content])), { allowPending: true });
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
  try { validateManifest(pkg.manifest, Object.fromEntries(Object.entries(pkg.files).filter(([name]) => name !== 'manifest.json')), { allowPending: true }); } catch (error) {
    return { status: 'failed', identity: pkg.identity, error: error.message };
  }
  const existingManifest = await graph.readArchive(`${prefix}/manifest.json`);
  if (existingManifest) {
    try {
      const existing = JSON.parse(existingManifest);
      validateManifest(existing);
      const expected = { ...pkg.manifest, status: 'archived' };
      if (existing.archiveIdentity === expected.archiveIdentity && json(existing.files) === json(expected.files)) {
        return { status: 'already_archived', identity: pkg.identity, manifest: existing };
      }
      return { status: 'conflict', identity: pkg.identity, error: 'Existing archive differs.' };
    } catch (error) {
      return { status: 'conflict', identity: pkg.identity, error: `Existing archive is malformed: ${error.message}` };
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
      if (readBack !== content || sha256(readBack) !== pkg.manifest.files[name].sha256 || Buffer.byteLength(readBack) !== pkg.manifest.files[name].bytes) return { status: 'failed', identity: pkg.identity, error: `Integrity verification failed for ${name}` };
    }
  }
  const manifest = { ...pkg.manifest, status: 'archived' };
  const manifestContent = json(manifest);
  const result = await graph.uploadFile(`${prefix}/manifest.json`, manifestContent);
  if (result.conflict) return { status: 'conflict', identity: pkg.identity };
  return { status: 'archived', identity: pkg.identity, manifest };
}
