import { api, exchangeSsoFromUrl, getToken, setToken } from './api.js';
import { t, getLang, setLang } from './i18n.js';
import { esc, icon, toast } from './ui.js';
import registryView from './views/registry.js';
import newView from './views/new.js';
import runView from './views/run.js';
import orgView from './views/org.js';
import settingsView from './views/settings.js';

const app = document.getElementById('app');
const state = { user: null, settings: null };
let cleanup = null;

const ROUTES = [
  [/^\/$/, registryView, []],
  [/^\/new$/, newView, []],
  [/^\/settings$/, settingsView, []],
  [/^\/org\/([\w-]+)\/run\/([\w-]+)$/, runView, ['orgId', 'runId']],
  [/^\/org\/([\w-]+)(?:\/(map|evidence|hypotheses|sources|review|report|runs))?$/, orgView, ['orgId', 'tab']],
];

export function navigate(path, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({}, '', path);
  render();
}

function loginScreen() {
  app.innerHTML = `
    <div class="login">
      <section class="login-art">
        <div class="brand"><b>PROTEUS <span>2035</span></b><small>${esc(t('app.pillar'))}</small></div>
        <div><h1>${t('login.title')}</h1><p class="u-maxw-46ch u-mt-1 u-text-lead">${esc(t('login.lead'))}</p></div>
        <div class="lang u-maxw-120">${langButtons()}</div>
      </section>
      <section class="login-form">
        <form id="login" class="card" novalidate>
          <h2>${esc(t('login.submit'))}</h2>
          <div class="field">
            <label for="tok">${esc(t('login.token'))}</label>
            <input id="tok" type="password" autocomplete="current-password" required>
            <div class="hint">${esc(t('login.tokenHint'))}</div>
          </div>
          <button class="btn" type="submit">${esc(t('login.submit'))}</button>
          <p id="lerr" class="small u-text-bad u-mt-08" role="alert"></p>
        </form>
      </section>
    </div>`;
  bindLang();
  app.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    setToken(app.querySelector('#tok').value.trim());
    try { await boot(); } catch { setToken(null); app.querySelector('#lerr').textContent = t('login.invalid'); }
  });
}

const langButtons = () => ['hu', 'en'].map((l) => `<button type="button" data-lang="${l}" aria-pressed="${getLang() === l}">${l.toUpperCase()}</button>`).join('');
function bindLang() {
  app.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
    setLang(b.dataset.lang);
    state.user ? render() : loginScreen();
  }));
}

function shell() {
  const path = location.pathname;
  const navLink = (href, key, ic, active) => `<a href="${href}" data-link class="${active ? 'active' : ''}">${icon(ic)}<span>${esc(t(key))}</span></a>`;
  const localAiConsole = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? `<a href="http://127.0.0.1:8090/" target="_blank" rel="noopener" class="local-ai-link">${icon('sparkles')}<span>${esc(t('nav.aiConsole'))}</span></a>`
    : '';
  app.innerHTML = `
    <div class="shell">
      <aside class="side" id="side">
        <div class="brand"><b>PROTEUS <span>2035</span></b><small>${esc(t('app.pillar'))}</small></div>
        <nav class="nav" aria-label="Main">
          <div class="nav-label">${esc(t('nav.workspace'))}</div>
          ${navLink('/', 'nav.registry', 'registry', path === '/' || path.startsWith('/org/'))}
          ${navLink('/new', 'nav.new', 'plus', path === '/new')}
          ${localAiConsole}
          <div class="nav-label">${esc(t('nav.admin'))}</div>
          ${navLink('/settings', 'nav.settings', 'settings', path === '/settings')}
        </nav>
        <div class="side-foot">
          <div><strong class="u-text-white">${esc(state.user.name)}</strong><br>${esc(t(`role.${state.user.role}`))}</div>
          <div class="lang">${langButtons()}</div>
          <a class="u-text-side u-flex u-gap-04 u-items-center" href="#" id="signout">${icon('logout')}${esc(t('nav.signout'))}</a>
        </div>
      </aside>
      <main class="main" id="main" tabindex="-1">
        <button class="btn ghost sm menu-btn" id="menu">${icon('menu')} ${esc(t('nav.menu'))}</button>
        <div id="view"></div>
      </main>
    </div>`;
  bindLang();
  app.querySelector('#signout').addEventListener('click', (e) => { e.preventDefault(); setToken(null); state.user = null; loginScreen(); });
  app.querySelector('#menu').addEventListener('click', () => app.querySelector('#side').classList.toggle('open'));
  return app.querySelector('#view');
}

async function render() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  if (!state.user) return loginScreen();
  const view = shell();
  const path = location.pathname.replace(/\/+$/, '') || '/';
  for (const [re, mod, names] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, m[i + 1]]));
    view.innerHTML = `<p class="muted">${esc(t('common.loading'))}</p>`;
    try {
      cleanup = await mod({ el: view, params, query: new URLSearchParams(location.search), user: state.user, settings: state.settings, navigate, reloadSettings });
    } catch (e) {
      view.innerHTML = `<div class="notice">${esc(t('common.error'))}: ${esc(e.message)}</div>`;
    }
    return;
  }
  navigate('/', true);
}

async function reloadSettings() {
  state.settings = await api('settingsGet');
  return state.settings;
}

async function boot() {
  const me = await api('me');
  state.user = me.user;
  await reloadSettings();
  render();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', render);
window.addEventListener('proteus:unauthorized', () => { if (state.user) { setToken(null); state.user = null; loginScreen(); toast(t('login.invalid'), true); } });

if (getToken()) boot().catch(() => { setToken(null); loginScreen(); });
else if (new URLSearchParams(location.search).has('sso')) exchangeSsoFromUrl().then(() => boot()).catch((e) => { app.innerHTML = `<div class="login"><section class="card"><h2>SSO bejelentkezés sikertelen</h2><p>${esc(e.message)}</p></section></div>`; });
else loginScreen();
