/**
 * PROTEUS 2035 · Pillar 2 API (Digital Intelligence & Evidence Discovery)
 *
 * Single HTTP endpoint, action-based dispatch: POST { action, ...params }
 * Auth: Authorization: Bearer <access token>. See docs/API.md.
 */
import { getJson, getJsonWithEtag, putJson, writeJson, listJson, keys, newId, audit, storageConfig, ConcurrentModificationError } from './lib/store.mjs';
import { authenticate, can, canAccessOrg, createUser, listUsers, setUserDisabled, exchangeSsoToken, ROLES } from './lib/auth.mjs';
import { DEFAULT_SETTINGS, selectCategories } from './lib/categories.mjs';
import { startRun, runNextStep, retryStep, isLegacyRun, METHODOLOGY_VERSION } from './lib/engine.mjs';
import { capabilityMap, exportJson, exportCsv, exportHypothesesCsv, SCHEMA_VERSION } from './lib/profile.mjs';
import { applyReview, releaseQuarantine, reclassify, reviewIdentity, ReviewError, REVIEW_LAYERS } from './lib/review.mjs';
import { createJob, findJobByIdempotency, getJob, requestCancel, retryJob, closeInterruptedPilot } from './lib/jobs.mjs';

const allowedOrigins = () => new Set((process.env.CORS_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean));
const corsHeaders = (origin) => ({
  ...(origin && allowedOrigins().has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
});

const json = (data, statusCode = 200, origin = '') => ({
  statusCode, headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) }, body: JSON.stringify(data),
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const need = (user, perm) => { if (!can(user, perm)) throw new HttpError(403, `Permission "${perm}" required`); };
const clean = (v, max = 300) => (v == null ? null : String(v).trim().slice(0, max) || null);

async function getSettings() {
  const s = await getJson(keys.settings(), {});
  return {
    ...DEFAULT_SETTINGS, ...s,
    research: { ...DEFAULT_SETTINGS.research, ...(s.research || {}) },
    internalAssessment: { ...DEFAULT_SETTINGS.internalAssessment, ...(s.internalAssessment || {}) },
    integration: { ...DEFAULT_SETTINGS.integration, ...(s.integration || {}) },
  };
}

async function loadOrg(user, orgId) {
  if (!orgId || !canAccessOrg(user, orgId)) throw new HttpError(403, 'No access to this organization');
  const org = await getJson(keys.org(orgId));
  if (!org) throw new HttpError(410, 'Organization not found');
  return org;
}

async function loadRunData(org, runId) {
  const id = runId || org.lastRunId;
  if (!id) return { run: null, evidence: [], sources: [], hypotheses: [] };
  const [run, evidence, sources, hypotheses] = await Promise.all([
    getJson(keys.run(org.id, id)), getJson(keys.evidence(org.id, id), []), getJson(keys.sources(org.id, id), []),
    getJson(keys.hypotheses(org.id, id), []),
  ]);
  if (!run) throw new HttpError(410, 'Research run not found');
  return { run, evidence, sources, hypotheses };
}

// Human review is allowed only on sealed 1.1 runs. Historical (1.0) runs are read-only.
async function loadReviewable(user, b) {
  need(user, 'review');
  const org = await loadOrg(user, b.orgId);
  const run = await getJson(keys.run(org.id, b.runId));
  if (!run) throw new HttpError(410, 'Research run not found');
  if (isLegacyRun(run)) throw new HttpError(409, 'Historical research runs are read-only.');
  if (!run.sealed) throw new HttpError(409, 'Review is available after the research run has completed.');
  const [evidenceDoc, sourcesDoc] = await Promise.all([getJsonWithEtag(keys.evidence(org.id, run.id), []), getJsonWithEtag(keys.sources(org.id, run.id), [])]);
  return { org, run, evidence: evidenceDoc.value, sources: sourcesDoc.value, evidenceEtag: evidenceDoc.etag, sourcesEtag: sourcesDoc.etag };
}
const findEv = (evidence, id) => { const ev = evidence.find((e) => e.id === id); if (!ev) throw new HttpError(410, 'Evidence not found'); return ev; };
async function conditionalWrite(key, value, etag, message = 'Another user changed this record. Please reload and try again.') {
  try { return await writeJson(key, value, { etag }); }
  catch (e) { if (e instanceof ConcurrentModificationError) throw new HttpError(409, message); throw e; }
}

function normalizeWebsite(url) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { throw new HttpError(400, 'Invalid website URL'); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new HttpError(400, 'Invalid website URL');
  // Passive public research only: refuse local/private network targets.
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1|0\.)/i.test(u.hostname)) throw new HttpError(400, 'Private network addresses are not allowed');
  return `${u.protocol}//${u.host}/`;
}

const actions = {
  async me(user) {
    return { user, roles: ROLES };
  },

  // ---------- Settings & administration ----------
  async settingsGet() {
    return getSettings();
  },
  async settingsSave(user, b) {
    need(user, 'manage');
    const settingsDoc = await getJsonWithEtag(keys.settings(), {});
    const s = settingsDoc.value || {};
    const cur = { ...DEFAULT_SETTINGS, ...s, research: { ...DEFAULT_SETTINGS.research, ...(s.research || {}) }, internalAssessment: { ...DEFAULT_SETTINGS.internalAssessment, ...(s.internalAssessment || {}) }, integration: { ...DEFAULT_SETTINGS.integration, ...(s.integration || {}) } };
    const next = { ...cur };
    if (Array.isArray(b.categories)) {
      next.categories = b.categories.map((c) => ({
        id: clean(c.id, 40).replace(/[^a-z0-9_]/g, '_'), code: clean(c.code, 4), enabled: !!c.enabled,
        label: { en: clean(c.label?.en, 80), hu: clean(c.label?.hu, 80) }, focus: clean(c.focus, 800),
      })).filter((c) => c.id && c.label.en);
    }
    if (b.research) {
      const r = b.research;
      const int = (v, d) => Math.min(10, Math.max(1, parseInt(v, 10) || d));
      const model = (k) => clean(r[k], 80) || cur.research[k];
      const credits = parseFloat(r.maxCreditsPerRun);
      next.research = {
        discoveryModel: model('discoveryModel'), analysisModel: model('analysisModel'),
        validationModel: model('validationModel'), synthesisModel: model('synthesisModel'),
        pagesPerCategory: int(r.pagesPerCategory, cur.research.pagesPerCategory),
        charsPerPage: Math.min(12000, Math.max(1500, parseInt(r.charsPerPage, 10) || cur.research.charsPerPage)),
        semanticValidation: r.semanticValidation == null ? cur.research.semanticValidation : r.semanticValidation !== false,
        maxCreditsPerRun: Number.isFinite(credits) && credits > 0 ? Math.min(100, credits) : cur.research.maxCreditsPerRun,
        maxSitePages: int(r.maxSitePages, cur.research.maxSitePages),
        outdatedAfterYears: int(r.outdatedAfterYears, cur.research.outdatedAfterYears),
      };
    }
    if (b.integration?.fieldMapping) next.integration = { fieldMapping: b.integration.fieldMapping };
    // internalAssessment.enabled is intentionally not settable here: it requires a documented
    // authorization process and connector configuration (Phase 3).
    await conditionalWrite(keys.settings(), next, settingsDoc.etag, 'Settings changed concurrently. Please reload and try again.');
    await audit('system', user, 'settings_changed', { fields: Object.keys(b) });
    return next;
  },
  async usersList(user) { need(user, 'manage'); return listUsers(); },
  async userCreate(user, b) {
    need(user, 'manage');
    const res = await createUser({ name: clean(b.name, 120), role: b.role, orgIds: b.orgIds });
    await audit('system', user, 'user_created', { userId: res.user.id, role: res.user.role });
    return res;
  },
  async userDisable(user, b) {
    need(user, 'manage');
    const u = await setUserDisabled(b.id, b.disabled !== false);
    await audit('system', user, u.disabled ? 'user_disabled' : 'user_enabled', { userId: u.id });
    return u;
  },

  // ---------- Organizations ----------
  async orgList(user) {
    const orgs = (await listJson(keys.orgsPrefix())).filter((o) => o && canAccessOrg(user, o.id));
    return orgs.sort((a, b) => (b.lastRunAt || b.createdAt).localeCompare(a.lastRunAt || a.createdAt));
  },
  async orgResolve(user, b) {
    if (!user?.serviceActor) need(user, 'read');
    const externalRef = clean(b.externalRef, 120);
    if (!externalRef) throw new HttpError(400, 'externalRef is required');
    const org = (await listJson(keys.orgsPrefix())).find((candidate) => candidate?.externalRef === externalRef);
    if (!org) throw new HttpError(404, 'Organization externalRef not found');
    return org;
  },
  async orgEnsure(user, b) {
    if (!user?.serviceActor) need(user, 'manage');
    const externalRef = clean(b.externalRef, 120);
    const name = clean(b.name, 200);
    const rawWebsite = clean(b.website, 300);
    const website = rawWebsite ? normalizeWebsite(rawWebsite) : null;
    if (!externalRef || !name) throw new HttpError(400, 'externalRef and name are required');
    const existing = (await listJson(keys.orgsPrefix())).find((candidate) => candidate?.externalRef === externalRef);
    if (existing) {
      if (!existing.website && website) {
        const updated = { ...existing, website };
        await writeJson(keys.org(existing.id), updated);
        return { ...updated, existing: true };
      }
      return { ...existing, existing: true };
    }
    const org = { id: newId('org'), name, website, country: clean(b.country, 80), sector: clean(b.sector, 120), orgType: clean(b.orgType, 120), externalRef, createdAt: new Date().toISOString(), createdBy: { id: user.id, name: user.name }, lastRunId: null, lastRunAt: null };
    await writeJson(keys.org(org.id), org, { createOnly: true });
    await audit(org.id, user, 'organization_linked_from_proteus', { externalRef, source: 'PROTEUS Ecosystem Platform' });
    return org;
  },
  async orgCreate(user, b) {
    need(user, 'create_org');
    const name = clean(b.name, 200);
    if (!name) throw new HttpError(400, 'Organization name is required');
    const rawWebsite = clean(b.website, 300);
    const website = rawWebsite ? normalizeWebsite(rawWebsite) : null;
    const existing = (await listJson(keys.orgsPrefix())).find((o) => o?.website === website);
    if (existing) return { ...existing, existing: true };
    const org = {
      id: newId('org'), name, website,
      country: clean(b.country, 80), sector: clean(b.sector, 120), orgType: clean(b.orgType, 120),
      externalRef: clean(b.externalRef, 120), // optional PROTEUS Ecosystem Platform identifier
      createdAt: new Date().toISOString(), createdBy: { id: user.id, name: user.name },
      lastRunId: null, lastRunAt: null,
    };
    try { await writeJson(keys.org(org.id), org, { createOnly: true }); }
    catch (e) { if (e instanceof ConcurrentModificationError) throw new HttpError(409, 'Organization already exists or was created concurrently.'); throw e; }
    await audit(org.id, user, 'organization_registered', { name, website });
    return org;
  },
  async orgGet(user, b) {
    const org = await loadOrg(user, b.orgId);
    const settings = await getSettings();
    const runs = (await listJson(keys.runsPrefix(org.id), 100)).filter(Boolean)
      .map(({ id, status, createdAt, completedAt, createdBy, stats, usage, schemaVersion, methodologyVersion, taxonomy, previousRunId, sealed, annotation }) => ({
        id, status, createdAt, completedAt, createdBy, stats, usage: usage && { credits: usage.credits },
        schemaVersion: schemaVersion || null, methodologyVersion: methodologyVersion || null, taxonomyVersion: taxonomy?.version || null,
        previousRunId: previousRunId || null, sealed: !!sealed, legacy: !schemaVersion, annotation: annotation || null,
      }))
      .sort((a, c) => c.createdAt.localeCompare(a.createdAt));
    const { run, evidence, sources, hypotheses } = await loadRunData(org, b.runId);
    return {
      org, runs, run, evidence, sources, hypotheses,
      legacy: run ? isLegacyRun(run) : false,
      capabilityMap: run ? capabilityMap(settings, run, evidence, hypotheses) : [],
    };
  },

  // ---------- Research runs ----------
  async runStart(user, b) {
    need(user, 'run_research');
    const org = await loadOrg(user, b.orgId);
    if (org.lastRunId) {
      const last = await getJson(keys.run(org.id, org.lastRunId));
      if (last?.status === 'running') return last;
    }
    const settings = await getSettings();
    let selection;
    try { selection = selectCategories(settings, { categories: b.categories, pilot: b.pilot === true }); }
    catch (e) { throw new HttpError(400, e.message); }
    return startRun(org, user, { ...settings, categories: selection.categories }, b.lang === 'hu' ? 'hu' : 'en', { categories: selection.categories, pilot: selection.pilot });
  },
  async jobCreate(user, b) {
    need(user, 'run_research');
    const org = await loadOrg(user, b.orgId);
    if (!b.idempotencyKey || String(b.idempotencyKey).length > 160) throw new HttpError(400, 'Valid idempotencyKey required');
    const existing = await findJobByIdempotency(org.id, String(b.idempotencyKey));
    if (existing) return existing;
    const settings = await getSettings();
    let selection;
    try { selection = selectCategories(settings, { categories: b.categories, pilot: b.pilot === true }); }
    catch (e) { throw new HttpError(400, e.message); }
    const researchWebsites = Array.isArray(b.researchWebsites)
      ? b.researchWebsites.map((url) => {
        try { return normalizeWebsite(clean(url, 300)); }
        catch { return null; }
      }).filter(Boolean).filter((url, i, all) => all.indexOf(url) === i).slice(0, 10)
      : [];
    const run = await startRun(org, user, { ...settings, categories: selection.categories }, b.lang === 'hu' ? 'hu' : 'en', { categories: selection.categories, pilot: selection.pilot, researchWebsites });
    return createJob({ organizationId: org.id, researchRunId: run.id, createdBy: user, provider: process.env.AI_PROVIDER, idempotencyKey: String(b.idempotencyKey) });
  },
  async jobGet(user, b) { const j = await getJob(b.jobId); if (!j) throw new HttpError(410, 'Job not found'); if (!canAccessOrg(user, j.organizationId)) throw new HttpError(403, 'No access to this organization'); return j; },
  async jobCancel(user, b) { const j = await actions.jobGet(user, b); need(user, 'run_research'); return requestCancel(j); },
  async jobRetry(user, b) { const j = await actions.jobGet(user, b); need(user, 'run_research'); if (j.status !== 'failed') throw new HttpError(409, 'Only failed jobs can be retried'); return retryJob(j); },
  async jobCloseInterrupted(user, b) { need(user, 'manage'); try { return await closeInterruptedPilot({ jobId: b.jobId, runId: b.runId, actor: user }); } catch (e) { throw new HttpError(e.code === 'LEASE_CONFLICT' ? 409 : 400, e.message); } },
  async runStep(user, b) {
    need(user, 'run_research');
    const org = await loadOrg(user, b.orgId);
    return runNextStep(org, b.runId, await getSettings(), user);
  },
  async runRetryStep(user, b) {
    need(user, 'run_research');
    const org = await loadOrg(user, b.orgId);
    try { return await retryStep(org, b.runId, b.stepId, user); } catch (e) { throw new HttpError(409, e.message); }
  },
  async runGet(user, b) {
    const org = await loadOrg(user, b.orgId);
    const run = await getJson(keys.run(org.id, b.runId));
    if (!run) throw new HttpError(410, 'Research run not found');
    return run;
  },

  // ---------- Human review ----------
  // Layered review (sourceExists / supportConfirmed / natureConfirmed / capabilityVerified), each with a
  // required justification. A comment-only call (no layer) is also accepted.
  async evidenceReview(user, b) {
    const { org, run, evidence, evidenceEtag } = await loadReviewable(user, b);
    const ev = findEv(evidence, b.evidenceId);
    const before = ev.verificationStatus;
    let change = null;
    if (b.layer) change = applyReview(ev, { layer: b.layer, decision: b.decision, justification: b.justification }, user);
    const comment = clean(b.comment, 2000);
    if (comment) ev.reviewerComments.push({ by: user.name, userId: user.id, at: new Date().toISOString(), text: comment });
    if (!change && !comment) throw new HttpError(400, 'Nothing to record: give a review layer and decision, or a comment.');
    await conditionalWrite(keys.evidence(org.id, run.id), evidence, evidenceEtag, 'Another reviewer changed this record. Please reload and review the latest version.');
    await audit(org.id, user, 'evidence_reviewed', { runId: run.id, evidenceId: ev.id, change, justification: change ? ev.reviewHistory.at(-1).justification : null, from: before, to: ev.verificationStatus, comment: comment || null });
    return ev;
  },
  async evidenceReclassify(user, b) {
    const { org, run, evidence, evidenceEtag } = await loadReviewable(user, b);
    const ev = findEv(evidence, b.evidenceId);
    const change = reclassify(ev, { category: b.category, justification: b.justification }, user, run.taxonomy.categories);
    await conditionalWrite(keys.evidence(org.id, run.id), evidence, evidenceEtag, 'Another reviewer changed this record. Please reload and review the latest version.');
    await audit(org.id, user, 'evidence_reclassified', { runId: run.id, evidenceId: ev.id, ...change, justification: ev.classificationHistory.at(-1).justification, admission: ev.admission.status });
    return ev;
  },
  async quarantineRelease(user, b) {
    const { org, run, evidence, sources, evidenceEtag } = await loadReviewable(user, b);
    const ev = findEv(evidence, b.evidenceId);
    const res = releaseQuarantine(ev, {
      justification: b.justification, revisedFinding: clean(b.revisedFinding, 1000),
      supportingEvidenceIds: Array.isArray(b.supportingEvidenceIds) ? b.supportingEvidenceIds.slice(0, 10).map(String) : [],
    }, user, { evidence, sources });
    await conditionalWrite(keys.evidence(org.id, run.id), evidence, evidenceEtag, 'Another reviewer changed this record. Please reload and review the latest version.');
    await audit(org.id, user, 'quarantine_released', { runId: run.id, evidenceId: ev.id, released: res.released, justification: ev.admission.release.justification, supportingEvidenceIds: ev.admission.release.supportingEvidenceIds, revisedFinding: ev.admission.release.revisedFinding });
    return ev;
  },
  // Organization identity confirmation for a source: separate from evidence validation and capability verification.
  async identityReview(user, b) {
    const { org, run, sources, sourcesEtag } = await loadReviewable(user, b);
    const src = sources.find((s) => s.id === b.sourceId);
    if (!src) throw new HttpError(410, 'Source not found');
    const change = reviewIdentity(src, { decision: b.decision, justification: b.justification }, user);
    await conditionalWrite(keys.sources(org.id, run.id), sources, sourcesEtag, 'Another reviewer changed this source. Please reload and review the latest version.');
    await audit(org.id, user, 'source_identity_reviewed', { runId: run.id, sourceId: src.id, ...change, justification: src.identityHistory.at(-1).justification });
    return src;
  },

  // ---------- Export & integration ----------
  async export(user, b) {
    need(user, 'export');
    const org = await loadOrg(user, b.orgId);
    const { run, evidence, sources, hypotheses } = await loadRunData(org, b.runId);
    if (!run) throw new HttpError(400, 'No research run to export');
    await audit(org.id, user, 'data_exported', { runId: run.id, format: b.format });
    if (b.format === 'csv') return { filename: `${org.id}_${run.id}_evidence.csv`, mime: 'text/csv', content: exportCsv(evidence, run) };
    if (b.format === 'csv_hypotheses') return { filename: `${org.id}_${run.id}_hypotheses.csv`, mime: 'text/csv', content: exportHypothesesCsv(hypotheses) };
    const data = exportJson({ org, run, evidence, sources, hypotheses, settings: await getSettings(), user });
    return { filename: `${org.id}_${run.id}.json`, mime: 'application/json', content: JSON.stringify(data, null, 2) };
  },
  async auditList(user, b) {
    const scope = b.orgId ? (await loadOrg(user, b.orgId)).id : 'system';
    if (scope === 'system') need(user, 'manage');
    const items = (await listJson(`audit/${scope}/`, 500)).filter(Boolean);
    return items.sort((a, c) => c.at.localeCompare(a.at)).slice(0, 300);
  },
  async integrationInfo() {
    const s = await getSettings();
    return {
      schemaVersion: SCHEMA_VERSION,
      legacySchemaVersions: ['proteus-pillar2/1.0'],
      methodologyVersion: METHODOLOGY_VERSION,
      fieldMapping: s.integration.fieldMapping,
      categories: s.categories.map(({ id, code, label }) => ({ id, code, label })),
      verificationStatuses: ['unverified', 'verified', 'rejected'],
      admissionStatuses: ['evidence', 'quarantined', 'hypothesis'],
      natures: ['organizational_claim', 'technical_observation', 'third_party_report'],
      reviewLayers: REVIEW_LAYERS,
      identityStatuses: ['confirmed', 'probable', 'ambiguous', 'mismatch', 'unknown'],
      exportFormats: ['json', 'csv', 'csv_hypotheses'],
      longitudinal: 'Each research run is a separate, sealed and immutable record (previousRunId links runs of one organization). Comparison between runs is not implemented in Phase 1.1; see docs/LONGITUDINAL.md.',
      readOnly: true,
      note: 'Pillar 2 never writes to the PROTEUS self-assessment system. Consumers pull exports or call this API.',
    };
  },

  // ---------- Phase 3 placeholder ----------
  async internalAssessment() {
    throw new HttpError(403, 'Authorized internal assessment is disabled. It requires explicit organizational authorization, a defined scope and configured read-only connectors (planned for Phase 3).');
  },
};

export const handler = async (event) => {
  const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
  const origin = event.headers?.origin || event.headers?.Origin || '';
  if (method === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(origin), body: '' };
  try {
    const storage = storageConfig();
    if (!storage.ready) throw new HttpError(503, 'Storage is not configured');
    let body;
    try { body = event.body ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body) : {}; }
    catch { throw new HttpError(400, 'Malformed JSON request body'); }
    if (body.action === 'health') return json({ ok: true, adminConfigured: !!process.env.ADMIN_ACCESS_KEY }, 200, origin);
    if (body.action === 'ssoExchange') {
      if (typeof body.token !== 'string') throw new HttpError(400, 'SSO token required');
      try { return json({ ok: true, ...(await exchangeSsoToken(body.token)) }, 200, origin); }
      catch (e) { throw new HttpError(401, e.message || 'SSO exchange failed'); }
    }
    const user = await authenticate(event);
    if (!user) throw new HttpError(401, 'Valid access token required');
    const fn = actions[body.action];
    if (!fn) throw new HttpError(400, 'Unknown action');
    return json(await fn(user, body), 200, origin);
  } catch (e) {
    if (e instanceof ReviewError) return json({ error: e.message }, e.status, origin);
    if (!(e instanceof HttpError)) console.error(e);
    return json({ error: e instanceof HttpError ? e.message : 'Internal server error' }, e.status || 500, origin);
  }
};
