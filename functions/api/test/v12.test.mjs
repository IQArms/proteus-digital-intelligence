// Methodology 1.2 unit tests: search timeout/retry policy, marketplace listing filter, sealed-run UI.
// All organizations, URLs and titles here are SYNTHETIC test data (except well-known public hostnames).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withTimeoutRetry, ResearchUnavailableError, SEARCH_TIMEOUT_MS, SEARCH_MAX_ATTEMPTS } from '../lib/search.mjs';
import { marketplaceExclusion } from '../lib/discovery.mjs';
import { METHODOLOGY_VERSION } from '../lib/engine.mjs';

const timeoutErr = () => new ResearchUnavailableError('AI/search service unavailable: timeout');
const seq = (...outcomes) => { let i = 0; return async () => { const o = outcomes[i++]; if (o instanceof Error) throw o; return o; }; };

test('version and limits: methodology 1.2, 75 s per attempt, at most 2 attempts', () => {
  assert.equal(METHODOLOGY_VERSION, 'pillar2-discovery/1.2');
  assert.equal(SEARCH_TIMEOUT_MS, 75000);
  assert.equal(SEARCH_MAX_ATTEMPTS, 2);
});

test('retry: success first time → one attempt recorded', async () => {
  const r = await withTimeoutRetry(seq({ v: 1 }));
  assert.equal(r.v, 1);
  assert.deepEqual(r.attempts.map((a) => a.outcome), ['ok']);
});

test('retry: timeout then success → two attempts recorded', async () => {
  const r = await withTimeoutRetry(seq(timeoutErr(), { v: 2 }));
  assert.deepEqual(r.attempts.map((a) => a.outcome), ['timeout', 'ok']);
  assert.equal(r.attempts[0].n, 1);
  assert.equal(r.attempts[1].n, 2);
});

test('retry: two timeouts → fails after exactly two attempts (no indefinite retry)', async () => {
  let calls = 0;
  const err = await withTimeoutRetry(async () => { calls++; throw timeoutErr(); }).catch((e) => e);
  assert.equal(calls, 2);
  assert.ok(err instanceof ResearchUnavailableError);
  assert.deepEqual(err.attempts.map((a) => a.outcome), ['timeout', 'timeout']);
});

test('retry: non-timeout errors are not retried', async () => {
  let calls = 0;
  const err = await withTimeoutRetry(async () => { calls++; throw new ResearchUnavailableError('AI/search service returned HTTP 503: x'); }).catch((e) => e);
  assert.equal(calls, 1);
  assert.deepEqual(err.attempts.map((a) => a.outcome), ['error']);
});

const ID = { name: 'Synthlabs', nameVariants: ['Synthlabs'], legalName: 'Synthlabs Kft.', domain: 'synthlabs.example', hosts: ['synthlabs.example', 'www.synthlabs.example'], products: ['DocFlow Synth'], profiles: ['https://www.ebay.com/str/synthlabsofficial'] };
const ex = (url, searchTitle = null) => marketplaceExclusion({ url, searchTitle }, ID);

test('marketplace filter: unrelated product/search listings are excluded with a reason', () => {
  for (const u of ['https://www.ebay.com/itm/327429555451', 'https://cafr.ebay.ca/itm/326985347177', 'https://www.ebay.com/shop/all-in-one-pos-terminal?_nkw=x',
    'https://www.amazon.de/Some-Product/dp/B000000000', 'https://www.amazon.com/s?k=steam+roller', 'https://www.aliexpress.com/item/100500.html',
    'https://www.etsy.com/listing/123/synthetic-mug', 'https://www.vatera.hu/valami-termek-3301234567.html']) {
    const x = ex(u, 'ebay.com');
    assert.ok(x, `expected exclusion: ${u}`);
    assert.equal(x.rule, 'marketplace_product_listing');
    assert.ok(x.reason && x.marketplace);
  }
});

test('marketplace filter: legitimate or potentially relevant pages are kept', () => {
  for (const u of ['https://apps.apple.com/app/docflow/id123', 'https://play.google.com/store/apps/details?id=example.synth',
    'https://synthlabs.example/products/docflow', 'https://shop.synthlabs.example/itm/1', // official domain
    'https://www.ebay.com/str/synthlabsofficial', 'https://www.ebay.com/str/othershop', 'https://www.ebay.com/usr/someseller', // stores / sellers
    'https://aws.amazon.com/products/compute/', 'https://www.amazon.jobs/en/teams/ai', 'https://news.example/ebay-itm-story',
    'https://www.linkedin.com/company/synthlabs']) assert.equal(ex(u), null, `must keep: ${u}`);
  // A listing whose search title names the organization, its product or its domain continues to identity matching.
  assert.equal(ex('https://www.ebay.com/itm/1', 'Synthlabs DocFlow licence'), null);
  assert.equal(ex('https://www.amazon.com/x/dp/B1', 'DocFlow Synth – book'), null);
  assert.equal(ex('https://www.ebay.com/itm/2', 'synthlabs.example sticker'), null);
});

test('A: sealed runs never show "Retry step"; HU/EN explanation exists', async () => {
  const src = readFileSync(new URL('../../../site/js/views/run.js', import.meta.url), 'utf8');
  assert.match(src, /s\.status === 'failed' && canRun && !run\.sealed \?/);
  assert.match(src, /run\.sealed \?/);
  const { default: en } = await import('../../../site/js/locales/en.js');
  const { default: hu } = await import('../../../site/js/locales/hu.js');
  for (const k of ['run.sealedInfo', 'run.sealedFailed', 'run.attempts', 'run.attempt.ok', 'run.attempt.timeout', 'run.attempt.error', 'cov.excluded', 'cov.excludedShort', 'cov.exclRule.marketplace_product_listing']) {
    assert.ok(en[k] && hu[k] && en[k] !== hu[k], k);
  }
  assert.match(en['run.sealedFailed'], /immutable/);
  assert.match(hu['run.sealedFailed'], /megváltoztathatatlan/);
});
