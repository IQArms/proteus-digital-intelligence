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
  await assert.rejects(resolvePublic('public.example', async () => [{ address: '10.0.0.4', family: 4 }]));
});

const mockTransport = (responses, seen) => ({ request(options, callback) {
  seen.push(options);
  const next = responses.shift() || { statusCode: 200, headers: {}, body: 'ok' };
  const req = { setTimeout() {}, on() {}, end() {} };
  queueMicrotask(() => callback({
    statusCode: next.statusCode,
    headers: next.headers || {},
    on(event, fn) {
      if (event === 'data' && next.body) queueMicrotask(() => fn(Buffer.from(next.body)));
      if (event === 'end') queueMicrotask(fn);
    },
  }));
  return req;
} });

test('validates redirect chains and pins every resolved destination', async () => {
  const seen = [];
  const result = await requestPinned('https://public.example/start', 100, 0, {
    lookup: async (host) => [{ address: host === 'public.example' ? '93.184.216.34' : '93.184.216.35', family: 4 }],
    transport: mockTransport([{ statusCode: 302, headers: { location: 'https://next.example/step' } }, { statusCode: 200, body: 'ok' }], seen),
  });
  assert.equal(result.status, 200);
  assert.equal(seen[0].hostname, 'public.example');
  assert.equal(seen[0].servername, 'public.example');
  assert.equal(seen[1].hostname, 'next.example');
});

test('blocks redirects to private IPv4, private IPv6 and cloud metadata', async () => {
  for (const location of ['http://127.0.0.1/x', 'http://[::1]/x', 'http://169.254.169.254/latest/meta-data']) {
    const seen = [];
    await assert.rejects(requestPinned('https://public.example/start', 100, 0, {
      lookup: async (host) => host === 'public.example'
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: host.replace(/[\[\]]/g, ''), family: net.isIP(host.replace(/[\[\]]/g, '')) }],
      transport: mockTransport([{ statusCode: 302, headers: { location } }], seen),
    }));
    assert.equal(seen.length, 1);
  }
});

test('enforces redirect depth without making another request', async () => {
  const seen = [];
  await assert.rejects(requestPinned('https://public.example/', 100, 6, { transport: mockTransport([], seen) }), /redirect/i);
  assert.equal(seen.length, 0);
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
