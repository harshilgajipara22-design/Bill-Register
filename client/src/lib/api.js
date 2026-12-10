// Thin fetch wrapper. Every request carries the signed-in token and the
// selected GST scope; the server re-checks both on every call.
const TOKEN_KEY = 'brp_token';
const SCOPE_KEY = 'brp_scope';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));
export const getScope = () => localStorage.getItem(SCOPE_KEY) || 'all';
export const setScope = (s) => localStorage.setItem(SCOPE_KEY, String(s));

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
  let res;
  try {
    res = await fetch(`/api${url}`, { method, headers: h, body: isForm ? body : body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && getToken()) onUnauthorized();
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

/** Downloads an export (xlsx / pdf / csv) with auth headers and saves it. */
export const download = async (url) => {
  const res = await fetch(`/api${url}`, { headers: headers() });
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
  const res = await fetch(`/api${url}`, { headers: headers() });
  if (!res.ok) throw new ApiError(res.status, 'Could not open the file');
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), '_blank', 'noopener');
};
