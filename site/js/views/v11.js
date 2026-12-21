// Methodology 1.1 views: admission (system), AI-assisted checks and human review are shown as
// three separate layers. Historical 1.0 runs keep the original views (evidence.js, report.js).
import { api } from '../api.js';
import { t, tl, fmtDate } from '../i18n.js';
import { esc, link, badge, aiBadge, flagBadges, icon, toast, download } from '../ui.js';

const LAYERS = ['sourceExists', 'supportConfirmed', 'natureConfirmed', 'capabilityVerified'];
const tr = (prefix, v) => { const k = `${prefix}.${v}`; const s = t(k); return s === k ? String(v ?? '—') : s; };
// Identity matching signals: readable label, the code stays visible on hover for traceability.
// `lookalike_domain:<domains>` keeps the domains after the label.
const sigLabel = (code) => { const [k, rest] = String(code).split(/:(.*)/s); return rest ? `${tr('idsig', k)}: ${rest}` : tr('idsig', k); };
const sigList = (codes = []) => codes.map((c) => `<span title="${esc(c)}">${esc(sigLabel(c))}</span>`).join(', ');
const catLabel = (run, settings, id) => {
  const c = (run.taxonomy?.categories || settings.categories).find((x) => x.id === id);
  return c ? `${c.code} · ${tl(c.label)}` : id;
};
const admBadge = (s) => badge(`adm-${s}`, tr('adm', s));
const vsBadge = (s) => badge(`b-${s}`, t(`vs.${s}`));
const natureBadge = (n) => (n ? badge(`nat-${n}`, tr('nature', n)) : '');
const idBadge = (s) => badge(`id-${s}`, tr('idst', s));
const checkMark = (s) => (s === 'pass' ? `<span class="chk ok">✓ ${esc(t('chk.pass'))}</span>` : s === 'fail' ? `<span class="chk bad">✗ ${esc(t('chk.fail'))}</span>` : '<span class="chk">—</span>');
const reasonList = (reasons = []) => reasons.length
  ? `<ul class="small" style="padding-left:1rem">${reasons.map((r) => `<li><strong>${esc(tr('reason', r.code))}</strong>${r.detail ? ` <span class="muted">${esc(r.detail)}</span>` : ''}</li>`).join('')}</ul>` : '—';

export const legacyBanner = (run) => `<div class="notice" style="margin-bottom:1rem"><strong>${esc(t('legacy.title'))}</strong> ${esc(t('legacy.text'))}${run?.annotation?.text ? `<br><em>${esc(run.annotation.text)}</em>` : ''}</div>`;

// ---------- Evidence card ----------
function evidenceCard(ev, { run, settings, reviewable, sourcesById }) {
  const c = ev.checks || {};
  const sem = c.semanticSupport || {};
  const src = sourcesById[ev.sourceId];
  const kv = (k, v) => `<dt>${esc(t(k))}</dt><dd>${v}</dd>`;
  const rev = (layer) => {
    const r = ev.review?.[layer];
    return r ? `${badge(r.decision === 'confirmed' ? 'b-verified' : 'b-rejected', tr('dec', r.decision))} <span class="small">${esc(r.by?.name)} · ${esc(fmtDate(r.at))}</span><div class="small muted">${esc(r.justification)}</div>` : `<span class="muted small">${esc(t('rv.notReviewed'))}</span>`;
  };
  return `
  <article class="ev${ev.admission?.status !== 'evidence' ? ' is-ai' : ''}${ev.verificationStatus === 'rejected' ? ' is-rejected' : ''}" data-ev="${esc(ev.id)}">
    <div class="spread">
      <div class="row">${admBadge(ev.admission?.status)} ${natureBadge(ev.nature)} ${vsBadge(ev.verificationStatus)} ${ev.stage ? badge('b-tier', t(`stage.${ev.stage}`)) : ''} ${ev.translation?.machineTranslated ? badge('b-flag', t('ev.machineTranslated')) : ''} ${flagBadges(ev.flags)} ${ev.regulatory ? badge('b-flag', t('ev.regulatory')) : ''}</div>
      <span class="mono muted">${esc(ev.id)}</span>
    </div>
    <p class="ev-text">${esc(ev.finding)}</p>
    ${ev.translation?.machineTranslated && ev.findingOriginal ? `<p class="small muted">${esc(t('ev.original'))} (${esc(ev.findingOriginalLanguage || '')}): ${esc(ev.findingOriginal)}</p>` : ''}
    <blockquote class="small">${esc(ev.quote)}</blockquote>
    ${ev.quoteTranslation?.text ? `<p class="small muted">${esc(t('ev.quoteTranslation'))}: ${esc(ev.quoteTranslation.text)}</p>` : ''}
    <div class="ev-meta">
      <span>${esc(catLabel(run, settings, ev.category))}</span>
      <span>${esc(t('ev.source'))}: ${link(ev.sourceUrl, ev.publisher || ev.sourceTitle)}</span>
      <span>${esc(tr('stype', ev.sourceType))}</span>
      <span>${idBadge(ev.identityStatus)}</span>
      ${ev.reportedDate || ev.publishedDate ? `<span>${esc(t('ev.published'))}: ${esc(ev.reportedDate || ev.publishedDate)}</span>` : ''}
    </div>
    ${ev.admission?.status === 'quarantined' ? `<div class="small" style="margin-top:.4rem"><strong>${esc(t('adm.reasons'))}:</strong>${reasonList(ev.admission.reasons)}</div>` : ''}
    <details><summary>${esc(t('ev.details'))}</summary>
      <h4 style="margin-top:.6rem">${esc(t('chk.system'))}</h4>
      <dl class="kv">
        ${kv('chk.sourceRetrieved', `${checkMark(c.sourceRetrieved?.status)} <span class="small muted">HTTP ${esc(c.sourceRetrieved?.httpStatus ?? '—')} · ${esc(fmtDate(c.sourceRetrieved?.at))}</span>`)}
        ${kv('chk.quoteFound', `${checkMark(c.quoteFound?.status)} <span class="small muted">${esc(c.quoteFound?.method || c.quoteFound?.note || '')}</span>`)}
        ${kv('chk.identity', `${idBadge(c.identity?.status)} <span class="small muted">${sigList(c.identity?.signals)}</span>`)}
        ${kv('chk.nature', `${natureBadge(c.nature?.value)} <span class="small muted">${esc(t('chk.byRules'))}${c.nature?.aiSuggestion ? ` · ${esc(t('chk.aiSuggestion'))}: ${esc(tr('nature', c.nature.aiSuggestion))}` : ''}</span>`)}
        ${kv('chk.quality', reasonList(c.quality?.issues))}
        ${kv('ev.stage', ev.stage ? `${esc(t(`stage.${ev.stage}`))} <span class="small muted">(${esc(t('chk.fromQuote'))})</span>` : '—')}
        ${kv('ev.reportedDate', ev.reportedDate ? `${esc(ev.reportedDate)} <span class="small muted">(${esc(t('chk.fromQuote'))})</span>` : '—')}
        ${kv('adm.title', `${admBadge(ev.admission?.status)} ${reasonList(ev.admission?.reasons)}${ev.admission?.release ? `<div class="small">${esc(t('adm.released'))}: ${esc(ev.admission.release.by?.name)} · ${esc(fmtDate(ev.admission.release.at))}<br>${esc(ev.admission.release.justification)}</div>` : ''}`)}
      </dl>
      <h4 style="margin-top:.6rem">${esc(t('chk.ai'))} ${aiBadge()}</h4>
      <dl class="kv">
        ${kv('chk.semantic', sem.verdict ? `${esc(tr('sem', sem.verdict))}${sem.overstated ? ` · ${esc(t('sem.overstated'))}` : ''} <span class="small muted">${esc(sem.rationale || '')} ${sem.aiAssisted === false ? esc(t('chk.ruleObservation')) : ''}</span>` : `<span class="muted small">${esc(sem.note || '—')}</span>`)}
      </dl>
      <h4 style="margin-top:.6rem">${esc(t('rv.title'))}</h4>
      <dl class="kv">${LAYERS.map((l) => kv(`rv.${l}`, rev(l))).join('')}
        ${kv('ev.comments', ev.reviewerComments?.length ? ev.reviewerComments.map((x) => `<div><strong>${esc(x.by)}</strong> <span class="muted small">${esc(fmtDate(x.at))}</span><br>${esc(x.text)}</div>`).join('') : '—')}
      </dl>
      <h4 style="margin-top:.6rem">${esc(t('ev.provenance'))}</h4>
      <dl class="kv">
        ${kv('ev.source', `${esc(ev.sourceTitle || '')}<br>${link(ev.sourceUrl)}${ev.originalUrl && ev.originalUrl !== ev.sourceUrl ? `<div class="small muted">${esc(t('src.originalUrl'))}: ${esc(ev.originalUrl)}</div>` : ''}`)}
        ${kv('src.relationship', esc(tr('rel', ev.relationship)))}
        ${kv('ev.retrieved', esc(fmtDate(ev.retrievedAt)))}
        ${kv('ev.method', esc(tr('method', ev.method)))}
        ${kv('src.language', esc(src?.language || '—'))}
        ${ev.regulatory ? kv('ev.regulatory', `${esc(ev.regulatory.topics.join(', '))}<div class="small muted">${esc(t('ev.regulatoryNote'))}</div>`) : ''}
        ${kv('ev.ids', `<span class="mono small">${esc(ev.orgId)} · ${esc(ev.runId)} · ${esc(ev.fingerprint || '')}</span>`)}
      </dl>
    </details>
    ${reviewable ? `
    <div class="no-print review-box">
      <div class="row">
        <select data-r="layer" aria-label="${esc(t('rv.layer'))}">${LAYERS.map((l) => `<option value="${l}">${esc(t(`rv.${l}`))}</option>`).join('')}</select>
        <select data-r="decision" aria-label="${esc(t('rv.decision'))}">${['confirmed', 'rejected', 'cleared'].map((d) => `<option value="${d}">${esc(tr('dec', d))}</option>`).join('')}</select>
        <input data-r="justification" placeholder="${esc(t('rv.justification'))}" aria-label="${esc(t('rv.justification'))}" style="flex:1;min-width:200px">
        <button class="btn sm" data-act="review">${icon('check')}${esc(t('rv.save'))}</button>
      </div>
      <div class="row" style="margin-top:.4rem">
        <input data-r="comment" placeholder="${esc(t('review.comment'))}" aria-label="${esc(t('review.comment'))}" style="flex:1;min-width:180px">
        <button class="btn ghost sm" data-act="comment">${esc(t('review.addComment'))}</button>
      </div>
      <details style="margin-top:.4rem"><summary class="small">${esc(t('rv.reclassify'))}</summary>
        <div class="row" style="margin-top:.4rem">
          <select data-r="category">${(run.taxonomy?.categories || []).filter((x) => x.id !== ev.category).map((x) => `<option value="${esc(x.id)}">${esc(x.code)} · ${esc(tl(x.label))}</option>`).join('')}</select>
          <input data-r="rcJustification" placeholder="${esc(t('rv.justification'))}" style="flex:1;min-width:200px">
          <button class="btn ghost sm" data-act="reclassify">${esc(t('rv.reclassify'))}</button>
        </div></details>
      ${ev.admission?.status === 'quarantined' ? `<details style="margin-top:.4rem"><summary class="small">${esc(t('rv.release'))}</summary>
        <p class="small muted">${esc(t('rv.releaseNote'))}</p>
        <div class="stack" style="margin-top:.4rem;gap:.4rem">
          <input data-r="revisedFinding" placeholder="${esc(t('rv.revisedFinding'))}">
          <input data-r="supportIds" placeholder="${esc(t('rv.supportIds'))}" class="mono">
          <div class="row"><input data-r="relJustification" placeholder="${esc(t('rv.justification'))}" style="flex:1;min-width:200px">
          <button class="btn ghost sm" data-act="release">${esc(t('rv.release'))}</button></div>
        </div></details>` : ''}
    </div>` : ''}
  </article>`;
}

export function evidenceList11(el, data, ctx, { mode }) {
  const { settings, user, run } = ctx;
  const reviewable = mode === 'review' && ['admin', 'reviewer'].includes(user.role) && run.sealed;
  const sourcesById = Object.fromEntries(data.sources.map((s) => [s.id, s]));
  const f = { q: '', cat: ctx.query.get('cat') || '', adm: mode === 'review' ? '' : 'evidence', nature: '', status: mode === 'review' ? 'unverified' : '', stype: '', flag: '' };
  const uniq = (fn) => [...new Set(data.evidence.map(fn).filter(Boolean))];
  const sel = (key, values, labelFn, title) => `<select data-f="${key}" aria-label="${esc(title)}"><option value="">${esc(title)}: ${esc(t('ev.all'))}</option>${values.map((v) => `<option value="${esc(v)}"${f[key] === v ? ' selected' : ''}>${esc(labelFn(v))}</option>`).join('')}</select>`;
  el.innerHTML = `
    ${mode === 'review' ? `<div class="notice info" style="margin-bottom:1rem">${esc(t('rv.note'))}</div>${reviewable ? '' : `<div class="notice" style="margin-bottom:1rem">${esc(run.sealed ? t('review.readonly') : t('rv.notSealed'))}</div>`}` : `<div class="notice info" style="margin-bottom:1rem">${esc(t('adm.note'))}</div>`}
    <div class="filters no-print">
      <input data-f="q" type="search" placeholder="${esc(t('ev.search'))}" aria-label="${esc(t('ev.search'))}">
      ${sel('cat', uniq((e) => e.category), (v) => catLabel(run, settings, v), t('ev.category'))}
      ${sel('adm', ['evidence', 'quarantined'], (v) => tr('adm', v), t('adm.title'))}
      ${sel('nature', ['organizational_claim', 'technical_observation', 'third_party_report'], (v) => tr('nature', v), t('ev.nature'))}
      ${sel('status', ['unverified', 'verified', 'rejected'], (v) => t(`vs.${v}`), t('ev.status'))}
      ${sel('stype', uniq((e) => e.sourceType), (v) => tr('stype', v), t('src.type'))}
      ${sel('flag', ['possibly_outdated', 'conflict'], (v) => t(`flag.${v}`), t('ev.flag'))}
    </div>
    <p class="small muted" id="count" aria-live="polite"></p>
    <div id="items"></div>`;
  const items = el.querySelector('#items');
  const draw = () => {
    const q = f.q.toLowerCase();
    const rows = data.evidence.filter((e) => (!f.cat || e.category === f.cat) && (!f.adm || e.admission?.status === f.adm)
      && (!f.nature || e.nature === f.nature) && (!f.status || e.verificationStatus === f.status) && (!f.stype || e.sourceType === f.stype)
      && (!f.flag || e.flags.includes(f.flag)) && (!q || `${e.finding} ${e.quote} ${e.publisher || ''} ${e.id}`.toLowerCase().includes(q)));
    el.querySelector('#count').textContent = t('ev.count', { n: rows.length });
    items.innerHTML = rows.length ? rows.map((e) => evidenceCard(e, { run, settings, reviewable, sourcesById })).join('') : `<div class="card empty">${esc(t('ev.none'))}</div>`;
  };
  el.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => { f[inp.dataset.f] = inp.value; draw(); }));
  items.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const card = b.closest('[data-ev]');
    const v = (k) => card.querySelector(`[data-r="${k}"]`)?.value.trim() || '';
    const base = { orgId: ctx.org.id, runId: run.id, evidenceId: card.dataset.ev };
    const calls = {
      review: () => api('evidenceReview', { ...base, layer: v('layer'), decision: v('decision'), justification: v('justification') }),
      comment: () => api('evidenceReview', { ...base, comment: v('comment') }),
      reclassify: () => api('evidenceReclassify', { ...base, category: v('category'), justification: v('rcJustification') }),
      release: () => api('quarantineRelease', { ...base, justification: v('relJustification'), revisedFinding: v('revisedFinding') || undefined, supportingEvidenceIds: v('supportIds').split(/[\s,]+/).filter(Boolean) }),
    };
    b.disabled = true;
    try {
      const updated = await calls[b.dataset.act]();
      data.evidence[data.evidence.findIndex((x) => x.id === updated.id)] = updated;
      toast(t('review.done'));
      draw();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
  draw();
}

// ---------- Hypotheses (not evidence) ----------
export function hypothesesTab(el, { hypotheses }, { run, settings }) {
  el.innerHTML = `
    <div class="notice info" style="margin-bottom:1rem">${esc(t('hyp.note'))}</div>
    ${hypotheses.length ? `<div class="table-wrap"><table>
      <thead><tr><th>${esc(t('ev.category'))}</th><th>${esc(t('hyp.statement'))}</th><th>${esc(t('ev.source'))}</th><th>${esc(t('hyp.reason'))}</th></tr></thead>
      <tbody>${hypotheses.map((h) => `<tr><td class="small">${esc(catLabel(run, settings, h.category))}</td>
        <td>${aiBadge()} ${esc(h.statement)}<blockquote class="small">${esc(h.quote || '—')}</blockquote><span class="mono muted">${esc(h.id)}</span></td>
        <td class="small">${link(h.sourceUrl)}<br>${esc(tr('stype', h.sourceType))} · ${idBadge(h.identityStatus)}</td>
        <td>${reasonList(h.reasons)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="card empty">${esc(t('hyp.none'))}</div>`}`;
}

// ---------- Sources with type, relationship, identity and retrieval ----------
export function sourcesTab11(el, data, ctx) {
  const { run, user } = ctx;
  const canReview = ['admin', 'reviewer'].includes(user.role) && run.sealed;
  const draw = () => {
    el.innerHTML = `
      <div class="notice info" style="margin-bottom:1rem">${esc(t('src.note11'))}</div>
      <div class="table-wrap"><table>
        <thead><tr><th>${esc(t('ev.source'))}</th><th>${esc(t('src.type'))}</th><th>${esc(t('src.relationship'))}</th><th>${esc(t('src.identity'))}</th><th>${esc(t('src.retrieval'))}</th><th>${esc(t('ev.published'))}</th><th>${esc(t('src.usedBy'))}</th></tr></thead>
        <tbody>${data.sources.map((s) => `<tr data-src="${esc(s.id)}">
          <td style="max-width:360px">${link(s.url, s.title)}<div class="small muted" style="word-break:break-all">${esc(s.url)}</div><div class="small muted">${esc(tr('method', s.collectionMethod))}${s.language ? ` · ${esc(s.language)}` : ''}</div></td>
          <td class="small">${esc(tr('stype', s.sourceType))}${s.personalProfile ? `<br>${badge('b-flag', t('src.personal'))}` : ''}</td>
          <td class="small">${esc(tr('rel', s.relationship))}</td>
          <td class="small">${idBadge(s.identity?.status)}<div class="muted">${sigList(s.identity?.signals)}${s.identity?.negative?.length ? ` · ${sigList(s.identity.negative)}` : ''}</div>
            ${s.identity?.review ? `<div>${esc(t('src.identityReview'))}: <strong>${esc(tr('idst', s.identity.review.decision))}</strong> · ${esc(s.identity.review.by?.name)}<br><span class="muted">${esc(s.identity.review.justification)}</span></div>` : ''}
            ${canReview && s.retrieval?.status === 'retrieved' ? `<div class="row no-print" style="margin-top:.3rem"><select data-i="decision">${['confirmed', 'mismatch', 'cleared'].map((d) => `<option value="${d}">${esc(tr('idst', d))}</option>`).join('')}</select>
              <input data-i="justification" placeholder="${esc(t('rv.justification'))}" style="min-width:140px"><button class="btn ghost sm" data-idrev>${esc(t('rv.save'))}</button></div>` : ''}</td>
          <td class="small">${esc(tr('ret', s.retrieval?.status))}${s.httpStatus ? ` (${esc(s.httpStatus)})` : ''}<br><span class="muted">${esc(fmtDate(s.retrievedAt))}</span></td>
          <td class="small">${esc(s.publishedDate || '—')}</td><td>${s.usedBy.length}</td></tr>`).join('')}</tbody>
      </table></div>`;
  };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-idrev]');
    if (!b) return;
    const tr_ = b.closest('[data-src]');
    b.disabled = true;
    try {
      const s = await api('identityReview', { orgId: ctx.org.id, runId: run.id, sourceId: tr_.dataset.src, decision: tr_.querySelector('[data-i="decision"]').value, justification: tr_.querySelector('[data-i="justification"]').value });
      data.sources[data.sources.findIndex((x) => x.id === s.id)] = s;
      toast(t('review.done'));
      draw();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
  draw();
}

// ---------- Capability map ----------
export function mapTab11(el, { org, evidence, capabilityMap }) {
  const byId = Object.fromEntries(evidence.map((e) => [e.id, e]));
  el.innerHTML = `
    <div class="notice info" style="margin-bottom:1.2rem">${esc(t('map.note'))} ${esc(t('map.note11'))}</div>
    <div class="grid grid-2">${capabilityMap.map((c) => {
      const ind = c.indicatorIds.map((id) => byId[id]).filter(Boolean);
      const n = c.counts;
      return `<article class="cap">
        <div class="cap-head"><span class="cap-code">${esc(c.code)}</span><div style="flex:1"><h3>${esc(tl(c.label))}</h3>
          <div class="small muted">${esc(t('cov.title'))}: ${esc(tr('cov', c.coverage?.status))}</div></div></div>
        <div class="cap-status st-${c.status}">${esc(tr('status', c.status))}</div>
        <div class="cap-body">
          <div class="small">${n.indicators} ${esc(t('map.indicatorsShort'))} · ${n.verified} ${esc(t('vs.verified').toLowerCase())} · ${n.quarantined} ${esc(t('adm.quarantined').toLowerCase())} · ${n.hypotheses} ${esc(t('hyp.short'))}</div>
          <div class="small muted">${n.organizationalClaims} ${esc(t('nature.organizational_claim'))} · ${n.technicalObservations} ${esc(t('nature.technical_observation'))} · ${n.thirdPartyReports} ${esc(t('nature.third_party_report'))}</div>
          <h4 style="margin-top:.8rem">${esc(t('map.indicators'))}</h4>
          ${ind.length ? `<ul style="padding-left:1rem">${ind.slice(0, 6).map((e) => `<li>${esc(e.finding)} <span class="muted small">(${esc(tr('nature', e.nature))}${e.publisher ? `, ${esc(e.publisher)}` : ''}${e.verificationStatus === 'verified' ? `, ${esc(t('vs.verified'))}` : ''})</span></li>`).join('')}</ul>${ind.length > 6 ? `<p class="small muted">+${ind.length - 6}</p>` : ''}` : `<p class="muted small">${esc(t('map.noIndicators'))}</p>`}
          <h4 style="margin-top:.8rem">${esc(t('map.gaps'))}</h4>
          ${c.gaps.length ? `<ul style="padding-left:1rem" class="small">${c.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : `<p class="muted small">${esc(t('map.none'))}</p>`}
          <h4 style="margin-top:.8rem">${esc(t('map.opportunities'))} ${aiBadge()}</h4>
          <p class="small muted">${esc(t('map.opportunitiesNote'))}</p>
          ${c.opportunities.items.length ? `<ul style="padding-left:1rem" class="small">${c.opportunities.items.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : `<p class="muted small">${esc(t('map.none'))}</p>`}
          <p style="margin-top:.8rem"><a href="/org/${esc(org.id)}/evidence?cat=${esc(c.id)}" data-link>${esc(t('map.viewEvidence'))} →</a></p>
        </div></article>`;
    }).join('')}</div>`;
}

export function coverageTable(run, capabilityMap) {
  return `<div class="table-wrap"><table>
    <thead><tr><th>${esc(t('ev.category'))}</th><th>${esc(t('cov.title'))}</th><th>${esc(t('cov.queries'))}</th><th>${esc(t('cov.links'))}</th><th>${esc(t('cov.retrieved'))}</th><th>${esc(t('cov.analyzed'))}</th><th>${esc(t('adm.evidence'))}</th><th>${esc(t('adm.quarantined'))}</th><th>${esc(t('hyp.short'))}</th></tr></thead>
    <tbody>${capabilityMap.map((c) => { const v = run.coverage?.[c.id] || {}; return `<tr><td>${esc(c.code)} ${esc(tl(c.label))}</td><td>${esc(tr('cov', v.status))}${v.note ? `<div class="small muted">${esc(v.note)}</div>` : ''}${v.searchAttempts?.length > 1 ? `<div class="small muted">${esc(t('run.attempts'))}: ${v.searchAttempts.map((x) => `${x.n}. ${esc(t(`run.attempt.${x.outcome}`))}`).join(' · ')}</div>` : ''}${v.excludedLinks?.length ? `<details class="small"><summary class="muted">${esc(t('cov.excluded'))} (${v.excludedLinks.length})</summary><ul style="padding-left:1rem">${v.excludedLinks.map((x) => `<li><span class="mono" style="word-break:break-all">${esc(x.url)}</span><div class="muted">${esc(t(`cov.exclRule.${x.rule}`))} · ${esc(x.marketplace)}</div></li>`).join('')}</ul></details>` : ''}</td>
      <td>${v.queriesExecuted ?? 0}/${v.queriesPlanned ?? 0}</td><td>${v.linksReturned ?? 0}</td><td>${v.retrieved ?? 0}</td><td>${v.analyzedSources ?? 0}</td><td>${v.evidence ?? 0}</td><td>${v.quarantined ?? 0}</td><td>${v.hypotheses ?? 0}</td></tr>`; }).join('')}</tbody></table></div>`;
}

export function queryTable(run) {
  return `<div class="table-wrap"><table class="small">
    <thead><tr><th>ID</th><th>${esc(t('q.kind'))}</th><th>${esc(t('q.query'))}</th><th>${esc(t('q.status'))}</th></tr></thead>
    <tbody>${(run.queryPlan || []).map((q) => `<tr><td class="mono">${esc(q.id)}</td><td>${esc(tr('qk', q.kind))}${q.sourceType ? `<br><span class="muted" title="${esc(q.sourceType)}">${esc(tr('stype', q.sourceType))}</span>` : ''}</td><td class="mono">${esc(q.query)}</td><td>${esc(tr('qs', q.status))}${q.error ? `<div class="muted">${esc(q.error)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

// ---------- Report ----------
export function renderReport11(el, { org, run, evidence, sources, hypotheses, capabilityMap }, { user, settings }) {
  const canExport = user.role !== 'org_rep';
  const admitted = evidence.filter((e) => e.admission?.status === 'evidence' && e.verificationStatus !== 'rejected');
  const quarantined = evidence.filter((e) => e.admission?.status === 'quarantined');
  const refNo = new Map();
  for (const e of admitted) if (!refNo.has(e.sourceId)) refNo.set(e.sourceId, refNo.size + 1);
  const srcById = Object.fromEntries(sources.map((s) => [s.id, s]));
  const row = (e) => `<tr><td>${vsBadge(e.verificationStatus)}</td><td>${natureBadge(e.nature)}${e.stage ? `<br>${badge('b-tier', t(`stage.${e.stage}`))}` : ''}</td>
    <td>${esc(e.finding)} ${flagBadges(e.flags)}<blockquote class="small">${esc(e.quote)}</blockquote><div class="mono muted">${esc(e.id)}</div></td><td class="mono">[${refNo.get(e.sourceId)}]</td></tr>`;
  let sec = 4;
  const catSections = capabilityMap.map((c) => {
    sec += 1;
    const items = admitted.filter((e) => e.category === c.id).sort((a, b) => (b.verificationStatus === 'verified') - (a.verificationStatus === 'verified'));
    return `<h2>${sec}. ${esc(tl(c.label))}</h2><p><span class="badge st-${c.status}">${esc(tr('status', c.status))}</span> <span class="small muted">${esc(tr('cov', c.coverage?.status))}</span></p>
      ${items.length ? `<table><thead><tr><th>${esc(t('ev.status'))}</th><th>${esc(t('ev.nature'))}</th><th>${esc(t('profile.findings'))}</th><th>${esc(t('ev.source'))}</th></tr></thead><tbody>${items.map(row).join('')}</tbody></table>` : `<p class="small muted">${esc(t('map.noIndicators'))}</p>`}`;
  }).join('');
  el.innerHTML = `
    <div class="row no-print" style="margin-bottom:1rem">
      <button class="btn" id="print">${icon('print')}${esc(t('report.print'))}</button>
      ${canExport ? `<button class="btn ghost" data-exp="json">${icon('download')}${esc(t('report.json'))}</button>
      <button class="btn ghost" data-exp="csv">${icon('download')}${esc(t('report.csv'))}</button>
      <button class="btn ghost" data-exp="csv_hypotheses">${icon('download')}${esc(t('report.csvHyp'))}</button>` : ''}
    </div>
    <article class="report">
      <div class="eyebrow">PROTEUS 2035 · ${esc(t('app.pillar'))}</div>
      <h1>${esc(t('report.title'))}</h1>
      <p class="muted">${esc(org.name)} · ${esc(fmtDate(run.completedAt || run.createdAt, false))} · <span class="mono">${esc(run.id)}</span></p>
      <p class="small" style="margin-top:.8rem">${esc(t('report.legend11'))}</p>
      <h2>1. ${esc(t('report.s1'))}</h2>
      <table><tbody>
        <tr><td>${esc(t('new.name'))}</td><td>${esc(org.name)}${run.identity?.legalName ? ` (${esc(run.identity.legalName)})` : ''}</td></tr>
        <tr><td>${esc(t('new.website'))}</td><td>${link(org.website)}</td></tr>
        <tr><td>${esc(t('new.country'))} / ${esc(t('new.sector'))}</td><td>${esc(org.country || '—')} / ${esc(org.sector || '—')}</td></tr>
        <tr><td>${esc(t('ev.orgId'))}</td><td class="mono">${esc(org.id)}${org.externalRef ? ` · PROTEUS: ${esc(org.externalRef)}` : ''}</td></tr>
      </tbody></table>
      <h2>2. ${esc(t('report.s2'))}</h2>
      <p>${esc(t('report.s2text11'))}</p>
      <table class="small" style="margin-top:.5rem"><tbody>
        <tr><td>${esc(t('ver.methodology'))}</td><td class="mono">${esc(run.methodologyVersion)}</td></tr>
        <tr><td>${esc(t('ver.taxonomy'))}</td><td class="mono">${esc(run.taxonomy?.version)}</td></tr>
        <tr><td>${esc(t('report.models'))}</td><td class="mono">${esc([run.config.discoveryModel, run.config.analysisModel, run.config.validationModel, run.config.synthesisModel].join(', '))}</td></tr>
        <tr><td>${esc(t('ver.previous'))}</td><td class="mono">${esc(run.previousRunId || '—')}</td></tr>
        <tr><td>${esc(t('ver.sealed'))}</td><td class="mono">${esc(fmtDate(run.sealedAt))} · sha256 ${esc((run.integrity?.researchOutput || '').slice(0, 16))}…</td></tr>
      </tbody></table>
      <h2>3. ${esc(t('report.s3'))}</h2>
      <p>${esc(t('run.started'))}: ${esc(fmtDate(run.createdAt))} · ${esc(t(`run.status.${run.status}`))}: ${esc(fmtDate(run.completedAt))} · ${esc(run.usage.credits.toFixed(2))} ${esc(t('run.credits'))}</p>
      ${coverageTable(run, capabilityMap)}
      ${run.limitations.length ? `<p class="small" style="margin-top:.5rem"><strong>${esc(t('run.limitations'))}:</strong></p><ul class="small" style="padding-left:1rem">${run.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      <h2>4. ${esc(t('report.queries'))}</h2>
      ${queryTable(run)}
      ${catSections}
      <h2>${sec + 1}. ${esc(t('report.s11'))}</h2>
      <table><tbody>
        <tr><td>${esc(t('adm.evidence'))} / ${esc(t('vs.verified'))}</td><td>${admitted.length} / ${admitted.filter((e) => e.verificationStatus === 'verified').length}</td></tr>
        <tr><td>${esc(t('adm.quarantined'))}</td><td>${quarantined.length}</td></tr>
        <tr><td>${esc(t('hyp.title'))}</td><td>${hypotheses.length}</td></tr>
        <tr><td>${esc(t('profile.sources'))}</td><td>${refNo.size} / ${sources.length}</td></tr>
      </tbody></table>
      ${run.summary?.text ? `<p style="margin-top:.6rem">${aiBadge()} ${esc(run.summary.text)}</p>` : ''}
      <h2>${sec + 2}. ${esc(t('report.s12'))}</h2>
      ${capabilityMap.map((c) => `<p><strong>${esc(c.code)} ${esc(tl(c.label))}:</strong> ${c.gaps.map(esc).join(' · ') || esc(t('map.none'))}</p>`).join('')}
      <h2>${sec + 3}. ${esc(t('report.quarantine'))}</h2>
      <p class="small muted">${esc(t('adm.note'))}</p>
      ${quarantined.length ? `<ul style="padding-left:1rem" class="small">${quarantined.map((e) => `<li>${esc(e.finding)} <span class="mono muted">${esc(e.id)}</span> — ${esc(e.admission.reasons.map((r) => tr('reason', r.code)).join(', '))}</li>`).join('')}</ul>` : `<p>${esc(t('map.none'))}</p>`}
      <h2>${sec + 4}. ${esc(t('map.opportunities'))} ${aiBadge()}</h2>
      <p class="small muted">${esc(t('map.opportunitiesNote'))}</p>
      ${capabilityMap.filter((c) => c.opportunities.items.length).map((c) => `<p><strong>${esc(c.code)} ${esc(tl(c.label))}:</strong></p><ul style="padding-left:1rem">${c.opportunities.items.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>`).join('') || `<p>${esc(t('map.none'))}</p>`}
      <h2>${sec + 5}. ${esc(t('report.s15'))}</h2>
      <ol class="refs">${[...refNo.keys()].map((id) => { const s = srcById[id]; return s ? `<li>${esc(s.title)}. ${esc(s.publisher)}. ${link(s.url)} (${esc(tr('stype', s.sourceType))}; ${esc(tr('rel', s.relationship))}; ${esc(t('ev.retrieved'))} ${esc(fmtDate(s.retrievedAt, false))})</li>` : '<li>—</li>'; }).join('')}</ol>
      <p class="small muted" style="margin-top:2rem;border-top:1px solid var(--line);padding-top:1rem">${esc(t('report.disclaimer'))} ${esc(t('report.disclaimer11'))}</p>
    </article>`;
  el.querySelector('#print').addEventListener('click', () => window.print());
  el.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await api('export', { orgId: org.id, runId: run.id, format: b.dataset.exp });
      download(r.filename, r.content, r.mime);
      toast(t('report.exported'));
    } catch (e) { toast(e.message, true); }
    b.disabled = false;
  }));
}
