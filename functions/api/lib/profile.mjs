// Digital capability map and export formats. No maturity scores and no rankings:
// each category reports indicators, evidence, sources, verification state, coverage and gaps.
// 1.1 runs: only admitted evidence counts as an indicator; quarantined findings and hypotheses are
// reported separately and never shown as capabilities. Legacy (1.0) runs keep their original map.
export const SCHEMA_VERSION_LEGACY = 'proteus-pillar2/1.0';
export const SCHEMA_VERSION = 'proteus-pillar2/1.1';

const isLegacy = (run) => !run?.schemaVersion;

function legacyCapabilityMap(settings, run, evidence) {
  return settings.categories.filter((c) => run.config.categories.includes(c.id)).map((c) => {
    const items = evidence.filter((e) => e.category === c.id);
    const active = items.filter((e) => e.verificationStatus !== 'rejected');
    const step = run.steps.find((s) => s.categoryId === c.id);
    const count = (k, v) => items.filter((e) => e[k] === v).length;
    let status = 'evidence_available';
    if (!active.length) status = step?.status === 'failed' ? 'further_assessment_required' : 'not_publicly_observable';
    else if (step?.status === 'failed' || active.every((e) => e.evidenceType === 'ai_inference' || e.flags.includes('unsupported'))) status = 'further_assessment_required';
    return {
      id: c.id, code: c.code, label: c.label, status, legacy: true,
      researchStepStatus: step?.status || null,
      counts: {
        total: items.length,
        verified: count('verificationStatus', 'verified'),
        unverified: count('verificationStatus', 'unverified'),
        rejected: count('verificationStatus', 'rejected'),
        observed_fact: count('evidenceType', 'observed_fact'),
        organizational_claim: count('evidenceType', 'organizational_claim'),
        ai_inference: count('evidenceType', 'ai_inference'),
      },
      indicatorIds: active.map((e) => e.id),
      sourceIds: [...new Set(active.flatMap((e) => e.sourceIds))],
      gaps: run.gaps?.[c.id] || [],
      opportunities: { aiGenerated: true, items: run.opportunities?.[c.id] || [] },
    };
  });
}

export function capabilityMap(settings, run, evidence, hypotheses = []) {
  if (isLegacy(run)) return legacyCapabilityMap(settings, run, evidence);
  const cats = run.taxonomy?.categories || settings.categories.filter((c) => run.config.categories.includes(c.id));
  return cats.map((c) => {
    const items = evidence.filter((e) => e.category === c.id);
    const admitted = items.filter((e) => e.admission?.status === 'evidence' && e.verificationStatus !== 'rejected');
    const cov = run.coverage?.[c.id] || { status: 'not_attempted' };
    let status = 'evidence_available';
    if (['failed', 'service_unavailable', 'not_attempted'].includes(cov.status)) status = admitted.length ? 'evidence_available_research_incomplete' : 'further_assessment_required';
    else if (!admitted.length) status = items.some((e) => e.admission?.status === 'quarantined') ? 'further_assessment_required' : 'not_publicly_observable';
    const n = (f) => items.filter(f).length;
    return {
      id: c.id, code: c.code, label: c.label, status,
      coverage: cov,
      counts: {
        indicators: admitted.length,
        verified: admitted.filter((e) => e.verificationStatus === 'verified').length,
        organizationalClaims: admitted.filter((e) => e.nature === 'organizational_claim').length,
        technicalObservations: admitted.filter((e) => e.nature === 'technical_observation').length,
        thirdPartyReports: admitted.filter((e) => e.nature === 'third_party_report').length,
        quarantined: n((e) => e.admission?.status === 'quarantined'),
        hypotheses: hypotheses.filter((h) => h.category === c.id).length,
        rejected: n((e) => e.verificationStatus === 'rejected'),
      },
      indicatorIds: admitted.map((e) => e.id),
      sourceIds: [...new Set(admitted.flatMap((e) => e.sourceIds))],
      gaps: run.gaps?.[c.id] || [],
      opportunities: { aiGenerated: true, items: run.opportunities?.[c.id] || [] },
      note: 'Indicators are admitted, source-supported public information. Only "verified" items were independently confirmed by an authorized reviewer. Missing public information does not indicate a missing capability.',
    };
  });
}

// Run record without internal fields (none today, kept explicit for future additions).
const publicRun = (run) => run;
// Sources exported with provenance; page text copies (passages) are never exported.
const publicSource = (s) => s;

export function exportJson({ org, run, evidence, sources, hypotheses = [], settings, user }) {
  const legacy = isLegacy(run);
  const base = {
    schemaVersion: legacy ? SCHEMA_VERSION_LEGACY : SCHEMA_VERSION,
    pillar: 'PROTEUS 2035 Pillar 2: Automated Digital Intelligence & Evidence Discovery',
    exportedAt: new Date().toISOString(),
    exportedBy: { id: user.id, name: user.name, role: user.role },
    fieldMapping: settings.integration.fieldMapping,
    organization: org,
    researchRun: publicRun(run),
    capabilityMap: capabilityMap(settings, run, evidence, hypotheses),
    evidence,
    sources: sources.map(publicSource),
  };
  if (legacy) {
    return {
      ...base,
      notice: 'Verification status is independent of source reliability and AI confidence. Only findings with verificationStatus "verified" were validated by an authorized reviewer. Missing public information does not indicate a missing capability.',
      historicalNotice: 'Historical Phase 1.0 run exported in its original format. It predates quote verification and admission rules; see researchRun.annotation.',
    };
  }
  return {
    ...base,
    methodologyVersion: run.methodologyVersion,
    taxonomyVersion: run.taxonomy?.version,
    previousRunId: run.previousRunId || null,
    sealed: !!run.sealed, sealedAt: run.sealedAt || null, integrity: run.integrity || null,
    hypotheses,
    notice: 'Evidence admission (system checks: source retrieved, quote found, AI-assisted semantic support, identity, quality) is separate from human review. Only findings with review.capabilityVerified confirmed (verificationStatus "verified") were independently verified by an authorized reviewer. Quarantined findings and hypotheses are not evidence. Regulatory statements are recorded as published, never as verified compliance. Missing public information does not indicate a missing capability.',
  };
}

const CSV_COLUMNS_LEGACY = [
  ['evidenceId', (e) => e.id], ['organizationId', (e) => e.orgId], ['researchRunId', (e) => e.runId],
  ['capabilityCategory', (e) => e.category], ['finding', (e) => e.finding], ['evidenceType', (e) => e.evidenceType],
  ['stage', (e) => e.stage], ['sourceTitle', (e) => e.sourceTitle], ['sourceUrl', (e) => e.sourceUrl],
  ['publisher', (e) => e.publisher], ['publicationDate', (e) => e.publishedDate], ['retrievalTimestamp', (e) => e.retrievedAt],
  ['excerpt', (e) => e.excerpt], ['excerptKind', (e) => e.excerptKind], ['sourceReliability', (e) => e.reliability?.tier],
  ['aiGenerated', (e) => e.aiGenerated], ['aiInterpretation', (e) => e.aiInterpretation], ['flags', (e) => e.flags.join(';')],
  ['verificationStatus', (e) => e.verificationStatus], ['reviewedBy', (e) => e.reviewedBy?.name],
  ['reviewedAt', (e) => e.reviewedAt], ['reviewerComments', (e) => e.reviewerComments.map((c) => `${c.by}: ${c.text}`).join(' | ')],
  ['additionalSourceCount', (e) => Math.max(0, e.sourceIds.length - 1)], ['origin', (e) => e.origin],
];

const rv = (e, k) => e.review?.[k] ? `${e.review[k].decision} (${e.review[k].by?.name}, ${e.review[k].at})` : '';
const CSV_COLUMNS = [
  ['evidenceId', (e) => e.id], ['organizationId', (e) => e.orgId], ['researchRunId', (e) => e.runId],
  ['methodologyVersion', (e) => e.methodologyVersion], ['taxonomyVersion', (e) => e.taxonomyVersion],
  ['capabilityCategory', (e) => e.category], ['admissionStatus', (e) => e.admission?.status],
  ['admissionReasons', (e) => (e.admission?.reasons || []).map((r) => r.code).join(';')],
  ['finding', (e) => e.finding], ['findingLanguage', (e) => e.findingLanguage],
  ['findingOriginal', (e) => e.findingOriginal], ['findingOriginalLanguage', (e) => e.findingOriginalLanguage],
  ['machineTranslated', (e) => !!e.translation?.machineTranslated],
  ['quote', (e) => e.quote], ['quoteLanguage', (e) => e.quoteLanguage], ['quoteTranslation', (e) => e.quoteTranslation?.text],
  ['nature', (e) => e.nature], ['stage', (e) => e.stage], ['stageBasis', (e) => e.stageBasis],
  ['reportedDate', (e) => e.reportedDate], ['dateBasis', (e) => e.dateBasis],
  ['sourceTitle', (e) => e.sourceTitle], ['sourceUrl', (e) => e.sourceUrl], ['originalUrl', (e) => e.originalUrl],
  ['sourceType', (e) => e.sourceType], ['sourceRelationship', (e) => e.relationship], ['identityStatus', (e) => e.identityStatus],
  ['publisher', (e) => e.publisher], ['publicationDate', (e) => e.publishedDate], ['retrievalTimestamp', (e) => e.retrievedAt],
  ['collectionMethod', (e) => e.method], ['sourceReliability', (e) => e.reliability?.tier],
  ['checkSourceRetrieved', (e) => e.checks?.sourceRetrieved?.status], ['checkQuoteFound', (e) => e.checks?.quoteFound?.status],
  ['checkSemanticSupport', (e) => e.checks?.semanticSupport?.verdict], ['semanticAiAssisted', (e) => e.checks?.semanticSupport?.aiAssisted],
  ['qualityIssues', (e) => (e.checks?.quality?.issues || []).map((i) => i.code).join(';')],
  ['regulatoryTopics', (e) => (e.regulatory?.topics || []).join(';')], ['flags', (e) => (e.flags || []).join(';')],
  ['reviewSourceExists', (e) => rv(e, 'sourceExists')], ['reviewSupportConfirmed', (e) => rv(e, 'supportConfirmed')],
  ['reviewNatureConfirmed', (e) => rv(e, 'natureConfirmed')], ['reviewCapabilityVerified', (e) => rv(e, 'capabilityVerified')],
  ['verificationStatus', (e) => e.verificationStatus],
  ['reviewerComments', (e) => (e.reviewerComments || []).map((c) => `${c.by}: ${c.text}`).join(' | ')],
  ['aiGenerated', (e) => e.aiGenerated], ['fingerprint', (e) => e.fingerprint], ['origin', (e) => e.origin],
];

const HYP_COLUMNS = [
  ['hypothesisId', (h) => h.id], ['organizationId', (h) => h.orgId], ['researchRunId', (h) => h.runId],
  ['capabilityCategory', (h) => h.category], ['statement', (h) => h.statement], ['quote', (h) => h.quote],
  ['sourceUrl', (h) => h.sourceUrl], ['sourceType', (h) => h.sourceType], ['identityStatus', (h) => h.identityStatus],
  ['reasons', (h) => (h.reasons || []).map((r) => r.code).join(';')], ['aiGenerated', (h) => h.aiGenerated], ['note', (h) => h.note],
];

const cell = (v) => {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formula injection from scraped text.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const toCsv = (cols, rows) => '﻿' + [cols.map(([h]) => h).join(','), ...rows.map((r) => cols.map(([, f]) => cell(f(r))).join(','))].join('\r\n');

export function exportCsv(evidence, run) {
  return toCsv(run && isLegacy(run) ? CSV_COLUMNS_LEGACY : CSV_COLUMNS, evidence);
}
export const exportHypothesesCsv = (hypotheses) => toCsv(HYP_COLUMNS, hypotheses);
