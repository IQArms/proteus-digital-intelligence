// Unit tests for the Phase 1.1 rule modules. All inputs are SYNTHETIC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl, isLoginUrl, pageDates } from '../lib/urls.mjs';
import { parseRobots, robotsAllows } from '../lib/fetcher.mjs';
import { findQuote, stageFrom, dateFromQuote, admit, natureByRules } from '../lib/validate.mjs';
import { groundingIssues, incompleteIssue, competencyIssue, regulatoryInfo, findDuplicates, findContradictions } from '../lib/quality.mjs';
import { buildIdentity, buildQueryPlan, classifySource, matchIdentity } from '../lib/discovery.mjs';
import { applyReview, releaseQuarantine, emptyReview, ReviewError } from '../lib/review.mjs';
import { DEFAULT_CATEGORIES } from '../lib/categories.mjs';

const user = { id: 'u1', name: 'SYNTHETIC reviewer', role: 'reviewer' };

test('URL normalization strips tracking, hash and default port', () => {
  assert.equal(canonicalUrl('HTTPS://Example.COM:443/a?utm_source=x&id=1&gclid=y#top'), 'https://example.com/a?id=1');
  assert.equal(canonicalUrl('not a url'), null);
});

test('login detection', () => {
  for (const u of ['https://app.example.com/', 'https://example.com/login', 'https://example.com/bejelentkezes', 'https://example.com/signin?next=/']) assert.ok(isLoginUrl(u), u);
  for (const u of ['https://example.com/blog/logistics', 'https://example.com/authors']) assert.ok(!isLoginUrl(u), u);
});

test('robots.txt parsing', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok');
  assert.ok(!robotsAllows(r, '/private/x'));
  assert.ok(robotsAllows(r, '/private/ok'));
  assert.ok(robotsAllows(r, '/public'));
});

test('quote verification: verbatim (normalized) only', () => {
  const text = 'The “SYNTHETIC” platform  processes invoices automatically.';
  assert.equal(findQuote('The "SYNTHETIC" platform processes invoices automatically.', text).status, 'pass');
  assert.equal(findQuote('The SYNTHETIC platform processes all invoices automatically.', text).status, 'fail');
  assert.equal(findQuote('short', text).status, 'fail');
});

test('stages and dates come only from the text', () => {
  assert.equal(stageFrom('We are piloting a chatbot'), 'pilot');
  assert.equal(stageFrom('We will launch an assistant'), 'announced');
  assert.equal(stageFrom('The assistant is live in production'), 'deployed');
  assert.equal(stageFrom('An assistant for invoices'), null);
  assert.equal(dateFromQuote('Released in 2024-03 to customers'), '2024-03');
  assert.equal(dateFromQuote('No date here'), null);
  assert.deepEqual(groundingIssues('It was deployed in 2023.', 'They are piloting it.').map((i) => i.code), ['unsupported_stage', 'unverified_date']);
  assert.deepEqual(groundingIssues('Published in 2024.', 'A note.', { publishedDate: '2024-05-01' }), []);
  const html = '<meta property="article:published_time" content="2024-05-01T10:00:00Z">';
  assert.equal(pageDates(html, {}).publishedDate?.slice(0, 10), '2024-05-01');
});

test('quality: incomplete, competency scope, regulatory, duplicates, contradictions', () => {
  assert.equal(incompleteIssue('Synthlabs offers', 'Synthlabs offers a SYNTHETIC service').code, 'incomplete_statement');
  assert.equal(incompleteIssue('Synthlabs offers a SYNTHETIC invoice service.', 'Synthlabs offers a SYNTHETIC invoice service.'), null);
  assert.equal(competencyIssue('competencies', 'We sell software.', 'They sell software.').code, 'competency_scope');
  assert.equal(competencyIssue('competencies', 'We are hiring engineers.', 'They are hiring.'), null);
  const reg = regulatoryInfo('We are ISO 27001 certified and GDPR compliant.', { sourceType: 'web_page', url: 'https://x.example/' });
  assert.ok(reg.topics.includes('ISO 27001') && reg.systemVerified === false && reg.basis === 'organizational_claim');
  const recs = [
    { id: 'a', category: 'ai', sourceId: 's', quote: 'q one two three', finding: 'Synthlabs launched an AI assistant for invoices.' },
    { id: 'b', category: 'ai', sourceId: 's2', quote: 'q', finding: 'Synthlabs launched an AI assistant for invoices.' },
    { id: 'c', category: 'ai', sourceId: 's3', quote: 'q', finding: 'Synthlabs no longer offers an AI assistant for invoices.' },
  ];
  assert.deepEqual(findDuplicates(recs), [{ id: 'b', duplicateOf: 'a' }]);
  assert.ok(findContradictions([recs[0], recs[2]]).length === 1);
});

test('admission rules', () => {
  const base = { sourceRetrieved: { status: 'pass' }, quoteFound: { status: 'pass' }, semanticSupport: { verdict: 'supports' }, identity: { status: 'confirmed' }, quality: { issues: [] } };
  assert.equal(admit({ checks: base }).status, 'evidence');
  assert.equal(admit({ checks: { ...base, quoteFound: { status: 'fail' } } }).status, 'hypothesis');
  assert.equal(admit({ checks: { ...base, semanticSupport: { verdict: 'contradicts' } } }).status, 'hypothesis');
  assert.equal(admit({ checks: { ...base, semanticSupport: { verdict: 'partially_supports' } } }).status, 'quarantined');
  assert.equal(admit({ checks: { ...base, semanticSupport: null } }).status, 'quarantined');
  assert.equal(admit({ checks: { ...base, identity: { status: 'probable' } } }).status, 'quarantined');
  assert.equal(admit({ checks: { ...base, identity: { status: 'mismatch' } } }).status, 'hypothesis');
  assert.equal(natureByRules({ method: 'search_discovery', relationship: 'about_organization' }), 'third_party_report');
  assert.equal(natureByRules({ method: 'search_discovery', relationship: 'official' }), 'organizational_claim');
});

const identity = buildIdentity({ name: 'Synthlabs', website: 'https://synthlabs.example/', country: 'Testland' }, null);

test('query plan includes broad and source-type queries beyond site:', () => {
  const plan = buildQueryPlan(identity, DEFAULT_CATEGORIES);
  assert.equal(new Set(plan.map((p) => p.categoryId)).size, 7);
  assert.ok(plan.filter((p) => !p.query.startsWith('site:')).length >= 7);
  assert.ok(plan.some((p) => p.sourceType === 'funding_database'));
  assert.ok(plan.every((p) => p.status === 'planned'));
});

test('source typing and identity matching (look-alikes)', () => {
  assert.equal(classifySource('https://synthlabs.example/x', identity).sourceType, 'official_website');
  assert.equal(classifySource('https://docs.synthlabs.example/x', identity).sourceType, 'official_subdomain');
  assert.equal(classifySource('https://play.google.com/store/apps/details?id=x', identity).sourceType, 'app_store');
  assert.equal(classifySource('https://www.linkedin.com/in/someone', identity).personalProfile, true);
  const mk = (url, body) => ({ url, title: '', html: body, plain: body.replace(/<[^>]+>/g, ' ') });
  assert.equal(matchIdentity(mk('https://n.example/a', 'Synthlabs ships things. <a href="https://synthlabs.example/">site</a>'), identity).status, 'confirmed');
  assert.equal(matchIdentity(mk('https://n.example/b', 'Synthlabs ships things. <a href="https://synthlabs-ai.example/">site</a>'), identity).status, 'ambiguous');
  assert.equal(matchIdentity(mk('https://n.example/c', 'Synthlabs ships things.'), identity).status, 'ambiguous');
  assert.equal(matchIdentity(mk('https://n.example/d', 'Nothing relevant here.'), identity).status, 'mismatch');
});

test('review: independence, justification and ordering', () => {
  const ev = { admission: { status: 'evidence', reasons: [] }, review: emptyReview(), checks: { sourceRetrieved: { status: 'pass' }, quoteFound: { status: 'pass' } } };
  assert.throws(() => applyReview(ev, { layer: 'sourceExists', decision: 'confirmed', justification: '' }, user), ReviewError);
  assert.throws(() => applyReview(ev, { layer: 'capabilityVerified', decision: 'confirmed', justification: 'SYNTHETIC check done' }, user), /Confirm source/);
  applyReview(ev, { layer: 'sourceExists', decision: 'confirmed', justification: 'SYNTHETIC check done' }, user);
  applyReview(ev, { layer: 'supportConfirmed', decision: 'confirmed', justification: 'SYNTHETIC check done' }, user);
  assert.equal(ev.verificationStatus, 'unverified');
  applyReview(ev, { layer: 'capabilityVerified', decision: 'confirmed', justification: 'SYNTHETIC check done' }, user);
  assert.equal(ev.verificationStatus, 'verified');
  const reg = { ...ev, review: { ...ev.review, capabilityVerified: null }, regulatory: { topics: ['GDPR'] } };
  assert.throws(() => applyReview(reg, { layer: 'capabilityVerified', decision: 'confirmed', justification: 'SYNTHETIC check done' }, user), /Regulatory/);
  const q = { admission: { status: 'quarantined', reasons: [{ code: 'duplicate' }] }, review: emptyReview(), checks: ev.checks };
  assert.throws(() => releaseQuarantine(q, { justification: 'SYNTHETIC release reason' }, user), /Not releasable/);
});
