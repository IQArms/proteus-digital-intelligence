import http from 'node:http';
import { handler } from './index.mjs';
import { storageConfig } from './lib/store.mjs';
import { createLocalSecurity } from './lib/local-security.mjs';

const MAX_BODY_BYTES = 1_048_576;

export function readiness(env = process.env) {
  const missing = [];
  const backend = env.STORAGE_BACKEND || (env.STORE_BACKEND === 'memory' ? 'memory' : 'openkbs');
  if (backend === 'memory') { /* synthetic local mode */ }
  else if (backend === 'openkbs' && !env.STORAGE_BUCKET) missing.push('STORAGE_BUCKET');
  else if (backend === 's3' && (!env.S3_ENDPOINT || !env.S3_REGION || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)) missing.push('S3_CONFIGURATION');
  else if (backend === 'sqlite' && !env.SQLITE_DB_PATH) missing.push('SQLITE_DB_PATH');
  else if (backend !== 'openkbs' && backend !== 's3' && backend !== 'sqlite' && backend !== 'postgres' && backend !== 'neon') missing.push('STORAGE_BACKEND');
  if ((backend === 'postgres' || backend === 'neon') && !env.DATABASE_URL) missing.push('DATABASE_URL');
  if (backend === 'postgres' || backend === 'neon') {
    if (!env.AI_PROVIDER) missing.push('AI_PROVIDER');
    if (!env.SEARCH_PROVIDER) missing.push('SEARCH_PROVIDER');
    if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) missing.push('GEMINI_API_KEY');
    if (env.SEARCH_PROVIDER === 'tavily' && !env.TAVILY_API_KEY) missing.push('TAVILY_API_KEY');
  }
  if (backend === 's3' && env.S3_SUPPORTS_CONDITIONAL_WRITES !== 'true') missing.push('S3_SUPPORTS_CONDITIONAL_WRITES');
  if ((env.AI_PROVIDER || 'openkbs') === 'openkbs' && !env.OPENKBS_API_KEY) missing.push('OPENKBS_API_KEY');
  return { ready: missing.length === 0, missing };
}

const write = (res, result) => {
  res.writeHead(result.statusCode || 500, result.headers || { 'Content-Type': 'application/json' });
  res.end(result.body || '');
};

export function createServer({ requestHandler = handler, env = process.env, security = createLocalSecurity({ env }) } = {}) {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      return write(res, { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true }) });
    }
    if (req.method === 'GET' && req.url === '/ready') {
      const state = readiness(env);
      return write(res, { statusCode: state.ready ? 200 : 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ready: state.ready }) });
    }
    if (req.method === 'OPTIONS') return requestHandler({ requestContext: { http: { method: 'OPTIONS' } }, headers: req.headers }).then((result) => write(res, result));
    if (req.method !== 'POST') return write(res, { statusCode: 405, headers: { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' }, body: JSON.stringify({ error: 'Method not allowed' }) });
    const origin = req.headers.origin || '';
    if (origin && !(origin === 'http://127.0.0.1' || origin === 'http://localhost' || origin.startsWith('http://127.0.0.1:') || origin.startsWith('http://localhost:'))) return write(res, { statusCode: 403, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Untrusted origin' }) });
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
      else req.destroy();
    });
    req.on('end', async () => {
      if (size > MAX_BODY_BYTES) return write(res, { statusCode: 413, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Request body too large' }) });
      const body = Buffer.concat(chunks).toString('utf8');
      try {
        let parsed = {}; try { parsed = JSON.parse(body); } catch { /* handler reports malformed JSON */ }
        const auth = security.check({ headers: req.headers, action: parsed.action, client: req.socket.remoteAddress || 'local' });
        if (!auth.ok) return write(res, { statusCode: auth.status, headers: { 'Content-Type': 'application/json', ...(auth.retryAfter ? { 'Retry-After': String(auth.retryAfter) } : {}) }, body: JSON.stringify({ error: auth.error }) });
        if (req.headers['content-type'] && !req.headers['content-type'].toLowerCase().startsWith('application/json')) return write(res, { statusCode: 415, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'JSON content type required' }) });
        write(res, await requestHandler({ requestContext: { http: { method: 'POST' } }, headers: req.headers, body }));
      } catch { write(res, { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Internal server error' }) }); }
    });
  });
}

export function startServer({ port = Number(process.env.PORT) || 8787, host = process.env.HOST || '127.0.0.1' } = {}) {
  const server = createServer();
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll('\\', '/')}`) {
  startServer().then((server) => console.log(`PROTEUS API listening on http://${server.address().address}:${server.address().port}`));
}
