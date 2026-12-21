import { api } from '../api.js';
import { t, tl, fmtDate } from '../i18n.js';
import { esc, link, tierBadge, aiBadge, icon, toast, badge } from '../ui.js';
import { evidenceList } from './evidence.js';
import { renderReport } from './report.js';
import { evidenceList11, hypothesesTab, sourcesTab11, mapTab11, renderReport11, legacyBanner } from './v11.js';

const TABS = ['profile', 'map', 'evidence', 'hypotheses', 'sources', 'review', 'report', 'runs'];

export default async function orgView(ctx) {
  const { el, params, query, user, navigate } = ctx;
  const tab = params.tab || 'profile';
  const runParam = query.get('run');
  const data = await api('orgGet', { orgId: params.orgId, runId: runParam || undefined });
  const { org, run, runs } = data;
  const canRun = ['admin', 'analyst'].includes(user.role);
  const qs = runParam ? `?run=${encodeURIComponent(runParam)}` : '';
  const legacy = !!data.legacy;
  const tabs = TABS.filter((k) => !(legacy && k === 'hypotheses'));

  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${esc(t('nav.registry'))} · <span class="mono">${esc(org.id)}</span></div>
        <h1>${esc(org.name)}</h1>
        <div class="muted small">${link(org.website)}${org.country ? ` · ${esc(org.country)}` : ''}${org.sector ? ` · ${esc(org.sector)}` : ''}</div></div>
      <div class="row">
        ${run ? `<span class="small muted">${esc(t('org.viewingRun'))}: <span class="mono">${esc(run.id)}</span>${run.id === org.lastRunId ? ` (${esc(t('org.latest'))})` : ''}</span>` : ''}
        ${run?.status === 'running' ? `<a class="btn ghost" href="/org/${esc(org.id)}/run/${esc(run.id)}" data-link>${esc(t('run.title'))}</a>` : ''}
        ${canRun && run?.status !== 'running' ? `<button class="btn" id="newrun">${icon('play')}${esc(t('run.new'))}</button>` : ''}
      </div>
    </div>
    ${legacy ? legacyBanner(run) : ''}
    <nav class="tabs" aria-label="Organization">${tabs.map((k) => `<a href="/org/${esc(org.id)}${k === 'profile' ? '' : `/${k}`}${qs}" data-link class="${k === tab ? 'active' : ''}"${k === tab ? ' aria-current="page"' : ''}>${esc(t(`org.tab.${k}`))}</a>`).join('')}</nav>
    <section id="tab" class="fade-in"></section>`;

  el.querySelector('#newrun')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await api('runStart', { orgId: org.id, lang: document.documentElement.lang });
      navigate(`/org/${org.id}/run/${r.id}`);
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
  });

  const body = el.querySelector('#tab');
  if (tab === 'runs') return runsTab(body, data, ctx);
  if (!run) { body.innerHTML = `<div class="card empty">${esc(t('org.noRun'))}</div>`; return; }
  const c = { ...ctx, org, run };
  if (tab === 'profile') profileTab(body, data, c);
  else if (legacy) {
    if (tab === 'map') mapTab(body, data, c);
    else if (tab === 'evidence') evidenceList(body, data, c, { mode: 'repository' });
    else if (tab === 'review') evidenceList(body, data, c, { mode: 'review' });
    else if (tab === 'sources') sourcesTab(body, data);
    else if (tab === 'report') renderReport(body, data, c);
  } else if (tab === 'map') mapTab11(body, data, c);
  else if (tab === 'evidence') evidenceList11(body, data, c, { mode: 'repository' });
  else if (tab === 'hypotheses') hypothesesTab(body, data, c);
  else if (tab === 'review') evidenceList11(body, data, c, { mode: 'review' });
  else if (tab === 'sources') sourcesTab11(body, data, c);
  else if (tab === 'report') renderReport11(body, data, c);
}

// Turns "[ev_xxx]" references in AI text into links to the evidence repository.
const withRefs = (text, orgId) => esc(text).replace(/\[?(ev_[a-z0-9]+_[a-f0-9]{6})\]?/g, (_, id) => `<a href="/org/${esc(orgId)}/evidence" data-link class="mono">[${id}]</a>`);

function profileTab(el, { org, run, evidence, sources, hypotheses = [], capabilityMap, legacy }, { settings }) {
  const n = (fn) => evidence.filter(fn).length;
  const kv = (k, v) => `<dt>${esc(t(k))}</dt><dd>${v || '—'}</dd>`;
  const stat = (v, k) => `<div class="stat"><b>${v}</b><span>${esc(t(k))}</span></div>`;
  const stats = legacy
    ? [stat(evidence.length, 'profile.findings'), stat(sources.length, 'profile.sources'), stat(n((e) => e.verificationStatus === 'verified'), 'profile.verified'), stat(n((e) => e.verificationStatus === 'unverified'), 'profile.pending')]
    : [stat(n((e) => e.admission?.status === 'evidence'), 'adm.evidence'), stat(n((e) => e.admission?.status === 'quarantined'), 'adm.quarantined'), stat(hypotheses.length, 'hyp.title'), stat(n((e) => e.verificationStatus === 'verified'), 'profile.verified')];
  el.innerHTML = `
    <div class="grid grid-4" style="margin-bottom:1.4rem">${stats.join('')}</div>
    <div class="grid grid-2" style="align-items:start">
      <div class="stack">
        <div class="card"><div class="spread"><h2>${esc(t('profile.summary'))}</h2>${aiBadge()}</div>
          <p class="small muted" style="margin-bottom:.6rem">${esc(t('profile.summaryNote'))}</p>
          <p>${run.summary?.text ? withRefs(run.summary.text, org.id) : `<span class="muted">${esc(t('profile.noSummary'))}</span>`}</p></div>
        ${run.conflicts?.length ? `<div class="card"><h3>${esc(t('profile.conflicts'))}</h3><p class="small muted">${esc(t('profile.conflictsNote'))}</p>
          <ul class="small" style="padding-left:1rem;margin-top:.5rem">${run.conflicts.map((c) => `<li>${withRefs(c.ids.join(' ↔ '), org.id)}: ${esc(c.explanation)}</li>`).join('')}</ul></div>` : ''}
        <div class="card"><h3>${esc(t('run.limitations'))}</h3>
          ${run.limitations.length ? `<ul class="small" style="padding-left:1rem;margin-top:.5rem">${run.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : `<p class="small muted">${esc(t('run.noLimitations'))}</p>`}</div>
      </div>
      <div class="stack">
        <div class="card"><h2>${esc(t('profile.identity'))}</h2><dl class="kv">
          ${kv('new.name', esc(org.name))}${kv('new.website', link(org.website))}${kv('new.country', esc(org.country))}
          ${kv('new.sector', esc(org.sector))}${kv('new.orgType', esc(org.orgType))}${kv('new.externalRef', `<span class="mono">${esc(org.externalRef || '')}</span>`)}
          ${kv('run.started', esc(fmtDate(run.createdAt)))}${kv('run.status.completed', esc(fmtDate(run.completedAt)))}
          ${legacy ? '' : `${kv('ver.methodology', `<span class="mono small">${esc(run.methodologyVersion)}</span>`)}${kv('ver.taxonomy', `<span class="mono small">${esc(run.taxonomy?.version)}</span>`)}${kv('ver.previous', `<span class="mono small">${esc(run.previousRunId || '—')}</span>`)}${kv('ver.sealed', run.sealed ? esc(fmtDate(run.sealedAt)) : '—')}
          ${kv('id.legalName', esc(run.identity?.legalName || ''))}${kv('id.variants', esc((run.identity?.nameVariants || []).join(', ')))}`}</dl></div>
        <div class="card"><h2>${esc(t('map.title'))}</h2>
          ${capabilityMap.map((c) => `<div class="spread" style="padding:.45rem 0;border-bottom:1px dashed var(--line)">
            <a href="/org/${esc(org.id)}/map" data-link>${esc(c.code)} · ${esc(tl(c.label))}</a>
            <span class="badge st-${c.status}">${esc(t(`status.${c.status}`))}</span></div>`).join('')}
          ${legacy ? '' : `<p style="margin-top:.6rem"><a href="/org/${esc(org.id)}/report" data-link class="small">${esc(t('cov.title'))} →</a></p>`}</div>
      </div>
    </div>`;
}

function mapTab(el, { org, evidence, capabilityMap }) {
  const byId = Object.fromEntries(evidence.map((e) => [e.id, e]));
  const seg = (n, total, color) => (n ? `<i style="width:${(n / total) * 100}%;background:${color}"></i>` : '');
  el.innerHTML = `
    <div class="notice info" style="margin-bottom:1.2rem">${esc(t('map.note'))}</div>
    <div class="grid grid-2">${capabilityMap.map((c) => {
      const ind = c.indicatorIds.map((id) => byId[id]).filter(Boolean);
      const tot = c.counts.total || 1;
      return `<article class="cap">
        <div class="cap-head"><span class="cap-code">${esc(c.code)}</span><div style="flex:1"><h3>${esc(tl(c.label))}</h3>
          <div class="small muted">${c.counts.observed_fact} ${esc(t('type.observed_fact'))} · ${c.counts.organizational_claim} ${esc(t('type.organizational_claim'))} · ${c.counts.ai_inference} ${esc(t('type.ai_inference'))}</div></div></div>
        <div class="cap-status st-${c.status}">${esc(t(`status.${c.status}`))}</div>
        <div class="cap-body">
          <div class="bar" title="${esc(`${t('vs.verified')}: ${c.counts.verified} · ${t('vs.unverified')}: ${c.counts.unverified} · ${t('vs.rejected')}: ${c.counts.rejected}`)}">
            ${seg(c.counts.verified, tot, 'var(--ok)')}${seg(c.counts.unverified, tot, 'var(--ink-2)')}${seg(c.counts.rejected, tot, 'var(--bad)')}</div>
          <div class="small muted">${esc(t('vs.verified'))} ${c.counts.verified} · ${esc(t('vs.unverified'))} ${c.counts.unverified} · ${esc(t('vs.rejected'))} ${c.counts.rejected} · ${c.sourceIds.length} ${esc(t('profile.sources').toLowerCase())}</div>
          <h4 style="margin-top:.8rem">${esc(t('map.indicators'))}</h4>
          ${ind.length ? `<ul style="padding-left:1rem">${ind.slice(0, 6).map((e) => `<li>${esc(e.finding)} <span class="muted small">(${esc(t(`type.${e.evidenceType}`))}${e.publisher ? `, ${esc(e.publisher)}` : ''})</span></li>`).join('')}</ul>${ind.length > 6 ? `<p class="small muted">+${ind.length - 6}</p>` : ''}` : `<p class="muted small">${esc(t('status.not_publicly_observable'))}</p>`}
          <h4 style="margin-top:.8rem">${esc(t('map.gaps'))}</h4>
          ${c.gaps.length ? `<ul style="padding-left:1rem" class="small">${c.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : `<p class="muted small">${esc(t('map.none'))}</p>`}
          <h4 style="margin-top:.8rem">${esc(t('map.opportunities'))} ${aiBadge()}</h4>
          <p class="small muted">${esc(t('map.opportunitiesNote'))}</p>
          ${c.opportunities.items.length ? `<ul style="padding-left:1rem" class="small">${c.opportunities.items.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : `<p class="muted small">${esc(t('map.none'))}</p>`}
          <p style="margin-top:.8rem"><a href="/org/${esc(org.id)}/evidence?cat=${esc(c.id)}" data-link>${esc(t('map.viewEvidence'))} →</a></p>
        </div></article>`;
    }).join('')}</div>`;
}

function sourcesTab(el, { sources }) {
  el.innerHTML = `
    <div class="notice info" style="margin-bottom:1rem">${esc(t('src.note'))}</div>
    <div class="table-wrap"><table>
      <thead><tr><th>${esc(t('ev.source'))}</th><th>${esc(t('ev.publisher'))}</th><th>${esc(t('ev.reliability'))}</th><th>${esc(t('src.method'))}</th><th>${esc(t('ev.published'))}</th><th>${esc(t('ev.retrieved'))}</th><th>${esc(t('src.usedBy'))}</th></tr></thead>
      <tbody>${sources.map((s) => `<tr>
        <td style="max-width:420px">${link(s.url, s.title)}<div class="small muted" style="word-break:break-all">${esc(s.url)}</div></td>
        <td>${esc(s.publisher)}</td><td>${tierBadge(s.reliability)}</td><td class="small">${esc(t(`method.${s.method}`))}</td>
        <td class="small">${esc(s.publishedDate || '—')}</td><td class="small">${esc(fmtDate(s.retrievedAt))}</td><td>${s.usedBy.length}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

async function runsTab(el, { org, runs }, { user }) {
  el.innerHTML = `
    <h2>${esc(t('run.history'))}</h2>
    <div class="table-wrap" style="margin-bottom:2rem"><table>
      <thead><tr><th>ID</th><th>${esc(t('run.started'))}</th><th>${esc(t('ev.status'))}</th><th>${esc(t('ver.methodology'))}</th><th>${esc(t('profile.findings'))}</th><th>${esc(t('run.usage'))}</th><th></th></tr></thead>
      <tbody>${runs.map((r) => `<tr><td class="mono">${esc(r.id)}${r.annotation?.text ? `<div class="small muted" style="font-family:inherit">${esc(r.annotation.text)}</div>` : ''}</td><td class="small">${esc(fmtDate(r.createdAt))}<br><span class="muted">${esc(r.createdBy?.name)}</span></td>
        <td>${badge('b-tier', t(`run.status.${r.status}`))}</td><td class="small mono">${esc(r.methodologyVersion || t('legacy.short'))}${r.sealed ? ` · ${esc(t('ver.sealedShort'))}` : ''}${r.previousRunId ? `<br><span class="muted">← ${esc(r.previousRunId)}</span>` : ''}</td><td>${r.stats?.evidence ?? '—'}</td><td class="small">${r.usage ? `${r.usage.credits.toFixed(2)} ${esc(t('run.credits'))}` : '—'}</td>
        <td><a href="${r.status === 'running' ? `/org/${esc(org.id)}/run/${esc(r.id)}` : `/org/${esc(org.id)}?run=${esc(r.id)}`}" data-link>${esc(t('common.open'))}</a></td></tr>`).join('') || `<tr><td colspan="7" class="muted">${esc(t('org.noRun'))}</td></tr>`}</tbody>
    </table></div>
    <h2>${esc(t('audit.title'))}</h2><div id="audit"><p class="muted">${esc(t('common.loading'))}</p></div>`;
  const items = await api('auditList', { orgId: org.id });
  el.querySelector('#audit').innerHTML = auditTable(items);
}

// Unknown event codes fall back to the code itself.
const eventLabel = (e) => { const k = `auditev.${e}`; const s = t(k); return s === k ? e : s; };

export function auditTable(items) {
  return `<div class="table-wrap"><table>
    <thead><tr><th>${esc(t('audit.at'))}</th><th>${esc(t('audit.event'))}</th><th>${esc(t('audit.actor'))}</th><th>${esc(t('audit.details'))}</th></tr></thead>
    <tbody>${items.map((a) => `<tr><td class="small">${esc(fmtDate(a.at))}</td><td>${esc(eventLabel(a.event))}<div class="mono small muted">${esc(a.event)}</div></td>
      <td class="small">${esc(a.actor?.name || '—')}<br><span class="muted">${esc(a.actor ? t(`role.${a.actor.role}`) : '')}</span></td>
      <td class="mono small" style="max-width:420px;word-break:break-word">${esc(JSON.stringify(a.details))}</td></tr>`).join('')}</tbody>
  </table></div>`;
}
