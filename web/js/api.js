// Minimal API client for Arena Studio (same-origin)
export class ApiError extends Error {
  constructor(status, body) {
    const e = (body && body.error) || {};
    super(e.message || ('请求失败（HTTP ' + status + '）'));
    this.name = 'ApiError';
    this.status = status;
    this.code = e.code || ('HTTP_' + status);
    this.details = e.details || null;
    this.requestId = e.requestId || null;
  }
}
export function tokenFor(code) {
  try {
    if (code) { const t = localStorage.getItem('arena:token:' + code); if (t) return t; }
    return localStorage.getItem('arena:token') || '';
  } catch (e) { return ''; }
}
export function saveToken(code, token) {
  if (!token) return;
  try { if (code) localStorage.setItem('arena:token:' + code, token); } catch (e) {}
}
function codeFromPath(path) {
  const m = /\/api\/rooms\/([A-Za-z0-9]+)/.exec(path || '');
  return m ? m[1] : null;
}
export async function api(method, path, body, opts = {}) {
  const headers = { 'Accept': 'application/json' };
  const upper = String(method || 'GET').toUpperCase();
  let payload = body;
  if (payload !== undefined && payload !== null) headers['Content-Type'] = 'application/json';
  if (opts.token !== undefined && opts.token !== null && opts.token !== '') headers['X-Director-Token'] = opts.token;
  else { const c = codeFromPath(path); const t = tokenFor(c); if (t) headers['X-Director-Token'] = t; }
  if (opts.adminToken) headers['X-OpenAPI-Admin-Token'] = String(opts.adminToken).trim();
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    if ((upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') && opts.idem !== false && !path.startsWith('/api/rooms') === false) {
      const isWrite = !(path === '/api/rooms' && upper === 'POST');
      if (isWrite && !payload.clientActionId) payload = Object.assign({}, payload, { clientActionId: opts.actionId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : ('c-' + Date.now() + '-' + Math.random().toString(16).slice(2))) });
    }
  }
  let res;
  try {
    res = await fetch(path, { method: upper, headers, body: payload !== undefined && payload !== null ? JSON.stringify(payload) : undefined, signal: opts.signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    const err = new ApiError(0, { error: { code: 'NETWORK_ERROR', message: '无法连接服务器：' + (e && e.message ? e.message : '网络错误') } });
    throw err;
  }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = { raw: text }; } }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
export const GET = (p, o) => api('GET', p, undefined, o);
export const POST = (p, b = {}, o = {}) => api('POST', p, b, o);
export const PATCH = (p, b = {}, o = {}) => api('PATCH', p, b, o);
export const PUT = (p, b = {}, o = {}) => api('PUT', p, b, o);
export const DEL = (p, o = {}) => api('DELETE', p, undefined, o);
