import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, readiness } from '../server.mjs';

const fake = async (event) => ({ statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: JSON.parse(event.body).action, auth: event.headers.authorization || null }) });

test('standalone health and readiness do not expose secrets', async () => {
  const server = createServer({ requestHandler: fake, env: { STORAGE_BACKEND: 'memory', AI_PROVIDER: 'mock', OPENKBS_API_KEY: 'secret', STORAGE_BUCKET: 'private' } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(`${base}/health`);
  const ready = await fetch(`${base}/ready`);
  assert.deepEqual(await health.json(), { ok: true });
  assert.deepEqual(await ready.json(), { ready: true });
  await new Promise((resolve) => server.close(resolve));
});

test('standalone POST preserves action body and authorization', async () => {
  const server = createServer({ requestHandler: fake });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'me' }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { action: 'me', auth: 'Bearer synthetic' });
  await new Promise((resolve) => server.close(resolve));
});

test('standalone OPTIONS preflight and method handling', async () => {
  const server = createServer({ requestHandler: async () => ({ statusCode: 204, headers: {}, body: '' }) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base, { method: 'OPTIONS' })).status, 204);
  assert.equal((await fetch(base)).status, 405);
  await new Promise((resolve) => server.close(resolve));
});

test('readiness fails without production configuration and reveals no details', () => {
  assert.deepEqual(readiness({ AI_PROVIDER: 'openkbs' }), { ready: false, missing: ['STORAGE_BUCKET', 'OPENKBS_API_KEY'] });
});
