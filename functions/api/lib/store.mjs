// JSON document store on S3-compatible object storage.
// Every record is a JSON document under the `data/` prefix (private, not served by the CDN).
// The logical schema is documented in docs/DATA_MODEL.md; docs/schema.sql is the equivalent
// relational schema for a later move to PostgreSQL. Only this file talks to the storage backend.
// STORE_BACKEND=memory selects an in-process map (automated tests only, synthetic data).
import { randomBytes } from 'node:crypto';

const BUCKET = process.env.STORAGE_BUCKET;
const ROOT = 'data/';
const memory = process.env.STORE_BACKEND === 'memory' ? new Map() : null;
export const _memory = memory;
let s3p;
const aws = () => (s3p ||= import('@aws-sdk/client-s3').then((m) => ({ m, client: new m.S3Client({ region: process.env.AWS_REGION || 'eu-central-1' }) })));

export const keys = {
  settings: () => 'settings.json',
  users: () => 'users.json',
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
};

export function newId(prefix) {
  // Time-ordered, URL-safe identifier, e.g. org_lx3k9a_4f2c1b
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

export async function getJson(key, fallback = null) {
  if (memory) return memory.has(ROOT + key) ? JSON.parse(memory.get(ROOT + key)) : fallback;
  try {
    const { m, client: s3 } = await aws();
    const r = await s3.send(new m.GetObjectCommand({ Bucket: BUCKET, Key: ROOT + key }));
    return JSON.parse(await r.Body.transformToString());
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return fallback;
    throw e;
  }
}

export async function putJson(key, value) {
  if (memory) { memory.set(ROOT + key, JSON.stringify(value)); return value; }
  const { m, client: s3 } = await aws();
  await s3.send(new m.PutObjectCommand({
    Bucket: BUCKET,
    Key: ROOT + key,
    Body: JSON.stringify(value),
    ContentType: 'application/json',
  }));
  return value;
}

export async function listKeys(prefix, limit = 1000) {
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
  const ks = await listKeys(prefix, limit);
  return Promise.all(ks.map((k) => getJson(k)));
}

// Append-only audit trail. scope = orgId or 'system'.
export async function audit(scope, actor, event, details = {}) {
  const at = new Date().toISOString();
  const id = `${at.replace(/[:.]/g, '-')}_${randomBytes(3).toString('hex')}`;
  await putJson(keys.audit(scope, id), {
    id, at, scope, event, details,
    actor: actor ? { id: actor.id, name: actor.name, role: actor.role } : null,
  });
}
