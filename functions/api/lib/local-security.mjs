import { timingSafeEqual, createHash } from 'node:crypto';

const localOrigin = (origin) => !origin || origin === 'http://127.0.0.1' || origin === 'http://localhost' || origin.startsWith('http://127.0.0.1:') || origin.startsWith('http://localhost:');
const same = (a, b) => { if (!a || !b) return false; const x = createHash('sha256').update(a).digest(); const y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y); };

export function createLocalSecurity({ env = process.env, now = () => Date.now(), limit = 60, windowMs = 60_000, sensitiveLimit = 10 } = {}) {
  const buckets = new Map();
  const sensitive = new Set(['startRun', 'runStep', 'jobCreate', 'jobRetry']);
  const requireAuth = env.LOCAL_API_AUTH_REQUIRED === 'true';
  const check = ({ headers = {}, action = '', client = 'local' } = {}) => {
    const origin = headers.origin || headers.Origin || '';
    if (!localOrigin(origin)) return { ok: false, status: 403, error: 'Untrusted origin' };
    const operatorHeader = headers['x-local-operator-token'] || headers['X-Local-Operator-Token'] || headers.authorization || headers.Authorization || '';
    if (requireAuth && !same(String(operatorHeader).replace(/^Bearer\s+/i, ''), env.LOCAL_OPERATOR_TOKEN || '')) return { ok: false, status: 401, error: 'Local operator authorization required' };
    const key = `${client}:${sensitive.has(action) ? 'sensitive' : 'general'}`; const t = now(); const b = buckets.get(key);
    const max = sensitive.has(action) ? sensitiveLimit : limit;
    if (!b || t - b.start >= windowMs) buckets.set(key, { start: t, count: 1 });
    else { b.count++; if (b.count > max) return { ok: false, status: 429, retryAfter: Math.ceil((windowMs - (t - b.start)) / 1000), error: 'Rate limit exceeded' }; }
    return { ok: true };
  };
  return { check, size: () => buckets.size };
}
