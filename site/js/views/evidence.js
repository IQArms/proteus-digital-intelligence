// Evidence repository and findings review share one evidence-first list with filters.
import { api } from '../api.js';
import { t, tl, fmtDate } from '../i18n.js';
import { esc, link, typeBadge, statusBadge, tierBadge, flagBadges, aiBadge, badge, icon, toast } from '../ui.js';

const catLabel = (settings, id) => {
  const c = settings.categories.find((x) => x.id === id);
  return c ? `${c.code} · ${tl(c.label)}` : id;
};

export function evidenceCard(ev, { settings, sourcesById, reviewable }) {
  const srcs = ev.sourceIds.map((id) => sourcesById[id]).filter(Boolean);
  const kv = (k, v) => `<dt>${esc(t(k))}</dt><dd>${v}</dd>`;
  return `
  <article class="ev${ev.evidenceType === 'ai_inference' ? ' is-ai' : ''}${ev.verificationStatus === 'rejected' ? ' is-rejected' : ''}" data-ev="${esc(ev.id)}">
    <div class="spread">
      <div class="row">${typeBadge(ev.evidenceType)} ${statusBadge(ev.verificationStatus)} ${ev.aiGenerated ? aiBadge() : ''} ${ev.stage ? badge('b-tier', t(`stage.${ev.stage}`)) : ''} ${flagBadges(ev.flags)}</div>
      <span class="mono muted">${esc(ev.id)}</span>
    </div>
    <p class="ev-text">${esc(ev.finding)}</p>
    <div class="ev-meta">
      <span>${esc(catLabel(settings, ev.category))}</span>
      <span>${t('ev.source')}: ${ev.sourceUrl ? link(ev.sourceUrl, ev.publisher || ev.sourceTitle) : `<em>${esc(t('tier.none'))}</em>`}${srcs.length > 1 ? ` +${srcs.length - 1}` : ''}</span>
      <span>${tierBadge(ev.reliability)}</span>
      ${ev.reportedDate || ev.publishedDate ? `<span>${esc(t('ev.published'))}: ${esc(ev.reportedDate || ev.publishedDate)}</span>` : ''}
    </div>
    <details><summary>${esc(t('ev.details'))}</summary>
      <dl class="kv">
        ${kv('ev.id', `<span class="mono">${esc(ev.id)}</span>`)}
        ${kv('ev.orgId', `<span class="mono">${esc(ev.orgId)}</span>`)}
        ${kv('ev.runId', `<span class="mono">${esc(ev.runId)}</span>`)}
        ${kv('ev.category', esc(catLabel(settings, ev.category)))}
        ${kv('ev.source', ev.sourceUrl ? `${esc(ev.sourceTitle || '')}<br>${link(ev.sourceUrl)}` : '—')}
        ${kv('ev.publisher', esc(ev.publisher || '—'))}
        ${kv('ev.published', esc(ev.publishedDate || ev.reportedDate || t('common.unknown')))}
        ${kv('ev.retrieved', esc(fmtDate(ev.retrievedAt)))}
        ${kv('ev.excerpt', `<blockquote>${esc(ev.excerpt)}</blockquote><span class="small muted">${esc(t(`ev.excerpt.${ev.excerptKind}`))}</span>`)}
        ${kv('ev.type', typeBadge(ev.evidenceType))}
        ${kv('ev.reliability', `${tierBadge(ev.reliability)} <span class="small muted">${esc(ev.reliability?.note || '')}</span>`)}
        ${kv('ev.method', esc(t(`method.${ev.method}`)))}
        ${kv('ev.origin', esc(t(`ev.origin.${ev.origin}`)))}
        ${kv('ev.interpretation', ev.aiInterpretation ? `${aiBadge()} ${esc(ev.aiInterpretation)}` : '—')}
        ${kv('ev.status', `${statusBadge(ev.verificationStatus)}${ev.reviewedBy ? ` ${esc(ev.reviewedBy.name)} · ${esc(fmtDate(ev.reviewedAt))}` : ''}`)}
        ${kv('ev.otherSources', srcs.length ? `<ol style="padding-left:1rem">${srcs.map((s) => `<li>${link(s.url, s.title)} ${tierBadge(s.reliability)}</li>`).join('')}</ol>` : '—')}
        ${kv('ev.comments', ev.reviewerComments.length ? ev.reviewerComments.map((c) => `<div><strong>${esc(c.by)}</strong> <span class="muted small">${esc(fmtDate(c.at))}</span><br>${esc(c.text)}</div>`).join('') : '—')}
      </dl>
    </details>
    ${reviewable ? `
    <div class="row no-print" style="margin-top:.7rem">
      <button class="btn ok sm" data-decide="verified" ${ev.verificationStatus === 'verified' ? 'disabled' : ''}>${icon('check')}${esc(t('review.verify'))}</button>
      <button class="btn bad sm" data-decide="rejected" ${ev.verificationStatus === 'rejected' ? 'disabled' : ''}>${icon('x')}${esc(t('review.reject'))}</button>
      ${ev.verificationStatus !== 'unverified' ? `<button class="btn ghost sm" data-decide="unverified">${esc(t('review.reset'))}</button>` : ''}
      <input data-comment placeholder="${esc(t('review.comment'))}" aria-label="${esc(t('review.comment'))}" style="flex:1;min-width:180px;padding:.3rem .5rem">
      <button class="btn ghost sm" data-decide="">${esc(t('review.addComment'))}</button>
    </div>` : ''}
  </article>`;
}

export function evidenceList(el, data, ctx, { mode }) {
  const { settings, user } = ctx;
  const reviewable = mode === 'review' && ['admin', 'reviewer'].includes(user.role);
  const sourcesById = Object.fromEntries(data.sources.map((s) => [s.id, s]));
  const f = {
    cat: ctx.query.get('cat') || '', type: '', status: mode === 'review' ? 'unverified' : '', tier: '', flag: '', q: '',
  };
  const opts = (key, values, labelFn, title) => `<option value="">${esc(title)}: ${esc(t('ev.all'))}</option>${values.map((v) => `<option value="${esc(v)}"${f[key] === v ? ' selected' : ''}>${esc(labelFn(v))}</option>`).join('')}`;
  const cats = [...new Set(data.evidence.map((e) => e.category))];

  el.innerHTML = `
    ${mode === 'review' ? `<div class="notice info" style="margin-bottom:1rem">${esc(t('review.note'))}</div>${reviewable ? '' : `<div class="notice" style="margin-bottom:1rem">${esc(t('review.readonly'))}</div>`}` : ''}
    <div class="filters no-print">
      <input data-f="q" type="search" placeholder="${esc(t('ev.search'))}" aria-label="${esc(t('ev.search'))}">
      <select data-f="cat" aria-label="${esc(t('ev.category'))}">${opts('cat', cats, (v) => catLabel(settings, v), t('ev.category'))}</select>
      <select data-f="type" aria-label="${esc(t('ev.type'))}">${opts('type', ['observed_fact', 'organizational_claim', 'ai_inference'], (v) => t(`type.${v}`), t('ev.type'))}</select>
      <select data-f="status" aria-label="${esc(t('ev.status'))}">${opts('status', ['unverified', 'verified', 'rejected'], (v) => t(`vs.${v}`), t('ev.status'))}</select>
      <select data-f="tier" aria-label="${esc(t('ev.reliability'))}">${opts('tier', ['official', 'institutional', 'third_party', 'none'], (v) => t(`tier.${v}`), t('ev.reliability'))}</select>
      <select data-f="flag" aria-label="${esc(t('ev.flag'))}">${opts('flag', ['unsupported', 'possibly_outdated', 'conflict'], (v) => t(`flag.${v}`), t('ev.flag'))}</select>
    </div>
    <p class="small muted" id="count" aria-live="polite"></p>
    <div id="items"></div>`;

  const items = el.querySelector('#items');
  const draw = () => {
    const q = f.q.toLowerCase();
    const rows = data.evidence.filter((e) => (!f.cat || e.category === f.cat) && (!f.type || e.evidenceType === f.type)
      && (!f.status || e.verificationStatus === f.status) && (!f.tier || e.reliability?.tier === f.tier)
      && (!f.flag || e.flags.includes(f.flag)) && (!q || `${e.finding} ${e.publisher || ''} ${e.id}`.toLowerCase().includes(q)));
    el.querySelector('#count').textContent = t('ev.count', { n: rows.length });
    items.innerHTML = rows.length ? rows.map((e) => evidenceCard(e, { settings, sourcesById, reviewable })).join('') : `<div class="card empty">${esc(t('ev.none'))}</div>`;
  };
  el.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => { f[inp.dataset.f] = inp.value; draw(); }));

  items.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-decide]');
    if (!b) return;
    const card = b.closest('[data-ev]');
    const comment = card.querySelector('[data-comment]').value.trim();
    if (!b.dataset.decide && !comment) return;
    b.disabled = true;
    try {
      const updated = await api('evidenceReview', { orgId: ctx.org.id, runId: ctx.run.id, evidenceId: card.dataset.ev, decision: b.dataset.decide || undefined, comment });
      const i = data.evidence.findIndex((x) => x.id === updated.id);
      data.evidence[i] = updated;
      toast(t('review.done'));
      draw();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
  draw();
}
