// Evidence validation layers and admission rules.
//   1 sourceRetrieved  (system)        2 quoteFound (system)
//   3 semanticSupport  (AI-assisted, labelled as such; never human verification)
//   4 nature           (rules; AI suggestion stored separately)
//   5 capability verification is HUMAN ONLY and lives in `review.*` (see review.mjs).
// Admission: evidence = retrieved + quote found + "supports" + identity confirmed + no quality issue.
// partially_supports / overstated / semantic unavailable / identity probable|ambiguous / quality issue → quarantined.
// does_not_support / contradicts / quote not found → hypothesis (stored separately, never evidence).

export const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase()
  .replace(/[​-‍﻿]/g, '')
  .replace(/[‘’‚‛′`´]/g, "'").replace(/[“”„‟″«»]/g, '"').replace(/[‐-―−]/g, '-')
  .replace(/\s+/g, ' ').trim();
const bare = (s) => norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function findQuote(quote, text) {
  const q = norm(quote).replace(/^["'\s]+|["'\s.…]+$/g, '').replace(/(\.\.\.|…)$/, '').trim();
  if (q.length < 12) return { status: 'fail', method: null, note: 'Quote missing or too short to verify.' };
  const t = norm(text);
  if (t.includes(q)) return { status: 'pass', method: 'exact_normalized' };
  const bq = bare(q);
  if (bq.length >= 12 && bare(text).includes(bq)) return { status: 'pass', method: 'punctuation_insensitive' };
  return { status: 'fail', method: null, note: 'Quote not found verbatim in the retrieved page text.' };
}

// ---------- Stage: only from wording in the quote ----------
const STAGES = [
  ['pilot', /\b(pilot(?:ing|ed|s)?|trial|beta|proof[- ]of[- ]concept|poc|experiment(?:al|ing)?|kísérleti|próbaüzem|tesztüzem|pilotprojekt)\b/iu],
  ['announced', /\b(will|plans? to|planned|planning|upcoming|coming soon|announc(?:e|es|ed|ing)|intends? to|roadmap|tervez|bejelent|hamarosan)\b/iu],
  ['deployed', /\b(launched|is live|now live|in production|deployed|now available|available now|is used|are used|uses|using|powered by|serves|bevezett|elindította|működik|használja)\b/iu],
];
export function stageFrom(text) {
  for (const [stage, re] of STAGES) if (re.test(String(text || ''))) return stage;
  return null;
}

// ---------- Dates: only from the quote or from page metadata ----------
const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|január|február|március|április|május|június|július|augusztus|szeptember|október|november|december';
export function dateFromQuote(quote) {
  const s = String(quote || '');
  const iso = s.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?\b/);
  if (iso) return iso[0].slice(0, 7);
  const my = s.match(new RegExp(`\\b(${MONTHS})\\.?\\s+((?:19|20)\\d{2})\\b`, 'i')) || s.match(new RegExp(`\\b((?:19|20)\\d{2})\\.?\\s+(${MONTHS})`, 'i'));
  const y = s.match(/\b((?:19|20)\d{2})\b/);
  if (my) return (my[2].match(/\d{4}/) ? my[2] : my[1]).slice(0, 4);
  return y ? y[1] : null;
}
export const yearsIn = (s) => [...new Set(String(s || '').match(/\b(19[5-9]\d|20\d{2})\b/g) || [])];

// ---------- Nature (layer 4): rules decide; the AI suggestion is stored for the reviewer ----------
export function natureByRules({ method, relationship }) {
  if (method === 'site_observation') return 'technical_observation';
  if (relationship === 'official' || relationship === 'official_profile') return 'organizational_claim';
  return 'third_party_report';
}

export const SEMANTIC_VERDICTS = ['supports', 'partially_supports', 'does_not_support', 'contradicts'];

// Decides admission from automated checks only. Never touches `review`.
export function admit(rec) {
  const c = rec.checks;
  const reasons = [];
  if (c.sourceRetrieved?.status !== 'pass') return { status: 'hypothesis', reasons: [{ code: 'source_not_retrieved' }] };
  if (c.quoteFound?.status !== 'pass') return { status: 'hypothesis', reasons: [{ code: 'quote_not_found', detail: c.quoteFound?.note || null }] };
  const v = c.semanticSupport?.verdict;
  if (v === 'does_not_support' || v === 'contradicts') return { status: 'hypothesis', reasons: [{ code: `semantic_${v}`, detail: c.semanticSupport.rationale || null }] };
  if (v === 'partially_supports') reasons.push({ code: 'semantic_partial', detail: c.semanticSupport.rationale || null });
  else if (v !== 'supports') reasons.push({ code: 'semantic_unavailable', detail: c.semanticSupport?.note || null });
  if (c.semanticSupport?.overstated) reasons.push({ code: 'overstated', detail: c.semanticSupport.rationale || null });
  const idStatus = c.identity?.status;
  if (idStatus === 'mismatch') return { status: 'hypothesis', reasons: [{ code: 'identity_mismatch' }] };
  if (idStatus === 'probable') reasons.push({ code: 'identity_probable' });
  else if (idStatus === 'ambiguous') reasons.push({ code: 'identity_ambiguous' });
  else if (idStatus !== 'confirmed') reasons.push({ code: 'identity_unknown' });
  for (const q of c.quality?.issues || []) reasons.push(q);
  return { status: reasons.length ? 'quarantined' : 'evidence', reasons };
}
