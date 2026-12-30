// JSON document store on S3-compatible object storage.
// Every record is a JSON document under the `data/` prefix (private, not served by the CDN).
// The logical schema is documented in docs/DATA_MODEL.md; docs/schema.sql is the equivalent
// relational schema for a later move to PostgreSQL. Only this file talks to the storage backend.
// STORAGE_BACKEND=memory selects an in-process map; openkbs preserves the Lambda environment;
// s3 uses explicit independent S3-compatible configuration.
import { randomBytes, createHash } from 'node:crypto';
import { createSqliteStore } from './sqlite-store.mjs';
import { createPostgresStore } from './postgres-store.mjs';

const BACKEND = process.env.STORAGE_BACKEND || (process.env.STORE_BACKEND === 'memory' ? 'memory' : 'openkbs');
const BUCKET = BACKEND === 's3' ? process.env.S3_BUCKET : process.env.STORAGE_BUCKET;
const ROOT = 'data/';
const memory = (BACKEND === 'memory' || process.env.STORE_BACKEND === 'memory') ? new Map() : null;
const sqlite = BACKEND === 'sqlite' ? createSqliteStore({ dbPath: process.env.SQLITE_DB_PATH }) : null;
const postgres = ['postgres', 'neon'].includes(BACKEND) ? createPostgresStore() : null;
export const _memory = memory;
export class ConcurrentModificationError extends Error {
  constructor(key, cause) { super('Concurrent modification detected'); this.name = 'ConcurrentModificationError'; this.code = 'CONCURRENT_MODIFICATION'; this.key = key; this.cause = cause; }
}
const memoryEtag = (text) => `"${createHash('sha256').update(text).digest('hex')}"`;
const isConflict = (e) => e?.$metadata?.httpStatusCode === 412 || e?.$metadata?.httpStatusCode === 409 || e?.statusCode === 412 || e?.statusCode === 409 || e?.name === 'PreconditionFailed' || e?.name === 'ConditionalRequestConflict';
export function storageConfig() {
  if (BACKEND === 'memory') return { backend: 'memory', ready: true, conditionalWrites: true };
  if (BACKEND === 'sqlite') return { backend: 'sqlite', ready: !!process.env.SQLITE_DB_PATH, conditionalWrites: true };
  if (['postgres', 'neon'].includes(BACKEND)) return { backend: 'postgres', ready: !!process.env.DATABASE_URL, conditionalWrites: true };
  if (BACKEND === 'openkbs') return { backend: 'openkbs', ready: !!process.env.STORAGE_BUCKET, conditionalWrites: true };
  if (BACKEND === 's3') return { backend: 's3', ready: !!(process.env.S3_ENDPOINT && process.env.S3_REGION && process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY), conditionalWrites: process.env.S3_SUPPORTS_CONDITIONAL_WRITES === 'true' };
  return { backend: BACKEND, ready: false, conditionalWrites: false };
}
const requireStorage = () => { const c = storageConfig(); if (!c.ready) throw new Error(`Storage backend ${c.backend} is not configured`); if (!c.conditionalWrites) throw new Error(`Storage backend ${c.backend} does not declare conditional-write support`); return c; };
let s3p;
const aws = () => (s3p ||= (requireStorage(), import('@aws-sdk/client-s3').then((m) => ({ m, client: new m.S3Client({
  region: BACKEND === 's3' ? process.env.S3_REGION : (process.env.AWS_REGION || 'eu-central-1'),
  ...(BACKEND === 's3' ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true', credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY, ...(process.env.S3_SESSION_TOKEN ? { sessionToken: process.env.S3_SESSION_TOKEN } : {}) } } : {}),
}) }))));

export const keys = {
  settings: () => 'settings.json',
  users: () => 'users.json',
  ssoNonce: (nonce) => `sso/nonces/${nonce}.json`,
  ssoSession: (tokenHash) => `sso/sessions/${tokenHash}.json`,
  org: (orgId) => `orgs/${orgId}.json`,
  orgsPrefix: () => 'orgs/',
  run: (orgId, runId) => `runs/${orgId}/${runId}.json`,
  runsPrefix: (orgId) => `runs/${orgId}/`,
  evidence: (orgId, runId) => `evidence/${orgId}/${runId}.json`,
  sources: (orgId, runId) => `sources/${orgId}/${runId}.json`,
  hypotheses: (orgId, runId) => `hypotheses/${orgId}/${runId}.json`,
  // Trimmed page text used for quote verification (internal processing copy; never exported).
  passages: (orgId, runId) => `passages/${orgId}/${runId}.json`,
  // Immutable research-output snapshot written once when a run is sealed.
  snapshot: (orgId, runId) => `snapshots/${orgId}/${runId}.json`,
  audit: (scope, id) => `audit/${scope}/${id}.json`,
  auditPrefix: (scope) => `audit/${scope}/`,
  job: (jobId) => `jobs/${jobId}.json`,
  jobsPrefix: () => 'jobs/',
};

export function newId(prefix) {
  // Time-ordered, URL-safe identifier, e.g. org_lx3k9a_4f2c1b
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

export async function getJson(key, fallback = null) {
  return (await getJsonWithEtag(key, fallback)).value;
}

export async function getJsonWithEtag(key, fallback = null) {
  if (sqlite) return sqlite.getJsonWithEtag(key, fallback);
  if (postgres) return postgres.getJsonWithEtag(key, fallback);
  if (memory) {
    const text = memory.get(ROOT + key);
    return text === undefined ? { value: fallback, etag: null } : { value: JSON.parse(text), etag: memoryEtag(text) };
  }
  try {
    const { m, client: s3 } = await aws();
    const r = await s3.send(new m.GetObjectCommand({ Bucket: BUCKET, Key: ROOT + key }));
    const text = await r.Body.transformToString();
    return { value: JSON.parse(text), etag: r.ETag || null };
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return { value: fallback, etag: null };
    throw e;
  }
}

export async function putJson(key, value) {
  return writeJson(key, value);
}

export async function deleteJson(key) {
  if (sqlite) throw new Error('SQLite record deletion is not enabled for the local pilot.');
  if (postgres) return postgres.deleteJson(key);
  if (memory) { memory.delete(ROOT + key); return; }
  const { m, client: s3 } = await aws();
  await s3.send(new m.DeleteObjectCommand({ Bucket: BUCKET, Key: ROOT + key }));
}

export async function writeJson(key, value, { etag = null, createOnly = false } = {}) {
  if (sqlite) return sqlite.writeJson(key, value, { etag, createOnly });
  if (postgres) return postgres.writeJson(key, value, { etag, createOnly });
  if (memory) {
    const k = ROOT + key, text = JSON.stringify(value), current = memory.get(k);
    if (createOnly && current !== undefined) throw new ConcurrentModificationError(key);
    if (etag && current !== undefined && memoryEtag(current) !== etag) throw new ConcurrentModificationError(key);
    if (etag && current === undefined) throw new ConcurrentModificationError(key);
    memory.set(k, text); return { value, etag: memoryEtag(text) };
  }
  const { m, client: s3 } = await aws();
  try {
    const r = await s3.send(new m.PutObjectCommand({
    Bucket: BUCKET,
    Key: ROOT + key,
    Body: JSON.stringify(value),
    ContentType: 'application/json',
    ...(etag ? { IfMatch: etag } : {}),
    ...(createOnly ? { IfNoneMatch: '*' } : {}),
    }));
    return { value, etag: r.ETag || null };
  } catch (e) { if (isConflict(e)) throw new ConcurrentModificationError(key, e); throw e; }
}

export async function updateJson(key, change, { fallback = null, maxAttempts = 3, retry = false } = {}) {
  for (let attempt = 1; attempt <= Math.min(3, maxAttempts); attempt++) {
    const current = await getJsonWithEtag(key, fallback);
    const next = await change(current.value, { etag: current.etag, attempt });
    try { return await writeJson(key, next, { etag: current.etag, createOnly: current.etag == null && current.value == null }); }
    catch (e) { if (!(e instanceof ConcurrentModificationError) || !retry || attempt >= Math.min(3, maxAttempts)) throw e; }
  }
  throw new ConcurrentModificationError(key);
}

export async function listKeys(prefix, limit = 1000) {
  if (sqlite) return sqlite.listKeys(prefix, limit);
  if (postgres) return postgres.listKeys(prefix, limit);
  if (memory) return [...memory.keys()].filter((k) => k.startsWith(ROOT + prefix)).sort().map((k) => k.slice(ROOT.length)).slice(0, limit);
  const { m, client: s3 } = await aws();
  const out = [];
  let token;
  do {
    const r = await s3.send(new m.ListObjectsV2Command({
      Bucket: BUCKET, Prefix: ROOT + prefix, ContinuationToken: token,
    }));
    for (const o of r.Contents || []) out.push(o.Key.slice(ROOT.length));
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token && out.length < limit);
  return out.slice(0, limit);
}

export async function listJson(prefix, limit = 500) {
  if (sqlite) return sqlite.listJson(prefix, limit);
  const ks = await listKeys(prefix, limit);
  return Promise.all(ks.map((k) => getJson(k)));
}

// Append-only audit trail. scope = orgId or 'system'.
export async function audit(scope, actor, event, details = {}) {
  const at = new Date().toISOString();
  const id = `${at.replace(/[:.]/g, '-')}_${randomBytes(3).toString('hex')}`;
  await writeJson(keys.audit(scope, id), {
    id, at, scope, event, details,
    actor: actor ? { id: actor.id, name: actor.name, role: actor.role } : null,
  }, { createOnly: true });
}
