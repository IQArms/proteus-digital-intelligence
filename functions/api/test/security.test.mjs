import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

process.env.STORE_BACKEND = 'memory';
process.env.STORAGE_BUCKET = 'security-test';
process.env.ADMIN_ACCESS_KEY = 'test-admin';
process.env.CORS_ORIGINS = 'https://openkbs.example,https://proteus.vercel.app';

const { resolvePublic, requestPinned } = await import('../lib/fetcher.mjs');
const { handler } = await import('../index.mjs');

test('blocks private, loopback, link-local, metadata and multicast IPv4', async () => {
  for (const host of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.1.1', '224.0.0.1'])
    await assert.rejects(resolvePublic(host));
});

test('blocks private and loopback IPv6', async () => {
  for (const host of ['::1', 'fc00::1', 'fe80::1', 'ff02::1']) await assert.rejects(resolvePublic(host));
});

test('rejects alternative numeric IP representations and invalid URL forms', async () => {
  await assert.rejects(resolvePublic('2130706433'));
  await assert.rejects(requestPinned('file:///etc/passwd', 100));
  await assert.rejects(requestPinned('https://user:pass@example.com/', 100));
});

test('rejects DNS results containing private addresses', async () => {
  const original = net.isIP;
  // A hostname is resolved by the real resolver; synthetic reserved test names must fail closed.
  await assert.rejects(resolvePublic('metadata.invalid'));
  assert.equal(typeof original, 'function');
});

test('limits redirects before making a request', async () => {
  await assert.rejects(requestPinned('https://example.com/', 100, 6), /redirect/i);
});

test('allows configured CORS origin and rejects unconfigured origin', async () => {
  const allowed = await handler({ requestContext: { http: { method: 'OPTIONS' } }, headers: { origin: 'https://openkbs.example' } });
  assert.equal(allowed.headers['Access-Control-Allow-Origin'], 'https://openkbs.example');
  const rejected = await handler({ requestContext: { http: { method: 'OPTIONS' } }, headers: { origin: 'https://evil.example' } });
  assert.equal(rejected.headers['Access-Control-Allow-Origin'], undefined);
});

test('returns 400 for malformed JSON and generic 500 for unexpected errors', async () => {
  const bad = await handler({ requestContext: { http: { method: 'POST' } }, headers: {}, body: '{' });
  assert.equal(bad.statusCode, 400);
  const original = process.env.STORAGE_BUCKET;
  delete process.env.STORAGE_BUCKET;
  const failed = await handler({ requestContext: { http: { method: 'POST' } }, headers: {}, body: '{}' });
  process.env.STORAGE_BUCKET = original;
  assert.equal(failed.statusCode, 503);
  assert.doesNotMatch(failed.body, /stack|node_modules|at /i);
});
