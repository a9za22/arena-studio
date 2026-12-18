// Arena Studio QA test harness — zero external deps. Node >= 22.13.
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TESTS_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const ROOT = path.resolve(TESTS_DIR, '..');
export const RESULTS_DIR = path.join(TESTS_DIR, 'results');
export const SCREENSHOTS_DIR = path.join(TESTS_DIR, 'screenshots');
export const NODE = process.execPath;

export function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); return p; }

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

export function makeTempDataDir(tag = 'qa') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-' + tag + '-'));
  return dir;
}

export function removeDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch {}
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startServer({ port, dataDir, env = {}, tag = 'srv' } = {}) {
  const p = port || await freePort();
  const dd = dataDir || makeTempDataDir(tag);
  const args = ['server/server.mjs'];
  const child = spawn(NODE, args, {
    cwd: ROOT,
    env: { ...process.env, PORT: String(p), HOST: '127.0.0.1', DATA_DIR: dd, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const logs = [];
  let exited = null;
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push('[err] ' + String(d)));
  child.on('exit', (code, signal) => { exited = { code, signal, at: Date.now() }; });
  const base = 'http://127.0.0.1:' + p;
  const deadline = Date.now() + 12000;
  let up = false;
  while (Date.now() < deadline) {
    if (exited) break;
    try {
      const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(800) });
      if (r.ok) { up = true; break; }
    } catch {}
    await sleep(80);
  }
  if (!up) {
    try { child.kill(); } catch {}
    throw new Error('server failed to start on port ' + p + ' logs=' + logs.join('').slice(0, 1200));
  }
  const handle = {
    port: p, base, dataDir: dd, child, get logs() { return logs.join(''); },
    get exited() { return exited; },
    pid: child.pid,
    async stop({ timeoutMs = 4000 } = {}) {
      if (exited) return exited;
      try { child.kill(); } catch {}
      const t0 = Date.now();
      while (!exited && Date.now() - t0 < timeoutMs) await sleep(50);
      if (!exited) { try { child.kill('SIGKILL'); } catch {} }
      return exited;
    },
    async cleanup() {
      await handle.stop();
      removeDir(dd);
    },
  };
  return handle;
}

export async function http(base, method, p, body, opts = {}) {
  const headers = { Accept: 'application/json', ...(opts.headers || {}) };
  let payload;
  if (body !== undefined) {
    if (opts.rawBody !== undefined) { payload = opts.rawBody; if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
    else { payload = JSON.stringify(body); if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
  }
  const res = await fetch(base + p, { method, headers, body: payload, signal: opts.signal || AbortSignal.timeout(opts.timeoutMs || 15000) });
  const text = await res.text();
  let json = null;
  if (text) { try { json = JSON.parse(text); } catch {} }
  return { status: res.status, headers: res.headers, json, text };
}

export function makeApi(base) {
  const call = async (method, p, body, opts = {}) => {
    const r = await http(base, method, p, body, opts);
    return r;
  };
  const ok = async (method, p, body, opts = {}) => {
    const r = await http(base, method, p, body, opts);
    if (r.status < 200 || r.status >= 300) {
      throw new Error('HTTP ' + method + ' ' + p + ' -> ' + r.status + ' ' + (r.text || '').slice(0, 500));
    }
    return r;
  };
  return {
    base,
    call, ok,
    get: (p, opts) => call('GET', p, undefined, opts),
    post: (p, body = {}, opts) => call('POST', p, body, opts),
    patch: (p, body = {}, opts) => call('PATCH', p, body, opts),
    put: (p, body = {}, opts) => call('PUT', p, body, opts),
    del: (p, opts) => call('DELETE', p, undefined, opts),
    async state(code) { return (await ok('GET', '/api/rooms/' + code + '/state')).json; },
  };
}

export async function waitFor(fn, timeoutMs = 4000, intervalMs = 40, label = 'condition') {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < timeoutMs) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(intervalMs);
  }
  throw new Error('waitFor timeout (' + label + ')' + (lastErr ? ' lastErr=' + lastErr.message : ''));
}

export const LANES = ['top', 'jungle', 'mid', 'adc', 'support'];
export const LANE_CN = { top: '对抗路', jungle: '打野', mid: '中路', adc: '发育路', support: '游走' };

export function makeTeam(id, name, shortName, color, names, opts = {}) {
  const players = LANES.map((lane, i) => ({
    id: (opts.playerPrefix || id) + '-p' + (i + 1),
    name: names[i],
    lane,
    photoUrl: null,
    signatureHeroId: null,
    nationality: '中国',
  }));
  if (opts.reversePlayers) players.reverse();
  const subs = (opts.subs || []).map((s, i) => ({ id: (opts.subIdPrefix || id) + '-s' + (i + 1), name: s, lane: opts.subLanes ? opts.subLanes[i] : 'top', photoUrl: null, signatureHeroId: null, nationality: '中国' }));
  return { id, name, shortName, logoUrl: null, color, region: 'ARENA', players, subs };
}

export const DEFAULT_TEAMS = () => ({
  blue: makeTeam('team_cangming', '沧溟战队', '沧', '#2f6fe4', ['沈知远', '周亦辰', '陆星河', '顾寒川', '许清和'], { subs: ['沧溟替补1', '沧溟替补2'], subLanes: ['adc', 'support'] }),
  red: makeTeam('team_lingyun', '凌云战队', 'AG', '#e04848', ['江予白', '唐明轩', '林逸风', '苏景行', '韩行舟'], { subs: ['凌云替补1'], subLanes: ['mid'] }),
});

export async function createConfiguredRoom(api, { name = 'QA 测试房', bo = 3, rules = {}, teams = true, style, extra = {} } = {}) {
  const body = { name, eventName: '星海杯春季赛', stage: '总决赛', platform: '5v5 MOBA', bo, rules, ...extra };
  if (style) body.style = style;
  const r = await api.post('/api/rooms', body);
  if (r.status !== 201) throw new Error('create room failed: ' + r.status + ' ' + r.text.slice(0, 400));
  const code = r.json.code;
  if (teams) {
    const t = DEFAULT_TEAMS();
    const tr = await api.put('/api/rooms/' + code + '/teams', { blue: t.blue, red: t.red });
    if (tr.status !== 200) throw new Error('put teams failed: ' + tr.status + ' ' + tr.text.slice(0, 400));
  }
  return { code, room: r.json };
}

// ---------------- Test runner ----------------
export class TestRun {
  constructor(title) {
    this.title = title;
    this.tests = [];
    this.current = null;
    this.startedAt = Date.now();
    this.only = process.env.QA_ONLY ? process.env.QA_ONLY.split(',').map((s) => s.trim()).filter(Boolean) : null;
  }
  group(name) { this.current = name; }
  async test(name, fn) {
    const full = (this.current ? this.current + ' :: ' : '') + name;
    if (this.only && !this.only.some((o) => full.includes(o))) return;
    const t0 = Date.now();
    const rec = { name: full, group: this.current || '', status: 'passed', error: null, ms: 0 };
    try {
      await fn();
    } catch (e) {
      rec.status = 'failed';
      rec.error = { message: String(e && e.message || e).slice(0, 1200), stack: String(e && e.stack || '').split('\n').slice(0, 5).join('\n') };
    }
    rec.ms = Date.now() - t0;
    this.tests.push(rec);
    const mark = rec.status === 'passed' ? 'PASS' : 'FAIL';
    console.log('[' + mark + '] ' + full + (rec.status === 'failed' ? ' — ' + rec.error.message : '') + ' (' + rec.ms + 'ms)');
    return rec;
  }
  summary(extra = {}) {
    const passed = this.tests.filter((t) => t.status === 'passed').length;
    const failed = this.tests.filter((t) => t.status === 'failed').length;
    const out = { title: this.title, generatedAt: new Date().toISOString(), durationMs: Date.now() - this.startedAt, passed, failed, total: this.tests.length, tests: this.tests, ...extra };
    return out;
  }
  save(filename, extra = {}) {
    ensureDir(RESULTS_DIR);
    const out = this.summary(extra);
    fs.writeFileSync(path.join(RESULTS_DIR, filename), JSON.stringify(out, null, 2));
    console.log('\n=== ' + this.title + ': ' + out.passed + ' passed, ' + out.failed + ' failed, ' + out.total + ' total ===');
    if (out.failed > 0) process.exitCode = 1;
    return out;
  }
}

export function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}
export function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error((msg ? msg + ': ' : '') + 'expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual));
}
export function deepEq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg ? msg + ': ' : '') + 'expected ' + b + ' got ' + a);
}
export function errIs(r, status, code, msg) {
  const label = msg ? msg + ': ' : '';
  if (r.status !== status) throw new Error(label + 'HTTP expected ' + status + ' got ' + r.status + ' body=' + (r.text || '').slice(0, 400));
  const c = r.json && r.json.error && r.json.error.code;
  if (code && c !== code) throw new Error(label + 'error.code expected ' + code + ' got ' + c + ' body=' + (r.text || '').slice(0, 400));
  if (!r.json || !r.json.error || typeof r.json.error.message !== 'string') throw new Error(label + 'missing unified error body: ' + (r.text || '').slice(0, 300));
  return r.json.error;
}

// ---------------- WebSocket test client ----------------
export class WsClient {
  constructor(url, opts = {}) {
    this.url = url;
    this.messages = [];
    this.closed = null;
    this.errors = [];
    this.ws = new WebSocket(url);
    this.ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { m = { raw: ev.data }; }
      this.messages.push({ at: Date.now(), msg: m });
      if (opts.onMessage) { try { opts.onMessage(m, this); } catch {} }
    };
    this.ws.onerror = (e) => { this.errors.push(String(e && e.message || 'ws error')); };
    this.ws.onclose = (ev) => { this.closed = { code: ev.code, reason: ev.reason, at: Date.now() }; };
  }
  static async connect(url, opts = {}) {
    const c = new WsClient(url, opts);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('ws open timeout ' + url)), opts.timeoutMs || 5000);
      c.ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      c.ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('ws open error ' + url)); }, { once: true });
    });
    return c;
  }
  send(obj) { this.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); }
  ofType(type) { return this.messages.filter((m) => m.msg && m.msg.type === type).map((m) => m.msg); }
  async waitFor(pred, timeoutMs = 4000, label = 'ws message') {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      for (const m of this.messages) if (pred(m.msg)) return m.msg;
      await sleep(20);
    }
    throw new Error('WS waitFor timeout (' + label + '), got types: ' + [...new Set(this.messages.map((m) => m.msg && m.msg.type))].join(','));
  }
  async waitType(type, pred = null, timeoutMs = 4000) {
    return this.waitFor((m) => m && m.type === type && (!pred || pred(m)), timeoutMs, type);
  }
  async waitClosed(timeoutMs = 4000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) { if (this.closed) return this.closed; await sleep(25); }
    throw new Error('WS not closed in time');
  }
  close() { try { this.ws.close(); } catch {} }
  terminate() { try { this.ws.close(); } catch {} }
}

export function wsUrl(base, code, params = {}) {
  const u = new URL(base.replace(/^http/, 'ws') + '/ws');
  if (code) u.searchParams.set('room', code);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  return u.toString();
}

// Deep merge patch (RFC 7386) for verifying WS patches reconstruct state
export function mergePatch(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  let base = target;
  if (base === null || typeof base !== 'object' || Array.isArray(base)) base = {};
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (v === null) delete base[k];
    else base[k] = mergePatch(base[k], v);
  }
  return base;
}

export function stripRuntime(state) {
  const s = JSON.parse(JSON.stringify(state));
  delete s.connections;
  return s;
}
