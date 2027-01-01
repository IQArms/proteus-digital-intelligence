// Research run orchestration (methodology 1.1). A run is a list of steps executed one at a time
// (each call to runNextStep does one step), so a run survives function timeouts,
// shows live progress, and can be resumed step by step.
//
//   site          passive official-site observation → identity profile → deterministic query plan (saved)
//   disc:<cat>    app-planned searches (links only) → polite retrieval → source typing → identity matching
//   ana:<cat>     quoted extraction from retrieved pages → quote check → semantic check → quality → admission
//   consolidate   duplicates/contradictions → AI summary over admitted evidence → coverage → seal
//
// Failed searches are recorded as failed; they are never replaced by AI-written findings.
// This module never writes `review.*` (human governance lives in review.mjs).
import { createHash, randomUUID } from 'node:crypto';
import { getJson, getJsonWithEtag, putJson, writeJson, keys, newId, audit, ConcurrentModificationError } from './store.mjs';
import { scanOfficialSite } from './site-scan.mjs';
import { retrievePage, robotsCache } from './fetcher.mjs';
import { canonicalUrl, hostOf, registrableDomain, decodeEntities } from './urls.mjs';
import { discover, analyzePages, semanticValidate, synthesize, ResearchUnavailableError } from './search.mjs';
import { defaultProvider, assertProvider } from './provider.mjs';
import { defaultSearchProvider } from './search-provider.mjs';
import { buildIdentity, buildQueryPlan, markExecuted, marketplaceExclusion, classifySource, reliabilityFor, matchIdentity, selectPassage, CATEGORY_KEYWORDS } from './discovery.mjs';
import { findQuote, stageFrom, dateFromQuote, natureByRules, admit, norm, SEMANTIC_VERDICTS } from './validate.mjs';
import { incompleteIssue, groundingIssues, competencyIssue, regulatoryInfo, findDuplicates, findContradictions } from './quality.mjs';

export const SCHEMA_VERSION_RUN = 'proteus-pillar2/1.1';
export const METHODOLOGY_VERSION = 'pillar2-discovery/1.2';

const providerFor = (ctx) => assertProvider(ctx.deps?.aiProvider || defaultProvider);
const searchFor = (ctx) => ctx.deps?.searchProvider || defaultSearchProvider;
export const TAXONOMY_BASE = 'proteus-p2-capabilities/1';
export { reliabilityFor };

const STEP_LOCK_MS = 300_000; // lease exceeds the 240 s function timeout; ownership is still revalidated before commit
const STAGE_CATEGORIES = ['ai', 'innovation', 'services_automation', 'technology', 'digital_presence'];
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
export const fingerprint = (...parts) => sha(parts.map(norm).join('|')).slice(0, 16);

export function taxonomyOf(categories) {
  const frozen = categories.map(({ id, code, label, focus }) => ({ id, code, label, focus }));
  const hash = sha(JSON.stringify(frozen)).slice(0, 12);
  return { version: `${TAXONOMY_BASE}+${hash}`, hash, categories: frozen };
}

export const isLegacyRun = (run) => !run?.schemaVersion;

export async function startRun(org, user, settings, lang, options = {}) {
  const cats = options.categories || settings.categories.filter((c) => c.enabled);
  const r = settings.research;
  const run = {
    id: newId('run'), orgId: org.id, schemaVersion: SCHEMA_VERSION_RUN,
    methodologyVersion: METHODOLOGY_VERSION, taxonomy: taxonomyOf(cats),
    status: 'running', lang,
    createdAt: new Date().toISOString(), createdBy: { id: user.id, name: user.name },
    completedAt: null, previousRunId: org.lastRunId || null,
    config: {
      discoveryModel: r.discoveryModel, analysisModel: r.analysisModel, validationModel: r.validationModel, synthesisModel: r.synthesisModel,
      searchModel: r.discoveryModel, // 1.0 field name kept for consumers
      pagesPerCategory: r.pagesPerCategory, charsPerPage: r.charsPerPage, semanticValidation: r.semanticValidation !== false,
      maxCreditsPerRun: r.maxCreditsPerRun, maxSitePages: r.maxSitePages, outdatedAfterYears: r.outdatedAfterYears,
      categories: cats.map((c) => c.id),
      researchWebsites: Array.isArray(options.researchWebsites) ? options.researchWebsites.slice(0, 10) : [],
      pilot: options.pilot === true,
      providerBudget: options.pilot === true ? { tavily: 0, gemini: 0, maxTavily: 1, maxGemini: 3 } : null,
    },
    identity: null, queryPlan: [],
    coverage: Object.fromEntries(cats.map((c) => [c.id, { status: 'not_attempted' }])),
    pilot: options.pilot === true ? { selectedCategory: cats[0]?.id || null, executedCategories: [], unexecutedCategories: settings.categories.filter((c) => c.enabled && !cats.some((x) => x.id === c.id)).map((c) => c.id), partial: true } : null,
    steps: [
      { id: 'site', type: 'site', status: 'pending' },
      ...cats.flatMap((c) => [
        { id: `disc:${c.id}`, type: 'discovery', categoryId: c.id, status: 'pending' },
        { id: `ana:${c.id}`, type: 'analysis', categoryId: c.id, status: 'pending' },
      ]),
      { id: 'consolidate', type: 'consolidate', status: 'pending' },
    ],
    limitations: [], gaps: {}, conflicts: [], opportunities: {}, summary: null,
    usage: { credits: 0, promptTokens: 0, outputTokens: 0, calls: [], note: 'Credits as billed by the AI proxy (x-openkbs-cost-credits header); token-based estimate only when the header is missing.' },
    sealed: false, sealedAt: null, integrity: null,
  };
  await Promise.all([
    writeJson(keys.run(org.id, run.id), run, { createOnly: true }),
    putJson(keys.evidence(org.id, run.id), []),
    putJson(keys.sources(org.id, run.id), []),
    putJson(keys.hypotheses(org.id, run.id), []),
    putJson(keys.passages(org.id, run.id), {}),
  ]);
  const orgDoc = await getJsonWithEtag(keys.org(org.id));
  try { await writeJson(keys.org(org.id), { ...orgDoc.value, lastRunId: run.id, lastRunAt: run.createdAt }, { etag: orgDoc.etag }); }
  catch (e) { if (e instanceof ConcurrentModificationError) throw new Error('Organization changed while creating the research run'); throw e; }
  await audit(org.id, user, 'research_run_started', { runId: run.id, categories: run.config.categories, methodologyVersion: METHODOLOGY_VERSION, taxonomyVersion: run.taxonomy.version });
  return run;
}

function addUsage(run, step, role, model, res) {
  if (!res) return;
  const u = res.usage || {};
  run.usage.promptTokens += u.promptTokenCount || 0;
  run.usage.outputTokens += (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
  run.usage.credits = Math.round((run.usage.credits + (res.credits || 0)) * 1000) / 1000;
  run.usage.calls.push({ step, role, model, credits: Math.round((res.credits || 0) * 1000) / 1000, basis: res.creditsBasis || 'estimated' });
}

const overBudget = (run, reserve) => run.config.maxCreditsPerRun && run.usage.credits + reserve > run.config.maxCreditsPerRun;

// ---------- Sources ----------
function relationshipOf(sourceType, identity) {
  if (sourceType === 'official_website' || sourceType === 'official_subdomain') return 'official';
  if (identity?.signals?.includes('linked_from_official_site')) return 'official_profile';
  return { confirmed: 'about_organization', probable: 'probably_about_organization', ambiguous: 'possibly_about_organization', mismatch: 'unrelated' }[identity?.status] || 'unknown';
}

function makeSource(ctx, { url, originalUrl, page, retrieval, method, categoryId, stepId, searchTitle, idMatch }) {
  const finalUrl = page?.url || canonicalUrl(url) || url;
  const canon = page?.canonical && registrableDomain(hostOf(page.canonical)) === registrableDomain(hostOf(finalUrl)) ? page.canonical : finalUrl;
  const { sourceType, personalProfile } = classifySource(canon, ctx.identity);
  const identity = idMatch ? { ...idMatch, review: null } : { status: 'unknown', signals: [], negative: [], reasons: ['Page not retrieved; identity not assessed.'], method: 'system_rules', review: null };
  const host = hostOf(canon);
  return {
    id: newId('src'), orgId: ctx.orgId, runId: ctx.runId,
    url: canon, canonicalUrl: canon, originalUrl: originalUrl || url, fingerprint: fingerprint(canon),
    title: page?.title || searchTitle || host, searchTitle: searchTitle || null,
    publisher: page?.siteName || host.replace(/^www\./, ''),
    sourceType, personalProfile, relationship: relationshipOf(sourceType, identity),
    publishedDate: page?.publishedDate || null, modifiedDate: page?.modifiedDate || null, dateBasis: page?.basis || null,
    retrievedAt: retrieval?.at || new Date().toISOString(), httpStatus: retrieval?.httpStatus ?? null,
    retrieval: { status: retrieval?.status || 'not_attempted', note: retrieval?.note || null },
    language: page?.language || null,
    collectionMethod: method, discoveredBy: [{ categoryId: categoryId || null, stepId }],
    reliability: reliabilityFor(canon, ctx.orgDomain),
    identity, usedBy: [], hypothesisIds: [],
  };
}

// ---------- Records ----------
function baseRecord(ctx, src, f) {
  return {
    id: newId('ev'), orgId: ctx.orgId, runId: ctx.runId, schemaVersion: SCHEMA_VERSION_RUN,
    methodologyVersion: METHODOLOGY_VERSION, taxonomyVersion: ctx.taxonomyVersion,
    category: f.category, categoryAssignedBy: f.categoryAssignedBy, categorySearched: f.categorySearched || null,
    finding: f.finding, findingLanguage: f.findingLanguage, findingOriginal: f.findingOriginal ?? null, findingOriginalLanguage: f.findingOriginalLanguage ?? null,
    translation: f.translation || null,
    quote: f.quote, quoteLanguage: src.language, quoteTranslation: f.quoteTranslation || null,
    excerpt: f.quote, excerptKind: 'verbatim',
    nature: null, evidenceType: null, stage: null, stageBasis: null, reportedDate: null, dateBasis: null,
    sourceIds: [src.id], sourceId: src.id, sourceTitle: src.title, sourceUrl: src.url, originalUrl: src.originalUrl,
    publisher: src.publisher, publishedDate: src.publishedDate, retrievedAt: src.retrievedAt,
    sourceType: src.sourceType, relationship: src.relationship, reliability: src.reliability, identityStatus: src.identity.status,
    method: f.method, origin: 'public', aiGenerated: f.method !== 'site_observation', aiInterpretation: f.aiInterpretation || null,
    fingerprint: fingerprint(src.url, f.quote),
    checks: {
      sourceRetrieved: { status: src.retrieval.status === 'retrieved' ? 'pass' : 'fail', httpStatus: src.httpStatus, at: src.retrievedAt, by: 'system' },
      quoteFound: { ...f.quoteCheck, by: 'system' },
      semanticSupport: null, nature: null,
      identity: { status: src.identity.status, signals: src.identity.signals, by: 'system', note: 'Organization identity match; separate from evidence validation and capability verification.' },
      quality: { issues: [], by: 'system' },
    },
    regulatory: null, admission: null, flags: [],
    review: { sourceExists: null, supportConfirmed: null, natureConfirmed: null, capabilityVerified: null },
    verificationStatus: 'unverified', reviewerComments: [], reviewedBy: null, reviewedAt: null,
    createdAt: new Date().toISOString(),
  };
}

function finishRecord(rec, src, { aiNature, outdatedAfterYears }) {
  const ruleNature = natureByRules({ method: rec.method, relationship: src.relationship });
  rec.nature = ruleNature;
  rec.evidenceType = ruleNature;
  rec.checks.nature = { value: ruleNature, basis: 'rules', aiSuggestion: aiNature && aiNature !== ruleNature ? aiNature : null, by: 'system' };
  if (rec.method !== 'site_observation') {
    if (STAGE_CATEGORIES.includes(rec.category)) {
      rec.stage = stageFrom(rec.quote);
      rec.stageBasis = rec.stage ? 'quote_wording' : null;
    }
    rec.reportedDate = dateFromQuote(rec.quote);
    rec.dateBasis = rec.reportedDate ? 'quote' : null;
    const issues = [incompleteIssue(rec.finding, rec.quote), ...groundingIssues(rec.finding, rec.quote, src), competencyIssue(rec.category, rec.quote, rec.finding)].filter(Boolean);
    rec.checks.quality.issues.push(...issues);
  }
  rec.regulatory = regulatoryInfo(`${rec.quote} ${rec.finding}`, { sourceType: src.sourceType, url: src.url });
  const verifiedDate = rec.reportedDate || src.publishedDate || null; // never AI-provided
  const year = parseInt(String(verifiedDate || '').slice(0, 4), 10);
  if (year && year <= new Date().getFullYear() - outdatedAfterYears) rec.flags.push('possibly_outdated');
  rec.admission = { ...admit(rec), decidedBy: 'system', at: new Date().toISOString(), release: null };
  return rec;
}

function toHypothesis(rec) {
  return {
    id: rec.id.replace(/^ev_/, 'hyp_'), orgId: rec.orgId, runId: rec.runId, schemaVersion: SCHEMA_VERSION_RUN,
    category: rec.category, statement: rec.finding, statementLanguage: rec.findingLanguage, statementOriginal: rec.findingOriginal,
    quote: rec.quote, sourceId: rec.sourceId, sourceUrl: rec.sourceUrl, sourceType: rec.sourceType, identityStatus: rec.identityStatus,
    reasons: rec.admission.reasons, checks: rec.checks, aiGenerated: true, fingerprint: rec.fingerprint,
    note: 'Not evidence. The statement was not supported by a verifiable quote from the retrieved source.',
    createdAt: rec.createdAt,
  };
}

function quoteHaystack(page, quoteIn) {
  if (quoteIn === 'title') return page.title;
  if (quoteIn === 'header') return Object.entries(page.headers).map(([k, v]) => `${k}: ${v}`).join('\n');
  if (quoteIn === 'meta') return decodeEntities(page.html);
  if (quoteIn === 'text') return page.plain;
  return page.html;
}

// ---------- Steps ----------
async function stepSite(run, ctx, settings, data) {
  // Older organization records may contain a free-form or stale website value.
  // A bad legacy value must not abort an otherwise valid research run; only
  // pass URLs that the retrieval provider can actually fetch.
  const isUsableWebsite = (value) => {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      const url = new URL(value.trim());
      return /^https?:$/.test(url.protocol) && url.hostname.includes('.');
    } catch { return false; }
  };
  const websites = [ctx.website, ...(run.config.researchWebsites || [])]
    .filter(isUsableWebsite)
    .filter((url, i, all) => all.indexOf(url) === i);
  const results = await Promise.all(websites.map((website) => (ctx.deps?.retrieveProvider || scanOfficialSite)(website, { maxPages: run.config.maxSitePages, limitations: run.limitations })));
  const res = { pages: results.flatMap((item) => item.pages || []), findings: results.flatMap((item) => item.findings || []), home: results[0]?.home || null };
  ctx.identity = buildIdentity(ctx.org, res.home);
  run.identity = ctx.identity;
  const byUrl = new Map();
  for (const page of res.pages) {
    const src = makeSource(ctx, { url: page.url, originalUrl: page.retrieval.originalUrl, page, retrieval: page.retrieval, method: 'site_observation', stepId: 'site', idMatch: matchIdentity(page, ctx.identity) });
    src.pageType = page.pageType;
    data.sources.push(src);
    byUrl.set(page.url, { src, page });
  }
  for (const f of res.findings) {
    const hit = byUrl.get(f.sourceUrl);
    if (!hit) continue;
    const quoteCheck = findQuote(f.quote, quoteHaystack(hit.page, f.quoteIn));
    const rec = baseRecord(ctx, hit.src, { ...f, categoryAssignedBy: 'rule', findingLanguage: 'en', quoteCheck: { ...quoteCheck, location: f.quoteIn } });
    rec.checks.semanticSupport = { verdict: quoteCheck.status === 'pass' ? 'supports' : null, overstated: false, method: 'rule_based_observation', aiAssisted: false, note: 'System-generated statement describing the quoted page element; no AI involved.' };
    finishRecord(rec, hit.src, { outdatedAfterYears: run.config.outdatedAfterYears });
    if (rec.admission.status === 'hypothesis') data.hypotheses.push(toHypothesis(rec));
    else { data.evidence.push(rec); hit.src.usedBy.push(rec.id); }
  }
  if (!res.pages.length) run.limitations.push('The official website could not be retrieved; site observation produced no evidence and the identity profile uses the organization record only.');
  const cats = settings.categories.filter((c) => run.config.categories.includes(c.id));
  run.queryPlan = buildQueryPlan(ctx.identity, cats);
  return { pages: res.pages.length, observations: res.findings.length, queriesPlanned: run.queryPlan.length };
}

async function stepDiscovery(run, ctx, step, data) {
  const cat = step.categoryId;
  const items = run.queryPlan.filter((q) => q.categoryId === cat);
  const cov = run.coverage[cat] = { status: 'not_attempted', queriesPlanned: items.length, queriesExecuted: 0, linksReturned: 0, linksNew: 0, selected: 0, retrieved: 0, retrievalIssues: {}, identity: {}, analyzedSources: 0, findingsExtracted: 0 };
  if (overBudget(run, 1.2)) {
    items.forEach((q) => { q.status = 'not_executed'; q.error = 'run credit limit reached'; });
    cov.note = 'Skipped: run credit limit reached.';
    run.limitations.push(`${cat}: discovery skipped because the run credit limit (${run.config.maxCreditsPerRun}) was reached.`);
    return { skipped: 'budget' };
  }
  let d;
  try {
    d = await ctx.searchCall(items.map((q) => q.query), { model: run.config.discoveryModel });
  } catch (e) {
    const unavailable = e instanceof ResearchUnavailableError;
    const safeError = e.details?.diagnostic?.provider === 'tavily' ? 'Tavily request failed' : String(e.message).slice(0, 300);
    items.forEach((q) => { q.status = unavailable ? 'service_unavailable' : 'failed'; q.error = safeError; });
    cov.status = unavailable ? 'service_unavailable' : 'failed';
    cov.note = safeError;
    cov.searchAttempts = step.searchAttempts = e.attempts || null;
    const tries = e.attempts?.length > 1 ? ` after ${e.attempts.length} attempts` : '';
    run.limitations.push(`${cat}: search could not be executed${tries} (${cov.note}). No findings were generated for this search.`);
    throw e;
  }
  cov.searchAttempts = step.searchAttempts = d.attempts || null;
  cov.resultDiagnostics = { ...(d.diagnostics || {}), linksReceived: Array.isArray(d.links) ? d.links.length : 0 };
  addUsage(run, step.id, 'discovery', run.config.discoveryModel, d);
  const links = [];
  const seen = new Set(data.sources.map((s) => s.url));
  for (const l of d.links) {
    const url = canonicalUrl(l.url);
    if (!url || /(^|\.)(google\.[a-z.]+|vertexaisearch\.cloud\.google\.com|googleusercontent\.com)$/.test(hostOf(url))) continue;
    if (links.some((x) => x.url === url)) continue;
    links.push({ ...l, url, originalUrl: l.url, known: seen.has(url) });
  }
  const ex = markExecuted(items, d.executed, { linkCount: links.length });
  cov.queriesExecuted = ex.executed;
  if (ex.unplanned.length) cov.unplannedQueries = ex.unplanned;
  cov.linksReturned = links.length;
  cov.resultDiagnostics.linksCanonicalized = links.length;
  cov.excludedLinks = [];
  const fresh = links.filter((l) => {
    if (l.known) return false;
    const x = marketplaceExclusion(l, ctx.identity);
    if (x) cov.excludedLinks.push(x);
    return !x;
  });
  cov.linksNew = fresh.length;
  cov.resultDiagnostics.linksNew = fresh.length;
  cov.resultDiagnostics.excluded = cov.excludedLinks.length;
  if (!ex.executed) {
    cov.status = 'failed';
    cov.note = 'The search service did not report executing any planned query.';
    run.limitations.push(`${cat}: the search service did not execute the planned queries; no findings were generated for this search.`);
    return { linksReturned: links.length, executed: 0 };
  }
  // Selection: at most 2 pages per host; alternate official and third-party pages.
  const n = run.config.pagesPerCategory;
  const off = fresh.filter((l) => registrableDomain(hostOf(l.url)) !== ctx.identity.domain);
  const own = fresh.filter((l) => registrableDomain(hostOf(l.url)) === ctx.identity.domain);
  const perHost = {};
  const pick = [];
  const take = (l) => { const h = hostOf(l.url); if ((perHost[h] || 0) >= 2 || pick.length >= n) return; perHost[h] = (perHost[h] || 0) + 1; pick.push(l); };
  for (let i = 0; pick.length < n && (i < off.length || i < own.length); i++) { if (off[i]) take(off[i]); if (own[i]) take(own[i]); }
  cov.selected = pick.length;
  cov.resultDiagnostics.selected = pick.length;
  const allowed = robotsCache();
  const retrieve = ctx.deps?.retrieveProvider || retrievePage;
  const results = await Promise.all(pick.map(async (l) => ({ l, ...(await retrieve(l.url, { allowed, timeoutMs: 8000 })) })));
  for (const { l, retrieval, page } of results) {
    if (page && seen.has(page.url)) continue; // redirect to an already-known page
    const linkedFromOfficial = ctx.identity.profiles.some((p) => canonicalUrl(p) === (page?.url || l.url));
    const idMatch = page ? matchIdentity(page, ctx.identity, { linkedFromOfficial }) : null;
    const src = makeSource(ctx, { url: page?.url || l.url, originalUrl: l.originalUrl, page, retrieval, method: 'search_discovery', categoryId: cat, stepId: step.id, searchTitle: l.searchTitle, idMatch });
    data.sources.push(src);
    seen.add(src.url);
    if (retrieval.status !== 'retrieved') { cov.retrievalIssues[retrieval.status] = (cov.retrievalIssues[retrieval.status] || 0) + 1; continue; }
    cov.retrieved++;
    cov.identity[src.identity.status] = (cov.identity[src.identity.status] || 0) + 1;
    if (src.identity.status === 'mismatch') continue; // excluded with reason; never analysed
    data.passages[src.id] = {
      categoryId: cat, url: src.url, title: src.title, language: src.language, analyzed: false,
      text: selectPassage(page.plain, { identity: ctx.identity, keywords: CATEGORY_KEYWORDS[cat] || [], maxChars: run.config.charsPerPage }),
    };
  }
  cov.resultDiagnostics.retrieved = cov.retrieved;
  const analyzable = Object.values(data.passages).filter((p) => p.categoryId === cat).length;
  cov.status = analyzable ? 'searched' : 'completed_no_sources';
  if (!analyzable) cov.note = links.length ? 'Searches returned results, but no new page about the organization could be retrieved.' : 'Searches executed; no results returned.';
  return { executed: ex.executed, linksReturned: links.length, excluded: cov.excludedLinks.length, retrieved: cov.retrieved, analyzable, searchAttempts: d.attempts?.length || 1 };
}

async function stepAnalysis(run, ctx, step, data, settings) {
  const cat = step.categoryId;
  const cov = run.coverage[cat];
  const pending = Object.entries(data.passages).filter(([, p]) => p.categoryId === cat && !p.analyzed);
  if (!pending.length) return { skipped: 'no_retrieved_sources' }; // no AI call when nothing was retrieved
  if (overBudget(run, 0.9)) {
    cov.status = 'not_attempted';
    cov.note = 'Analysis skipped: run credit limit reached.';
    run.limitations.push(`${cat}: analysis skipped because the run credit limit (${run.config.maxCreditsPerRun}) was reached.`);
    return { skipped: 'budget' };
  }
  const cats = settings.categories.filter((c) => run.config.categories.includes(c.id));
  const refs = pending.map(([id, p], i) => ({ ref: `S${i + 1}`, sourceId: id, url: p.url, title: p.title, text: p.text }));
  let a;
  try {
      a = await ctx.aiCall('analyzePages', ctx.identity, cats, refs, { model: run.config.analysisModel, lang: run.lang });
  } catch (e) {
    cov.status = e instanceof ResearchUnavailableError ? 'service_unavailable' : 'failed';
    cov.note = String(e.message).slice(0, 300);
    run.limitations.push(`${cat}: analysis of retrieved pages failed (${cov.note}). No findings were generated.`);
    throw e;
  }
  addUsage(run, step.id, 'analysis', run.config.analysisModel, a);
  if (!a.parseOk) run.limitations.push(`${cat}: the analysis output could not be parsed; no findings were stored for this step.`);
  const cands = [];
  for (const pr of a.pages) {
    const ref = refs.find((r) => r.ref === pr.ref);
    if (!ref) continue;
    const src = data.sources.find((s) => s.id === ref.sourceId);
    if (pr.language && !src.language) src.language = String(pr.language).slice(0, 5).toLowerCase();
    src.identity.aiHint = ['yes', 'no', 'unclear'].includes(pr.about_organization) ? pr.about_organization : null;
    for (const f of (Array.isArray(pr.findings) ? pr.findings : []).slice(0, 6)) {
      const quote = String(f.quote || '').trim().slice(0, 600);
      const statement = String(f.statement || '').trim().slice(0, 800);
      if (!statement) continue;
      const validCat = run.config.categories.includes(f.category);
      const lang = run.lang;
      const srcLang = src.language || null;
      const translated = srcLang && srcLang !== lang;
      const rec = baseRecord(ctx, src, {
        category: validCat ? f.category : cat, categoryAssignedBy: validCat ? 'ai' : 'search_category_fallback', categorySearched: cat,
        finding: statement, findingLanguage: lang,
        findingOriginal: translated ? String(f.statement_original || '').trim().slice(0, 800) || null : statement, findingOriginalLanguage: srcLang || lang,
        translation: translated ? { machineTranslated: true, from: srcLang, to: lang, model: run.config.analysisModel } : null,
        quote, quoteTranslation: translated && f.quote_translation ? { text: String(f.quote_translation).slice(0, 800), language: lang, machineTranslated: true, model: run.config.analysisModel } : null,
        quoteCheck: { ...findQuote(quote, data.passages[src.id].text), location: 'retrieved_text' },
        method: 'search_discovery',
      });
      if (!validCat) rec.checks.quality.issues.push({ code: 'classification_uncertain', detail: `AI returned an unknown category "${String(f.category).slice(0, 40)}".` });
      rec._aiNature = f.nature_hint;
      cands.push({ rec, src });
    }
    data.passages[ref.sourceId].analyzed = true;
  }
  for (const [, p] of pending) p.analyzed = true;
  cov.analyzedSources = pending.length;
  cov.findingsExtracted = cands.length;

  // Layer 3: AI-assisted semantic support (only for records whose quote was found).
  const toCheck = cands.filter((c) => c.rec.checks.quoteFound.status === 'pass');
  let sem = new Map();
  let semNote = null;
  if (!run.config.semanticValidation) semNote = 'Semantic validation disabled in settings.';
  else if (toCheck.length && overBudget(run, 0.4)) semNote = 'Semantic validation skipped: run credit limit reached.';
  else if (toCheck.length) {
    try {
      const v = await ctx.aiCall('semanticValidate', toCheck.map((c, i) => ({ id: `F${i + 1}`, quote: c.rec.quote, statement: c.rec.finding })), { model: run.config.validationModel });
      addUsage(run, step.id, 'semantic_validation', run.config.validationModel, v);
      toCheck.forEach((c, i) => { const r = v.results.find((x) => x.id === `F${i + 1}`); if (r) sem.set(c.rec.id, r); });
    } catch (e) { semNote = `Semantic validation unavailable: ${String(e.message).slice(0, 200)}`; }
  }
  let ev = 0, q = 0, h = 0;
  for (const { rec, src } of cands) {
    const r = sem.get(rec.id);
    rec.checks.semanticSupport = r && SEMANTIC_VERDICTS.includes(r.verdict)
      ? { verdict: r.verdict, overstated: r.overstated === true, rationale: String(r.rationale || '').slice(0, 300), model: run.config.validationModel, aiAssisted: true, note: 'AI-assisted check of quote vs statement. Not human verification.' }
      : { verdict: null, overstated: false, aiAssisted: true, note: rec.checks.quoteFound.status !== 'pass' ? 'Not checked: quote not found.' : semNote || 'No verdict returned for this finding.' };
    const aiNature = r?.nature || rec._aiNature;
    delete rec._aiNature;
    finishRecord(rec, src, { aiNature, outdatedAfterYears: run.config.outdatedAfterYears });
    if (rec.admission.status === 'hypothesis') { const hy = toHypothesis(rec); data.hypotheses.push(hy); src.hypothesisIds.push(hy.id); h++; }
    else { data.evidence.push(rec); src.usedBy.push(rec.id); rec.admission.status === 'evidence' ? ev++ : q++; }
  }
  cov.status = 'completed_with_sources';
  return { analyzed: pending.length, extracted: cands.length, admitted: ev, quarantined: q, hypotheses: h };
}

function quarantineWith(rec, reason) {
  if (!rec.admission.reasons.some((r) => r.code === reason.code)) rec.admission.reasons.push(reason);
  rec.admission.status = 'quarantined';
}

async function stepConsolidate(run, ctx, step, data, settings, org) {
  const { evidence } = data;
  let duplicates = 0;
  for (const d of findDuplicates(evidence)) {
    const rec = evidence.find((e) => e.id === d.id);
    quarantineWith(rec, { code: 'duplicate', detail: d.duplicateOf });
    rec.duplicateOf = d.duplicateOf;
    duplicates++;
  }
  const live = evidence.filter((e) => e.admission.reasons.every((r) => r.code !== 'duplicate'));
  run.conflicts = findContradictions(live);
  const admitted = () => evidence.filter((e) => e.admission.status === 'evidence');
  if (admitted().length && !overBudget(run, 0.4)) {
    try {
      const syn = await ctx.aiCall('synthesize', org, admitted(), { model: run.config.synthesisModel, lang: run.lang });
      addUsage(run, step.id, 'synthesis', run.config.synthesisModel, syn);
      for (const c of syn.conflicts) {
        if (!Array.isArray(c.ids) || c.ids.length < 2 || !c.ids.every((id) => evidence.some((e) => e.id === id))) continue;
        run.conflicts.push({ ids: c.ids.slice(0, 4), method: 'ai', aiGenerated: true, model: run.config.synthesisModel, explanation: String(c.explanation || '').slice(0, 400) });
      }
      run.summary = syn.summary ? { text: syn.summary, aiGenerated: true, model: run.config.synthesisModel, basis: 'admitted evidence at consolidation' } : null;
      run.opportunities = syn.opportunities || {};
    } catch (e) {
      run.limitations.push(`Summary not generated: ${String(e.message).slice(0, 200)}`);
    }
  }
  for (const c of run.conflicts) {
    for (const id of c.ids) {
      const rec = evidence.find((e) => e.id === id);
      if (!rec) continue;
      quarantineWith(rec, { code: 'contradiction', detail: `${c.method === 'ai' ? 'AI-detected' : 'Rule-detected'}: ${c.explanation} (${c.ids.filter((x) => x !== id).join(', ')})` });
      if (!rec.flags.includes('conflict')) rec.flags.push('conflict');
    }
  }
  // Coverage and gaps per category (deterministic).
  for (const cid of run.config.categories) {
    const cov = run.coverage[cid] ||= { status: 'not_attempted' };
    const inCat = evidence.filter((e) => e.category === cid);
    cov.evidence = inCat.filter((e) => e.admission.status === 'evidence').length;
    cov.quarantined = inCat.filter((e) => e.admission.status === 'quarantined').length;
    cov.hypotheses = data.hypotheses.filter((h) => h.category === cid).length;
    cov.siteObservations = inCat.filter((e) => e.method === 'site_observation' && e.admission.status === 'evidence').length;
    if (cov.status === 'searched') cov.status = 'completed_with_sources';
    if (cov.status === 'completed_no_sources' && cov.siteObservations) cov.status = 'site_observation_only';
    const gaps = [];
    if (['failed', 'service_unavailable', 'not_attempted'].includes(cov.status)) gaps.push(`Research for this category was not completed (${cov.status.replace(/_/g, ' ')}); absence of findings says nothing about the capability.`);
    else if (!cov.evidence && !cov.quarantined) gaps.push('No source-supported public information was found in the sources retrieved for this category.');
    else if (!cov.evidence) gaps.push('Only quarantined findings exist; they need supporting evidence and review before they can be used.');
    const third = inCat.filter((e) => e.admission.status === 'evidence' && e.relationship !== 'official' && e.method !== 'site_observation').length;
    if (cov.evidence && !third) gaps.push('No independent (third-party) source confirms the findings; they rest on the organization\'s own publications.');
    run.gaps[cid] = gaps;
  }
  return { duplicates, conflicts: run.conflicts.length, admitted: admitted().length };
}

function seal(run, data) {
  const content = { evidence: data.evidence, sources: data.sources, hypotheses: data.hypotheses };
  run.sealed = true;
  run.sealedAt = new Date().toISOString();
  run.integrity = {
    algorithm: 'sha256',
    researchOutput: sha(JSON.stringify(content)),
    counts: { evidence: data.evidence.length, sources: data.sources.length, hypotheses: data.hypotheses.length },
    note: 'Hash of the research output at sealing (snapshot stored separately). Later human review is recorded in review fields and the audit trail; it does not alter the snapshot.',
  };
  return content;
}

export async function runNextStep(org, runId, settings, user, deps = {}) {
  const runKey = keys.run(org.id, runId);
  const runDoc = await getJsonWithEtag(runKey);
  const run = runDoc.value;
  if (!run) throw new Error('Run not found');
  if (run.status !== 'running' || isLegacyRun(run)) return run;
  const busy = run.steps.find((s) => s.status === 'running' && Date.now() - Date.parse(s.startedAt) < STEP_LOCK_MS);
  if (busy) return run;
  const step = run.steps.find((s) => s.status === 'pending' || s.status === 'running');
  if (!step) return run;

  step.status = 'running';
  step.startedAt = new Date().toISOString();
  step.lock = { lockId: randomUUID(), ownerId: user?.id || 'request', acquiredAt: step.startedAt, expiresAt: new Date(Date.now() + STEP_LOCK_MS).toISOString(), stepId: step.id, runId };
  const lockId = step.lock.lockId;
  try { await writeJson(runKey, run, { etag: runDoc.etag }); }
  catch (e) { if (e instanceof ConcurrentModificationError) throw new Error('This research step is already being processed by another request.'); throw e; }

  const [evidenceDoc, sourcesDoc, hypothesesDoc, passagesDoc] = await Promise.all([
    getJsonWithEtag(keys.evidence(org.id, runId), []), getJsonWithEtag(keys.sources(org.id, runId), []),
    getJsonWithEtag(keys.hypotheses(org.id, runId), []), getJsonWithEtag(keys.passages(org.id, runId), {}),
  ]);
  const evidence = evidenceDoc.value, sources = sourcesDoc.value, hypotheses = hypothesesDoc.value, passages = passagesDoc.value;
  const data = { evidence, sources, hypotheses, passages };
  const ctx = {
    org, orgId: org.id, runId, website: org.website, orgDomain: registrableDomain(hostOf(org.website)),
    identity: run.identity, taxonomyVersion: run.taxonomy.version, deps,
  };
  ctx.reserveProvider = async (providerName) => {
    if (!run.config?.providerBudget) return;
    const latest = await getJsonWithEtag(runKey);
    const budget = latest.value?.config?.providerBudget;
    const max = providerName === 'tavily' ? budget?.maxTavily : budget?.maxGemini;
    if (!budget || !Number.isInteger(max)) throw new Error('Pilot provider budget is missing or inconsistent');
    if ((budget[providerName] || 0) >= max) throw new Error(`${providerName} pilot request budget exhausted`);
    const next = { ...latest.value, config: { ...latest.value.config, providerBudget: { ...budget, [providerName]: (budget[providerName] || 0) + 1 } } };
    await writeJson(runKey, next, { etag: latest.etag });
    // Keep in-memory step mutations made by the active lifecycle operation.
    // The conditional write above only reserves provider budget; replacing the
    // whole run would restore the stale `steps` array from before acquisition.
    run.config = next.config;
  };
  ctx.aiCall = async (method, ...args) => {
    const provider = providerFor(ctx);
    if (run.pilot && provider.name !== 'gemini') throw new Error('Pilot requires the configured Gemini provider');
    await ctx.reserveProvider('gemini');
    return provider[method](...args);
  };
  ctx.searchCall = async (...args) => {
    const provider = searchFor(ctx);
    if (run.pilot && provider.name !== 'tavily') throw new Error('Pilot requires the configured Tavily search provider');
    await ctx.reserveProvider('tavily');
    return provider.discover(...args);
  };
  const before = { ev: evidence.length, src: sources.length, hyp: hypotheses.length };

  try {
    let stats;
    if (step.type === 'site') stats = await stepSite(run, ctx, settings, data);
    else if (step.type === 'discovery') stats = await stepDiscovery(run, ctx, step, data);
    else if (step.type === 'analysis') stats = await stepAnalysis(run, ctx, step, data, settings);
    else if (step.type === 'consolidate') stats = await stepConsolidate(run, ctx, step, data, settings, org);
    step.status = stats?.skipped ? 'skipped' : 'done';
    step.stats = { ...(stats || {}), newEvidence: evidence.length - before.ev, newSources: sources.length - before.src, newHypotheses: hypotheses.length - before.hyp };
  } catch (e) {
    step.status = 'failed';
    const tavilyDiagnostic = e.details?.diagnostic?.provider === 'tavily' && e.details.diagnostic.operation === 'discover';
    step.error = tavilyDiagnostic ? 'Tavily request failed' : e instanceof ResearchUnavailableError ? e.message : `Step failed: ${e.message}`;
    if (tavilyDiagnostic) {
      step.diagnostic = { ...e.details.diagnostic };
      if (step.type === 'discovery' && run.coverage[step.categoryId]) run.coverage[step.categoryId].diagnostic = { ...step.diagnostic };
    }
    if (!run.limitations.some((l) => l.startsWith(step.categoryId || step.id))) run.limitations.push(`${step.id}: ${step.error}`);
    if (step.type === 'discovery') { const ana = run.steps.find((s) => s.id === `ana:${step.categoryId}`); if (ana?.status === 'pending') ana.status = 'skipped'; }
  }
  step.finishedAt = new Date().toISOString();
  if (run.pilot) run.pilot.executedCategories = run.steps.filter((s) => s.categoryId && s.status === 'done').map((s) => s.categoryId).filter((id, i, a) => a.indexOf(id) === i);

  let snapshot = null;
  if (!run.steps.some((s) => s.status === 'pending')) {
    run.status = run.steps.some((s) => s.status === 'failed' || s.status === 'skipped' && s.stats?.skipped === 'budget') || Object.values(run.coverage).some((c) => ['failed', 'service_unavailable', 'not_attempted'].includes(c.status))
      ? 'completed_with_limitations' : 'completed';
    run.completedAt = new Date().toISOString();
    run.stats = {
      evidence: evidence.filter((e) => e.admission.status === 'evidence').length,
      quarantined: evidence.filter((e) => e.admission.status === 'quarantined').length,
      hypotheses: hypotheses.length, sources: sources.length,
    };
    snapshot = seal(run, data);
  }
  // Supporting objects are conditional and written before the run completion marker.
  // If any write fails, the run marker is not advanced; retained partial objects are recoverable.
  await writeJson(keys.evidence(org.id, runId), evidence, { etag: evidenceDoc.etag });
  await writeJson(keys.sources(org.id, runId), sources, { etag: sourcesDoc.etag });
  await writeJson(keys.hypotheses(org.id, runId), hypotheses, { etag: hypothesesDoc.etag });
  await writeJson(keys.passages(org.id, runId), passages, { etag: passagesDoc.etag });
  const latest = await getJsonWithEtag(runKey);
  const current = latest.value?.steps?.find((s) => s.id === step.id);
  if (!current || current.lock?.lockId !== lockId || latest.value.sealed) throw new Error('Research step ownership was lost.');
  await writeJson(runKey, run, { etag: latest.etag });
  if (snapshot) {
    try { await writeJson(keys.snapshot(org.id, runId), { runId, orgId: org.id, sealedAt: run.sealedAt, methodologyVersion: run.methodologyVersion, taxonomyVersion: run.taxonomy.version, integrity: run.integrity, ...snapshot }, { createOnly: true }); }
    catch (e) { if (!(e instanceof ConcurrentModificationError)) throw e; }
    await audit(org.id, user, 'research_run_sealed', { runId, integrity: run.integrity.researchOutput, counts: run.integrity.counts });
  }
  await audit(org.id, user, 'research_step', { runId, step: step.id, status: step.status, error: step.error || null, stats: step.stats });
  return run;
}

export async function retryStep(org, runId, stepId, user) {
  const runDoc = await getJsonWithEtag(keys.run(org.id, runId));
  const run = runDoc.value;
  if (!run || isLegacyRun(run)) throw new Error('Historical runs are read-only');
  if (run.sealed) throw new Error('This research run is sealed and immutable. Start a new research run instead.');
  const step = run.steps.find((s) => s.id === stepId);
  if (!step || step.status !== 'failed') throw new Error('Only failed steps can be retried');
  step.status = 'pending';
  delete step.error;
  if (step.type === 'discovery') { const ana = run.steps.find((s) => s.id === `ana:${step.categoryId}`); if (ana) ana.status = 'pending'; }
  run.status = 'running';
  try { await writeJson(keys.run(org.id, runId), run, { etag: runDoc.etag }); }
  catch (e) { if (e instanceof ConcurrentModificationError) throw new Error('Research run changed concurrently. Please reload and try again.'); throw e; }
  await audit(org.id, user, 'research_step_retry', { runId, step: stepId });
  return run;
}
