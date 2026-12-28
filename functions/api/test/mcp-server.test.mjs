import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpServer } from '../mcp-server.mjs';

async function withServer(fn, options = {}) {
  const server = createMcpServer({ env: { MCP_ACCESS_TOKEN: 'test-token' }, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { return await fn(server.address().port); } finally { await new Promise((resolve) => server.close(resolve)); }
}

const call = (port, body, token = 'test-token') => fetch(`http://127.0.0.1:${port}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const callPath = (port, path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('rejects missing MCP authorization', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, '');
  assert.equal(res.status, 401);
}));

test('lists bounded read-only tools', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const body = await res.json();
  assert.deepEqual(body.result.tools.map((tool) => tool.name), ['proteus_health', 'codex_health', 'codex_review', 'codex_diff_review', 'ollama_generate']);
}));

test('executes Codex health without running arbitrary commands', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'codex_health' } });
  const body = await res.json();
  assert.equal(body.result.isError, false);
  assert.deepEqual(JSON.parse(body.result.content[0].text), { ok: true, available: true, version: 'codex-test' });
}, { codexHealth: async () => ({ ok: true, available: true, version: 'codex-test' }) }));

test('executes bounded read-only Codex review', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'codex_review' } });
  const body = await res.json();
  assert.equal(body.result.isError, false);
  assert.deepEqual(JSON.parse(body.result.content[0].text), { ok: true, repository: 'test-repo', workingTreeClean: true, changedFileCount: 0, diffStat: null, trackedFileCount: 12, secretScan: { scannedFileCount: 12, matchCount: 0, matchedPaths: [] } });
}, { codexReview: async () => ({ ok: true, repository: 'test-repo', workingTreeClean: true, changedFileCount: 0, diffStat: null, trackedFileCount: 12, secretScan: { scannedFileCount: 12, matchCount: 0, matchedPaths: [] } }) }));

test('exposes only the fixed sanitized diff review', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'codex_diff_review' } });
  const body = await res.json();
  assert.equal(body.result.isError, false);
  const result = JSON.parse(body.result.content[0].text);
  assert.deepEqual(result, { ok: true, allowedFiles: ['a.mjs'], files: [{ file: 'a.mjs', state: 'modified', added: 1, removed: 0, diff: '+safe' }] });
}, { codexDiffReview: async () => ({ ok: true, allowedFiles: ['a.mjs'], files: [{ file: 'a.mjs', state: 'modified', added: 1, removed: 0, diff: '+safe' }] }) }));

test('supports Streamable HTTP initialization on /mcp', () => withServer(async (port) => {
  const res = await callPath(port, '/mcp', { jsonrpc: '2.0', id: 10, method: 'initialize' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('mcp-session-id') || '', /^proteus-/);
  const body = await res.json();
  assert.equal(body.result.serverInfo.name, 'proteus-mcp');
}));

test('executes health without exposing secrets or starting research', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'proteus_health' } });
  const body = await res.json();
  assert.equal(body.result.isError, false);
  assert.match(body.result.content[0].text, /ok/);
  assert.doesNotMatch(body.result.content[0].text, /test-token/);
}));

test('proxies bounded text generation to Ollama without exposing configuration', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ollama_generate', arguments: { model: 'test-model', prompt: 'Hello' } } });
  const body = await res.json();
  assert.equal(body.result.content[0].text, 'synthetic answer');
}, { fetchImpl: async (url, options) => {
    assert.match(url, /127\.0\.0\.1:11434\/api\/generate$/);
    const body = JSON.parse(options.body);
    assert.equal(body.stream, false);
    return new Response(JSON.stringify({ response: 'synthetic answer' }), { status: 200 });
  } }));

test('rejects oversized Ollama prompts before upstream access', () => withServer(async (port) => {
  const res = await call(port, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ollama_generate', arguments: { model: 'test-model', prompt: 'x'.repeat(12001) } } });
  const body = await res.json();
  assert.equal(body.error.code, -32602);
}));
