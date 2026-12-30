import { API_BASE } from './config.js';

const TOKEN_KEY = 'proteus.token';
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

export async function exchangeSsoFromUrl() {
  const token = new URLSearchParams(location.search).get('sso');
  if (!token) return false;
  const r = await fetch(API_BASE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ssoExchange', token }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.token) throw new ApiError(r.status || 401, data.error || 'SSO exchange failed');
  setToken(data.token); history.replaceState({}, '', location.pathname + location.hash); return true;
}

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(action, params = {}) {
  if (!API_BASE) throw new ApiError(503, 'API endpoint is not configured');
  const r = await fetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() || ''}` },
    body: JSON.stringify({ action, ...params }),
  });
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new Event('proteus:unauthorized'));
    throw new ApiError(r.status, data.error || `HTTP ${r.status}`);
  }
  return data;
}
