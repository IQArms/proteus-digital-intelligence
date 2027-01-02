// Polite public-web retrieval: identifies itself, honours robots.txt per host, never logs in,
// never bypasses paywalls or CAPTCHAs, fetches only text/html or text/plain, with timeouts.
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { canonicalUrl, hostOf, htmlToText, pageTitle, metaContent, pageLanguage, pageDates, canonicalLink, isLoginUrl } from './urls.mjs';

export const USER_AGENT = 'PROTEUS2035-DiscoveryBot/0.2 (+evidence-based digital capability research; passive, robots.txt-aware)';

const MAX_REDIRECTS = 5;
const isPrivate = (address) => {
  const family = net.isIP(address);
  if (family === 4) {
    const p = address.split('.').map(Number), n = p[0] * 0x1000000 + p[1] * 0x10000 + p[2] * 0x100 + p[3];
    return p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255) ||
      (n >>> 24) === 0 || (n >>> 24) === 10 || (n >>> 24) === 127 || (n >>> 24) === 169 && p[1] === 254 ||
      (n >>> 24) === 172 && p[1] >= 16 && p[1] <= 31 || (n >>> 24) === 192 && p[1] === 168 ||
      (n >>> 24) >= 224 || (n >>> 24) === 100 && p[1] >= 64 && p[1] <= 127 || (n >>> 24) === 198 && (p[1] === 18 || p[1] === 19) ||
      (n >>> 24) === 192 && p[1] === 0 && p[2] === 0;
  }
  if (family !== 6) return true;
  const s = address.toLowerCase();
  return s === '::' || s === '::1' || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') ||
    s.startsWith('fc') || s.startsWith('fd') || s.startsWith('ff') || s.startsWith('2001:db8:') || s.startsWith('::ffff:127.') ||
    s.startsWith('::ffff:10.') || s.startsWith('::ffff:192.168.') || s.startsWith('::ffff:169.254.');
};

export async function resolvePublic(hostname, lookup = dns.lookup) {
  if (net.isIP(hostname)) {
    if (isPrivate(hostname)) throw new Error('Blocked non-public IP address');
    return [{ address: hostname, family: net.isIP(hostname) }];
  }
  if (!hostname || hostname.includes(':') || /[^a-z0-9.-]/i.test(hostname)) throw new Error('Invalid hostname');
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some((r) => isPrivate(r.address))) throw new Error('Hostname resolves to a blocked address');
  return records;
}

export async function requestPinned(raw, timeoutMs, redirects = 0, deps = {}) {
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port && !['80', '443'].includes(u.port)) throw new Error('Invalid outbound URL');
  if (redirects > MAX_REDIRECTS) throw new Error('Too many redirects');
  const records = await resolvePublic(u.hostname, deps.lookup || dns.lookup);
  const transport = deps.transport || (u.protocol === 'https:' ? https : http);
  let result;
  let lastError;
  for (const pinned of records) {
    try {
      result = await new Promise((resolve, reject) => {
        const req = transport.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: `${u.pathname}${u.search}`, method: 'GET', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' }, lookup: (_h, _o, cb) => cb(null, pinned.address, pinned.family), servername: u.hostname }, (r) => {
          const chunks = []; let size = 0;
          r.on('data', (c) => { size += c.length; if (size <= 2_000_000) chunks.push(c); });
          r.on('end', () => resolve({ status: r.statusCode || 0, headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(', ') : v || ''])), text: Buffer.concat(chunks).toString('utf8'), url: raw }));
        });
        req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timeout'), { name: 'AbortError' })));
        req.on('error', reject); req.end();
      });
      break;
    } catch (error) {
      lastError = error;
      if (error?.name === 'AbortError') throw error;
    }
  }
  if (!result) throw lastError || new Error('All public addresses failed');
  if ([301, 302, 303, 307, 308].includes(result.status) && result.headers.location) {
    const next = canonicalUrl(result.headers.location, raw); if (!next) throw new Error('Invalid redirect URL');
    return requestPinned(next, timeoutMs, redirects + 1, deps);
  }
  result.ok = result.status >= 200 && result.status < 400; result.contentType = result.headers['content-type'] || ''; result.textual = !result.contentType || /text\/html|application\/xhtml|text\/plain/i.test(result.contentType); return result;
}

export async function fetchText(url, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // The in-memory backend is exclusively synthetic test mode; retain its mocked
    // transport so existing deterministic tests do not require DNS or networking.
    if (process.env.STORE_BACKEND === 'memory') {
      const r = await fetch(url, { signal: ctrl.signal, redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' } });
      const headers = Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v]));
      const type = headers['content-type'] || '';
      return { ok: r.ok, status: r.status, url: r.url || url, headers, text: (!type || /text\/html|application\/xhtml|text\/plain/i.test(type)) ? (await r.text()).slice(0, 2_000_000) : '', contentType: type, textual: !type || /text\/html|application\/xhtml|text\/plain/i.test(type) };
    }
    const r = await requestPinned(url, timeoutMs);
    const headers = r.headers;
    const type = headers['content-type'] || '';
    const textual = !type || /text\/html|application\/xhtml|text\/plain/i.test(type);
    const text = textual ? r.text : '';
    return { ok: r.ok, status: r.status, url: r.url || url, headers, text, contentType: type, textual };
  } finally {
    clearTimeout(t);
  }
}

export function parseRobots(txt) {
  const rules = { disallow: [], allow: [] };
  let applies = false, inGroupHeader = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, k, v] = m;
    const key = k.toLowerCase();
    if (key === 'user-agent') {
      if (!inGroupHeader) applies = false;
      inGroupHeader = true;
      if (v === '*' || /proteus/i.test(v)) applies = true;
    } else {
      inGroupHeader = false;
      if (applies && key === 'disallow' && v) rules.disallow.push(v);
      if (applies && key === 'allow' && v) rules.allow.push(v);
    }
  }
  return rules;
}

export function robotsAllows(rules, path) {
  const match = (p) => {
    const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(path) ? p.length : -1;
  };
  const d = Math.max(-1, ...rules.disallow.map(match));
  const a = Math.max(-1, ...rules.allow.map(match));
  return d < 0 || a >= d;
}

// One robots.txt lookup per host per step.
export function robotsCache() {
  const cache = new Map();
  return async (url) => {
    const u = new URL(url);
    if (!cache.has(u.host)) {
      cache.set(u.host, (async () => {
        try {
          const r = await fetchText(`${u.protocol}//${u.host}/robots.txt`, 5000);
          if (r.status === 401 || r.status === 403) return { disallow: ['/'], allow: [] }; // treat as full disallow (RFC 9309)
          return r.ok ? parseRobots(r.text) : { disallow: [], allow: [] };
        } catch { return { disallow: [], allow: [] }; }
      })());
    }
    return robotsAllows(await cache.get(u.host), u.pathname + u.search);
  };
}

const LOGIN_WALL = /<input[^>]+type\s*=\s*["']?password/i;
const CAPTCHA = /g-recaptcha|hcaptcha|cf-challenge|challenge-platform|captcha/i;

// Retrieves one public page. Returns { retrieval, page? }. Never retries around access controls.
export async function retrievePage(url, { allowed, timeoutMs = 8000 } = {}) {
  const at = new Date().toISOString();
  const originalUrl = url;
  const canon = canonicalUrl(url);
  if (!canon) return { retrieval: { status: 'invalid_url', at, originalUrl } };
  if (isLoginUrl(canon)) return { retrieval: { status: 'login_required', at, originalUrl, note: 'Sign-in interface: existence only, content not accessed.' } };
  if (allowed && !(await allowed(canon))) return { retrieval: { status: 'robots_disallowed', at, originalUrl } };
  let r;
  try { r = await fetchText(canon, timeoutMs); } catch (e) {
    return { retrieval: { status: e.name === 'AbortError' ? 'timeout' : 'network_error', at, originalUrl, note: e.name === 'AbortError' ? null : String(e.message).slice(0, 200) } };
  }
  const base = { at, originalUrl, httpStatus: r.status, finalUrl: canonicalUrl(r.url) || canon };
  if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 407) return { retrieval: { ...base, status: 'access_restricted' } };
  if (!r.ok) return { retrieval: { ...base, status: 'http_error' } };
  if (!r.textual) return { retrieval: { ...base, status: 'unsupported_content', note: r.contentType.slice(0, 80) } };
  if (isLoginUrl(base.finalUrl)) return { retrieval: { ...base, status: 'login_required', note: 'Redirected to a sign-in interface; content not accessed.' } };
  const plain = htmlToText(r.text);
  if (LOGIN_WALL.test(r.text) && plain.length < 1500) return { retrieval: { ...base, status: 'login_required', note: 'Page shows a sign-in form; content not accessed.' } };
  if (CAPTCHA.test(r.text) && plain.length < 1500) return { retrieval: { ...base, status: 'access_restricted', note: 'Challenge/CAPTCHA page; not bypassed.' } };
  const dates = pageDates(r.text, r.headers);
  return {
    retrieval: { ...base, status: 'retrieved' },
    page: {
      url: base.finalUrl, html: r.text, headers: r.headers, plain,
      title: pageTitle(r.text) || metaContent(r.text, 'og:title') || hostOf(base.finalUrl),
      siteName: metaContent(r.text, 'og:site_name'),
      description: metaContent(r.text, 'description') || metaContent(r.text, 'og:description'),
      language: pageLanguage(r.text, r.headers),
      canonical: canonicalLink(r.text, base.finalUrl),
      ...dates,
    },
  };
}
