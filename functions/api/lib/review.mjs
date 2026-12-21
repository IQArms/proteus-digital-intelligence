// Human review governance. The ONLY module that writes `review.*`, quarantine releases,
// reviewer reclassifications and source identity decisions. Called only from authenticated API
// actions with the `review` permission; the research pipeline never imports this module.

export const REVIEW_LAYERS = ['sourceExists', 'supportConfirmed', 'natureConfirmed', 'capabilityVerified'];
export const REVIEW_DECISIONS = ['confirmed', 'rejected', 'cleared'];
export const MIN_JUSTIFICATION = 10;

export class ReviewError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const who = (user) => ({ id: user.id, name: user.name, role: user.role });
function requireJustification(j) {
  const s = String(j ?? '').trim();
  if (s.length < MIN_JUSTIFICATION) throw new ReviewError(`A justification of at least ${MIN_JUSTIFICATION} characters is required.`);
  return s.slice(0, 2000);
}

export const emptyReview = () => Object.fromEntries(REVIEW_LAYERS.map((k) => [k, null]));

// Derived, for compatibility with 1.0 consumers: "verified" only when the capability itself was independently verified.
export function deriveVerificationStatus(ev) {
  const r = ev.review || {};
  if (['sourceExists', 'supportConfirmed', 'capabilityVerified'].some((k) => r[k]?.decision === 'rejected')) return 'rejected';
  if (r.capabilityVerified?.decision === 'confirmed') return 'verified';
  return 'unverified';
}

export function applyReview(ev, { layer, decision, justification }, user, now = new Date().toISOString()) {
  if (!REVIEW_LAYERS.includes(layer)) throw new ReviewError('Invalid review layer.');
  if (!REVIEW_DECISIONS.includes(decision)) throw new ReviewError('Invalid decision.');
  const text = requireJustification(justification);
  if (layer === 'capabilityVerified' && decision === 'confirmed') {
    if (ev.admission?.status !== 'evidence') throw new ReviewError('Only admitted evidence can be independently verified. Quarantined findings must first be released with supporting evidence.');
    if (ev.review.sourceExists?.decision !== 'confirmed' || ev.review.supportConfirmed?.decision !== 'confirmed') throw new ReviewError('Confirm source existence and support before verifying the capability.');
    if (ev.regulatory) throw new ReviewError('Regulatory or compliance statements cannot be marked as verified capabilities. Record the claim as documented instead.');
  }
  const before = ev.review[layer]?.decision || null;
  const entry = { decision, by: who(user), at: now, justification: text };
  ev.review[layer] = decision === 'cleared' ? null : entry;
  ev.reviewHistory = [...(ev.reviewHistory || []), { layer, ...entry, previous: before }];
  ev.verificationStatus = deriveVerificationStatus(ev);
  const last = ev.reviewHistory.at(-1);
  ev.reviewedBy = last.by; ev.reviewedAt = last.at;
  return { layer, from: before, to: decision };
}

// Quarantine release needs supporting evidence AND a documented decision. Review never replaces evidence.
const NEEDS_SUPPORT = ['semantic_partial', 'overstated', 'unsupported_stage', 'unverified_date', 'incomplete_statement', 'contradiction'];
const NOT_RELEASABLE = ['duplicate'];

export function releaseQuarantine(ev, { justification, revisedFinding, supportingEvidenceIds = [] }, user, { evidence = [], sources = [] } = {}, now = new Date().toISOString()) {
  if (ev.admission?.status !== 'quarantined') throw new ReviewError('Only quarantined findings can be released.');
  const text = requireJustification(justification);
  if (ev.checks?.sourceRetrieved?.status !== 'pass' || ev.checks?.quoteFound?.status !== 'pass') throw new ReviewError('Release requires a retrieved source with a verified quote.');
  const codes = ev.admission.reasons.map((r) => r.code);
  const blocked = codes.filter((c) => NOT_RELEASABLE.includes(c));
  if (blocked.length) throw new ReviewError(`Not releasable: ${blocked.join(', ')}. Reject the duplicate instead.`);
  const support = [...new Set(supportingEvidenceIds)].map((id) => evidence.find((e) => e.id === id && e.id !== ev.id));
  if (support.some((s) => !s || s.admission?.status !== 'evidence')) throw new ReviewError('Supporting evidence IDs must refer to admitted evidence records in this run.');
  const revised = String(revisedFinding ?? '').trim();
  const unmet = [];
  for (const c of codes) {
    if (NEEDS_SUPPORT.includes(c) && !support.length && !revised) unmet.push(`${c}: provide a narrower finding limited to the quote, or supporting evidence`);
    if (c === 'semantic_unavailable' && ev.review.supportConfirmed?.decision !== 'confirmed' && !support.length) unmet.push(`${c}: confirm support (quote vs finding) or add supporting evidence`);
    if (c.startsWith('identity_')) {
      const src = sources.find((s) => s.id === ev.sourceId);
      if (src?.identity?.review?.decision !== 'confirmed') unmet.push(`${c}: confirm the source's organization identity first`);
    }
    if (c === 'competency_scope' && !ev.classificationHistory?.length) unmet.push(`${c}: reclassify the finding first`);
  }
  if (unmet.length) throw new ReviewError(`Release requirements not met: ${unmet.join('; ')}.`);
  if (revised) {
    if (revised.length < 15) throw new ReviewError('Revised finding is too short.');
    ev.findingRevision = { previous: ev.finding, by: who(user), at: now, note: 'Reviewer narrowed the finding to what the quote states.' };
    ev.finding = revised.slice(0, 1000);
  }
  ev.admission = {
    ...ev.admission, status: 'evidence',
    release: { by: who(user), at: now, justification: text, releasedReasons: ev.admission.reasons, supportingEvidenceIds: support.map((s) => s.id), revisedFinding: !!revised },
    reasons: [],
  };
  return { released: codes };
}

export function reclassify(ev, { category, justification }, user, categories, now = new Date().toISOString()) {
  const text = requireJustification(justification);
  if (!categories.some((c) => c.id === category)) throw new ReviewError('Unknown category.');
  if (category === ev.category) throw new ReviewError('The finding is already in this category.');
  ev.classificationHistory = [...(ev.classificationHistory || []), { from: ev.category, to: category, by: who(user), at: now, justification: text }];
  ev.category = category;
  if (ev.admission?.status === 'quarantined') {
    ev.admission.reasons = ev.admission.reasons.filter((r) => r.code !== 'competency_scope' || category === 'competencies');
    if (!ev.admission.reasons.length) {
      ev.admission.status = 'evidence';
      ev.admission.release = { by: who(user), at: now, justification: text, releasedReasons: [{ code: 'competency_scope' }], supportingEvidenceIds: [], revisedFinding: false, via: 'reclassification' };
    }
  }
  return { from: ev.classificationHistory.at(-1).from, to: category };
}

export function reviewIdentity(src, { decision, justification }, user, now = new Date().toISOString()) {
  if (!['confirmed', 'mismatch', 'cleared'].includes(decision)) throw new ReviewError('Invalid identity decision.');
  const text = requireJustification(justification);
  const before = src.identity?.review?.decision || null;
  src.identity = { ...(src.identity || {}), review: decision === 'cleared' ? null : { decision, by: who(user), at: now, justification: text } };
  src.identityHistory = [...(src.identityHistory || []), { decision, by: who(user), at: now, justification: text, previous: before }];
  return { from: before, to: decision };
}
