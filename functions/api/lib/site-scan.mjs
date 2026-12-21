// Passive observation of the organization's official website.
// Reads only publicly served pages (as any browser would), honours robots.txt, fetches a small
// number of pages sequentially with a delay, and never probes ports, paths or credentials.
// Sign-in interfaces are recorded as existing (from the link on a public page); they are never opened.
// Every observation carries a verbatim excerpt taken from the retrieved HTML (title, link, code).
import { fetchText, retrievePage, robotsCache, USER_AGENT } from './fetcher.mjs';
import { registrableDomain, extractLinks, hostOf, LOGIN_TEXT_RE, isLoginUrl, metaContent } from './urls.mjs';

export { registrableDomain, fetchText, USER_AGENT };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function excerptAround(text, index, len = 220) {
  const start = Math.max(0, index - 60);
  return text.slice(start, start + len).replace(/\s+/g, ' ').trim();
}

// Passive technology/service fingerprints visible in public HTML or response headers.
const FINGERPRINTS = [
  { name: 'WordPress', cat: 'technology', kind: 'CMS', re: /wp-content\/|<meta[^>]+generator[^>]+WordPress/i },
  { name: 'Drupal', cat: 'technology', kind: 'CMS', re: /Drupal\.settings|<meta[^>]+generator[^>]+Drupal|\/sites\/default\/files\//i },
  { name: 'Joomla', cat: 'technology', kind: 'CMS', re: /<meta[^>]+generator[^>]+Joomla/i },
  { name: 'TYPO3', cat: 'technology', kind: 'CMS', re: /<meta[^>]+generator[^>]+TYPO3|typo3conf\//i },
  { name: 'Liferay', cat: 'technology', kind: 'portal platform', re: /Liferay\.|\/o\/frontend-js/i },
  { name: 'Microsoft SharePoint', cat: 'technology', kind: 'portal platform', re: /_layouts\/15\/|MicrosoftSharePointTeamServices/i, header: 'microsoftsharepointteamservices' },
  { name: 'Sitecore', cat: 'technology', kind: 'CMS', re: /\/sitecore\/|sc_itemid/i },
  { name: 'Adobe Experience Manager', cat: 'technology', kind: 'CMS', re: /\/etc\.clientlibs\/|\/content\/dam\//i },
  { name: 'Webflow', cat: 'technology', kind: 'website builder', re: /data-wf-site|assets\.website-files\.com|webflow\.js/i },
  { name: 'Framer', cat: 'technology', kind: 'website builder', re: /framerusercontent\.com|data-framer-/i },
  { name: 'Wix', cat: 'technology', kind: 'website builder', re: /static\.wixstatic\.com|wix-bolt/i },
  { name: 'Next.js', cat: 'technology', kind: 'web framework', re: /__NEXT_DATA__|\/_next\/static\//i },
  { name: 'Nuxt', cat: 'technology', kind: 'web framework', re: /__NUXT__|\/_nuxt\//i },
  { name: 'Angular', cat: 'technology', kind: 'web framework', re: /ng-version=/i },
  { name: 'React', cat: 'technology', kind: 'web framework', re: /data-reactroot|react-dom(\.production)?\.min\.js/i },
  { name: 'Vue.js', cat: 'technology', kind: 'web framework', re: /data-v-[0-9a-f]{8}|vue(\.runtime)?(\.global)?(\.prod)?\.js/i },
  { name: 'Shopify', cat: 'technology', kind: 'e-commerce platform', re: /cdn\.shopify\.com/i },
  { name: 'WooCommerce', cat: 'technology', kind: 'e-commerce platform', re: /woocommerce/i },
  { name: 'Magento / Adobe Commerce', cat: 'technology', kind: 'e-commerce platform', re: /Magento_|mage\/cookies/i },
  { name: 'Cloudflare', cat: 'technology', kind: 'public cloud / CDN service', header: 'cf-ray' },
  { name: 'Amazon CloudFront', cat: 'technology', kind: 'public cloud / CDN service', header: 'x-amz-cf-id' },
  { name: 'Vercel', cat: 'technology', kind: 'hosting platform', header: 'x-vercel-id' },
  { name: 'Netlify', cat: 'technology', kind: 'hosting platform', header: 'x-nf-request-id' },
  { name: 'Microsoft Azure Front Door', cat: 'technology', kind: 'public cloud / CDN service', header: 'x-azure-ref' },
  { name: 'Google Tag Manager', cat: 'technology', kind: 'analytics / tag management', re: /googletagmanager\.com\/gtm\.js/i },
  { name: 'Google Analytics', cat: 'technology', kind: 'web analytics', re: /google-analytics\.com|gtag\(\s*['"]config['"]/i },
  { name: 'Matomo', cat: 'technology', kind: 'web analytics', re: /matomo\.js|piwik\.js/i },
  { name: 'Cookiebot', cat: 'data_governance', kind: 'cookie consent management', re: /consent\.cookiebot\.com/i },
  { name: 'OneTrust', cat: 'data_governance', kind: 'cookie consent management', re: /cdn\.cookielaw\.org|onetrust/i },
  { name: 'Intercom', cat: 'services_automation', kind: 'customer chat widget', re: /widget\.intercom\.io/i },
  { name: 'Zendesk', cat: 'services_automation', kind: 'customer service platform', re: /static\.zdassets\.com|zendesk/i },
  { name: 'Tawk.to', cat: 'services_automation', kind: 'customer chat widget', re: /embed\.tawk\.to/i },
  { name: 'LiveChat', cat: 'services_automation', kind: 'customer chat widget', re: /cdn\.livechatinc\.com/i },
  { name: 'HubSpot', cat: 'technology', kind: 'CRM / marketing platform', re: /js\.hs-scripts\.com|hs-analytics/i },
  { name: 'Salesforce', cat: 'technology', kind: 'CRM platform', re: /force\.com|salesforceliveagent|embeddedservice/i },
  { name: 'Microsoft Dynamics 365', cat: 'technology', kind: 'CRM platform', re: /dynamics\.com|mktdplp102cdn/i },
  { name: 'Botpress / Voiceflow / Dialogflow chatbot', cat: 'ai', kind: 'chatbot technology (deployment observable on website)', re: /botpress|voiceflow|dialogflow|df-messenger/i },
];

// Login pages are deliberately NOT page hints: they are recorded from the link only.
const PAGE_HINTS = [
  { type: 'privacy', re: /privacy|adatv[eé]delem|adatkezel|gdpr|data-protection/i },
  { type: 'accessibility', re: /accessib|akad[aá]lymentes/i },
  { type: 'careers', re: /\bcareers?\b|karrier|\b[aá]ll[aá]s|\bjobs\b|munkat[aá]rs|join-us|join us|we.re hiring/i },
  { type: 'eservices', re: /e-?[üu]gyint[eé]z|[üu]gyf[eé]lkapu|online szolg|e-?services/i },
];

export async function scanOfficialSite(websiteUrl, { maxPages = 6, limitations }) {
  const findings = [];
  const pages = [];
  const base = new URL(websiteUrl);
  const domain = registrableDomain(base.hostname);
  const allowed = robotsCache();

  const visit = async (url, pageType) => {
    const { retrieval, page } = await retrievePage(url, { allowed, timeoutMs: 9000 });
    if (!page) {
      limitations.push(`${url}: ${retrieval.status}${retrieval.httpStatus ? ` (HTTP ${retrieval.httpStatus})` : ''}; not retrieved.`);
      return null;
    }
    page.pageType = pageType;
    page.retrieval = retrieval;
    page.links = extractLinks(page.html, page.url);
    pages.push(page);
    return page;
  };

  const home = await visit(base.href, 'homepage');
  if (!home) return { findings, pages, domain, home: null };

  const add = (category, finding, page, quote, extra = {}) =>
    findings.push({ category, finding, sourceUrl: page.url, quote, quoteIn: extra.quoteIn || 'html', aiInterpretation: extra.note || null, method: 'site_observation' });

  const title = home.title;
  if (title && home.html.includes('<title')) {
    add('digital_presence', `The official website is publicly reachable at ${home.url} (page title: "${title}").`, home, title, { quoteIn: 'title' });
  }
  const desc = metaContent(home.html, 'description');
  if (desc && desc.length > 30) add('digital_presence', `The official website describes the organization as follows: "${desc.slice(0, 240)}"`, home, desc.slice(0, 300), { quoteIn: 'meta', note: 'Self-description published in the website metadata.' });

  // Technology fingerprints (homepage only; passive)
  for (const fp of FINGERPRINTS) {
    const hdr = fp.header && Object.keys(home.headers).find((h) => h === fp.header);
    const m = fp.re ? home.html.match(fp.re) : null;
    if (!hdr && !m) continue;
    const quote = hdr ? `${hdr}: ${String(home.headers[hdr]).slice(0, 60)}` : excerptAround(home.html, m.index, 160);
    add(fp.cat, `The public website shows ${fp.name} (${fp.kind}).`, home, quote, {
      quoteIn: hdr ? 'header' : 'html',
      note: 'Detected from publicly served website code or headers. Indicates use on the public website only; does not describe internal systems.',
    });
  }

  const hostLinks = new Map();
  const appLinks = new Map();
  const social = new Map();
  const logins = new Map();
  for (const l of home.links) {
    const h = hostOf(l.url);
    if (h !== base.hostname && registrableDomain(h) === domain && !hostLinks.has(h)) hostLinks.set(h, l);
    if (/apps\.apple\.com|play\.google\.com/.test(h)) appLinks.set(l.url, l);
    const s = h.match(/(^|\.)(linkedin|facebook|youtube|instagram|tiktok|x|twitter|github)\.com$/)?.[2];
    if (s && !social.has(s)) social.set(s, l);
    if ((isLoginUrl(l.url) || LOGIN_TEXT_RE.test(l.text)) && registrableDomain(h) === domain && !logins.has(h)) logins.set(h, l);
  }
  for (const [h, l] of [...hostLinks].slice(0, 6)) {
    if (logins.has(h)) continue;
    add('digital_presence', `The official website links to the subdomain ${h}${l.text ? ` ("${l.text}")` : ''}.`, home, l.raw, { note: 'Existence of a linked subdomain; its content was not assessed.' });
  }
  for (const [h, l] of [...logins].slice(0, 3)) {
    add('digital_presence', `The official website links to a sign-in interface (${h}${l.text ? `, "${l.text}"` : ''}).`, home, l.raw, {
      note: 'Shows only that a sign-in interface exists. Nothing behind the login was accessed; the services it provides are not observable.',
    });
  }
  for (const [url, l] of [...appLinks].slice(0, 4)) {
    add('digital_presence', `The official website links to a mobile app store listing (${hostOf(url)}).`, home, l.raw);
  }
  for (const [name, l] of social) {
    add('digital_presence', `The official website links to a ${name} profile.`, home, l.raw);
  }

  // Follow a few relevant same-site pages (privacy, accessibility, careers, e-services)
  const seen = new Set([home.url]);
  let budget = Math.max(0, maxPages - 1);
  for (const hint of PAGE_HINTS) {
    if (budget <= 0) break;
    const cand = home.links.find((l) => registrableDomain(hostOf(l.url)) === domain && !seen.has(l.url)
      && !isLoginUrl(l.url) && (hint.re.test(new URL(l.url).pathname) || hint.re.test(l.text)));
    if (!cand) continue;
    seen.add(cand.url);
    budget--;
    await sleep(600);
    const page = await visit(cand.url, hint.type);
    if (!page) continue;
    const t = page.plain;
    if (hint.type === 'privacy') {
      add('data_governance', `A privacy / data protection notice is published on the official website ("${page.title}").`, page, page.title, { quoteIn: 'title' });
      const dpo = t.match(/(data protection officer|adatv[eé]delmi tisztvisel[őo])/i);
      if (dpo) add('data_governance', 'The privacy notice names a data protection officer role.', page, excerptAround(t, dpo.index), { quoteIn: 'text' });
    } else if (hint.type === 'accessibility') {
      add('data_governance', `An accessibility page or statement is published ("${page.title}").`, page, page.title, { quoteIn: 'title' });
    } else if (hint.type === 'careers') {
      add('competencies', `A careers / recruitment page is published ("${page.title}").`, page, page.title, {
        quoteIn: 'title', note: 'A recruitment page is an indicator of hiring activity, not evidence of verified employee competencies.',
      });
    } else if (hint.type === 'eservices') {
      add('services_automation', `The official website links to an online service area ("${page.title}").`, page, page.title, { quoteIn: 'title' });
    }
  }

  return { findings, pages, domain, home };
}
