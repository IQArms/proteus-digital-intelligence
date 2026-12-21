import { api } from '../api.js';
import { t } from '../i18n.js';
import { esc, toast, icon, badge } from '../ui.js';
import { auditTable } from './org.js';

const ROLES = ['admin', 'analyst', 'reviewer', 'org_rep'];

export default async function settingsView({ el, user, settings, reloadSettings }) {
  const admin = user.role === 'admin';
  const cats = settings.categories;
  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${esc(t('nav.admin'))}</div><h1>${esc(t('settings.title'))}</h1></div></div>
    ${admin ? '' : `<div class="notice" style="margin-bottom:1rem">${esc(t('settings.onlyAdmin'))}</div>`}
    <div class="grid grid-2 fade-in" style="align-items:start">
      <div class="stack">
        ${admin ? `<div class="card"><h2>${esc(t('settings.users'))}</h2>
          <form id="uf" class="grid grid-2" style="align-items:end">
            <div class="field"><label for="un">${esc(t('settings.userName'))}</label><input id="un" name="name" required maxlength="120"></div>
            <div class="field"><label for="ur">${esc(t('settings.role'))}</label><select id="ur" name="role">${ROLES.map((r) => `<option value="${r}">${esc(t(`role.${r}`))}</option>`).join('')}</select></div>
            <div class="field" style="grid-column:span 2"><label for="uo">${esc(t('settings.orgIds'))}</label><input id="uo" name="orgIds" placeholder="org_…"></div>
            <div><button class="btn" type="submit">${icon('plus')}${esc(t('settings.addUser'))}</button></div>
          </form>
          <div id="tok"></div>
          <div id="users" style="margin-top:1rem"></div></div>` : ''}
        <div class="card"><h2>${esc(t('settings.categories'))}</h2><p class="small muted">${esc(t('settings.categoriesNote'))}</p>
          <div id="cats">${cats.map((c, i) => `
            <fieldset style="border:0;border-top:1px dashed var(--line);padding:.8rem 0" data-i="${i}">
              <legend class="sr-only">${esc(c.label.en)}</legend>
              <div class="spread"><strong><span style="color:var(--signal)">${esc(c.code)}</span> ${esc(c.label.en)} / ${esc(c.label.hu)}</strong>
                <label style="display:flex;gap:.4rem;align-items:center;margin:0"><input type="checkbox" data-k="enabled" ${c.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'} style="width:auto"> ${esc(t('settings.enabled'))}</label></div>
              <label class="small" style="margin-top:.4rem">${esc(t('settings.focus'))}</label>
              <textarea data-k="focus" ${admin ? '' : 'disabled'} style="min-height:64px">${esc(c.focus)}</textarea>
            </fieldset>`).join('')}</div></div>
      </div>
      <div class="stack">
        <div class="card"><h2>${esc(t('settings.research'))}</h2>
          <div class="field"><label for="dm">${esc(t('settings.discoveryModel'))}</label><input id="dm" value="${esc(settings.research.discoveryModel)}" ${admin ? '' : 'disabled'}></div>
          <div class="field"><label for="am">${esc(t('settings.analysisModel'))}</label><input id="am" value="${esc(settings.research.analysisModel)}" ${admin ? '' : 'disabled'}></div>
          <div class="field"><label for="vm">${esc(t('settings.validationModel'))}</label><input id="vm" value="${esc(settings.research.validationModel)}" ${admin ? '' : 'disabled'}></div>
          <div class="field"><label for="ym">${esc(t('settings.synthesisModel'))}</label><input id="ym" value="${esc(settings.research.synthesisModel)}" ${admin ? '' : 'disabled'}></div>
          <div class="grid grid-2">
            <div class="field"><label for="pp">${esc(t('settings.pagesPerCategory'))}</label><input id="pp" type="number" min="1" max="10" value="${settings.research.pagesPerCategory}" ${admin ? '' : 'disabled'}></div>
            <div class="field"><label for="mc">${esc(t('settings.maxCredits'))}</label><input id="mc" type="number" min="1" max="100" step="0.5" value="${settings.research.maxCreditsPerRun}" ${admin ? '' : 'disabled'}></div>
          </div>
          <label style="display:flex;gap:.4rem;align-items:center"><input type="checkbox" id="sv" style="width:auto" ${settings.research.semanticValidation !== false ? 'checked' : ''} ${admin ? '' : 'disabled'}> ${esc(t('settings.semanticValidation'))}</label>
          <div class="grid grid-2">
            <div class="field"><label for="mp">${esc(t('settings.maxPages'))}</label><input id="mp" type="number" min="1" max="10" value="${settings.research.maxSitePages}" ${admin ? '' : 'disabled'}></div>
            <div class="field"><label for="oy">${esc(t('settings.outdated'))}</label><input id="oy" type="number" min="1" max="10" value="${settings.research.outdatedAfterYears}" ${admin ? '' : 'disabled'}></div>
          </div>
          ${admin ? `<button class="btn" id="save">${esc(t('settings.save'))}</button>` : ''}
        </div>
        <div class="card"><div class="spread"><h2>${esc(t('settings.internal'))}</h2>${badge('b-tier', 'OFF')}</div><p class="small">${esc(t('settings.internalText'))}</p>
          <p class="small muted" style="margin-top:.4rem">${settings.internalAssessment.connectors.map(esc).join(' · ')}</p></div>
        <div class="card"><h2>${esc(t('settings.integration'))}</h2><p class="small">${esc(t('settings.integrationText'))}</p>
          <textarea id="fm" class="mono" style="min-height:120px;margin-top:.5rem" ${admin ? '' : 'disabled'}>${esc(JSON.stringify(settings.integration.fieldMapping, null, 2))}</textarea></div>
        <div class="card"><div class="spread"><h2>${esc(t('settings.scoring'))}</h2>${badge('b-tier', 'OFF')}</div><p class="small">${esc(t('settings.scoringText'))}</p></div>
      </div>
    </div>
    ${admin ? `<h2 style="margin-top:2rem">${esc(t('settings.systemAudit'))}</h2><div id="audit"></div>` : ''}`;

  if (!admin) return;

  const drawUsers = async () => {
    const users = await api('usersList');
    el.querySelector('#users').innerHTML = users.length ? `<table><tbody>${users.map((u) => `<tr>
      <td><strong>${esc(u.name)}</strong><div class="mono muted">${esc(u.id)}</div></td><td>${esc(t(`role.${u.role}`))}${u.orgIds?.length ? `<div class="mono small muted">${u.orgIds.map(esc).join(', ')}</div>` : ''}</td>
      <td>${u.disabled ? badge('b-rejected', t('settings.disabled')) : ''}</td>
      <td><button class="btn ghost sm" data-u="${esc(u.id)}" data-d="${u.disabled ? 'false' : 'true'}">${esc(t(u.disabled ? 'settings.enable' : 'settings.disable'))}</button></td></tr>`).join('')}</tbody></table>` : '';
  };
  el.querySelector('#users').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-u]');
    if (!b) return;
    try { await api('userDisable', { id: b.dataset.u, disabled: b.dataset.d === 'true' }); drawUsers(); } catch (err) { toast(err.message, true); }
  });
  el.querySelector('#uf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('userCreate', { name: fd.name, role: fd.role, orgIds: fd.orgIds.split(',').map((s) => s.trim()).filter(Boolean) });
      el.querySelector('#tok').innerHTML = `<div class="notice ok" style="margin-top:.6rem"><p class="small">${esc(t('settings.tokenOnce'))}</p><code style="display:block;margin-top:.4rem;word-break:break-all;user-select:all">${esc(r.token)}</code></div>`;
      e.target.reset();
      drawUsers();
    } catch (err) { toast(err.message, true); }
  });

  el.querySelector('#save').addEventListener('click', async () => {
    let fieldMapping;
    try { fieldMapping = JSON.parse(el.querySelector('#fm').value); } catch { toast('Field mapping: invalid JSON', true); return; }
    const categories = cats.map((c, i) => {
      const fs = el.querySelector(`fieldset[data-i="${i}"]`);
      return { ...c, enabled: fs.querySelector('[data-k="enabled"]').checked, focus: fs.querySelector('[data-k="focus"]').value };
    });
    try {
      await api('settingsSave', {
        categories,
        research: {
          discoveryModel: el.querySelector('#dm').value.trim(), analysisModel: el.querySelector('#am').value.trim(),
          validationModel: el.querySelector('#vm').value.trim(), synthesisModel: el.querySelector('#ym').value.trim(),
          pagesPerCategory: Math.min(10, Math.max(1, +el.querySelector('#pp').value || 5)),
          maxCreditsPerRun: Math.min(100, Math.max(1, +el.querySelector('#mc').value || 14)),
          semanticValidation: el.querySelector('#sv').checked,
          maxSitePages: Math.min(10, Math.max(1, +el.querySelector('#mp').value || 6)),
          outdatedAfterYears: Math.min(10, Math.max(1, +el.querySelector('#oy').value || 3)),
        },
        integration: { fieldMapping },
      });
      await reloadSettings();
      toast(t('settings.saved'));
    } catch (err) { toast(err.message, true); }
  });

  drawUsers();
  api('auditList', {}).then((items) => { el.querySelector('#audit').innerHTML = auditTable(items); }).catch(() => {});
}
