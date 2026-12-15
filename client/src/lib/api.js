// Thin fetch wrapper. Every request carries the signed-in token and the
// selected GST scope; the server re-checks both on every call.
//
// The access token lives only in memory (never localStorage), so a script
// injected into the page cannot steal a long-lived login. The browser stays
// signed in through an httpOnly cookie that only /api/auth/refresh can use.
const SCOPE_KEY = 'brp_scope';
const APP_HEADER = { 'X-Requested-With': 'BillRegister' };

let accessToken = null;
export const getToken = () => accessToken;
export const setToken = (t) => { accessToken = t || null; };
export const getScope = () => localStorage.getItem(SCOPE_KEY) || 'all';
export const setScope = (s) => localStorage.setItem(SCOPE_KEY, String(s));
// Remove the long-lived token older versions kept in localStorage.
localStorage.removeItem('brp_token');

/** Asks the server for a new access token using the session cookie. Concurrent callers share one request. */
let refreshing = null;
// True when the last refresh failed because the network or server was unreachable
// (not because the session ended). The user stays signed in in that case.
export let refreshOffline = false;
export const refreshSession = () => {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', headers: APP_HEADER, credentials: 'same-origin' })
      .then(async (res) => {
        // 401/403 = the session really ended. 5xx (server restarting, e.g. after a deploy) is not.
        refreshOffline = res.status >= 500;
        const d = res.ok ? await res.json() : null;
        setToken(d?.token);
        return d?.token || null;
      })
      .catch(() => { refreshOffline = true; return null; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
};

export const logoutSession = () =>
  fetch('/api/auth/logout', { method: 'POST', headers: APP_HEADER, credentials: 'same-origin' }).catch(() => {});

export class ApiError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields || {}; }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

const headers = (extra = {}) => {
  const h = { 'X-GST-Account': getScope(), ...extra };
  const t = getToken();
  if (t) h.Authorization = `Bearer ${t}`;
  return h;
};

export const request = async (method, url, body, { scope } = {}) => {
  const isForm = body instanceof FormData;
  const h = headers(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' });
  if (scope !== undefined) h['X-GST-Account'] = String(scope);
  const send = () => fetch(`/api${url}`, { method, headers: h, body: isForm ? body : body === undefined ? undefined : JSON.stringify(body) });
  let res;
  try {
    res = await send();
    // Access tokens last 15 minutes: on expiry, get a new one once and retry.
    if (res.status === 401 && h.Authorization && !/^\/auth\/(login|register)/.test(url)) {
      const t = await refreshSession();
      if (t) { h.Authorization = `Bearer ${t}`; res = await send(); }
      else if (refreshOffline) throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
    }
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && h.Authorization) onUnauthorized();
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.fields);
  }
  return data;
};

export const api = {
  get: (u, o) => request('GET', u, undefined, o),
  post: (u, b, o) => request('POST', u, b ?? {}, o),
  put: (u, b, o) => request('PUT', u, b, o),
  del: (u, b, o) => request('DELETE', u, b ?? {}, o),
};

export const qs = (params) => {
  const s = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') s.set(k, v); });
  const str = s.toString();
  return str ? `?${str}` : '';
};

const authedFetch = async (url) => {
  let res = await fetch(`/api${url}`, { headers: headers() });
  if (res.status === 401 && (await refreshSession())) res = await fetch(`/api${url}`, { headers: headers() });
  return res;
};

/** Downloads an export (xlsx / pdf / csv) with auth headers and saves it. */
export const download = async (url) => {
  const res = await authedFetch(url);
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw new ApiError(res.status, d.error || 'Export failed');
  }
  const cd = res.headers.get('content-disposition') || '';
  const name = /filename="([^"]+)"/.exec(cd)?.[1] || 'export';
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

/** Opens a protected file (an uploaded bill) in a new tab. */
export const openFile = async (url) => {
  const res = await authedFetch(url);
  if (!res.ok) throw new ApiError(res.status, 'Could not open the file');
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), '_blank', 'noopener');
};
