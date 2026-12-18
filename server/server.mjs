// Arena Studio server entry (zero external dependencies; Node >= 20, ESM).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ApiError, fail, validationError, clone, deepEqual, diffMerge, timerExpire, isPlainObject, SIDES,
} from './util.mjs';
import {
  ROOT_DIR, ASSETS_DIR, WEB_DIR, spells, styles, DEFAULT_THEME, tracks, MUSIC_DEFAULTS,
  findHero, searchHeroes,
} from './catalog.mjs';
import * as H from './handlers.mjs';
import * as BP from './bp.mjs';
import * as PK from './peak.mjs';
import { syncDuration } from './state.mjs';
import { restoreRooms } from './restore.mjs';
import { RealtimeHub } from './realtime.mjs';
import { CaptureService } from './capture.mjs';
import { Store } from './store.mjs';
import { createOpenApi, OPENAPI_PREFIX } from './openapi.mjs';

// ---------------- 进程级防御：管道 EPIPE / 断线客户端不得导致进程退出 ----------------
try { process.stdout.on('error', () => {}); } catch {}
try { process.stderr.on('error', () => {}); } catch {}
function safeLogError(...args) { try { console.error(...args); } catch {} }
function safeLog(...args) { try { console.log(...args); } catch {} }

// ---------------- config ----------------
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const AUTH_ENABLED = ['1', 'true', 'yes', 'on'].includes(String(process.env.AUTH_ENABLED || '').toLowerCase());
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const BODY_LIMIT = 1024 * 1024;
const SERVER_VERSION = '1.11.1';

// ---------------- app object ----------------
function makeRuntime() {
  return { undo: [], redo: [], patchLog: [], wsClients: new Set(), sseClients: new Set(), lastState: null, gamesWireArray: false };
}

// RFC 7386 merge patch cannot introduce a null-valued key (null means "delete").
// When a sparse game patch would have to set a field to null, fall back to sending
// the games array as an array for that revision: arrays are replaced wholesale and
// therefore preserve nested nulls. Normal BP traffic (e.g. mirror/preselect/lock)
// has no null transitions and stays on the sparse index-map wire format.
function gamesWireMap(games) {
  if (!Array.isArray(games)) return games;
  const map = {};
  for (let i = 0; i < games.length; i++) map[i] = games[i];
  map.length = games.length;
  return map;
}
function containsNullDeep(v) {
  if (v === null) return true;
  if (typeof v !== 'object' || Array.isArray(v)) return false;
  for (const k of Object.keys(v)) if (containsNullDeep(v[k])) return true;
  return false;
}
function hasUnsettableNull(prev, next) {
  if (next === null) return prev !== null;
  if (typeof next !== 'object' || Array.isArray(next)) return false;
  const prevObj = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : null;
  if (!prevObj) return containsNullDeep(next);
  for (const k of Object.keys(next)) {
    if (hasUnsettableNull(prevObj[k], next[k])) return true;
  }
  return false;
}

const store = new Store(DATA_DIR, code => {
  safeLogError(`[arena-studio] state.json 保存失败 (${code})，将自动重试。请检查磁盘空间和目录写权限。`);
});
const app = {
  rooms: new Map(),
  runtimes: new Map(),
  authEnabled: AUTH_ENABLED,
  startedAt: Date.now(),
  hub: null,
  openapi: null,
  store,
  runtime(room) {
    const code = typeof room === 'string' ? room : room.code;
    let rt = this.runtimes.get(code);
    if (!rt) {
      rt = makeRuntime();
      this.runtimes.set(code, rt);
      if (typeof room !== 'string' && !rt.lastState) rt.lastState = this.snapshot(room);
    }
    return rt;
  },
  addRoom(room) {
    this.rooms.set(room.code, room);
    const rt = this.runtime(room);
    rt.lastState = this.snapshot(room);
    this.scheduleSave();
  },
  removeRoom(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    const rt = this.runtimes.get(code);
    if (rt && this.hub) {
      for (const c of [...rt.wsClients]) { try { this.hub._wsClose(c, 4004, 'room deleted'); } catch {} }
      for (const s of [...rt.sseClients]) { try { clearInterval(s.hb); s.res.end(); } catch {} }
      rt.wsClients.clear(); rt.sseClients.clear();
    }
    this.rooms.delete(code);
    this.runtimes.delete(code);
    this.scheduleSave();
  },
  snapshot(room, forceGamesArray) {
    const s = clone(room);
    delete s.directorToken;
    // Wire format: games is an index-keyed map with a numeric `length` property.
    // RFC 7386 merge patch then recurses into `games["<index>"]` and only changed
    // games/fields travel on the wire (a plain array would be replaced whole).
    // Null-transition commits fall back to an array (see hasUnsettableNull).
    const rt = this.runtimes.get(room.code);
    const asArray = forceGamesArray === true || (forceGamesArray === undefined && rt && rt.gamesWireArray);
    if (Array.isArray(s.games) && !asArray) {
      const map = {};
      for (let i = 0; i < s.games.length; i++) map[i] = s.games[i];
      map.length = s.games.length;
      s.games = map;
    }
    const g = s.games && s.games[s.currentGameIndex];
    if (g && g.scoreboard && g.scoreboard.clock) syncDuration(g.scoreboard, Date.now());
    s.connections = this.hub ? this.hub.connections(room) : { director: 0, viewer: 0, overlay: 0, total: 0 };
    return s;
  },
  scheduleSave() { store.schedule(() => [...this.rooms.values()]); },
  commit(room, event, opts = {}) {
    const rt = this.runtime(room);
    const now = Date.now();
    if (opts.silent) { rt.lastState = this.snapshot(room); this.scheduleSave(); return { changed: false, revision: room.revision }; }
    const prev = rt.lastState || {};
    // Every accepted write commits a revision (strict +1), even when fields are unchanged:
    // clients rely on the revision advancing for every ok:true write response.
    room.revision = (Number(room.revision) || 1) + 1;
    room.updatedAt = now;
    let fullState;
    let patch;
    if (opts.full) {
      fullState = this.snapshot(room, rt.gamesWireArray);
      patch = fullState;
    }
    else {
      if (rt.gamesWireArray) {
        // Once a room's wire state switched to the array form (to carry null
        // transitions), keep it there: a plain-object patch would make RFC 7386
        // clients delete every nested null key. Arrays replace wholesale.
        fullState = this.snapshot(room, true);
      } else {
        const candidate = this.snapshot(room, false);
        const prevGames = gamesWireMap(prev.games);
        if (hasUnsettableNull(prevGames, candidate.games)) {
          rt.gamesWireArray = true;
          fullState = this.snapshot(room, true);
        } else fullState = candidate;
      }
      const prevCmp = { ...prev }; delete prevCmp.connections;
      const nextCmp = { ...fullState }; delete nextCmp.connections;
      patch = diffMerge(prevCmp, nextCmp);
    }
    rt.lastState = fullState;
    const ev = event || { type: 'update' };
    const logEntry = { revision: room.revision, serverTime: now, patch, event: ev };
    if (opts.full) logEntry.full = true;
    rt.patchLog.push(logEntry);
    if (rt.patchLog.length > 50) rt.patchLog.splice(0, rt.patchLog.length - 50);
    const msg = { type: 'state.patch', room: room.code, revision: room.revision, serverTime: now, patch, event: ev };
    if (opts.full) msg.full = true;
    if (opts.result) msg.result = opts.result;
    if (this.openapi) {
      try { this.openapi.publish(room, msg); } catch (e) { safeLogError('[arena-studio] openapi publish failed', e); }
    }
    if (this.hub) {
      this.hub.broadcastPatch(room, msg);
      // Event-driven compact timer push: clients extrapolate from deadlineAt, so
      // one message per timer transition (+ low-frequency drift heartbeat in tick)
      // replaces the old 1Hz full timer message.
      const timerMsg = this.hub.buildTimerMessage(room);
      if (timerMsg) this.hub.broadcastTimer(room, timerMsg);
    }
    this.scheduleSave();
    return { changed: true, revision: room.revision, patch };
  },
  sendMusicStatus(room) {
    if (!this.hub) return;
    const msg = { type: 'music.status', room: room.code, bgm: room.music.bgm, revision: room.revision, serverTime: Date.now() };
    this.hub.broadcastTransient(room, msg, 'music.status');
  },
  broadcastTransient(room, msg, sseEvent) {
    if (this.hub) this.hub.broadcastTransient(room, msg, sseEvent);
  },
};

// ---------------- helpers ----------------
function sendJson(res, status, body, extraHeaders = {}, raw = false) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  const buf = raw ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
  try {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      ...extraHeaders,
    });
    res.end(buf);
  } catch { try { res.destroy(); } catch {} }
}

function sendNoContent(res, extraHeaders = {}) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  try {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', ...extraHeaders });
    res.end();
  } catch { try { res.destroy(); } catch {} }
}

function sendError(res, err, requestId) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  let status = 500, code = 'INTERNAL_ERROR', message = '服务器内部错误', details;
  let retryAfter = null;
  if (err instanceof ApiError) {
    status = err.status || 500; code = err.code || 'INTERNAL_ERROR'; message = err.message || code; details = err.details;
    retryAfter = err.retryAfter || null;
  } else if (err && err.code && err.status) {
    status = err.status; code = err.code; message = err.message || code; details = err.details;
  }
  if (status >= 500) safeLogError('[arena-studio] error', requestId, err);
  const body = { error: { code, message } };
  if (details !== undefined) body.error.details = details;
  body.error.requestId = requestId;
  const headers = {};
  if (retryAfter) headers['Retry-After'] = String(retryAfter);
  sendJson(res, status, body, headers);
}

const CORS_ALLOW_HEADERS = 'Content-Type, X-Director-Token, Idempotency-Key, If-Match, Last-Event-ID, Authorization, X-API-Key, X-OpenAPI-Admin-Token';
const CORS_EXPOSE_HEADERS = 'Idempotent-Replayed, Retry-After, ETag';

function handleOptions(res) {
  res.writeHead(204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Expose-Headers': CORS_EXPOSE_HEADERS,
    'Access-Control-Max-Age': '600',
    'Content-Length': 0,
  });
  res.end();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers['content-length'] || 0);
    if (cl && cl > BODY_LIMIT) { try { req.resume(); } catch {} return reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 1MB 限制')); }
    const chunks = []; let size = 0; let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > BODY_LIMIT) { done = true; try { req.resume(); } catch {} reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 1MB 限制')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (done) return; done = true; resolve(Buffer.concat(chunks)); });
    req.on('error', (e) => { if (done) return; done = true; reject(e); });
    req.on('aborted', () => { if (done) return; done = true; reject(new ApiError(400, 'BAD_REQUEST', '请求被中断')); });
  });
}

function parseJsonBody(buf) {
  if (!buf || buf.length === 0) return {};
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  if (!text.trim()) return {};
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw new ApiError(400, 'INVALID_JSON', '请求体不是合法的 JSON：' + (e && e.message || '')); }
  if (!isPlainObject(parsed)) throw new ApiError(400, 'BAD_REQUEST', 'JSON 请求体必须为对象');
  return parsed;
}

function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}
function bodyHashOf(body) { return crypto.createHash('sha1').update(stableStringify(body)).digest('hex'); }

// idempotency cache (LRU, capacity 100, TTL 10min)
const IDEM_TTL_MS = 10 * 60 * 1000;
const IDEM_MAX = 100;
const idemMap = new Map();
function idemGet(key) {
  const e = idemMap.get(key);
  if (!e) return null;
  if (e.expiresAt <= Date.now()) { idemMap.delete(key); return null; }
  idemMap.delete(key); idemMap.set(key, e);
  return e;
}
function idemSet(key, entry) {
  if (idemMap.has(key)) idemMap.delete(key);
  idemMap.set(key, entry);
  while (idemMap.size > IDEM_MAX) { const first = idemMap.keys().next().value; idemMap.delete(first); }
}

// rate limiting per room (token bucket)
const RL_BURST = 240;
const RL_REFILL_PER_SEC = 60;
const rateBuckets = new Map();
function checkRateLimit(key) {
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b) { b = { tokens: RL_BURST, last: now }; rateBuckets.set(key, b); }
  b.tokens = Math.min(RL_BURST, b.tokens + ((now - b.last) / 1000) * RL_REFILL_PER_SEC);
  b.last = now;
  if (b.tokens < 1) { const e = new ApiError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试'); e.retryAfter = 1; throw e; }
  b.tokens -= 1;
}

function checkDirectorAuth(req, room) {
  if (!app.authEnabled) return;
  const token = req.headers['x-director-token'];
  if (!token) throw new ApiError(401, 'UNAUTHORIZED', '缺少 X-Director-Token');
  const a = Buffer.from(String(token));
  const b = Buffer.from(String(room.directorToken || ''));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new ApiError(403, 'FORBIDDEN', '令牌与房间不匹配');
}

// ---------------- router ----------------
const ROUTES = [];
function route(method, pattern, fn, opts = {}) {
  const segs = pattern.split('/').filter(Boolean);
  const keys = [];
  const re = '^/' + segs.map((s) => {
    if (s.startsWith(':')) { keys.push(s.slice(1)); return '([^/]+)'; }
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/') + '/?$';
  const hasRoom = keys.includes('code');
  const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  ROUTES.push({ method, rx: new RegExp(re), keys, fn, hasRoom, isWrite, roomScoped: hasRoom, opts });
}

function decodeParam(v) { try { return decodeURIComponent(v); } catch { throw new ApiError(400, 'BAD_REQUEST', '路径参数编码非法'); } }

function wrapWrite(room, ret) {
  const result = (ret && typeof ret === 'object' && !Array.isArray(ret)) ? ret : {};
  const body = { ok: true, revision: room.revision, gameIndex: room.currentGameIndex, result };
  for (const k of Object.keys(result)) { if (!(k in body)) body[k] = result[k]; }
  return { status: 200, body };
}

async function handleApi(req, res, method, pathname, u, requestId) {
  let matched = null; let allow = [];
  for (const rt of ROUTES) {
    const m = rt.rx.exec(pathname);
    if (!m) continue;
    if (rt.method === method) { matched = { rt, m }; break; }
    if (!allow.includes(rt.method)) allow.push(rt.method);
  }
  if (!matched) {
    if (allow.length) { res.setHeader('Allow', allow.join(', ')); sendError(res, new ApiError(405, 'METHOD_NOT_ALLOWED', '该路径不支持 ' + method), requestId); return; }
    sendError(res, new ApiError(404, 'NOT_FOUND', '接口不存在：' + method + ' ' + pathname), requestId);
    return;
  }
  const { rt: rte, m } = matched;
  const params = {};
  rte.keys.forEach((k, i) => { params[k] = decodeParam(m[i + 1]); });
  if (params.code !== undefined) params.code = String(params.code).toUpperCase();
  let room = null;
  if (rte.hasRoom) {
    room = app.rooms.get(params.code) || null;
    if (!room) throw new ApiError(404, 'ROOM_NOT_FOUND', '房间不存在：' + params.code, { code: params.code });
  }
  const runtime = room ? app.runtime(room) : null;
  const ctx = { app, req, res, room, rt: runtime, params, query: u.searchParams, url: u, requestId, body: undefined };
  if (rte.isWrite) {
    if (rte.hasRoom) checkDirectorAuth(req, room);
    checkRateLimit(room ? room.code : '_new_');
    const buf = await readBody(req);
    const rawBody = parseJsonBody(buf);
    const hash = bodyHashOf(rawBody);
    const body = rawBody;
    // extract write options
    let expectedRevision;
    const ifMatch = req.headers['if-match'];
    if (ifMatch !== undefined) {
      const mm = /^\s*(?:"rev-(\d+)"|rev-(\d+))\s*$/.exec(String(ifMatch));
      if (!mm) throw new ApiError(400, 'BAD_REQUEST', 'If-Match 格式应为 "rev-<n>"');
      expectedRevision = Number(mm[1] ?? mm[2]);
    }
    if (body.expectedRevision !== undefined) {
      if (!Number.isInteger(body.expectedRevision) || body.expectedRevision < 0) validationError(['expectedRevision'], '必须为非负整数');
      if (expectedRevision === undefined) expectedRevision = body.expectedRevision;
    }
    delete body.expectedRevision;
    let clientActionId = body.clientActionId !== undefined ? body.clientActionId : req.headers['idempotency-key'];
    delete body.clientActionId;
    if (clientActionId === '' || clientActionId === null) clientActionId = undefined;
    if (clientActionId !== undefined) {
      if (typeof clientActionId !== 'string' || clientActionId.length === 0 || clientActionId.length > 64) validationError(['clientActionId'], '必须为 1-64 字符的字符串');
    }
    const idemKey = clientActionId ? ((room ? room.code : '_new_') + '::' + clientActionId) : null;
    if (idemKey) {
      const prior = idemGet(idemKey);
      if (prior) {
        if (prior.method === method && prior.path === pathname && prior.bodyHash === hash) {
          if (prior.status === 204 || prior.bodyJson === null) sendNoContent(res, { 'Idempotent-Replayed': 'true' });
          else sendJson(res, prior.status, prior.bodyJson, { 'Idempotent-Replayed': 'true' }, true);
          return;
        }
        throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'clientActionId 已被不同请求体使用', { clientActionId });
      }
    }
    if (rte.hasRoom && expectedRevision !== undefined && expectedRevision !== room.revision) {
      throw new ApiError(409, 'REVISION_MISMATCH', 'expectedRevision 与当前 revision 不一致', { expectedRevision, currentRevision: room.revision });
    }
    ctx.body = body;
    const ret = await rte.fn(ctx);
    let out;
    if (ret && ret.__http) out = { status: ret.status, body: ret.body };
    else if (room) out = wrapWrite(room, ret);
    else out = { status: 200, body: ret };
    if (out.status === 204 || out.body === undefined || out.body === null) {
      if (idemKey && out.status < 400) idemSet(idemKey, { method, path: pathname, bodyHash: hash, status: out.status, bodyJson: null, expiresAt: Date.now() + IDEM_TTL_MS });
      sendNoContent(res);
      return;
    }
    const bodyJson = JSON.stringify(out.body);
    if (idemKey && out.status < 400) idemSet(idemKey, { method, path: pathname, bodyHash: hash, status: out.status, bodyJson, expiresAt: Date.now() + IDEM_TTL_MS });
    sendJson(res, out.status, bodyJson, {}, true);
    return;
  }
  // GET / HEAD read
  const ret = await rte.fn(ctx);
  if (method === 'HEAD') {
    const bodyJson = JSON.stringify(ret === undefined ? null : ret);
    if (res.headersSent) return;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(bodyJson), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end();
    return;
  }
  sendJson(res, 200, ret === undefined ? null : ret);
}

// ---------------- health / catalog ----------------
let lagMs = 0;
function hasRunningClock(room) {
  const game = room.games[room.currentGameIndex];
  return room.countdown?.running || game?.bp?.timer?.running ||
    game?.peak?.clock?.running || game?.scoreboard?.clock?.running;
}

function buildHealth() {
  const now = Date.now();
  let roomsWithTimers = 0;
  for (const room of app.rooms.values()) {
    if (hasRunningClock(room)) roomsWithTimers++;
  }
  return {
    status: 'ok', version: SERVER_VERSION, pid: process.pid, time: now,
    uptimeSec: Math.floor((now - app.startedAt) / 1000),
    rooms: app.rooms.size,
    wsClients: app.hub ? app.hub.wsClients.size : 0,
    sseClients: app.hub ? app.hub.sseClients.size : 0,
    perf: { rssMb: Math.round(process.memoryUsage().rss / 1048576), eventLoopLagMs: Math.round(lagMs * 10) / 10, roomsWithTimers },
  };
}
function catalogHeroes(query) {
  const q = query.get('q') || '';
  const lane = query.get('lane') || '';
  const items = searchHeroes({ q, lane });
  return { items, total: items.length };
}
function catalogStyles() { return { items: styles, default: DEFAULT_THEME }; }
function catalogMusic(query) {
  const cat = query.get('category') || '';
  let items = tracks;
  if (cat) items = items.filter((t) => t.category === cat);
  return { items, total: items.length, default: MUSIC_DEFAULTS.bgm, defaults: MUSIC_DEFAULTS };
}
function catalogSpells() { return { items: spells, total: spells.length }; }

// ---------------- routes: read ----------------
route('GET', '/api/health', () => buildHealth());
route('GET', '/api/catalog', () => ({ heroes: catalogHeroes(new URLSearchParams()), spells: catalogSpells(), styles: catalogStyles(), music: catalogMusic(new URLSearchParams()) }));
route('GET', '/api/catalog/heroes', (c) => catalogHeroes(c.query));
route('GET', '/api/catalog/heroes/:id', (c) => { const h = findHero(c.params.id); if (!h) throw new ApiError(404, 'HERO_NOT_FOUND', '英雄不存在：' + c.params.id, { id: c.params.id }); return h; });
route('GET', '/api/catalog/spells', () => catalogSpells());
route('GET', '/api/catalog/styles', () => catalogStyles());
route('GET', '/api/catalog/music', (c) => catalogMusic(c.query));
route('GET', '/api/rooms', (c) => H.roomSummaryList(c.app, c.query.get('status') || undefined, { q: c.query.get('q') || undefined }));
route('GET', '/api/rooms/:code', (c) => c.app.snapshot(c.room));
route('GET', '/api/rooms/:code/state', (c) => c.app.snapshot(c.room));
route('GET', '/api/rooms/:code/bp', (c) => BP.currentGame(c.room, null, c.query).bp);
route('GET', '/api/rooms/:code/peak', (c) => BP.currentGame(c.room, null, c.query).peak);
route('GET', '/api/rooms/:code/scene', (c) => c.room.scene);
route('GET', '/api/rooms/:code/music', (c) => c.room.music);
route('GET', '/api/rooms/:code/scoreboard', (c) => { const sb = clone(BP.currentGame(c.room, null, c.query).scoreboard); if (sb && sb.clock) syncDuration(sb, Date.now()); return sb; });
route('GET', '/api/rooms/:code/postgame', (c) => BP.currentGame(c.room, null, c.query).postgame);
route('GET', '/api/rooms/:code/mvp', (c) => BP.currentGame(c.room, null, c.query).mvp);

// ---------------- routes: rooms ----------------
route('POST', '/api/rooms', (c) => { const r = H.createRoom(c.app, c.body); return { __http: true, status: r.status, body: r.body }; });
route('PATCH', '/api/rooms/:code', (c) => H.patchRoom(c.app, c.room, c.rt, c.body));
route('DELETE', '/api/rooms/:code', (c) => { H.deleteRoom(c.app, c.room, c.rt); return { __http: true, status: 204, body: null }; });
route('POST', '/api/rooms/:code/push', (c) => H.pushRoom(c.app, c.room, c.rt));

// teams
route('PUT', '/api/rooms/:code/teams', (c) => H.updateTeam(c.app, c.room, c.rt, c.body, c.params, { replace: true, sideOnly: false }));
route('PATCH', '/api/rooms/:code/teams', (c) => H.updateTeam(c.app, c.room, c.rt, c.body, c.params, { replace: false, sideOnly: false }));
route('PUT', '/api/rooms/:code/teams/:side', (c) => H.updateTeam(c.app, c.room, c.rt, c.body, c.params, { replace: true, sideOnly: true }));
route('PATCH', '/api/rooms/:code/teams/:side', (c) => H.updateTeam(c.app, c.room, c.rt, c.body, c.params, { replace: false, sideOnly: true }));
route('POST', '/api/rooms/:code/teams/swap', (c) => H.swapTeams(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/teams/:side/roster-swap', (c) => H.rosterSwap(c.app, c.room, c.rt, c.body, c.params));
route('POST', '/api/rooms/:code/teams/:side/swap-lanes', (c) => H.swapLanes(c.app, c.room, c.rt, c.body, c.params));
route('POST', '/api/rooms/:code/teams/:side/subs', (c) => H.addSub(c.app, c.room, c.rt, c.body, c.params));
route('DELETE', '/api/rooms/:code/teams/:side/subs/:playerId', (c) => H.removeSub(c.app, c.room, c.rt, c.body, c.params));
route('PUT', '/api/rooms/:code/teams/:side/players/:playerId', (c) => H.updatePlayer(c.app, c.room, c.rt, c.body, c.params));

// BP
route('POST', '/api/rooms/:code/bp/start', (c) => BP.bpStart(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/preselect', (c) => BP.bpPreselect(c.app, c.room, c.rt, c.body));
route('DELETE', '/api/rooms/:code/bp/preselect', (c) => BP.bpPreselectClear(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/lock', (c) => BP.bpLock(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/empty-ban', (c) => BP.bpEmptyBan(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/undo', (c) => BP.bpUndo(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/redo', (c) => BP.bpRedo(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/reset', (c) => BP.bpReset(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/mirror', (c) => BP.bpMirror(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/swap', (c) => BP.bpSwap(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/swap/confirm', (c) => BP.bpSwapConfirm(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/swap/complete', (c) => BP.bpSwapComplete(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/clock', (c) => BP.bpClock(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/bp/set-peak', (c) => BP.setPeakMode(c.app, c.room, c.rt, c.body));

// Peak
route('POST', '/api/rooms/:code/peak/entry', (c) => PK.peakEntry(c.app, c.room, c.rt, c.body));
route('PUT', '/api/rooms/:code/peak/lineup', (c) => PK.peakLineup(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/peak/reveal', (c) => PK.peakReveal(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/peak/reveal-next', (c) => PK.peakReveal(c.app, c.room, c.rt, {}));
route('POST', '/api/rooms/:code/peak/reset', (c) => PK.peakReset(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/peak/clock', (c) => PK.peakClock(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/lineup', (c) => H.postLineup(c.app, c.room, c.rt, c.body));

// Scene / style / countdown
route('PUT', '/api/rooms/:code/scene', (c) => H.putScene(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/scene/settings', (c) => H.patchSceneSettings(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/style', (c) => H.patchStyle(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/countdown', (c) => H.postCountdown(c.app, c.room, c.rt, c.body));

// Music
route('PATCH', '/api/rooms/:code/music', (c) => H.patchMusic(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/music/bgm', (c) => H.postMusicBgm(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/music/voice', (c) => H.postMusicVoice(c.app, c.room, c.rt, c.body));

// Scoreboard
route('PATCH', '/api/rooms/:code/scoreboard', (c) => H.patchScoreboard(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/scoreboard/clock', (c) => H.postScoreboardClock(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/scoreboard/kill', (c) => H.postKill(c.app, c.room, c.rt, c.body));
route('DELETE', '/api/rooms/:code/scoreboard/kill/:id', (c) => H.deleteKill(c.app, c.room, c.rt, c.body, c.params));
route('PATCH', '/api/rooms/:code/scoreboard/banner', (c) => H.patchBanner(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/scoreboard/player', (c) => H.patchScoreboardPlayer(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/scoreboard/effect', (c) => H.postEffect(c.app, c.room, c.rt, c.body));

// Games / match
route('POST', '/api/rooms/:code/games/current/result', (c) => H.postResult(c.app, c.room, c.rt, c.body));
route('DELETE', '/api/rooms/:code/games/current/result', (c) => H.deleteResult(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/games/current/result', (c) => H.patchResult(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/match/finish', (c) => H.postMatchFinish(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/match', (c) => H.patchMatch(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/games/next', (c) => H.postGamesNext(c.app, c.room, c.rt, c.body));
route('PATCH', '/api/rooms/:code/games/:index', (c) => H.patchGame(c.app, c.room, c.rt, c.body, c.params));

// Postgame
route('PATCH', '/api/rooms/:code/postgame', (c) => H.patchPostgame(c.app, c.room, c.rt, c.body));
route('PUT', '/api/rooms/:code/postgame/team/:side/player/:playerId', (c) => H.putPostgamePlayer(c.app, c.room, c.rt, c.body, c.params));
route('POST', '/api/rooms/:code/postgame/reset', (c) => H.postPostgameReset(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/postgame/ocr', (c) => H.postPostgameOcr(c.app, c.room, c.rt, c.body));

// MVP
route('PATCH', '/api/rooms/:code/mvp', (c) => H.patchMvp(c.app, c.room, c.rt, c.body));
route('POST', '/api/rooms/:code/mvp/select', (c) => H.postMvpSelect(c.app, c.room, c.rt, c.body));

// ---------------- capture (采集监看：/api/capture/*，全局单例，不绑定房间) ----------------
function captureAuth(c) {
  const fallback = c.query.get('token') || (c.body && typeof c.body.token === 'string' ? c.body.token : '');
  c.app.capture._requireAuth(c.req, fallback);
}
route('GET', '/api/capture/state', (c) => { captureAuth(c); return c.app.capture.getState(); });
route('GET', '/api/capture/windows', async (c) => { captureAuth(c); return await c.app.capture.listWindows(); });
route('POST', '/api/capture/start', async (c) => { captureAuth(c); return await c.app.capture.start(c.body); });
route('POST', '/api/capture/stop', async (c) => { captureAuth(c); return await c.app.capture.stop(); });
route('POST', '/api/capture/key', (c) => { captureAuth(c); return c.app.capture.requestKey(); });
route('POST', '/api/capture/snap', async (c) => { captureAuth(c); return await c.app.capture.snap(); });
route('POST', '/api/capture/crop', async (c) => { captureAuth(c); return await c.app.capture.crop(c.body); });
route('GET', '/api/capture/shots', (c) => { captureAuth(c); return c.app.capture.listShots(); });
route('GET', '/api/capture/shots/:id', (c) => {
  captureAuth(c);
  const got = c.app.capture.readShotFile(c.params.id);
  if (!got) throw new ApiError(404, 'SHOT_NOT_FOUND', '截图不存在', { id: c.params.id });
  const headers = { 'Content-Type': 'image/png', 'Content-Length': String(got.buf.length), 'Cache-Control': 'private, max-age=31536000, immutable' };
  if (c.query.get('download')) headers['Content-Disposition'] = 'attachment; filename="' + got.shot.id + '.png"';
  c.res.writeHead(200, headers);
  c.res.end(got.buf);
  return undefined;
});
route('DELETE', '/api/capture/shots/:id', (c) => { captureAuth(c); return c.app.capture.deleteShot(c.params.id); });

// ---------------- PRO 开放接口管理（API Key / Webhook / 投递记录；受导演令牌或 OPENAPI_ADMIN_TOKEN 保护） ----------------
route('GET', '/api/openapi/overview', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.overview(); });
route('GET', '/api/openapi/keys', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.listKeys(); });
route('POST', '/api/openapi/keys', (c) => { c.app.openapi.requireAdmin(c.req); const r = c.app.openapi.createKey(c.body); return { __http: true, status: 201, body: r }; });
route('DELETE', '/api/openapi/keys/:id', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.deleteKey(c.params.id); });
route('GET', '/api/openapi/webhooks', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.listWebhooks(); });
route('POST', '/api/openapi/webhooks', (c) => { c.app.openapi.requireAdmin(c.req); const r = c.app.openapi.createWebhook(c.body); return { __http: true, status: 201, body: r }; });
route('PATCH', '/api/openapi/webhooks/:id', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.updateWebhook(c.params.id, c.body); });
route('DELETE', '/api/openapi/webhooks/:id', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.deleteWebhook(c.params.id); });
route('POST', '/api/openapi/webhooks/:id/test', async (c) => { c.app.openapi.requireAdmin(c.req); return await c.app.openapi.testWebhook(c.params.id); });
route('GET', '/api/openapi/deliveries', (c) => { c.app.openapi.requireAdmin(c.req); return c.app.openapi.listDeliveries(c.query.get('limit')); });

// ---------------- SSE ----------------
async function handleOpenSse(req, res, sse, requestId) {
  const room = app.rooms.get(sse.code);
  if (!room) { sendError(res, new ApiError(404, 'ROOM_NOT_FOUND', '房间不存在：' + sse.code, { code: sse.code }), requestId); return; }
  app.hub.addSse(req, res, room, { token: null, role: 'viewer', lastEventId: sse.lastEventId, filter: sse.filter });
}
async function handleOpenApi(req, res, method, pathname, u, requestId) {
  const out = app.openapi.handleOpen(req, method, pathname, u);
  if (out.publicBody !== undefined) { sendJson(res, 200, out.publicBody); return; }
  if (out.sse) { await handleOpenSse(req, res, out.sse, requestId); return; }
  if (out.dispatch) {
    // 开放接口用 API Key 鉴权后，代理到内部 /api 路由（等价于该房间的导演身份）。
    if (out.token) req.headers['x-director-token'] = out.token;
    await handleApi(req, res, method, out.dispatch, u, requestId);
    return;
  }
  throw new ApiError(404, 'NOT_FOUND', '接口不存在');
}
async function handleSse(req, res, code, u, requestId) {
  const room = app.rooms.get(code);
  if (!room) { sendError(res, new ApiError(404, 'ROOM_NOT_FOUND', '房间不存在：' + code, { code }), requestId); return; }
  const token = u.searchParams.get('token');
  const role = u.searchParams.get('role') || 'viewer';
  let lastEventId = u.searchParams.get('lastEventId');
  if (lastEventId === null && req.headers['last-event-id'] !== undefined) lastEventId = req.headers['last-event-id'];
  app.hub.addSse(req, res, room, { token, role, lastEventId });
}

// ---------------- static ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
};

const HOME_PLACEHOLDER = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>Arena Studio</title><style>body{margin:0;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#07101f;color:#e8f0ff;display:flex;min-height:100vh;align-items:center;justify-content:center}',
  '.card{max-width:620px;padding:36px 40px;border:1px solid #1e3a5f;border-radius:16px;background:#0c1930;line-height:1.7}code{background:#132747;padding:2px 6px;border-radius:6px}p{color:#9db4d6}</style></head><body><div class="card">',
  '<h1>Arena Studio 服务已启动</h1><p>前端页面（web/index.html）尚未就绪或未找到。API 服务正常：</p>',
  '<ul><li><a style="color:#5fb0ff" href="/api/health">/api/health</a></li><li><a style="color:#5fb0ff" href="/api/catalog/heroes">/api/catalog/heroes</a></li><li><a style="color:#5fb0ff" href="/api/rooms">/api/rooms</a></li></ul>',
  '<p>Overlay 入口：<code>/overlay/scene?room=CODE</code>（由 web/overlay.html 提供）。</p></div></body></html>',
].join('');

const OVERLAY_PLACEHOLDER = [
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>Arena Studio Overlay</title><style>html,body{margin:0;height:100%;background:transparent;color:#fff;font-family:system-ui,"Microsoft YaHei",sans-serif}',
  '#ph{display:flex;height:100%;align-items:center;justify-content:center;font-size:28px;letter-spacing:2px;text-shadow:0 2px 12px rgba(0,0,0,.6)}</style></head><body>',
  '<div id="ph">Arena Studio Overlay 页面尚未就绪（web/overlay.html 未找到）</div></body></html>',
].join('');

async function serveFile(req, res, filePath, { cacheControl = 'no-cache', head = false, extraHeaders = {} } = {}) {
  let st;
  try { st = await fsp.stat(filePath); } catch { return 'missing'; }
  if (!st.isFile()) return 'dir';
  const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
  const headers = {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': cacheControl, 'ETag': etag, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', ...extraHeaders,
  };
  const inm = req.headers['if-none-match'];
  if (inm && String(inm).split(',').map((s) => s.trim()).includes(etag)) { res.writeHead(304, headers); res.end(); return 'ok'; }
  headers['Content-Length'] = st.size;
  res.writeHead(200, headers);
  if (head) { res.end(); return 'ok'; }
  await new Promise((resolve) => {
    const stream = fs.createReadStream(filePath);
    let settled = false; const done = () => { if (settled) return; settled = true; resolve(); };
    stream.on('error', () => { try { res.destroy(); } catch {} done(); });
    res.on('close', () => { try { stream.destroy(); } catch {} done(); });
    stream.on('end', done);
    stream.pipe(res);
  });
  return 'ok';
}

async function handleStatic(req, res, method, pathname, requestId) {
  const head = method === 'HEAD';
  if (pathname === '/version.json' || pathname === '/maintenance.json') {
    const payload = Buffer.from(JSON.stringify({ version: SERVER_VERSION, maintenance: false, enabled: false, notice: '' }));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': payload.length, 'Cache-Control': 'no-store' });
    res.end(head ? undefined : payload);
    return;
  }
  if (pathname === '/assets' || pathname.startsWith('/assets/')) {
    let rel;
    try { rel = decodeURIComponent(pathname.slice('/assets'.length)); } catch { sendError(res, new ApiError(400, 'BAD_REQUEST', '路径编码非法'), requestId); return; }
    rel = rel.replace(/^\/+/, '');
    if (!rel) { sendError(res, new ApiError(404, 'ASSET_NOT_FOUND', '资源不存在'), requestId); return; }
    if (rel.includes('\0')) { sendError(res, new ApiError(400, 'BAD_REQUEST', '非法路径'), requestId); return; }
    const target = path.resolve(ASSETS_DIR, rel);
    if (target !== ASSETS_DIR && !target.startsWith(ASSETS_DIR + path.sep)) { sendError(res, new ApiError(400, 'BAD_REQUEST', '非法路径'), requestId); return; }
    const out = await serveFile(req, res, target, { cacheControl: 'public, max-age=31536000, immutable', head });
    if (out === 'ok') return;
    if (!res.headersSent) sendError(res, new ApiError(404, 'ASSET_NOT_FOUND', '资源不存在：' + pathname, { path: pathname }), requestId);
    return;
  }
  if (pathname === '/overlay' || pathname.startsWith('/overlay/')) {
    const file = path.join(WEB_DIR, 'overlay.html');
    if (fs.existsSync(file)) { const out = await serveFile(req, res, file, { cacheControl: 'no-cache', head }); if (out === 'ok') return; }
    const buf = Buffer.from(OVERLAY_PLACEHOLDER);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
    res.end(head ? undefined : buf);
    return;
  }
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { sendError(res, new ApiError(400, 'BAD_REQUEST', '路径编码非法'), requestId); return; }
  if (rel.includes('\0')) { sendError(res, new ApiError(400, 'BAD_REQUEST', '非法路径'), requestId); return; }
  if (rel === '/' || rel === '') rel = '/index.html';
  const target = path.resolve(WEB_DIR, '.' + (rel.startsWith('/') ? rel : '/' + rel));
  if (target !== WEB_DIR && !target.startsWith(WEB_DIR + path.sep)) { sendError(res, new ApiError(400, 'BAD_REQUEST', '非法路径'), requestId); return; }
  if (rel === '/index.html' && !fs.existsSync(target)) {
    const buf = Buffer.from(HOME_PLACEHOLDER);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
    res.end(head ? undefined : buf);
    return;
  }
  let out = await serveFile(req, res, target, { cacheControl: 'no-cache', head });
  if (out === 'dir') {
    const idx = path.join(target, 'index.html');
    out = await serveFile(req, res, idx, { cacheControl: 'no-cache', head });
  }
  if (out === 'ok') return;
  if (!res.headersSent) sendError(res, new ApiError(404, 'NOT_FOUND', '资源不存在：' + pathname), requestId);
}

// ---------------- request entry ----------------
async function handleRequest(req, res) {
  const requestId = 'req_' + crypto.randomBytes(6).toString('hex');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS);
  try {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') { handleOptions(res); return; }
    const u = new URL(req.url || '/', 'http://localhost');
    let pathname = u.pathname;
    try { pathname = decodeURI(pathname); } catch {}
    if (pathname === OPENAPI_PREFIX || pathname.startsWith(OPENAPI_PREFIX + '/')) {
      await handleOpenApi(req, res, method, pathname, u, requestId);
      return;
    }
    if (pathname.startsWith('/api/')) {
      const sm = /^\/api\/rooms\/([^/]+)\/events\/?$/.exec(pathname);
      if (sm && (method === 'GET' || method === 'HEAD')) { let sc; try { sc = decodeURIComponent(sm[1]).toUpperCase(); } catch { sendError(res, new ApiError(400, 'BAD_REQUEST', '路径编码非法'), requestId); return; } await handleSse(req, res, sc, u, requestId); return; }
      await handleApi(req, res, method, pathname, u, requestId);
      return;
    }
    if (method === 'GET' || method === 'HEAD') { await handleStatic(req, res, method, pathname, requestId); return; }
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    sendError(res, new ApiError(405, 'METHOD_NOT_ALLOWED', '该路径不支持 ' + method), requestId);
  } catch (err) {
    if (res.headersSent) { try { res.destroy(); } catch {} return; }
    if (err instanceof ApiError && err.allow) { res.setHeader('Allow', err.allow); }
    sendError(res, err, requestId);
  }
}

// ---------------- ticker (timers, transient overlays and drift correction) ----------------
const CLOCK_CHECKPOINT_MS = 5000;
let lastTimerBroadcast = 0;
let tickTimer = null;
function tick() {
  const now = Date.now();
  for (const room of [...app.rooms.values()]) {
    const game = room.games[room.currentGameIndex];
    if (!game) continue;
    if (game.bp && game.bp.timer) {
      const t = game.bp.timer;
      if (t.running && t.deadlineAt !== null && t.deadlineAt !== undefined && now >= t.deadlineAt) {
        timerExpire(t, now);
        app.commit(room, { type: 'bp.clock', action: 'expire', stepIndex: game.bp.stepIndex, phase: game.bp.phase });
      }
    }
    if (game.peak && game.peak.clock) {
      const t = game.peak.clock;
      if (t.running && t.deadlineAt !== null && t.deadlineAt !== undefined && now >= t.deadlineAt) {
        timerExpire(t, now);
        app.commit(room, { type: 'peak.clock', action: 'expire' });
      }
    }
    if (room.countdown) {
      const t = room.countdown;
      if (t.running && t.deadlineAt !== null && t.deadlineAt !== undefined && now >= t.deadlineAt) {
        timerExpire(t, now);
        app.commit(room, { type: 'countdown', action: 'expire', visible: t.visible, totalSec: t.totalSec });
      }
    }
    const sb = game.scoreboard;
    if (sb) {
      if (Array.isArray(sb.killFeed) && sb.killFeed.length) {
        const expired = sb.killFeed.filter((k) => k && k.expireAt <= now);
        if (expired.length) {
          const ids = expired.map((k) => k.id);
          sb.killFeed = sb.killFeed.filter((k) => k && k.expireAt > now);
          app.commit(room, { type: 'scoreboard.kill_expired', ids, id: ids[0], ttls: 0 });
        }
      }
      if (Array.isArray(sb.effects) && sb.effects.length) {
        const exp = sb.effects.filter((e) => e && (e.at + e.durationMs) <= now);
        if (exp.length) {
          const ids = exp.map((e) => e.id);
          sb.effects = sb.effects.filter((e) => e && (e.at + e.durationMs) > now);
          app.commit(room, { type: 'scoreboard.effect_expired', ids, id: ids[0] });
        }
      }
    }
  }
  // Active clocks advance without commits. Bound the rollback on an abrupt
  // stop without generating a revision or broadcasting a synthetic event.
  if (!store.pending && now - store.lastSavedAt >= CLOCK_CHECKPOINT_MS) {
    for (const room of app.rooms.values()) {
      if (hasRunningClock(room)) { app.scheduleSave(); break; }
    }
  }
  if (now - lastTimerBroadcast >= 30000 && app.hub) {
    lastTimerBroadcast = now;
    for (const room of app.rooms.values()) {
      const tm = app.hub.buildTimerMessage(room);
      if (tm) app.hub.broadcastTimer(room, tm);
    }
  }
}

// ---------------- bootstrap ----------------
// Finish recovery before creating services, listening or scheduling any write.
try {
  app.rooms = restoreRooms(store.load());
} catch (err) {
  safeLogError('[arena-studio] ' + err.message + '。启动已停止，原档未改写。请先备份并检查 ' + store.file);
  process.exit(1);
}
app.hub = new RealtimeHub(app);
app.capture = new CaptureService(app, { dataDir: DATA_DIR, rootDir: ROOT_DIR });
app.openapi = createOpenApi({ app, dataDir: DATA_DIR, version: SERVER_VERSION, authEnabled: AUTH_ENABLED, adminToken: process.env.OPENAPI_ADMIN_TOKEN || '' });
for (const room of app.rooms.values()) {
  // Undo stacks are process-local. Clear stale flags before the first patch baseline.
  const rt = app.runtime(room.code);
  rt.restoredRevision = room.revision;
  BP.refreshUndoFlags(room, rt, room.games[room.currentGameIndex]);
  rt.lastState = app.snapshot(room);
}

let lagMonitor = null;
function startLagMonitor() {
  let last = performance.now();
  lagMonitor = setInterval(() => {
    const t = performance.now();
    const lag = t - last - 500; last = t;
    if (lag > 0) lagMs = lagMs === 0 ? lag : lagMs * 0.7 + lag * 0.3;
  }, 500);
  if (lagMonitor.unref) lagMonitor.unref();
}

const server = http.createServer((req, res) => {
  // 客户端中途强杀（Edge/CDP 被 kill、overlay 刷新）时 req/res 可能触发 error/aborted；加空监听避免冒泡
  try { req.on('error', () => {}); } catch {}
  try { res.on('error', () => {}); } catch {}
  handleRequest(req, res).catch((err) => {
    if (res.headersSent) { try { res.destroy(); } catch {} return; }
    try { sendError(res, err, 'req_fatal'); } catch {}
  });
});
server.requestTimeout = 30000;
server.headersTimeout = 20000;
server.keepAliveTimeout = 65000;
server.on('upgrade', (req, socket, head) => {
  try {
    let isCapture = false;
    let isOpenWs = false;
    try { const pn = new URL(req.url || '/', 'http://localhost').pathname; isCapture = pn === '/ws/capture'; isOpenWs = pn === OPENAPI_PREFIX + '/ws'; } catch {}
    if (isCapture) app.capture.handleUpgrade(req, socket, head);
    else if (isOpenWs) app.hub.handleUpgrade(req, socket, head, { open: true, openVerify: (key) => app.openapi.verifyKey(key) });
    else app.hub.handleUpgrade(req, socket, head);
  } catch (e) { safeLogError('[arena-studio] upgrade error', e); try { socket.on('error', () => {}); } catch {} try { socket.destroy(); } catch {} }
});
server.on('clientError', (err, socket) => {
  try { socket.on('error', () => {}); } catch {}
  try { if (socket.writable && err && err.code !== 'ECONNRESET') socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); } catch { try { socket.destroy(); } catch {} }
});
let listening = false;
server.on('error', (err) => {
  // 只有启动期监听失败（EADDRINUSE）才退出；运行期任何 server 错误都只记录，绝不静默退出
  if (err && err.code === 'EADDRINUSE' && !listening) {
    safeLogError('[arena-studio] listen error: port ' + PORT + ' is already in use');
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 50).unref();
  } else {
    safeLogError('[arena-studio] server error (ignored, process kept alive)', err);
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { if (tickTimer) clearInterval(tickTimer); if (lagMonitor) clearInterval(lagMonitor); } catch {}
  try { app.hub.close(); } catch {}
  try { app.capture.close(); } catch {}
  try { if (app.openapi) app.openapi.close(); } catch {}
  // Drain in-flight requests before taking the final snapshot, with a bounded wait.
  const done = () => {
    try {
      store.flushSync();
    } catch (err) {
      safeLogError(`[arena-studio] ${signal}: state.json 最终保存失败 (${err.code || 'WRITE_FAILED'})，最新操作可能未保存。`);
      process.exit(1);
    }
    process.exit(0);
  };
  try { server.close(done); } catch { done(); }
  setTimeout(done, 800).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (e) => { safeLogError('[arena-studio] uncaughtException', e); });
process.on('unhandledRejection', (e) => { safeLogError('[arena-studio] unhandledRejection', e); });

server.listen(PORT, HOST, () => {
  listening = true;
  app.scheduleSave();
  tickTimer = setInterval(() => { try { tick(); } catch (e) { safeLogError('[arena-studio] tick error', e); } }, 200);
  startLagMonitor();
  const addr = server.address();
  const shownHost = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
  safeLog('[arena-studio] Arena Studio server listening on http://' + shownHost + ':' + (addr ? addr.port : PORT) + ' (host ' + HOST + ', data ' + DATA_DIR + ', restored rooms ' + app.rooms.size + ', auth ' + (app.authEnabled ? 'on' : 'off') + ')');
});
