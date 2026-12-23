import { randomUUID } from 'node:crypto';
import { getJson, updateJson, keys } from './store.mjs';

const quotaKey = (provider, scope) => `provider-quotas/${encodeURIComponent(provider)}/${encodeURIComponent(scope)}.json`;
export async function getQuotaState(provider, scope, defaults = {}) { return getJson(quotaKey(provider, scope), { provider, scope, period: defaults.period || 'unknown', periodStart: defaults.periodStart || null, periodEnd: defaults.periodEnd || null, configuredLimit: defaults.configuredLimit ?? 0, reservedUsage: 0, confirmedUsage: 0, reservations: {}, status: 'available', updatedAt: new Date().toISOString() }); }
export async function reserveQuota({ provider, scope, units = 1, limit, ownerId, now = new Date(), expirationMs = 300000 }) {
  const id = randomUUID();
  const result = await updateJson(quotaKey(provider, scope), (current) => {
    const q = current || awaitableQuota(provider, scope, limit, now);
    const active = Object.values(q.reservations || {}).filter((r) => r.state === 'reserved' || r.state === 'unknown').reduce((n, r) => n + r.units, 0);
    if (active + q.confirmedUsage + units > (limit ?? q.configuredLimit)) { const e = new Error('Quota capacity exhausted'); e.code = 'QUOTA_EXHAUSTED'; throw e; }
    return { ...q, reservedUsage: active + units, reservations: { ...(q.reservations || {}), [id]: { reservationId: id, units, ownerId, state: 'reserved', reservedAt: now.toISOString(), expiresAt: new Date(now.getTime() + expirationMs).toISOString() } }, updatedAt: now.toISOString() };
  }, { fallback: null, retry: true });
  return { ...result, reservationId: id };
}
const awaitableQuota = (provider, scope, limit, now) => ({ provider, scope, period: 'configured', periodStart: null, periodEnd: null, configuredLimit: limit ?? 0, reservedUsage: 0, confirmedUsage: 0, reservations: {}, status: 'available', updatedAt: now.toISOString() });
async function changeReservation(reservationId, state, provider, scope, now = new Date()) { return updateJson(quotaKey(provider, scope), (q) => { if (!q?.reservations?.[reservationId]) throw new Error('Reservation not found'); const r = q.reservations[reservationId]; if (r.state === 'confirmed' || r.state === 'unknown') return q; return { ...q, reservations: { ...q.reservations, [reservationId]: { ...r, state, finalizedAt: now.toISOString() } }, reservedUsage: Math.max(0, (q.reservedUsage || 0) - r.units), confirmedUsage: state === 'confirmed' ? (q.confirmedUsage || 0) + r.units : q.confirmedUsage, updatedAt: now.toISOString() }; }, { retry: true }); }
export const confirmQuotaUsage = (id, provider, scope, now) => changeReservation(id, 'confirmed', provider, scope, now);
export const releaseQuotaReservation = (id, provider, scope, now) => changeReservation(id, 'released', provider, scope, now);
export const reconcileQuotaReservation = (id, provider, scope, now) => changeReservation(id, 'unknown', provider, scope, now);
