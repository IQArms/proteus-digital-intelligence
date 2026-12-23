const DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';
const DEFAULT_SAFETY_MARGIN_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 3;

export class EntraTokenError extends Error {
  constructor(message, { status, code, retryAfterMs } = {}) {
    super(message);
    this.name = 'EntraTokenError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

const required = (value, name) => {
  if (typeof value !== 'string' || value.trim() === '') throw new EntraTokenError(`${name} is required.`, { code: 'configuration' });
  return value.trim();
};

const retryAfter = (headers) => {
  const value = headers?.get?.('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
};

export function createEntraTokenProvider({
  tenantId,
  clientId,
  clientSecret,
  fetchImpl = globalThis.fetch,
  clock = () => Date.now(),
  safetyMarginMs = DEFAULT_SAFETY_MARGIN_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  scope = DEFAULT_SCOPE,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const tenant = required(tenantId, 'ENTRA_TENANT_ID');
  const client = required(clientId, 'ENTRA_CLIENT_ID');
  const secret = required(clientSecret, 'ENTRA_CLIENT_SECRET');
  if (typeof fetchImpl !== 'function') throw new EntraTokenError('fetchImpl is required.', { code: 'configuration' });
  const attempts = Math.max(1, Math.min(3, Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS));
  const endpoint = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
  let cached;
  let pending;

  const valid = () => cached && clock() < cached.expiresAt;
  const acquire = async () => {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const body = new URLSearchParams({ client_id: client, client_secret: secret, scope, grant_type: 'client_credentials' });
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
        if (response.ok) {
          const payload = await response.json();
          if (!payload?.access_token || !Number.isFinite(Number(payload.expires_in))) {
            throw new EntraTokenError('Token endpoint returned an invalid response.', { status: response.status, code: 'invalid_response' });
          }
          const expiresInMs = Math.max(0, Number(payload.expires_in) * 1000);
          cached = { token: payload.access_token, expiresAt: clock() + Math.max(0, expiresInMs - Number(safetyMarginMs || 0)) };
          return cached.token;
        }
        const retryable = response.status === 429 || response.status >= 500;
        lastError = new EntraTokenError(`Entra token request failed (${response.status}).`, { status: response.status, code: retryable ? 'temporary_failure' : 'authentication_failure', retryAfterMs: retryAfter(response.headers) });
        if (!retryable || attempt === attempts) break;
        await sleep(lastError.retryAfterMs ?? 0);
      } catch (error) {
        if (error instanceof EntraTokenError && error.code !== 'temporary_failure') throw error;
        lastError = error instanceof EntraTokenError ? error : new EntraTokenError('Entra token request failed.', { code: 'network_failure' });
        if (attempt === attempts) break;
        await sleep(0);
      }
    }
    cached = undefined;
    throw lastError || new EntraTokenError('Entra token request failed.', { code: 'temporary_failure' });
  };

  return async function getAccessToken() {
    if (valid()) return cached.token;
    if (!pending) pending = acquire().finally(() => { pending = undefined; });
    return pending;
  };
}
