import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const json = (id, result) => ({ jsonrpc: '2.0', id, result });
const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const MAX_BODY_BYTES = 64 * 1024;
const execFileAsync = promisify(execFile);

function equalSecret(actual, expected) {
  if (!actual || !expected) return false;
  return timingSafeEqual(createHash('sha256').update(actual).digest(), createHash('sha256').update(expected).digest());
}

export function createMcpServer({ env = process.env, health = () => ({ ok: true }), fetchImpl = fetch, codexHealth = defaultCodexHealth, codexReview = defaultCodexReview, codexDiffReview = defaultCodexDiffReview } = {}) {
  const token = env.MCP_ACCESS_TOKEN || '';
  const ollamaUrl = env.OLLAMA_API_URL || 'http://127.0.0.1:11434';
  const proteusApiUrl = (env.PROTEUS_API_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
  const proteusApiToken = env.PROTEUS_API_TOKEN || '';
  const tools = [{
    name: 'proteus_health',
    description: 'Read-only health check for the PROTEUS local service.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }, {
    name: 'codex_health',
    description: 'Read-only availability check for the local Codex CLI.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }, {
    name: 'codex_review',
    description: 'Read-only repository status and diff summary; no arbitrary commands.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }, {
    name: 'codex_diff_review',
    description: 'Read-only sanitized diff review for the fixed MCP integration files.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }, {
    name: 'ollama_generate',
    description: 'Generate text with the configured local Ollama model.',
    inputSchema: { type: 'object', properties: { model: { type: 'string', minLength: 1, maxLength: 80 }, prompt: { type: 'string', minLength: 1, maxLength: 12000 } }, required: ['model', 'prompt'], additionalProperties: false },
  }, {
    name: 'research_job_create',
    description: 'Create one authenticated PROTEUS research job through the existing job API. Does not retry or auto-approve.',
    inputSchema: { type: 'object', properties: { orgId: { type: 'string', minLength: 1, maxLength: 160 }, categories: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, minItems: 1, maxItems: 10 }, lang: { type: 'string', enum: ['hu', 'en'] }, pilot: { type: 'boolean' }, idempotencyKey: { type: 'string', minLength: 8, maxLength: 160 } }, required: ['orgId', 'categories', 'lang', 'idempotencyKey'], additionalProperties: false },
  }, {
    name: 'research_job_status',
    description: 'Read one authenticated PROTEUS research job status.',
    inputSchema: { type: 'object', properties: { jobId: { type: 'string', minLength: 1, maxLength: 160 } }, required: ['jobId'], additionalProperties: false },
  }];

  async function callProteus(action, args) {
    if (!proteusApiToken) throw new Error('PROTEUS_API_TOKEN is not configured');
    const upstream = await fetchImpl(proteusApiUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${proteusApiToken}` }, body: JSON.stringify({ action, ...args }) });
    let body = null; try { body = await upstream.json(); } catch { body = null; }
    if (!upstream.ok) throw new Error(body?.error || 'PROTEUS API request failed');
    return body;
  }

  return http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.url !== '/' && req.url !== '/mcp') {
      res.writeHead(404);
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' });
      return res.end(JSON.stringify({ error: 'Method not allowed' }));
    }
    const supplied = String(req.headers.authorization || '');
    const bearer = supplied.replace(/^Bearer\s+/i, '');
    if (!equalSecret(bearer, token)) {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: 'MCP authorization required' }));
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { res.writeHead(413); return res.end(JSON.stringify({ error: 'Request body too large' })); }
      chunks.push(chunk);
    }
    let message;
    try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { res.writeHead(400); return res.end(JSON.stringify(error(null, -32700, 'Invalid JSON'))); }
    let response;
    if (message.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', `proteus-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      response = json(message.id, { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'proteus-mcp', version: '0.1.0' } });
    } else if (message.method === 'notifications/initialized') {
      res.writeHead(202); return res.end();
    } else if (message.method === 'tools/list') {
      response = json(message.id, { tools });
    } else if (message.method === 'tools/call' && message.params?.name === 'proteus_health') {
      response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(health()) }], isError: false });
    } else if (message.method === 'tools/call' && message.params?.name === 'codex_health') {
      try {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(await codexHealth()) }], isError: false });
      } catch {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify({ ok: false, available: false }) }], isError: true });
      }
    } else if (message.method === 'tools/call' && message.params?.name === 'codex_review') {
      try {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(await codexReview()) }], isError: false });
      } catch {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'review_unavailable' }) }], isError: true });
      }
    } else if (message.method === 'tools/call' && message.params?.name === 'codex_diff_review') {
      try {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(await codexDiffReview()) }], isError: false });
      } catch {
        response = json(message.id, { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'diff_review_unavailable' }) }], isError: true });
      }
    } else if (message.method === 'tools/call' && message.params?.name === 'ollama_generate') {
      const args = message.params.arguments || {};
      if (typeof args.model !== 'string' || !args.model.trim() || typeof args.prompt !== 'string' || !args.prompt.trim() || args.prompt.length > 12000) {
        response = error(message.id, -32602, 'model and prompt are required; prompt must be 1-12000 characters');
      } else {
        try {
          const upstream = await fetchImpl(`${ollamaUrl.replace(/\/$/, '')}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: args.model, prompt: args.prompt, stream: false }) });
          if (!upstream.ok) response = error(message.id, -32001, 'Ollama request failed');
          else {
            const body = await upstream.json();
            response = json(message.id, { content: [{ type: 'text', text: typeof body.response === 'string' ? body.response : '' }], isError: false });
          }
        } catch { response = error(message.id, -32001, 'Ollama unavailable'); }
      }
    } else if (message.method === 'tools/call' && message.params?.name === 'research_job_create') {
      const args = message.params.arguments || {};
      if (typeof args.orgId !== 'string' || !Array.isArray(args.categories) || !args.categories.length || !['hu', 'en'].includes(args.lang) || typeof args.idempotencyKey !== 'string' || args.idempotencyKey.length < 8) response = error(message.id, -32602, 'orgId, categories, lang and idempotencyKey are required');
      else try { response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(await callProteus('jobCreate', args)) }], isError: false }); } catch { response = error(message.id, -32002, 'PROTEUS job creation failed'); }
    } else if (message.method === 'tools/call' && message.params?.name === 'research_job_status') {
      const args = message.params.arguments || {};
      if (typeof args.jobId !== 'string' || !args.jobId.trim()) response = error(message.id, -32602, 'jobId is required');
      else try { response = json(message.id, { content: [{ type: 'text', text: JSON.stringify(await callProteus('jobGet', args)) }], isError: false }); } catch { response = error(message.id, -32002, 'PROTEUS job status request failed'); }
    } else if (message.method === 'tools/call') {
      response = error(message.id, -32602, 'Unknown tool');
    } else {
      response = error(message.id, -32601, 'Method not found');
    }
    res.writeHead(200);
    res.end(JSON.stringify(response));
  });
}

async function defaultCodexHealth() {
  const command = process.platform === 'win32'
    ? (process.env.CODEX_CLI_PATH || `${process.env.APPDATA || ''}\\npm\\codex.cmd`)
    : (process.env.CODEX_CLI_PATH || 'codex');
  const { stdout } = await execFileAsync(command, ['--version'], { timeout: 10000, windowsHide: true, shell: process.platform === 'win32' });
  const version = String(stdout).trim().split(/\r?\n/, 1)[0].slice(0, 120);
  return { ok: true, available: true, version };
}

async function defaultCodexReview() {
  const root = process.env.CODEX_REPOSITORY_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const runGit = async (args) => (await execFileAsync('git', ['-C', root, ...args], { timeout: 10000, windowsHide: true })).stdout.trim();
  const status = await runGit(['status', '--short']);
  const diffStat = await runGit(['diff', '--stat']);
  const tracked = await runGit(['ls-files']);
  const trackedFiles = tracked ? tracked.split(/\r?\n/).filter(Boolean) : [];
  const secretPattern = /(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:api[_-]?key|client[_-]?secret|access[_-]?token|bearer[_-]?token|password)\s*[:=]\s*["']?[^\s"']{12,})/i;
  const matchedPaths = [];
  for (const relative of trackedFiles) {
    try {
      const file = await fs.readFile(path.join(root, relative), 'utf8');
      if (file.length <= 2_000_000 && secretPattern.test(file)) matchedPaths.push(relative);
    } catch { /* unreadable/binary files are not treated as findings */ }
  }
  return {
    ok: true,
    repository: path.basename(root),
    workingTreeClean: status.length === 0,
    changedFileCount: status ? status.split(/\r?\n/).length : 0,
    diffStat: diffStat || null,
    trackedFileCount: tracked ? tracked.split(/\r?\n/).length : 0,
    secretScan: { scannedFileCount: trackedFiles.length, matchCount: matchedPaths.length, matchedPaths },
  };
}

async function defaultCodexDiffReview() {
  const root = process.env.CODEX_REPOSITORY_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const allowed = [
    'functions/api/mcp-server.mjs',
    'functions/api/test/mcp-server.test.mjs',
    'functions/api/test/pipeline.test.mjs',
  ];
  const runGit = async (args) => (await execFileAsync('git', ['-C', root, ...args], { timeout: 10000, windowsHide: true })).stdout;
  const status = await runGit(['status', '--short']);
  const entries = [];
  for (const relative of allowed) {
    const absolute = path.join(root, relative);
    const exists = await fs.stat(absolute).then(() => true).catch(() => false);
    if (!exists) { entries.push({ file: relative, state: 'missing' }); continue; }
    const isUntracked = status.split(/\r?\n/).some((line) => line.endsWith(` ${relative}`) || line.endsWith(`?? ${relative}`));
    const raw = isUntracked ? (await fs.readFile(absolute, 'utf8')).split(/\r?\n/).map((line) => `+${line}`).join('\n') : await runGit(['diff', '--no-ext-diff', '--unified=3', '--', relative]);
    const redacted = raw.replace(/(api[_-]?key|client[_-]?secret|access[_-]?token|bearer[_-]?token|password)(\s*[:=]\s*)(["']?)[^\s"']+/gi, '$1$2$3[REDACTED]');
    const added = redacted.split(/\r?\n/).filter((line) => line.startsWith('+') && !line.startsWith('+++')).length;
    const removed = redacted.split(/\r?\n/).filter((line) => line.startsWith('-') && !line.startsWith('---')).length;
    entries.push({ file: relative, state: isUntracked ? 'untracked' : 'modified', added, removed, diff: redacted.slice(0, 20000) });
  }
  return { ok: true, allowedFiles: allowed, files: entries };
}

export function startMcpServer({ port = Number(process.env.MCP_PORT) || 8788, host = process.env.MCP_HOST || '127.0.0.1' } = {}) {
  const server = createMcpServer();
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.MCP_ACCESS_TOKEN) throw new Error('MCP_ACCESS_TOKEN is required');
  startMcpServer().then((server) => console.log(`PROTEUS MCP listening on http://${server.address().address}:${server.address().port}`));
}
