export const QUOTA_CATEGORIES = Object.freeze(['rate_limited', 'token_limit', 'daily_quota_exhausted', 'monthly_quota_exhausted', 'provider_unavailable', 'invalid_configuration', 'unknown_quota_limit']);
export const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(value);
  if (!Number.isFinite(date) || date < now) return null;
  return Math.min(date - now, MAX_RETRY_AFTER_MS);
}
export function normalizeProviderError({ provider, status = null, body = {}, headers = {}, error = null, now = new Date() } = {}) {
  const providerCode = body?.error?.code ?? body?.code ?? null;
  const providerStatus = body?.error?.status ?? body?.status ?? null;
  const message = String(body?.error?.message || body?.message || error?.message || 'Provider unavailable');
  const retryAfterMs = parseRetryAfter(headers['retry-after'] || headers['Retry-After'], now.getTime());
  let category = 'provider_unavailable';
  if (status === 401 || status === 403 || /api.?key|permission|authentication/i.test(message)) category = 'invalid_configuration';
  else if (/token|TPM/i.test(message)) category = 'token_limit';
  else if (/daily|RPD|per day/i.test(message)) category = 'daily_quota_exhausted';
  else if (/monthly|RPD|per month/i.test(message)) category = 'monthly_quota_exhausted';
  else if (status === 429 || /rate.?limit|too many/i.test(message)) category = retryAfterMs != null ? 'rate_limited' : 'unknown_quota_limit';
  else if (status >= 500 || error?.name === 'AbortError') category = 'provider_unavailable';
  return { provider, category, httpStatus: status, providerCode, providerStatus, retryAfterMs, requestId: headers['x-request-id'] || headers['x-goog-request-id'] || null, occurredAt: now.toISOString(), retryable: ['rate_limited', 'token_limit', 'provider_unavailable', 'unknown_quota_limit'].includes(category), safeMessage: message.slice(0, 300) };
}
