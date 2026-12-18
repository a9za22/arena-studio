// Arena Studio performance baseline (repeatable): node tests/bench.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { startServer, makeApi, createConfiguredRoom, WsClient, wsUrl, sleep, waitFor, RESULTS_DIR, ensureDir, TestRun, eq, assert, http } from './lib/harness.mjs';

const OUT = path.join(RESULTS_DIR, 'perf-baseline.json');
const srv = await startServer({ tag: 'bench' });
const api = makeApi(srv.base);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
function pct(sorted, p) { if (!sorted.length) return 0; const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)); return sorted[idx]; }
function stats(arr) { const s = arr.slice().sort((a, b) => a - b); const sum = s.reduce((a, b) => a + b, 0); return { n: s.length, avg: +(sum / (s.length || 1)).toFixed(3), p50: +pct(s, 50).toFixed(3), p95: +pct(s, 95).toFixed(3), p99: +pct(s, 99).toFixed(3), min: +((s[0] || 0)).toFixed(3), max: +((s[s.length - 1] || 0)).toFixed(3) }; }

const result = {
  title: 'Arena Studio 性能基线',
  generatedAt: new Date().toISOString(),
  env: { node: process.version, platform: process.platform + ' ' + process.release.name, arch: process.arch, cpu: (os.cpus()[0] || {}).model, cpus: os.cpus().length, totalMemMB: Math.round(os.totalmem() / 1048576) },
  metrics: {},
  thresholds: {},
};

const clients = [];
function attachRecorder(c) {
  c.rec = [];
  c.ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    c.rec.push({ at: Date.now(), msg: m, bytes: Buffer.byteLength(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data)) });
  });
}
async function waitPatchRev(c, rev, timeoutMs = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const hit = c.rec.find((r) => r.msg && r.msg.type === 'state.patch' && r.msg.revision === rev);
    if (hit) return hit;
    await sleepMs(1);
  }
  throw new Error('timeout waiting patch rev ' + rev);
}

try {
  const heroes = (await api.get('/api/catalog/heroes')).json.items.map((h) => h.id);

  // ---------- 1. WS sync / 500 BP operations broadcast (4 clients) ----------
  const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 5, bpSeconds: 30 } });
  const roles = ['viewer', 'overlay', 'director', 'viewer'];
  for (const role of roles) {
    const c = await WsClient.connect(wsUrl(srv.base, code, { role }), { timeoutMs: 5000 });
    attachRecorder(c);
    await c.waitType('sync');
    clients.push(c);
  }
  const syncHit = clients[0].rec.find((r) => r.msg.type === 'sync');
  result.metrics.wsSyncBytes = syncHit.bytes;
  // start BP (patch size)
  let r = await api.post('/api/rooms/' + code + '/bp/start', {});
  eq(r.status, 200);
  result.metrics.bpStartPatchBytes = (await waitPatchRev(clients[0], r.json.revision)).bytes;
  // BP lock patch size (one ban)
  r = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: heroes[0] });
  eq(r.status, 200);
  const presPatch = await waitPatchRev(clients[0], r.json.revision);
  result.metrics.bpPreselectPatchBytes = presPatch.bytes;
  r = await api.post('/api/rooms/' + code + '/bp/lock', {});
  eq(r.status, 200);
  const lockPatch = await waitPatchRev(clients[0], r.json.revision);
  result.metrics.bpLockPatchBytes = lockPatch.bytes;
  result.metrics.bpLockPatchEvent = lockPatch.msg.event && lockPatch.msg.event.type;
  // 500 sequential BP operations (mirror toggle) with 4 WS clients
  const N = 500;
  const httpMs = [], e2eMs = [], wsByClient = [[], [], [], []], patchBytes = [];
  let throttled429 = 0;
  for (let i = 0; i < N; i++) {
    let t0 = Date.now();
    let res = await api.post('/api/rooms/' + code + '/bp/mirror', {});
    // 本房间限流（突发 240 + 60/s 补充）：超过后 429，跳过 Retry-After 后重试；重试等待不计入成功操作延迟
    while (res.status === 429) {
      throttled429++;
      const ra = Number(res.headers.get('retry-after') || '1');
      await sleepMs(Math.max(50, Math.min(1000, ra * 200)));
      t0 = Date.now();
      res = await api.post('/api/rooms/' + code + '/bp/mirror', {});
    }
    const t1 = Date.now();
    if (res.status !== 200) throw new Error('mirror failed ' + res.status + ' ' + res.text.slice(0, 120));
    httpMs.push(t1 - t0);
    const rev = res.json.revision;
    const hits = await Promise.all(clients.map((c) => waitPatchRev(c, rev)));
    const t2 = Date.now();
    e2eMs.push(t2 - t0);
    hits.forEach((h, idx) => wsByClient[idx].push(h.at - t0));
    patchBytes.push(hits[0].bytes);
  }
  const totalBytes = patchBytes.reduce((a, b) => a + b, 0);
  result.metrics.bpOps = {
    operations: N, clients: 4,
    httpLatencyMs: stats(httpMs),
    broadcastE2eLatencyMs: stats(e2eMs),
    wsReceiveLatencyMs: wsByClient.map((a) => stats(a)),
    patchBytes: stats(patchBytes),
    avgPatchBytes: +(totalBytes / N).toFixed(1),
    totalBroadcastBytes: totalBytes,
    totalBytesPerClient: totalBytes,
    totalWireBytes4Clients: totalBytes * 4,
    finalRevision: (await api.state(code)).revision,
    rateLimitedResponses: throttled429,
    note: '顺序写受每房间令牌桶限制（实测 429 计入 rateLimitedResponses，重试等待不计入延迟统计）',
  };

  // ---------- 2. full push payload ----------
  // 紧接 500 次写操作后令牌桶可能尚未补满，遇到 429 时按 Retry-After 重试（限流属预期行为）
  let pushAttempts = 0;
  do {
    r = await api.post('/api/rooms/' + code + '/push', {});
    if (r.status === 429) { pushAttempts++; await sleepMs(250); }
  } while (r.status === 429 && pushAttempts < 20);
  if (r.status !== 200) throw new Error('push failed ' + r.status + ' ' + r.text.slice(0, 120));
  const pushHit = await waitPatchRev(clients[0], r.json.revision);
  result.metrics.pushFullBytes = pushHit.bytes;

  // ---------- 3. timer traffic: countdown running, measure 6s, extrapolate to 60s ----------
  const { code: tcode } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
  const tc = await WsClient.connect(wsUrl(srv.base, tcode, { role: 'overlay' }));
  attachRecorder(tc);
  await tc.waitType('sync');
  await tc.rec; // noop
  const timerStart = tc.rec.length;
  await api.post('/api/rooms/' + tcode + '/countdown', { action: 'start', seconds: 60, title: '性能计时' });
  await sleepMs(6100);
  const timerMsgs = tc.rec.slice(timerStart).filter((x) => x.msg.type === 'timer');
  const timerBytes = timerMsgs.reduce((a, b) => a + b.bytes, 0);
  const durationSec = 6.1;
  result.metrics.timer = {
    measuredSec: durationSec, timerMessages: timerMsgs.length, timerBytes,
    bytesPerSec: +(timerBytes / durationSec).toFixed(1),
    extrapolated60sBytesPerClient: +((timerBytes / durationSec) * 60).toFixed(1),
    sampleTimerMessageBytes: timerMsgs.length ? timerMsgs[timerMsgs.length - 1].bytes : null,
  };
  tc.close();

  // ---------- 4. 500 concurrent reads ----------
  const readReqs = 500, concurrency = 25;
  const readLat = []; let readErr = 0; let nextIdx = 0;
  const tRead0 = Date.now();
  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= readReqs) return;
      const t0 = performance.now();
      const res = await api.get('/api/rooms/' + code + '/state');
      const dt = performance.now() - t0;
      if (res.status !== 200) readErr++; else readLat.push(dt);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  result.metrics.concurrentReads = {
    requests: readReqs, concurrency, errors: readErr, totalMs: Date.now() - tRead0,
    latencyMs: stats(readLat), stateBytes: JSON.stringify((await api.state(code))).length,
  };

  // ---------- 5. room list with 200 rooms ----------
  for (let i = 0; i < 200; i++) {
    const rr = await api.post('/api/rooms', { name: '基准房间 ' + i, bo: 3, rules: { banCount: 2 } });
    if (rr.status !== 201) { // 限流时短暂等待重试
      await sleepMs(400);
      const rr2 = await api.post('/api/rooms', { name: '基准房间 ' + i, bo: 3, rules: { banCount: 2 } });
      if (rr2.status !== 201) throw new Error('create bench room failed ' + rr.status + ' ' + rr.text.slice(0, 100));
    }
  }
  const listTimes = [];
  let listRes;
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    listRes = await fetch(srv.base + '/api/rooms');
    listTimes.push(performance.now() - t0);
    await listRes.text();
  }
  const listRes2 = await fetch(srv.base + '/api/rooms');
  const listText = await listRes2.text();
  const listJson = JSON.parse(listText);
  result.metrics.roomList = {
    rooms: listJson.total,
    responseBytes: Buffer.byteLength(listText),
    gzipBytes: zlib.gzipSync(listText).length,
    latencyMs: stats(listTimes),
  };

  // ---------- 6. health / persistence ----------
  await sleepMs(700);
  const health = (await api.get('/api/health')).json;
  let stateFileSize = 0;
  try { stateFileSize = fs.statSync(path.join(srv.dataDir, 'state.json')).size; } catch {}
  result.metrics.health = { rssMb: health.perf && health.perf.rssMb, eventLoopLagMs: health.perf && health.perf.eventLoopLagMs, roomsWithTimers: health.perf && health.perf.roomsWithTimers, rooms: health.rooms };
  result.metrics.persistence = { stateFileBytes: stateFileSize, roomsOnDisk: 201 };

  // ---------- performance thresholds ----------
  const T = {
    bpSingleBroadcastBytesMax: 3072,
    bpOpsP95E2eMsMax: 100,
    timer60sBytesPerClientMax: 12 * 1024,
    roomListBytesMax: 100 * 1024,
    roomListGzipBytesMax: 20 * 1024,
  };
  const th = {
    bpSingleBroadcast: { threshold: '≤ 3KB (3072 B)', observedAvgBytes: result.metrics.bpOps.avgPatchBytes, observedLockBytes: result.metrics.bpLockPatchBytes, pass: result.metrics.bpOps.avgPatchBytes <= T.bpSingleBroadcastBytesMax },
    bpOpsP95E2e: { threshold: '≤ 100ms', observedP95Ms: result.metrics.bpOps.broadcastE2eLatencyMs.p95, pass: result.metrics.bpOps.broadcastE2eLatencyMs.p95 <= T.bpOpsP95E2eMsMax },
    timer60s: { threshold: '≤ 12KB/客户端/60s', observedExtrapolated60sBytes: result.metrics.timer.extrapolated60sBytesPerClient, pass: result.metrics.timer.extrapolated60sBytesPerClient <= T.timer60sBytesPerClientMax },
    roomListRaw: { threshold: '≤ 100KB (200 rooms)', observedBytes: result.metrics.roomList.responseBytes, pass: result.metrics.roomList.responseBytes <= T.roomListBytesMax },
    roomListGzip: { threshold: '≤ 20KB (200 rooms, gzip)', observedGzipBytes: result.metrics.roomList.gzipBytes, pass: result.metrics.roomList.gzipBytes <= T.roomListGzipBytesMax },
  };
  result.thresholds = th;
  result.notes = [
    '运行环境为单机 Windows + Node，结果仅作本机基线，不同机器会波动。',
    'BP 500 次操作使用 POST /bp/mirror（每次写提交一个 revision 并广播 state.patch）测量写响应延迟 + 4 个 WS 客户端的广播端到端延迟与字节数。',
    '计时流量为倒计时运行 6.1s 的 timer 消息字节按比例折算到 60s（每客户端 1 条 WS 连接）。',
    '注意：当前实现 state.patch 对数组整体替换（games 数组约 9.5KB），单次 BP 广播字节数超出契约 §13.5 的 ≤3KB 验收线（见 thresholds.bpSingleBroadcast），属于后续性能优化项。',
  ];
  ensureDir(RESULTS_DIR);
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error('BENCH FAILED', e);
  process.exitCode = 1;
} finally {
  for (const c of clients) { try { c.close(); } catch {} }
  await srv.cleanup();
}
