// Arena Studio — PRO 开放接口 (Open API v1): API Key 管理、/open/v1 代理、Webhook 签名推送、实时事件流。
// 零外部依赖；数据持久化到 DATA_DIR/openapi.json（API Key 仅保存 SHA-256 摘要）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApiError, validationError, isPlainObject } from './util.mjs';

export const OPENAPI_PREFIX = '/open/v1';
const STORE_FILE = 'openapi.json';
const KEY_PREFIX = 'arena_live_';
const MAX_DELIVERIES = 100;
const WEBHOOK_TIMEOUT_MS = 8000;
const RETRY_DELAYS_MS = [1200, 4000];
const MAX_WEBHOOK_ATTEMPTS = 3;
const MAX_BODY_LOG = 8000;

// 开放接口对外文档：覆盖代理到 /api 的全部房间/目录路由（与 server.mjs 路由表保持一致）。
const OPENAPI_ENDPOINTS = [
  { group: '系统', method: 'GET', path: '/health', desc: '健康检查（公开，无需密钥）' },
  { group: '系统', method: 'GET', path: '', desc: '接口索引、鉴权、事件与 Webhook 签名说明（公开）' },
  { group: '实时', method: 'GET', path: '/rooms/{code}/events', desc: 'SSE 事件流。鉴权用 ?key= 或 Authorization；?events=… 过滤；?lastEventId=… 续传（同步对 internal 路径同名）', auth: 'key-query' },
  { group: '实时', method: 'WS', path: '/open/v1/ws?key=…&room={code}', desc: 'WebSocket 事件流（升级前校验 key，失败 401）。?events=bp.*,scoreboard.kill 过滤；连接后先收 sync，再收 patch/timer/music.status/presence' },
  { group: '目录', method: 'GET', path: '/catalog', desc: '目录总览：heroes/spells/styles/music' },
  { group: '目录', method: 'GET', path: '/catalog/heroes', desc: '英雄目录（?q=&lane=）' },
  { group: '目录', method: 'GET', path: '/catalog/heroes/{id}', desc: '单个英雄资料' },
  { group: '目录', method: 'GET', path: '/catalog/spells', desc: '召唤师技能目录' },
  { group: '目录', method: 'GET', path: '/catalog/styles', desc: '主题/样式目录与默认主题' },
  { group: '目录', method: 'GET', path: '/catalog/music', desc: '音乐目录（?category=）' },
  { group: '房间', method: 'GET', path: '/rooms', desc: '房间列表（?status=&q=）' },
  { group: '房间', method: 'GET', path: '/rooms/{code}', desc: '完整房间状态快照' },
  { group: '房间', method: 'GET', path: '/rooms/{code}/state', desc: '完整房间状态快照（同 /rooms/{code}）' },
  { group: '房间', method: 'POST', path: '/rooms', desc: '创建房间（201）' },
  { group: '房间', method: 'PATCH', path: '/rooms/{code}', desc: '修改房间名称、赛事信息、赛制或样式' },
  { group: '房间', method: 'DELETE', path: '/rooms/{code}', desc: '删除房间（204）' },
  { group: '房间', method: 'POST', path: '/rooms/{code}/push', desc: '向全体连接重新推送当前状态' },
  { group: '队伍', method: 'PUT', path: '/rooms/{code}/teams', desc: '整队替换（两队）' },
  { group: '队伍', method: 'PATCH', path: '/rooms/{code}/teams', desc: '局部更新队伍' },
  { group: '队伍', method: 'PUT', path: '/rooms/{code}/teams/{side}', desc: '整队替换（单边）' },
  { group: '队伍', method: 'PATCH', path: '/rooms/{code}/teams/{side}', desc: '局部更新队伍（单边）' },
  { group: '队伍', method: 'POST', path: '/rooms/{code}/teams/swap', desc: '交换两队' },
  { group: '队伍', method: 'POST', path: '/rooms/{code}/teams/{side}/roster-swap', desc: '轮换首发/替补' },
  { group: '队伍', method: 'POST', path: '/rooms/{code}/teams/{side}/swap-lanes', desc: '交换两名选手分路' },
  { group: '队伍', method: 'POST', path: '/rooms/{code}/teams/{side}/subs', desc: '添加替补' },
  { group: '队伍', method: 'DELETE', path: '/rooms/{code}/teams/{side}/subs/{playerId}', desc: '移除替补' },
  { group: '队伍', method: 'PUT', path: '/rooms/{code}/teams/{side}/players/{playerId}', desc: '更新选手资料' },
  { group: 'BP', method: 'GET', path: '/rooms/{code}/bp', desc: '当前局 BP 状态（?gameIndex=）' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/start', desc: '开始 BP' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/preselect', desc: '预选英雄' },
  { group: 'BP', method: 'DELETE', path: '/rooms/{code}/bp/preselect', desc: '取消预选' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/lock', desc: '锁定' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/empty-ban', desc: '空 Ban' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/undo', desc: '撤销上一步' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/redo', desc: '重做' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/reset', desc: '重置当前局 BP' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/mirror', desc: '镜像 BP' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/swap', desc: '发起交换' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/swap/confirm', desc: '确认交换' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/swap/complete', desc: '完成交换' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/clock', desc: '控制 BP 计时器' },
  { group: 'BP', method: 'POST', path: '/rooms/{code}/bp/set-peak', desc: '设置巅峰对决模式' },
  { group: '巅峰对决', method: 'GET', path: '/rooms/{code}/peak', desc: '当前局巅峰对决状态' },
  { group: '巅峰对决', method: 'POST', path: '/rooms/{code}/peak/entry', desc: '录入巅峰对决英雄' },
  { group: '巅峰对决', method: 'PUT', path: '/rooms/{code}/peak/lineup', desc: '设置巅峰对决阵容' },
  { group: '巅峰对决', method: 'POST', path: '/rooms/{code}/peak/reveal', desc: '揭晓' },
  { group: '巅峰对决', method: 'POST', path: '/rooms/{code}/peak/reveal-next', desc: '逐一揭晓下一位' },
  { group: '巅峰对决', method: 'POST', path: '/rooms/{code}/peak/reset', desc: '重置' },
  { group: '巅峰对决', method: 'POST', path: '/rooms/{code}/peak/clock', desc: '控制计时器' },
  { group: '阵容', method: 'POST', path: '/rooms/{code}/lineup', desc: '提交或更新阵容' },
  { group: '直播', method: 'GET', path: '/rooms/{code}/scene', desc: '当前场景' },
  { group: '直播', method: 'PUT', path: '/rooms/{code}/scene', desc: '切换场景' },
  { group: '直播', method: 'PATCH', path: '/rooms/{code}/scene/settings', desc: '修改场景参数' },
  { group: '直播', method: 'PATCH', path: '/rooms/{code}/style', desc: '修改主题/样式' },
  { group: '直播', method: 'POST', path: '/rooms/{code}/countdown', desc: '控制赛前倒计时' },
  { group: '直播', method: 'GET', path: '/rooms/{code}/music', desc: '配乐与语音状态' },
  { group: '直播', method: 'PATCH', path: '/rooms/{code}/music', desc: '修改配乐状态/音量' },
  { group: '直播', method: 'POST', path: '/rooms/{code}/music/bgm', desc: '控制背景音乐' },
  { group: '直播', method: 'POST', path: '/rooms/{code}/music/voice', desc: '控制语音播报' },
  { group: '计分', method: 'GET', path: '/rooms/{code}/scoreboard', desc: '计分板状态' },
  { group: '计分', method: 'PATCH', path: '/rooms/{code}/scoreboard', desc: '更新比分、经济、击杀等计分板字段' },
  { group: '计分', method: 'POST', path: '/rooms/{code}/scoreboard/clock', desc: '控制对局计时' },
  { group: '计分', method: 'POST', path: '/rooms/{code}/scoreboard/kill', desc: '推送击杀提示' },
  { group: '计分', method: 'DELETE', path: '/rooms/{code}/scoreboard/kill/{id}', desc: '撤销击杀提示' },
  { group: '计分', method: 'PATCH', path: '/rooms/{code}/scoreboard/banner', desc: '更新数据横幅' },
  { group: '计分', method: 'PATCH', path: '/rooms/{code}/scoreboard/player', desc: '更新选手实时数据' },
  { group: '计分', method: 'POST', path: '/rooms/{code}/scoreboard/effect', desc: '触发全屏动效' },
  { group: '赛程', method: 'POST', path: '/rooms/{code}/games/current/result', desc: '录入当前局结果' },
  { group: '赛程', method: 'PATCH', path: '/rooms/{code}/games/current/result', desc: '修正当前局结果' },
  { group: '赛程', method: 'DELETE', path: '/rooms/{code}/games/current/result', desc: '撤销当前局结果' },
  { group: '赛程', method: 'POST', path: '/rooms/{code}/games/next', desc: '进入下一局' },
  { group: '赛程', method: 'PATCH', path: '/rooms/{code}/games/{index}', desc: '修改指定局的资料' },
  { group: '赛程', method: 'POST', path: '/rooms/{code}/match/finish', desc: '结束系列赛' },
  { group: '赛程', method: 'PATCH', path: '/rooms/{code}/match', desc: '修改系列赛信息' },
  { group: '赛后', method: 'GET', path: '/rooms/{code}/postgame', desc: '赛后数据' },
  { group: '赛后', method: 'PATCH', path: '/rooms/{code}/postgame', desc: '录入或更新赛后数据' },
  { group: '赛后', method: 'PUT', path: '/rooms/{code}/postgame/team/{side}/player/{playerId}', desc: '更新单个选手赛后数据' },
  { group: '赛后', method: 'POST', path: '/rooms/{code}/postgame/reset', desc: '重置赛后数据' },
  { group: '赛后', method: 'POST', path: '/rooms/{code}/postgame/ocr', desc: 'OCR 识别导入赛后数据' },
  { group: 'MVP', method: 'GET', path: '/rooms/{code}/mvp', desc: 'MVP 状态' },
  { group: 'MVP', method: 'PATCH', path: '/rooms/{code}/mvp', desc: '修改 MVP 设置' },
  { group: 'MVP', method: 'POST', path: '/rooms/{code}/mvp/select', desc: '选择本局 MVP' },
];
const ENDPOINTS = OPENAPI_ENDPOINTS.map((e) => ({ group: e.group, method: e.method, path: e.path.startsWith('/open/v1/') || e.path === '' || e.path === '/health' ? e.path : '/open/v1' + e.path, auth: e.path === '' || e.path === '/health' ? false : true, desc: e.desc, ...(e.auth ? { authVia: e.auth } : {}) }));

const EVENT_SUGGESTIONS = [
  '*', 'bp.*', 'peak.*', 'scoreboard.*', 'scene.change', 'style.update', 'room.update', 'music.update',
  'lineup.update', 'team.update', 'game.*', 'match.*', 'result.*', 'postgame.update', 'mvp.update', 'countdown'
];

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function rid(prefix, bytes = 8) { return prefix + crypto.randomBytes(bytes).toString('hex'); }
function isHttpsUrl(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (!t || t.length > 2000) return false;
  let u;
  try { u = new URL(t); } catch { return false; }
  return u.protocol === 'http:' || u.protocol === 'https:';
}
function validateEvents(evs) {
  if (!Array.isArray(evs) || evs.length === 0) return { error: 'events 必须为非空字符串数组（如 ["*"] 或 ["bp.*","scoreboard.kill"]）' };
  if (evs.length > 32) return { error: 'events 最多 32 项' };
  const out = [];
  for (const raw of evs) {
    if (typeof raw !== 'string') return { error: 'events 每项必须为字符串' };
    const s = raw.trim();
    if (!s || s.length > 48 || !/^[A-Za-z0-9_.*-]+$/.test(s)) return { error: 'events 项不合法（允许字母数字与 _ . - *，最长 48）' };
    if (!out.includes(s)) out.push(s);
  }
  if (!out.length) return { error: 'events 不能为空' };
  return { value: out };
}
function matchEvent(patterns, evType) {
  if (!Array.isArray(patterns)) return false;
  for (const p of patterns) {
    if (typeof p !== 'string') continue;
    if (p === '*') return true;
    if (p === evType) return true;
    if (p === 'state.patch') return true;
    if (p.endsWith('*') && evType.startsWith(p.slice(0, -1))) return true;
  }
  return false;
}
function parseFilterCsv(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const arr = v.split(',').map((s) => s.trim()).filter(Boolean);
  return arr.length ? arr.slice(0, 32) : null;
}
function delay(ms, register) { return new Promise((resolve) => { const t = setTimeout(() => { register.delete(t); resolve(); }, ms); if (t.unref) t.unref(); register.set(t, resolve); }); }

const AUTH_DOC = {
  type: 'bearer',
  header: 'Authorization: Bearer <API Key>',
  alternateHeaders: ['X-API-Key: <API Key>'],
  queryParams: { sse: 'key', websocket: 'key' },
  note: 'API Key 形如 arena_live_…，仅在创建时完整返回一次；服务端只保存 SHA-256 摘要。密钥对所有房间拥有完整的房间管理与直播控制权限（不含本机采集设备控制）。'
};
const WEBHOOK_DOC = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'User-Agent': 'Arena-Studio-OpenAPI/v1', 'X-Arena-Event': 'state.patch', 'X-Arena-Event-Type': '<event.type>', 'X-Arena-Delivery': '<delivery id>', 'X-Arena-Signature': 'sha256=<hex>' },
  signature: 'X-Arena-Signature = "sha256=" + HMAC-SHA256(rawRequestBody, webhook.secret) 的十六进制摘要；请用原始请求体字节验签。',
  payload: { id: 'evt_…', event: 'state.patch', eventType: '<event.type>', room: '<房间码>', revision: 123, serverTime: 1700000000000, createdAt: 1700000000000, data: { patch: {}, event: {}, full: true, result: {} } },
  retry: '非 2xx 或超时（8 秒）自动重试，最多 3 次（间隔约 1.2s、4s）；不跟随重定向；最近 100 条投递记录可在控制台查看。',
  matching: 'events 支持 "*"、精确事件名（如 scoreboard.kill）与前缀通配（如 "bp.*"）；"state.patch" 也视为匹配全部状态提交事件。'
};
const EVENTS_DOC = {
  transport: { sse: ['sync', 'patch', 'timer', 'music.status', 'presence'], websocket: ['sync', 'patch', 'timer', 'music.status', 'presence'], note: 'SSE 的 patch 事件带 id=revision，可将 lastEventId 或 Last-Event-ID 用于断线续传；timer/music.status 为瞬态消息。' },
  commitTypes: EVENT_SUGGESTIONS.filter((s) => s !== '*'),
  webhook: 'Webhook 仅在房间状态提交（state.patch）时触发；timer/music/presence 等瞬态消息只走 SSE/WebSocket。房间首次创建（room.create）为静默提交，不广播也不触发 Webhook。'
};

export class OpenApi {
  constructor({ app, dataDir, version = '0.0.0', authEnabled = false, adminToken = '' }) {
    this.app = app;
    this.version = version;
    this.authEnabled = !!authEnabled;
    this.adminToken = adminToken || '';
    this.dir = path.resolve(dataDir || '.');
    this.file = path.join(this.dir, STORE_FILE);
    this.keys = [];
    this.webhooks = [];
    this.deliveries = [];
    this._saveTimer = null;
    this._sleepers = new Map();
    this._active = new Set();
    this._closed = false;
    this._load();
  }

  // ---------- storage ----------
  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && Array.isArray(raw.keys)) this.keys = raw.keys.filter((k) => k && typeof k.id === 'string' && typeof k.hash === 'string' && typeof k.prefix === 'string');
      if (raw && Array.isArray(raw.webhooks)) this.webhooks = raw.webhooks.filter((w) => w && typeof w.id === 'string' && typeof w.url === 'string');
      if (raw && Array.isArray(raw.deliveries)) {
        this.deliveries = raw.deliveries.slice(0, MAX_DELIVERIES);
        const now = Date.now();
        for (const d of this.deliveries) {
          if (d && (d.status === 'pending' || d.status === 'retrying')) { d.status = 'failed'; d.error = d.error || '服务重启，投递中断'; if (!d.finishedAt) d.finishedAt = now; }
        }
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') { try { console.error('[arena-studio] failed to load openapi.json:', e.message || e); } catch {} }
      this.keys = []; this.webhooks = []; this.deliveries = [];
    }
  }
  _saveNow() {
    try {
      if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = this.file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, keys: this.keys, webhooks: this.webhooks, deliveries: this.deliveries }, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) { try { console.error('[arena-studio] failed to save openapi.json:', e.message || e); } catch {} }
  }
  _scheduleSave() {
    if (this._closed) return;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => { this._saveTimer = null; this._saveNow(); }, 120);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }
  close() {
    if (this._closed) return;
    this._closed = true;
    for (const [t, resolve] of this._sleepers) { try { clearTimeout(t); } catch {} try { resolve(); } catch {} }
    this._sleepers.clear();
    for (const ctrl of [...this._active]) { try { ctrl.abort(); } catch {} }
    this._active.clear();
    this._saveNow();
  }

  // ---------- auth ----------
  requireAdmin(req) {
    if (!this.authEnabled) return;
    if (this.adminToken) {
      const a = String(req.headers['x-openapi-admin-token'] || '').trim();
      const b = 'Bearer ' + this.adminToken;
      const auth = String(req.headers.authorization || '').trim();
      if (a && a === this.adminToken) return;
      if (auth && auth === b) return;
    }
    let presented = String(req.headers['x-director-token'] || '').trim();
    if (!presented && /^Bearer\s+/i.test(String(req.headers.authorization || ''))) presented = String(req.headers.authorization).replace(/^Bearer\s+/i, '').trim();
    if (presented) {
      for (const room of this.app.rooms.values()) {
        const a = Buffer.from(presented); const b = Buffer.from(String(room.directorToken || ''));
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) return;
      }
    }
    throw new ApiError(401, 'UNAUTHORIZED', '开放接口管理需要导演令牌（X-Director-Token）或 OPENAPI_ADMIN_TOKEN');
  }
  _extractKey(req, u) {
    const auth = req.headers.authorization;
    if (typeof auth === 'string') { const m = /^Bearer\s+(.+)$/i.exec(auth.trim()); if (m) return m[1].trim(); }
    const xkey = req.headers['x-api-key'];
    if (typeof xkey === 'string' && xkey.trim()) return xkey.trim();
    const qk = u && u.searchParams ? u.searchParams.get('key') : null;
    if (qk) return qk.trim();
    return '';
  }
  verifyKey(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 200) return null;
    const h = sha256(raw);
    const hb = Buffer.from(h, 'hex');
    let matched = null;
    for (const k of this.keys) {
      let kb;
      try { kb = Buffer.from(String(k.hash || ''), 'hex'); } catch { continue; }
      if (kb.length === hb.length && crypto.timingSafeEqual(kb, hb)) { matched = k; break; }
    }
    if (!matched) return null;
    const now = Date.now();
    if (!matched.lastUsedAt || now - matched.lastUsedAt > 3000) { matched.lastUsedAt = now; this._scheduleSave(); }
    return matched;
  }
  authenticate(req, u) {
    const raw = this._extractKey(req, u);
    if (!raw) throw new ApiError(401, 'UNAUTHORIZED', '缺少 API Key：请使用 Authorization: Bearer <key>（SSE/WebSocket 可改用 ?key=<key>）');
    const k = this.verifyKey(raw);
    if (!k) throw new ApiError(401, 'UNAUTHORIZED', 'API Key 无效或已被删除');
    return k;
  }

  // ---------- API keys ----------
  _publicKey(k) { return { id: k.id, name: k.name, prefix: k.prefix + '…', createdAt: k.createdAt, lastUsedAt: k.lastUsedAt || null }; }
  listKeys() { return { items: this.keys.map((k) => this._publicKey(k)), total: this.keys.length }; }
  createKey(body) {
    if (!isPlainObject(body)) validationError(['body'], '请求体必须为对象');
    const nameRaw = body.name === undefined ? '' : body.name;
    if (typeof nameRaw !== 'string') validationError(['name'], '密钥名称必须为字符串');
    const name = nameRaw.trim();
    if (name.length > 80) validationError(['name'], '密钥名称不能超过 80 字');
    const raw = KEY_PREFIX + crypto.randomBytes(24).toString('hex');
    const rec = { id: rid('key_', 6), name: name || '未命名密钥', prefix: raw.slice(0, 16), hash: sha256(raw), createdAt: Date.now(), lastUsedAt: null };
    this.keys.unshift(rec);
    this._scheduleSave();
    return { key: raw, record: this._publicKey(rec) };
  }
  deleteKey(id) {
    const idx = this.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new ApiError(404, 'KEY_NOT_FOUND', 'API Key 不存在：' + id);
    this.keys.splice(idx, 1);
    this._scheduleSave();
    return { deleted: true, id };
  }

  // ---------- webhooks ----------
  _publicWebhook(w) {
    return { id: w.id, url: w.url, events: Array.isArray(w.events) ? w.events.slice() : ['*'], description: w.description || '', enabled: w.enabled !== false, secret: w.secret, createdAt: w.createdAt, updatedAt: w.updatedAt || w.createdAt };
  }
  _webhookFields(body, existing) {
    if (!isPlainObject(body)) validationError(['body'], '请求体必须为对象');
    const out = {};
    const partial = !!existing;
    if (!partial || body.url !== undefined) {
      if (!isHttpsUrl(body.url)) validationError(['url'], 'url 必须为合法的 http/https 地址（最长 2000 字符）');
      out.url = body.url.trim();
    }
    if (!partial || body.events !== undefined) {
      const evs = body.events === undefined ? ['*'] : body.events;
      const checked = validateEvents(evs);
      if (checked.error) validationError(['events'], checked.error);
      out.events = checked.value;
    }
    if (!partial || body.description !== undefined) {
      const d = body.description === undefined ? '' : body.description;
      if (typeof d !== 'string' || d.length > 200) validationError(['description'], 'description 必须为不超过 200 字的字符串');
      out.description = d;
    }
    if (!partial || body.enabled !== undefined) {
      const en = body.enabled === undefined ? true : body.enabled;
      if (typeof en !== 'boolean') validationError(['enabled'], 'enabled 必须为布尔值');
      out.enabled = en;
    }
    if (body.secret !== undefined) {
      if (typeof body.secret !== 'string' || body.secret.length < 8 || body.secret.length > 128 || /[\r\n]/.test(body.secret)) validationError(['secret'], 'secret 必须为 8–128 字符且不含换行的字符串（可留空自动生成）');
      out.secret = body.secret;
    }
    return out;
  }
  listWebhooks() { return { items: this.webhooks.map((w) => this._publicWebhook(w)), total: this.webhooks.length }; }
  createWebhook(body) {
    const f = this._webhookFields(body, null);
    const now = Date.now();
    const rec = { id: rid('whk_', 6), url: f.url, events: f.events, description: f.description, enabled: f.enabled, secret: f.secret || ('whsec_' + crypto.randomBytes(24).toString('hex')), createdAt: now, updatedAt: now };
    this.webhooks.unshift(rec);
    this._scheduleSave();
    return { record: this._publicWebhook(rec) };
  }
  updateWebhook(id, body) {
    const w = this.webhooks.find((x) => x.id === id);
    if (!w) throw new ApiError(404, 'WEBHOOK_NOT_FOUND', 'Webhook 不存在：' + id);
    const f = this._webhookFields(body, w);
    for (const k of Object.keys(f)) w[k] = f[k];
    w.updatedAt = Date.now();
    this._scheduleSave();
    return { record: this._publicWebhook(w) };
  }
  deleteWebhook(id) {
    const idx = this.webhooks.findIndex((x) => x.id === id);
    if (idx < 0) throw new ApiError(404, 'WEBHOOK_NOT_FOUND', 'Webhook 不存在：' + id);
    this.webhooks.splice(idx, 1);
    this._scheduleSave();
    return { deleted: true, id };
  }
  listDeliveries(limit) {
    let n = Number(limit);
    if (!Number.isFinite(n) || n <= 0) n = 50;
    n = Math.min(Math.floor(n), MAX_DELIVERIES);
    return { items: this.deliveries.slice(0, n), total: this.deliveries.length };
  }

  // ---------- webhook delivery ----------
  _pushDelivery(d) {
    this.deliveries.unshift(d);
    if (this.deliveries.length > MAX_DELIVERIES) this.deliveries.length = MAX_DELIVERIES;
  }
  publish(room, msg) {
    if (!room || !msg) return;
    const ev = msg.event && typeof msg.event === 'object' ? msg.event : { type: 'update' };
    const evType = String(ev.type || 'update');
    for (const wh of this.webhooks) {
      if (wh.enabled === false) continue;
      if (!matchEvent(wh.events, evType)) continue;
      const now = Date.now();
      const payload = { id: rid('evt_', 8), event: 'state.patch', eventType: evType, room: room.code, revision: msg.revision, serverTime: msg.serverTime, createdAt: now, data: { patch: msg.patch === undefined ? null : msg.patch, event: ev } };
      if (msg.full) payload.data.full = true;
      if (msg.result !== undefined) payload.data.result = msg.result;
      this._enqueue(wh, payload);
    }
  }
  _enqueue(wh, payload) {
    const d = { id: payload.id, webhookId: wh.id, url: wh.url, event: payload.event, eventType: payload.eventType, room: payload.room, revision: payload.revision, status: 'pending', attempts: 0, statusCode: null, error: null, durationMs: null, createdAt: Date.now(), finishedAt: null };
    this._pushDelivery(d);
    this._runDelivery(d, { id: wh.id, url: wh.url, secret: wh.secret }, JSON.stringify(payload), { event: payload.event, eventType: payload.eventType, maxAttempts: MAX_WEBHOOK_ATTEMPTS }).catch(() => {});
  }
  async testWebhook(id) {
    const wh = this.webhooks.find((x) => x.id === id);
    if (!wh) throw new ApiError(404, 'WEBHOOK_NOT_FOUND', 'Webhook 不存在：' + id);
    const now = Date.now();
    const d = { id: rid('evt_', 8), webhookId: wh.id, url: wh.url, event: 'webhook.test', eventType: 'webhook.test', room: null, revision: null, status: 'pending', attempts: 0, statusCode: null, error: null, durationMs: null, createdAt: now, finishedAt: null };
    this._pushDelivery(d);
    const payload = { id: d.id, event: 'webhook.test', eventType: 'webhook.test', room: null, revision: null, serverTime: now, createdAt: now, data: { message: 'Arena Studio Webhook 测试事件', webhookId: wh.id } };
    await this._runDelivery(d, { id: wh.id, url: wh.url, secret: wh.secret }, JSON.stringify(payload), { event: 'webhook.test', eventType: 'webhook.test', maxAttempts: 1 });
    return { delivery: { ...d } };
  }
  async _runDelivery(d, target, text, { event = 'state.patch', eventType = 'update', maxAttempts = 1 } = {}) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this._closed) { d.status = 'failed'; d.error = '服务正在关闭，投递中止'; d.finishedAt = Date.now(); return d; }
      d.attempts = attempt;
      d.status = attempt > 1 ? 'retrying' : 'pending';
      const t0 = Date.now();
      let statusCode = null; let errMsg = null;
      const ctrl = new AbortController();
      const to = setTimeout(() => { try { ctrl.abort(); } catch {} }, WEBHOOK_TIMEOUT_MS);
      if (to.unref) to.unref();
      this._active.add(ctrl);
      try {
        const sig = crypto.createHmac('sha256', target.secret).update(text).digest('hex');
        const res = await fetch(target.url, {
          method: 'POST', redirect: 'manual', signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json', 'User-Agent': 'Arena-Studio-OpenAPI/v1',
            'X-Arena-Event': event, 'X-Arena-Event-Type': eventType, 'X-Arena-Delivery': d.id, 'X-Arena-Signature': 'sha256=' + sig
          },
          body: text
        });
        statusCode = res.status;
        try { if (res.body && res.body.cancel) await res.body.cancel(); } catch {}
        if (statusCode < 200 || statusCode >= 300) errMsg = 'HTTP ' + statusCode;
      } catch (e) {
        errMsg = this._closed ? '服务正在关闭，投递中止' : (e && e.name === 'AbortError' ? '请求超时（' + WEBHOOK_TIMEOUT_MS + 'ms）' : (e && e.message ? e.message : String(e)));
      } finally {
        clearTimeout(to);
        this._active.delete(ctrl);
      }
      d.statusCode = statusCode; d.error = errMsg; d.durationMs = Math.max(0, Date.now() - t0);
      if (!errMsg) { d.status = 'success'; d.finishedAt = Date.now(); this._scheduleSave(); return d; }
      if (attempt >= maxAttempts) { d.status = 'failed'; d.finishedAt = Date.now(); this._scheduleSave(); return d; }
      d.status = 'retrying'; d.finishedAt = null;
      this._scheduleSave();
      const waitMs = RETRY_DELAYS_MS[attempt - 1] ?? 2000;
      await delay(waitMs, this._sleepers);
    }
    return d;
  }

  // ---------- docs / overview ----------
  overview() {
    return {
      openapi: 'v1', version: this.version, service: 'Arena Studio', basePath: OPENAPI_PREFIX,
      adminAuthRequired: this.authEnabled, hasAdminToken: !!this.adminToken,
      counts: { keys: this.keys.length, webhooks: this.webhooks.length, deliveries: this.deliveries.length },
      events: EVENT_SUGGESTIONS, endpoints: ENDPOINTS, authentication: AUTH_DOC, webhook: WEBHOOK_DOC, eventDocs: EVENTS_DOC,
      serverTime: Date.now()
    };
  }

  // ---------- /open/v1 dispatcher ----------
  handleOpen(req, method, pathname, u) {
    let sub = pathname;
    if (sub === OPENAPI_PREFIX || sub === OPENAPI_PREFIX + '/') sub = '/';
    else if (sub.startsWith(OPENAPI_PREFIX + '/')) sub = sub.slice(OPENAPI_PREFIX.length);
    else throw new ApiError(404, 'NOT_FOUND', '接口不存在');
    const isRead = method === 'GET' || method === 'HEAD';
    if (sub === '/' || sub === '/health') {
      if (!isRead) { const e = new ApiError(405, 'METHOD_NOT_ALLOWED', '该路径仅支持 GET/HEAD'); e.allow = 'GET, HEAD'; throw e; }
      const body = sub === '/health'
        ? { status: 'ok', service: 'arena-studio', openapi: 'v1', version: this.version, serverTime: Date.now() }
        : { openapi: 'v1', service: 'Arena Studio', version: this.version, basePath: OPENAPI_PREFIX, authentication: AUTH_DOC, webhook: WEBHOOK_DOC, eventDocs: EVENTS_DOC, events: EVENT_SUGGESTIONS, endpoints: ENDPOINTS };
      return { publicBody: body };
    }
    this.authenticate(req, u);
    const sm = /^\/rooms\/([^/]+)\/events\/?$/.exec(sub);
    if (sm && isRead) {
      let code;
      try { code = decodeURIComponent(sm[1]).toUpperCase(); } catch { throw new ApiError(400, 'BAD_REQUEST', '房间码编码非法'); }
      let lastEventId = u.searchParams.get('lastEventId');
      if (lastEventId === null && req.headers['last-event-id'] !== undefined) lastEventId = String(req.headers['last-event-id']);
      return { sse: { code, lastEventId, filter: parseFilterCsv(u.searchParams.get('events')) } };
    }
    if (sub === '/rooms' || sub.startsWith('/rooms/') || sub === '/catalog' || sub.startsWith('/catalog/')) {
      let token = null;
      const m = /^\/rooms\/([^/]+)/.exec(sub);
      if (m) {
        let code; try { code = decodeURIComponent(m[1]).toUpperCase(); } catch { code = m[1]; }
        const room = this.app.rooms.get(code);
        if (room) token = room.directorToken;
      }
      return { dispatch: '/api' + sub, token };
    }
    throw new ApiError(404, 'OPENAPI_ROUTE_NOT_FOUND', '开放接口路径不存在：' + method + ' ' + pathname + '（可用范围：/open/v1/rooms*、/open/v1/catalog*；索引见 GET /open/v1）');
  }
}

export function createOpenApi(opts) { return new OpenApi(opts); }
export function openApiMatchEvent(patterns, evType) { return matchEvent(patterns, evType); }
export function openApiParseFilter(v) { return parseFilterCsv(v); }
