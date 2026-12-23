import test from 'node:test';
import assert from 'node:assert/strict';
process.env.STORAGE_BACKEND = 'memory';
const { parseRetryAfter, normalizeProviderError } = await import('../lib/quota-errors.mjs');
const q = await import('../lib/quota-manager.mjs');

test('quota errors classify conservatively and parse Retry-After', () => {
  assert.equal(parseRetryAfter('5'), 5000); assert.equal(parseRetryAfter('-1'), null); assert.equal(parseRetryAfter('invalid'), null);
  assert.equal(normalizeProviderError({ provider: 'gemini', status: 429, body: {}, headers: {} }).category, 'unknown_quota_limit');
  assert.equal(normalizeProviderError({ provider: 'tavily', status: 429, body: {}, headers: { 'retry-after': '5' } }).category, 'rate_limited');
});

test('quota reservation is atomic and bounded by configured capacity', async () => {
  const a = await q.reserveQuota({ provider: 'tavily', scope: 'account', units: 1, limit: 1, ownerId: 'w1' });
  assert.equal(a.value.reservations[a.reservationId].state, 'reserved');
  await assert.rejects(() => q.reserveQuota({ provider: 'tavily', scope: 'account', units: 1, limit: 1, ownerId: 'w2' }), /capacity exhausted/);
  const confirmed = await q.confirmQuotaUsage(a.reservationId, 'tavily', 'account');
  assert.equal(confirmed.value.reservations[a.reservationId].state, 'confirmed');
});

test('unknown outcome remains conservatively accounted', async () => {
  const a = await q.reserveQuota({ provider: 'gemini', scope: 'project', units: 1, limit: 3, ownerId: 'w' });
  const u = await q.reconcileQuotaReservation(a.reservationId, 'gemini', 'project');
  assert.equal(u.value.reservations[a.reservationId].state, 'unknown');
  assert.equal(u.value.reservedUsage, 0);
});
