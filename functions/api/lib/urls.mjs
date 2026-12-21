// URL and HTML-text normalization shared by site observation and discovery.
// Canonical URLs: entities decoded, tracking parameters and fragments removed, host lower-cased.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', eacute: 'é', aacute: 'á', oacute: 'ó', ouml: 'ö', uuml: 'ü', iacute: 'í', uacute: 'ú', odblac: 'ő', udblac: 'ű' };

export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const TRACKING = /^(utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|mc_cid|mc_eid|_hsenc|_hsmi|hsctatracking|__hstc|__hssc|__hsfp|igshid|si|ref_src|ref_url|trk|trackingid|_ga|_gl|oly_enc_id|oly_anon_id|vero_id|spm)$/i;

export function canonicalUrl(raw, base) {
  let u;
  try { u = new URL(decodeEntities(String(raw).trim()), base); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.search = u.searchParams.toString() ? `?${u.searchParams.toString()}` : '';
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  return u.href;
}

// Login / sign-in interfaces: their existence can be observed, their content is never accessed.
export const LOGIN_RE = /(^|[/._?=-])(log-?in|sign-?in|signin|auth|sso|account\/login|my-?account|bejelentkez[eé]s?|belepes|bel[eé]p[eé]s)([/._?=-]|$)/i;
export const LOGIN_TEXT_RE = /^\s*(log\s?in|sign\s?in|login|my account|customer login|client login|bejelentkez[eé]s|bel[eé]p[eé]s)\s*$/i;
export const isLoginUrl = (url) => { try { const u = new URL(url); return LOGIN_RE.test(u.hostname.split('.')[0] + '/' + u.pathname + u.search) || /^(app|login|auth|account|accounts|sso|portal|console|dashboard)\./i.test(u.hostname); } catch { return false; } };

export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };

export function registrableDomain(host) {
  const parts = String(host).toLowerCase().replace(/^www\./, '').split('.');
  if (parts.length > 2 && parts.at(-1).length === 2 && ['co', 'com', 'gov', 'org', 'ac', 'edu', 'net'].includes(parts.at(-2))) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

// Visible page text. Script/style/navigation chrome removed; block elements become line breaks.
export function htmlToText(html, { keepChrome = false } = {}) {
  let h = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ');
  if (!keepChrome) h = h.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<\/?(p|div|li|h[1-6]|br|tr|section|article|ul|ol|table|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(h).replace(/[ \t\f\v\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

export const pageTitle = (html) => decodeEntities((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().slice(0, 300);

export function metaContent(html, name) {
  const re = new RegExp(`<meta[^>]+(?:name|property|itemprop)\\s*=\\s*["']${name.replace(/[.:]/g, '\\$&')}["'][^>]*>`, 'i');
  const tag = String(html).match(re)?.[0];
  if (!tag) return null;
  const v = tag.match(/content\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/content\s*=\s*'([^']*)'/i)?.[1];
  return v ? decodeEntities(v).trim() : null;
}

export function jsonLd(html) {
  const out = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html))) && out.length < 20) {
    try {
      const j = JSON.parse(m[1].trim());
      const items = Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j];
      out.push(...items.filter((x) => x && typeof x === 'object'));
    } catch { /* ignore invalid JSON-LD */ }
  }
  return out;
}

export function pageLanguage(html, headers = {}) {
  const l = String(html).match(/<html[^>]*\blang\s*=\s*["']?([a-zA-Z-]{2,10})/i)?.[1] || headers['content-language'] || null;
  return l ? l.toLowerCase().split(/[-_,]/)[0] : null;
}

// Publication/modification date from page metadata only (never from AI output).
export function pageDates(html, headers = {}) {
  const ld = jsonLd(html);
  const pick = (k) => ld.map((x) => x[k]).find((v) => typeof v === 'string');
  const published = metaContent(html, 'article:published_time') || pick('datePublished') || metaContent(html, 'date') || metaContent(html, 'DC.date.issued') || null;
  const modified = metaContent(html, 'article:modified_time') || pick('dateModified') || metaContent(html, 'og:updated_time') || null;
  const valid = (d) => (d && !Number.isNaN(Date.parse(d)) ? d.slice(0, 10) : null);
  return {
    publishedDate: valid(published),
    modifiedDate: valid(modified) || (headers['last-modified'] && !Number.isNaN(Date.parse(headers['last-modified'])) ? new Date(headers['last-modified']).toISOString().slice(0, 10) : null),
    basis: valid(published) || valid(modified) ? 'page_metadata' : headers['last-modified'] ? 'http_header' : null,
  };
}

export function canonicalLink(html, base) {
  const tag = String(html).match(/<link[^>]+rel\s*=\s*["']canonical["'][^>]*>/i)?.[0];
  const href = tag?.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
  return href ? canonicalUrl(href, base) : null;
}

export function extractLinks(html, baseUrl, limit = 2000) {
  const links = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html))) && links.length < limit) {
    const href = m[1].match(/href\s*=\s*["']([^"']*)["']/i)?.[1];
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
    const url = canonicalUrl(href, baseUrl);
    if (!url) continue;
    links.push({ url, text: htmlToText(m[2], { keepChrome: true }).replace(/\s+/g, ' ').slice(0, 120), raw: m[0].slice(0, 300) });
  }
  return links;
}
