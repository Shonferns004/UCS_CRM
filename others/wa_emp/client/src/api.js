const TOKEN_KEY = 'waemp_token';
const ACCOUNT_KEY = 'waemp_active_account';

/**
 * Backend origin shared by the attendance app and the other apps in this repo.
 * Used when WaEmp is deployed standalone (Vercel, base "/"): the browser then
 * talks cross-origin to the same Express backend as the rest of the suite.
 */
const SHARED_BACKEND_ORIGIN = 'https://win-13itdvn82hk.tail703dea.ts.net';

function trimSlash(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

/** Accepts a full /api/wa-emp URL, a backend /api URL, or a bare origin. */
function normalizeApiBase(value) {
  const raw = trimSlash(value);
  if (!raw) return '';
  if (/\/api\/wa-emp$/i.test(raw)) return raw;
  if (/\/api$/i.test(raw)) return `${raw}/wa-emp`;
  return `${raw}/api/wa-emp`;
}

function normalizeSocketOrigin(value, apiBase) {
  const raw = trimSlash(value);
  if (raw) return raw.replace(/\/api\/wa-emp$/i, '').replace(/\/api$/i, '');
  if (/^https?:\/\//i.test(apiBase)) return apiBase.replace(/\/api\/wa-emp$/i, '');
  return '';
}

// Served by the main CRM backend itself at /wa-emp/ → relative same-origin URLs.
// Deployed standalone at the root (Vercel) → absolute URLs to the shared backend.
const hostedStandalone = (import.meta.env.BASE_URL || '/') === '/';
const envApiBase = normalizeApiBase(import.meta.env.VITE_WAEMP_API_URL || import.meta.env.VITE_API_URL || '');

/** The UCS CRM backend mounts the WaEmp API under /api/wa-emp. */
export const API_BASE = envApiBase
  || (hostedStandalone ? `${SHARED_BACKEND_ORIGIN}/api/wa-emp` : '/api/wa-emp');

/** Origin for Socket.IO; empty string means same origin as the page. */
export const SOCKET_URL = envApiBase || hostedStandalone
  ? normalizeSocketOrigin(import.meta.env.VITE_WAEMP_SOCKET_URL || import.meta.env.VITE_SOCKET_URL || '', API_BASE)
    || (hostedStandalone ? SHARED_BACKEND_ORIGIN : '')
  : '';

/** Dedicated Socket.IO endpoint attached to the main backend HTTP server. */
export const SOCKET_PATH = '/wa-emp-socket';

let activeAccountId = (() => {
  try { return localStorage.getItem(ACCOUNT_KEY) || ''; } catch { return ''; }
})();

/** Which linked WhatsApp account the workspace APIs should read/write. */
export function getActiveAccountId() {
  return activeAccountId;
}

export function setActiveAccountId(accountId) {
  activeAccountId = accountId || '';
  try {
    if (accountId) localStorage.setItem(ACCOUNT_KEY, accountId);
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch { /* storage can be disabled */ }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage can be disabled in private mode */
  }
}

export function clearToken() {
  setToken('');
}

export async function api(path, { method = 'GET', body, signal, headers = {} } = {}) {
  const token = getToken();
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const finalHeaders = { ...headers };
  if (!isForm && body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (activeAccountId) finalHeaders['X-WA-Account'] = activeAccountId;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: finalHeaders,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal,
      // Main-backend GET responses can carry short cache headers; workspace
      // data (directory, chats, status) must always reflect the latest writes.
      cache: 'no-store',
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const networkError = new Error('Cannot reach the WaEmp API. Check that the main backend is running and try again.');
    networkError.status = 0;
    throw networkError;
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { error: text }; }
  }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = data?.code || '';
    throw error;
  }
  return data;
}

export function mediaUrl(chatJid, messageId, { download = false } = {}) {
  const token = getToken();
  const account = activeAccountId ? `&accountId=${encodeURIComponent(activeAccountId)}` : '';
  const base = `${API_BASE}/media/${encodeURIComponent(chatJid)}/${encodeURIComponent(messageId)}?token=${encodeURIComponent(token)}${account}`;
  return download ? `${base}&download=1` : base;
}
