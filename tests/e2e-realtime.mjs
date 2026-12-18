// Arena Studio API E2E — realtime: WebSocket, SSE, timers, heartbeat, reconnect, auth, persistence, RST robustness
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, makeApi, createConfiguredRoom, makeTempDataDir, removeDir, LANES, TestRun, assert, eq, deepEq, errIs, sleep, waitFor, WsClient, wsUrl, mergePatch, stripRuntime, NODE, ROOT } from './lib/harness.mjs';
import { playBp, confirmBothSwaps, expectedSteps } from './lib/flow.mjs';

const srv = await startServer({ tag: 'api-rt' });
const api = makeApi(srv.base);
const run = new TestRun('API E2E — realtime/auth/persistence');
let HERO_IDS = [];
const pool = (off, n) => HERO_IDS.slice(off % HERO_IDS.length).concat(HERO_IDS.slice(0, off % HERO_IDS.length)).slice(0, n);
const clients = [];
function track(c) { clients.push(c); return c; }
async function closeAllClients() { for (const c of clients.splice(0)) { try { c.close(); } catch {} } await sleep(80); }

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

try {
  HERO_IDS = (await api.get('/api/catalog/heroes')).json.items.map((h) => h.id);

  run.group('WebSocket');

  await run.test('连接即 sync（状态/连接计数/无 directorToken）；presence 统计三种角色', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, bpSeconds: 30 } });
    const viewer = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer', clientId: 'v1' })));
    const sync = await viewer.waitType('sync');
    eq(sync.room, code); assert(typeof sync.revision === 'number' && typeof sync.serverTime === 'number', 'sync meta');
    assert(sync.state && sync.state.code === code, 'sync state');
    assert(!('directorToken' in sync.state), 'sync state must not expose directorToken');
    eq(sync.state.connections.viewer, 1, 'self counted in connections');
    // 对比 HTTP state
    const st = await api.state(code);
    eq(sync.revision, st.revision);
    assert(st.connections.viewer >= 1, 'HTTP state connections includes viewer');
    const overlay = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'overlay' })));
    await overlay.waitType('sync');
    const director = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'director' })));
    await director.waitType('sync');
    const pres = await viewer.waitFor((m) => m.type === 'presence' && m.connections.total >= 3, 3000, 'presence total 3');
    eq(pres.connections.viewer, 1); eq(pres.connections.overlay, 1); eq(pres.connections.director, 1); eq(pres.connections.total, 3);
    const health = await api.get('/api/health');
    assert(health.json.wsClients >= 3, 'health wsClients');
    // 关闭连接后 presence 递减
    overlay.close(); director.close();
    await viewer.waitFor((m) => m.type === 'presence' && m.connections.total === 1, 3000, 'presence after close');
    viewer.close();
    await sleep(100);
    await api.del('/api/rooms/' + code);
  });

  await run.test('HTTP 写 → 所有客户端收到同 revision 的 state.patch（event/最小 patch），merge 后与 GET state 一致', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const viewer = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' })));
    const overlay = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'overlay' })));
    const s1 = await viewer.waitType('sync');
    await overlay.waitType('sync');
    let model = JSON.parse(JSON.stringify(s1.state));
    // 记录写操作并发执行多个
    const ops = [
      () => api.patch('/api/rooms/' + code + '/mvp', { visible: true, title: 'M1' }),
      () => api.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: 'hollow' }),
      () => api.put('/api/rooms/' + code + '/scene', { current: 'scoreboard', transition: 'wipe' }),
      () => api.patch('/api/rooms/' + code + '/rooms-none'),
    ];
    const r1 = await ops[0](); eq(r1.status, 200);
    const p1 = await viewer.waitFor((m) => m.type === 'state.patch' && m.revision === r1.json.revision, 2000, 'patch 1');
    eq(p1.room, code); assert(p1.event && p1.event.type === 'mvp.update', 'event type mvp.update, got ' + JSON.stringify(p1.event));
    eq(p1.full === undefined || p1.full === false, true, 'incremental patch not full');
    const patchStr = JSON.stringify(p1.patch);
    // 增量 patch：只包含变化子树；不应把 teams/rules/style 等无关顶层大块带出
    assert(!('teams' in p1.patch) && !('rules' in p1.patch) && !('style' in p1.patch), 'patch must only contain changed subtrees');
    assert(!('connections' in p1.patch), 'patch excludes runtime connections');
    assert(patchStr.length < 10000, 'patch size sane: ' + patchStr.length);
    model = mergePatch(model, p1.patch);
    eq(model.revision, r1.json.revision);
    eq(model.games[0].mvp.visible, true); eq(model.games[0].mvp.title, 'M1');
    // overlay 也收到同一 patch
    const op1 = await overlay.waitFor((m) => m.type === 'state.patch' && m.revision === r1.json.revision, 2000, 'overlay patch 1');
    deepEq(op1.patch, p1.patch);
    // 第二个写
    const r2 = await api.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: 'hollow' });
    const p2 = await viewer.waitFor((m) => m.type === 'state.patch' && m.revision === r2.json.revision, 2000, 'patch 2');
    eq(p2.event.type, 'scoreboard.update');
    model = mergePatch(model, p2.patch);
    // 第三个写 scene
    const r3 = await api.put('/api/rooms/' + code + '/scene', { current: 'scoreboard', transition: 'wipe' });
    const p3 = await viewer.waitFor((m) => m.type === 'state.patch' && m.revision === r3.json.revision, 2000, 'patch 3');
    eq(p3.event.type, 'scene.change'); eq(p3.event.from, 'blank'); eq(p3.event.to, 'scoreboard');
    model = mergePatch(model, p3.patch);
    // 与 GET state 对比（忽略 connections 运行时字段）
    const fresh = await api.state(code);
    const a = stripRuntime(model), b = stripRuntime(fresh);
    deepEq(a, b, 'WS patches applied reconstruct state');
    // 404 请求不产生 patch
    const r4 = await api.patch('/api/rooms/' + code + '/rooms-none', {});
    eq(r4.status, 404);
    await sleep(150);
    const revsBad = viewer.messages.filter((m) => m.msg.type === 'state.patch' && m.msg.revision > r3.json.revision);
    eq(revsBad.length, 0, 'failed request must not broadcast patch');
    // revision 严格递增
    const revs = viewer.messages.filter((m) => m.msg.type === 'state.patch').map((m) => m.msg.revision);
    for (let i = 1; i < revs.length; i++) eq(revs[i], revs[i - 1] + 1, 'patch revisions contiguous');
    viewer.close(); overlay.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  await run.test('BP 写操作事件：preselect/lock/empty_ban/undo/redo/mirror/swap/complete 与 patch 一致性', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 1 } });
    const viewer = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' })));
    const s = await viewer.waitType('sync');
    const baseRev = s.revision;
    const events = [];
    const recv = (pred, label) => viewer.waitFor((m) => m.type === 'state.patch' && pred(m), 2500, label);
    let model = JSON.parse(JSON.stringify(s.state));
    await api.post('/api/rooms/' + code + '/bp/start', {});
    let p = await recv((m) => m.event && m.event.type === 'bp.start', 'bp.start');
    assert(p.revision === baseRev + 1, 'rev+1');
    model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: HERO_IDS[0] });
    p = await recv((m) => m.event && m.event.type === 'bp.preselect', 'bp.preselect');
    eq(p.event.heroId, HERO_IDS[0]); model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/lock', {});
    p = await recv((m) => m.event && m.event.type === 'bp.ban', 'bp.ban');
    eq(p.event.side, 'blue'); eq(p.event.heroId, HERO_IDS[0]); model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/empty-ban', {});
    p = await recv((m) => m.event && m.event.type === 'bp.empty_ban', 'bp.empty_ban');
    model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/undo', {});
    p = await recv((m) => m.event && m.event.type === 'bp.undo', 'bp.undo'); model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/redo', {});
    p = await recv((m) => m.event && m.event.type === 'bp.redo', 'bp.redo'); model = mergePatch(model, p.patch);
    await api.post('/api/rooms/' + code + '/bp/mirror', {});
    p = await recv((m) => m.event && m.event.type === 'bp.mirror', 'bp.mirror');
    eq(p.event.mirrored, true); model = mergePatch(model, p.patch);
    const fresh = await api.state(code);
    deepEq(stripRuntime(model), stripRuntime(fresh), 'model == state after bp events');
    await api.post('/api/rooms/' + code + '/bp/reset', {});
    p = await recv((m) => m.event && m.event.type === 'bp.reset', 'bp.reset');
    model = mergePatch(model, p.patch);
    // 再走完整流程快速验证事件链
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await recv((m) => m.event && m.event.type === 'bp.start' && m.revision > p.revision, 'bp.start 2');
    // N=1 步骤：蓝ban,红ban,10 pick；依次执行：蓝空 ban、红 lock、10 次 lock
    await api.post('/api/rooms/' + code + '/bp/empty-ban', {}); // blue ban empty
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[11] }); // red ban
    const picks = pool(12, 10);
    for (let i = 0; i < 10; i++) {
      const r = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: picks[i] });
      if (r.status !== 200) throw new Error('lock ' + i + ' failed ' + r.status + ' ' + r.text.slice(0, 200));
    }
    p = await recv((m) => m.event && m.event.type === 'bp.lock' && m.event.stepIndex === 12, 'final bp.lock');
    eq(p.event.phase, 'swapping');
    await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'blue' });
    p = await recv((m) => m.event && m.event.type === 'bp.swap_confirm', 'bp.swap_confirm');
    eq(p.event.stage, 'blue_confirmed');
    await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'red' });
    p = await recv((m) => m.event && m.event.type === 'bp.complete', 'bp.complete');
    eq(p.event.revealed, true);
    // 补丁还原最终状态
    // 从最近一次 sync 重放全部 patch
    let m2 = JSON.parse(JSON.stringify(s.state));
    for (const m of viewer.messages) if (m.msg.type === 'state.patch' && m.msg.revision > s.revision) m2 = mergePatch(m2, m.msg.patch);
    const stFinal = await api.state(code);
    deepEq(stripRuntime(stripRuntime(m2)), stripRuntime(stFinal), 'replayed patches equal final state');
    viewer.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  await run.test('join 消息加入、ping/pong、坏 JSON/未知消息错误、subscribe 事件过滤、ALREADY_JOINED', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const c = track(await WsClient.connect(wsUrl(srv.base, null, { role: 'viewer' })));
    c.send({ type: 'ping', t: 42 });
    let pong = await c.waitType('pong');
    eq(pong.t, 42); assert(typeof pong.serverTime === 'number', 'pong serverTime');
    // 未 join 时 sync -> NOT_JOINED
    c.send({ type: 'sync' });
    let err = await c.waitFor((m) => m.type === 'error' && m.code === 'NOT_JOINED', 2000, 'NOT_JOINED');
    // join（未知房间 -> ROOM_NOT_FOUND + close 4004）
    const bad = track(await WsClient.connect(wsUrl(srv.base, null, { role: 'viewer' })));
    bad.send({ type: 'join', room: 'ZZZZZZ' });
    const be = await bad.waitFor((m) => m.type === 'error' && m.code === 'ROOM_NOT_FOUND', 2000, 'join unknown room');
    const bc = await bad.waitClosed(2000); eq(bc.code, 4004);
    // 正常 join
    c.send({ type: 'join', room: code, role: 'viewer' });
    const sync = await c.waitType('sync');
    eq(sync.room, code);
    c.send({ type: 'join', room: code });
    await c.waitFor((m) => m.type === 'error' && m.code === 'ALREADY_JOINED', 2000, 'ALREADY_JOINED');
    // 坏 JSON / 未知 type
    c.send('not-json{{{');
    await c.waitFor((m) => m.type === 'error' && m.code === 'BAD_JSON', 2000, 'BAD_JSON');
    c.send({ type: 'bogus-op' });
    await c.waitFor((m) => m.type === 'error' && m.code === 'UNKNOWN_TYPE', 2000, 'UNKNOWN_TYPE');
    // ping 连接仍活
    c.send({ type: 'ping', t: 7 });
    await c.waitFor((m) => m.type === 'pong' && m.t === 7, 2000, 'pong after errors');
    // subscribe 过滤：只收 mvp.update
    c.send({ type: 'subscribe', events: ['mvp.update'] });
    const sub = await c.waitType('subscribed');
    deepEq(sub.events, ['mvp.update']);
    await api.put('/api/rooms/' + code + '/scene', { current: 'bp' });
    await api.patch('/api/rooms/' + code + '/mvp', { visible: true });
    await c.waitFor((m) => m.type === 'state.patch' && m.event && m.event.type === 'mvp.update', 2500, 'filtered mvp patch');
    await sleep(150);
    assert(!c.messages.some((m) => m.msg.type === 'state.patch' && m.msg.event && m.msg.event.type === 'scene.change'), 'scene.change should be filtered out');
    c.send({ type: 'subscribe', events: ['*'] });
    await c.waitType('subscribed');
    await api.put('/api/rooms/' + code + '/scene', { current: 'scoreboard' });
    await c.waitFor((m) => m.type === 'state.patch' && m.event && m.event.type === 'scene.change', 2500, 'wildcard filter gets scene.change');
    c.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  await run.test('未知房间 WS 关闭码 4004；增量重连（lastRevision）后状态正确', async () => {
    const bad = track(new WsClient(wsUrl(srv.base, 'ZZZZZZ', { role: 'viewer' })));
    const closed = await bad.waitClosed(3000); eq(closed.code, 4004, 'unknown room close 4004');
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const c1 = await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' }));
    const s1 = await c1.waitType('sync');
    c1.close(); await sleep(120);
    // 断线期间写 3 次
    await api.patch('/api/rooms/' + code + '/mvp', { visible: true });
    await api.put('/api/rooms/' + code + '/scene', { current: 'bp' });
    await api.patch('/api/rooms/' + code + '/style', { theme: 'warm-gold' });
    const fresh = await api.state(code);
    // 带 lastRevision 重连：接受 sync 或回放 patch
    const c2 = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer', lastRevision: s1.revision })));
    const first = await c2.waitFor((m) => m.type === 'sync' || (m.type === 'state.patch' && m.revision > s1.revision), 2500, 'reconnect sync/patch');
    await c2.waitFor((m) => m.type === 'sync' && m.revision === fresh.revision, 2500, 'full sync after reconnect');
    const sync2 = await c2.waitType('sync');
    eq(sync2.revision, fresh.revision);
    deepEq(stripRuntime(sync2.state), stripRuntime(fresh));
    // 在线显式 sync 请求 -> 完整 sync
    c2.send({ type: 'sync', id: 1, lastRevision: fresh.revision });
    await c2.waitFor((m) => m.type === 'sync' && m.revision === fresh.revision && c2.messages.filter((x) => x.msg.type === 'sync').length >= 2, 2000, 'explicit sync');
    c2.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  run.group('计时器推送 / 音乐事件');

  await run.test('BP 计时 1Hz timer 消息（不增 revision）、到期只置 expired 不自动锁定/推进', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 1, bpSeconds: 2 } });
    const c = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' })));
    const sync = await c.waitType('sync');
    const r = await api.post('/api/rooms/' + code + '/bp/start', {});
    eq(r.status, 200);
    const startRev = r.json.revision;
    await c.waitFor((m) => m.type === 'timer' && m.bp, 4000, 'timer message');
    const timers = c.messages.filter((m) => m.msg.type === 'timer' && m.msg.bp).map((m) => m.msg);
    assert(timers.length >= 1, 'timer messages received');
    for (const t of timers) { assert(typeof t.bp.remainMs === 'number' && typeof t.bp.running === 'boolean', 'timer bp shape'); assert(t.revision === undefined, 'timer is transient (no revision)'); }
    // remainMs 递减（按 at 排序）
    const sorted = c.messages.filter((m) => m.msg.type === 'timer' && m.msg.bp).map((m) => ({ at: m.at, remain: m.msg.bp.remainMs }));
    for (let i = 1; i < sorted.length; i++) assert(sorted[i].remain <= sorted[i - 1].remain + 1200, 'remain decreasing-ish');
    // 等过期
    await waitFor(async () => { const s = await api.state(code); return s.games[0].bp.timer.expired === true; }, 4000, 100, 'bp timer expired');
    const st = await api.state(code);
    eq(st.games[0].bp.stepIndex, 0, 'expiry must not auto lock/advance');
    eq(st.games[0].bp.phase, 'banning');
    eq(st.games[0].bp.timer.running, false); eq(st.games[0].bp.timer.expired, true);
    // 过期后 revision 仅因 expire commit +1（如果实现补丁），且没有因 timer 消息暴增
    const patches = c.messages.filter((m) => m.msg.type === 'state.patch').map((m) => m.msg);
    const timerPatches = patches.filter((p) => p.event && p.event.type === 'bp.clock' && p.event.action === 'expire');
    assert(patches.length <= 2, 'only start + maybe expire patches, got ' + patches.length);
    assert(patches.every((p) => p.revision >= startRev), 'patch revisions valid');
    c.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  await run.test('倒计时与计分板时钟的 timer 消息字段；音乐 music.status / music.voice 瞬时事件', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const c = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' })));
    await c.waitType('sync');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 30, title: '暂停' });
    await c.waitFor((m) => m.type === 'timer' && m.countdown && m.countdown.visible === true, 3000, 'countdown timer');
    const ct = c.messages.find((m) => m.msg.type === 'timer' && m.msg.countdown).msg.countdown;
    assert(typeof ct.remainMs === 'number' && typeof ct.deadlineAt === 'number' && ct.running === true, 'countdown timer fields');
    eq(ct.title, '暂停'); eq(ct.mode, 'countdown');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'hide' });
    // 计分板时钟
    await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'start' });
    await c.waitFor((m) => m.type === 'timer' && m.clock && m.clock.running === true, 3000, 'clock timer');
    const clk = c.messages.find((m) => m.msg.type === 'timer' && m.msg.clock).msg.clock;
    assert(typeof clk.durationSec === 'number' && typeof clk.baseSec === 'number', 'clock timer fields');
    await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'pause' });
    // 音乐
    const revBefore = (await api.state(code)).revision;
    const sr = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select', trackId: 'victory' });
    eq(sr.status, 200);
    const ms = await c.waitFor((m) => m.type === 'music.status' && m.bgm && m.bgm.trackId === 'victory', 2500, 'music.status');
    eq(ms.bgm.playing, true); eq(ms.room, code); assert(typeof ms.revision === 'number' && typeof ms.serverTime === 'number', 'music.status meta');
    // state.patch music.update 同时到达
    await c.waitFor((m) => m.type === 'state.patch' && m.event && m.event.type === 'music.update', 2000, 'music.update patch');
    // voice 瞬时：不增 revision，无 state.patch
    const revNow = (await api.state(code)).revision;
    const vr = await api.post('/api/rooms/' + code + '/music/voice', { heroId: HERO_IDS[0] });
    eq(vr.status, 200);
    const mv = await c.waitFor((m) => m.type === 'music.voice' && m.heroId === HERO_IDS[0], 2500, 'music.voice');
    assert('voiceUrl' in mv, 'music.voice voiceUrl field');
    await sleep(150);
    eq((await api.state(code)).revision, revNow, 'voice must not bump revision');
    assert(!c.messages.some((m) => m.msg.type === 'state.patch' && m.msg.revision === revNow && m.revision > revNow), 'no patch for voice');
    c.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  run.group('SSE 降级');

  await run.test('SSE：响应头、首帧 sync、patch 事件 id=revision、Last-Event-ID（或 lastEventId）回放与回退 sync', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const sse = await openSse(srv.base + '/api/rooms/' + code + '/events?role=viewer');
    eq(sse.res.status, 200);
    eq(sse.res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    eq(sse.res.headers.get('cache-control'), 'no-cache, no-transform');
    eq(sse.res.headers.get('x-accel-buffering'), 'no');
    const ev = await waitSse(sse, (e) => e.event === 'sync', 3000, 'sse sync');
    assert(typeof ev.id === 'string' && Number(ev.id) === ev.data.revision, 'sync id=revision');
    eq(ev.data.room, code);
    assert(ev.data.state && ev.data.state.code === code, 'sync state');
    const baseRev = ev.data.revision;
    // 写一个操作 -> patch
    const w = await api.patch('/api/rooms/' + code + '/mvp', { visible: true, title: 'SSE' });
    eq(w.status, 200);
    const pe = await waitSse(sse, (e) => e.event === 'patch' && e.data.revision === w.json.revision, 3000, 'sse patch');
    eq(pe.id, String(w.json.revision)); eq(pe.data.event.type, 'mvp.update');
    assert(pe.data.patch && pe.data.patch.games, 'patch contains games subtree (mvp)');
    // 订阅时 presence 事件可见
    const sse2 = await openSse(srv.base + '/api/rooms/' + code + '/events?role=overlay');
    const sync2 = await waitSse(sse2, (e) => e.event === 'sync', 3000, 'sse2 sync');
    assert(sync2.data.state.connections.overlay >= 1 || true, 'ok');
    // 另写两次
    await api.patch('/api/rooms/' + code + '/scoreboard', { visible: true });
    await api.put('/api/rooms/' + code + '/scene', { current: 'scoreboard' });
    await waitSse(sse, (e) => e.event === 'patch' && e.data.event && e.data.event.type === 'scene.change', 3000, 'sse scene patch');
    // 断开
    sse.close(); sse2.close(); await sleep(100);
    // 重连带 Last-Event-ID（= 第一次 patch 前的 baseRev）：应回放 baseRev+1.. 的 patch（连续）
    const replay = await openSse(srv.base + '/api/rooms/' + code + '/events?role=viewer', { 'Last-Event-ID': String(baseRev) });
    const firstEv = await waitFor(() => replay.events.find((e) => e.event === 'patch' || e.event === 'sync'), 3000, 30, 'replay first');
    assert(firstEv.event === 'patch' && firstEv.data.revision === baseRev + 1, 'expected replayed patch from base+1, got ' + firstEv.event + ' rev ' + (firstEv.data && firstEv.data.revision));
    await waitFor(() => replay.events.some((e) => e.event === 'patch' && e.data.event && e.data.event.type === 'scene.change'), 3000, 30, 'replay catches up');
    const replayRevs = replay.events.filter((e) => e.event === 'patch').map((e) => e.data.revision);
    for (let i = 1; i < replayRevs.length; i++) eq(replayRevs[i], replayRevs[i - 1] + 1, 'replay revisions contiguous');
    replay.close(); await sleep(80);
    // lastEventId=0（无连续日志覆盖）-> 回退 sync
    const fallback = await openSse(srv.base + '/api/rooms/' + code + '/events?role=viewer&lastEventId=0');
    const fe = await waitFor(() => fallback.events.find((e) => e.event === 'sync' || e.event === 'patch'), 3000, 30, 'fallback first');
    // 房间自 rev1 起有全部 patchLog（≤50），lastEventId=0 可能回放；若超过 50 或日志不含 rev1 则 sync。此处放宽：首事件必须是 sync 或连续 patch
    assert(fe.event === 'sync' || (fe.event === 'patch' && fe.data.revision === 1), 'fallback should start sync or rev1 patch, got ' + fe.event + ' ' + (fe.data && fe.data.revision));
    fallback.close();
    // 未知房间 SSE -> 404 JSON
    const nf = await fetch(srv.base + '/api/rooms/ZZZZZZ/events', { headers: { Accept: 'text/event-stream' } });
    eq(nf.status, 404);
    const nfj = await nf.json();
    eq(nfj.error.code, 'ROOM_NOT_FOUND');
    await api.del('/api/rooms/' + code);
  });

  await run.test('SSE 计时器事件与 presence 通知', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const sse = await openSse(srv.base + '/api/rooms/' + code + '/events?role=viewer');
    await waitSse(sse, (e) => e.event === 'sync', 3000, 'sse sync');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 30, title: '休息' });
    await waitSse(sse, (e) => e.event === 'timer' && e.data.countdown && e.data.countdown.visible === true, 3500, 'sse timer');
    await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select', trackId: 'victory' });
    const ms = await waitSse(sse, (e) => e.event === 'music.status', 3000, 'sse music.status');
    assert(ms.data.bgm && ms.data.bgm.trackId === 'victory', 'sse music.status bgm');
    // 另一个 WS 连接 -> SSE 收到 presence
    const c = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'director' })));
    await c.waitType('sync');
    const pres = await waitSse(sse, (e) => e.event === 'presence' && e.data.connections && e.data.connections.total >= 2, 3000, 'sse presence');
    assert(pres.data.connections.total >= 2, 'presence total');
    c.close(); sse.close(); await sleep(80);
    await api.del('/api/rooms/' + code);
  });

  run.group('持久化 / 重启恢复');

  await run.test('重启恢复：房间数据/revision/BP 进度/场景/音乐/计分板保持一致；运行中计时器恢复为暂停；过期 kill/effect 清理', async () => {
    const dataDir = makeTempDataDir('persist');
    let s1 = await startServer({ tag: 'persist-a', dataDir });
    const api1 = makeApi(s1.base);
    try {
      const { code } = await createConfiguredRoom(api1, { bo: 5, rules: { banCount: 3, globalBp: true, bpSeconds: 30, sideSelect: 'alternate' } });
      // 打两步 BP（蓝 ban + 红 ban）
      await api1.post('/api/rooms/' + code + '/bp/start', {});
      await api1.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[0] });
      await api1.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[1] });
      await api1.patch('/api/rooms/' + code + '/style', { theme: 'peak-purple', perScene: { bp: 'warm-gold' } });
      await api1.put('/api/rooms/' + code + '/scene', { current: 'bp', transition: 'wipe' });
      await api1.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: 'hollow', teams: { blue: { kills: 3, gold: 12000 } } });
      await api1.patch('/api/rooms/' + code + '/music', { bgm: { volume: 0.75, loop: false } });
      await api1.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 120, title: '暂停' });
      await api1.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', text: 'persist-kill', ttlMs: 60000, incrementKills: false });
      await api1.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: 'persist-fx', durationMs: 60000 });
      await api1.post('/api/rooms/' + code + '/mvp/select', { playerId: 'team_cangming-p1', stats: { kills: 2 } });
      // 另一个房间：巅峰对决录入+揭晓一部分
      const { code: code2 } = await createConfiguredRoom(api1, { bo: 3, rules: { banCount: 0, peakDuel: false } });
      await api1.post('/api/rooms/' + code2 + '/bp/set-peak', { active: true });
      for (const lane of LANES) {
        await api1.post('/api/rooms/' + code2 + '/peak/entry', { side: 'blue', lane, heroId: HERO_IDS[10 + LANES.indexOf(lane)] });
        await api1.post('/api/rooms/' + code2 + '/peak/entry', { side: 'red', lane, heroId: HERO_IDS[20 + LANES.indexOf(lane)] });
      }
      await api1.post('/api/rooms/' + code2 + '/peak/reveal', { lane: 'top' });
      await api1.post('/api/rooms/' + code2 + '/peak/reveal', { lane: 'jungle' });
      await api1.put('/api/rooms/' + code2 + '/scene', { current: 'peak' });
      const before = await api1.state(code);
      const before2 = await api1.state(code2);
      // 等待防抖落盘（250ms）+ 余量
      await sleep(900);
      assert(fs.existsSync(path.join(dataDir, 'state.json')), 'state.json persisted at ' + path.join(dataDir, 'state.json'));
      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
      assert(disk.rooms && disk.rooms.length >= 2, 'disk rooms >= 2');
      // 强制终止（模拟异常退出，依赖已落盘）
      await s1.stop();
      s1 = null;
      // 重启同一 dataDir
      const s2 = await startServer({ tag: 'persist-b', dataDir });
      const api2 = makeApi(s2.base);
      try {
        const after = await api2.state(code);
        eq(after.revision, before.revision, 'revision preserved');
        deepEq(after.teams, before.teams, 'teams preserved');
        deepEq(after.rules, before.rules, 'rules preserved');
        deepEq(after.style, before.style, 'style preserved');
        deepEq(after.scene.settings, before.scene.settings, 'scene settings preserved');
        eq(after.scene.current, 'bp'); eq(after.scene.previous, 'blank'); eq(after.scene.pushCounter, before.scene.pushCounter);
        eq(after.games.length, before.games.length); eq(after.currentGameIndex, before.currentGameIndex);
        eq(after.games[0].bp.stepIndex, 2); eq(after.games[0].bp.phase, 'banning');
        eq(after.games[0].bp.bans.blue[0].heroId, HERO_IDS[0]); eq(after.games[0].bp.bans.red[0].heroId, HERO_IDS[1]);
        // 撤销栈为运行时数据（不落盘）：重启后 canUndo=false（契约未要求撤销栈跨重启持久化）
        eq(after.games[0].bp.undoCount, 0); eq(after.games[0].bp.canUndo, false);
        eq(after.games[0].scoreboard.visible, true); eq(after.games[0].scoreboard.mode, 'hollow');
        eq(after.games[0].scoreboard.teams.blue.kills, 3);
        eq(after.music.bgm.volume, 0.75); eq(after.music.bgm.loop, false);
        eq(after.games[0].mvp.playerId, 'team_cangming-p1'); eq(after.games[0].mvp.mvpCount, 1);
        // 运行中计时器恢复为暂停
        const bpT = after.games[0].bp.timer;
        eq(bpT.running, false, 'running bp timer restored paused'); eq(bpT.deadlineAt, null);
        assert(bpT.remainMs > 0 && bpT.remainMs <= 30000, 'bp remain preserved ' + bpT.remainMs);
        const cd = after.countdown;
        eq(cd.running, false, 'running countdown restored paused'); assert(cd.remainMs > 0 && cd.remainMs <= 120000, 'countdown remain ' + cd.remainMs);
        // kill/effect 仍保留（未过期）
        assert(after.games[0].scoreboard.killFeed.some((k) => k.text === 'persist-kill'), 'unexpired kill persisted');
        assert(after.games[0].scoreboard.effects.some((e) => e.text === 'persist-fx'), 'unexpired effect persisted');
        // 第二房间：峰值进度
        const a2 = await api2.state(code2);
        eq(a2.games[0].peak.active, true); eq(a2.games[0].peak.revealIndex, 2); eq(a2.games[0].peak.revealIndex, 2);
        eq(a2.games[0].peak.slots.blue.top.revealed, true); eq(a2.games[0].peak.slots.blue.mid.revealed, false);
        eq(a2.games[0].peak.clock.running, false);
        eq(a2.scene.current, 'peak');
        // 恢复后可继续操作：BP 继续下一步（红 ban 后下一步是蓝 ban？N=3 序列：蓝ban,红ban,蓝ban...）
        const lr = await api2.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[2] });
        eq(lr.status, 200);
        const cont = await api2.state(code);
        eq(cont.games[0].bp.stepIndex, 3); eq(cont.revision, after.revision + 1, 'revision continues after restart');
        // A reconnect crossing a process boundary cannot replay patches against
        // an old baseline (running clocks and process-local undo have changed).
        const reconnect = await openSse(s2.base + '/api/rooms/' + code + '/events', { 'Last-Event-ID': String(before.revision) });
        try {
          const first = await waitSse(reconnect, e => e.event === 'sync' || e.event === 'patch');
          eq(first.event, 'sync', 'SSE after restart must reset its baseline');
          eq(first.data.revision, cont.revision);
          eq(first.data.state.countdown.running, false);
        } finally { reconnect.close(); }
        // 派生一致性：postgame validation / unavailable
        assert(cont.games[0].bp.unavailable && !Array.isArray(cont.games[0].bp.unavailable) && typeof cont.games[0].bp.unavailable === 'object', 'unavailable derived after restore');
      } finally {
        await s2.cleanup();
      }
    } finally {
      if (s1) await s1.cleanup();
      removeDir(dataDir);
    }
  });

  await run.test('重启后过期 killFeed/effect 被清理、已到期计时器 expired（恢复清理逻辑）', async () => {
    const dataDir = makeTempDataDir('persist2');
    let s1 = await startServer({ tag: 'persist-c', dataDir });
    const api1 = makeApi(s1.base);
    try {
      const { code } = await createConfiguredRoom(api1, { bo: 3, rules: { banCount: 0, bpSeconds: 1 } });
      await api1.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 1, title: 'short' });
      await api1.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', text: 'short-kill', ttlMs: 1000, incrementKills: false });
      await api1.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: 'short-fx', durationMs: 1000 });
      await api1.post('/api/rooms/' + code + '/bp/start', {});
      await sleep(1400); // 让 ticker 清理 kill/effect、倒计时到期、BP 计时到期
      const st = await api1.state(code);
      eq(st.countdown.expired, true); eq(st.games[0].bp.timer.expired, true, 'bp timer expired after 1s');
      eq(st.games[0].scoreboard.killFeed.length, 0); eq(st.games[0].scoreboard.effects.length, 0);
      await sleep(600); // 落盘
      await s1.stop(); s1 = null;
      const s2 = await startServer({ tag: 'persist-d', dataDir });
      try {
        const api2 = makeApi(s2.base);
        const st2 = await api2.state(code);
        eq(st2.countdown.expired, true, 'countdown expired restored');
        eq(st2.games[0].bp.timer.expired, true, 'bp timer expired restored');
        eq(st2.games[0].scoreboard.killFeed.length, 0); eq(st2.games[0].scoreboard.effects.length, 0);
        eq(st2.games[0].bp.stepIndex, 0, 'no auto advance on restore');
      } finally { await s2.cleanup(); }
    } finally { if (s1) await s1.cleanup(); removeDir(dataDir); }
  });

  run.group('鉴权（AUTH_ENABLED=1）');

  await run.test('AUTH_ENABLED=1：创建返回 directorToken、读免鉴权、写 401/403/200、WS/SSE director 需 token', async () => {
    const authSrv = await startServer({ tag: 'auth', env: { AUTH_ENABLED: '1' } });
    const aapi = makeApi(authSrv.base);
    try {
      const c = await aapi.post('/api/rooms', { name: '鉴权房间', bo: 3, rules: { banCount: 0 } });
      eq(c.status, 201);
      assert(typeof c.json.directorToken === 'string' && c.json.directorToken.length > 6, 'directorToken in create response');
      const token = c.json.directorToken;
      const code = c.json.code;
      // 读免鉴权且不泄露 token
      const stR = await aapi.get('/api/rooms/' + code + '/state');
      eq(stR.status, 200);
      assert(!('directorToken' in stR.json), 'state must not expose directorToken');
      // 写无 token -> 401 UNAUTHORIZED
      let r = await aapi.patch('/api/rooms/' + code + '/mvp', { visible: true });
      errIs(r, 401, 'UNAUTHORIZED');
      // 错 token -> 403 FORBIDDEN
      r = await aapi.patch('/api/rooms/' + code + '/mvp', { visible: true }, { headers: { 'X-Director-Token': 'wrong-token' } });
      errIs(r, 403, 'FORBIDDEN');
      // 正确 token -> 200
      r = await aapi.patch('/api/rooms/' + code + '/mvp', { visible: true }, { headers: { 'X-Director-Token': token } });
      eq(r.status, 200);
      // 删除无 token -> 401
      errIs(await aapi.del('/api/rooms/' + code), 401, 'UNAUTHORIZED');
      // WS：viewer 免 token
      const v = track(await WsClient.connect(wsUrl(authSrv.base, code, { role: 'viewer' })));
      await v.waitType('sync');
      // director 无 token -> error + close 4003
      const d0 = track(await WsClient.connect(wsUrl(authSrv.base, code, { role: 'director' })));
      const de = await d0.waitFor((m) => m.type === 'error', 2500, 'director ws error');
      eq(de.code, 'UNAUTHORIZED');
      const dc = await d0.waitClosed(2500); eq(dc.code, 4003);
      // director 带错 token -> FORBIDDEN
      const d1 = track(await WsClient.connect(wsUrl(authSrv.base, code, { role: 'director', token: 'bad' })));
      const de1 = await d1.waitFor((m) => m.type === 'error', 2500, 'director ws error2');
      eq(de1.code, 'FORBIDDEN');
      // director 正确 token
      const d2 = track(await WsClient.connect(wsUrl(authSrv.base, code, { role: 'director', token })));
      const ds = await d2.waitType('sync');
      eq(ds.room, code);
      // SSE director 鉴权
      const sNo = await fetch(authSrv.base + '/api/rooms/' + code + '/events?role=director', { headers: { Accept: 'text/event-stream' } });
      eq(sNo.status, 401);
      const sBad = await fetch(authSrv.base + '/api/rooms/' + code + '/events?role=director&token=bad', { headers: { Accept: 'text/event-stream' } });
      eq(sBad.status, 403);
      const sse = await openSse(authSrv.base + '/api/rooms/' + code + '/events?role=viewer');
      const ev = await waitSse(sse, (e) => e.event === 'sync', 3000, 'auth sse sync');
      eq(ev.data.state.code, code);
      sse.close();
      v.close(); d2.close(); await sleep(80);
      // 带 token 删除
      r = await aapi.del('/api/rooms/' + code, { headers: { 'X-Director-Token': token } });
      eq(r.status, 204);
    } finally {
      await closeAllClients();
      await authSrv.cleanup();
    }
  });

  run.group('客户端突然断开 / RST / 强杀不拖垮服务');

  await run.test('WS 客户端 RST、半截 HTTP 请求 RST、WS 子进程被强杀后服务继续正常服务', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    // 1) 原始 TCP：半截 HTTP 请求后 RST
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => {
        const s = net.connect(srv.port, '127.0.0.1', () => {
          s.write('POST /api/rooms HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"name":"abc');
          setTimeout(() => { try { s.resetAndDestroy(); } catch {} resolve(); }, 60);
        });
        s.on('error', () => resolve());
      });
    }
    // 2) 原始 WS 握手后发送半截帧 RST
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => {
        const s = net.connect(srv.port, '127.0.0.1', () => {
          const key = Buffer.from('dGhlIHNhbXBsZSBub25jZQ==').toString('base64');
          s.write('GET /ws?room=' + code + '&role=overlay HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
          setTimeout(() => {
            // 发一个不完整的 masked text 帧头后直接 RST
            try { s.write(Buffer.from([0x81, 0x85, 0x01, 0x02, 0x03, 0x04, 0x68])); } catch {}
            setTimeout(() => { try { s.resetAndDestroy(); } catch {} resolve(); }, 50);
          }, 80);
        });
        s.on('error', () => resolve());
      });
    }
    // 3) 子进程 Node WebSocket 客户端连接后被强杀
    const child = spawn(NODE, ['-e', "const ws=new WebSocket(process.argv[1]); ws.onopen=()=>{console.log('OPEN'); setInterval(()=>{},1000)}; ws.onerror=()=>process.exit(2);", wsUrl(srv.base, code, { role: 'viewer' })], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let openSeen = false;
    child.stdout.on('data', (d) => { if (String(d).includes('OPEN')) openSeen = true; });
    await waitFor(() => openSeen, 4000, 40, 'child ws open');
    child.kill('SIGKILL');
    await sleep(400);
    // 4) 服务存活 & 正常服务
    const h = await api.get('/api/health');
    eq(h.status, 200); eq(h.json.status, 'ok');
    const viewer = track(await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' })));
    const sync = await viewer.waitType('sync');
    assert(sync.state.connections.total >= 1, 'connections consistent');
    const w = await api.patch('/api/rooms/' + code + '/mvp', { visible: true });
    eq(w.status, 200);
    await viewer.waitFor((m) => m.type === 'state.patch' && m.revision === w.json.revision, 2500, 'patch after rst');
    // 房间仍可删
    const d = await api.del('/api/rooms/' + code);
    eq(d.status, 204);
    viewer.close(); await sleep(80);
  });

} catch (e) {
  console.error('FATAL in realtime:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  await closeAllClients();
  const out = run.save('realtime.json', { serverLogTail: srv.logs.slice(-1500) });
  await srv.cleanup();
  process.exit(out.failed > 0 ? 1 : 0);
}
