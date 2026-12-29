// Token-based access control with four roles.
// The bootstrap administrator key comes from the ADMIN_ACCESS_KEY environment variable;
// further users are created in Settings and receive a personal token (stored only as a hash).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getJson, getJsonWithEtag, writeJson, keys, newId, ConcurrentModificationError } from './store.mjs';

export const ROLES = ['admin', 'analyst', 'reviewer', 'org_rep'];

const PERMISSIONS = {
  admin: ['read', 'create_org', 'run_research', 'review', 'export', 'manage'],
  analyst: ['read', 'create_org', 'run_research', 'export'],
  reviewer: ['read', 'review', 'export'],
  org_rep: ['read'],
};

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function authenticate(event) {
  const h = event.headers || {};
  const token = (h.authorization || h.Authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const serviceToken = process.env.PILLAR2_SERVICE_TOKEN;
  if (serviceToken && safeEqual(token, serviceToken)) {
    const actorId = h['x-proteus-user-id'] || h['X-Proteus-User-Id'];
    const actorRole = h['x-proteus-role'] || h['X-Proteus-Role'];
    const organizationId = h['x-proteus-organization-id'] || h['X-Proteus-Organization-Id'];
    if (!actorId || !ROLES.includes(actorRole) || !organizationId) return null;
    return { id: String(actorId), name: String(h['x-proteus-user-name'] || h['X-Proteus-User-Name'] || actorId), role: actorRole, orgIds: [String(organizationId)], serviceActor: true };
  }
  const admin = process.env.ADMIN_ACCESS_KEY;
  if (admin && safeEqual(token, admin)) {
    return { id: 'admin', name: 'Platform Administrator', role: 'admin', orgIds: null };
  }
  const usersDoc = await getJsonWithEtag(keys.users(), []);
  const users = usersDoc.value;
  const hash = sha256(token);
  const u = users.find((x) => !x.disabled && safeEqual(x.tokenHash, hash));
  return u ? { id: u.id, name: u.name, role: u.role, orgIds: u.orgIds || null } : null;
}

export const can = (user, perm) => !!user && (PERMISSIONS[user.role] || []).includes(perm);

// Organization-level isolation: org representatives see only their assigned organizations.
export const canAccessOrg = (user, orgId) => !user.orgIds || user.orgIds.includes(orgId);

export async function createUser({ name, role, orgIds }) {
  if (!ROLES.includes(role)) throw new Error('Invalid role');
  const token = `pk_${randomBytes(24).toString('base64url')}`;
  const usersDoc = await getJsonWithEtag(keys.users(), []);
  const users = usersDoc.value;
  const user = {
    id: newId('usr'), name: String(name || '').slice(0, 120), role,
    orgIds: role === 'org_rep' ? (orgIds || []) : null,
    tokenHash: sha256(token), createdAt: new Date().toISOString(), disabled: false,
  };
  users.push(user);
  try { await writeJson(keys.users(), users, { etag: usersDoc.etag, createOnly: usersDoc.etag == null && users.length === 1 }); }
  catch (e) { if (e instanceof ConcurrentModificationError) { e.code = 'CONCURRENT_MODIFICATION'; } throw e; }
  return { user: publicUser(user), token };
}

export async function listUsers() {
  return (await getJson(keys.users(), [])).map(publicUser);
}

export async function setUserDisabled(id, disabled) {
  const usersDoc = await getJsonWithEtag(keys.users(), []);
  const users = usersDoc.value;
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('User not found');
  u.disabled = !!disabled;
  try { await writeJson(keys.users(), users, { etag: usersDoc.etag }); }
  catch (e) { if (e instanceof ConcurrentModificationError) { e.code = 'CONCURRENT_MODIFICATION'; } throw e; }
  return publicUser(u);
}

const publicUser = ({ tokenHash, ...u }) => u;
