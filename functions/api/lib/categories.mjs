// Default digital capability categories (configurable in Settings by an administrator).
// `focus` steers the search queries; labels are bilingual for the HU/EN interface.
export const DEFAULT_CATEGORIES = [
  {
    id: 'digital_presence', code: 'A', enabled: true,
    label: { en: 'Digital presence', hu: 'Digitális jelenlét' },
    focus: 'official websites, publicly documented subdomains and online services, customer portals, electronic forms, digital communication channels, mobile applications, public digital platforms',
  },
  {
    id: 'technology', code: 'B', enabled: true,
    label: { en: 'Technology landscape', hu: 'Technológiai környezet' },
    focus: 'publicly documented content management systems, web frameworks, public cloud services, e-commerce technology, enterprise systems (ERP, CRM) named in official documents, public APIs, integration technologies. Only what is explicitly documented; never infer internal architecture',
  },
  {
    id: 'services_automation', code: 'C', enabled: true,
    label: { en: 'Digital services and automation', hu: 'Digitális szolgáltatások és automatizáció' },
    focus: 'automated customer services, digital workflows, electronic administration (e-government, e-ügyintézés), online transaction processing, digital document management, workflow automation, AI-supported services',
  },
  {
    id: 'ai', code: 'D', enabled: true,
    label: { en: 'Artificial intelligence', hu: 'Mesterséges intelligencia' },
    focus: 'AI applications, AI assistants and chatbots, machine learning projects, AI research and development, AI strategy or initiatives, AI partnerships, AI-related recruitment and training. Distinguish announced plans, pilots/experiments and demonstrated deployment',
  },
  {
    id: 'innovation', code: 'E', enabled: true,
    label: { en: 'Digital innovation', hu: 'Digitális innováció' },
    focus: 'digital transformation projects, innovation programmes, research collaborations, technology partnerships, public funding announcements (EU, national grants), digital development initiatives, professional publications',
  },
  {
    id: 'competencies', code: 'F', enabled: true,
    label: { en: 'Digital competencies', hu: 'Digitális kompetenciák' },
    focus: 'technology-related job advertisements, digital training initiatives, published competency programmes, digital transformation teams, publicly documented professional expertise. These are indicators only, not verified employee competencies',
  },
  {
    id: 'data_governance', code: 'G', enabled: true,
    label: { en: 'Data management and governance', hu: 'Adatkezelés és adatkormányzás' },
    focus: 'data governance, privacy policy, data protection practices (GDPR, data protection officer), public information systems, open data initiatives, published information security certifications (e.g. ISO 27001), digital accessibility statements',
  },
];

export const DEFAULT_SETTINGS = {
  categories: DEFAULT_CATEGORIES,
  research: {
    discoveryModel: 'gemini-3-flash-preview',          // runs the app-planned searches (links only)
    analysisModel: 'gemini-3.1-flash-lite-preview',    // extracts quoted findings from retrieved pages
    validationModel: 'gemini-3.1-flash-lite-preview',  // AI-assisted semantic support check (labelled)
    synthesisModel: 'gemini-3.1-flash-lite-preview',
    pagesPerCategory: 5,
    charsPerPage: 5000,
    semanticValidation: true,
    maxCreditsPerRun: 14,
    maxSitePages: 6,
    outdatedAfterYears: 3,
  },
  // Phase 3 placeholder: stays disabled until explicitly configured and authorized.
  internalAssessment: {
    enabled: false,
    connectors: ['microsoft365', 'sharepoint', 'power_platform', 'erp', 'crm', 'application_inventory', 'documentation'],
  },
  // Phase 4: configurable field mapping for the PROTEUS 2035 Ecosystem Platform.
  integration: {
    fieldMapping: {
      organizationId: 'orgId',
      externalOrganizationId: 'externalRef',
      capabilityCategory: 'category',
      verificationStatus: 'verificationStatus',
    },
  },
  scoring: { enabled: false, note: 'No scoring framework configured. Must be approved by PROTEUS administrators.' },
};

export const CATEGORY_IDS = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

export function selectCategories(settings, { categories, pilot = false } = {}) {
  const enabled = settings.categories.filter((c) => c.enabled);
  if (categories == null) return { categories: enabled, pilot: false };
  if (!Array.isArray(categories) || categories.length === 0) throw new Error('categories must be a non-empty array');
  if (new Set(categories).size !== categories.length) throw new Error('Duplicate category IDs are not allowed');
  if (pilot && categories.length !== 1) throw new Error('Pilot mode requires exactly one category');
  const allowed = new Set(enabled.map((c) => c.id));
  for (const id of categories) {
    if (typeof id !== 'string' || !CATEGORY_IDS.has(id)) throw new Error(`Unknown category: ${String(id)}`);
    if (!allowed.has(id)) throw new Error(`Disabled category: ${id}`);
  }
  return { categories: enabled.filter((c) => categories.includes(c.id)), pilot: !!pilot };
}
