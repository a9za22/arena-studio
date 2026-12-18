// Arena Studio API E2E — PRO OpenAPI v1: docs, API keys, admin auth, /open/v1 proxy, SSE/WS streams, webhook signing & retries, persistence.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodeHttp from 'node:http';
import { startServer, makeApi, http, TestRun, assert, eq, deepEq, errIs, sleep, waitFor, WsClient, DEFAULT_TEAMS } from './lib/harness.mjs';

let srv = await startServer({ tag: 'api-openapi' });
let api = makeApi(srv.base);
const run = new TestRun('API E2E — PRO OpenAPI v1');
const S = { keyRaw: null, keyId: null, deletedKeyRaw: null, deletedKeyId: null, roomCode: null, persistHookId: null, deletedHookId: null };
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (secret, raw) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
const authHeaders = () => ({ Authorization: 'Bearer ' + S.keyRaw });
const oapi = (method, p, body, opts = {}) => http(srv.base, method, '/open/v1' + p, body, { ...opts, headers: { ...authHeaders(), ...(opts.headers || {}) } });

// ---------- SSE helpers (same shape as tests/e2e-realtime.mjs) ----------
function parseSseBlock(block) {
  let event = 'message', id = null; const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i < 0 ? line : line.slice(0, i);
    let val = i < 0 ? '' : line.slice(i + 1);
    if (val.startsWith(' ')) val = val.slice(1);
    if (field === 'event') event = val; else if (field === 'id') id = val; else if (field === 'data') dataLines.push(val);
  }
  if (!dataLines.length) return null;
  let data; try { data = JSON.parse(dataLines.join('\n')); } catch { data = dataLines.join('\n'); }
  return { event, id, data };
}
async function openSse(url, headers = {}) {
  const ac = new AbortController();
  const res = await fetch(url, { headers: { Accept: 'text/event-stream', ...headers }, signal: ac.signal });
  const handle = { res, events: [], closed: false, close() { try { ac.abort(); } catch {} handle.closed = true; } };
  if (!res.ok) return handle;
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx; while ((idx = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, idx); buf = buf.slice(idx + 2); const ev = parseSseBlock(block); if (ev) handle.events.push(ev); }
      }
    } catch {}
  })();
  return handle;
}
async function waitSse(sse, pred, timeoutMs = 4000, label = 'sse event') {
  return waitFor(() => sse.events.find(pred), timeoutMs, 30, label);
}

// ---------- raw TCP WebSocket handshake probe ----------
function rawUpgrade(port, reqPath, extraHeaders = '') {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port }, () => {
      sock.write('GET ' + reqPath + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n' + extraHeaders + '\r\n');
    });
    let buf = ''; let done = false; let timer = null;
    const finish = (extra = {}) => { if (done) return; done = true; if (timer) clearTimeout(timer); const m = /^HTTP\/1\.1 (\d+)/.exec(buf); const headEnd = buf.indexOf('\r\n\r\n'); const body = headEnd >= 0 ? buf.slice(headEnd + 4) : ''; resolve({ status: m ? Number(m[1]) : 0, raw: buf, headers: buf.slice(0, Math.max(0, headEnd)), body, ...extra }); try { sock.destroy(); } catch {} };
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      const headEnd = buf.indexOf('\r\n\r\n'); if (headEnd < 0) return;
      const head = buf.slice(0, headEnd);
      if (/^HTTP\/1\.1 101/.test(head)) { finish(); return; }
      const cl = /content-length:\s*(\d+)/i.exec(head);
      if (cl) { if (Buffer.byteLength(buf.slice(headEnd + 4), 'latin1') >= Number(cl[1])) finish(); } else { if (!timer) timer = setTimeout(() => finish(), 150); }
    });
    sock.on('error', (e) => { if (done) return; if (buf) finish({ err: String(e && e.message || e) }); else { done = true; if (timer) clearTimeout(timer); reject(e); } });
    sock.setTimeout(4000, () => finish({ timeout: true }));
  });
}

// ---------- webhook receiver ----------
const RX = { queue: [], defaultStatus: 200, log: [] };
const receiver = nodeHttp.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const status = RX.queue.length ? RX.queue.shift() : RX.defaultStatus;
    RX.log.push({ at: Date.now(), path: req.url, headers: req.headers, raw, status });
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end('receiver-' + status);
  });
});
await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
const RPORT = receiver.address().port;
const hookUrl = (p) => 'http://127.0.0.1:' + RPORT + '/hook/' + p;
const hooksOn = (p) => RX.log.filter((x) => x.path === '/hook/' + p);
const waitHooks = (p, n = 1, ms = 7000) => waitFor(() => { const h = hooksOn(p); return h.length >= n ? h : null; }, ms, 40, 'webhook receiver ' + p);
const getDeliveries = async () => (await api.get('/api/openapi/deliveries?limit=100')).json;
const waitDelivery = (id, pred, ms = 12000) => waitFor(async () => { const j = await getDeliveries(); const d = (j.items || []).find((x) => x.id === id); return d && (!pred || pred(d)) ? d : null; }, ms, 120, 'delivery ' + id);
const resetRx = (status = 200) => { RX.queue = []; RX.defaultStatus = status; };

let authSrv = null;
try {

run.group('文档与公开端点');

await run.test('GET /open/v1 索引：82 条端点、鉴权/HMAC 说明；/ 等价；health 公开；POST 405 + Allow', async () => {
  const idx = await http(srv.base, 'GET', '/open/v1');
  eq(idx.status, 200);
  eq(idx.json.openapi, 'v1');
  eq(idx.json.basePath, '/open/v1');
  assert(Array.isArray(idx.json.endpoints) && idx.json.endpoints.length === 82, 'endpoints 82, got ' + (idx.json.endpoints && idx.json.endpoints.length));
  const ws = idx.json.endpoints.find((e) => e.method === 'WS');
  assert(ws && ws.path === '/open/v1/ws?key=…&room={code}' && ws.auth === true, 'WS endpoint documented with auth');
  const sse = idx.json.endpoints.find((e) => e.path === '/open/v1/rooms/{code}/events');
  assert(sse && sse.auth === true && sse.authVia === 'key-query', 'SSE endpoint documented');
  const marked = idx.json.endpoints.filter((e) => e.auth === false).map((e) => e.method + ' ' + e.path).sort();
  deepEq(marked, ['GET ', 'GET /health']);
  assert(/Authorization: Bearer/.test(idx.json.authentication.header), 'bearer doc');
  assert(idx.json.authentication.alternateHeaders.includes('X-API-Key: <API Key>'), 'x-api-key doc');
  assert(idx.json.authentication.note.includes('SHA-256'), 'hash-only note');
  assert(/X-Arena-Signature = "sha256=" \+ HMAC-SHA256/.test(idx.json.webhook.signature), 'signature doc');
  assert(idx.json.events.includes('bp.*') && idx.json.events.includes('*'), 'event suggestions');
  const idx2 = await http(srv.base, 'GET', '/open/v1/');
  eq(idx2.status, 200); eq(idx2.json.endpoints.length, 82);
  const health = await http(srv.base, 'GET', '/open/v1/health');
  eq(health.status, 200); eq(health.json.status, 'ok'); eq(health.json.openapi, 'v1');
  assert(!health.text.includes('arena_live_'), 'health has no key material');
  const post = await http(srv.base, 'POST', '/open/v1/health', {});
  errIs(post, 405, 'METHOD_NOT_ALLOWED');
  eq(post.headers.get('allow'), 'GET, HEAD');
  const postIdx = await http(srv.base, 'POST', '/open/v1', {});
  errIs(postIdx, 405, 'METHOD_NOT_ALLOWED');
});

await run.test('缺 Key / 错 Key / 非法格式一律 401 UNAUTHORIZED（HTTP 与 SSE），且不回显密钥', async () => {
  for (const [p, headers] of [
    ['/open/v1/rooms', {}],
    ['/open/v1/rooms', { Authorization: 'Bearer arena_live_' + '0'.repeat(48) }],
    ['/open/v1/catalog/heroes', { 'X-API-Key': 'not-a-key' }],
    ['/open/v1/rooms', { Authorization: 'Basic abc' }],
    ['/open/v1/does-not-exist', {}],
    ['/open/v1/capture/state', {}],
  ]) {
    const r = await http(srv.base, 'GET', p, undefined, { headers });
    errIs(r, 401, 'UNAUTHORIZED');
    assert(!r.text.includes('arena_live_'), 'no key echo');
  }
  const sBad = await fetch(srv.base + '/open/v1/rooms/ABC/events?key=bad', { headers: { Accept: 'text/event-stream' } });
  eq(sBad.status, 401);
  const j = await sBad.json(); eq(j.error.code, 'UNAUTHORIZED');
  const sNo = await fetch(srv.base + '/open/v1/rooms/ABC/events', { headers: { Accept: 'text/event-stream' } });
  eq(sNo.status, 401);
  const w = await rawUpgrade(srv.port, '/open/v1/ws?room=ABC');
  eq(w.status, 401); assert(w.raw.includes('UNAUTHORIZED'), 'no-key upgrade rejected before handshake');
});

run.group('管理 API — Key');

await run.test('创建 Key：arena_live_+48hex 只返回一次；列表/磁盘只留 prefix 与 SHA-256', async () => {
  const ov0 = await api.get('/api/openapi/overview');
  eq(ov0.status, 200); eq(ov0.json.openapi, 'v1'); eq(ov0.json.basePath, '/open/v1'); eq(ov0.json.counts.keys, 0); eq(ov0.json.counts.webhooks, 0); eq(ov0.json.counts.deliveries, 0);
  const c = await api.post('/api/openapi/keys', { name: 'OBS 导播台' });
  eq(c.status, 201);
  const raw = c.json.key;
  assert(/^arena_live_[0-9a-f]{48}$/.test(raw), 'key format');
  const rec = c.json.record;
  assert(/^key_[0-9a-f]{12}$/.test(rec.id), 'key id format');
  eq(rec.name, 'OBS 导播台'); eq(rec.prefix, raw.slice(0, 16) + '…'); eq(rec.lastUsedAt, null);
  assert(!('hash' in rec) && !('key' in rec), 'record must not expose hash/key');
  assert(!c.text.replace(rec.id, '').slice(0, c.text.indexOf('"record"')).includes(rec.hash || '__none__'), 'sanitized');
  S.keyRaw = raw; S.keyId = rec.id;
  const listed = await api.get('/api/openapi/keys');
  eq(listed.json.total, 1); eq(listed.json.items[0].id, rec.id); assert(!('hash' in listed.json.items[0])); assert(!listed.text.includes(raw), 'list never returns raw key');
  const df = path.join(srv.dataDir, 'openapi.json');
  const disk = await waitFor(() => { try { const j = JSON.parse(fs.readFileSync(df, 'utf8')); return j.keys && j.keys.length === 1 && j.keys[0].hash ? j : null; } catch { return null; } }, 3000, 40, 'openapi.json flushed');
  assert(!JSON.stringify(disk).includes(raw), 'disk has no plaintext key');
  eq(disk.keys[0].hash, sha256(raw), 'stored hash = sha256(raw)');
  eq(disk.keys[0].prefix, raw.slice(0, 16));
  const bad = await api.post('/api/openapi/keys', { name: 123 });
  errIs(bad, 400, 'VALIDATION_ERROR');
  const bad2 = await api.post('/api/openapi/keys', { name: 'x'.repeat(81) });
  errIs(bad2, 400, 'VALIDATION_ERROR');
});

await run.test('Bearer / x-api-key / ?key= 均可鉴权；默认名；lastUsedAt 记录；删除即失效；删不存在 404', async () => {
  const b = await http(srv.base, 'GET', '/open/v1/rooms', undefined, { headers: { Authorization: 'Bearer ' + S.keyRaw } });
  eq(b.status, 200);
  const x = await http(srv.base, 'GET', '/open/v1/catalog/heroes', undefined, { headers: { 'X-API-Key': S.keyRaw } });
  eq(x.status, 200);
  const lower = await http(srv.base, 'GET', '/open/v1/catalog/spells', undefined, { headers: { Authorization: 'bearer ' + S.keyRaw } });
  eq(lower.status, 200);
  const used = await waitFor(async () => { const l = await api.get('/api/openapi/keys'); return l.json.items[0].lastUsedAt ? l.json.items[0] : null; }, 3000, 60, 'lastUsedAt updated');
  assert(typeof used.lastUsedAt === 'number' && used.lastUsedAt > 0, 'lastUsedAt number');
  const extra = await api.post('/api/openapi/keys', {});
  eq(extra.status, 201); eq(extra.json.record.name, '未命名密钥');
  const extraRaw = extra.json.key;
  const ok = await http(srv.base, 'GET', '/open/v1/catalog/styles', undefined, { headers: { 'X-API-Key': extraRaw } });
  eq(ok.status, 200);
  const del = await api.del('/api/openapi/keys/' + extra.json.record.id);
  eq(del.status, 200); eq(del.json.deleted, true); eq(del.json.id, extra.json.record.id);
  S.deletedKeyRaw = extraRaw; S.deletedKeyId = extra.json.record.id;
  errIs(await http(srv.base, 'GET', '/open/v1/rooms', undefined, { headers: { 'X-API-Key': extraRaw } }), 401, 'UNAUTHORIZED');
  errIs(await api.del('/api/openapi/keys/key_000000000000'), 404, 'KEY_NOT_FOUND');
  const l2 = await api.get('/api/openapi/keys'); eq(l2.json.total, 1); eq(l2.json.items[0].id, S.keyId);
  const save2 = await waitFor(() => { try { const j = JSON.parse(fs.readFileSync(path.join(srv.dataDir, 'openapi.json'), 'utf8')); return j.keys.length === 1 ? j : null; } catch { return null; } }, 3000, 40, 'deletion flushed');
  eq(save2.keys.length, 1);
});

run.group('开放接口代理 /open/v1/rooms* & /catalog*');

await run.test('API Key 建房间：校验错误 400、成功 201、小写房间码归一、列表可见、不泄露 directorToken', async () => {
  errIs(await oapi('POST', '/rooms', { bo: 2 }), 400, 'VALIDATION_ERROR');
  errIs(await oapi('POST', '/rooms', { name: '' }), 400, 'VALIDATION_ERROR');
  errIs(await oapi('POST', '/rooms', { name: 'x', rules: 'bad' }), 400, 'VALIDATION_ERROR');
  const c = await oapi('POST', '/rooms', { name: '开放接口测试房', eventName: '星海杯春季赛', bo: 3, rules: { banCount: 0 } });
  eq(c.status, 201);
  const code = c.json.code; assert(/^[A-Z0-9]{6}$/.test(code), 'room code format');
  S.roomCode = code;
  const st = await oapi('GET', '/rooms/' + code + '/state');
  eq(st.status, 200); eq(st.json.code, code); eq(st.json.name, '开放接口测试房'); assert(!('directorToken' in st.json), 'snapshot hides directorToken');
  const st2 = await oapi('GET', '/rooms/' + code);
  eq(st2.status, 200); eq(st2.json.code, code);
  const low = await oapi('GET', '/rooms/' + code.toLowerCase() + '/state');
  eq(low.status, 200); eq(low.json.code, code);
  const lowWrite = await oapi('PATCH', '/rooms/' + code.toLowerCase() + '/mvp', { visible: false });
  eq(lowWrite.status, 200);
  const list = await oapi('GET', '/rooms');
  eq(list.status, 200); assert(list.json.total >= 1 && Array.isArray(list.json.items), 'list shape');
  assert(list.json.items.some((r) => r.code === code && r.name === '开放接口测试房'), 'room in list');
  const listQ = await oapi('GET', '/rooms?q=' + encodeURIComponent('开放接口'));
  eq(listQ.status, 200); assert(listQ.json.items.some((r) => r.code === code), 'q filter');
});

await run.test('代理写：PUT teams、PATCH room、PATCH scoreboard、PUT scene、PATCH mvp 均生效并映射内部事件', async () => {
  const code = S.roomCode;
  const t = DEFAULT_TEAMS();
  const put = await oapi('PUT', '/rooms/' + code + '/teams', { blue: t.blue, red: t.red });
  eq(put.status, 200); eq(put.json.ok, true); assert(typeof put.json.revision === 'number', 'revision in write response');
  let st = await api.state(code);
  eq(st.teams.blue.name, '沧溟战队'); eq(st.teams.red.name, '凌云战队'); eq(st.teams.blue.players.length, 5);
  const pr = await oapi('PATCH', '/rooms/' + code, { name: '开放接口测试房·改名' });
  eq(pr.status, 200); eq(pr.json.result.room.name, '开放接口测试房·改名');
  const ps = await oapi('PATCH', '/rooms/' + code + '/scoreboard', { visible: true });
  eq(ps.status, 200);
  const sb = await oapi('GET', '/rooms/' + code + '/scoreboard');
  eq(sb.status, 200); eq(sb.json.visible, true);
  const sc = await oapi('PUT', '/rooms/' + code + '/scene', { current: 'scoreboard' });
  eq(sc.status, 200);
  const scGet = await oapi('GET', '/rooms/' + code + '/scene');
  eq(scGet.status, 200); eq(scGet.json.current, 'scoreboard');
  const mvp = await oapi('PATCH', '/rooms/' + code + '/mvp', { visible: true, title: 'MVP' });
  eq(mvp.status, 200);
  const mvpGet = await oapi('GET', '/rooms/' + code + '/mvp');
  eq(mvpGet.status, 200); eq(mvpGet.json.visible, true);
  st = await oapi('GET', '/rooms/' + code + '/state');
  eq(st.json.scene.current, 'scoreboard'); eq(st.json.games[0].scoreboard.visible, true); eq(st.json.name, '开放接口测试房·改名');
  // 其余 GET 子资源形态
  for (const [sub, check] of [
    ['bp', (j) => assert(j && Array.isArray(j.steps), 'bp shape')],
    ['peak', (j) => assert(j && typeof j === 'object', 'peak shape')],
    ['music', (j) => assert(j && typeof j === 'object', 'music shape')],
    ['postgame', (j) => assert(j && typeof j === 'object', 'postgame shape')],
  ]) {
    const r = await oapi('GET', '/rooms/' + code + '/' + sub);
    eq(r.status, 200); check(r.json);
  }
  // 内部状态通过内部接口交叉验证
  const a = await api.get('/api/rooms/' + code + '/state');
  eq(a.status, 200);
  eq(a.json.scoreboard, st.json.scoreboard);
});

await run.test('目录 GET /catalog*：总览与子目录、搜索、详情、404', async () => {
  const cat = await oapi('GET', '/catalog');
  eq(cat.status, 200);
  assert(cat.json.heroes.items.length >= 136 && cat.json.heroes.total >= 136, 'heroes');
  eq(cat.json.spells.items.length, 12); eq(cat.json.styles.items.length, 3); eq(cat.json.music.items.length, 8);
  const hs = await oapi('GET', '/catalog/heroes');
  eq(hs.status, 200); eq(hs.json.items.length, 136); eq(hs.json.total, 136);
  const q = await oapi('GET', '/catalog/heroes?q=' + encodeURIComponent('关羽'));
  eq(q.status, 200); assert(q.json.items.length >= 1 && q.json.items.some((h) => h.name === '关羽'), 'search 关羽');
  const id = q.json.items[0].id;
  const one = await oapi('GET', '/catalog/heroes/' + encodeURIComponent(id));
  eq(one.status, 200); eq(one.json.id, id); eq(one.json.name, '关羽');
  errIs(await oapi('GET', '/catalog/heroes/__no_such_hero__'), 404, 'HERO_NOT_FOUND');
  const sp = await oapi('GET', '/catalog/spells');
  eq(sp.status, 200); eq(sp.json.items.length, 12);
  const stl = await oapi('GET', '/catalog/styles');
  eq(stl.status, 200); eq(stl.json.items.length, 3); assert(stl.json.defaultStyle || stl.json.default || stl.json.items.length === 3, 'styles payload');
  const mu = await oapi('GET', '/catalog/music');
  eq(mu.status, 200); eq(mu.json.items.length, 8);
});

await run.test('错误面：未知房间 404、未知开放路由 404、仅允许 /rooms* 与 /catalog*、不暴露采集控制', async () => {
  errIs(await oapi('GET', '/rooms/ZZZZZZ/state'), 404, 'ROOM_NOT_FOUND');
  errIs(await oapi('PATCH', '/rooms/ZZZZZZ/mvp', { visible: true }), 404, 'ROOM_NOT_FOUND');
  errIs(await oapi('GET', '/nope'), 404, 'OPENAPI_ROUTE_NOT_FOUND');
  errIs(await oapi('GET', '/api/capture/state'), 404, 'OPENAPI_ROUTE_NOT_FOUND');
  errIs(await oapi('GET', '/capture/state'), 404, 'OPENAPI_ROUTE_NOT_FOUND');
  errIs(await oapi('GET', '/openapi/keys'), 404, 'OPENAPI_ROUTE_NOT_FOUND');
  errIs(await oapi('DELETE', '/rooms/' + S.roomCode + '/state'), 405, 'METHOD_NOT_ALLOWED');
  // 编码路径穿越：无论 URL 先归一化还是送进 OPENAPI_ROUTE_NOT_FOUND，均不得触达采集接口
  for (const p of ['/%2e%2e/api/capture/state', '/rooms/..%2f..%2fapi%2fcapture%2fstate/state', '/rooms/%2e%2e%2fapi%2fcapture%2fstate']) {
    const r = await http(srv.base, 'GET', '/open/v1' + p, undefined, { headers: authHeaders() });
    assert(r.status === 404 || r.status === 400, 'traversal ' + p + ' refused with 404/400, got ' + r.status);
    assert(!r.json || r.json.ok !== true, 'traversal ' + p + ' did not succeed');
    assert(!r.json || r.json.ok === undefined, 'traversal ' + p + ' is an API error envelope');
  }
  // 尝试借代理改内部管理面：/open/v1/rooms/{code} 只落到 /api/rooms/{code}
  const r = await oapi('GET', '/rooms/' + S.roomCode + '/../openapi/keys');
  assert(r.status === 404 || r.status === 400, 'no escape to admin, got ' + r.status); assert(!r.text.includes('arena_live_'), 'no keys leaked');
});

run.group('SSE 事件流 (/open/v1/rooms/{code}/events)');

await run.test('Authorization Bearer：sync 首帧、patch id=revision、event.type、lastEventId 参数与 Last-Event-ID 头回放、无日志回退 sync', async () => {
  const code = S.roomCode;
  const sse = await openSse(srv.base + '/open/v1/rooms/' + code + '/events', { Authorization: 'Bearer ' + S.keyRaw });
  try {
    eq(sse.res.status, 200);
    eq(sse.res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const sync = await waitSse(sse, (e) => e.event === 'sync', 3000, 'openapi sse sync');
    eq(sync.data.room, code); eq(sync.data.state.code, code); eq(sync.id, String(sync.data.revision));
    assert(!('directorToken' in sync.data.state), 'sync hides directorToken');
    const baseRev = sync.data.revision;
    const w1 = await oapi('PATCH', '/rooms/' + code + '/scoreboard', { visible: true });
    eq(w1.status, 200);
    const p1 = await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === w1.json.revision, 3000, 'openapi sse patch1');
    eq(p1.id, String(w1.json.revision)); eq(p1.data.event.type, 'scoreboard.update');
    assert(p1.data.patch && p1.data.patch.games, 'patch carries games subtree');
    const w2 = await oapi('PATCH', '/rooms/' + code + '/mvp', { visible: true, title: 'SSE-2' });
    await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === w2.json.revision, 3000, 'openapi sse patch2');
    // lastEventId 查询参数回放（从第一次 patch 前开始）
    const replay = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?lastEventId=' + baseRev, { Authorization: 'Bearer ' + S.keyRaw });
    try {
      const first = await waitSse(replay, (e) => e.event === 'patch' || e.event === 'sync', 3000, 'openapi replay first');
      eq(first.event, 'patch'); eq(first.data.revision, baseRev + 1);
      const last = await waitSse(replay, (e) => e.event === 'patch' && e.data.revision === w2.json.revision, 3000, 'openapi replay last');
      const revs = replay.events.filter((e) => e.event === 'patch').map((e) => e.data.revision);
      for (let i = 1; i < revs.length; i++) eq(revs[i], revs[i - 1] + 1, 'replay contiguous');
      eq(last.data.event.type, 'mvp.update');
    } finally { replay.close(); }
    // Last-Event-ID 请求头
    const hdr = await openSse(srv.base + '/open/v1/rooms/' + code + '/events', { Authorization: 'Bearer ' + S.keyRaw, 'Last-Event-ID': String(baseRev) });
    try {
      const first = await waitSse(hdr, (e) => e.event === 'patch' || e.event === 'sync', 3000, 'openapi header replay');
      eq(first.event, 'patch'); eq(first.data.revision, baseRev + 1);
    } finally { hdr.close(); }
    // lastEventId=0：连续日志不覆盖时回退 sync（若日志覆盖 rev1 则允许连续 patch 起始）
    const fb = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?lastEventId=0', { Authorization: 'Bearer ' + S.keyRaw });
    try {
      const first = await waitSse(fb, (e) => e.event === 'sync' || e.event === 'patch', 3000, 'openapi fallback');
      assert(first.event === 'sync' || (first.event === 'patch' && first.data.revision === 1), 'fallback starts sync or rev1, got ' + first.event + ' ' + first.data.revision);
    } finally { fb.close(); }
  } finally { sse.close(); await sleep(80); }
});

await run.test('?key= 鉴权 + events 过滤（bp.* / scene.change / scoreboard.* / state.patch 通配）；过滤后无命中回退 sync', async () => {
  const code = S.roomCode;
  const sse = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?key=' + encodeURIComponent(S.keyRaw) + '&events=' + encodeURIComponent('bp.*,scene.change'));
  try {
    eq(sse.res.status, 200);
    const sync = await waitSse(sse, (e) => e.event === 'sync', 3000, 'filtered sync');
    const baseF = sync.data.revision;
    const wm = await oapi('PATCH', '/rooms/' + code + '/mvp', { visible: false });
    eq(wm.status, 200);
    await sleep(220);
    assert(!sse.events.some((e) => e.event === 'patch' && e.data.revision === wm.json.revision), 'mvp.update must not pass bp.*,scene.change');
    assert(!sse.events.some((e) => e.event === 'presence' || e.event === 'timer'), 'only filtered patch/sync events expected');
    const ws = await oapi('PUT', '/rooms/' + code + '/scene', { current: 'lineup' });
    eq(ws.status, 200);
    const ps = await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === ws.json.revision, 3000, 'scene patch passes');
    eq(ps.data.event.type, 'scene.change');
    const wb = await oapi('POST', '/rooms/' + code + '/bp/start', {});
    eq(wb.status, 200);
    const pb = await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === wb.json.revision, 3000, 'bp.start passes');
    eq(pb.data.event.type, 'bp.start'); assert(pb.data.event.type.startsWith('bp.'), 'bp prefix');
    // 过滤重连：自 baseF 起只有一条不匹配的 mvp.update → 无命中可回放时必须以 sync 收尾，不能静默
    const fl = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?key=' + encodeURIComponent(S.keyRaw) + '&events=' + encodeURIComponent('bp.*') + '&lastEventId=' + baseF);
    try {
      const first = await waitSse(fl, (e) => e.event === 'patch' || e.event === 'sync', 3000, 'filtered fallback');
      assert(first.event === 'sync' || (first.event === 'patch' && first.data.event && String(first.data.event.type).startsWith('bp.')), 'filtered replay yields bp patches or sync; got ' + first.event + ' ' + JSON.stringify(first.data && first.data.event));
    } finally { fl.close(); }
  } finally { sse.close(); await sleep(80); }
  // scoreboard.* 另一条过滤连接
  const s2 = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?key=' + encodeURIComponent(S.keyRaw) + '&events=' + encodeURIComponent('scoreboard.*'));
  try {
    await waitSse(s2, (e) => e.event === 'sync', 3000, 'scoreboard filter sync');
    const w = await oapi('PATCH', '/rooms/' + code + '/scoreboard', { visible: true });
    eq(w.status, 200);
    const p = await waitSse(s2, (e) => e.event === 'patch' && e.data.revision === w.json.revision, 3000, 'scoreboard prefix patch');
    eq(p.data.event.type, 'scoreboard.update');
  } finally { s2.close(); await sleep(60); }
  // state.patch 视为匹配全部状态事件
  const s3 = await openSse(srv.base + '/open/v1/rooms/' + code + '/events?key=' + encodeURIComponent(S.keyRaw) + '&events=state.patch');
  try {
    await waitSse(s3, (e) => e.event === 'sync', 3000, 'state.patch filter sync');
    const w = await oapi('PATCH', '/rooms/' + code + '/mvp', { visible: true, title: 'SSE-state' });
    eq(w.status, 200);
    const p = await waitSse(s3, (e) => e.event === 'patch' && e.data.revision === w.json.revision, 3000, 'state.patch matches all');
    eq(p.data.event.type, 'mvp.update');
  } finally { s3.close(); await sleep(60); }
});

await run.test('SSE 错误：未知房间 404 ROOM_NOT_FOUND；错误 Key 401', async () => {
  const good = await fetch(srv.base + '/open/v1/rooms/ZZZZZZ/events?key=' + encodeURIComponent(S.keyRaw), { headers: { Accept: 'text/event-stream' } });
  eq(good.status, 404); const gj = await good.json(); eq(gj.error.code, 'ROOM_NOT_FOUND');
  const bad = await fetch(srv.base + '/open/v1/rooms/' + S.roomCode + '/events?key=bad', { headers: { Accept: 'text/event-stream' } });
  eq(bad.status, 401); const bj = await bad.json(); eq(bj.error.code, 'UNAUTHORIZED');
});

run.group('WebSocket (/open/v1/ws)');

function openWsUrl(params) { const u = new URL(srv.base.replace(/^http/, 'ws') + '/open/v1/ws'); for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v)); return u.toString(); }

await run.test('升级前鉴权：无 key 401、错 key 401、缺 room 400、未知 room 404（原始的 HTTP 握手响应）', async () => {
  let r = await rawUpgrade(srv.port, '/open/v1/ws?room=' + S.roomCode);
  eq(r.status, 401); assert(r.raw.includes('UNAUTHORIZED'), 'no-key body code: ' + r.body.slice(0, 120));
  r = await rawUpgrade(srv.port, '/open/v1/ws?room=' + S.roomCode + '&key=' + encodeURIComponent('arena_live_' + '0'.repeat(48)));
  eq(r.status, 401); assert(r.raw.includes('UNAUTHORIZED'), 'bad-key body code');
  r = await rawUpgrade(srv.port, '/open/v1/ws?key=' + encodeURIComponent(S.keyRaw));
  eq(r.status, 400); assert(r.body.includes('BAD_REQUEST') || r.raw.includes('BAD_REQUEST'), 'missing room 400: ' + r.body.slice(0, 120));
  r = await rawUpgrade(srv.port, '/open/v1/ws?key=' + encodeURIComponent(S.keyRaw) + '&room=ZZZZZZ');
  eq(r.status, 404); assert(r.body.includes('ROOM_NOT_FOUND') || r.raw.includes('ROOM_NOT_FOUND'), 'unknown room 404: ' + r.body.slice(0, 120));
  // 普通（非开放）WS 路径不受影响：无 token 的 viewer 仍可连接
  const v = await WsClient.connect(new URL(srv.base.replace(/^http/, 'ws') + '/ws?room=' + S.roomCode + '&role=viewer').toString());
  try { const sy = await v.waitType('sync'); eq(sy.room, S.roomCode); } finally { v.close(); await sleep(60); }
});

await run.test('API Key 直连：先收 sync；?role=director 被强制为 viewer；patch 与 HTTP 写同 revision', async () => {
  const code = S.roomCode;
  const c = await WsClient.connect(openWsUrl({ key: S.keyRaw, room: code, role: 'director', token: 'bogus' }));
  try {
    const sync = await c.waitType('sync');
    eq(sync.room, code); eq(sync.state.code, code); assert(!('directorToken' in sync.state), 'sync hides directorToken');
    eq(sync.state.connections.viewer, 1, 'openapi ws counted as viewer'); eq(sync.state.connections.director, 0, 'director role must be forced to viewer');
    const w = await oapi('PATCH', '/rooms/' + code + '/scoreboard', { visible: true });
    eq(w.status, 200);
    const m = await c.waitFor((x) => x.type === 'state.patch' && x.revision === w.json.revision, 3000, 'openapi ws patch');
    eq(m.room, code); eq(m.event.type, 'scoreboard.update'); assert(m.patch && m.patch.games, 'patch payload');
    assert(typeof m.serverTime === 'number', 'serverTime');
  } finally { c.close(); await sleep(100); }
});

await run.test('?events=bp.* 过滤：mvp/scene 不推、bp.start 推送', async () => {
  const code = S.roomCode;
  const c = await WsClient.connect(openWsUrl({ key: S.keyRaw, room: code, events: 'bp.*' }));
  try {
    await c.waitType('sync');
    const wm = await oapi('PATCH', '/rooms/' + code + '/mvp', { visible: true, title: 'WS-filter-mvp' });
    eq(wm.status, 200);
    const ws = await oapi('PUT', '/rooms/' + code + '/scene', { current: 'bp' });
    eq(ws.status, 200);
    await sleep(250);
    assert(!c.messages.some(({ msg }) => msg.type === 'state.patch' && msg.revision === wm.json.revision), 'mvp must be filtered');
    assert(!c.messages.some(({ msg }) => msg.type === 'state.patch' && msg.revision === ws.json.revision), 'scene must be filtered');
    // 房间 BP 已由 SSE 测试开始 → 先 reset 再开始，产生新的 bp.start 事件
    const reset = await oapi('POST', '/rooms/' + code + '/bp/reset', {});
    eq(reset.status, 200);
    await sleep(120);
    const wb = await oapi('POST', '/rooms/' + code + '/bp/start', {});
    eq(wb.status, 200);
    const m = await c.waitFor((x) => x.type === 'state.patch' && x.revision === wb.json.revision, 3000, 'bp.start ws patch');
    eq(m.event.type, 'bp.start');
  } finally { c.close(); await sleep(100); }
});

run.group('管理 API — Webhook CRUD 与校验');

await run.test('创建校验：url/events/description/enabled/secret 非法均 400 VALIDATION_ERROR；合法创建返回 whsec_ 密钥与默认值', async () => {
  const bad = [
    { url: 'ftp://example.com/x' },
    { url: '' },
    { url: 'not a url' },
    { url: 'http://x.test/', events: [] },
    { url: 'http://x.test/', events: 'scoreboard.*' },
    { url: 'http://x.test/', events: ['bad event!'] },
    { url: 'http://x.test/', events: ['a'.repeat(49)] },
    { url: 'http://x.test/', events: Array.from({ length: 33 }, (_, i) => 'evt' + i) },
    { url: 'http://x.test/', description: 'x'.repeat(201) },
    { url: 'http://x.test/', enabled: 'yes' },
    { url: 'http://x.test/', secret: 'sh' + 'ort' },
    { url: 'http://x.test/', secret: 'has' + '\n' + 'newline-12345' },
  ];
  for (const b of bad) { const r = await api.post('/api/openapi/webhooks', b); errIs(r, 400, 'VALIDATION_ERROR'); }
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('crud'), description: '计分板推送' });
  eq(c.status, 201);
  const w = c.json.record;
  assert(/^whk_[0-9a-f]{12}$/.test(w.id), 'webhook id format');
  eq(w.url, hookUrl('crud')); deepEq(w.events, ['*']); eq(w.enabled, true); eq(w.description, '计分板推送');
  assert(/^whsec_[0-9a-f]{48}$/.test(w.secret), 'auto secret format');
  eq(w.updatedAt, w.createdAt);
  S.deletedHookId = w.id;
  const listed = await api.get('/api/openapi/webhooks');
  eq(listed.json.total, 1); eq(listed.json.items[0].id, w.id); eq(listed.json.items[0].secret, w.secret);
  const p = await api.patch('/api/openapi/webhooks/' + w.id, { events: ['scoreboard.*', 'bp.start'], description: '改', enabled: false });
  eq(p.status, 200); deepEq(p.json.record.events, ['scoreboard.*', 'bp.start']); eq(p.json.record.description, '改'); eq(p.json.record.enabled, false); eq(p.json.record.secret, w.secret);
  assert(p.json.record.updatedAt >= w.updatedAt, 'updatedAt bumped');
  errIs(await api.patch('/api/openapi/webhooks/whk_000000000000', { enabled: true }), 404, 'WEBHOOK_NOT_FOUND');
  errIs(await api.del('/api/openapi/webhooks/whk_000000000000'), 404, 'WEBHOOK_NOT_FOUND');
  errIs(await api.post('/api/openapi/webhooks/whk_000000000000/test', {}), 404, 'WEBHOOK_NOT_FOUND');
  const del = await api.del('/api/openapi/webhooks/' + w.id);
  eq(del.status, 200); eq(del.json.deleted, true);
  const l2 = await api.get('/api/openapi/webhooks'); eq(l2.json.total, 0);
});

run.group('Webhook 投递、签名与重试');

await run.test('过滤匹配 scoreboard.*：不匹配的 mvp 不投递；命中后 HMAC-SHA256 原始体验签、头部与负载字段齐全、记录 success', async () => {
  resetRx(200);
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('flow'), events: ['scoreboard.*'] });
  eq(c.status, 201); const wh = c.json.record;
  try {
    const wm = await oapi('PATCH', '/rooms/' + S.roomCode + '/mvp', { visible: true, title: 'hook-miss' });
    eq(wm.status, 200);
    await sleep(280);
    assert(hooksOn('flow').length === 0, 'mvp.update must not reach scoreboard.* webhook');
    let dl = await getDeliveries();
    assert(!dl.items.some((d) => d.revision === wm.json.revision && d.webhookId === wh.id), 'no delivery record for filtered event');
    const ws = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
    eq(ws.status, 200);
    const hs = await waitHooks('flow', 1, 5000);
    const h = hs[0];
    eq(h.headers['content-type'], 'application/json');
    eq(h.headers['user-agent'], 'Arena-Studio-OpenAPI/v1');
    eq(h.headers['x-arena-event'], 'state.patch');
    eq(h.headers['x-arena-event-type'], 'scoreboard.update');
    assert(/^evt_[0-9a-f]{16}$/.test(h.headers['x-arena-delivery']), 'X-Arena-Delivery format');
    eq(h.headers['x-arena-signature'], hmac(wh.secret, h.raw));
    assert(h.headers['x-arena-signature'] !== hmac('wrong-secret', h.raw), 'signature differs with wrong secret');
    const payload = JSON.parse(h.raw);
    eq(payload.id, h.headers['x-arena-delivery']); eq(payload.event, 'state.patch'); eq(payload.eventType, 'scoreboard.update');
    eq(payload.room, S.roomCode); eq(payload.revision, ws.json.revision);
    assert(typeof payload.serverTime === 'number' && typeof payload.createdAt === 'number', 'timestamps');
    assert(payload.data && payload.data.patch && payload.data.patch.games, 'payload.data.patch.games');
    eq(payload.data.event.type, 'scoreboard.update'); eq(payload.data.event.type, payload.eventType);
    assert(payload.data.full === true || payload.data.full === undefined, 'optional full flag');
    const d = await waitDelivery(payload.id, (x) => x.status === 'success' || x.status === 'failed');
    eq(d.status, 'success'); eq(d.statusCode, 200); eq(d.attempts, 1); eq(d.error, null);
    eq(d.webhookId, wh.id); eq(d.url, hookUrl('flow')); eq(d.event, 'state.patch'); eq(d.eventType, 'scoreboard.update');
    eq(d.room, S.roomCode); eq(d.revision, ws.json.revision);
    assert(typeof d.finishedAt === 'number' && d.finishedAt >= d.createdAt, 'finishedAt');
    const limited = await api.get('/api/openapi/deliveries?limit=1');
    eq(limited.status, 200); eq(limited.json.items.length, 1); eq(limited.json.items[0].id, payload.id); assert(limited.json.total >= 1, 'total');
    const ov = await api.get('/api/openapi/overview'); assert(ov.json.counts.deliveries >= 1 && ov.json.counts.webhooks === 1, 'overview counts');
    // PATCH 为 ['*'] 后 mvp.update 也命中
    const up = await api.patch('/api/openapi/webhooks/' + wh.id, { events: ['*'] });
    eq(up.status, 200); deepEq(up.json.record.events, ['*']);
    const wm2 = await oapi('PATCH', '/rooms/' + S.roomCode + '/mvp', { visible: true, title: 'hook-hit-all' });
    eq(wm2.status, 200);
    const hs2 = await waitHooks('flow', 2, 5000);
    const h2 = hs2[1];
    eq(h2.headers['x-arena-event-type'], 'mvp.update');
    const p2 = JSON.parse(h2.raw); eq(p2.revision, wm2.json.revision); eq(p2.data.event.type, 'mvp.update');
    await waitDelivery(p2.id, (x) => x.status === 'success');
    // enabled=false 后不再投递
    const off = await api.patch('/api/openapi/webhooks/' + wh.id, { enabled: false });
    eq(off.status, 200); eq(off.json.record.enabled, false);
    const w3 = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
    eq(w3.status, 200);
    await sleep(350);
    assert(hooksOn('flow').length === 2, 'disabled webhook must not deliver, count=' + hooksOn('flow').length);
    dl = await getDeliveries();
    assert(!dl.items.some((d) => d.revision === w3.json.revision && d.webhookId === wh.id), 'no delivery record for disabled webhook');
    // 重新启用后恢复
    eq((await api.patch('/api/openapi/webhooks/' + wh.id, { enabled: true })).status, 200);
    const w4 = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
    eq(w4.status, 200);
    await waitHooks('flow', 3, 5000);
  } finally { resetRx(200); try { await api.del('/api/openapi/webhooks/' + wh.id); } catch {} }
});

await run.test('testWebhook 同步投递 webhook.test：自定义 secret 验签、负载 message/webhookId；非 2xx 时一次即 failed 且管理 API 仍 200 返回投递结果', async () => {
  resetRx(200);
  const secret = ['my', 'webhook', 'secret', '0123456789'].join('-');
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('test'), events: ['mvp.update'], secret, description: '测试按钮' });
  eq(c.status, 201); const wh = c.json.record; eq(wh.secret, secret);
  try {
    const t = await api.post('/api/openapi/webhooks/' + wh.id + '/test', {});
    eq(t.status, 200);
    const d = t.json.delivery;
    eq(d.status, 'success'); eq(d.event, 'webhook.test'); eq(d.eventType, 'webhook.test'); eq(d.attempts, 1); eq(d.statusCode, 200); eq(d.error, null); eq(d.webhookId, wh.id); eq(d.room, null); eq(d.revision, null);
    assert(/^evt_[0-9a-f]{16}$/.test(d.id), 'delivery id');
    const hs = await waitHooks('test', 1, 3000);
    const h = hs[0];
    eq(h.headers['x-arena-event'], 'webhook.test'); eq(h.headers['x-arena-event-type'], 'webhook.test'); eq(h.headers['x-arena-delivery'], d.id);
    eq(h.headers['x-arena-signature'], hmac(secret, h.raw));
    const payload = JSON.parse(h.raw);
    eq(payload.id, d.id); eq(payload.event, 'webhook.test'); eq(payload.eventType, 'webhook.test'); eq(payload.room, null); eq(payload.revision, null);
    eq(payload.data.webhookId, wh.id); assert(typeof payload.data.message === 'string' && payload.data.message.length > 0, 'test message');
    // 失败测试：单次尝试、同步返回 failed
    resetRx(200); RX.queue = [500];
    const t2 = await api.post('/api/openapi/webhooks/' + wh.id + '/test', {});
    eq(t2.status, 200);
    const d2 = t2.json.delivery;
    eq(d2.status, 'failed'); eq(d2.attempts, 1); eq(d2.statusCode, 500); eq(d2.error, 'HTTP 500');
    assert(typeof d2.finishedAt === 'number', 'failed finishedAt');
    const listed = await waitDelivery(d2.id, () => true, 3000);
    eq(listed.status, 'failed');
    // enabled=false 的 webhook 仍可手动测试（测试为显式动作）
    await api.patch('/api/openapi/webhooks/' + wh.id, { enabled: false });
    resetRx(200);
    const t3 = await api.post('/api/openapi/webhooks/' + wh.id + '/test', {});
    eq(t3.status, 200); eq(t3.json.delivery.status, 'success');
  } finally { resetRx(200); try { await api.del('/api/openapi/webhooks/' + wh.id); } catch {} }
});

await run.test('重试：500 → 500 → 200 终态 success attempts=3，三次同 Delivery id / 同签名 / 同 body，间隔约 1.2s + 4s', async () => {
  resetRx(200);
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('retry-ok'), events: ['mvp.update'] });
  eq(c.status, 201); const wh = c.json.record;
  try {
    RX.queue = [500, 500, 200];
    const w = await oapi('PATCH', '/rooms/' + S.roomCode + '/mvp', { visible: true, title: 'retry-ok-' + Date.now() });
    eq(w.status, 200);
    const hs = await waitHooks('retry-ok', 3, 9000);
    deepEq(hs.map((h) => h.status), [500, 500, 200]);
    const id = hs[0].headers['x-arena-delivery'];
    for (const h of hs) { eq(h.headers['x-arena-delivery'], id); eq(h.headers['x-arena-signature'], hmac(wh.secret, h.raw)); eq(h.raw, hs[0].raw); }
    const payload = JSON.parse(hs[0].raw); eq(payload.revision, w.json.revision); eq(payload.data.event.type, 'mvp.update');
    const d = await waitDelivery(id, (x) => x.status === 'success' || x.status === 'failed', 11000);
    eq(d.status, 'success'); eq(d.attempts, 3); eq(d.statusCode, 200); eq(d.error, null); assert(typeof d.finishedAt === 'number', 'finishedAt');
    const gap1 = hs[1].at - hs[0].at; const gap2 = hs[2].at - hs[1].at;
    assert(gap1 >= 900 && gap1 <= 3500, 'first retry gap ~1.2s, got ' + gap1);
    assert(gap2 >= 3300 && gap2 <= 7000, 'second retry gap ~4s, got ' + gap2);
  } finally { resetRx(200); try { await api.del('/api/openapi/webhooks/' + wh.id); } catch {} }
});

await run.test('重试耗尽：持续 503 → 终态 failed attempts=3 statusCode=503 error=HTTP 503；失败记录保留', async () => {
  resetRx(200);
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('retry-fail'), events: ['mvp.update'] });
  eq(c.status, 201); const wh = c.json.record;
  try {
    RX.defaultStatus = 503;
    const w = await oapi('PATCH', '/rooms/' + S.roomCode + '/mvp', { visible: true, title: 'retry-fail-' + Date.now() });
    eq(w.status, 200);
    const hs = await waitHooks('retry-fail', 3, 9000);
    deepEq(hs.map((h) => h.status), [503, 503, 503]);
    const id = hs[0].headers['x-arena-delivery'];
    for (const h of hs) eq(h.headers['x-arena-delivery'], id);
    const d = await waitDelivery(id, (x) => x.status === 'success' || x.status === 'failed', 11000);
    eq(d.status, 'failed'); eq(d.attempts, 3); eq(d.statusCode, 503); eq(d.error, 'HTTP 503');
    assert(typeof d.finishedAt === 'number' && d.finishedAt >= d.createdAt, 'finishedAt');
    assert(!d.finishedAt || d.finishedAt - d.createdAt >= 5000, 'total backoff >= ~5.2s, got ' + (d.finishedAt - d.createdAt));
    const dl = await getDeliveries();
    const again = dl.items.find((x) => x.id === id);
    assert(again && again.status === 'failed', 'failed record retained in list');
  } finally { resetRx(200); try { await api.del('/api/openapi/webhooks/' + wh.id); } catch {} }
});

await run.test('删除 Webhook 后不再投递；历史投递记录仍保留', async () => {
  resetRx(200);
  const c = await api.post('/api/openapi/webhooks', { url: hookUrl('deleted'), events: ['scoreboard.*'] });
  eq(c.status, 201); const wh = c.json.record;
  const w1 = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
  eq(w1.status, 200);
  const hs = await waitHooks('deleted', 1, 5000); const id = hs[0].headers['x-arena-delivery'];
  const d = await waitDelivery(id, (x) => x.status === 'success'); eq(d.status, 'success');
  const del = await api.del('/api/openapi/webhooks/' + wh.id); eq(del.status, 200);
  const before = hooksOn('deleted').length;
  const w2 = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
  eq(w2.status, 200); await sleep(350);
  eq(hooksOn('deleted').length, before, 'no delivery after webhook deletion');
  const dl = await getDeliveries();
  assert(dl.items.some((x) => x.id === id), 'historical delivery kept');
  const whList = await api.get('/api/openapi/webhooks');
  assert(!whList.json.items.some((x) => x.id === wh.id), 'webhook gone');
});

run.group('AUTH_ENABLED=1 管理面与开放接口并存');

await run.test('管理 API 鉴权：无凭据/错凭据/API Key 均 401；房间导演令牌、OPENAPI_ADMIN_TOKEN 两种传递方式通过；开放接口 Key 在鉴权下仍可读写与建流', async () => {
  authSrv = await startServer({ tag: 'openapi-auth', env: { AUTH_ENABLED: '1', OPENAPI_ADMIN_TOKEN: 'adm_test_token_123456' } });
  const aapi = makeApi(authSrv.base);
  const room = await aapi.post('/api/rooms', { name: '鉴权开放房间', bo: 3, rules: { banCount: 0 } });
  eq(room.status, 201); const code = room.json.code; const director = room.json.directorToken;
  assert(typeof director === 'string' && director.length > 6, 'directorToken returned');
  const noAuth = await aapi.get('/api/openapi/overview');
  errIs(noAuth, 401, 'UNAUTHORIZED');
  errIs(await aapi.get('/api/openapi/keys', { headers: { 'X-Director-Token': 'wrong-director' } }), 401, 'UNAUTHORIZED');
  errIs(await aapi.get('/api/openapi/keys', { headers: { 'X-OpenAPI-Admin-Token': 'wrong-admin' } }), 401, 'UNAUTHORIZED');
  // 房间导演令牌（X-Director-Token）
  const ovD = await aapi.get('/api/openapi/overview', { headers: { 'X-Director-Token': director } });
  eq(ovD.status, 200); eq(ovD.json.adminAuthRequired, true); eq(ovD.json.hasAdminToken, true);
  // 同一个导演令牌走 Authorization: Bearer
  eq((await aapi.get('/api/openapi/keys', { headers: { Authorization: 'Bearer ' + director } })).status, 200);
  // OPENAPI_ADMIN_TOKEN：X-OpenAPI-Admin-Token 与 Authorization: Bearer
  eq((await aapi.get('/api/openapi/keys', { headers: { 'X-OpenAPI-Admin-Token': 'adm_test_token_123456' } })).status, 200);
  eq((await aapi.get('/api/openapi/keys', { headers: { Authorization: 'Bearer adm_test_token_123456' } })).status, 200);
  errIs(await aapi.get('/api/openapi/keys', { headers: { Authorization: 'Bearer adm_test_token_WRONG' } }), 401, 'UNAUTHORIZED');
  // 用导演令牌创建 API Key（验证 POST 也受保护）
  const created = await aapi.post('/api/openapi/keys', { name: '鉴权实例 Key' }, { headers: { 'X-OpenAPI-Admin-Token': 'adm_test_token_123456' } });
  eq(created.status, 201); const akey = created.json.key;
  // API Key 不能当管理员令牌
  errIs(await aapi.get('/api/openapi/keys', { headers: { Authorization: 'Bearer ' + akey } }), 401, 'UNAUTHORIZED');
  errIs(await aapi.get('/api/openapi/overview', { headers: { 'X-OpenAPI-Admin-Token': akey } }), 401, 'UNAUTHORIZED');
  errIs(await aapi.post('/api/openapi/keys', { name: 'x' }, { headers: { Authorization: 'Bearer ' + akey } }), 401, 'UNAUTHORIZED');
  // 开放接口 Key 在 AUTH_ENABLED=1 下依然可用；写请求由代理内部注入导演令牌
  const oHeader = { Authorization: 'Bearer ' + akey };
  const list = await http(authSrv.base, 'GET', '/open/v1/rooms', undefined, { headers: oHeader });
  eq(list.status, 200); assert(list.json.items.some((r) => r.code === code), 'room listed');
  const wr = await http(authSrv.base, 'PATCH', '/open/v1/rooms/' + code + '/mvp', { visible: true }, { headers: oHeader });
  eq(wr.status, 200); eq(wr.json.ok, true);
  const st = await http(authSrv.base, 'GET', '/open/v1/rooms/' + code + '/state', undefined, { headers: oHeader });
  eq(st.status, 200); eq(st.json.games[0].mvp.visible, true); assert(!('directorToken' in st.json), 'state hides token');
  // 管理列表能看到 lastUsedAt
  const keys = await aapi.get('/api/openapi/keys', { headers: { 'X-Director-Token': director } });
  eq(keys.json.total, 1); assert(keys.json.items[0].lastUsedAt > 0, 'lastUsedAt after open calls');
  // 未知房间写依旧 404
  errIs(await http(authSrv.base, 'PATCH', '/open/v1/rooms/ZZZZZZ/mvp', { visible: true }, { headers: oHeader }), 404, 'ROOM_NOT_FOUND');
  // 开放 WS：带 ?role=director 但仍强制 viewer，因此无需导演令牌也能连上
  const wu = new URL(authSrv.base.replace(/^http/, 'ws') + '/open/v1/ws');
  wu.searchParams.set('key', akey); wu.searchParams.set('room', code); wu.searchParams.set('role', 'director');
  const c = await WsClient.connect(wu.toString());
  try {
    const sync = await c.waitType('sync');
    eq(sync.room, code); eq(sync.state.connections.director, 0, 'forced viewer under AUTH_ENABLED'); eq(sync.state.connections.viewer, 1);
    const w2 = await http(authSrv.base, 'PATCH', '/open/v1/rooms/' + code + '/scoreboard', { visible: true }, { headers: oHeader });
    eq(w2.status, 200);
    const m = await c.waitFor((x) => x.type === 'state.patch' && x.revision === w2.json.revision, 3000, 'auth open ws patch');
    eq(m.event.type, 'scoreboard.update');
  } finally { c.close(); await sleep(80); }
  // 开放 SSE：?key= 可用；即便带 role=director 也按 viewer 处理
  const sse = await openSse(authSrv.base + '/open/v1/rooms/' + code + '/events?key=' + encodeURIComponent(akey) + '&role=director');
  try {
    eq(sse.res.status, 200);
    const sync = await waitSse(sse, (e) => e.event === 'sync', 3000, 'auth open sse sync');
    eq(sync.data.state.code, code);
    const w3 = await http(authSrv.base, 'PATCH', '/open/v1/rooms/' + code + '/mvp', { visible: false }, { headers: oHeader });
    eq(w3.status, 200);
    const p = await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === w3.json.revision, 3000, 'auth open sse patch');
    eq(p.data.event.type, 'mvp.update');
  } finally { sse.close(); await sleep(80); }
  await authSrv.cleanup(); authSrv = null;
});

run.group('持久化与重启');

await run.test('重启前落盘：Key、Webhook、投递记录重启后仍在；已删除 Key/Webhook 不复活；重启后 Key 有效、Webhook 仍能签名投递', async () => {
  // 准备持久化对象
  const pc = await api.post('/api/openapi/webhooks', { url: hookUrl('persist'), events: ['scoreboard.*'], description: '重启后仍在' });
  eq(pc.status, 201); const pers = pc.json.record; S.persistHookId = pers.id;
  const beforeKeys = (await api.get('/api/openapi/keys')).json;
  const beforeHooks = (await api.get('/api/openapi/webhooks')).json;
  const beforeDel = await getDeliveries();
  assert(beforeKeys.items.some((k) => k.id === S.keyId), 'key exists pre-restart');
  assert(beforeHooks.items.some((w) => w.id === pers.id && w.secret === pers.secret), 'webhook exists pre-restart');
  assert(beforeDel.items.length >= 1, 'deliveries exist pre-restart');
  // 存储为 120ms 防抖落盘；Windows 上 child.kill() 是强制终止不走 shutdown 钩子，先等落盘完成再重启。
  await sleep(350);
  const old = srv;
  await old.stop({ timeoutMs: 8000 });
  srv = await startServer({ dataDir: old.dataDir, tag: 'api-openapi-restart' });
  api = makeApi(srv.base);
  // 重启后 Key 仍有效
  const ok = await http(srv.base, 'GET', '/open/v1/rooms', undefined, { headers: authHeaders() });
  eq(ok.status, 200);
  const st = await http(srv.base, 'GET', '/open/v1/rooms/' + S.roomCode + '/state', undefined, { headers: authHeaders() });
  eq(st.status, 200); eq(st.json.name, '开放接口测试房·改名');
  // 已删除 Key 仍无效且不在列表
  errIs(await http(srv.base, 'GET', '/open/v1/rooms', undefined, { headers: { 'X-API-Key': S.deletedKeyRaw } }), 401, 'UNAUTHORIZED');
  const keys = await api.get('/api/openapi/keys');
  eq(keys.json.total, 1); eq(keys.json.items[0].id, S.keyId); assert(!keys.json.items.some((k) => k.id === S.deletedKeyId), 'deleted key does not resurrect');
  // Webhook 与投递记录仍在；已删除的不复活
  const hooks = await api.get('/api/openapi/webhooks');
  eq(hooks.json.total, 1); eq(hooks.json.items[0].id, pers.id); eq(hooks.json.items[0].secret, pers.secret); eq(hooks.json.items[0].url, hookUrl('persist')); deepEq(hooks.json.items[0].events, ['scoreboard.*']); eq(hooks.json.items[0].description, '重启后仍在');
  assert(!hooks.json.items.some((w) => w.id === S.deletedHookId), 'deleted webhook does not resurrect');
  const dl = await getDeliveries();
  assert(dl.items.length >= beforeDel.items.length, 'delivery history persists');
  for (const oldD of beforeDel.items.slice(0, 3)) assert(dl.items.some((d) => d.id === oldD.id), 'delivery ' + oldD.id + ' retained');
  // 重启后新事件仍触发 Webhook，并用持久化的 secret 正确签名
  resetRx(200);
  const ws = await oapi('PATCH', '/rooms/' + S.roomCode + '/scoreboard', { visible: true });
  eq(ws.status, 200);
  const hs = await waitHooks('persist', 1, 5000); const h = hs[0];
  eq(h.headers['x-arena-event'], 'state.patch'); eq(h.headers['x-arena-event-type'], 'scoreboard.update');
  eq(h.headers['x-arena-signature'], hmac(pers.secret, h.raw));
  const payload = JSON.parse(h.raw); eq(payload.revision, ws.json.revision); eq(payload.room, S.roomCode);
  const d = await waitDelivery(payload.id, (x) => x.status === 'success'); eq(d.attempts, 1);
  // 重启后的 SSE/WS 也正常
  const sse = await openSse(srv.base + '/open/v1/rooms/' + S.roomCode + '/events', { Authorization: 'Bearer ' + S.keyRaw });
  try { const sy = await waitSse(sse, (e) => e.event === 'sync', 3000, 'post-restart sse sync'); eq(sy.data.state.code, S.roomCode); }
  finally { sse.close(); await sleep(80); }
});

} catch (e) {
  console.error('[openapi suite] unexpected error:', e && e.stack || e);
  try { await run.test('未预期异常导致套件中止', () => { throw e; }); } catch {}
} finally {
  try { if (authSrv) await authSrv.cleanup(); } catch {}
  try { await srv.cleanup(); } catch {}
  try { await new Promise((r) => receiver.close(r)); } catch {}
  run.save('openapi.json');
}
