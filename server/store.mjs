// Debounced atomic JSON persistence for Arena Studio rooms.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export const DEBOUNCE_MS = 250;

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30000;

export class Store {
  constructor(dataDir, onWriteError = () => {}) {
    this.onWriteError = onWriteError;
    this.retryMs = FIRST_RETRY_MS;
    this.dir = dataDir;
    this.file = path.join(dataDir, 'state.json');
    this.tmp = path.join(dataDir, 'state.json.tmp');
    this.timer = null;
    this.pending = false;
    this.getRooms = null;
    this.writes = 0;
    this.lastError = null;
    this.lastSavedAt = 0;
    this.initiallyMissing = false;
    this.preserveTemp = false;
    // Per-room serialized JSON cache keyed by revision+updatedAt; lets the
    // debounced flush skip re-stringifying unchanged rooms (201 rooms ~3MB).
    this.roomCache = new Map();
  }

  // Only a genuinely new data directory may start with no rooms. An empty
  // fallback on a failed read would overwrite the original on the first save.
  load() {
    let bytes;
    try {
      bytes = fs.readFileSync(this.file);
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error(`state.json 读取失败 (${err.code})`);
      if (fs.statSync(this.tmp, { throwIfNoEntry: false })) {
        throw new Error('仅找到 state.json.tmp，请先备份并核对临时存档');
      }
      this.initiallyMissing = true;
      return { rooms: [], savedAt: null };
    }
    let data;
    try {
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      // A JSON.parse error may include a fragment of private room data.
      throw new Error('state.json 不是有效的 UTF-8 JSON');
    }
    if (!Array.isArray(data?.rooms)) throw new Error('state.json 缺少有效的 rooms 数组');
    if (data.version !== undefined && data.version !== 1) throw new Error('state.json 存档版本不受支持');
    // A leftover temp file may contain a more recent but uncommitted game.
    // Keep it for manual recovery; it must not silently supersede the main file.
    this.preserveTemp = !!fs.lstatSync(this.tmp, { throwIfNoEntry: false })?.isFile();
    return { rooms: data.rooms, savedAt: data.savedAt };
  }

  schedule(getRooms) {
    this.getRooms = getRooms;
    this.pending = true;
    this.#scheduleFlush(DEBOUNCE_MS);
  }

  // New commits replace the snapshot supplier but never add another timer.
  #scheduleFlush(delay) {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), delay);
    this.timer.unref();
  }

  flush() {
    if (!this.pending) return;
    try {
      this.flushSync();
    } catch (err) {
      const delay = this.retryMs;
      this.retryMs = Math.min(MAX_RETRY_MS, delay * 2);
      this.#scheduleFlush(delay);
      if (delay === FIRST_RETRY_MS) this.onWriteError(err.code || 'WRITE_FAILED');
    }
  }

  // Shutdown also takes a fresh snapshot when the last change was already
  // persisted: running clocks have advanced without changing room revisions.
  flushSync() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.getRooms) return;
    try {
      this.#writeSnapshot(this.getRooms());
      this.pending = false;
      this.lastError = null;
      this.retryMs = FIRST_RETRY_MS;
      this.writes += 1;
    } catch (err) {
      this.pending = true;
      this.lastError = err.code || 'WRITE_FAILED';
      throw err;
    }
  }

  #writeSnapshot(rooms) {
    const nextCache = new Map();
    const parts = [];
    for (const room of rooms) {
      const { code, revision, updatedAt } = room;
      const cached = this.roomCache.get(code);
      const entry = cached && cached.revision === revision && cached.updatedAt === updatedAt
        ? cached
        : { revision, updatedAt, json: JSON.stringify(room) };
      nextCache.set(code, entry);
      parts.push(entry.json);
    }
    const savedAt = Date.now();
    const text = '{"version":1,"savedAt":' + savedAt + ',"rooms":[' + parts.join(',') + ']}';
    fs.mkdirSync(this.dir, { recursive: true });
    // A briefly unavailable disk can reappear between load and the first write.
    if (this.initiallyMissing && fs.lstatSync(this.file, { throwIfNoEntry: false })) {
      throw Object.assign(new Error('state.json 在启动后出现，拒绝覆盖'), { code: 'EEXIST' });
    }
    if (this.preserveTemp) {
      const recovery = this.file + '.recovery-' + randomUUID();
      fs.copyFileSync(this.tmp, recovery, fs.constants.COPYFILE_EXCL);
      this.preserveTemp = false;
    }
    fs.writeFileSync(this.tmp, text);
    fs.renameSync(this.tmp, this.file);
    this.initiallyMissing = false;
    this.lastSavedAt = savedAt;
    this.roomCache = nextCache;
  }
}
