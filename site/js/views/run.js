import { api } from '../api.js';
import { t, tl, fmtDate } from '../i18n.js';
import { esc, icon, toast } from '../ui.js';

export default async function runView({ el, params, user, settings }) {
  const { orgId, runId } = params;
  const canRun = ['admin', 'analyst'].includes(user.role);
  let alive = true;
  let driving = false;
  const [{ org }, first] = await Promise.all([api('orgGet', { orgId, runId }), api('runGet', { orgId, runId })]);
  let run = first;

  const stepLabel = (s) => {
    if (s.type === 'site') return t('run.step.site');
    if (s.type === 'consolidate') return t('run.step.consolidate');
    const c = (run.taxonomy?.categories || settings.categories).find((x) => x.id === s.categoryId);
    const label = c ? `${c.code} · ${tl(c.label)}` : s.categoryId;
    return s.type === 'discovery' || s.type === 'analysis' ? `${label} — ${t(`run.step.${s.type}`)}` : label;
  };

  // Search attempts (methodology 1.2): shown only when a retry happened, e.g. "1: timeout (75 s) · 2: OK (12 s)".
  const attemptsLine = (a) => (a?.length > 1 ? `<div class="small muted">${esc(t('run.attempts'))}: ${a.map((x) => `${x.n}. ${esc(t(`run.attempt.${x.outcome}`))} (${Math.round(x.durationMs / 1000)} s)`).join(' · ')}</div>` : '');

  const draw = () => {
    const done = run.steps.filter((s) => ['done', 'failed', 'skipped'].includes(s.status)).length;
    const pct = Math.round((done / run.steps.length) * 100);
    el.innerHTML = `
      <div class="page-head">
        <div><div class="eyebrow">${esc(t('run.title'))} · <span class="mono">${esc(run.id)}</span></div><h1>${esc(org.name)}</h1>
          <div class="muted small">${esc(org.website)} · ${esc(t('run.started'))} ${esc(fmtDate(run.createdAt))} ${esc(t('run.by'))} ${esc(run.createdBy?.name)}</div></div>
        <div class="row">
          <span class="badge ${run.status === 'running' ? 'b-flag' : run.status === 'completed' ? 'b-verified' : 'b-organizational_claim'}">${esc(t(`run.status.${run.status}`))}</span>
          ${run.status !== 'running' ? `<a class="btn" href="/org/${esc(orgId)}?run=${esc(run.id)}" data-link>${esc(t('run.open'))}</a>` : ''}
        </div>
      </div>
      <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
      <div class="grid grid-3" style="margin-top:1.4rem;align-items:start">
        <div class="card" style="grid-column:span 2">
          ${run.status === 'running' ? `<div class="notice info" style="margin-bottom:.8rem">${esc(t('run.keepOpen'))}</div>` : ''}
          ${run.sealed ? `<div class="notice info" style="margin-bottom:.8rem">${esc(t(run.steps.some((s) => s.status === 'failed') ? 'run.sealedFailed' : 'run.sealedInfo'))}</div>` : ''}
          <ol class="steps">${run.steps.map((s) => `
            <li><span class="dot ${s.status}" aria-hidden="true"></span>
              <div><strong>${esc(stepLabel(s))}</strong>
                ${s.error ? `<div class="small" style="color:var(--bad)">${esc(s.error)}</div>` : ''}
                ${attemptsLine(s.searchAttempts)}
                ${s.queries?.length ? `<details class="small"><summary class="muted">${esc(t('run.queries'))} (${s.queries.length})</summary><ul style="padding-left:1rem">${s.queries.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></details>` : ''}
                ${s.stats ? `<div class="small muted">+${s.stats.newEvidence ?? 0} ${esc(t('profile.findings').toLowerCase())} · +${s.stats.newSources ?? 0} ${esc(t('profile.sources').toLowerCase())}${s.stats.merged ? ` · −${s.stats.merged} dup.` : ''}${s.stats.newHypotheses ? ` · +${s.stats.newHypotheses} ${esc(t('hyp.short'))}` : ''}${s.stats.linksReturned != null ? ` · ${s.stats.linksReturned} ${esc(t('cov.links').toLowerCase())}, ${s.stats.retrieved ?? 0} ${esc(t('cov.retrieved').toLowerCase())}` : ''}${s.stats.excluded ? ` · ${s.stats.excluded} ${esc(t('cov.excludedShort'))}` : ''}${s.stats.quarantined != null ? ` · ${s.stats.admitted} ${esc(t('adm.evidence').toLowerCase())}, ${s.stats.quarantined} ${esc(t('adm.quarantined').toLowerCase())}` : ''}${s.stats.skipped ? ` · ${esc(t(`run.skip.${s.stats.skipped}`))}` : ''}</div>` : ''}
              </div>
              <div class="row">
                <span class="small muted">${esc(t(`run.step.${s.status}`))}</span>
                ${s.status === 'failed' && canRun && !run.sealed ? `<button class="btn ghost sm" data-retry="${esc(s.id)}">${icon('refresh')}${esc(t('run.retry'))}</button>` : ''}
              </div></li>`).join('')}
          </ol>
        </div>
        <div class="stack">
          <div class="card"><h3>${esc(t('run.usage'))}</h3>
            <p style="font:600 1.6rem var(--serif)">${run.usage.credits.toFixed(2)} <span class="small muted">${esc(t('run.credits'))}${run.config?.maxCreditsPerRun ? ` / ${esc(t('run.limit'))} ${run.config.maxCreditsPerRun}` : ''}</span></p>
            <p class="small muted">${(run.usage.promptTokens + run.usage.outputTokens).toLocaleString()} tokens. ${esc(run.usage.note)}</p></div>
          <div class="card"><h3>${esc(t('run.limitations'))}</h3>
            ${run.limitations.length ? `<ul class="small" style="padding-left:1rem;margin-top:.5rem">${run.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : `<p class="small muted">${esc(t('run.noLimitations'))}</p>`}</div>
          ${run.status === 'running' && canRun && !driving ? `<button class="btn" id="resume">${icon('play')}${esc(t('run.resume'))}</button>` : ''}
        </div>
      </div>`;
    el.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { run = await api('runRetryStep', { orgId, runId, stepId: b.dataset.retry }); draw(); drive(); } catch (e) { toast(e.message, true); b.disabled = false; }
    }));
    el.querySelector('#resume')?.addEventListener('click', drive);
  };

  // The browser drives the run one step per request; each step is saved server-side.
  async function drive() {
    if (driving || !canRun) return;
    driving = true;
    draw();
    try {
      while (alive && run.status === 'running') {
        const before = JSON.stringify(run.steps.map((s) => s.status));
        run = await api('runStep', { orgId, runId });
        if (!alive) return;
        draw();
        // Another tab may be executing the current step; wait instead of hammering the API.
        if (JSON.stringify(run.steps.map((s) => s.status)) === before) await new Promise((r) => setTimeout(r, 4000));
      }
    } catch (e) {
      if (alive) toast(e.message, true);
    } finally {
      driving = false;
      if (alive) draw();
    }
  }

  draw();
  let timer;
  if (run.status === 'running') {
    if (canRun) drive();
    else timer = setInterval(async () => { run = await api('runGet', { orgId, runId }); if (alive) draw(); if (run.status !== 'running') clearInterval(timer); }, 5000);
  }
  return () => { alive = false; clearInterval(timer); };
}
