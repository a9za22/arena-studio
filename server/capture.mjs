// Arena Studio · 采集监看服务占位层（CaptureService）
// 开源版本不包含原生窗口采集器；仅保留标准 REST 路由、鉴权与本地截图档案管理。
// 如需接入本机采集能力，可实现自定义插件适配器并替换本模块中的未实现方法。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApiError } from './util.mjs';

const MAX_SHOTS = 200;
const UNAVAILABLE_MSG = '当前开源版本未内置本地窗口采集器，可通过自定义插件扩展';

export class CaptureService {
  constructor(app, opts = {}) {
    this.app = app;
    this.dataDir = opts.dataDir || path.resolve('data');
    this.captureDir = path.join(this.dataDir, 'captures');
    this.indexFile = path.join(this.captureDir, 'index.json');
    this.state = 'idle';
    this.shots = [];
    this._loadShots();
  }

  // ---------------- 截图档案持久化 ----------------
  _loadShots() {
    try {
      if (!fs.existsSync(this.indexFile)) return;
      const idx = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
      const items = Array.isArray(idx && idx.items) ? idx.items : [];
      this.shots = items
        .filter((it) => it && typeof it.id === 'string' && typeof it.file === 'string' && fs.existsSync(path.join(this.captureDir, path.basename(it.file))))
        .slice(0, MAX_SHOTS);
    } catch {
      this.shots = [];
    }
  }

  _saveShotsIndex() {
    try {
      fs.mkdirSync(this.captureDir, { recursive: true });
      fs.writeFileSync(this.indexFile, JSON.stringify({ version: 1, items: this.shots }));
    } catch {}
  }

  listShots() {
    return { items: this.shots, total: this.shots.length };
  }

  deleteShot(id) {
    const i = this.shots.findIndex((s) => s.id === id);
    if (i < 0) throw new ApiError(404, 'NOT_FOUND', '截图不存在');
    const [shot] = this.shots.splice(i, 1);
    try { if (shot && shot.file) fs.unlinkSync(path.join(this.captureDir, path.basename(shot.file))); } catch {}
    this._saveShotsIndex();
    return { ok: true, id, deleted: true };
  }

  readShotFile(id) {
    const shot = this.shots.find((s) => s.id === id);
    if (!shot) return null;
    try {
      const buf = fs.readFileSync(path.join(this.captureDir, path.basename(shot.file)));
      return { shot, buf };
    } catch {
      return null;
    }
  }

  // ---------------- 鉴权 ----------------
  _tokenFromRequest(req, fallbackToken) {
    const h = req && req.headers ? req.headers['x-director-token'] : '';
    if (typeof h === 'string' && h) return h;
    if (typeof fallbackToken === 'string' && fallbackToken) return fallbackToken;
    return '';
  }

  _tokenStatus(token) {
    if (!this.app.authEnabled) return 'ok';
    if (!token) return 'missing';
    let match = false;
    for (const room of this.app.rooms.values()) {
      const t = room && room.directorToken;
      if (typeof t === 'string' && t.length === token.length) {
        try {
          if (crypto.timingSafeEqual(Buffer.from(token), Buffer.from(t))) {
            match = true;
            break;
          }
        } catch {}
      }
    }
    return match ? 'ok' : 'invalid';
  }

  _requireAuth(req, fallbackToken) {
    const st = this._tokenStatus(this._tokenFromRequest(req, fallbackToken));
    if (st === 'missing') throw new ApiError(401, 'UNAUTHORIZED', '需要导播令牌');
    if (st === 'invalid') throw new ApiError(403, 'FORBIDDEN', '导播令牌无效');
  }

  // ---------------- 状态与占位接口 ----------------
  publicState() {
    return {
      state: 'idle',
      running: false,
      available: false,
      reason: 'CAPTURE_UNAVAILABLE',
      message: UNAVAILABLE_MSG,
      source: null,
      clients: 0,
      shots: this.shots.length,
      lastError: null,
    };
  }

  getState() {
    return this.publicState();
  }

  listWindows() {
    return Promise.reject(new ApiError(501, 'CAPTURE_UNAVAILABLE', UNAVAILABLE_MSG));
  }

  start() {
    return Promise.reject(new ApiError(501, 'CAPTURE_UNAVAILABLE', UNAVAILABLE_MSG));
  }

  stop() {
    return Promise.resolve({ ok: true, already: true, state: this.publicState() });
  }

  requestKey() {
    throw new ApiError(501, 'CAPTURE_UNAVAILABLE', UNAVAILABLE_MSG);
  }

  snap() {
    return Promise.reject(new ApiError(501, 'CAPTURE_UNAVAILABLE', UNAVAILABLE_MSG));
  }

  crop() {
    return Promise.reject(new ApiError(501, 'CAPTURE_UNAVAILABLE', UNAVAILABLE_MSG));
  }

  handleUpgrade(req, socket) {
    socket.on('error', () => {});
    try {
      const body = JSON.stringify({ error: { code: 'CAPTURE_UNAVAILABLE', message: UNAVAILABLE_MSG } });
      socket.write(
        'HTTP/1.1 501 Not Implemented\r\n' +
        'Content-Type: application/json; charset=utf-8\r\n' +
        'Connection: close\r\n' +
        'Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' +
        body
      );
      socket.end();
    } catch {
      try { socket.destroy(); } catch {}
    }
  }

  close() {}
}
