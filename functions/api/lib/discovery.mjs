// Organization-wide public discovery: identity profile, deterministic query plan,
// source typing, identity matching and passage selection. No AI in this module.
// The official website is the starting point of research, not its boundary.
import { registrableDomain, hostOf, jsonLd, metaContent, decodeEntities } from './urls.mjs';

// ---------- Identity profile (built from the org record + official site; no AI) ----------
const LEGAL_SUFFIX = /\b(Ltd\.?|Limited|Inc\.?|LLC|L\.L\.C\.|GmbH|AG|S\.A\.|SAS|B\.V\.|Kft\.?|Zrt\.?|Nyrt\.?|Bt\.?|PLC|plc|Corp\.?|Corporation|Oy|AB|ApS|s\.r\.o\.|Sp\. z o\.o\.)/;

export function splitName(name) {
  // "MobiusEngine" → ["MobiusEngine", "Mobius Engine"]; also the bare domain label.
  const n = String(name || '').trim();
  const spaced = n.replace(/([a-z])([A-Z])/g, '$1 $2');
  return [...new Set([n, spaced].filter(Boolean))];
}

export function buildIdentity(org, home) {
  const domain = registrableDomain(hostOf(org.website));
  const id = {
    name: org.name, nameVariants: splitName(org.name), legalName: org.legalName || null,
    domain, hosts: [hostOf(org.website)], country: org.country || null, sector: org.sector || null,
    products: [], appIds: [], profiles: [], basis: ['organization_record'],
  };
  const label = domain.split('.')[0];
  if (label.length >= 4 && !id.nameVariants.some((v) => v.toLowerCase().replace(/[^a-z0-9]/g, '') === label)) id.nameVariants.push(label);
  if (!home) return id;
  id.basis.push('official_website');
  for (const x of jsonLd(home.html)) {
    const types = [].concat(x['@type'] || []).map(String);
    if (types.some((t) => /Organization|Corporation|LocalBusiness/.test(t))) {
      if (!id.legalName && typeof x.legalName === 'string') id.legalName = x.legalName.trim();
      for (const s of [].concat(x.sameAs || [])) if (typeof s === 'string') id.profiles.push(s);
    }
    if (types.some((t) => /SoftwareApplication|Product|WebApplication|MobileApplication/.test(t)) && typeof x.name === 'string') id.products.push(x.name.trim());
  }
  const site = metaContent(home.html, 'og:site_name');
  if (site && !id.nameVariants.includes(site) && site.length < 60) id.products.push(site);
  if (!id.legalName) {
    const m = decodeEntities(home.html.replace(/<[^>]+>/g, ' ')).match(new RegExp(`©\\s*(?:\\d{4}(?:\\s*[-–]\\s*\\d{4})?\\s*)?([A-Z][\\w&.,' -]{1,60}?\\s${LEGAL_SUFFIX.source})`));
    if (m) id.legalName = m[1].replace(/\s+/g, ' ').trim();
  }
  for (const l of home.links || []) {
    const h = hostOf(l.url);
    if (registrableDomain(h) === domain && !id.hosts.includes(h)) id.hosts.push(h);
    if (/^(www\.)?(linkedin|facebook|youtube|instagram|tiktok|x|twitter|github|medium)\.com$/.test(h)) id.profiles.push(l.url);
    const play = l.url.match(/play\.google\.com\/store\/apps\/(?:details\?id=([\w.]+)|dev(?:eloper)?\?id=([\w.%+-]+))/);
    if (play) id.appIds.push(play[1] || decodeURIComponent(play[2]));
    const apple = l.url.match(/apps\.apple\.com\/[^?#]*\/(?:app\/[^/]+\/)?(id\d+)/);
    if (apple) id.appIds.push(apple[1]);
  }
  id.products = [...new Set(id.products)].filter((p) => !id.nameVariants.includes(p)).slice(0, 8);
  id.profiles = [...new Set(id.profiles)].slice(0, 20);
  id.appIds = [...new Set(id.appIds)].slice(0, 10);
  id.hosts = id.hosts.slice(0, 30);
  return id;
}

// ---------- Deterministic query plan (saved before execution) ----------
const HU = (c) => /^(hu|hungary|magyarorsz[aá]g)$/i.test(String(c || '').trim());

const TEMPLATES = {
  digital_presence: (q) => [
    { kind: 'official', query: `site:${q.domain} services OR platform OR app OR portal` },
    { kind: 'broad', query: `${q.n} -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'app_store_or_profile', query: `${q.n} app OR "app store" OR "google play" OR profile` },
  ],
  technology: (q) => [
    { kind: 'official', query: `site:${q.domain} API OR integration OR documentation OR technology` },
    { kind: 'broad', query: `${q.n} API OR integration OR "tech stack" -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'technical_docs', query: `${q.n} github OR docs OR developer OR marketplace` },
  ],
  services_automation: (q) => [
    { kind: 'official', query: `site:${q.domain} automation OR workflow OR customers OR "case study"` },
    { kind: 'broad', query: `${q.n} automation OR workflow OR "case study" -site:${q.domain}` },
  ],
  ai: (q) => [
    { kind: 'official', query: `site:${q.domain} AI OR "artificial intelligence" OR "machine learning" OR model` },
    { kind: 'broad', query: `${q.n} AI OR "artificial intelligence"${q.hu ? ' OR "mesterséges intelligencia"' : ''} -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'news', query: `${q.n} AI news OR announcement OR launch` },
  ],
  innovation: (q) => [
    { kind: 'official', query: `site:${q.domain} partnership OR research OR innovation OR funding` },
    { kind: 'broad', query: `${q.n} partnership OR funding OR accelerator OR award -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'funding_database', query: `${q.n} site:cordis.europa.eu OR crunchbase OR grant OR "EU funding"${q.hu ? ' OR pályázat' : ''}` },
  ],
  competencies: (q) => [
    { kind: 'official', query: `site:${q.domain} careers OR jobs OR hiring OR training` },
    { kind: 'broad', query: `${q.n} jobs OR hiring OR careers OR vacancy${q.hu ? ' OR állás' : ''} -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'job_board', query: `${q.n} job engineer OR developer OR "data scientist"` },
  ],
  data_governance: (q) => [
    { kind: 'official', query: `site:${q.domain} privacy OR "data protection" OR security OR GDPR` },
    { kind: 'broad', query: `${q.n} privacy OR security OR GDPR OR "data protection" -site:${q.domain}` },
    { kind: 'source_type', sourceType: 'company_register', query: `${q.legal} company register OR registration${q.country ? ` ${q.country}` : ''}` },
  ],
};

export function buildQueryPlan(identity, categories) {
  const quoted = (s) => `"${String(s).replace(/"/g, '')}"`;
  const q = {
    domain: identity.domain, hu: HU(identity.country), country: identity.country,
    n: quoted(identity.name), legal: quoted(identity.legalName || identity.name),
  };
  const plan = [];
  for (const c of categories) {
    const tpl = TEMPLATES[c.id] || ((x) => [
      { kind: 'official', query: `site:${x.domain} ${c.label.en}` },
      { kind: 'broad', query: `${x.n} ${c.label.en} -site:${x.domain}` },
    ]);
    tpl(q).slice(0, 4).forEach((p, i) => plan.push({
      id: `${c.id}:${i + 1}`, categoryId: c.id, kind: p.kind, sourceType: p.sourceType || null, query: p.query,
      status: 'planned', executedAs: null, callResultCount: null, error: null,
    }));
  }
  return plan;
}

const normQ = (s) => String(s).toLowerCase().replace(/["'“”]/g, '').replace(/\s+/g, ' ').trim();
// Marks which planned queries the search service reports as executed.
export function markExecuted(planItems, executed, { linkCount }) {
  const ex = (executed || []).map((e) => ({ raw: e, n: normQ(e) }));
  for (const p of planItems) {
    const hit = ex.find((e) => e.n === normQ(p.query));
    p.status = hit ? 'executed' : 'not_executed';
    p.executedAs = hit ? hit.raw : null;
    p.callResultCount = linkCount;
  }
  const unplanned = ex.filter((e) => !planItems.some((p) => p.executedAs === e.raw)).map((e) => e.raw);
  return { executed: planItems.filter((p) => p.status === 'executed').length, unplanned };
}

// ---------- Source type and relationship (URL rules; no AI) ----------
const TYPE_RULES = [
  ['app_store', /(^|\.)(apps\.apple\.com|play\.google\.com|apkpure\.com|apkmirror\.com|microsoft\.com\/store|appsource\.microsoft\.com)/],
  ['funding_database', /(^|\.)(cordis\.europa\.eu|palyazat\.gov\.hu|ec\.europa\.eu\/info\/funding|sam\.gov|grants\.gov|ukri\.org)/],
  ['company_register', /(^|\.)(e-cegjegyzek\.hu|ceginformacio\.hu|opten\.hu|find-and-update\.company-information\.service\.gov\.uk|opencorporates\.com|northdata\.(com|de)|handelsregister\.de|bizapedia\.com)/],
  ['business_database', /(^|\.)(crunchbase\.com|dnb\.com|zoominfo\.com|pitchbook\.com|tracxn\.com|cbinsights\.com|theorg\.com|apollo\.io|rocketreach\.co|owler\.com|craft\.co|f6s\.com|dealroom\.co)/],
  ['job_board', /(^|\.)(indeed\.|glassdoor\.|workable\.com|greenhouse\.io|lever\.co|nextleap\.app|wellfound\.com|angel\.co|profession\.hu|jobs\.|careers\.|recruitee\.com|smartrecruiters\.com|teamtailor\.com|linkedin\.com\/jobs)/],
  ['code_repository', /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|huggingface\.co|npmjs\.com|pypi\.org)/],
  ['technical_docs', /(^|\.)(docs\.|developer\.|readthedocs\.io|gitbook\.io|postman\.com|rapidapi\.com|apify\.com|zapier\.com\/apps|make\.com\/en\/integrations)/],
  ['software_directory', /(^|\.)(producthunt\.com|g2\.com|capterra\.|getapp\.com|alternativeto\.net|saasworthy\.com|theresanaiforthat\.com|futuretools\.io|ai-powered\.com|aitoolsdirectory|toolify\.ai|softwareadvice\.com)/],
  ['academic', /(^|\.)(arxiv\.org|doi\.org|scholar\.google|researchgate\.net|semanticscholar\.org|ieee\.org|acm\.org|springer\.com|sciencedirect\.com|\.edu$|\.ac\.[a-z]{2}$)/],
  ['government', /(^|\.)(gov|gouv|gob|go)\.[a-z]{2}$|\.gov$|(^|\.)europa\.eu$|\.int$|kormany\.hu/],
  ['social_media', /(^|\.)(linkedin\.com|facebook\.com|x\.com|twitter\.com|instagram\.com|youtube\.com|tiktok\.com|reddit\.com|medium\.com|threads\.net|mastodon\.)/],
  ['security_scanner', /(^|\.)(gridinsoft\.com|scamadviser\.com|urlvoid\.com|virustotal\.com|sitecheck\.sucuri\.net|scam-detector\.com)/],
];
const PERSONAL = /linkedin\.com\/in\/|medium\.com\/@(?!.*(inc|team|hq|official))|(twitter|x)\.com\/(?!.*(status|i\/))|facebook\.com\/(?!pages|groups)|github\.com\/[^/]+\/?$/i;

// ---------- Marketplace listing filter (methodology 1.2; rule-based, no AI) ----------
// Excludes only individual product / search / category listings on general marketplaces before
// retrieval. Never excludes: the organization's own domain or profiles, app stores, seller/store
// pages, or a listing whose search title names the organization, its products or its domain
// (those continue to identity matching). Every exclusion is recorded with its rule.
const MARKETPLACES = [
  { id: 'ebay', host: /(^|\.)ebay\.[a-z.]+$/, listing: /^\/(itm|p|sch|b|shop)\// },
  { id: 'amazon', host: /(^|\.)amazon\.[a-z.]+$/, listing: /^\/((.+\/)?dp\/|gp\/product\/|s$|s\/)/ },
  { id: 'aliexpress', host: /(^|\.)aliexpress\.[a-z.]+$/, listing: /^\/(item|w|category|wholesale)\b/ },
  { id: 'alibaba', host: /(^|\.)alibaba\.com$/, listing: /^\/(product-detail|showroom|trade\/search)\b/ },
  { id: 'etsy', host: /(^|\.)etsy\.com$/, listing: /^\/([a-z]{2}(-[a-z]{2})?\/)?(listing|search|c|market)\// },
  { id: 'temu', host: /(^|\.)temu\.com$/, listing: /(-g-\d+\.html$|^\/search_result)/ },
  { id: 'walmart', host: /(^|\.)walmart\.[a-z.]+$/, listing: /^\/(ip|search|browse)\b/ },
  { id: 'mercadolibre', host: /(^|\.)mercadoli[bv]re\.[a-z.]+$/, listing: /^\/(MLA|MLB|MLM|p)\b|-_JM/ },
  { id: 'allegro', host: /(^|\.)allegro\.(pl|cz|sk|hu)$/, listing: /^\/(oferta|produkt|listing|kategoria)\b/ },
  { id: 'vatera', host: /(^|\.)vatera\.hu$/, listing: /\.html$|^\/(listings|kereses)\b/ },
  { id: 'jofogas', host: /(^|\.)jofogas\.hu$/, listing: /\.htm$|^\/(magyarorszag|budapest)\b/ },
  { id: 'olx', host: /(^|\.)olx\.[a-z.]+$/, listing: /^\/(d\/)?(oferta|ad|item|ads)\b/ },
];
const fold = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

export function marketplaceExclusion(link, identity) {
  let u;
  try { u = new URL(link.url); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (registrableDomain(host) === identity.domain || identity.hosts?.includes(host)) return null;
  if ((identity.profiles || []).some((p) => { try { const q = new URL(p); return q.hostname === host && u.pathname.startsWith(q.pathname.replace(/\/$/, '') || '/#'); } catch { return false; } })) return null;
  const m = MARKETPLACES.find((x) => x.host.test(host));
  if (!m || !m.listing.test(u.pathname)) return null;
  const title = fold(link.searchTitle);
  const terms = [...(identity.nameVariants || []), identity.legalName, ...(identity.products || []), identity.domain, identity.domain?.split('.')[0]].map(fold).filter((x) => x.length >= 4);
  if (title && terms.some((x) => title.includes(x))) return null; // names the organization: let identity matching decide
  return { url: link.url, host, marketplace: m.id, rule: 'marketplace_product_listing', reason: `Marketplace product/search listing (${m.id}) whose search title does not name the organization, its products or its domain; excluded before retrieval.`, searchTitle: link.searchTitle || null };
}

export function classifySource(url, identity) {
  const host = hostOf(url);
  const official = registrableDomain(host) === identity.domain;
  if (official) return { sourceType: host === identity.hosts[0] || host === `www.${identity.domain}` || host === identity.domain ? 'official_website' : 'official_subdomain', personalProfile: false };
  const target = host + new URL(url).pathname;
  const hit = TYPE_RULES.find(([, re]) => re.test(target) || re.test(host));
  return { sourceType: hit ? hit[0] : 'web_page', personalProfile: hit?.[0] === 'social_media' && PERSONAL.test(url) };
}

export function reliabilityFor(url, orgDomain) {
  const host = hostOf(url);
  if (!host) return { tier: 'unknown', note: 'Unparseable URL' };
  if (registrableDomain(host) === orgDomain) return { tier: 'official', note: "Organization's own publication: authoritative for what the organization states about itself." };
  if (/(^|\.)(gov|gouv|gob|go)\.[a-z]{2}$|\.gov$|(^|\.)europa\.eu$|\.int$|(^|\.)(edu|ac)\.[a-z]{2}$|\.edu$|e-cegjegyzek\.hu$|kormany\.hu$|palyazat\.gov\.hu$|cordis\.europa\.eu$/.test(host)) {
    return { tier: 'institutional', note: 'Government, institutional, academic or official register source.' };
  }
  return { tier: 'third_party', note: 'Third-party source; reliability depends on the publisher and should be considered by the reviewer.' };
}

// ---------- Identity matching (separate from evidence validation and capability review) ----------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameRe = (v) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(v).replace(/\\? /g, '[\\s\\-_.]?')}([^\\p{L}\\p{N}]|$)`, 'iu');

export function matchIdentity(page, identity, { linkedFromOfficial = false } = {}) {
  const url = page.url;
  const host = hostOf(url);
  const signals = [];
  const negative = [];
  if (registrableDomain(host) === identity.domain) {
    return { status: 'confirmed', signals: ['official_domain'], negative, reasons: ['Page is on the organization\'s official domain.'], method: 'system_rules' };
  }
  if (linkedFromOfficial || identity.profiles.some((p) => p.replace(/\/+$/, '').toLowerCase() === url.replace(/\/+$/, '').toLowerCase())) {
    return { status: 'confirmed', signals: ['linked_from_official_site'], negative, reasons: ['The official website links to this page.'], method: 'system_rules' };
  }
  const html = String(page.html || '');
  const text = `${page.title || ''}\n${page.plain || ''}`;
  const dom = esc(identity.domain);
  if (new RegExp(`href\\s*=\\s*["']https?://([a-z0-9-]+\\.)*${dom}([/"'?#:]|$)`, 'i').test(html)) signals.push('links_to_official_domain');
  else if (new RegExp(`(^|[^a-z0-9-])${dom}\\b`, 'i').test(text)) signals.push('mentions_official_domain');
  if (identity.legalName && nameRe(identity.legalName).test(text)) signals.push('legal_name');
  if (identity.nameVariants.some((v) => nameRe(v).test(text))) signals.push('exact_name');
  if (identity.products.some((p) => p.length > 3 && nameRe(p).test(text))) signals.push('product_name');
  if (identity.appIds.some((a) => url.includes(a) || html.includes(a))) signals.push('app_developer_id');
  if (identity.country && nameRe(identity.country).test(text)) signals.push('country');
  if (identity.sector && identity.sector.length > 3 && nameRe(identity.sector).test(text)) signals.push('sector');
  // Look-alike: another domain built from the organization's name.
  const token = identity.domain.split('.')[0].replace(/[^a-z0-9]/g, '');
  const domains = new Set((text.match(/\b[a-z0-9][a-z0-9-]{1,62}(\.[a-z0-9-]{1,62})*\.[a-z]{2,24}\b/gi) || []).map((d) => registrableDomain(d.toLowerCase())));
  for (const m of html.matchAll(/href\s*=\s*["']https?:\/\/([^/"'?#:]+)/gi)) domains.add(registrableDomain(m[1].toLowerCase()));
  const look = [...domains].filter((d) => d !== identity.domain && token.length >= 4 && d.split('.')[0].replace(/[^a-z0-9]/g, '').includes(token));
  if (look.length) negative.push(`lookalike_domain:${look.slice(0, 3).join(',')}`);

  const has = (s) => signals.includes(s);
  const domainLink = has('links_to_official_domain') || has('mentions_official_domain');
  const name = has('exact_name') || has('legal_name');
  let status, reasons;
  if (has('app_developer_id')) { status = 'confirmed'; reasons = ['App store developer/app ID matches an ID linked from the official site.']; }
  else if (domainLink && name && !look.length) { status = 'confirmed'; reasons = ['Page names the organization and references its official domain.']; }
  else if (domainLink || (has('legal_name') && (has('country') || has('sector') || has('product_name')))) { status = look.length ? 'ambiguous' : 'probable'; reasons = ['Partial identity signals; human confirmation needed.']; }
  else if (name && (has('product_name') || has('country') || has('sector')) && !look.length) { status = 'probable'; reasons = ['Name plus a supporting attribute; no official-domain reference.']; }
  else if (name) { status = 'ambiguous'; reasons = [look.length ? 'Name matches but the page references a look-alike domain.' : 'Only the name matches; it may refer to a different organization.']; }
  else { status = 'mismatch'; reasons = ['The page does not mention the organization\'s name or official domain.']; }
  return { status, signals, negative, reasons, method: 'system_rules' };
}

// ---------- Passage selection: the most relevant parts of a page within a character budget ----------
export function selectPassage(plain, { identity, keywords = [], maxChars = 5000 }) {
  const text = String(plain || '');
  if (text.length <= maxChars) return text;
  const chunks = text.split(/\n+/).flatMap((p) => (p.length > 700 ? p.match(/[^.!?]+[.!?]*\s*/g) || [p] : [p])).map((s) => s.trim()).filter(Boolean);
  const res = [...identity.nameVariants, identity.domain, ...identity.products].filter(Boolean).map(nameRe);
  const kw = keywords.filter(Boolean).map((k) => new RegExp(esc(k), 'i'));
  const scored = chunks.map((c, i) => ({ c, i, s: res.filter((r) => r.test(c)).length * 3 + kw.filter((r) => r.test(c)).length + (c.length > 60 ? 0.5 : 0) - i * 0.001 }));
  const pick = [];
  let used = 0;
  for (const x of [...scored].sort((a, b) => b.s - a.s)) {
    if (used + x.c.length + 1 > maxChars) continue;
    pick.push(x); used += x.c.length + 1;
  }
  return pick.sort((a, b) => a.i - b.i).map((x) => x.c).join('\n');
}

export const CATEGORY_KEYWORDS = {
  digital_presence: ['app', 'platform', 'portal', 'online', 'website', 'mobile'],
  technology: ['API', 'integration', 'cloud', 'platform', 'stack', 'SDK', 'infrastructure'],
  services_automation: ['automat', 'workflow', 'customer', 'self-service', 'digital service'],
  ai: ['AI', 'artificial intelligence', 'machine learning', 'model', 'LLM', 'agent', 'chatbot'],
  innovation: ['partner', 'research', 'innovation', 'funding', 'grant', 'award', 'accelerator'],
  competencies: ['hiring', 'job', 'career', 'training', 'skills', 'recruit', 'engineer', 'developer'],
  data_governance: ['privacy', 'GDPR', 'data protection', 'security', 'compliance', 'ISO'],
};
