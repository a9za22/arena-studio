// Arena Studio robustness / security / concurrency tests
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { startServer, makeApi, createConfiguredRoom, makeTempDataDir, removeDir, TestRun, assert, eq, deepEq, errIs, sleep, waitFor, http, WsClient, wsUrl, NODE, ROOT } from './lib/harness.mjs';

const run = new TestRun('健壮性 / 并发 / 异常请求');

try {
  run.group('首次启动与数据目录');

  await run.test('DATA_DIR 不存在时首次启动自动初始化；写入后生成 state.json；默认 data/ 不被测试污染', async () => {
    const parent = makeTempDataDir('rob-init');
    const dataDir = path.join(parent, 'nested', 'data');
    assert(!fs.existsSync(dataDir), 'precondition dataDir missing');
    const defaultDataBefore = fs.existsSync(path.join(ROOT, 'data', 'state.json')) ? fs.statSync(path.join(ROOT, 'data', 'state.json')).mtimeMs : null;
    const srv = await startServer({ tag: 'rob-init', dataDir });
    try {
      const api = makeApi(srv.base);
      const h = await api.get('/api/health');
      eq(h.status, 200); eq(h.json.rooms, 0);
      // 无 data 目录可正常启动；首次持久化时自动创建目录与 state.json（懒初始化）
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      await sleep(700);
      assert(fs.existsSync(dataDir), 'DATA_DIR auto-created on first persist');
      assert(fs.existsSync(path.join(dataDir, 'state.json')), 'state.json created');
      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
      eq(disk.rooms.length, 1); eq(disk.rooms[0].code, code);
      const defaultAfter = fs.existsSync(path.join(ROOT, 'data', 'state.json')) ? fs.statSync(path.join(ROOT, 'data', 'state.json')).mtimeMs : null;
      // 不要求默认 data 完全没有，只验证本次测试房间不在默认 data
      if (defaultAfter !== null) {
        const dj = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
        assert(!(dj.rooms || []).some((r) => r.code === code), 'test room must not be written to default data/');
      }
      await api.del('/api/rooms/' + code);
    } finally { await srv.cleanup(); removeDir(parent); }
  });

  run.group('异常请求 / 安全');

  await run.test('坏 JSON -> 400 INVALID_JSON/BAD_REQUEST；body 超 1MB -> 413 PAYLOAD_TOO_LARGE；空 body 写忽略', async () => {
    const srv = await startServer({ tag: 'rob-http' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const bad = await api.patch('/api/rooms/' + code + '/mvp', {}, { rawBody: '{"visible": tru' , headers: { 'Content-Type': 'application/json' } });
      eq(bad.status, 400);
      assert(['INVALID_JSON', 'BAD_REQUEST'].includes(bad.json.error.code), 'bad json code ' + bad.json.error.code);
      assert(bad.json.error && typeof bad.json.error.message === 'string', 'error body');
      const bad2 = await api.patch('/api/rooms/' + code + '/mvp', {}, { rawBody: '' });
      // 空 body 解析为 {} -> 应成功（无字段修改）或 400；不得 500
      assert(bad2.status === 200 || bad2.status === 400, 'empty body status ' + bad2.status);
      // 超限：>1MB
      const big = JSON.stringify({ visible: true, pad: 'x'.repeat(1024 * 1024 + 500) });
      const tooBig = await api.patch('/api/rooms/' + code + '/mvp', {}, { rawBody: big, headers: { 'Content-Type': 'application/json' } });
      errIs(tooBig, 413, 'PAYLOAD_TOO_LARGE');
      const bigStr = await api.post('/api/rooms', {}, { rawBody: JSON.stringify({ name: 'x'.repeat(1024 * 1024 + 10) }) });
      errIs(bigStr, 413, 'PAYLOAD_TOO_LARGE');
      // 恰好 1MB 内可接受（名称超长 -> 400 而非 413）
      const almost = JSON.stringify({ name: '  ', pad: 'x'.repeat(900 * 1024) });
      const rAlmost = await api.post('/api/rooms', {}, { rawBody: almost });
      assert(rAlmost.status === 400, 'under limit but invalid -> 400, got ' + rAlmost.status);
      // 数组 body / null body
      const arr = await api.patch('/api/rooms/' + code + '/mvp', {}, { rawBody: '[1,2,3]' });
      eq(arr.status, 400);
      assert(['VALIDATION_ERROR', 'BAD_REQUEST'].includes(arr.json.error.code), 'array body code ' + arr.json.error.code);
      const nul = await api.patch('/api/rooms/' + code + '/mvp', {}, { rawBody: 'null' });
      eq(nul.status, 400);
      // 服务仍存活，房间状态未坏
      const h = await api.get('/api/health'); eq(h.status, 200);
      const st = await api.state(code);
      eq(st.games[0].mvp.visible, false);
      await api.del('/api/rooms/' + code);
    } finally { await srv.cleanup(); }
  });

  await run.test('越权路径穿越/编码攻击不泄露源码或数据；不合法路径编码 400/404 不崩溃', async () => {
    const srv = await startServer({ tag: 'rob-sec' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const attacks = [
        '/assets/../server/server.mjs', '/assets/../../server/server.mjs', '/assets/%2e%2e/server/server.mjs',
        '/assets/..%2fserver%2fserver.mjs', '/assets/..%5cserver%5cserver.mjs', '/assets/music/../../server/server.mjs',
        '/assets/music/%2e%2e/%2e%2e/package.json', '/assets/%00', '/assets/heroes/%2e%2e/%2e%2e/package.json',
        '/../package.json', '/..%2fpackage.json', '/overlay/../../package.json', '/assets/..%252fserver%252fserver.mjs',
        '/WEB/../server/server.mjs', '/server/server.mjs', '/data/state.json', '/assets/heroes/../../../data/state.json',
      ];
      for (const p of attacks) {
        const r = await http(srv.base, 'GET', p);
        assert([400, 403, 404].includes(r.status), 'attack ' + p + ' should be rejected, got ' + r.status);
        assert(!/createServer\s*\(/.test(r.text) && !/"scripts"\s*:/.test(r.text) && !/directorToken/.test(r.text), 'attack ' + p + ' leaked content');
      }
      // 路径参数非法编码
      const bad1 = await api.get('/api/rooms/%ZZ/state');
      assert([400, 404].includes(bad1.status), 'bad encoding room code status ' + bad1.status);
      const bad2 = await api.post('/api/rooms/' + code + '/teams/blue/players/%ZZ', { name: 'x' });
      assert([400, 404, 405].includes(bad2.status), 'bad encoding param status ' + bad2.status);
      // 非 API 的 POST -> 405 + Allow
      const post = await api.post('/css/console.css', {});
      eq(post.status, 405);
      assert((post.headers.get('allow') || '').includes('GET'), 'static 405 Allow');
      // 服务存活
      eq((await api.get('/api/health')).status, 200);
      eq((await api.state(code)).code, code);
      await api.del('/api/rooms/' + code);
    } finally { await srv.cleanup(); }
  });

  await run.test('删除房间时断开 WS/SSE 连接（close 4004）并释放资源', async () => {
    const srv = await startServer({ tag: 'rob-del' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const ws = await WsClient.connect(wsUrl(srv.base, code, { role: 'viewer' }));
      await ws.waitType('sync');
      const ac = new AbortController();
      const sseRes = await fetch(srv.base + '/api/rooms/' + code + '/events?role=viewer', { headers: { Accept: 'text/event-stream' }, signal: ac.signal });
      eq(sseRes.status, 200);
      const reader = sseRes.body.getReader();
      await reader.read();
      const d = await api.del('/api/rooms/' + code);
      eq(d.status, 204);
      const closed = await ws.waitClosed(3000);
      eq(closed.code, 4004, 'room deleted closes WS 4004');
      // SSE 流应结束（读取返回 done）或 abort 亦可
      let ended = false;
      try {
        const t = await Promise.race([reader.read().then((r) => { ended = r.done; return 'read'; }), sleep(1500).then(() => 'timeout')]);
        if (t === 'timeout') { // 可能仍有缓冲数据再读几轮
          for (let i = 0; i < 4 && !ended; i++) { const rr = await Promise.race([reader.read(), sleep(400).then(() => null)]); if (rr && rr.done) ended = true; if (!rr) break; }
        }
      } catch (e) { ended = true; }
      ac.abort();
      const h = await api.get('/api/health');
      eq(h.status, 200);
      assert(h.json.sseClients === 0 && h.json.wsClients === 0, 'connections cleaned after delete: ' + JSON.stringify({ ws: h.json.wsClients, sse: h.json.sseClients }));
      assert(h.json.rooms === 0, 'rooms 0 after delete');
    } finally { await srv.cleanup(); }
  });

  run.group('并发');

  await run.test('20 并发 PATCH 携带同一 expectedRevision：仅 1 个成功，19 个 409 REVISION_MISMATCH，无 500', async () => {
    const srv = await startServer({ tag: 'rob-conc1' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const st = await api.state(code);
      const rev = st.revision;
      const reqs = Array.from({ length: 20 }, (_, i) => api.patch('/api/rooms/' + code + '/mvp', { title: 'c' + i, expectedRevision: rev }));
      const results = await Promise.all(reqs);
      const ok = results.filter((r) => r.status === 200);
      const conflict = results.filter((r) => r.status === 409 && r.json && r.json.error && r.json.error.code === 'REVISION_MISMATCH');
      const other = results.filter((r) => r.status !== 200 && !(r.status === 409 && r.json && r.json.error && r.json.error.code === 'REVISION_MISMATCH'));
      eq(ok.length, 1, 'exactly one winner');
      eq(conflict.length, 19, '19 conflicts');
      eq(other.length, 0, 'no other errors: ' + other.map((r) => r.status + ' ' + r.text.slice(0, 80)).join(' | '));
      const winner = results.indexOf(ok[0]);
      const after = await api.state(code);
      eq(after.revision, rev + 1, 'revision advanced exactly once');
      eq(after.games[0].mvp.title, 'c' + winner, 'winner title persisted');
      // 每个 409 详情
      const c = conflict[0].json.error;
      eq(c.details.expectedRevision, rev); eq(c.details.currentRevision, rev + 1);
    } finally { await srv.cleanup(); }
  });

  await run.test('20 并发写不带乐观锁：全部串行成功、revision 恰好 +20、最终状态一致、无 500', async () => {
    const srv = await startServer({ tag: 'rob-conc2' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const st = await api.state(code);
      const rev = st.revision;
      const reqs = [];
      for (let i = 0; i < 20; i++) reqs.push(api.patch('/api/rooms/' + code + '/mvp', { title: 'p' + i }));
      const results = await Promise.all(reqs);
      eq(results.filter((r) => r.status === 200).length, 20, 'all 20 succeeded: ' + results.map((r) => r.status).join(','));
      const after = await api.state(code);
      eq(after.revision, rev + 20, 'revision +20');
      assert(/^p\d+$/.test(after.games[0].mvp.title), 'title from one writer: ' + after.games[0].mvp.title);
      const revs = new Set(results.map((r) => r.json.revision));
      eq(revs.size, 20, '20 distinct revision responses');
      // 混合并发写不同资源（10 scoreboard + 10 mvp）不破坏状态
      const mixed = [];
      for (let i = 0; i < 10; i++) {
        mixed.push(api.patch('/api/rooms/' + code + '/scoreboard', { transform: { x: i } }));
        mixed.push(api.patch('/api/rooms/' + code + '/mvp', { title: 'mix' + i }));
      }
      const mr = await Promise.all(mixed);
      eq(mr.filter((r) => r.status === 200).length, 20, 'mixed all 200');
      const fin = await api.state(code);
      eq(fin.revision, rev + 40, 'revision +40 total');
      assert(Number.isInteger(fin.games[0].scoreboard.transform.x), 'x integer');
      assert(/^mix\d+$/.test(fin.games[0].mvp.title), 'mvp title from mixed writer: ' + fin.games[0].mvp.title);
    } finally { await srv.cleanup(); }
  });

  await run.test('限流：写请求超过令牌桶后返回 429 RATE_LIMITED + Retry-After，且 429 不改状态/不增 revision；等待后可恢复', async () => {
    const srv = await startServer({ tag: 'rob-rate' });
    const api = makeApi(srv.base);
    try {
      const { code } = await createConfiguredRoom(api, { bo: 3 });
      const before = await api.state(code);
      let first429 = null; let count429 = 0; let count200 = 0;
      // 快速并发/顺序混合打到限流（实现：每房间突发 240，60/s 补充）
      outer:
      for (let batch = 0; batch < 12; batch++) {
        const reqs = Array.from({ length: 40 }, () => api.patch('/api/rooms/' + code + '/mvp', { visible: true }));
        const rs = await Promise.all(reqs);
        for (const r of rs) {
          if (r.status === 429) { count429++; if (!first429) first429 = r; } else if (r.status === 200) count200++; else throw new Error('unexpected status during rate test: ' + r.status + ' ' + r.text.slice(0, 200));
        }
        if (first429) break outer;
      }
      assert(first429, 'expected a 429 RATE_LIMITED after burst (got ' + count200 + ' x 200)');
      eq(first429.json.error.code, 'RATE_LIMITED');
      assert(first429.headers.get('retry-after'), 'Retry-After header present');
      eq(first429.headers.get('retry-after'), '1');
      const mid = await api.state(code);
      eq(mid.revision, before.revision + count200, 'revision incremented only for accepted writes');
      // 等补充令牌后恢复
      await sleep(1300);
      const again = await api.patch('/api/rooms/' + code + '/mvp', { visible: false });
      eq(again.status, 200, 'write succeeds after refill');
      eq((await api.state(code)).games[0].mvp.visible, false);
    } finally { await srv.cleanup(); }
  });

  run.group('进程生命周期');

  await run.test('半截 HTTP 请求中断 / 服务退出后端口释放 / 重复端口启动 EADDRINUSE 非 0 退出', async () => {
    const srv = await startServer({ tag: 'rob-life' });
    const port = srv.port;
    try {
      // 半截请求（无响应）直接断
      await new Promise((resolve) => {
        const s = net.connect(port, '127.0.0.1', () => {
          s.write('POST /api/rooms HTTP/1.1\r\nHost: x\r\nContent-Length: 999\r\n\r\n{"a":');
          setTimeout(() => { s.destroy(); resolve(); }, 80);
        });
        s.on('error', () => resolve());
      });
      await sleep(120);
      const h = await api0(srv.base);
      eq(h.status, 200);
      // 同端口再启动一个实例 -> EADDRINUSE 以非 0 退出
      const second = spawn(NODE, ['server/server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: makeTempDataDir('rob-dup') }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const exit = await new Promise((resolve) => {
        const t = setTimeout(() => resolve({ timeout: true }), 5000);
        second.on('exit', (code, signal) => { clearTimeout(t); resolve({ code, signal }); });
      });
      if (exit.timeout) { try { second.kill(); } catch {} throw new Error('second server on same port did not exit'); }
      assert(exit.code !== 0 && exit.code !== null, 'EADDRINUSE should exit non-zero, got ' + JSON.stringify(exit));
      // 主服务不受影响
      eq((await api0(srv.base)).status, 200);
      // 停止服务
      const stopResult = await srv.stop();
      assert(srv.exited, 'server process exited');
      // 端口已释放：可以重新 bind 同端口
      await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
      });
      // 日志无未捕获异常/未处理拒绝
      assert(!/Unhandled|uncaught|UnhandledPromiseRejection|TypeError:/i.test(srv.logs), 'server logs clean: ' + srv.logs.slice(-500));
    } finally {
      if (!srv.exited) await srv.stop();
      await srv.cleanup();
    }
  });

} catch (e) {
  console.error('FATAL in robustness:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  const out = run.save('robustness.json', {});
  process.exit(out.failed > 0 ? 1 : 0);
}

async function api0(base) { const r = await http(base, 'GET', '/api/health'); return r; }
