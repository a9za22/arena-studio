// WebSocket (RFC6455) + SSE realtime hub for Arena Studio.
import crypto from 'node:crypto';
import { timerProject, SIDES } from './util.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 64 * 1024;
const MAX_BUFFER = 256 * 1024;
const BACKPRESSURE_LIMIT = 1024 * 1024;
const PING_INTERVAL_MS = 15000;
const IDLE_TIMEOUT_MS = 60000;
const JOIN_TIMEOUT_MS = 10000;

function encodeFrame(opcode, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = buf.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeUInt32BE(Math.floor(len / 4294967296), 2); header.writeUInt32BE(len >>> 0, 6); }
  header[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([header, buf]);
}

function closePayload(code, reason) {
  let r = Buffer.from(String(reason || ''), 'utf8');
  if (r.length > 123) r = r.subarray(0, 123);
  const b = Buffer.alloc(2 + r.length);
  b.writeUInt16BE(code, 0);
  r.copy(b, 2);
  return b;
}

export class RealtimeHub {
  constructor(app) {
    this.app = app;
    this.wsClients = new Set();
    this.sseClients = new Set();
    this.timer = setInterval(() => this._pulse(), PING_INTERVAL_MS);
    if (this.timer.unref) this.timer.unref();
  }

  close() {
    clearInterval(this.timer);
    for (const c of [...this.wsClients]) { try { this._wsClose(c, 1001, 'server shutdown'); } catch {} }
    for (const s of [...this.sseClients]) { try { clearInterval(s.hb); s.res.end(); } catch {} }
    this.wsClients.clear(); this.sseClients.clear();
  }

  _pulse() {
    const now = Date.now();
    for (const c of [...this.wsClients]) {
      try {
        if (!c.socket || c.socket.destroyed) { this._removeWs(c); continue; }
        if (now - c.lastActivity > IDLE_TIMEOUT_MS) { this._wsClose(c, 4002, 'idle timeout'); continue; }
        if (!c.joined && c.joinDeadline && now > c.joinDeadline) { this._wsClose(c, 4001, 'join timeout'); continue; }
        c.socket.write(encodeFrame(0x9, Buffer.alloc(0)));
      } catch { try { this._removeWs(c); } catch {} }
    }
  }

  // ---------- WebSocket ----------
  handleUpgrade(req, socket, head, opts = {}) {
    // 最先挂上空 error 监听：升级阶段（含写 101 之前/之后）任何 socket 错误都不得冒泡为 uncaughtException
    socket.on('error', () => {});
    try {
      this._handleUpgradeInner(req, socket, head, opts || {});
    } catch (e) {
      try { socket.destroy(); } catch {}
    }
  }

  _rejectUpgrade(socket, status, code, message) {
    try {
      const body = JSON.stringify({ error: { code, message } });
      socket.write('HTTP/1.1 ' + status + ' ' + (status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Bad Request') + '\r\nContent-Type: application/json; charset=utf-8\r\nConnection: close\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
      socket.end();
    } catch { try { socket.destroy(); } catch {} }
  }

  _handleUpgradeInner(req, socket, head, opts = {}) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
    const isOpen = !!opts.open;
    const expectedPath = isOpen ? '/open/v1/ws' : '/ws';
    if (url.pathname !== expectedPath) { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    const q = url.searchParams;
    // PRO 开放接口：升级前先验证 API Key（?key= 或 Authorization: Bearer），失败直接 401 不升级。
    if (isOpen) {
      let rawKey = q.get('key') || '';
      const auth = req.headers && req.headers.authorization;
      if (!rawKey && typeof auth === 'string') { const m = /^Bearer\s+(.+)$/i.exec(auth.trim()); if (m) rawKey = m[1].trim(); }
      if (!rawKey) { this._rejectUpgrade(socket, 401, 'UNAUTHORIZED', '缺少 API Key：请在握手 URL 使用 ?key=<key> 或 Authorization: Bearer <key>'); return; }
      let verified = null;
      try { verified = typeof opts.openVerify === 'function' ? opts.openVerify(rawKey) : null; } catch { verified = null; }
      if (!verified) { this._rejectUpgrade(socket, 401, 'UNAUTHORIZED', 'API Key 无效或已被删除'); return; }
      const code = String(q.get('room') || '').trim().toUpperCase();
      if (!code) { this._rejectUpgrade(socket, 400, 'BAD_REQUEST', '缺少 room 参数（/open/v1/ws?key=…&room=<房间码>）'); return; }
      if (!this.app.rooms.has(code)) { this._rejectUpgrade(socket, 404, 'ROOM_NOT_FOUND', '房间不存在：' + code); return; }
    }
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    if (!key || upgrade !== 'websocket') { socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay(true);
    // 开放接口连接固定为只读 viewer，忽略 URL 中的 role/token；events 支持逗号分隔，"*" 或省略代表全部。
    const eventsParam = isOpen ? String(q.get('events') || '').trim() : '';
    const openFilter = isOpen && eventsParam ? eventsParam.split(',').map((s) => s.trim()).slice(0, 32).filter(Boolean) : null;
    const client = {
      socket, id: 'ws_' + crypto.randomBytes(6).toString('hex'), room: null, rt: null,
      role: isOpen ? 'viewer' : (q.get('role') || 'viewer'), clientId: q.get('clientId') || null,
      filter: openFilter && openFilter.length ? openFilter : null, joined: false, lastActivity: Date.now(), closed: false,
      joinDeadline: null, buffer: Buffer.alloc(0), lastRevision: q.has('lastRevision') ? Number(q.get('lastRevision')) : null,
      token: isOpen ? null : (q.get('token') || null), lastPresenceKey: null, openApi: isOpen,
      remote: (req.socket && req.socket.remoteAddress) || '',
    };
    if (!['director', 'viewer', 'overlay'].includes(client.role)) client.role = 'viewer';
    this.wsClients.add(client);
    socket.on('data', (chunk) => { try { this._onData(client, chunk); } catch (e) { try { this._wsClose(client, 1011, 'internal error'); } catch {} } });
    socket.on('error', () => { try { this._removeWs(client); } catch {} });
    socket.on('close', () => { try { this._removeWs(client); } catch {} });
    socket.on('end', () => { try { this._removeWs(client); } catch {} });
    const roomCode = q.get('room');
    if (roomCode) {
      const room = this.app.rooms.get(String(roomCode).toUpperCase());
      if (!room) { this._wsClose(client, 4004, 'room not found'); return; }
      const err = this._checkJoinAuth(room, client.role, client.token);
      if (err) { this._wsSend(client, { type: 'error', code: err.code, message: err.message }); this._wsClose(client, 4003, err.code); return; }
      this._attach(client, room);
    } else {
      client.joinDeadline = Date.now() + JOIN_TIMEOUT_MS;
    }
    if (head && head.length) { try { this._onData(client, head); } catch (e) { try { this._wsClose(client, 1011, 'internal error'); } catch {} } }
  }

  _checkJoinAuth(room, role, token) {
    if (!this.app.authEnabled) return null;
    if (role === 'director') {
      if (!token) return { code: 'UNAUTHORIZED', message: '导演连接需要 token' };
      if (token !== room.directorToken) return { code: 'FORBIDDEN', message: 'token 无效' };
    }
    return null;
  }

  _attach(client, room) {
    const rt = this.app.runtime(room);
    client.room = room.code; client.rt = rt; client.joined = true; client.joinDeadline = null;
    rt.wsClients.add(client);
    this._sendSync(client, room);
    this._broadcastPresence(room);
  }

  _wsSend(client, obj) {
    if (client.closed || !client.socket || client.socket.destroyed) return false;
    try {
      if (client.socket.writableLength > BACKPRESSURE_LIMIT) { client.socket.destroy(); this._removeWs(client); return false; }
      client.socket.write(encodeFrame(0x1, JSON.stringify(obj)));
      return true;
    } catch { this._removeWs(client); return false; }
  }

  _wsClose(client, code, reason) {
    if (client.closed) return;
    client.closed = true;
    try { if (client.socket && !client.socket.destroyed) { client.socket.write(encodeFrame(0x8, closePayload(code || 1000, reason || ''))); client.socket.end(); } } catch {}
    setTimeout(() => { try { client.socket && client.socket.destroy(); } catch {} }, 200).unref();
    this._removeWs(client);
  }

  _removeWs(client) {
    if (!this.wsClients.has(client)) { if (client.closed) return; }
    this.wsClients.delete(client);
    let room = null;
    if (client.room) {
      const rt = client.rt;
      if (rt) rt.wsClients.delete(client);
      room = this.app.rooms.get(client.room) || null;
    }
    if (room) { try { this._broadcastPresence(room); } catch {} this._safeRoomChange(room); }
  }

  _safeRoomChange(room) { /* presence updates connections; persisted snapshot excludes connections */ }

  _onData(client, chunk) {
    if (client.closed) return;
    client.lastActivity = Date.now();
    client.buffer = client.buffer.length ? Buffer.concat([client.buffer, chunk]) : chunk;
    if (client.buffer.length > MAX_BUFFER) { this._wsClose(client, 1009, 'message too big'); return; }
    while (!client.closed) {
      const buf = client.buffer;
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); offset = 4; }
      else if (len === 127) { if (buf.length < 10) return; const hi = buf.readUInt32BE(2), lo = buf.readUInt32BE(6); len = hi * 4294967296 + lo; offset = 10; }
      if (len > MAX_FRAME) { this._wsClose(client, 1009, 'frame too big'); return; }
      if (!masked) { this._wsClose(client, 1002, 'client frame must be masked'); return; }
      if (rsv !== 0) { this._wsClose(client, 1002, 'rsv bits not supported'); return; }
      if (buf.length < offset + 4 + len) return;
      const mask = buf.subarray(offset, offset + 4); offset += 4;
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = buf[offset + i] ^ mask[i & 3];
      client.buffer = buf.subarray(offset + len);
      if (!fin) { this._wsClose(client, 1002, 'fragmented frames not supported'); return; }
      if (opcode === 0x8) { // close
        this._wsClose(client, 1000, 'bye'); return;
      } else if (opcode === 0x9) { // ping
        try { client.socket.write(encodeFrame(0xA, payload)); } catch { this._removeWs(client); return; }
      } else if (opcode === 0xA) { // pong
        // activity updated
      } else if (opcode === 0x1) { // text
        let msg;
        try { msg = JSON.parse(payload.toString('utf8')); } catch { this._wsSend(client, { type: 'error', code: 'BAD_JSON', message: '消息不是合法 JSON' }); continue; }
        this._handleMessage(client, msg);
      } else if (opcode === 0x0) { this._wsClose(client, 1002, 'unexpected continuation'); return; }
      else { this._wsClose(client, 1003, 'unsupported opcode'); return; }
    }
  }

  _handleMessage(client, msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') { this._wsSend(client, { type: 'error', code: 'BAD_MESSAGE', message: '消息必须包含 type' }); return; }
    const now = Date.now();
    switch (msg.type) {
      case 'ping':
        this._wsSend(client, { type: 'pong', t: msg.t ?? null, serverTime: now });
        return;
      case 'sync': {
        if (!client.room) { this._wsSend(client, { type: 'error', code: 'NOT_JOINED', message: '尚未加入房间' }); return; }
        const room = this.app.rooms.get(client.room);
        if (!room) { this._wsSend(client, { type: 'error', code: 'ROOM_NOT_FOUND', message: '房间不存在' }); return; }
        const last = msg.lastRevision !== undefined && msg.lastRevision !== null ? Number(msg.lastRevision) : null;
        if (last !== null && last === room.revision) {
          // already up to date: reply with current revision only via sync anyway (full sync is safe)
          this._sendSync(client, room);
        } else this._sendSync(client, room);
        return;
      }
      case 'join': {
        if (client.joined) { this._wsSend(client, { type: 'error', code: 'ALREADY_JOINED', message: '已加入房间' }); return; }
        const code = String(msg.room || '').toUpperCase();
        const room = this.app.rooms.get(code);
        if (!room) { this._wsSend(client, { type: 'error', code: 'ROOM_NOT_FOUND', message: '房间不存在' }); this._wsClose(client, 4004, 'room not found'); return; }
        const role = ['director', 'viewer', 'overlay'].includes(msg.role) ? msg.role : client.role;
        const token = msg.token ?? client.token;
        const err = this._checkJoinAuth(room, role, token);
        if (err) { this._wsSend(client, { type: 'error', code: err.code, message: err.message }); this._wsClose(client, 4003, err.code); return; }
        client.role = role;
        if (msg.clientId) client.clientId = String(msg.clientId);
        if (Array.isArray(msg.events)) client.filter = msg.events.map(String);
        this._attach(client, room);
        this._broadcastPresence(room);
        return;
      }
      case 'subscribe': {
        client.filter = Array.isArray(msg.events) ? msg.events.map(String) : null;
        this._wsSend(client, { type: 'subscribed', events: client.filter });
        return;
      }
      default:
        this._wsSend(client, { type: 'error', code: 'UNKNOWN_TYPE', message: '未知消息类型: ' + msg.type });
    }
  }

  _sendSync(client, room) {
    this._wsSend(client, { type: 'sync', room: room.code, revision: room.revision, serverTime: Date.now(), state: this.app.snapshot(room) });
  }

  // ---------- server broadcasts ----------
  connections(room) {
    const rt = this.app.runtime(room);
    const c = { director: 0, viewer: 0, overlay: 0, total: 0 };
    for (const cl of rt.wsClients) { if (c[cl.role] !== undefined) c[cl.role]++; c.total++; }
    for (const cl of rt.sseClients) { if (c[cl.role] !== undefined) c[cl.role]++; c.total++; }
    return c;
  }

  _broadcastPresence(room) {
    if (!this.app.rooms.has(room.code)) return;
    try {
      const conn = this.connections(room);
      const msg = { type: 'presence', room: room.code, connections: conn };
      this._sendWsAll(room, msg, 'presence');
      this._sendSseAll(room, 'presence', null, { room: room.code, connections: conn });
    } catch {}
  }

  _eventAllowed(client, eventType) {
    if (!client.filter) return true;
    if (!eventType) return true;
    for (const p of client.filter) {
      if (p === '*' || p === eventType) return true;
      if (typeof p === 'string' && p.endsWith('*') && eventType.startsWith(p.slice(0, -1))) return true;
    }
    return false;
  }

  // SSE 过滤："*" 或省略代表全部；支持精确事件名、前缀通配（bp.*）；state.patch 事件按内部 event.type 判定。
  _sseEventAllowed(filter, eventName, data) {
    if (!filter || !filter.length) return true;
    const evType = data && data.event && typeof data.event.type === 'string' ? data.event.type : null;
    for (const p of filter) {
      if (typeof p !== 'string') continue;
      if (p === '*' || p === eventName) return true;
      if (evType) {
        if (p === evType) return true;
        if (p === 'state.patch') return true;
        if (p.endsWith('*') && evType.startsWith(p.slice(0, -1))) return true;
      }
      if (p.endsWith('*')) {
        const prefix = p.slice(0, -1);
        if (eventName === 'patch') continue;
        if (eventName.startsWith(prefix)) return true;
      }
    }
    return false;
  }

  _sendWsAll(room, msg, eventType) {
    const rt = this.app.runtime(room);
    if (!rt.wsClients.size) return;
    const json = JSON.stringify(msg);
    const frame = encodeFrame(0x1, json);
    for (const c of [...rt.wsClients]) {
      if (c.closed || !c.socket || c.socket.destroyed) continue;
      if (eventType && !this._eventAllowed(c, eventType)) continue;
      try {
        if (c.socket.writableLength > BACKPRESSURE_LIMIT) { c.socket.destroy(); this._removeWs(c); continue; }
        c.socket.write(frame);
      } catch { this._removeWs(c); }
    }
  }

  _sendSseAll(room, event, id, data) {
    const rt = this.app.runtime(room);
    if (!rt.sseClients.size) return;
    const payload = 'event: ' + event + '\n' + (id !== null && id !== undefined ? 'id: ' + id + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n';
    for (const s of [...rt.sseClients]) {
      if (s.closed) continue;
      // 过滤对除首帧 sync 外的全部 SSE 事件生效（含 presence），订阅者只收到自己关心的信号。
      if (event !== 'sync' && s.filter && !this._sseEventAllowed(s.filter, event, data)) continue;
      try { s.res.write(payload); } catch { this._removeSse(s); }
    }
  }

  broadcastPatch(room, msg) {
    const rt = this.app.runtime(room);
    if (rt.wsClients.size) {
      // Serialize once and reuse the same frame Buffer for every WS client.
      const frame = encodeFrame(0x1, JSON.stringify(msg));
      const evType = msg.event && msg.event.type;
      for (const c of [...rt.wsClients]) {
        if (c.closed || !c.socket || c.socket.destroyed) continue;
        if (evType && !this._eventAllowed(c, evType)) continue;
        try {
          if (c.socket.writableLength > BACKPRESSURE_LIMIT) { c.socket.destroy(); this._removeWs(c); continue; }
          c.socket.write(frame);
        } catch { this._removeWs(c); }
      }
    }
    const data = { revision: msg.revision, serverTime: msg.serverTime, patch: msg.patch, event: msg.event };
    if (msg.full) data.full = true;
    if (msg.result) data.result = msg.result;
    this._sendSseAll(room, 'patch', msg.revision, data);
    void rt;
  }

  broadcastTransient(room, msg, sseEvent) {
    this._sendWsAll(room, msg, sseEvent || msg.type);
    const data = { ...msg };
    delete data.type;
    this._sendSseAll(room, sseEvent || msg.type, msg.revision ?? null, data);
  }

  broadcastTimer(room, timerMsg) {
    this._sendWsAll(room, timerMsg, 'timer');
    const data = { ...timerMsg }; delete data.type;
    this._sendSseAll(room, 'timer', null, data);
  }

  // ---------- SSE ----------
  addSse(req, res, room, { token = null, role = 'viewer', lastEventId = null, filter = null } = {}) {
    if (this.app.authEnabled && role === 'director') {
      if (!token) { res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '需要 token' } })); return; }
      if (token !== room.directorToken) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'token 无效' } })); return; }
    }
    if (!['director', 'viewer', 'overlay'].includes(role)) role = 'viewer';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    if (req.socket && req.socket.setNoDelay) req.socket.setNoDelay(true);
    if (req.socket && req.socket.setTimeout) req.socket.setTimeout(0);
    const rt = this.app.runtime(room);
    const now = Date.now();
    const sseFilter = Array.isArray(filter) ? filter.map(String).slice(0, 32) : null;
    const client = { res, room: room.code, rt, role, filter: sseFilter && sseFilter.length ? sseFilter : null, closed: false, hb: null };
    const remove = () => {
      if (client.closed) return;
      client.closed = true;
      clearInterval(client.hb);
      rt.sseClients.delete(client);
      this.sseClients.delete(client);
      try { res.end(); } catch {}
      if (this.app.rooms.has(room.code)) this._broadcastPresence(room);
    };
    const send = (event, id, data) => {
      if (client.closed) return;
      try { res.write('event: ' + event + '\n' + (id !== null && id !== undefined ? 'id: ' + id + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n'); } catch { remove(); }
    };
    // replay or sync
    let replayed = false;
    if (lastEventId !== null && lastEventId !== undefined && lastEventId !== '') {
      const last = Number(lastEventId);
      // Restoration freezes the clocks and resets undo without incrementing
      // revision. A pre-restart client must see that new baseline before replay.
      if (Number.isInteger(last) && (rt.restoredRevision == null || last > rt.restoredRevision)) {
        const log = rt.patchLog.filter((p) => p.revision > last);
        let expect = last + 1, ok = log.length > 0;
        for (const p of log) { if (p.revision !== expect) { ok = false; break; } expect++; }
        if (ok && log.length > 0) {
          let sent = 0;
          for (const p of log) {
            const replayData = { revision: p.revision, serverTime: p.serverTime, patch: p.patch, event: p.event };
            if (client.filter && !this._sseEventAllowed(client.filter, 'patch', replayData)) continue;
            send('patch', p.revision, replayData);
            sent++;
          }
          // 若过滤后没有任何命中，宁可按当前快照 sync，也不要让客户端静默失联。
          if (sent > 0) replayed = true;
        }
      }
    }
    if (!replayed) send('sync', room.revision, { room: room.code, revision: room.revision, serverTime: now, state: this.app.snapshot(room) });
    rt.sseClients.add(client);
    client.hb = setInterval(() => { if (client.closed) return; try { res.write(':hb\n\n'); } catch { remove(); } }, 15000);
    if (client.hb.unref) client.hb.unref();
    this.sseClients.add(client);
    req.on('close', remove);
    res.on('error', remove);
    req.on('error', remove);
    this._broadcastPresence(room);
  }

  _removeSse(s) {
    if (s.closed) return;
    s.closed = true;
    clearInterval(s.hb);
    if (s.rt) s.rt.sseClients.delete(s);
    this.sseClients.delete(s);
    try { s.res.end(); } catch {}
    const room = this.app.rooms.get(s.room);
    if (room) this._broadcastPresence(room);
  }

  // ---------- timer snapshot message ----------
  buildTimerMessage(room) {
    const game = room.games[room.currentGameIndex];
    if (!game) return null;
    const now = Date.now();
    // Compact transient timer payload: clients derive live display from deadlineAt
    // (+ state for totalSec/mode); room/serverTime/updatedAt are omitted.
    const out = { type: 'timer' };
    let any = false;
    if (game.bp && game.bp.phase !== 'idle' && game.bp.phase !== 'done' && game.bp.timer && (game.bp.timer.running || game.bp.timer.remainMs < game.bp.timer.totalSec * 1000 || game.bp.timer.expired)) {
      // Project a copy so broadcasting never mutates committed state.
      const t = timerProject({ ...game.bp.timer }, now);
      out.bp = { running: t.running, totalSec: t.totalSec, deadlineAt: t.deadlineAt, remainMs: t.remainMs, expired: t.expired };
      if (game.bp.timer.running && !game.bp.timer.expired) any = true;
    }
    if (room.countdown && room.countdown.visible) {
      const t = timerProject({ ...room.countdown }, now);
      out.countdown = { running: t.running, deadlineAt: t.deadlineAt, remainMs: t.remainMs, visible: room.countdown.visible, title: room.countdown.title, mode: room.countdown.mode };
      if (room.countdown.running && !room.countdown.expired) any = true;
    }
    if (game.peak && game.peak.clock && game.peak.clock.running) {
      const t = timerProject({ ...game.peak.clock }, now);
      out.peakClock = { running: t.running, totalSec: t.totalSec, deadlineAt: t.deadlineAt, remainMs: t.remainMs, expired: t.expired };
      any = true;
    }
    if (game.scoreboard && game.scoreboard.clock && game.scoreboard.clock.running) {
      const c = game.scoreboard.clock;
      const elapsed = Math.max(0, (now - (c.startedAt ?? now)) / 1000);
      out.clock = { running: c.running, baseSec: c.baseSec, startedAt: c.startedAt, durationSec: Math.floor(c.baseSec + elapsed) };
      any = true;
    }
    return any ? out : null;
  }
}
