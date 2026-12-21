// AI calls through the proxy (Gemini). Four narrow roles, none of which can create evidence on its own:
//   discover()          — runs the app-planned Google searches; ONLY the returned result links are kept
//   analyzePages()      — extracts quoted statements from pages the app itself retrieved (no search tool)
//   semanticValidate()  — AI-assisted support check of quote vs statement (labelled AI, never human verification)
//   synthesize()        — conflict hints + neutral summary over admitted evidence (AI-generated, labelled)
// OpenKBS-specific: proxy.openkbs.com + OPENKBS_API_KEY. To self-host, call the Gemini API
// directly with a Google API key (same request body), see docs/DEPLOYMENT.md.
const PROXY = 'https://proxy.openkbs.com/v1/google/models';

let priceCache;
async function prices() {
  if (priceCache) return priceCache;
  try {
    const { models } = await (await fetch('https://proxy.openkbs.com/v1/models')).json();
    priceCache = Object.fromEntries(models.map((m) => [m.model, m]));
  } catch { priceCache = {}; }
  return priceCache;
}

export async function estimateCredits(model, usage) {
  const p = (await prices())[model];
  if (!p || !usage) return null;
  const inTok = usage.promptTokenCount || 0;
  const outTok = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
  return (inTok * p.inputPrice + outTok * p.outputPrice) / 1e6;
}

export class ResearchUnavailableError extends Error {}

// Returns { json, credits, creditsBasis } — credits from the proxy's billing header when present.
export async function gemini(model, body, timeoutMs = 50000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${PROXY}/${model}:generateContent`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENKBS_API_KEY}` },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ResearchUnavailableError(`AI/search service returned HTTP ${r.status}: ${j.error?.message || 'unknown error'}`);
    const hdr = r.headers.get?.('x-openkbs-cost-credits');
    const billed = hdr != null && hdr !== '' && !Number.isNaN(+hdr) ? +hdr / 1000 : null;
    const credits = billed ?? await estimateCredits(model, j.usageMetadata);
    return { json: j, usage: j.usageMetadata || null, credits: credits || 0, creditsBasis: billed != null ? 'billed' : 'estimated' };
  } catch (e) {
    if (e instanceof ResearchUnavailableError) throw e;
    throw new ResearchUnavailableError(`AI/search service unavailable: ${e.name === 'AbortError' ? 'timeout' : e.message}`);
  } finally {
    clearTimeout(t);
  }
}

const textOf = (j) => (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
function parseJson(text) {
  try { return JSON.parse(text); } catch { /* try fenced */ }
  const m = String(text).match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* fallthrough */ } }
  return null;
}

// Grounding URIs are redirect links; resolve to the real publisher URL without downloading it.
async function resolveRedirect(uri) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(uri, { method: 'HEAD', redirect: 'manual', signal: ctrl.signal });
    clearTimeout(t);
    return r.headers.get('location') || uri;
  } catch { return uri; }
}

// Search calls: 75 s per attempt; exactly one automatic retry, and only after a timeout.
// Every attempt is recorded (attempts[]) on success and on failure (error.attempts).
export const SEARCH_TIMEOUT_MS = 75_000;
export const SEARCH_MAX_ATTEMPTS = 2;
const isTimeout = (e) => e instanceof ResearchUnavailableError && /: timeout$/.test(e.message);

export async function withTimeoutRetry(call, { maxAttempts = SEARCH_MAX_ATTEMPTS, timeoutMs = SEARCH_TIMEOUT_MS } = {}) {
  const attempts = [];
  for (let n = 1; ; n++) {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    try {
      const res = await call();
      attempts.push({ n, startedAt, durationMs: Date.now() - t0, timeoutMs, outcome: 'ok' });
      return { ...res, attempts };
    } catch (e) {
      const timeout = isTimeout(e);
      attempts.push({ n, startedAt, durationMs: Date.now() - t0, timeoutMs, outcome: timeout ? 'timeout' : 'error', error: String(e.message).slice(0, 300) });
      if (!timeout || n >= maxAttempts) { e.attempts = attempts; throw e; }
    }
  }
}

// ---------- 1. Discovery: links only; the model's text is discarded ----------
export async function discover(queries, { model }) {
  const prompt = `Run each of these Google searches exactly as written:
${queries.map((q) => `- ${q}`).join('\n')}

Then, for every distinct web page returned by these searches, write one line: <page title> — <one short sentence quoting what the page says>. List as many distinct pages as you received, including pages that are not on the organization's own website. No other text.`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: { maxOutputTokens: 1500, temperature: 0, thinkingConfig: { thinkingLevel: 'low' } },
  };
  const res = await withTimeoutRetry(() => gemini(model, body, SEARCH_TIMEOUT_MS));
  const gm = res.json.candidates?.[0]?.groundingMetadata || {};
  const chunks = gm.groundingChunks || [];
  const links = await Promise.all(chunks.filter((c) => c.web?.uri).map(async (c) => ({
    url: await resolveRedirect(c.web.uri), searchTitle: c.web.title || null, searchDomain: c.web.domain || null,
  })));
  return { executed: gm.webSearchQueries || [], links, usage: res.usage, credits: res.credits, creditsBasis: res.creditsBasis, attempts: res.attempts };
}

// ---------- 2. Analysis of retrieved pages (no search tool) ----------
export function analysisPrompt(identity, categories, pages, lang) {
  const outLang = lang === 'hu' ? 'Hungarian' : 'English';
  return `You extract findings about ONE organization from web pages that were retrieved by a research system.

Organization: ${identity.name}${identity.legalName ? ` (legal name: ${identity.legalName})` : ''}
Official website domain: ${identity.domain}${identity.country ? `\nCountry: ${identity.country}` : ''}${identity.sector ? `\nSector: ${identity.sector}` : ''}

Capability categories (choose exactly one id per finding):
${categories.map((c) => `- ${c.id}: ${c.focus}`).join('\n')}
Use "competencies" ONLY for skills, training, recruitment or job advertisements.

Rules:
- Use ONLY the page texts below. Do not use your own knowledge. Never invent facts, dates, numbers, stages or names.
- "quote": copy one contiguous passage EXACTLY as written on the page (original language, 20–300 characters). Do not translate, shorten with "...", or correct it.
- "statement": one complete sentence in ${outLang} saying only what the quote says about the organization. Do not add dates, deployment stages, scale, quality or compliance claims that the quote does not contain.
- "statement_original": the same sentence in the page's own language.
- "quote_translation": ${outLang} translation of the quote if the page is not in ${outLang}, otherwise "".
- Only facts about this organization; nothing about similarly named organizations. Never extract personal information about individuals.
- If a page is not about this organization, set "about_organization" to "no" and give no findings.
- At most 5 findings per page. Skip navigation, cookie notices and marketing slogans without factual content.

Return JSON: {"pages":[{"ref":"S1","language":"<ISO 639-1>","about_organization":"yes|no|unclear","findings":[{"quote":"","statement":"","statement_original":"","quote_translation":"","category":"","nature_hint":"organizational_claim|technical_observation|third_party_report"}]}]}

${pages.map((p) => `=== ${p.ref} | ${p.url} | ${p.title}\n${p.text}`).join('\n\n')}`;
}

export async function analyzePages(identity, categories, pages, { model, lang }) {
  const res = await gemini(model, {
    contents: [{ role: 'user', parts: [{ text: analysisPrompt(identity, categories, pages, lang) }] }],
    generationConfig: { maxOutputTokens: 6000, temperature: 0, responseMimeType: 'application/json' },
  }, 60000);
  const parsed = parseJson(textOf(res.json));
  const out = Array.isArray(parsed?.pages) ? parsed.pages : [];
  return { pages: out, parseOk: !!parsed, usage: res.usage, credits: res.credits, creditsBasis: res.creditsBasis };
}

// ---------- 3. AI-assisted semantic support check ----------
export async function semanticValidate(items, { model }) {
  if (!items.length) return { results: [], credits: 0, usage: null };
  const prompt = `For each item, judge ONLY whether the QUOTE (from a web page) supports the STATEMENT. Do not use outside knowledge.
verdict: "supports" (the quote states it), "partially_supports" (only part of it), "does_not_support", or "contradicts".
overstated: true if the statement claims more than the quote (scale, stage, date, certainty, compliance).
nature: "organizational_claim" (the organization says it about itself), "technical_observation" (directly observable technical fact), or "third_party_report" (a third party reports it).
rationale: max 20 words.
Return JSON: {"results":[{"id":"","verdict":"","overstated":false,"nature":"","rationale":""}]}

${items.map((x) => `ID ${x.id}\nQUOTE: ${x.quote}\nSTATEMENT: ${x.statement}`).join('\n\n')}`;
  const res = await gemini(model, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: 3000, temperature: 0, responseMimeType: 'application/json' },
  }, 45000);
  const parsed = parseJson(textOf(res.json));
  return { results: Array.isArray(parsed?.results) ? parsed.results : [], usage: res.usage, credits: res.credits, creditsBasis: res.creditsBasis };
}

// ---------- 4. Synthesis over admitted evidence ----------
export async function synthesize(org, findings, { model, lang }) {
  const list = findings.map((f) => `${f.id} [${f.category}] ${f.finding}`).join('\n').slice(0, 40000);
  const outLang = lang === 'hu' ? 'Hungarian' : 'English';
  const prompt = `Below are source-supported research findings about the organization "${org.name}". Each line starts with a finding ID.

${list}

Return JSON with:
- "conflicts": array of {"ids": [id, id], "explanation": string} for pairs of findings that contradict each other (e.g. different dates, figures, status). Empty array if none.
- "summary": a neutral 4-6 sentence ${outLang} summary of what is publicly documented, citing finding IDs in brackets. Use only these findings. No scores, no rankings, no judgments about capabilities that are not documented, no claims of compliance.
- "opportunities": object keyed by category id (the value in square brackets), each an array of at most 2 short ${outLang} items describing a potential development opportunity grounded in the findings, phrased as something to explore in a further assessment. Never treat missing public information as a missing capability.`;
  const res = await gemini(model, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: 2000, temperature: 0.1, responseMimeType: 'application/json' },
  });
  const parsed = parseJson(textOf(res.json)) || {};
  return {
    conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    opportunities: parsed.opportunities && typeof parsed.opportunities === 'object' ? parsed.opportunities : {},
    usage: res.usage, credits: res.credits, creditsBasis: res.creditsBasis,
  };
}
