import { api } from '../api.js';
import { t, fmtDate } from '../i18n.js';
import { esc, icon } from '../ui.js';

export default async function registryView({ el, user, navigate }) {
  const orgs = await api('orgList');
  const canCreate = ['admin', 'analyst'].includes(user.role);
  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${esc(t('nav.workspace'))}</div><h1>${esc(t('registry.title'))}</h1></div>
      <div class="row">
        <input id="q" type="search" placeholder="${esc(t('registry.search'))}" aria-label="${esc(t('registry.search'))}" style="width:240px">
        ${canCreate ? `<a class="btn" href="/new" data-link>${icon('plus')}${esc(t('nav.new'))}</a>` : ''}
      </div>
    </div>
    <div id="list"></div>`;
  const list = el.querySelector('#list');
  const draw = (q = '') => {
    const rows = orgs.filter((o) => `${o.name} ${o.website} ${o.sector || ''} ${o.country || ''}`.toLowerCase().includes(q.toLowerCase()));
    if (!rows.length) { list.innerHTML = `<div class="card empty">${esc(t('registry.empty'))}</div>`; return; }
    list.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>${esc(t('registry.name'))}</th><th>${esc(t('registry.website'))}</th><th>${esc(t('registry.country'))}</th><th>${esc(t('registry.sector'))}</th><th>${esc(t('registry.lastRun'))}</th></tr></thead>
      <tbody>${rows.map((o) => `<tr class="clickable" data-id="${esc(o.id)}" tabindex="0">
        <td><strong>${esc(o.name)}</strong><div class="mono muted">${esc(o.id)}</div></td>
        <td class="small">${esc(o.website)}</td><td>${esc(o.country || '—')}</td><td>${esc(o.sector || '—')}</td>
        <td class="small">${o.lastRunAt ? esc(fmtDate(o.lastRunAt)) : `<span class="muted">${esc(t('registry.never'))}</span>`}</td></tr>`).join('')}</tbody>
    </table></div>`;
    list.querySelectorAll('tr[data-id]').forEach((tr) => {
      const go = () => navigate(`/org/${tr.dataset.id}`);
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
  };
  draw();
  el.querySelector('#q').addEventListener('input', (e) => draw(e.target.value));
}
