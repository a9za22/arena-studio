// arena-studio server utilities (zero external dependencies)
import crypto from 'node:crypto';

export const LANES = ['top', 'jungle', 'mid', 'adc', 'support'];
export const LANE_CN = { top: '对抗路', jungle: '打野', mid: '中路', adc: '发育路', support: '游走' };
export const SIDES = ['blue', 'red'];
export const SCENES = ['blank', 'beside', 'starting', 'bp', 'peak', 'lineup', 'scoreboard', 'postgame', 'mvp', 'match'];
export const BO_VALUES = [1, 3, 5, 7, 9, 11, 13];
export const SIDE_SELECTS = ['loser', 'alternate', 'random', 'host'];
export const EFFECT_TYPES = ['kill', 'dragon', 'baron', 'pause', 'replay', 'custom'];
export const TRANSITIONS = ['fade', 'wipe', 'none'];
export const THEME_IDS_CONTRACT = ['theme-spring', 'theme-summer', 'theme-finals-dark', 'theme-challenger', 'theme-jade', 'theme-crimson', 'theme-cobalt'];
export const PLAYER_STAT_NUM_FIELDS = ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];

export const ERROR_STATUS = {
  BAD_REQUEST: 400, INVALID_JSON: 400, VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401, FORBIDDEN: 403,
  ROOM_NOT_FOUND: 404, NOT_FOUND: 404, HERO_NOT_FOUND: 404, TRACK_NOT_FOUND: 404, ASSET_NOT_FOUND: 404, GAME_NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405, PAYLOAD_TOO_LARGE: 413,
  REVISION_MISMATCH: 409, IDEMPOTENCY_CONFLICT: 409, ILLEGAL_TRANSITION: 409, INVALID_STATE: 409, ALREADY_STARTED: 409,
  NOT_STARTED: 409, TURN_MISMATCH: 409, NOT_BAN_STEP: 409, NOT_PICK_STEP: 409, HERO_UNAVAILABLE: 409,
  HERO_ALREADY_BANNED: 409, HERO_ALREADY_PICKED: 409, GLOBAL_BAN_FORBIDDEN: 409, GLOBAL_PICK_FORBIDDEN: 409,
  NOTHING_TO_UNDO: 409, NOTHING_TO_REDO: 409, NOT_ALL_PICKED: 409, NOT_SWAPPING: 409, INVALID_SWAP_ASSIGNMENT: 409,
  PEAK_NOT_ACTIVE: 409, PEAK_LOCKED: 409, PEAK_SLOT_EMPTY: 409, PEAK_ALREADY_REVEALED: 409, PEAK_INCOMPLETE: 409,
  POSTGAME_INCOMPLETE: 409, RULES_LOCKED: 409, GAME_IN_PROGRESS: 409, GAME_NOT_FINISHED: 409, GAME_ALREADY_FINISHED: 409,
  RESULT_ALREADY_RECORDED: 409, MATCH_FINISHED: 409, ROSTER_INCOMPLETE: 409,
  OCR_UNAVAILABLE: 501, FEATURE_DISABLED: 501, RATE_LIMITED: 429, INTERNAL_ERROR: 500,
};

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function fail(code, message, details) {
  const status = ERROR_STATUS[code] || 400;
  throw new ApiError(status, code, message || code, details);
}

export function validationError(fields, message) {
  // Contract §1.5 says details.fields items are {path,message}; handlers may build {field,message}.
  const norm = Array.isArray(fields)
    ? fields.map((f) => (f && typeof f === 'object' && !Array.isArray(f) && 'field' in f && !('path' in f) ? { path: f.field, ...f } : f))
    : fields;
  throw new ApiError(400, 'VALIDATION_ERROR', message || '字段校验失败', { fields: norm });
}

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function clone(v) {
  if (v === undefined) return undefined;
  return JSON.parse(JSON.stringify(v));
}

export function genId(prefix, bytes = 6) {
  return prefix + crypto.randomBytes(bytes).toString('hex');
}

export function randomCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  const aArr = Array.isArray(a), bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ak = Object.keys(a), bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

// RFC 7386 style diff: returns undefined when equal; arrays are replaced whole; removed keys become null.
export function diffMerge(prev, next) {
  if (prev === next) return undefined;
  const prevObj = isPlainObject(prev), nextObj = isPlainObject(next);
  if (prevObj && nextObj) {
    const out = {};
    let has = false;
    for (const k of Object.keys(next)) {
      if (next[k] === undefined) continue;
      if (!Object.prototype.hasOwnProperty.call(prev, k)) { out[k] = clone(next[k]); has = true; }
      else {
        const d = diffMerge(prev[k], next[k]);
        if (d !== undefined) { out[k] = d; has = true; }
      }
    }
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) continue;
      if (!Object.prototype.hasOwnProperty.call(next, k) || next[k] === undefined) { out[k] = null; has = true; }
    }
    return has ? out : undefined;
  }
  if (typeof prev === 'number' && typeof next === 'number' && Number.isNaN(prev) && Number.isNaN(next)) return undefined;
  const prevObjLike = prevObj || Array.isArray(prev);
  const nextObjLike = nextObj || Array.isArray(next);
  if (prevObjLike || nextObjLike) {
    if (deepEqual(prev, next)) return undefined;
    return next === undefined ? null : clone(next);
  }
  return next === undefined ? null : next;
}

// RFC 7386 merge patch applied in place on target
export function applyMergePatch(target, patch) {
  if (!isPlainObject(patch)) return clone(patch);
  const out = isPlainObject(target) ? target : {};
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (v === null) { delete out[k]; }
    else if (isPlainObject(v)) { out[k] = applyMergePatch(isPlainObject(out[k]) ? out[k] : {}, v); }
    else { out[k] = clone(v); }
  }
  return out;
}

// ---------------- Timers ----------------
// Stored fields: running, totalSec, deadlineAt, remainMs, updatedAt, expired (+ extras).
export function makeTimer(totalSec, now, extra = {}) {
  const sec = Math.max(0, Number(totalSec) || 0);
  return { running: false, totalSec: sec, deadlineAt: null, remainMs: Math.round(sec * 1000), updatedAt: now, expired: sec === 0, ...extra };
}

export function timerProject(t, now) {
  if (!t) return t;
  if (t.running && t.deadlineAt != null) {
    const rem = Math.max(0, t.deadlineAt - now);
    t.remainMs = Math.floor(rem);
  }
  t.expired = t.remainMs === 0;
  return t;
}

export function timerStart(t, now, sec) {
  if (sec != null) t.totalSec = Math.max(0, Number(sec) || 0);
  t.updatedAt = now;
  if (t.totalSec <= 0) { t.running = false; t.deadlineAt = null; t.remainMs = 0; t.expired = true; return t; }
  t.running = true; t.deadlineAt = now + t.totalSec * 1000; t.remainMs = t.totalSec * 1000; t.expired = false;
  return t;
}

export function timerPause(t, now) {
  if (!t) return t;
  if (t.running) {
    t.remainMs = Math.max(0, Math.floor((t.deadlineAt ?? now) - now));
    t.running = false; t.deadlineAt = null; t.updatedAt = now;
  }
  t.expired = t.remainMs === 0;
  return t;
}

export function timerResume(t, now) {
  if (!t) return t;
  if (!t.running && t.totalSec > 0) {
    const rem = t.remainMs > 0 ? t.remainMs : t.totalSec * 1000;
    t.running = true; t.deadlineAt = now + rem; t.remainMs = rem; t.expired = false; t.updatedAt = now;
  }
  return t;
}

export function timerReset(t, now) {
  if (!t) return t;
  t.running = false; t.deadlineAt = null; t.remainMs = Math.round(Math.max(0, t.totalSec) * 1000); t.expired = t.remainMs === 0; t.updatedAt = now;
  return t;
}

export function timerSet(t, sec, now) {
  t.totalSec = Math.max(0, Number(sec) || 0);
  t.running = false; t.deadlineAt = null; t.remainMs = Math.round(t.totalSec * 1000); t.expired = t.remainMs === 0; t.updatedAt = now;
  return t;
}

export function timerExpire(t, now) {
  t.running = false; t.deadlineAt = null; t.remainMs = 0; t.expired = true; t.updatedAt = now;
  return t;
}

export function num(v) { return typeof v === 'number' && Number.isFinite(v); }
export function isInt(v) { return typeof v === 'number' && Number.isInteger(v); }
export function isNonNegInt(v) { return isInt(v) && v >= 0; }
export function clamp01(v) { return Math.min(1, Math.max(0, v)); }

// Deterministic PRNG (mulberry32)
export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
