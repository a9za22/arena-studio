// Regression checks against real files, server startup and the public room state.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRoomState, createPeak, defaultStyle, normalizeRules } from '../server/state.mjs';
import { Store } from '../server/store.mjs';
import { TestRun, ROOT, makeApi, makeTempDataDir, removeDir, startServer, waitFor } from './lib/harness.mjs';

const run = new TestRun('房间存档与重启');
const T = 1700000000000;
function fixture(code = 'RST123') {
  return createRoomState({ code, name: '测试赛', bo: 3, now: T, rules: normalizeRules(), style: defaultStyle() });
}

async function inTemp(fn) {
  const dir = makeTempDataDir('persistence');
  try { await fn(dir, path.join(dir, 'state.json')); }
  finally { removeDir(dir); }
}

async function afterRestart(snapshot, check) {
  await inTemp(async (dataDir, file) => {
    fs.writeFileSync(file, JSON.stringify(snapshot));
    const server = await startServer({ dataDir, env: { AUTH_ENABLED: '0' } });
    try { await check(makeApi(server.base)); }
    finally { await server.stop(); }
  });
}

run.group('恢复');
await run.test('BP、巅峰和房间按同一保存时刻暂停，临时效果按重启时间清理', async () => {
  const a = fixture(), b = fixture('RST456');
  const g = a.games[0];
  const timer = { running: true, totalSec: 30, deadlineAt: T + 30000, remainMs: 30000, expired: false };
  Object.assign(g.bp.timer, timer);
  Object.assign(a.countdown, timer, { deadlineAt: T + 12500 });
  b.games[0].peak = createPeak(b, b.games[0], T, true);
  Object.assign(b.games[0].peak.clock, timer, { deadlineAt: T + 20000 });
  b.updatedAt = T + 5000;
  g.scoreboard.killFeed = [{ id: 'k1', expireAt: T + 15000 }];
  g.scoreboard.effects = [{ id: 'e1', at: T, durationMs: 15000 }];
  await afterRestart({ version: 1, savedAt: T + 12500, rooms: [a, b] }, async api => {
    const state = await api.state(a.code);
    const game = state.games[0];
    assert.equal(game.bp.timer.remainMs, 17500);
    assert.equal(game.bp.timer.running, false);
    assert.equal(game.bp.timer.deadlineAt, null);
    assert.equal(state.countdown.remainMs, 0);
    assert.equal(state.countdown.expired, true);
    assert.equal((await api.state(b.code)).games[0].peak.clock.remainMs, 7500);
    assert.equal(state.updatedAt, T);
    assert.equal(state.revision, 1);
    assert.deepEqual(game.scoreboard.killFeed, []);
    assert.deepEqual(game.scoreboard.effects, []);
  });
});

await run.test('计分板保留小数秒与暂停标志，继续走表不丢基数', async () => {
  const room = fixture();
  room.games[0].scoreboard.clock = { running: true, startedAt: T, baseSec: 20.25 };
  await afterRestart({ version: 1, savedAt: T + 12500, rooms: [room] }, async api => {
    const board = (await api.state(room.code)).games[0].scoreboard;
    assert.equal(board.clock.baseSec, 32.75);
    assert.equal(board.durationSec, 32);
    assert.equal(board.paused, true);
    assert.deepEqual(board.clock, { running: false, startedAt: null, baseSec: 32.75 });
    await api.ok('POST', `/api/rooms/${room.code}/scoreboard/clock`, { action: 'resume' });
    const resumed = (await api.state(room.code)).games[0].scoreboard;
    assert.equal(resumed.paused, false);
    assert.equal(resumed.clock.running, true);
    assert.equal(resumed.clock.baseSec, 32.75);
  });
});

await run.test('无 savedAt 的旧档按房间时间恢复；剩余零毫秒不能复活', async () => {
  const room = fixture();
  room.updatedAt = T + 6000;
  Object.assign(room.countdown, { running: true, totalSec: 10, deadlineAt: T + 10000 });
  Object.assign(room.games[0].bp.timer, { running: true, totalSec: 30, remainMs: 0, deadlineAt: null });
  await afterRestart({ rooms: [room] }, async api => {
    const state = await api.state(room.code);
    assert.equal(state.countdown.remainMs, 4000);
    assert.equal(state.games[0].bp.timer.remainMs, 0);
    assert.equal(state.games[0].bp.timer.expired, true);
  });
});

await run.test('旧档时间戳是十进制字符串时仍按实际修改时间暂停', async () => {
  const room = fixture();
  room.updatedAt = String(T + 4500);
  Object.assign(room.countdown, { running: true, totalSec: 10, deadlineAt: T + 10000 });
  await afterRestart({ rooms: [room] }, async api => {
    const state = await api.state(room.code);
    assert.equal(state.countdown.remainMs, 5500);
    assert.equal(state.updatedAt, T + 4500);
  });
});

await run.test('无人操作时走表仍定期保存，强制中断后重启按最近快照暂停且不增版本', () => inTemp(async (dataDir, file) => {
  const first = await startServer({ dataDir, env: { AUTH_ENABLED: '0' } });
  const api = makeApi(first.base);
  let code, rev, checkpoint;
  try {
    code = (await api.ok('POST', '/api/rooms', { name: '定时存档' })).json.code;
    const started = await api.ok('POST', `/api/rooms/${code}/scoreboard/clock`, { action: 'start' });
    rev = started.json.revision;
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    const initial = await waitFor(() => {
      const s = read();
      return s.rooms[0]?.revision === rev && s;
    }, 3000, 50, '首次保存');
    checkpoint = await waitFor(() => {
      const s = read();
      return s.savedAt > initial.savedAt && s;
    }, 8000, 100, '计时自动存档');
    assert.equal(checkpoint.rooms[0].revision, rev);
  } finally { await first.stop(); }
  const restarted = await startServer({ dataDir, env: { AUTH_ENABLED: '0' } });
  try {
    const state = await makeApi(restarted.base).state(code);
    assert.equal(state.revision, rev);
    assert.equal(state.games[0].scoreboard.paused, true);
    assert.ok(state.games[0].scoreboard.clock.baseSec >= 5);
  } finally { await restarted.stop(); }
}));

run.group('保护');
for (const [label, raw] of [
  ['截断的 JSON', '{"rooms":["TEST_PRIVATE_TEXT"'],
  ['房间列表不是数组', '{"rooms":{}}'],
  ['未来版本', '{"version":2,"rooms":[]}'],
  ['部分房间无效', JSON.stringify({ rooms: [fixture(), null] })],
  ['缺少对局', JSON.stringify({ rooms: [{ ...fixture(), games: [] }] })],
  ['局内计分字段缺失', JSON.stringify({ rooms: [{ ...fixture(), games: [{}] }] })],
  ['缺少场景会破坏房间列表', JSON.stringify({ rooms: [{ ...fixture(), scene: null }] })],
  ['无法重算比分', JSON.stringify({ rooms: [{ ...fixture(), match: null }] })],
  ['房间号大小写重复', JSON.stringify({ rooms: [fixture(), fixture('rst123')] })],
]) {
  await run.test(`${label}：拒绝启动、不覆盖原档、不输出存档内容`, () => inTemp((dir, file) => {
    fs.writeFileSync(file, raw);
    const result = spawnSync(process.execPath, ['server/server.mjs'], {
      cwd: ROOT, windowsHide: true, timeout: 3000, encoding: 'utf8',
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: dir },
    });
    assert.ok(fs.readFileSync(file).equals(Buffer.from(raw)), '原始存档被修改');
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout, /server listening/);
    assert.match(result.stderr, /state\.json/);
    assert.doesNotMatch(result.stderr, /TEST_PRIVATE_TEXT/);
  }));
}

await run.test('首次保存中断后只剩临时档，不能初始化空档覆盖', () => inTemp((dir, file) => {
  const temp = file + '.tmp';
  const raw = JSON.stringify({ version: 1, rooms: [fixture()] });
  fs.writeFileSync(temp, raw);
  assert.throws(() => new Store(dir).load(), /state\.json\.tmp/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(temp, 'utf8'), raw);
}));

await run.test('按新库启动后原档重新出现，首次写入不能覆盖它', () => inTemp((dir, file) => {
  const store = new Store(dir);
  store.load();
  const original = JSON.stringify({ version: 1, rooms: [fixture()] });
  fs.writeFileSync(file, original);
  store.schedule(() => []);
  assert.throws(() => store.flushSync());
  assert.equal(fs.readFileSync(file, 'utf8'), original);
}));

await run.test('主档和中断的临时档并存时使用主档、留下临时档原件供人工找回', () => inTemp((dir, file) => {
  const store = new Store(dir);
  const extra = JSON.stringify({ version: 1, rooms: [fixture('NEW123')] });
  fs.writeFileSync(file, JSON.stringify({ version: 1, rooms: [fixture()] }));
  fs.writeFileSync(file + '.tmp', extra);
  const snapshot = store.load();
  assert.equal(snapshot.rooms[0].code, 'RST123');
  store.schedule(() => snapshot.rooms);
  store.flushSync();
  store.flushSync();
  const retained = fs.readdirSync(dir).filter(name => name !== 'state.json');
  assert.equal(retained.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, retained[0]), 'utf8'), extra);
}));

run.group('写盘');
await run.test('临时文件受阻时保留旧档，障碍解除后不需新操作也能保存', () => inTemp(async (dir, file) => {
  const store = new Store(dir);
  const room = fixture();
  const old = '{"version":1,"rooms":[]}';
  fs.writeFileSync(file, old);
  const blocker = path.join(dir, 'state.json.tmp');
  fs.mkdirSync(blocker);
  store.schedule(() => [room]);
  try {
    await waitFor(() => store.lastError, 3000, 20, '写失败');
    assert.equal(fs.readFileSync(file, 'utf8'), old);
    fs.rmdirSync(blocker);
    await waitFor(() => store.writes === 1, 3500, 20, '自动重试');
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(disk.rooms[0].code, room.code);
    assert.equal(disk.version, 1);
    assert.equal(store.lastError, null);
    assert.equal(store.pending, false);
  } finally { clearTimeout(store.timer); }
}));

await run.test('退出刷新遇到写失败不能静默成功；解除后可立即写入最新状态', () => inTemp((dir, file) => {
  const store = new Store(dir);
  const blocker = path.join(dir, 'state.json.tmp');
  fs.mkdirSync(blocker);
  store.schedule(() => [fixture()]);
  assert.throws(() => store.flushSync());
  assert.equal(store.pending, true);
  assert.equal(store.timer, null);
  fs.rmdirSync(blocker);
  store.schedule(() => [fixture('LATEST')]);
  store.flushSync();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).rooms[0].code, 'LATEST');
  assert.equal(store.writes, 1);
}));

await run.test('重试期间的新操作合并为最新版本，不会用上一次失败的内容覆盖', () => inTemp(async (dir, file) => {
  const store = new Store(dir);
  const room = fixture();
  const blocker = path.join(dir, 'state.json.tmp');
  fs.mkdirSync(blocker);
  store.schedule(() => [room]);
  try {
    await waitFor(() => store.lastError, 3000, 20, '写失败');
    const newest = { ...room, revision: 3, name: '决赛' };
    store.schedule(() => [{ ...room, revision: 2 }]);
    store.schedule(() => [newest]);
    fs.rmdirSync(blocker);
    await waitFor(() => fs.existsSync(file), 3500, 20, '合并保存');
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(disk.rooms[0].revision, 3);
    assert.equal(disk.rooms[0].name, '决赛');
    assert.equal(store.writes, 1);
    assert.equal(store.lastError, null);
  } finally { clearTimeout(store.timer); }
}));

// Windows child.kill() terminates forcibly; dispatch the signal in the child
// so the actual registered shutdown handler runs on Windows as well as Unix.
await run.test('关闭服务时存档写失败：报告错误、退出码非零、原档不变', () => inTemp((dir, file) => {
  const old = JSON.stringify({ version: 1, rooms: [fixture()] });
  fs.writeFileSync(file, old);
  fs.mkdirSync(path.join(dir, 'state.json.tmp'));
  const start = "await import('./server/server.mjs'); setImmediate(() => process.emit('SIGTERM'));";
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', start], {
    cwd: ROOT, windowsHide: true, timeout: 5000, encoding: 'utf8',
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATA_DIR: dir },
  });
  assert.ifError(result.error);
  assert.match(result.stdout, /server listening/);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /state\.json/);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
}));

run.save('persistence.json');
