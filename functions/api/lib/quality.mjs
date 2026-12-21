// Deterministic data-quality checks. Issues quarantine a record with a reason; nothing is deleted.
import { norm, stageFrom, yearsIn } from './validate.mjs';

const TRAILING = /\b(and|or|the|of|to|with|for|in|on|a|an|by|from|that|which|és|vagy|a|az|egy|hogy|valamint|illetve)\s*$/i;

export function incompleteIssue(statement, quote) {
  const s = String(statement || '').trim();
  const words = s.split(/\s+/).filter(Boolean).length;
  if (!s || words < 4) return { code: 'incomplete_statement', detail: 'Statement is too short to be meaningful.' };
  if (/(\.\.\.|…)\s*$/.test(s) || TRAILING.test(s.replace(/[.!?]+$/, '')) && !/[.!?]$/.test(s)) return { code: 'incomplete_statement', detail: 'Statement appears truncated.' };
  if (String(quote || '').trim().length < 20) return { code: 'incomplete_statement', detail: 'Quote is too short to support a finding.' };
  return null;
}

// Stage or date in the statement must be grounded in the quote (or in page metadata for dates).
export function groundingIssues(statement, quote, { publishedDate = null, modifiedDate = null } = {}) {
  const out = [];
  const st = stageFrom(statement);
  if (st && st !== stageFrom(quote)) out.push({ code: 'unsupported_stage', detail: `Statement implies "${st}", the quote does not.` });
  const allowed = new Set([...yearsIn(quote), ...yearsIn(publishedDate), ...yearsIn(modifiedDate)]);
  const bad = yearsIn(statement).filter((y) => !allowed.has(y));
  if (bad.length) out.push({ code: 'unverified_date', detail: `Date(s) ${bad.join(', ')} not found in the quote or page metadata.` });
  return out;
}

// ---------- Competency scope: skills, training and recruitment only ----------
const COMPETENCY = /\b(hir(e|es|ed|ing)|job|jobs|career|careers|vacanc|recruit|position|opening|role[s]?\b|apply|applicants?|training|trained|course|curriculum|academy|upskill|reskill|skills?|certif|bootcamp|workshop|mentor|internship|intern|állás|munkatárs|toborz|képzés|tanfolyam|készség|kompetencia|gyakornok|felvétel)/iu;
export function competencyIssue(category, quote, statement) {
  if (category !== 'competencies') return null;
  return COMPETENCY.test(`${quote} ${statement}`) ? null
    : { code: 'competency_scope', detail: 'Competencies are limited to skills, training and recruitment; the quote does not concern these.' };
}

// ---------- Regulatory statements: recorded as published/claimed, never verified by the system ----------
const REG = [
  ['GDPR', /\bGDPR\b|general data protection regulation|általános adatvédelmi rendelet/i],
  ['CCPA', /\bCCPA\b|california consumer privacy act/i],
  ['CPRA', /\bCPRA\b|california privacy rights act/i],
  ['HIPAA', /\bHIPAA\b/i],
  ['ISO 27001', /ISO\s*\/?\s*(IEC\s*)?27001/i],
  ['SOC 2', /\bSOC\s*2\b/i],
  ['PCI DSS', /\bPCI[\s-]?DSS\b/i],
  ['EU AI Act', /\bAI Act\b|mesterséges intelligenciáról szóló rendelet/i],
  ['NIS2', /\bNIS\s?2\b/i],
  ['compliance', /\b(complian(t|ce)|certified|certification|megfelel(ő|és)|tanúsít)/i],
];
export function regulatoryInfo(text, { sourceType, url } = {}) {
  const topics = REG.filter(([, re]) => re.test(String(text || ''))).map(([k]) => k);
  if (!topics.length) return null;
  const policy = /privacy|policy|terms|legal|gdpr|security|trust|adatvedelem|adatkezel/i.test(String(url || ''));
  return {
    topics,
    basis: policy && (sourceType === 'official_website' || sourceType === 'official_subdomain') ? 'published_policy' : 'organizational_claim',
    systemVerified: false,
    note: 'Regulatory or security statement as published. Compliance and certification are not assessed or verified by this system.',
  };
}

// ---------- Duplicates and contradictions (within one run) ----------
const words = (s) => new Set(norm(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2));
export function similarity(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((w) => { if (B.has(w)) inter++; });
  return inter / (A.size + B.size - inter);
}

// Returns [{ id, duplicateOf }] — later records duplicating an earlier one (same source + quote, or near-identical statement in the same category).
export function findDuplicates(records) {
  const out = [];
  const kept = [];
  for (const r of records) {
    const dup = kept.find((k) => k.category === r.category && (
      (k.sourceId === r.sourceId && norm(k.quote) === norm(r.quote)) || similarity(k.finding, r.finding) >= 0.8));
    if (dup) out.push({ id: r.id, duplicateOf: dup.id });
    else kept.push(r);
  }
  return out;
}

const NEG = /\b(not|no longer|never|discontinued|shut down|ceased|nem|már nem|megszűnt|leállt)\b/i;
// Deterministic contradiction: very similar statements where exactly one is negated, or same subject with different years.
export function findContradictions(records) {
  const out = [];
  for (let i = 0; i < records.length; i++) {
    for (let j = i + 1; j < records.length; j++) {
      const a = records[i], b = records[j];
      if (a.category !== b.category) continue;
      const sim = similarity(a.finding, b.finding);
      if (sim < 0.5) continue;
      const negA = NEG.test(a.finding), negB = NEG.test(b.finding);
      const ya = yearsIn(a.finding), yb = yearsIn(b.finding);
      if (negA !== negB) out.push({ ids: [a.id, b.id], method: 'rule:negation', explanation: 'Similar statements, one of them negated.' });
      else if (ya.length && yb.length && !ya.some((y) => yb.includes(y)) && sim >= 0.6) out.push({ ids: [a.id, b.id], method: 'rule:date', explanation: `Similar statements with different dates (${ya.join(',')} vs ${yb.join(',')}).` });
    }
  }
  return out;
}
