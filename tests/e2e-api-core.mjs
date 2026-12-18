// Arena Studio API E2E — core: catalog/static, rooms, teams, rules, BP engine (all banCount), undo/redo/swap, global BP
import { startServer, makeApi, createConfiguredRoom, makeTeam, DEFAULT_TEAMS, LANES, TestRun, assert, eq, deepEq, errIs, sleep, makeTempDataDir } from './lib/harness.mjs';
import { expectedSteps, briefSteps, playBp, confirmBothSwaps, stepTurn } from './lib/flow.mjs';

const srv = await startServer({ tag: 'api-core' });
const api = makeApi(srv.base);
const run = new TestRun('API E2E — core');
let HEROES = [];
let HERO_IDS = [];
let TRACKS = [];

function pool(offset, n) { return HERO_IDS.slice(offset % HERO_IDS.length).concat(HERO_IDS.slice(0, offset % HERO_IDS.length)).slice(0, n); }
function expectedRuleLines(rule) {
  const N = rule.banCount ?? 0;
  const parts = [];
  if (rule.globalBp) parts.push('全局BP');
  if (rule.peakDuel) parts.push('巅峰对决');
  const extra = parts.length ? '本场开启' + parts.join('及') + '。' : '';
  const seq = (count, first) => { const second = first === 'blue' ? 'red' : 'blue'; const out = []; for (let i = 0; i < count; i++) out.push(first, second); return out; };
  const sideNames = (list) => list.map((s) => (s === 'blue' ? '蓝' : '红')).join('、');
  const pickSeq = '蓝方1楼，红方1、2楼，蓝方2、3楼，红方3、4楼，蓝方4、5楼，红方5楼。';
  if (N === 0) return ['本场不设禁用位，双方直接进入选择环节。', '选择顺序为' + pickSeq + extra];
  if (N < 4) return ['双方各拥有' + N + '个禁用位，按' + sideNames(seq(N, 'blue')) + '的顺序轮流禁用。', '禁用结束后进入选择环节，顺序为' + pickSeq + extra];
  return [
    '双方各拥有' + N + '个禁用位，分两轮。第一轮按' + sideNames(seq(2, 'blue')) + '禁用，随后选择蓝方1楼，红方1、2楼，蓝方2、3楼，红方3楼。',
    '第二轮按' + sideNames(seq(N - 2, false)) + '禁用，随后选择红方4楼，蓝方4、5楼，红方5楼。' + extra,
  ];
}

try {
  run.group('目录 / 静态 / 健康检查');

  await run.test('health 返回 ok 与基础统计', async () => {
    const r = await api.get('/api/health');
    eq(r.status, 200);
    eq(r.json.status, 'ok');
    assert(typeof r.json.version === 'string', 'version');
    assert(typeof r.json.time === 'number' && typeof r.json.uptimeSec === 'number', 'time/uptime');
    assert(typeof r.json.rooms === 'number' && r.json.rooms === 0, 'rooms 0 -> ' + r.json.rooms);
    assert(typeof r.json.wsClients === 'number' && typeof r.json.sseClients === 'number', 'ws/sse counts');
    assert(r.json.perf && typeof r.json.perf.rssMb === 'number' && typeof r.json.perf.eventLoopLagMs === 'number', 'perf');
  });

  await run.test('catalog/heroes 加载真实素材（136 英雄、搜索与分路过滤、单英雄/404）', async () => {
    const r = await api.get('/api/catalog/heroes');
    eq(r.status, 200);
    HEROES = r.json.items; HERO_IDS = HEROES.map((h) => h.id);
    eq(r.json.total, HEROES.length);
    eq(HEROES.length, 136, 'hero count');
    for (const h of HEROES) {
      assert(typeof h.id === 'string' && h.id, 'hero id');
      assert(typeof h.name === 'string' && h.name, 'hero name');
      assert(typeof h.pinyin === 'string', 'pinyin');
      assert(typeof h.initials === 'string', 'initials');
      assert(Array.isArray(h.lanes) && h.lanes.length > 0, 'lanes ' + h.id);
      assert(h.images && typeof h.images.avatar === 'string' && h.images.avatar.startsWith('/assets/'), 'avatar ' + h.id);
      eq(h.custom, false);
    }
    const q = await api.get('/api/catalog/heroes?q=' + encodeURIComponent('关羽'));
    assert(q.status === 200 && q.json.items.some((h) => h.name === '关羽'), 'search 关羽');
    const lane = await api.get('/api/catalog/heroes?lane=mid');
    assert(lane.json.items.length > 0 && lane.json.items.every((h) => h.lanes.includes('mid')), 'lane filter mid');
    const one = await api.get('/api/catalog/heroes/' + encodeURIComponent(HERO_IDS[0]));
    eq(one.status, 200); eq(one.json.id, HERO_IDS[0]);
    const nf = await api.get('/api/catalog/heroes/no_such_hero_xyz');
    errIs(nf, 404, 'HERO_NOT_FOUND');
  });

  await run.test('catalog/styles 3 主题与 tokens 字段', async () => {
    const r = await api.get('/api/catalog/styles');
    eq(r.status, 200);
    const ids = r.json.items.map((s) => s.id).sort();
    deepEq(ids, ['classic-silver', 'peak-purple', 'warm-gold'], 'style ids');
    assert(ids.includes(r.json.default), 'default must be a style id, got ' + r.json.default);
    for (const s of r.json.items) {
      assert(typeof s.name === 'string' && s.name, 'name');
      assert(s.tokens && typeof s.tokens.blue === 'string' && typeof s.tokens.red === 'string' && typeof s.tokens.gold === 'string' && typeof s.tokens.bg === 'string', 'tokens ' + s.id);
    }
  });

  await run.test('catalog/music 8 曲目、分类过滤、defaults、静态音频可访问', async () => {
    const r = await api.get('/api/catalog/music');
    eq(r.status, 200);
    TRACKS = r.json.items;
    eq(TRACKS.length, 8, 'track count');
    assert(r.json.defaults && typeof r.json.defaults.bgm === 'string', 'defaults.bgm');
    for (const t of TRACKS) {
      assert(t.id && t.name && ['bgm', 'scene', 'swap'].includes(t.category), 'track fields ' + JSON.stringify(t));
      assert(t.url.startsWith('/assets/music/'), 'url ' + t.url);
      const a = await fetch(srv.base + t.url);
      eq(a.status, 200, 'audio ' + t.url);
      const buf = await a.arrayBuffer();
      assert(buf.byteLength > 100000, 'audio size ' + t.url);
      assert(/audio|mpeg/.test(a.headers.get('content-type') || ''), 'audio content-type ' + a.headers.get('content-type'));
    }
    const bgm = await api.get('/api/catalog/music?category=bgm');
    assert(bgm.json.items.length >= 1 && bgm.json.items.every((t) => t.category === 'bgm'), 'category filter');
    const spells = await api.get('/api/catalog/spells');
    eq(spells.status, 200);
    eq(spells.json.length || (spells.json.items || []).length, 12, 'spells count');
  });

  await run.test('静态页面与素材可访问、未知资源 404、方法 405', async () => {
    const idx = await fetch(srv.base + '/');
    eq(idx.status, 200);
    const html = await idx.text();
    assert(/ARENA STUDIO/.test(html) && /console\.js/.test(html), 'index html');
    const ov = await fetch(srv.base + '/overlay/bp?room=TEST');
    eq(ov.status, 200);
    const ohtml = await ov.text();
    assert(/id="stage"/.test(ohtml) && /overlay\.js/.test(ohtml), 'overlay html');
    const tok = await fetch(srv.base + '/assets/templates/classic-silver/tokens.css');
    eq(tok.status, 200);
    assert(/--blue/.test(await tok.text()), 'tokens.css content');
    const miss = await api.get('/assets/does-not-exist.png');
    eq(miss.status, 404);
    assert(['NOT_FOUND', 'ASSET_NOT_FOUND'].includes(miss.json.error.code), 'missing asset code: ' + miss.json.error.code);
    const missApi = await api.get('/api/does-not-exist');
    eq(missApi.status, 404);
    const method = await api.patch('/api/health', {});
    eq(method.status, 405); eq(method.headers.get('allow'), 'GET');
    errIs(method, 405, 'METHOD_NOT_ALLOWED');
    const opts = await fetch(srv.base + '/api/rooms', { method: 'OPTIONS' });
    eq(opts.status, 204);
    assert(opts.headers.get('access-control-allow-origin') === '*', 'CORS origin');
  });

  run.group('房间 CRUD / 校验 / 列表');

  await run.test('创建房间：201 顶层 RoomState、默认值与占位队', async () => {
    const r = await api.post('/api/rooms', { name: '最小房间' });
    eq(r.status, 201);
    const s = r.json;
    assert(/^[A-Z0-9]{6}$/.test(s.code), '6位房间码: ' + s.code);
    eq(s.revision, 1);
    eq(s.bo, 7, '默认 BO7');
    eq(s.rules.banCount, 0); eq(s.rules.globalBp, false); eq(s.rules.peakDuel, false);
    eq(s.rules.sideSelect, 'alternate'); eq(s.rules.firstSide, 'blue'); eq(s.rules.bpSeconds, 30);
    deepEq(s.rules.globalBpPolicy, { banOpponentUsed: true, reuseSelfUsed: false, pickOpponentUsed: true });
    eq(s.scene.current, 'blank'); eq(s.scene.pushCounter, 0);
    eq(s.games.length, 1); eq(s.currentGameIndex, 0);
    const g = s.games[0];
    eq(g.index, 0); eq(g.number, 1); eq(g.phase, 'pending');
    eq(g.bp.phase, 'idle'); eq(g.bp.totalSteps, 10); eq(g.bp.steps.length, 10);
    eq(g.lineup.source, 'bp'); eq(g.lineup.revealed, false);
    assert(s.teams.blue.players.length === 5 && s.teams.red.players.length === 5, 'placeholder rosters 5');
    deepEq(s.teams.blue.players.map((p) => p.lane), LANES, 'placeholder blue lane order');
    deepEq(s.match.scoreBySide, { blue: 0, red: 0 });
    eq(s.match.state, 'ongoing'); eq(s.match.winsNeeded, 4);
    assert(s.directorToken === undefined, 'AUTH 关闭时不应返回 directorToken');
    assert(s.style && s.style.theme, 'style');
    assert(s.music && s.music.bgm && s.music.sceneMusic, 'music');
    assert(s.scene.settings && s.scene.settings.blank && s.scene.settings.beside && s.scene.settings.starting, 'scene settings');
    assert(s.countdown && s.countdown.visible === false, 'countdown');
    await api.del('/api/rooms/' + s.code);
  });

  await run.test('创建房间：BO/规则校验、bo 与 winsNeeded', async () => {
    const bad = await api.post('/api/rooms', { name: 'bad', bo: 2 });
    errIs(bad, 400, 'VALIDATION_ERROR');
    assert(Array.isArray(bad.json.error.details.fields) && bad.json.error.details.fields.length > 0, 'details.fields');
    const bad2 = await api.post('/api/rooms', { name: 'bad', rules: { banCount: 9 } });
    errIs(bad2, 400, 'VALIDATION_ERROR');
    const bad3 = await api.post('/api/rooms', { name: 'bad', rules: { sideSelect: 'nope' } });
    errIs(bad3, 400, 'VALIDATION_ERROR');
    const bad4 = await api.post('/api/rooms', { name: 'bad', rules: { bpSeconds: 300 } });
    errIs(bad4, 400, 'VALIDATION_ERROR');
    const emptyName = await api.post('/api/rooms', { name: '   ' });
    errIs(emptyName, 400, 'VALIDATION_ERROR');
    const ok = await api.post('/api/rooms', { name: 'BO3', bo: 3, rules: { banCount: 5, globalBp: true, peakDuel: true } });
    eq(ok.status, 201);
    eq(ok.json.match.winsNeeded, 2); eq(ok.json.bo, 3);
    eq(ok.json.games[0].bp.totalSteps, 20);
    eq(ok.json.rules.banCount, 5);
    await api.del('/api/rooms/' + ok.json.code);
  });

  await run.test('房间列表 RoomSummary、status 过滤、删除 204 与未知房间 404', async () => {
    const { code } = await createConfiguredRoom(api, { name: '列表房间', bo: 5, rules: {} });
    const list = await api.get('/api/rooms');
    eq(list.status, 200);
    assert(Array.isArray(list.json.items) && typeof list.json.total === 'number', 'list shape');
    const item = list.json.items.find((x) => x.code === code);
    assert(item, 'room in list');
    eq(item.name, '列表房间'); eq(item.bo, 5);
    assert(item.teams.blue.name === '沧溟战队' && item.teams.red.name === '凌云战队', 'summary teams');
    deepEq(item.score, { blue: 0, red: 0 });
    eq(item.gameNumber, 1); eq(item.scene, 'blank'); eq(item.status, 'idle');
    assert(!('games' in item) && !('rules' in item), 'summary should be lightweight');
    // 场景切到 bp -> live
    await api.put('/api/rooms/' + code + '/scene', { current: 'bp' });
    const live = await api.get('/api/rooms?status=live');
    assert(live.json.items.some((x) => x.code === code), 'status=live includes bp scene room');
    const idle = await api.get('/api/rooms?status=idle');
    assert(!idle.json.items.some((x) => x.code === code), 'status=idle excludes live room');
    // 未知房间
    errIs(await api.get('/api/rooms/NOPE99/state'), 404, 'ROOM_NOT_FOUND');
    errIs(await api.patch('/api/rooms/NOPE99', { name: 'x' }), 404, 'ROOM_NOT_FOUND');
    // 删除
    const d = await api.del('/api/rooms/' + code);
    eq(d.status, 204); eq(d.text, '');
    errIs(await api.get('/api/rooms/' + code + '/state'), 404, 'ROOM_NOT_FOUND');
    errIs(await api.del('/api/rooms/' + code), 404, 'ROOM_NOT_FOUND');
  });

  await run.test('GET /state 与 /:code 别名一致；房间 PATCH 校验未知字段/类型', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    const a = await api.get('/api/rooms/' + code);
    const b = await api.get('/api/rooms/' + code + '/state');
    eq(a.status, 200); eq(b.status, 200);
    deepEq(a.json, b.json, 'alias equal');
    const u = await api.patch('/api/rooms/' + code, { bogus: 1 });
    errIs(u, 400, 'VALIDATION_ERROR');
    const bt = await api.patch('/api/rooms/' + code, { bo: 'three' });
    errIs(bt, 400, 'VALIDATION_ERROR');
    const st = await api.state(code);
    eq(st.revision, b.json.revision, 'failed writes must not bump revision');
  });

  run.group('队伍 / 规则 / 样式');

  await run.test('PUT teams 校验 5 人 5 分路、排序与 id 保留；PATCH 单选手/替补/换人', async () => {
    const r = await api.post('/api/rooms', { name: '队伍测试', bo: 3 });
    const code = r.json.code;
    const blue = makeTeam('team_cangming', '沧溟战队', '沧', '#2f6fe4', ['沈知远', '周亦辰', '陆星河', '顾寒川', '许清和'], { reversePlayers: true });
    const put = await api.put('/api/rooms/' + code + '/teams/blue', blue);
    eq(put.status, 200);
    eq(put.json.result.team.id, 'team_cangming');
    deepEq(put.json.result.team.players.map((p) => p.lane), LANES, 'players sorted by lane');
    deepEq(put.json.result.team.players.map((p) => p.name), ['沈知远', '周亦辰', '陆星河', '顾寒川', '许清和'], 'player names sorted');
    // 重复分路 -> 400
    const dup = structuredClone(blue); dup.players[1].lane = 'top';
    errIs(await api.put('/api/rooms/' + code + '/teams/blue', dup), 400, 'VALIDATION_ERROR');
    // 4 人 -> 400
    const four = structuredClone(blue); four.players.pop();
    errIs(await api.put('/api/rooms/' + code + '/teams/blue', four), 400, 'VALIDATION_ERROR');
    // PATCH team name only keeps players/id
    const pt = await api.patch('/api/rooms/' + code + '/teams/blue', { name: '沧溟战队Pro', shortName: '沧溟Pro' });
    eq(pt.status, 200); eq(pt.json.result.team.name, '沧溟战队Pro'); eq(pt.json.result.team.players.length, 5);
    // PUT red with subs (default helper has subs) ; test add/remove sub endpoints
    const t = DEFAULT_TEAMS();
    eq((await api.put('/api/rooms/' + code + '/teams/red', t.red)).status, 200);
    const add = await api.post('/api/rooms/' + code + '/teams/blue/subs', { id: 'sub_x', name: '新替补', lane: 'mid' });
    eq(add.status, 200);
    assert(add.json.result.team.subs.some((p) => p.id === 'sub_x'), 'sub added');
    const dels = await api.del('/api/rooms/' + code + '/teams/blue/subs/sub_x');
    eq(dels.status, 200);
    assert(!dels.json.result.team.subs.some((p) => p.id === 'sub_x'), 'sub removed');
    // 修改选手
    const up = await api.put('/api/rooms/' + code + '/teams/blue/players/team_cangming-p1', { name: '沈知远2', lane: 'top' });
    eq(up.status, 200); eq(up.json.result.player.name, '沈知远2');
    const up2 = await api.put('/api/rooms/' + code + '/teams/blue/players/team_cangming-p1', { lane: 'jungle' });
    errIs(up2, 400, 'VALIDATION_ERROR');
    const nf = await api.put('/api/rooms/' + code + '/teams/blue/players/nope', { name: 'x' });
    errIs(nf, 404, 'NOT_FOUND');
    await api.del('/api/rooms/' + code);
  });

  await run.test('roster-swap（BP 中保持 slot 换 playerId）与 swap-lanes 同步 picks', async () => {
    const t = DEFAULT_TEAMS();
    const { code } = await createConfiguredRoom(api, { bo: 3, teams: false, rules: { banCount: 0 } });
    await api.put('/api/rooms/' + code + '/teams/blue', t.blue); // subs: 沧溟替补1(adc), 沧溟替补2(support)
    await api.put('/api/rooms/' + code + '/teams/red', t.red);
    await api.post('/api/rooms/' + code + '/bp/start', {});
    // 第一步：蓝 1楼 pick
    const heroes = pool(0, 12);
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[0] });
    let st = await api.state(code);
    let bp = st.games[0].bp;
    eq(bp.picks.blue[0].playerId, 'team_cangming-p1', 'default player for slot 1');
    eq(bp.picks.blue[0].heroId, heroes[0]);
    // 用替补换上 team_cangming-p1（out 首发 p1，in 替补 s1）
    const rs = await api.post('/api/rooms/' + code + '/teams/blue/roster-swap', { outPlayerId: 'team_cangming-p1', inPlayerId: 'team_cangming-s1' });
    eq(rs.status, 200);
    st = await api.state(code);
    bp = st.games[0].bp;
    eq(bp.picks.blue[0].playerId, 'team_cangming-s1', 'pick playerId updated to sub');
    eq(bp.picks.blue[0].heroId, heroes[0], 'hero stays on slot');
    assert(st.teams.blue.players.some((p) => p.id === 'team_cangming-s1'), 'sub in starters');
    assert(st.teams.blue.subs.some((p) => p.id === 'team_cangming-p1'), 'old starter benched');
    // swap-lanes：交换 top(现在 s1) 与 jungle(p2)
    const sl = await api.post('/api/rooms/' + code + '/teams/blue/swap-lanes', { playerAId: 'team_cangming-s1', playerBId: 'team_cangming-p2' });
    eq(sl.status, 200);
    st = await api.state(code);
    bp = st.games[0].bp;
    assert(bp.picks.blue[0].playerId !== undefined && bp.picks.blue[0].playerId !== null, 'pick playerId after swap-lanes');
    const p1After = st.teams.blue.players.find((p) => p.id === 'team_cangming-s1');
    eq(p1After.lane, 'jungle', 's1 moved to jungle');
    deepEq(st.teams.blue.players.map((p) => p.lane), LANES, 'lanes still unique/sorted');
    // 继续 BP 的人机校验：stepIndex 仍为 1
    eq(bp.stepIndex, 1);
    // 错误：同一人 -> 400；不存在 -> 400/404
    errIs(await api.post('/api/rooms/' + code + '/teams/blue/swap-lanes', { playerAId: 'x', playerBId: 'x' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('PATCH 房间：规则/bo 在 pending 可改，BP 开始后 RULES_LOCKED；rules 改后 steps 重建', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const p = await api.patch('/api/rooms/' + code, { name: '改名', bo: 5, rules: { banCount: 4, globalBp: true, bpSeconds: 12, ruleTitle: '自定义规则' } });
    eq(p.status, 200);
    const st = await api.state(code);
    eq(st.name, '改名'); eq(st.bo, 5); eq(st.match.bo, 5); eq(st.match.winsNeeded, 3);
    eq(st.rules.banCount, 4); eq(st.rules.globalBp, true); eq(st.rules.bpSeconds, 12);
    const bp = st.games[0].bp;
    eq(bp.totalSteps, 18); eq(bp.ruleTitle, '自定义规则');
    deepEq(bp.steps, expectedSteps(4), 'steps rebuilt for banCount 4');
    eq(bp.timer.totalSec, 12);
    deepEq(bp.ruleLines, expectedRuleLines(st.rules), 'ruleLines 4 global');
    // 开始 BP 后改规则 -> 409 RULES_LOCKED
    await api.post('/api/rooms/' + code + '/bp/start', {});
    const before = await api.state(code);
    const locked = await api.patch('/api/rooms/' + code, { rules: { banCount: 2 } });
    errIs(locked, 409, 'RULES_LOCKED');
    const lockedBo = await api.patch('/api/rooms/' + code, { bo: 7 });
    errIs(lockedBo, 409, 'RULES_LOCKED');
    // 非规则字段仍可改
    const nm = await api.patch('/api/rooms/' + code, { name: 'BP中改名' });
    eq(nm.status, 200);
    const after = await api.state(code);
    eq(after.name, 'BP中改名'); eq(after.rules.banCount, 4);
    assert(after.revision > before.revision, 'rev advanced');
    await api.del('/api/rooms/' + code);
  });

  await run.test('style 与 selection 校验：主题/perScene/换边（pending 可用，BP 中 409）', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    const ps = await api.patch('/api/rooms/' + code + '/style', { theme: 'peak-purple', perScene: { bp: 'warm-gold', scoreboard: 'follow' } });
    eq(ps.status, 200);
    let st = await api.state(code);
    eq(st.style.theme, 'peak-purple'); eq(st.style.perScene.bp, 'warm-gold'); eq(st.style.perScene.scoreboard, 'follow');
    errIs(await api.patch('/api/rooms/' + code + '/style', { theme: 'no-such-theme' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/style', { perScene: { bogusScene: 'follow' } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/style', { perScene: { bp: 'nope' } }), 400, 'VALIDATION_ERROR');
    // 主题别名（契约 ThemeId）可接受并映射？contract theme 枚举是 theme-*；实现允许它们
    const alias = await api.patch('/api/rooms/' + code + '/style', { theme: 'theme-spring' });
    eq(alias.status, 200);
    // 换边（pending）
    const before = await api.state(code);
    const sw = await api.post('/api/rooms/' + code + '/teams/swap', {});
    eq(sw.status, 200);
    st = await api.state(code);
    eq(st.teams.blue.id, before.teams.red.id, 'blue now old red');
    eq(st.teams.red.id, before.teams.blue.id, 'red now old blue');
    eq(st.games[0].blueTeamId, before.teams.red.id, 'game blue team synced');
    eq(st.games[0].redTeamId, before.teams.blue.id, 'game red team synced');
    // BP 中换边 -> 409 GAME_IN_PROGRESS
    await api.post('/api/rooms/' + code + '/bp/start', {});
    errIs(await api.post('/api/rooms/' + code + '/teams/swap', {}), 409, 'GAME_IN_PROGRESS');
    await api.del('/api/rooms/' + code);
  });

  run.group('revision / 幂等 / 乐观锁');

  await run.test('revision 严格 +1、写响应 revision 与 GET state 一致、失败不递增', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: {} });
    let st = await api.state(code);
    let rev = st.revision;
    for (let i = 0; i < 5; i++) {
      const r = await api.patch('/api/rooms/' + code + '/mvp', { visible: i % 2 === 0 });
      eq(r.status, 200);
      eq(r.json.ok, true);
      eq(r.json.revision, rev + 1, 'write revision +1');
      assert(r.json.result && typeof r.json.result === 'object', 'result present');
      st = await api.state(code);
      eq(st.revision, rev + 1, 'GET revision matches');
      rev = st.revision;
    }
    // 失败写不递增
    const bad = await api.patch('/api/rooms/' + code + '/mvp', { stats: { kills: -1 } });
    errIs(bad, 400, 'VALIDATION_ERROR');
    st = await api.state(code);
    eq(st.revision, rev, 'failed write must not bump revision');
  });

  await run.test('expectedRevision / If-Match 乐观锁（409 且不改状态）；格式错误 400', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    const st = await api.state(code);
    const rev = st.revision;
    // 正确 revision 成功
    const ok = await api.patch('/api/rooms/' + code + '/mvp', { visible: true, expectedRevision: rev });
    eq(ok.status, 200); eq(ok.json.revision, rev + 1);
    // 旧 revision -> 409 REVISION_MISMATCH
    const stale = await api.patch('/api/rooms/' + code + '/mvp', { visible: false, expectedRevision: rev });
    const e = errIs(stale, 409, 'REVISION_MISMATCH');
    eq(e.details.expectedRevision, rev); eq(e.details.currentRevision, rev + 1);
    // If-Match 头
    const im = await api.patch('/api/rooms/' + code + '/mvp', { visible: false }, { headers: { 'If-Match': '"rev-' + (rev + 1) + '"' } });
    eq(im.status, 200); eq(im.json.revision, rev + 2);
    const stale2 = await api.patch('/api/rooms/' + code + '/mvp', { visible: true }, { headers: { 'If-Match': 'rev-' + rev } });
    errIs(stale2, 409, 'REVISION_MISMATCH');
    const badFmt = await api.patch('/api/rooms/' + code + '/mvp', { visible: true }, { headers: { 'If-Match': 'garbage' } });
    errIs(badFmt, 400, 'BAD_REQUEST');
    const neg = await api.patch('/api/rooms/' + code + '/mvp', { visible: true, expectedRevision: -1 });
    errIs(neg, 400, 'VALIDATION_ERROR');
    const final = await api.state(code);
    eq(final.revision, rev + 2);
    eq(final.games[0].mvp.visible, false, 'failed writes did not change state');
    await api.del('/api/rooms/' + code);
  });

  await run.test('幂等键（body clientActionId / Idempotency-Key 头）：重放原响应、不递增、不重复生效；异 body 409', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    const st0 = await api.state(code);
    const key = 'idem-' + Date.now();
    const r1 = await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: '第一次', clientActionId: key });
    eq(r1.status, 200);
    eq(r1.json.revision, st0.revision + 1);
    eq(r1.headers.get('idempotent-replayed'), null, 'first call not marked replayed');
    const effId = r1.json.result.effect.id;
    const r2 = await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: '第一次', clientActionId: key });
    eq(r2.status, 200);
    eq(r2.headers.get('idempotent-replayed'), 'true', 'replay header');
    eq(r2.json.revision, r1.json.revision, 'replay returns original revision');
    eq(r2.json.result.effect.id, effId, 'same response body');
    const st1 = await api.state(code);
    eq(st1.revision, st0.revision + 1, 'revision unchanged by replay');
    eq(st1.games[0].scoreboard.effects.length, 1, 'effect applied only once');
    // 同键异 body -> 409 IDEMPOTENCY_CONFLICT
    const conflict = await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: '不同内容', clientActionId: key });
    errIs(conflict, 409, 'IDEMPOTENCY_CONFLICT');
    const st2 = await api.state(code);
    eq(st2.revision, st1.revision);
    // 通过请求头 Idempotency-Key
    const hkey = 'hdr-' + Date.now();
    const h0 = await api.patch('/api/rooms/' + code, { rules: { banCount: 1 } });
    eq(h0.status, 200);
    const h1 = await api.post('/api/rooms/' + code + '/bp/start', {}, { headers: { 'Idempotency-Key': hkey } });
    eq(h1.status, 200);
    const h2 = await api.post('/api/rooms/' + code + '/bp/start', {}, { headers: { 'Idempotency-Key': hkey } });
    eq(h2.status, 200);
    eq(h2.headers.get('idempotent-replayed'), 'true');
    eq(h2.json.revision, h1.json.revision);
    const after = await api.state(code);
    eq(after.games[0].bp.phase, 'banning', 'bp started once');
    // 过长 key -> 400
    const long = await api.patch('/api/rooms/' + code + '/mvp', { visible: true }, { headers: { 'Idempotency-Key': 'x'.repeat(65) } });
    errIs(long, 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  run.group('BP 步骤顺序与完整流程（banCount 0..5）');

  for (const N of [0, 1, 2, 3, 4, 5]) {
    await run.test('banCount=' + N + '：步骤序列/规则文案/整局执行/交换揭晓', async () => {
      const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: N, globalBp: false, peakDuel: false, bpSeconds: 30 } });
      let st = await api.state(code);
      let bp = st.games[0].bp;
      const exp = expectedSteps(N);
      deepEq(briefSteps(bp), exp, 'steps N=' + N);
      eq(bp.totalSteps, exp.length, 'totalSteps');
      eq(bp.stepIndex, 0); eq(bp.phase, 'idle'); eq(bp.turn, null);
      eq(bp.bans.blue.length, N); eq(bp.bans.red.length, N);
      eq(bp.picks.blue.length, 5); eq(bp.picks.red.length, 5);
      deepEq(bp.ruleLines, expectedRuleLines({ banCount: N, globalBp: false, peakDuel: false }), 'ruleLines');
      eq(bp.ruleTitle, 'BO3');
      // 尚未开始时的错误
      errIs(await api.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[0] }), 409, 'NOT_STARTED');
      errIs(await api.post('/api/rooms/' + code + '/bp/empty-ban', {}), 409, 'NOT_STARTED');
      errIs(await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: HERO_IDS[0] }), 409, 'NOT_STARTED');
      errIs(await api.post('/api/rooms/' + code + '/bp/undo', {}), 409, 'NOTHING_TO_UNDO');
      errIs(await api.post('/api/rooms/' + code + '/bp/redo', {}), 409, 'NOTHING_TO_REDO');
      // 开始
      const startRes = await api.post('/api/rooms/' + code + '/bp/start', {});
      eq(startRes.status, 200);
      st = await api.state(code);
      bp = st.games[0].bp;
      eq(bp.phase, exp[0].action === 'ban' ? 'banning' : 'picking');
      deepEq(bp.turn, stepTurn(exp[0]), 'turn at start');
      eq(st.games[0].phase, 'bp');
      // 重复开始 -> ALREADY_STARTED
      errIs(await api.post('/api/rooms/' + code + '/bp/start', {}), 409, 'ALREADY_STARTED');
      // 生成 seq：red 的第 1 个 ban 用空 Ban（若存在），其余用唯一英雄
      const heroes = pool(N * 7, bp.totalSteps + 5);
      let hi = 0;
      const seq = exp.map((s) => {
        if (s.action === 'ban' && s.side === 'red' && s.slot === 1) return null;
        return heroes[hi++];
      });
      // 在首个 ban 回合测试 empty-ban 之前错误：pick 时才有的 NOT_BAN_STEP；若首步是 ban 跳过
      const firstBanIdx = exp.findIndex((s) => s.action === 'ban');
      const firstPickIdx = exp.findIndex((s) => s.action === 'pick');
      if (firstPickIdx >= 0 && firstPickIdx < firstBanIdx) {
        // 直接进入 pick：lock 前 empty-ban -> NOT_BAN_STEP
        errIs(await api.post('/api/rooms/' + code + '/bp/empty-ban', {}), 409, 'NOT_BAN_STEP');
      }
      // 预选校验：不推进、不写 bans/picks
      const pres = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: seq[0] });
      eq(pres.status, 200);
      st = await api.state(code);
      eq(st.games[0].bp.stepIndex, 0, 'preselect does not advance');
      eq(st.games[0].bp.preselect.heroId, seq[0]);
      assert(!st.games[0].bp.bans.blue.some((b) => b.locked) && !st.games[0].bp.picks.blue.some((p) => p.locked), 'preselect does not lock');
      errIs(await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: 'no_such_hero' }), 404, 'HERO_NOT_FOUND');
      errIs(await api.post('/api/rooms/' + code + '/bp/preselect', {}), 400, 'VALIDATION_ERROR');
      // 清空 preselect（幂等）
      const clr = await api.del('/api/rooms/' + code + '/bp/preselect');
      eq(clr.status, 200);
      const clr2 = await api.del('/api/rooms/' + code + '/bp/preselect');
      eq(clr2.status, 200);
      // 执行全部步骤（首 pick 使用 preselect 再 lock；第一步若为 ban，先 lock 用 preselect 已清 -> 重新选）
      const play = await playBp(api, code, seq, { preselect: true });
      bp = play.bp;
      const finalSt = play.state;
      const game = finalSt.games[0];
      // 校验 bans/picks 内容
      const expBans = { blue: [], red: [] };
      const expPicks = { blue: [], red: [] };
      exp.forEach((s, i) => {
        if (s.action === 'ban') {
          if (seq[i] === null) expBans[s.side].push({ slot: s.slot, round: s.round, heroId: null, empty: true, locked: true });
          else expBans[s.side].push({ slot: s.slot, round: s.round, heroId: seq[i], empty: false, locked: true });
        } else {
          const team = finalSt.teams[s.side];
          expPicks[s.side].push({ slot: s.slot, heroId: seq[i], playerId: team.players[s.slot - 1].id, locked: true, revealed: false });
        }
      });
      for (const side of ['blue', 'red']) {
        eq(bp.bans[side].length, expBans[side].length);
        expBans[side].forEach((eb, i) => {
          const b = bp.bans[side][i];
          eq(b.slot, eb.slot); eq(b.round, eb.round); eq(b.heroId, eb.heroId); eq(b.empty, eb.empty); eq(b.locked, true);
        });
        expPicks[side].forEach((ep, i) => {
          const p = bp.picks[side][i];
          eq(p.slot, ep.slot); eq(p.heroId, ep.heroId); eq(p.playerId, ep.playerId); eq(p.locked, true); eq(p.revealed, false, 'picks hidden during swapping');
        });
      }
      // swapping 阶段
      eq(bp.phase, 'swapping'); eq(bp.stepIndex, bp.totalSteps); eq(bp.turn, null);
      eq(bp.swap.stage, 'swapping'); eq(bp.swap.blueConfirmed, false); eq(bp.swap.redConfirmed, false);
      eq(game.phase, 'bp'); eq(game.lineup.revealed, false, 'lineup hidden before both confirm');
      assert(bp.completedAt === null, 'completedAt null until done');
      errIs(await api.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[0] }), 409, 'TURN_MISMATCH');
      errIs(await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: HERO_IDS[0] }), 409, 'NOT_STARTED');
      // 交换：非法分配
      const blueTeam = finalSt.teams.blue;
      const bPicks = bp.picks.blue.map((p) => p.heroId);
      const badAssign = {}; blueTeam.players.forEach((p, i) => { badAssign[p.id] = bPicks[i]; });
      badAssign[blueTeam.players[0].id] = bPicks[1]; // 非双射
      errIs(await api.post('/api/rooms/' + code + '/bp/swap', { side: 'blue', assignments: badAssign }), 409, 'INVALID_SWAP_ASSIGNMENT');
      // 确认蓝方（默认分配）
      const cb = await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'blue' });
      eq(cb.status, 200);
      st = await api.state(code); bp = st.games[0].bp;
      eq(bp.swap.blueConfirmed, true); eq(bp.swap.stage, 'blue_confirmed');
      eq(st.games[0].lineup.revealed, false, 'still hidden after one side');
      eq(bp.phase, 'swapping');
      assert(bp.swap.assignments.blue && Object.keys(bp.swap.assignments.blue).length === 5, 'default blue assignments');
      // 同一方重复确认：幂等成功，无二次副作用
      const revBefore = st.revision;
      const cb2 = await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'blue' });
      eq(cb2.status, 200);
      eq(cb2.json.revision, revBefore, 'repeat confirm idempotent (no revision bump)');
      // 确认红方 -> done 一次性揭晓
      const cr = await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'red' });
      eq(cr.status, 200);
      st = await api.state(code); bp = st.games[0].bp; const g = st.games[0];
      eq(bp.phase, 'done'); eq(bp.swap.stage, 'done'); eq(bp.swap.blueConfirmed, true); eq(bp.swap.redConfirmed, true);
      assert(typeof bp.completedAt === 'number', 'completedAt set');
      eq(g.phase, 'playing');
      eq(g.lineup.revealed, true); eq(g.lineup.source, 'bp');
      assert(bp.picks.blue.every((p) => p.revealed) && bp.picks.red.every((p) => p.revealed), 'all picks revealed after done');
      for (const side of ['blue', 'red']) {
        const team = st.teams[side];
        for (let i = 0; i < 5; i++) {
          const lane = LANES[i];
          deepEq(g.lineup.teams[side][lane], { heroId: expPicks[side][i].heroId, playerId: team.players[i].id }, 'lineup ' + side + ' ' + lane);
        }
        deepEq(st.globalUsed[team.id], expPicks[side].map((p) => p.heroId), 'globalUsed ' + side);
      }
      // 完成后（done）再次 confirm -> 409 NOT_SWAPPING（契约：confirm 仅 swapping 阶段）
      const again = await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'red' });
      errIs(again, 409, 'NOT_SWAPPING');
      await api.del('/api/rooms/' + code);
    });
  }

  run.test('banCount=0 时 empty-ban 在 pick 回合报 NOT_BAN_STEP；pick 阶段重复英雄/非法英雄校验', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    await api.post('/api/rooms/' + code + '/bp/start', {});
    const heroes = pool(60, 5);
    errIs(await api.post('/api/rooms/' + code + '/bp/empty-ban', {}), 409, 'NOT_BAN_STEP');
    // 非法英雄 id
    errIs(await api.post('/api/rooms/' + code + '/bp/lock', { heroId: 'nope_hero' }), 404, 'HERO_NOT_FOUND');
    errIs(await api.post('/api/rooms/' + code + '/bp/lock', {}), 400, 'VALIDATION_ERROR');
    // 锁定第一选
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[0] });
    // 第二步红方选人：重复已被选的英雄 -> HERO_UNAVAILABLE reason=picked
    const dup = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[0] });
    const e = errIs(dup, 409, 'HERO_UNAVAILABLE');
    eq(e.details.reason, 'picked', 'reason picked');
    // 预选重复英雄也被拒
    const pre = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: heroes[0] });
    const pe = errIs(pre, 409, 'HERO_UNAVAILABLE'); eq(pe.details.reason, 'picked');
    // 玩家自定义 playerId 校验
    const wrongPlayer = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[1], playerId: 'team_cangming-p1' });
    errIs(wrongPlayer, 400, 'VALIDATION_ERROR');
    // 合法指定本方选手
    const ok = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[1], playerId: 'team_lingyun-p3' });
    eq(ok.status, 200);
    let st = await api.state(code);
    eq(st.games[0].bp.picks.red[0].playerId, 'team_lingyun-p3', 'explicit playerId');
    eq(st.games[0].bp.picks.red[0].slot, 1, 'pick stored in slot 1');
    await api.del('/api/rooms/' + code);
  });

  run.group('BP：撤回 / 重做 / 镜像 / 重置 / 交换重排');

  await run.test('undo/redo：栈语义、preselect 与 mirror 不入栈、新操作清空 redo、redo 上限标志', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 3 } });
    await api.post('/api/rooms/' + code + '/bp/start', {});
    let st = await api.state(code); let bp = st.games[0].bp;
    eq(bp.undoCount, 0); eq(bp.canUndo, false); eq(bp.canRedo, false);
    errIs(await api.post('/api/rooms/' + code + '/bp/undo', {}), 409, 'NOTHING_TO_UNDO');
    errIs(await api.post('/api/rooms/' + code + '/bp/redo', {}), 409, 'NOTHING_TO_REDO');
    const heroes = pool(80, 8);
    // 第1步 蓝 ban hero0
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[0] });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.stepIndex, 1); eq(bp.undoCount, 1); eq(bp.canUndo, true); eq(bp.canRedo, false);
    eq(bp.bans.blue[0].heroId, heroes[0]); eq(bp.bans.blue[0].locked, true);
    // preselect hero1 不入栈
    await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: heroes[1] });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.undoCount, 1); assert(bp.preselect && bp.preselect.heroId === heroes[1], 'preselect set');
    // mirror 不入栈
    await api.post('/api/rooms/' + code + '/bp/mirror', {});
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.mirrored, true); eq(bp.undoCount, 1);
    await api.post('/api/rooms/' + code + '/bp/mirror', { mirrored: false });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.mirrored, false);
    // undo 撤回英雄 ban（不清 preselect? 回滚快照：preselect 在快照后设置，回滚后应清空）
    const u = await api.post('/api/rooms/' + code + '/bp/undo', {});
    eq(u.status, 200);
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.stepIndex, 0); eq(bp.phase, 'banning'); eq(bp.bans.blue[0].locked, false); eq(bp.bans.blue[0].heroId, null);
    eq(bp.undoCount, 0); eq(bp.redoCount, 1); eq(bp.canUndo, false); eq(bp.canRedo, true);
    eq(bp.preselect, null, 'undo restores snapshot (clears later preselect)');
    eq(bp.mirrored, false, 'mirror survives undo');
    errIs(await api.post('/api/rooms/' + code + '/bp/undo', {}), 409, 'NOTHING_TO_UNDO');
    // redo
    const r = await api.post('/api/rooms/' + code + '/bp/redo', {});
    eq(r.status, 200);
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.stepIndex, 1); eq(bp.bans.blue[0].heroId, heroes[0]); eq(bp.canRedo, false); eq(bp.undoCount, 1);
    // 新操作清空 redo：先 undo 再 lock 新英雄
    await api.post('/api/rooms/' + code + '/bp/undo', {});
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: heroes[2] });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.redoCount, 0); eq(bp.canRedo, false);
    errIs(await api.post('/api/rooms/' + code + '/bp/redo', {}), 409, 'NOTHING_TO_REDO');
    eq(bp.bans.blue[0].heroId, heroes[2]);
    // empty-ban 入栈并可撤回
    await api.post('/api/rooms/' + code + '/bp/empty-ban', {});
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.bans.red[0].empty, true); eq(bp.bans.red[0].heroId, null); eq(bp.bans.red[0].locked, true);
    eq(bp.undoCount, 2);
    await api.post('/api/rooms/' + code + '/bp/undo', {});
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.undoCount, 1); eq(bp.stepIndex, 1); eq(bp.bans.red[0].locked, false);
    await api.del('/api/rooms/' + code);
  });

  await run.test('reset：回到 idle、清空 bans/picks/history/px、保留规则与镜像、lineup 未揭晓', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 2 } });
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await api.post('/api/rooms/' + code + '/bp/lock', { heroId: HERO_IDS[5] });
    await api.post('/api/rooms/' + code + '/bp/mirror', {});
    const rs = await api.post('/api/rooms/' + code + '/bp/reset', {});
    eq(rs.status, 200);
    const st = await api.state(code); const bp = st.games[0].bp;
    eq(bp.phase, 'idle'); eq(bp.stepIndex, 0); eq(bp.turn, null);
    eq(bp.preselect, null); eq(bp.swap, null);
    assert(!bp.bans.blue.some((b) => b.locked) && !bp.bans.red.some((b) => b.locked), 'bans cleared');
    assert(!bp.picks.blue.some((p) => p.locked) && !bp.picks.red.some((p) => p.locked), 'picks cleared');
    eq(bp.undoCount, 0); eq(bp.redoCount, 0); eq(bp.canUndo, false); eq(bp.canRedo, false);
    eq(bp.mirrored, true, 'mirror kept through reset');
    eq(st.games[0].phase, 'pending'); eq(st.games[0].lineup.revealed, false);
    eq(bp.rule.banCount, 2);
    // reset 后可重新开始
    const again = await api.post('/api/rooms/' + code + '/bp/start', {});
    eq(again.status, 200);
    await api.del('/api/rooms/' + code);
  });

  await run.test('交换英雄自定义分配、双方确认后 lineup 按选手分路映射；撤销 done 回退 swapping 并撤回 globalUsed；redo 恢复；reset 清除贡献', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    await api.post('/api/rooms/' + code + '/bp/start', {});
    const heroes = pool(100, 10);
    await playBp(api, code, heroes);
    let st = await api.state(code);
    const blueTeam = st.teams.blue, redTeam = st.teams.red;
    const bp0 = st.games[0].bp;
    // 自定义 blue 分配：反向轮换（玩家 i 拿 picks[4-i]）
    const assignB = {};
    blueTeam.players.forEach((p, i) => { assignB[p.id] = bp0.picks.blue[4 - i].heroId; });
    const sw = await api.post('/api/rooms/' + code + '/bp/swap', { side: 'blue', assignments: assignB });
    eq(sw.status, 200);
    st = await api.state(code); let bp = st.games[0].bp;
    deepEq(bp.swap.assignments.blue, assignB, 'blue assignments saved');
    eq(bp.swap.stage, 'swapping');
    // 错误 side
    errIs(await api.post('/api/rooms/' + code + '/bp/swap', { side: 'green', assignments: assignB }), 400, 'VALIDATION_ERROR');
    // 错误 key 集合
    const badKeys = { ...assignB }; delete badKeys[blueTeam.players[0].id];
    errIs(await api.post('/api/rooms/' + code + '/bp/swap', { side: 'blue', assignments: badKeys }), 409, 'INVALID_SWAP_ASSIGNMENT');
    // 确认蓝方
    await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'blue' });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.swap.blueConfirmed, true); eq(bp.swap.stage, 'blue_confirmed');
    assert(st.games[0].lineup.revealed === false, 'not revealed yet');
    // 红方使用默认确认 -> done
    await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'red' });
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.phase, 'done'); eq(st.games[0].lineup.revealed, true);
    // lineup blue: 玩家 i 分路 lanes[i] -> hero picks[4-i]
    for (let i = 0; i < 5; i++) {
      const p = blueTeam.players[i];
      const expHero = bp0.picks.blue[4 - i].heroId;
      deepEq(st.games[0].lineup.teams.blue[p.lane], { heroId: expHero, playerId: p.id }, 'custom swap lineup lane ' + p.lane);
    }
    // globalUsed 已并入（done）
    const blueUsedDone = st.globalUsed[blueTeam.id] || [];
    eq(blueUsedDone.length, 5, 'globalUsed contains blue picks');
    assert(blueUsedDone.includes(bp0.picks.blue[0].heroId), 'globalUsed hero present');
    // 撤销 done -> 回退 swapping，lineup 未揭晓，globalUsed 撤回
    const undo = await api.post('/api/rooms/' + code + '/bp/undo', {});
    eq(undo.status, 200);
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.phase, 'swapping'); eq(bp.swap.stage, 'blue_confirmed', 'back to before red confirm');
    eq(st.games[0].lineup.revealed, false, 'lineup hidden after undo done');
    eq(st.games[0].phase, 'bp', 'game.phase back to bp');
    eq((st.globalUsed[blueTeam.id] || []).length, 0, 'globalUsed withdrawn on undo');
    eq(bp.globalUsed.blue.length, 0);
    eq(bp.canRedo, true);
    // redo -> done again
    const redo = await api.post('/api/rooms/' + code + '/bp/redo', {});
    eq(redo.status, 200);
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.phase, 'done'); eq(st.games[0].lineup.revealed, true);
    eq((st.globalUsed[blueTeam.id] || []).length, 5, 'globalUsed restored after redo');
    // 再 undo 到 swapping 后 reset -> globalUsed 仍为空、lineup 未揭晓、phase idle
    await api.post('/api/rooms/' + code + '/bp/undo', {});
    const rs = await api.post('/api/rooms/' + code + '/bp/reset', {});
    eq(rs.status, 200);
    st = await api.state(code); bp = st.games[0].bp;
    eq(bp.phase, 'idle'); eq(bp.undoCount, 0); eq(bp.redoCount, 0);
    eq((st.globalUsed[blueTeam.id] || []).length, 0, 'globalUsed cleared on reset');
    eq(st.games[0].lineup.revealed, false);
    // 重置后 swap confirm -> NOT_ALL_PICKED（未选完）
    errIs(await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side: 'blue' }), 409, 'NOT_ALL_PICKED');
    await api.del('/api/rooms/' + code);
  });

  await run.test('bp/set-peak 与 bp/start 的互斥；manual/auto 切换；peak 激活时 /bp/start -> ILLEGAL_TRANSITION', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, peakDuel: false } });
    let st = await api.state(code);
    eq(st.games[0].peak.active, false);
    errIs(await api.post('/api/rooms/' + code + '/bp/set-peak', { active: 'yes' }), 400, 'VALIDATION_ERROR');
    const on = await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true });
    eq(on.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.active, true); eq(st.games[0].peak.mode, 'manual');
    const e = await api.post('/api/rooms/' + code + '/bp/start', {});
    errIs(e, 409, 'ILLEGAL_TRANSITION');
    // 取消 -> auto false
    const off = await api.post('/api/rooms/' + code + '/bp/set-peak', { active: false });
    eq(off.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.active, false); eq(st.games[0].peak.mode, 'auto');
    // 开始 BP 后 set-peak -> PEAK_LOCKED
    await api.post('/api/rooms/' + code + '/bp/start', {});
    errIs(await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true }), 409, 'PEAK_LOCKED');
    // 手动开启后清空 BP 进行态：先去设置 manual（新房间）
    const r2 = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 2, peakDuel: true } });
    await api.post('/api/rooms/' + r2.code + '/bp/set-peak', { active: true });
    const st2 = await api.state(r2.code);
    eq(st2.games[0].bp.phase, 'idle'); eq(st2.games[0].bp.stepIndex, 0);
    await api.del('/api/rooms/' + code); await api.del('/api/rooms/' + r2.code);
  });

  run.group('全局 BP 约束');

  await run.test('跨局 globalUsed 累积（按 teamId）、换边投影、undo/reset 重算', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, globalBp: true, peakDuel: false, sideSelect: 'alternate', firstSide: 'blue' } });
    const heroes = pool(20, 10);
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await playBp(api, code, heroes, { preselect: true });
    await confirmBothSwaps(api, code);
    let st = await api.state(code);
    eq(st.globalUsed['team_cangming'].length, 5, 'blue team used 5');
    eq(st.globalUsed['team_lingyun'].length, 5, 'red team used 5');
    deepEq(st.globalUsed['team_cangming'], heroes.filter((_, i) => [0, 3, 4, 7, 8].includes(i)), 'wolves picks');
    deepEq(st.globalUsed['team_lingyun'], heroes.filter((_, i) => [1, 2, 5, 6, 9].includes(i)), 'ag picks');
    // 记录结果并开下一局（alternate 换边）
    await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
    const nx = await api.post('/api/rooms/' + code + '/games/next', {});
    eq(nx.status, 200);
    st = await api.state(code);
    eq(st.currentGameIndex, 1); eq(st.games.length, 2);
    eq(st.teams.blue.id, 'team_lingyun', 'sides swapped (ag now blue)');
    eq(st.games[1].blueTeamId, 'team_lingyun'); eq(st.games[1].redTeamId, 'team_cangming');
    eq(st.games[0].blueTeamId, 'team_cangming', 'old game side IDs preserved');
    const bp2 = st.games[1].bp;
    // projected globalUsed by current side
    deepEq(bp2.globalUsed.blue, st.globalUsed['team_lingyun'], 'bp2.globalUsed.blue = ag used');
    deepEq(bp2.globalUsed.red, st.globalUsed['team_cangming'], 'bp2.globalUsed.red = wolves used');
    // 第二局：第1步蓝方(AG)选人
    await api.post('/api/rooms/' + code + '/bp/start', {});
    st = await api.state(code);
    const agUsed = st.globalUsed['team_lingyun'];
    const wolvesUsed = st.globalUsed['team_cangming'];
    const bpTurn = st.games[1].bp;
    eq(bpTurn.phase, 'picking'); eq(bpTurn.turn.side, 'blue');
    // unavailable 映射
    for (const h of agUsed) eq(bpTurn.unavailable[h], 'global_self', 'unavailable self ' + h);
    for (const h of wolvesUsed) assert(!bpTurn.unavailable[h] || bpTurn.unavailable[h] === 'picked' || bpTurn.unavailable[h] === 'banned', 'opp-used pickable by default');
    // 预选己方已用 -> HERO_UNAVAILABLE reason global_self
    const preSelf = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: agUsed[0] });
    const eSelf = errIs(preSelf, 409, 'HERO_UNAVAILABLE'); eq(eSelf.details.reason, 'global_self');
    // 提交己方已用 -> GLOBAL_PICK_FORBIDDEN
    const lockSelf = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: agUsed[0] });
    const e2 = errIs(lockSelf, 409, 'GLOBAL_PICK_FORBIDDEN');
    assert(e2.details && (e2.details.reason === 'global_self' || e2.details.reason === 'global_opp_banned'), 'details.reason');
    // 对方已用默认可选：允许
    const allowOpp = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: wolvesUsed[0] });
    eq(allowOpp.status, 200);
    // 第二局继续：新英雄池（避开双方旧用）
    const newPool = HERO_IDS.filter((h) => !agUsed.includes(h) && !wolvesUsed.includes(h));
    // 已完成的第二步是红方(wolves)选人 -> 需要选未被全局自身用过的；接着玩完剩余
    // 剩余步骤：index 2..9，seq 从 index 2 开始；当前 bp stepIndex=2
    st = await api.state(code);
    let bp = st.games[1].bp;
    eq(bp.stepIndex, 1);
    const remain = [];
    for (let i = 0; i < 9; i++) remain.push(newPool[i]);
    await playBp(api, code, remain);
    await confirmBothSwaps(api, code);
    st = await api.state(code);
    eq(st.globalUsed['team_lingyun'].length, 10, 'ag accumulated 10');
    eq(st.globalUsed['team_cangming'].length, 10, 'wolves accumulated 10');
    await api.del('/api/rooms/' + code);
  });

  await run.test('全局 BP 策略可配：reuseSelfUsed / pickOpponentUsed / banOpponentUsed 与 ban 回合判定', async () => {
    // 房间 A：先打完第一局生成 used，然后改策略检验第二局
    async function setupTwoGames(policy, banCount = 2) {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, globalBp: true, peakDuel: false, sideSelect: 'alternate' } });
      const g1 = pool(40, 10);
      await api.post('/api/rooms/' + code + '/bp/start', {});
      await playBp(api, code, g1);
      await confirmBothSwaps(api, code);
      await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
      await api.post('/api/rooms/' + code + '/games/next', {});
      // 第二局 pending；改 banCount/policy（pending 可改规则，会重建 BP）
      const pr = await api.patch('/api/rooms/' + code, { rules: { banCount, globalBpPolicy: policy } });
      if (pr.status !== 200) throw new Error('patch policy failed ' + pr.status + ' ' + pr.text.slice(0, 200));
      await api.post('/api/rooms/' + code + '/bp/start', {});
      return { code, g1 };
    }
    // 默认策略：banCount=2，第二局蓝方=AG（g1 red），红方=wolves（g1 blue）
    {
      const { code, g1 } = await setupTwoGames({ banOpponentUsed: true, reuseSelfUsed: false, pickOpponentUsed: true }, 2);
      let st = await api.state(code); let bp = st.games[1].bp;
      eq(bp.turn.action, 'ban'); eq(bp.turn.side, 'blue'); // 第二局第1步：蓝方 ban
      const agUsed = st.globalUsed['team_lingyun'], wolvesUsed = st.globalUsed['team_cangming'];
      // 蓝方 ban 对方(wolves)已用英雄 -> 禁止
      const preOpp = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: wolvesUsed[0] });
      const eo = errIs(preOpp, 409, 'HERO_UNAVAILABLE'); eq(eo.details.reason, 'global_opp_banned');
      eq(bp.unavailable[wolvesUsed[0]], 'global_opp_banned', 'unavailable reason for ban');
      const lockOpp = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: wolvesUsed[0] });
      errIs(lockOpp, 409, 'GLOBAL_BAN_FORBIDDEN');
      // 蓝方 ban 己方(AG)已用英雄 -> 默认允许（仅 banOpponentUsed 检查对方）
      const fresh = HERO_IDS.find((h) => !agUsed.includes(h) && !wolvesUsed.includes(h));
      const lockOwnUsedBan = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: agUsed[0] });
      eq(lockOwnUsedBan.status, 200, 'ban own-used hero allowed by default');
      await api.del('/api/rooms/' + code);
    }
    // banOpponentUsed=false：可 ban 对方已用
    {
      const { code, g1 } = await setupTwoGames({ banOpponentUsed: false, reuseSelfUsed: false, pickOpponentUsed: true }, 2);
      let st = await api.state(code);
      const wolvesUsed = st.globalUsed['team_cangming'];
      const r = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: wolvesUsed[0] });
      eq(r.status, 200, 'ban opp-used allowed when banOpponentUsed=false');
      await api.del('/api/rooms/' + code);
    }
    // reuseSelfUsed=true：己方已用可选；pickOpponentUsed=false：对方已用不可选
    {
      const { code, g1 } = await setupTwoGames({ banOpponentUsed: true, reuseSelfUsed: true, pickOpponentUsed: false }, 0);
      let st = await api.state(code); let bp = st.games[1].bp;
      eq(bp.turn.action, 'pick'); eq(bp.turn.side, 'blue'); // 第二局首步：蓝方 AG 选人
      const agUsed = st.globalUsed['team_lingyun'], wolvesUsed = st.globalUsed['team_cangming'];
      // 对方(wolves)已用不可选
      const preOpp = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: wolvesUsed[0] });
      const eo = errIs(preOpp, 409, 'HERO_UNAVAILABLE'); eq(eo.details.reason, 'global_opp_banned');
      const lockOpp = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: wolvesUsed[0] });
      errIs(lockOpp, 409, 'GLOBAL_PICK_FORBIDDEN');
      // 己方已用可选
      const lockSelf = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: agUsed[0] });
      eq(lockSelf.status, 200, 'pick own-used allowed when reuseSelfUsed=true');
      await api.del('/api/rooms/' + code);
    }
  });

  await run.test('BO 规则：BO3 两胜结束整场、BO5 三胜、games/next 换边与 scene 重置', async () => {
    // BO3
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, globalBp: false, sideSelect: 'alternate' } });
    const heroes = pool(120, 100);
    async function playGameWin(side, offset) {
      // 新局：选完（每局英雄不同）
      let st = await api.state(code);
      await api.post('/api/rooms/' + code + '/bp/start', {});
      const seq = heroes.slice(offset, offset + 10);
      await playBp(api, code, seq);
      await confirmBothSwaps(api, code);
      // 切场景为 lineup 以验证 game.next 后 scene 回 blank
      await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' });
      const r = await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: side, note: 'g' });
      return r;
    }
    // game1 blue wins
    let r1 = await playGameWin('blue', 0);
    eq(r1.status, 200);
    let st = await api.state(code);
    eq(st.match.scoreBySide.blue, 1); eq(st.match.scoreBySide.red, 0);
    eq(st.match.state, 'ongoing'); eq(st.games[0].phase, 'finished');
    eq(st.games[0].result.winnerSide, 'blue'); eq(st.games[0].result.winnerTeamId, 'team_cangming');
    // 重复记录 -> 409 RESULT_ALREADY_RECORDED
    errIs(await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'red' }), 409, 'RESULT_ALREADY_RECORDED');
    // 未完成当前局时 next? 这里已完成；先测 next 换边
    const prevRev = st.scene.pushCounter;
    const nx = await api.post('/api/rooms/' + code + '/games/next', {});
    eq(nx.status, 200);
    st = await api.state(code);
    eq(st.games.length, 2); eq(st.currentGameIndex, 1);
    eq(st.teams.blue.id, 'team_lingyun'); eq(st.teams.red.id, 'team_cangming', 'alternate swap after game1');
    eq(st.games[1].blueTeamId, 'team_lingyun'); eq(st.games[1].redTeamId, 'team_cangming');
    eq(st.games[1].phase, 'pending'); eq(st.games[1].isTiebreaker, false);
    eq(st.games[1].bp.phase, 'idle'); eq(st.scene.current, 'blank'); eq(st.scene.pushCounter, prevRev + 1);
    eq(st.games[1].lineup.revealed, false); eq(st.games[1].scoreboard.durationSec, 0);
    // game2：新蓝(AG) 胜 -> 大比分 1:1
    let r2 = await playGameWin('blue', 20);
    eq(r2.status, 200);
    st = await api.state(code);
    eq(st.match.scoreBySide.blue, 1); eq(st.match.scoreBySide.red, 1, 'scores keyed by team id survive side swap');
    eq(st.match.score['team_lingyun'], 1); eq(st.match.score['team_cangming'], 1);
    eq(st.match.state, 'ongoing'); eq(st.match.winnerSide, null);
    // next：交替再换回（blue=wolves）
    const nx2 = await api.post('/api/rooms/' + code + '/games/next', {});
    eq(nx2.status, 200);
    st = await api.state(code);
    eq(st.games.length, 3); eq(st.currentGameIndex, 2);
    eq(st.teams.blue.id, 'team_cangming'); eq(st.games[2].blueTeamId, 'team_cangming');
    // game3：蓝(wolves) 胜 -> 2 胜，BO3 结束
    let r3 = await playGameWin('blue', 30);
    eq(r3.status, 200);
    st = await api.state(code);
    eq(st.match.scoreBySide.blue, 2); eq(st.match.scoreBySide.red, 1);
    eq(st.match.state, 'finished'); eq(st.match.winnerSide, 'blue'); eq(st.match.winnerTeamId, 'team_cangming');
    assert(typeof st.match.finishedAt === 'number', 'finishedAt');
    // 整场结束再 next -> MATCH_FINISHED
    errIs(await api.post('/api/rooms/' + code + '/games/next', {}), 409, 'MATCH_FINISHED');
    // 加赛：addTiebreaker=true 放行，重开 ongoing，isTiebreaker=true，scene blank；alternate 下一局自动换边
    await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' });
    const tb = await api.post('/api/rooms/' + code + '/games/next', { addTiebreaker: true });
    eq(tb.status, 200);
    st = await api.state(code);
    eq(st.games.length, 4); eq(st.games[3].isTiebreaker, true); eq(st.games[3].number, 4);
    eq(st.teams.blue.id, 'team_lingyun', 'alternate swap on tiebreaker'); eq(st.games[3].blueTeamId, 'team_lingyun');
    eq(st.match.state, 'ongoing'); eq(st.match.winnerSide, null); eq(st.match.winnerTeamId, null);
    eq(st.scene.current, 'blank');
    // 记录加赛结果 blue 胜（AG 第 2 胜）-> 再次 finished
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await playBp(api, code, heroes.slice(40, 50)); await confirmBothSwaps(api, code);
    await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
    st = await api.state(code);
    eq(st.match.state, 'finished'); eq(st.match.scoreBySide.blue, 2); eq(st.match.winnerTeamId, 'team_lingyun');
    // 整场结束后 PATCH /match {state:'ongoing'} 重开后再 next（当前局已记录结果）
    const reopen = await api.patch('/api/rooms/' + code + '/match', { state: 'ongoing' });
    eq(reopen.status, 200);
    st = await api.state(code);
    eq(st.match.state, 'ongoing'); eq(st.match.winnerSide, null); eq(st.match.finishedAt, null);
    const nx3 = await api.post('/api/rooms/' + code + '/games/next', { swapSides: false });
    eq(nx3.status, 200);
    st = await api.state(code);
    eq(st.games.length, 5); eq(st.games[4].isTiebreaker, true, '加赛延续');
    eq(st.teams.blue.id, 'team_lingyun', 'swapSides=false keeps sides');
    await api.del('/api/rooms/' + code);

    // BO5
    const b5 = await createConfiguredRoom(api, { bo: 5, rules: {} });
    let s5 = await api.state(b5.code);
    eq(s5.match.winsNeeded, 3); eq(s5.bo, 5);
    await api.del('/api/rooms/' + b5.code);
  });

  await run.test('BO1：一胜即结束（winsNeeded=1）且巅峰对决自动开启', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 1, rules: { banCount: 0, peakDuel: true } });
    let st = await api.state(code);
    eq(st.match.winsNeeded, 1);
    eq(st.games[0].peak.active, true, '最后一局（第1局）自动巅峰对决'); eq(st.games[0].peak.mode, 'auto');
    // 巅峰局不可启动常规 BP
    errIs(await api.post('/api/rooms/' + code + '/bp/start', {}), 409, 'ILLEGAL_TRANSITION');
    await api.del('/api/rooms/' + code);
  });

  await run.test('记录结果前置状态：pending 且未完成 BP 时是否允许记录（契约 §13.2 要求 409）', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const r = await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
    // 契约 §13.2：记录本局胜负要求 lineup 已揭晓，否则 409 NOT_ALL_PICKED/PEAK_INCOMPLETE
    if (r.status === 200) {
      const st = await api.state(code);
      if (!st.games[0].lineup.revealed) {
        throw new Error('契约偏差：房间 pending 且 lineup 未揭晓时记录结果被接受（HTTP 200，match.scoreBySide=' + JSON.stringify(st.match.scoreBySide) + '）');
      }
    }
    await api.del('/api/rooms/' + code);
  });

} catch (e) {
  console.error('FATAL in api-core:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  const out = run.save('api-core.json', { serverLogTail: srv.logs.slice(-1000) });
  await srv.cleanup();
  process.exit(out.failed > 0 ? 1 : 0);
}
