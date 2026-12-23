import { createEntraTokenProvider } from './entra-token-provider.mjs';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DRIVE_ID = /^[A-Za-z0-9._,%-]+$/;
const TRAVERSAL = /(?:^|[\\/])\.\.(?:[\\/]|$)|%2e|%2f|%5c/i;

export class ArchiveConfigError extends Error {
  constructor(message) { super(message); this.name = 'ArchiveConfigError'; }
}

const text = (value) => typeof value === 'string' ? value.trim() : '';

export function createArchiveConfig(env = process.env) {
  const enabled = text(env.SHAREPOINT_ARCHIVE_ENABLED).toLowerCase() === 'true';
  const config = {
    enabled,
    tenantId: text(env.ENTRA_TENANT_ID),
    clientId: text(env.ENTRA_CLIENT_ID),
    clientSecret: text(env.ENTRA_CLIENT_SECRET),
    certificateThumbprint: text(env.ENTRA_CERTIFICATE_THUMBPRINT),
    siteId: text(env.SHAREPOINT_ARCHIVE_SITE_ID),
    driveId: text(env.SHAREPOINT_ARCHIVE_DRIVE_ID),
    root: text(env.SHAREPOINT_ARCHIVE_ROOT),
    targetVerified: text(env.SHAREPOINT_ARCHIVE_TARGET_VERIFIED).toLowerCase() === 'true',
  };
  if (!enabled) return config;
  for (const [name, value] of Object.entries({
    ENTRA_TENANT_ID: config.tenantId, ENTRA_CLIENT_ID: config.clientId,
    SHAREPOINT_ARCHIVE_SITE_ID: config.siteId, SHAREPOINT_ARCHIVE_DRIVE_ID: config.driveId, SHAREPOINT_ARCHIVE_ROOT: config.root,
  })) if (!value) throw new ArchiveConfigError(`${name} is required when SharePoint archive is enabled.`);
  if (!config.clientSecret && !config.certificateThumbprint) throw new ArchiveConfigError('ENTRA_CLIENT_SECRET or ENTRA_CERTIFICATE_THUMBPRINT is required when SharePoint archive is enabled.');
  if (!GUID.test(config.tenantId) || !GUID.test(config.clientId) || !GUID.test(config.siteId)) throw new ArchiveConfigError('Tenant, client and site IDs must be GUIDs.');
  if (!DRIVE_ID.test(config.driveId) || config.driveId.length > 512) throw new ArchiveConfigError('SHAREPOINT_ARCHIVE_DRIVE_ID is invalid.');
  if (config.root.startsWith('/') || config.root.endsWith('/') || TRAVERSAL.test(config.root) || config.root.includes('?') || config.root.includes('#')) throw new ArchiveConfigError('SHAREPOINT_ARCHIVE_ROOT is invalid.');
  if (!config.targetVerified) throw new ArchiveConfigError('SharePoint archive target identity has not been verified.');
  return config;
}

export function createArchiveTokenProvider({ config, ...options } = {}) {
  if (!config?.enabled) return undefined;
  if (!config.targetVerified) throw new ArchiveConfigError('SharePoint archive target identity has not been verified.');
  return createEntraTokenProvider({ ...options, tenantId: config.tenantId, clientId: config.clientId, clientSecret: config.clientSecret, certificateThumbprint: config.certificateThumbprint });
}
