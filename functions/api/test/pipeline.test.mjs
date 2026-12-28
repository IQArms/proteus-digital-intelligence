// Phase 1.1 / methodology 1.2 automated tests. All organizations, pages, quotes and AI responses here are SYNTHETIC
// and exist only for testing. Network and AI calls are mocked; storage is the in-memory backend.
process.env.STORE_BACKEND = 'memory';
process.env.STORAGE_BUCKET = 'test-bucket';
process.env.ADMIN_ACCESS_KEY = 'synthetic-admin-key-for-tests-only';
process.env.OPENKBS_API_KEY = 'synthetic';
// This fixture mocks the OpenKBS proxy contract, so isolate it from any
// developer-machine provider selection (for example AI_PROVIDER=gemini).
process.env.AI_PROVIDER = 'openkbs';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const { handler } = await import('../index.mjs');
const { _memory, keys, getJson, putJson } = await import('../lib/store.mjs');
const { retryStep } = await import('../lib/engine.mjs');

// ---------- Synthetic web ----------
const ORG_SITE = 'https://synthlabs.example/';
const page = (title, body, extra = '') => `<!doctype html><html lang="en"><head><title>${title}</title>${extra}</head><body><main>${body}</main></body></html>`;
const WEB = {
  'https://synthlabs.example/robots.txt': { text: 'User-agent: *\nDisallow: /private' },
  'https://synthlabs.example/': { text: page('Synthlabs | SYNTHETIC workflow platform',
    `<h1>Synthlabs</h1><p>SYNTHETIC test organization.</p>
     <a href="/privacy">Privacy policy</a>
     <a href="https://app.synthlabs.example/login">Log in</a>
     <a href="https://www.linkedin.com/company/synthlabs-synthetic">LinkedIn</a>
     <script id="__NEXT_DATA__">{}</script>`,
    '<meta name="description" content="Synthlabs builds SYNTHETIC document workflow software for testing.">') },
  'https://synthlabs.example/privacy': { text: page('Privacy policy | Synthlabs', '<p>Synthlabs processes personal data in line with the GDPR. Contact our data protection officer at privacy@synthlabs.example.</p>') },
  'https://news.example/robots.txt': { status: 404, text: '' },
  'https://news.example/synthlabs-launch': { text: page('Synthlabs launches assistant', `<p>Synthlabs launched its AI assistant for invoice processing in March 2025. The company is piloting a chatbot for customer support. More at <a href="https://synthlabs.example/">synthlabs.example</a>.</p>`) },
  'https://lookalike.example/robots.txt': { status: 404, text: '' },
  'https://lookalike.example/post': { text: page('Synthlabs AI review', `<p>Synthlabs offers an AI tool for marketing copy generation. Visit <a href="https://synthlabs-ai.example/">synthlabs-ai.example</a>.</p>`) },
  'https://other.example/robots.txt': { status: 404, text: '' },
  'https://other.example/unrelated': { text: page('Gardening tips', '<p>Tomatoes need sunlight and regular watering throughout the summer.</p>') },
  'https://blocked.example/robots.txt': { text: 'User-agent: *\nDisallow: /' },
  'https://blocked.example/synthlabs': { text: page('Blocked', '<p>Synthlabs should never be read here.</p>') },
  'https://jobs.example/robots.txt': { status: 404, text: '' },
  'https://jobs.example/synthlabs-ml': { text: page('Machine learning engineer at Synthlabs', `<p>Synthlabs is hiring a machine learning engineer to build AI models. Synthlabs offers a cloud API for document automation. Apply via synthlabs.example.</p>`) },
};
const LINKS_BY_CATEGORY = {
  ai: ['https://news.example/synthlabs-launch', 'https://lookalike.example/post', 'https://other.example/unrelated', 'https://blocked.example/synthlabs', 'https://www.ebay.com/itm/123456789012'],
  competencies: ['https://jobs.example/synthlabs-ml'],
};
const ANALYSIS = {
  'https://news.example/synthlabs-launch': [
    { quote: 'Synthlabs launched its AI assistant for invoice processing in March 2025.', statement: 'Synthlabs launched an AI assistant for invoice processing.', category: 'ai' },
    { quote: 'The company is piloting a chatbot for customer support.', statement: 'Synthlabs has deployed a chatbot across all customer support since 2023.', category: 'ai' },
    { quote: 'Synthlabs operates forty data centres worldwide.', statement: 'Synthlabs operates forty data centres worldwide.', category: 'technology' },
  ],
  'https://lookalike.example/post': [
    { quote: 'Synthlabs offers an AI tool for marketing copy generation.', statement: 'Synthlabs offers an AI tool for marketing copy generation.', category: 'ai' },
  ],
  'https://other.example/unrelated': [
    { quote: 'Tomatoes need sunlight and regular watering throughout the summer.', statement: 'Synthlabs grows tomatoes.', category: 'innovation' },
  ],
  'https://jobs.example/synthlabs-ml': [
    { quote: 'Synthlabs is hiring a machine learning engineer to build AI models.', statement: 'Synthlabs is recruiting a machine learning engineer to build AI models.', category: 'competencies' },
    { quote: 'Synthlabs offers a cloud API for document automation.', statement: 'Synthlabs offers a cloud API for document automation.', category: 'competencies' },
  ],
};

const fetched = [];
const state = { failInnovation: true, aiCalls: 0, timeoutCompetenciesOnce: true };
const res = (body, { status = 200, headers = {} } = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', ...headers } });
const ai = (text, extra = {}) => res({ candidates: [{ content: { parts: [{ text }] }, ...extra }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }, { headers: { 'x-openkbs-cost-credits': '300' } });

globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  fetched.push({ url, method: opts.method || 'GET' });
  if (url === 'https://proxy.openkbs.com/v1/models') return res({ models: [] });
  if (url.startsWith('https://proxy.openkbs.com/')) {
    state.aiCalls++;
    const prompt = JSON.parse(opts.body).contents[0].parts[0].text;
    if (prompt.startsWith('Run each of these Google searches')) {
      const queries = prompt.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
      const cat = ['ai', 'competencies', 'innovation'].find((c) => queries.some((q) => (c === 'ai' && /"artificial intelligence"/.test(q)) || (c === 'competencies' && /careers/.test(q)) || (c === 'innovation' && /partnership/.test(q))));
      if (cat === 'innovation' && state.failInnovation) return res({ error: { message: 'synthetic outage' } }, { status: 503 });
      if (cat === 'competencies' && state.timeoutCompetenciesOnce) { state.timeoutCompetenciesOnce = false; throw new DOMException('synthetic timeout', 'AbortError'); }
      const links = LINKS_BY_CATEGORY[cat] || [];
      return ai('SYNTHETIC search summary that must be discarded', { groundingMetadata: { webSearchQueries: queries, groundingChunks: links.map((u) => ({ web: { uri: `https://vertexaisearch.cloud.google.com/grounding-api-redirect/${encodeURIComponent(u)}`, title: 'synthetic' } })) } });
    }
    if (prompt.startsWith('You extract findings')) {
      const refs = [...prompt.matchAll(/^=== (S\d+) \| (\S+) \|/gm)].map((m) => ({ ref: m[1], url: m[2] }));
      return ai(JSON.stringify({ pages: refs.map((r) => ({ ref: r.ref, language: 'en', about_organization: 'yes', findings: (ANALYSIS[r.url] || []).map((f) => ({ ...f, statement_original: f.statement, quote_translation: '', nature_hint: 'organizational_claim' })) })) }));
    }
    if (prompt.startsWith('For each item, judge')) {
      const items = [...prompt.matchAll(/ID (F\d+)\nQUOTE: (.*)\nSTATEMENT: (.*)/g)];
      return ai(JSON.stringify({ results: items.map(([, id, , st]) => /deployed a chatbot/.test(st)
        ? { id, verdict: 'partially_supports', overstated: true, nature: 'organizational_claim', rationale: 'Quote says pilot.' }
        : { id, verdict: 'supports', overstated: false, nature: 'third_party_report', rationale: 'Quote states it.' }) }));
    }
    return ai(JSON.stringify({ conflicts: [], summary: 'SYNTHETIC summary [ev].', opportunities: {} }));
  }
  if (url.startsWith('https://vertexaisearch.cloud.google.com/grounding-api-redirect/')) return new Response(null, { status: 302, headers: { location: decodeURIComponent(url.split('/').pop()) } });
  const w = WEB[url];
  if (!w) return res('not found', { status: 404 });
  return res(w.text, { status: w.status || 200 });
};

// ---------- Helpers ----------
const call = async (token, body) => {
  const r = await handler({ requestContext: { http: { method: 'POST' } }, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const ADMIN = process.env.ADMIN_ACCESS_KEY;
let org, run, data, users = {};

async function runToEnd(token, orgId) {
  const start = await call(token, { action: 'runStart', orgId, lang: 'en' });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  let r = start.body;
  for (let i = 0; i < 40 && r.status === 'running'; i++) r = (await call(token, { action: 'runStep', orgId, runId: r.id })).body;
  return r;
}

test('setup: users and organization (synthetic)', async () => {
  for (const role of ['analyst', 'reviewer']) users[role] = (await call(ADMIN, { action: 'userCreate', name: `SYNTHETIC ${role}`, role })).body.token;
  org = (await call(ADMIN, { action: 'orgCreate', name: 'Synthlabs', website: ORG_SITE, country: 'Testland' })).body;
  const other = (await call(ADMIN, { action: 'orgCreate', name: 'Other Synthetic Org', website: 'https://othersynthetic.example' })).body;
  users.rep = (await call(ADMIN, { action: 'userCreate', name: 'SYNTHETIC rep', role: 'org_rep', orgIds: [other.id] })).body.token;
  assert.ok(org.id && users.analyst && users.reviewer && users.rep);
});

test('full run: steps complete, versioning metadata and seal', async () => {
  run = await runToEnd(users.analyst, org.id);
  assert.equal(run.status, 'completed_with_limitations'); // innovation search failed by design
  assert.equal(run.schemaVersion, 'proteus-pillar2/1.1');
  assert.equal(run.methodologyVersion, 'pillar2-discovery/1.2');
  assert.match(run.taxonomy.version, /^proteus-p2-capabilities\/1\+[0-9a-f]{12}$/);
  assert.equal(run.taxonomy.categories.length, 7);
  assert.equal(run.previousRunId, null);
  assert.ok(run.sealed && run.sealedAt && run.integrity.researchOutput);
  assert.ok(run.usage.credits > 0 && run.usage.calls.every((c) => c.basis === 'billed'));
  const got = (await call(users.analyst, { action: 'orgGet', orgId: org.id, runId: run.id })).body;
  data = got;
  assert.ok(Array.isArray(got.hypotheses));
});

test('A/B: every admitted evidence item has a retrieved source and a quote found verbatim in it', async () => {
  const passages = await getJson(keys.passages(org.id, run.id), {});
  const admitted = data.evidence.filter((e) => e.admission.status === 'evidence');
  assert.ok(admitted.length >= 3);
  for (const e of admitted) {
    assert.equal(e.checks.sourceRetrieved.status, 'pass');
    assert.equal(e.checks.quoteFound.status, 'pass');
    assert.equal(e.excerpt, e.quote);
    assert.equal(e.checks.semanticSupport.verdict, 'supports');
    assert.equal(e.identityStatus, 'confirmed');
    if (e.method === 'search_discovery') assert.ok(passages[e.sourceId].text.includes(e.quote));
  }
});

test('A: fabricated quote becomes a hypothesis, never evidence', () => {
  assert.ok(!data.evidence.some((e) => /forty data centres/.test(e.finding)));
  const h = data.hypotheses.find((x) => /forty data centres/.test(x.statement));
  assert.ok(h);
  assert.equal(h.reasons[0].code, 'quote_not_found');
});

test('C/F: overstated stage and unverified date are quarantined; stage comes from the quote', () => {
  const e = data.evidence.find((x) => /deployed a chatbot/.test(x.finding));
  assert.equal(e.admission.status, 'quarantined');
  const codes = e.admission.reasons.map((r) => r.code);
  for (const c of ['semantic_partial', 'overstated', 'unsupported_stage', 'unverified_date']) assert.ok(codes.includes(c), c);
  assert.equal(e.stage, 'pilot');
  assert.equal(e.stageBasis, 'quote_wording');
  const launched = data.evidence.find((x) => /launched an AI assistant/.test(x.finding));
  assert.equal(launched.reportedDate, '2025');
  assert.equal(launched.dateBasis, 'quote');
});

test('identity: look-alike page is quarantined as ambiguous; unrelated page never analysed', () => {
  const look = data.sources.find((s) => s.url.startsWith('https://lookalike.example/'));
  assert.equal(look.identity.status, 'ambiguous');
  assert.ok(look.identity.negative.some((n) => n.startsWith('lookalike_domain')));
  const lookEv = data.evidence.find((e) => e.sourceId === look.id);
  assert.equal(lookEv.admission.status, 'quarantined');
  assert.ok(lookEv.admission.reasons.some((r) => r.code === 'identity_ambiguous'));
  const other = data.sources.find((s) => s.url.startsWith('https://other.example/'));
  assert.equal(other.identity.status, 'mismatch');
  assert.equal(other.relationship, 'unrelated');
  assert.ok(!data.evidence.some((e) => e.sourceId === other.id));
  assert.ok(!data.hypotheses.some((h) => h.sourceId === other.id));
});

test('sources: type and relationship present; robots and login respected', () => {
  for (const s of data.sources) {
    assert.ok(s.sourceType, s.url);
    assert.ok(s.relationship, s.url);
    assert.ok(s.retrieval.status);
    assert.ok(s.fingerprint);
  }
  assert.equal(data.sources.find((s) => s.url.startsWith('https://blocked.example/')).retrieval.status, 'robots_disallowed');
  assert.ok(!fetched.some((f) => f.url === 'https://blocked.example/synthlabs'));
  assert.ok(!fetched.some((f) => f.url.includes('app.synthlabs.example')));
  assert.equal(data.sources.find((s) => s.url === 'https://synthlabs.example/').sourceType, 'official_website');
  assert.equal(data.sources.find((s) => s.url.startsWith('https://jobs.example/')).relationship, 'about_organization');
});

test('E: competency scope enforced (non-recruitment quote quarantined)', () => {
  const ok = data.evidence.find((e) => /recruiting a machine learning engineer/.test(e.finding));
  assert.equal(ok.admission.status, 'evidence');
  const bad = data.evidence.find((e) => /cloud API for document automation/.test(e.finding));
  assert.equal(bad.admission.status, 'quarantined');
  assert.ok(bad.admission.reasons.some((r) => r.code === 'competency_scope'));
});

test('D: coverage for all 7 categories; failed search yields no findings', () => {
  const allowed = ['not_attempted', 'completed_no_sources', 'completed_with_sources', 'failed', 'service_unavailable', 'site_observation_only'];
  assert.equal(Object.keys(run.coverage).length, 7);
  for (const [cid, c] of Object.entries(run.coverage)) assert.ok(allowed.includes(c.status), `${cid}: ${c.status}`);
  assert.equal(run.coverage.innovation.status, 'service_unavailable');
  assert.ok(!data.evidence.some((e) => e.categorySearched === 'innovation'));
  assert.equal(run.steps.find((s) => s.id === 'ana:innovation').status, 'skipped');
  assert.equal(run.coverage.ai.status, 'completed_with_sources');
  assert.ok(run.queryPlan.filter((q) => q.categoryId === 'innovation').every((q) => q.status === 'service_unavailable'));
  // categories with no third-party results: no analysis call was made
  assert.ok(!run.usage.calls.some((c) => c.step === 'ana:services_automation'));
  assert.ok(run.gaps.innovation[0].includes('not completed'));
});

test('1.2 B: a search timeout is retried once and both attempts are recorded; other errors are not retried', () => {
  const comp = run.coverage.competencies;
  assert.deepEqual(comp.searchAttempts.map((a) => a.outcome), ['timeout', 'ok']);
  assert.ok(comp.searchAttempts.every((a) => a.timeoutMs === 75000 && a.startedAt && a.durationMs >= 0));
  assert.match(comp.searchAttempts[0].error, /timeout/);
  const step = run.steps.find((x) => x.id === 'disc:competencies');
  assert.equal(step.status, 'done');
  assert.equal(step.searchAttempts.length, 2);
  const inn = run.steps.find((x) => x.id === 'disc:innovation');
  assert.equal(inn.status, 'failed');
  assert.deepEqual(inn.searchAttempts.map((a) => a.outcome), ['error'], 'HTTP errors are not retried');
});

test('1.2 C: unrelated marketplace listing excluded before retrieval and recorded with its reason', () => {
  const ex = run.coverage.ai.excludedLinks;
  assert.equal(ex.length, 1);
  assert.equal(ex[0].url, 'https://www.ebay.com/itm/123456789012');
  assert.equal(ex[0].rule, 'marketplace_product_listing');
  assert.equal(ex[0].marketplace, 'ebay');
  assert.ok(ex[0].reason.length > 20);
  assert.ok(!data.sources.some((x) => x.url.includes('ebay.com')), 'no source record for the excluded listing');
  assert.ok(!fetched.some((f) => /(^|\.)ebay\.com$/.test(new URL(f.url).hostname)), 'excluded listing is never fetched from eBay');
  assert.equal(run.steps.find((x) => x.id === 'disc:ai').stats.excluded, 1);
});

test('query plan: deterministic, includes non-site: queries', () => {
  assert.ok(run.queryPlan.length >= 14);
  assert.ok(run.queryPlan.some((q) => q.kind === 'broad' && !q.query.startsWith('site:')));
  assert.ok(run.queryPlan.some((q) => q.kind === 'source_type'));
  assert.ok(run.queryPlan.filter((q) => q.categoryId === 'ai').every((q) => q.status === 'executed'));
});

test('H: regulatory statements recorded as published, never verified', () => {
  const reg = data.evidence.filter((e) => e.regulatory);
  for (const e of reg) assert.equal(e.regulatory.systemVerified, false);
});

test('capability map: only admitted evidence counts as indicators', () => {
  for (const c of data.capabilityMap) {
    for (const id of c.indicatorIds) assert.equal(data.evidence.find((e) => e.id === id).admission.status, 'evidence');
    assert.ok(!('score' in c) && !('rank' in c));
  }
  const ai = data.capabilityMap.find((c) => c.id === 'ai');
  assert.ok(ai.counts.quarantined >= 2);
  assert.ok(ai.counts.hypotheses >= 0);
  assert.equal(data.capabilityMap.find((c) => c.id === 'innovation').status, 'further_assessment_required');
});

test('longitudinal: snapshot written once, integrity verifiable, sealed run immutable', async () => {
  const snap = await getJson(keys.snapshot(org.id, run.id));
  assert.equal(snap.integrity.researchOutput, run.integrity.researchOutput);
  const h = createHash('sha256').update(JSON.stringify({ evidence: snap.evidence, sources: snap.sources, hypotheses: snap.hypotheses })).digest('hex');
  assert.equal(h, run.integrity.researchOutput);
  await assert.rejects(retryStep(org, run.id, 'disc:innovation', { id: 'x', name: 'x' }), /sealed/);
  const r = await call(users.analyst, { action: 'runRetryStep', orgId: org.id, runId: run.id, stepId: 'disc:innovation' });
  assert.equal(r.status, 409);
});

test('G: review layers need justification, keep order, and stay separate from AI checks', async () => {
  const e = data.evidence.find((x) => /launched an AI assistant/.test(x.finding));
  const base = { action: 'evidenceReview', orgId: org.id, runId: run.id, evidenceId: e.id };
  assert.equal((await call(users.reviewer, { ...base, layer: 'sourceExists', decision: 'confirmed', justification: 'short' })).status, 400);
  assert.equal((await call(users.reviewer, { ...base, layer: 'capabilityVerified', decision: 'confirmed', justification: 'Confirmed by phone with the organization.' })).status, 400);
  assert.equal((await call(users.analyst, { ...base, layer: 'sourceExists', decision: 'confirmed', justification: 'Opened the page and checked it.' })).status, 403);
  for (const layer of ['sourceExists', 'supportConfirmed', 'capabilityVerified']) {
    const r = await call(users.reviewer, { ...base, layer, decision: 'confirmed', justification: `SYNTHETIC justification for ${layer}` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const after = (await call(users.reviewer, { action: 'orgGet', orgId: org.id, runId: run.id })).body.evidence.find((x) => x.id === e.id);
  assert.equal(after.verificationStatus, 'verified');
  assert.equal(after.checks.semanticSupport.aiAssisted, true);
  assert.equal(after.reviewHistory.length, 3);
  assert.equal(after.admission.decidedBy, 'system');
  // snapshot unchanged by review
  const snap = await getJson(keys.snapshot(org.id, run.id));
  assert.equal(snap.evidence.find((x) => x.id === e.id).verificationStatus, 'unverified');
});

test('G: quarantine release needs a documented decision and support', async () => {
  const e = data.evidence.find((x) => /deployed a chatbot/.test(x.finding));
  const base = { action: 'quarantineRelease', orgId: org.id, runId: run.id, evidenceId: e.id };
  assert.equal((await call(users.reviewer, { ...base, justification: 'Looks fine to me overall.' })).status, 400);
  const ok = await call(users.reviewer, { ...base, justification: 'Narrowed to what the quote states.', revisedFinding: 'Synthlabs is piloting a chatbot for customer support.' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.admission.status, 'evidence');
  assert.equal(ok.body.findingRevision.previous, 'Synthlabs has deployed a chatbot across all customer support since 2023.');
  // reclassification releases a competency-scope-only quarantine
  const c = data.evidence.find((x) => /cloud API for document automation/.test(x.finding));
  const rc = await call(users.reviewer, { action: 'evidenceReclassify', orgId: org.id, runId: run.id, evidenceId: c.id, category: 'technology', justification: 'Product capability, not a competency.' });
  assert.equal(rc.status, 200, JSON.stringify(rc.body));
  assert.equal(rc.body.category, 'technology');
  assert.equal(rc.body.admission.status, 'evidence');
  // identity review on a source is separate
  const look = data.sources.find((s) => s.url.startsWith('https://lookalike.example/'));
  const ir = await call(users.reviewer, { action: 'identityReview', orgId: org.id, runId: run.id, sourceId: look.id, decision: 'mismatch', justification: 'Different company (look-alike domain).' });
  assert.equal(ir.status, 200);
  assert.equal(ir.body.identity.status, 'ambiguous'); // system result kept
  assert.equal(ir.body.identity.review.decision, 'mismatch');
});

test('static: only review.mjs writes review fields', () => {
  const dir = new URL('../lib/', import.meta.url);
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (!f.isFile()) continue;
    const name = f.name;
    if (name === 'review.mjs') continue;
    const src = readFileSync(new URL(name, dir), 'utf8');
    assert.ok(!/\.review(\.\w+|\[[^\]]+\])\s*=(?!=)/.test(src), `${name} writes review.*`);
    assert.ok(!/verificationStatus\s*=(?!=)/.test(src), `${name} writes verificationStatus`);
  }
  const idx = readFileSync(new URL('../index.mjs', import.meta.url), 'utf8');
  assert.ok(!/\.review(\.\w+|\[[^\]]+\])\s*=(?!=)/.test(idx));
  assert.ok(!/verificationStatus\s*=(?!=)/.test(idx));
});

test('I: exports keep provenance, verification and language; passages never exported', async () => {
  const j = await call(users.analyst, { action: 'export', orgId: org.id, runId: run.id, format: 'json' });
  const doc = JSON.parse(j.body.content);
  assert.equal(doc.schemaVersion, 'proteus-pillar2/1.1');
  assert.equal(doc.methodologyVersion, 'pillar2-discovery/1.2');
  assert.ok(doc.taxonomyVersion && doc.integrity && Array.isArray(doc.hypotheses));
  const ev = doc.evidence[0];
  for (const k of ['quote', 'sourceUrl', 'retrievedAt', 'checks', 'admission', 'review', 'verificationStatus', 'findingLanguage', 'fingerprint']) assert.ok(k in ev, k);
  assert.ok(!j.body.content.includes('Tomatoes need sunlight')); // unrelated page text never exported
  const c = await call(users.analyst, { action: 'export', orgId: org.id, runId: run.id, format: 'csv' });
  const head = c.body.content.split('\r\n')[0];
  for (const k of ['admissionStatus', 'quote', 'findingOriginal', 'machineTranslated', 'sourceType', 'identityStatus', 'reviewCapabilityVerified', 'verificationStatus']) assert.ok(head.includes(k), k);
  const h = await call(users.analyst, { action: 'export', orgId: org.id, runId: run.id, format: 'csv_hypotheses' });
  assert.ok(h.body.content.includes('forty data centres'));
});

test('J: historical (1.0) runs stay read-only and export in their original format', async () => {
  const legacyRun = { id: 'run_legacy_synthetic', orgId: org.id, status: 'completed', createdAt: '2025-01-01T00:00:00.000Z', config: { categories: ['ai'] }, steps: [{ categoryId: 'ai', status: 'done' }], gaps: {}, opportunities: {} };
  const legacyEv = [{ id: 'ev_legacy', orgId: org.id, runId: legacyRun.id, category: 'ai', finding: 'SYNTHETIC legacy finding', evidenceType: 'observed_fact', verificationStatus: 'unverified', flags: [], sourceIds: ['s'], reviewerComments: [], reliability: { tier: 'official' } }];
  await putJson(keys.run(org.id, legacyRun.id), legacyRun);
  await putJson(keys.evidence(org.id, legacyRun.id), legacyEv);
  const before = _memory.get(`data/${keys.evidence(org.id, legacyRun.id)}`);
  const r = await call(users.reviewer, { action: 'evidenceReview', orgId: org.id, runId: legacyRun.id, evidenceId: 'ev_legacy', layer: 'sourceExists', decision: 'confirmed', justification: 'SYNTHETIC justification text' });
  assert.equal(r.status, 409);
  assert.equal(_memory.get(`data/${keys.evidence(org.id, legacyRun.id)}`), before);
  assert.equal((await call(users.analyst, { action: 'runStep', orgId: org.id, runId: legacyRun.id })).body.id, legacyRun.id);
  assert.equal(_memory.get(`data/${keys.evidence(org.id, legacyRun.id)}`), before);
  const ex = await call(users.analyst, { action: 'export', orgId: org.id, runId: legacyRun.id, format: 'json' });
  assert.equal(JSON.parse(ex.body.content).schemaVersion, 'proteus-pillar2/1.0');
  const got = (await call(users.analyst, { action: 'orgGet', orgId: org.id, runId: legacyRun.id })).body;
  assert.equal(got.legacy, true);
  assert.equal(got.capabilityMap[0].legacy, true);
});

test('longitudinal: a new run never overwrites the previous one and links to it', async () => {
  const prevEvidence = _memory.get(`data/${keys.evidence(org.id, run.id)}`);
  const prevSnap = _memory.get(`data/${keys.snapshot(org.id, run.id)}`);
  state.failInnovation = false;
  const run2 = await runToEnd(users.analyst, org.id);
  assert.notEqual(run2.id, run.id);
  assert.equal(run2.previousRunId, run.id);
  assert.equal(_memory.get(`data/${keys.evidence(org.id, run.id)}`), prevEvidence);
  assert.equal(_memory.get(`data/${keys.snapshot(org.id, run.id)}`), prevSnap);
  const list = (await call(users.analyst, { action: 'orgGet', orgId: org.id })).body.runs;
  assert.ok(list.length >= 3);
  assert.ok(list.find((x) => x.id === run.id).sealed);
});

test('L: auth and organization isolation', async () => {
  assert.equal((await call('wrong-token', { action: 'orgList' })).status, 401);
  assert.equal((await call(users.rep, { action: 'orgGet', orgId: org.id })).status, 403);
  assert.ok(!(await call(users.rep, { action: 'orgList' })).body.some((o) => o.id === org.id));
  assert.equal((await call(users.rep, { action: 'export', orgId: org.id, format: 'json' })).status, 403);
  assert.equal((await call(users.reviewer, { action: 'runStart', orgId: org.id })).status, 403);
  assert.equal((await call(users.analyst, { action: 'settingsSave', research: {} })).status, 403);
  assert.equal((await call(ADMIN, { action: 'internalAssessment' })).status, 403);
});

test('K: HU/EN locale key parity', async () => {
  const en = (await import('../../../site/js/locales/en.js')).default;
  const hu = (await import('../../../site/js/locales/hu.js')).default;
  assert.deepEqual(Object.keys(hu).sort(), Object.keys(en).sort());
});

test('K: every identity signal, source type and audit event code has HU and EN labels', async () => {
  const en = (await import('../../../site/js/locales/en.js')).default;
  const hu = (await import('../../../site/js/locales/hu.js')).default;
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const all = (re, text) => [...text.matchAll(re)].map((m) => m[1]);
  const disc = src('../lib/discovery.mjs');
  const codes = {
    idsig: [...all(/signals\.push\('([a-z_]+)'\)/g, disc), ...all(/signals: \['([a-z_]+)'\]/g, disc), ...all(/negative\.push\(`([a-z_]+):/g, disc)],
    stype: [...all(/sourceType: '([a-z_]+)'/g, disc), ...all(/^\s+\['([a-z_]+)', \//gm, disc), 'official_website', 'official_subdomain', 'web_page'],
    auditev: ['../index.mjs', '../lib/engine.mjs', '../lib/store.mjs', '../lib/auth.mjs'].flatMap((f) => all(/audit\([^;]*?'([a-z]+(?:_[a-z]+)+)'/g, src(f))),
  };
  assert.ok(codes.idsig.length >= 10 && codes.stype.length >= 15 && codes.auditev.length >= 12, JSON.stringify(codes));
  for (const [prefix, list] of Object.entries(codes)) {
    for (const c of new Set(list)) {
      assert.ok(en[`${prefix}.${c}`], `missing EN ${prefix}.${c}`);
      assert.ok(hu[`${prefix}.${c}`], `missing HU ${prefix}.${c}`);
    }
  }
});
