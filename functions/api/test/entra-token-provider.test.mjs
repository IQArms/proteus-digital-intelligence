import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntraTokenProvider, EntraTokenError } from '../lib/archive/entra-token-provider.mjs';
import { createArchiveConfig, createArchiveTokenProvider, ArchiveConfigError } from '../lib/archive/archive-config.mjs';

const baseEnv = (overrides = {}) => ({
  SHAREPOINT_ARCHIVE_ENABLED: 'true', ENTRA_TENANT_ID: '56cbbb28-97d3-44c0-ba40-29288181bf3f', ENTRA_CLIENT_ID: '9f1fa99a-8729-4a54-ba9c-b929acd72ca2', ENTRA_CLIENT_SECRET: 'test-secret',
  SHAREPOINT_ARCHIVE_SITE_ID: '56cbbb28-97d3-44c0-ba40-29288181bf3f', SHAREPOINT_ARCHIVE_DRIVE_ID: 'drive-id', SHAREPOINT_ARCHIVE_ROOT: 'PROTEUS-DI-ARCHIVE-TEST', SHAREPOINT_ARCHIVE_TARGET_VERIFIED: 'true', ...overrides,
});

test('acquires a token with the client credentials body and Graph scope', async () => {
  let request;
  const provider = createEntraTokenProvider({ tenantId: 'tenant', clientId: 'client', clientSecret: 'secret', fetchImpl: async (url, init) => { request = { url, init }; return new Response(JSON.stringify({ access_token: 'abc', expires_in: 3600 }), { status: 200 }); }, clock: () => 1000 });
  assert.equal(await provider(), 'abc');
  const params = new URLSearchParams(request.init.body);
  assert.equal(request.url, 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token');
  assert.equal(params.get('grant_type'), 'client_credentials'); assert.equal(params.get('scope'), 'https://graph.microsoft.com/.default'); assert.equal(params.get('client_secret'), 'secret');
});

test('builds a short-lived RS256 client assertion with an injected certificate-store signer', async () => {
  let request;
  const thumbprint = '00112233445566778899AABBCCDDEEFF00112233';
  const signer = async (data) => { const parts = data.toString().split('.'); const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); assert.equal(header.alg, 'RS256'); assert.equal(header.x5t, Buffer.from(thumbprint, 'hex').toString('base64url')); return Buffer.from('synthetic-signature'); };
  const provider = createEntraTokenProvider({ tenantId: 'tenant', clientId: 'client', certificateThumbprint: thumbprint, certificateSigner: signer, fetchImpl: async (url, init) => { request = { url, init }; return new Response(JSON.stringify({ access_token: 'cert-token', expires_in: 3600 }), { status: 200 }); }, clock: () => 1_700_000_000_000 });
  assert.equal(await provider(), 'cert-token');
  const params = new URLSearchParams(request.init.body);
  const parts = params.get('client_assertion').split('.');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  assert.equal(params.get('client_secret'), null);
  assert.equal(params.get('client_assertion_type'), 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
  assert.equal(payload.iss, 'client'); assert.equal(payload.sub, 'client'); assert.equal(payload.aud, request.url); assert.equal(payload.exp - payload.iat, 300);
});

test('rejects missing and malformed certificate thumbprints without falling back to a secret', () => {
  assert.throws(() => createEntraTokenProvider({ tenantId: 't', clientId: 'c', certificateThumbprint: 'not-a-thumbprint', clientSecret: 'secret' }), /SHA-1 thumbprint/);
  assert.throws(() => createEntraTokenProvider({ tenantId: 't', clientId: 'c', certificateThumbprint: '' }), /ENTRA_CLIENT_SECRET/);
});

test('caches a token and refreshes it before expiry', async () => {
  let now = 1000; let calls = 0;
  const provider = createEntraTokenProvider({ tenantId: 't', clientId: 'c', clientSecret: 's', clock: () => now, safetyMarginMs: 100, fetchImpl: async () => new Response(JSON.stringify({ access_token: `t${++calls}`, expires_in: 1 }), { status: 200 }) });
  assert.equal(await provider(), 't1'); assert.equal(await provider(), 't1'); now = 1950; assert.equal(await provider(), 't2'); assert.equal(calls, 2);
});

test('deduplicates concurrent token requests', async () => {
  let calls = 0; let release; const gate = new Promise((resolve) => { release = resolve; });
  const provider = createEntraTokenProvider({ tenantId: 't', clientId: 'c', clientSecret: 's', fetchImpl: async () => { calls++; await gate; return new Response(JSON.stringify({ access_token: 'same', expires_in: 3600 }), { status: 200 }); } });
  const a = provider(); const b = provider(); release(); assert.deepEqual(await Promise.all([a, b]), ['same', 'same']); assert.equal(calls, 1);
});

test('does not retry invalid credentials or leak token response data', async () => {
  let calls = 0; const provider = createEntraTokenProvider({ tenantId: 't', clientId: 'c', clientSecret: 'super-secret', fetchImpl: async () => { calls++; return new Response(JSON.stringify({ error: 'invalid_client', error_description: 'super-secret' }), { status: 401 }); } });
  await assert.rejects(provider(), (error) => error instanceof EntraTokenError && error.status === 401 && !error.message.includes('super-secret')); assert.equal(calls, 1);
});

test('retries 429 and server failures with a bounded attempt count', async () => {
  let calls = 0; const provider = createEntraTokenProvider({ tenantId: 't', clientId: 'c', clientSecret: 's', fetchImpl: async () => { calls++; return calls < 3 ? new Response('', { status: 503 }) : new Response(JSON.stringify({ access_token: 'ok', expires_in: 60 }), { status: 200 }); }, sleep: async () => {} });
  assert.equal(await provider(), 'ok'); assert.equal(calls, 3);
});

test('rejects missing token configuration', () => { assert.throws(() => createEntraTokenProvider({ tenantId: '', clientId: 'c', clientSecret: 's' }), /ENTRA_TENANT_ID/); assert.throws(() => createEntraTokenProvider({ tenantId: 't', clientId: 'c', clientSecret: '' }), /ENTRA_CLIENT_SECRET/); });

test('archive configuration is disabled by default and has no provider', () => { const config = createArchiveConfig({ SHAREPOINT_ARCHIVE_ENABLED: 'false' }); assert.equal(config.enabled, false); assert.equal(createArchiveTokenProvider({ config }), undefined); });

test('validates enabled archive configuration and creates a provider without network access', () => { const config = createArchiveConfig(baseEnv()); const provider = createArchiveTokenProvider({ config, fetchImpl: async () => new Response(JSON.stringify({ access_token: 'mock', expires_in: 60 }), { status: 200 }) }); assert.equal(typeof provider, 'function'); });

test('rejects unverified target, invalid IDs and traversal roots', () => {
  assert.throws(() => createArchiveConfig(baseEnv({ SHAREPOINT_ARCHIVE_TARGET_VERIFIED: 'false' })), ArchiveConfigError);
  assert.throws(() => createArchiveConfig(baseEnv({ ENTRA_CLIENT_ID: 'not-an-id' })), ArchiveConfigError);
  assert.throws(() => createArchiveConfig(baseEnv({ SHAREPOINT_ARCHIVE_ROOT: 'PROTEUS-DI-ARCHIVE-TEST/../other' })), ArchiveConfigError);
});
