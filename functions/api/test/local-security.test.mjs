import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalSecurity } from '../lib/local-security.mjs';

test('local auth, origin validation and bounded rate limiting', () => {
  let now = 0; const s = createLocalSecurity({ env: { LOCAL_API_AUTH_REQUIRED: 'true', LOCAL_OPERATOR_TOKEN: 'synthetic-token' }, now: () => now, limit: 1, sensitiveLimit: 1, windowMs: 1000 });
  assert.equal(s.check({ headers: { origin: 'http://localhost:8787' }, action: 'health' }).ok, false);
  assert.equal(s.check({ headers: { origin: 'http://evil.test', authorization: 'Bearer synthetic-token' }, action: 'health' }).status, 403);
  const h = { origin: 'http://localhost:8787', authorization: 'Bearer synthetic-token' }; assert.equal(s.check({ headers: h, action: 'health' }).ok, true); assert.equal(s.check({ headers: h, action: 'health' }).status, 429); now = 1001; assert.equal(s.check({ headers: h, action: 'health' }).ok, true);
});
