// Translation-ready architecture: one dictionary module per language under ./locales/.
// To add a language, create locales/<code>.js with the same keys and list it in LANGS.
import en from './locales/en.js';
import hu from './locales/hu.js';

export const LANGS = { hu, en };
let lang = localStorage.getItem('proteus.lang') || (navigator.language?.startsWith('hu') ? 'hu' : 'en');

export const getLang = () => lang;
export function setLang(l) {
  lang = LANGS[l] ? l : 'en';
  localStorage.setItem('proteus.lang', lang);
  document.documentElement.lang = lang;
}
document.documentElement.lang = lang;

export function t(key, vars) {
  let s = LANGS[lang][key] ?? LANGS.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
  return s;
}

// Bilingual labels stored in data, e.g. category labels { en, hu }.
export const tl = (obj) => (obj && (obj[lang] || obj.en)) || '';

export const fmtDate = (iso, withTime = true) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(lang === 'hu' ? 'hu-HU' : 'en-GB', withTime
    ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: 'numeric' });
};
