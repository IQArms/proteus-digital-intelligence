// Organizational digital intelligence report: printable (browser "Save as PDF") plus JSON/CSV export.
import { api } from '../api.js';
import { t, tl, fmtDate } from '../i18n.js';
import { esc, link, icon, toast, download, typeBadge, statusBadge, flagBadges, badge } from '../ui.js';

export function renderReport(el, { org, run, evidence, sources, capabilityMap }, { user }) {
  const canExport = user.role !== 'org_rep';
  const active = evidence.filter((e) => e.verificationStatus !== 'rejected');
  // Number sources in order of first citation.
  const refNo = new Map();
  for (const e of active) for (const id of e.sourceIds) if (!refNo.has(id)) refNo.set(id, refNo.size + 1);
  const srcById = Object.fromEntries(sources.map((s) => [s.id, s]));
  const refs = (e) => e.sourceIds.map((id) => `[${refNo.get(id)}]`).join('');

  const findingRow = (e) => `<tr><td>${statusBadge(e.verificationStatus)}</td><td>${typeBadge(e.evidenceType)}${e.stage ? `<br>${badge('b-tier', t(`stage.${e.stage}`))}` : ''}</td>
    <td>${esc(e.finding)} ${flagBadges(e.flags)}<div class="mono muted">${esc(e.id)}</div></td><td class="mono">${refs(e) || '—'}</td></tr>`;
  const sortVerifiedFirst = (a, b) => (a.verificationStatus === 'verified' ? -1 : 0) - (b.verificationStatus === 'verified' ? -1 : 0);

  let sec = 3;
  const catSections = capabilityMap.map((c) => {
    sec += 1;
    const items = active.filter((e) => e.category === c.id).sort(sortVerifiedFirst);
    return `<h2>${sec}. ${esc(tl(c.label))}</h2>
      <p><span class="badge st-${c.status}">${esc(t(`status.${c.status}`))}</span></p>
      ${items.length ? `<table><thead><tr><th>${esc(t('ev.status'))}</th><th>${esc(t('ev.type'))}</th><th>${esc(t('profile.findings'))}</th><th>${esc(t('ev.source'))}</th></tr></thead><tbody>${items.map(findingRow).join('')}</tbody></table>` : ''}`;
  }).join('');

  const unverified = active.filter((e) => e.verificationStatus === 'unverified');
  const count = (k, v) => active.filter((e) => e[k] === v).length;

  el.innerHTML = `
    <div class="row no-print" style="margin-bottom:1rem">
      <button class="btn" id="print">${icon('print')}${esc(t('report.print'))}</button>
      ${canExport ? `<button class="btn ghost" data-exp="json">${icon('download')}${esc(t('report.json'))}</button>
      <button class="btn ghost" data-exp="csv">${icon('download')}${esc(t('report.csv'))}</button>` : ''}
    </div>
    <article class="report">
      <div class="eyebrow">PROTEUS 2035 · ${esc(t('app.pillar'))}</div>
      <h1>${esc(t('report.title'))}</h1>
      <p class="muted">${esc(org.name)} · ${esc(fmtDate(run.completedAt || run.createdAt, false))} · <span class="mono">${esc(run.id)}</span></p>
      <p class="small" style="margin-top:.8rem">${esc(t('report.legend'))}</p>

      <h2>1. ${esc(t('report.s1'))}</h2>
      <table><tbody>
        <tr><td>${esc(t('new.name'))}</td><td>${esc(org.name)}</td></tr>
        <tr><td>${esc(t('new.website'))}</td><td>${link(org.website)}</td></tr>
        <tr><td>${esc(t('new.country'))}</td><td>${esc(org.country || '—')}</td></tr>
        <tr><td>${esc(t('new.sector'))}</td><td>${esc(org.sector || '—')}</td></tr>
        <tr><td>${esc(t('new.orgType'))}</td><td>${esc(org.orgType || '—')}</td></tr>
        <tr><td>${esc(t('ev.orgId'))}</td><td class="mono">${esc(org.id)}${org.externalRef ? ` · PROTEUS: ${esc(org.externalRef)}` : ''}</td></tr>
      </tbody></table>

      <h2>2. ${esc(t('report.s2'))}</h2>
      <p>${esc(t('report.s2text'))}</p>
      <p class="small muted" style="margin-top:.5rem">${esc(t('report.models'))}: ${esc(run.config.searchModel)}, ${esc(run.config.synthesisModel)}</p>

      <h2>3. ${esc(t('report.s3'))}</h2>
      <p>${esc(t('run.started'))}: ${esc(fmtDate(run.createdAt))} · ${esc(t(`run.status.${run.status}`))}: ${esc(fmtDate(run.completedAt))}</p>
      <p>${esc(t('report.categories'))}: ${capabilityMap.map((c) => `${esc(c.code)} ${esc(tl(c.label))}`).join(', ')}</p>
      ${run.limitations.length ? `<p class="small" style="margin-top:.5rem"><strong>${esc(t('run.limitations'))}:</strong></p><ul class="small" style="padding-left:1rem">${run.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}

      ${catSections}

      <h2>${sec + 1}. ${esc(t('report.s11'))}</h2>
      <table><tbody>
        <tr><td>${esc(t('profile.findings'))}</td><td>${active.length}</td></tr>
        <tr><td>${esc(t('vs.verified'))} / ${esc(t('vs.unverified'))}</td><td>${count('verificationStatus', 'verified')} / ${count('verificationStatus', 'unverified')}</td></tr>
        <tr><td>${esc(t('type.observed_fact'))} / ${esc(t('type.organizational_claim'))} / ${esc(t('type.ai_inference'))}</td><td>${count('evidenceType', 'observed_fact')} / ${count('evidenceType', 'organizational_claim')} / ${count('evidenceType', 'ai_inference')}</td></tr>
        <tr><td>${esc(t('profile.sources'))}</td><td>${refNo.size}</td></tr>
      </tbody></table>
      ${run.summary?.text ? `<p style="margin-top:.6rem"><span class="badge b-ai-gen">${esc(t('ai.generated'))}</span> ${esc(run.summary.text)}</p>` : ''}

      <h2>${sec + 2}. ${esc(t('report.s12'))}</h2>
      ${capabilityMap.map((c) => `<p><strong>${esc(c.code)} ${esc(tl(c.label))}:</strong> ${c.status === 'evidence_available' ? '' : `${esc(t(`status.${c.status}`))}. `}${c.gaps.map(esc).join(' · ') || (c.status === 'evidence_available' ? esc(t('map.none')) : '')}</p>`).join('')}

      <h2>${sec + 3}. ${esc(t('report.s13'))}</h2>
      ${unverified.length ? `<ul style="padding-left:1rem">${unverified.map((e) => `<li>${esc(e.finding)} <span class="mono muted">${esc(e.id)}</span> ${refs(e)}</li>`).join('')}</ul>` : `<p>${esc(t('report.allVerified'))}</p>`}

      <h2>${sec + 4}. ${esc(t('report.s14'))} <span class="badge b-ai-gen">${esc(t('ai.generated'))}</span></h2>
      <p class="small muted">${esc(t('map.opportunitiesNote'))}</p>
      ${capabilityMap.filter((c) => c.opportunities.items.length).map((c) => `<p><strong>${esc(c.code)} ${esc(tl(c.label))}:</strong></p><ul style="padding-left:1rem">${c.opportunities.items.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>`).join('') || `<p>${esc(t('map.none'))}</p>`}

      <h2>${sec + 5}. ${esc(t('report.s15'))}</h2>
      <ol class="refs">${[...refNo.keys()].map((id) => { const s = srcById[id]; return s ? `<li>${esc(s.title)}. ${esc(s.publisher)}. ${link(s.url)} (${esc(t(`tier.${s.reliability.tier}`))}; ${esc(t('ev.retrieved'))} ${esc(fmtDate(s.retrievedAt, false))})</li>` : '<li>—</li>'; }).join('')}</ol>

      <p class="small muted" style="margin-top:2rem;border-top:1px solid var(--line);padding-top:1rem">${esc(t('report.disclaimer'))}</p>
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
