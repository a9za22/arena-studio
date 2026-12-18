// Minimal CDP driver for headless Edge (used by UI e2e test). No external deps.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

function resolveEdgePath() {
  if (process.env.EDGE_PATH) return process.env.EDGE_PATH;
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  for (const p of candidates) { if (fs.existsSync(p)) return p; }
  return candidates[0];
}
export const EDGE = resolveEdgePath();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

export class CdpBrowser {
  constructor() {
    this.proc = null; this.ws = null; this.seq = 0; this.pending = new Map();
    this.step = 'init';
    this.events = { exceptions: [], consoleErrors: [], consoleWarnings: [], logErrors: [], failedRequests: [], httpErrors: [] };
    this.network = new Map();
    this.requestLog = [];
    this.profileDir = null;
    this.port = null;
    this.closed = false;
  }

  async launch() {
    if (!fs.existsSync(EDGE)) throw new Error('Edge not found at ' + EDGE);
    this.port = await freePort();
    this.profileDir = path.join(process.env.TEMP || process.env.TMPDIR || 'C:/Windows/Temp', 'arena-ui-edge-' + process.pid + '-' + Date.now());
    fs.mkdirSync(this.profileDir, { recursive: true });
    const profileArg = this.profileDir.replace(/\\/g, '/');
    this.proc = spawn(EDGE, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=' + this.port,
      '--user-data-dir=' + profileArg, '--window-size=1920,1080', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--disable-features=Translate,msEdgeSidebar,msEdgeFirstRunExperience', '--autoplay-policy=no-user-gesture-required',
      '--mute-audio', 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let list = null;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch('http://127.0.0.1:' + this.port + '/json/list');
        if (r.ok) { list = await r.json(); if (list.some((t) => t.type === 'page')) break; }
      } catch {}
      await sleep(200);
    }
    const page = list && list.find((t) => t.type === 'page');
    if (!page) { try { this.proc.kill(); } catch {} throw new Error('headless Edge not reachable on port ' + this.port); }
    this.ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = (e) => rej(new Error('CDP websocket error')); });
    this.ws.onmessage = (ev) => this._onMessage(ev);
    this.ws.onclose = () => {};
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await this.send('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => {});
    return this;
  }

  _esc(s, n) { return String(s === undefined || s === null ? '' : s).slice(0, n || 500); }

  _onMessage(ev) {
    const m = JSON.parse(ev.data);
    if (m.id && this.pending.has(m.id)) {
      const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id);
      if (m.error) rej(new Error(m.method || JSON.stringify(m.error))); else res(m.result);
      return;
    }
    const step = this.step;
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const t = (d.exception && (d.exception.description || d.exception.value)) || d.text;
      this.events.exceptions.push({ step, text: this._esc(t, 700), url: d.url || '', line: d.lineNumber });
    } else if (m.method === 'Runtime.consoleAPICalled') {
      const type = m.params.type;
      if (type === 'error' || type === 'warning' || type === 'assert') {
        const t = m.params.args.map((a) => a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description || a.type)).join(' ');
        const item = { step, type, text: this._esc(t, 600) };
        if (type === 'error' || type === 'assert') this.events.consoleErrors.push(item); else this.events.consoleWarnings.push(item);
      }
    } else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error') this.events.logErrors.push({ step, text: this._esc(e.text, 500), url: e.url || '' });
    } else if (m.method === 'Network.requestWillBeSent') {
      const req = m.params.request;
      this.network.set(m.params.requestId, { method: req.method, url: req.url, type: m.params.type || '', at: Date.now(), step });
    } else if (m.method === 'Network.responseReceived') {
      const rec = this.network.get(m.params.requestId);
      const status = m.params.response.status;
      const url = m.params.response.url;
      this.requestLog.push({ step, method: rec && rec.method, url, status, type: m.params.type });
      if (rec) { rec.status = status; rec.step = rec.step || step; }
      if (status >= 400) this.events.httpErrors.push({ step, status, url, method: rec && rec.method, type: m.params.type });
    } else if (m.method === 'Network.loadingFailed') {
      const err = m.params.errorText || '';
      if (!/net::ERR_ABORTED/.test(err)) {
        const rec = this.network.get(m.params.requestId);
        this.events.failedRequests.push({ step, err: this._esc(err, 200), url: rec && rec.url, type: m.params.type });
      }
    }
  }

  send(method, params) {
    return new Promise((res, rej) => {
      const id = ++this.seq; this.pending.set(id, { res, rej });
      try { this.ws.send(JSON.stringify({ id, method, params: params || {} })); } catch (e) { this.pending.delete(id); rej(e); }
    });
  }

  mark(step) {
    if (step) this.step = step;
    return { exceptions: this.events.exceptions.length, consoleErrors: this.events.consoleErrors.length, consoleWarnings: this.events.consoleWarnings.length, logErrors: this.events.logErrors.length, failedRequests: this.events.failedRequests.length, httpErrors: this.events.httpErrors.length };
  }

  since(m) {
    const slice = (arr) => arr.slice(m[arr._key || ''] || 0);
    const pick = (arr, key) => arr.slice(m[key]);
    return {
      exceptions: pick(this.events.exceptions, 'exceptions'),
      consoleErrors: pick(this.events.consoleErrors, 'consoleErrors'),
      consoleWarnings: pick(this.events.consoleWarnings, 'consoleWarnings'),
      logErrors: pick(this.events.logErrors, 'logErrors'),
      failedRequests: pick(this.events.failedRequests, 'failedRequests'),
      httpErrors: pick(this.events.httpErrors, 'httpErrors'),
    };
  }

  errorCount(d) {
    return d.exceptions.length + d.consoleErrors.length + d.logErrors.length + d.failedRequests.length + d.httpErrors.length;
  }

  async evaluate(expression, timeoutMs = 20000) {
    const r = await Promise.race([
      this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
      sleep(timeoutMs).then(() => { throw new Error('Runtime.evaluate timeout'); }),
    ]);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('evaluate exception: ' + String((d.exception && (d.exception.description || d.exception.value)) || d.text).slice(0, 700));
    }
    return r.result ? r.result.value : undefined;
  }

  async waitFor(expr, timeoutMs = 12000, label = '') {
    const t0 = Date.now();
    let lastErr = '';
    while (Date.now() - t0 < timeoutMs) {
      try {
        const v = await this.evaluate('(' + expr + ')');
        if (v) return v;
      } catch (e) { lastErr = String(e && e.message || e).slice(0, 200); }
      await sleep(120);
    }
    throw new Error('waitFor timeout (' + (label || expr).slice(0, 160) + ') after ' + timeoutMs + 'ms' + (lastErr ? ' lastErr=' + lastErr : ''));
  }

  async navigate(url, opts = {}) {
    const waitExpr = opts.waitExpr || "document.readyState === 'complete'";
    await this.send('Page.navigate', { url });
    await sleep(opts.settleMs !== undefined ? opts.settleMs : 250);
    await this.waitFor(waitExpr, opts.timeoutMs || 15000, opts.label || ('navigate ' + url));
    return true;
  }

  async click(sel, opts = {}) {
    const js = "(function(){var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return 'missing'; try{el.scrollIntoView({block:'center'});}catch(e){} el.click(); return 'clicked';})()";
    const r = await this.evaluate(js);
    if (r !== 'clicked') throw new Error('click: selector not found: ' + sel);
    if (opts.waitMs) await sleep(opts.waitMs);
    return r;
  }

  async fill(sel, value) {
    const js = "(function(){var el=document.querySelector(" + JSON.stringify(sel) + "); if(!el) return 'missing';" +
      "var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : (el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);" +
      "var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;" +
      "if (el.type === 'checkbox') { var want = " + JSON.stringify(!!value) + "; if (el.checked !== want) { setter.call(el, want ? 'on' : ''); el.checked = want; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); } return 'ok'; }" +
      "setter.call(el, " + JSON.stringify(String(value)) + "); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); return 'ok';})()";
    const r = await this.evaluate(js);
    if (r !== 'ok') throw new Error('fill: selector not found: ' + sel);
    return r;
  }

  async shot(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const shot = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const buf = Buffer.from(shot.data, 'base64');
    fs.writeFileSync(filePath, buf);
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    return { path: filePath, bytes: buf.length, width: w, height: h };
  }

  async close() {
    if (this.closed) return; this.closed = true;
    try { await Promise.race([this.send('Browser.close'), sleep(1200)]); } catch {}
    await sleep(250);
    try { if (this.proc && this.proc.exitCode === null) this.proc.kill(); } catch {}
    try { this.ws && this.ws.close(); } catch {}
    await sleep(300);
    try { if (this.profileDir && fs.existsSync(this.profileDir)) fs.rmSync(this.profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}

export function pngSize(buf) { return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }; }
export { sleep };
