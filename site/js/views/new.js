import { api } from '../api.js';
import { t, getLang } from '../i18n.js';
import { esc, icon, toast } from '../ui.js';

export default async function newView({ el, user, navigate }) {
  if (!['admin', 'analyst'].includes(user.role)) {
    el.innerHTML = `<div class="notice">${esc(t('settings.onlyAdmin'))}</div>`;
    return;
  }
  const opt = `<span class="muted small">(${esc(t('new.optional'))})</span>`;
  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${esc(t('nav.workspace'))}</div><h1>${esc(t('new.title'))}</h1></div></div>
    <div class="grid grid-2 fade-in u-items-start">
      <form id="f" class="card" novalidate>
        <div class="field"><label for="name">${esc(t('new.name'))} *</label><input id="name" name="name" required maxlength="200"></div>
        <div class="field"><label for="website">${esc(t('new.website'))} *</label><input id="website" name="website" required placeholder="https://www.example.hu" inputmode="url"></div>
        <div class="grid grid-2">
          <div class="field"><label for="country">${esc(t('new.country'))} ${opt}</label><input id="country" name="country" maxlength="80"></div>
          <div class="field"><label for="sector">${esc(t('new.sector'))} ${opt}</label><input id="sector" name="sector" maxlength="120"></div>
        </div>
        <div class="grid grid-2">
          <div class="field"><label for="orgType">${esc(t('new.orgType'))} ${opt}</label><input id="orgType" name="orgType" maxlength="120"></div>
          <div class="field"><label for="lang">${esc(t('new.language'))}</label>
            <select id="lang" name="lang"><option value="hu"${getLang() === 'hu' ? ' selected' : ''}>Magyar</option><option value="en"${getLang() === 'en' ? ' selected' : ''}>English</option></select></div>
        </div>
        <div class="field"><label for="externalRef">${esc(t('new.externalRef'))} ${opt}</label><input id="externalRef" name="externalRef" maxlength="120">
          <div class="hint">${esc(t('new.externalRefHint'))}</div></div>
        <button class="btn" type="submit">${icon('play')}${esc(t('new.submit'))}</button>
      </form>
      <div class="stack">
        <div class="notice info">${esc(t('new.lead'))}</div>
        <div class="notice">${esc(t('new.cost'))}</div>
      </div>
    </div>`;
  el.querySelector('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!f.reportValidity()) return;
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(f));
      const org = await api('orgCreate', data);
      if (org.existing) { toast(t('new.existing')); navigate(`/org/${org.id}`); return; }
      const job = await api('jobCreate', {
        orgId: org.id,
        lang: data.lang,
        idempotencyKey: crypto.randomUUID(),
      });
      navigate(`/org/${org.id}/run/${job.researchRunId}`);
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });
}
