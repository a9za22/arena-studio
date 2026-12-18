// Arena Studio API E2E — flow 1: peak duel, lineup, scene/style/settings/countdown/push, music
import { startServer, makeApi, createConfiguredRoom, makeTeam, DEFAULT_TEAMS, LANES, TestRun, assert, eq, deepEq, errIs, sleep, waitFor } from './lib/harness.mjs';
import { expectedSteps, playBp, confirmBothSwaps } from './lib/flow.mjs';

const srv = await startServer({ tag: 'api-flow1' });
const api = makeApi(srv.base);
const run = new TestRun('API E2E — peak/lineup/scene/music');
let HEROES = [], HERO_IDS = [], TRACKS = [];
try {
  const cat = await api.get('/api/catalog/heroes');
  HEROES = cat.json.items; HERO_IDS = HEROES.map((h) => h.id);
  TRACKS = (await api.get('/api/catalog/music')).json.items;
  const pool = (off, n) => HERO_IDS.slice(off).concat(HERO_IDS.slice(0, off)).slice(0, n);

  async function setupPeakRoom(opts = {}) {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, peakDuel: false, ...(opts.rules || {}) } });
    await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true });
    return code;
  }
  async function fillPeak(code, blueHeroes, redHeroes, extra = {}) {
    const body = { blue: {}, red: {} };
    LANES.forEach((lane, i) => {
      body.blue[lane] = { heroId: blueHeroes[i], ...(extra.blue && extra.blue[lane] ? extra.blue[lane] : {}) };
      body.red[lane] = { heroId: redHeroes[i], ...(extra.red && extra.red[lane] ? extra.red[lane] : {}) };
    });
    return api.put('/api/rooms/' + code + '/peak/lineup', body);
  }

  run.group('巅峰对决');

  await run.test('未激活时 peak 端点均 PEAK_NOT_ACTIVE；set-peak 激活后可用', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, peakDuel: false } });
    const h = pool(0, 10);
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: h[0] }), 409, 'PEAK_NOT_ACTIVE');
    errIs(await api.post('/api/rooms/' + code + '/peak/reveal', {}), 409, 'PEAK_NOT_ACTIVE');
    errIs(await api.put('/api/rooms/' + code + '/peak/lineup', { blue: {}, red: {} }), 409, 'PEAK_NOT_ACTIVE');
    const set = await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true });
    eq(set.status, 200);
    const st = await api.state(code);
    eq(st.games[0].peak.active, true); eq(st.games[0].peak.mode, 'manual');
    eq(st.games[0].peak.currentLane, 'top'); eq(st.games[0].peak.revealOrder.length, 5);
    deepEq(st.games[0].peak.revealOrder, LANES, 'reveal order');
    const entry = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: h[0] });
    eq(entry.status, 200);
    const slot = (await api.state(code)).games[0].peak.slots.blue.top;
    eq(slot.heroId, h[0]); eq(slot.playerId, 'team_cangming-p1', 'default player = lane player'); eq(slot.lane, 'top');
    eq(slot.revealed, false); eq(slot.videoUrl, null); eq(slot.revealedAt, null);
    await api.del('/api/rooms/' + code);
  });

  await run.test('逐路录入：同方重复 HERO_UNAVAILABLE(peak_dup)、双方可同英雄、字段校验、未揭露可改已揭露不可改', async () => {
    const code = await setupPeakRoom();
    const h = pool(10, 12);
    // 单路录入 blue top
    let r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: h[0] });
    eq(r.status, 200);
    // 同方重复
    r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'jungle', heroId: h[0] });
    const dup = errIs(r, 409, 'HERO_UNAVAILABLE'); eq(dup.details.reason, 'peak_dup');
    // 对方同英雄允许
    r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'red', lane: 'top', heroId: h[0] });
    eq(r.status, 200);
    // 字段/枚举/英雄校验
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'green', lane: 'top', heroId: h[1] }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'bogus', heroId: h[1] }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'mid' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'mid', heroId: 'no_such' }), 404, 'HERO_NOT_FOUND');
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'mid', heroId: h[1], playerId: 'team_lingyun-p1' }), 400, 'VALIDATION_ERROR');
    // 未揭露可改
    r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: h[1] });
    eq(r.status, 200);
    let st = await api.state(code);
    eq(st.games[0].peak.slots.blue.top.heroId, h[1]);
    // 双方 top 已录入，reveal -> 双方 revealed，已揭露 lane 不可改
    r = await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'top' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.slots.blue.top.revealed, true); eq(st.games[0].peak.slots.red.top.revealed, true);
    assert(typeof st.games[0].peak.slots.blue.top.revealedAt === 'number', 'revealedAt');
    eq(st.games[0].peak.revealIndex, 1); eq(st.games[0].peak.currentLane, 'jungle');
    errIs(await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: h[2] }), 409, 'PEAK_ALREADY_REVEALED');
    errIs(await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'top' }), 409, 'PEAK_ALREADY_REVEALED');
    // 未揭露 lane 可改
    r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'jungle', heroId: h[3] });
    eq(r.status, 200);
    // 空 heroId 清除（传入 null）
    r = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'jungle', heroId: null });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.slots.blue.jungle.heroId, null); eq(st.games[0].peak.slots.blue.jungle.playerId, null);
    // 未录入完整时 reveal 下一路 -> PEAK_INCOMPLETE
    const inc = errIs(await api.post('/api/rooms/' + code + '/peak/reveal', {}), 409, 'PEAK_INCOMPLETE');
    eq(inc.details.lane, 'jungle');
    // 非法 lane 400
    errIs(await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'bogus' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('PUT peak/lineup 批量录入、allEntered、逐路 reveal 顺序、完成后 lineup 来源 peak', async () => {
    const code = await setupPeakRoom();
    const b = pool(20, 5), r = pool(40, 5);
    const put = await fillPeak(code, b, r, { blue: { top: { videoUrl: 'https://example.invalid/v1.mp4' } } });
    eq(put.status, 200);
    let st = await api.state(code);
    let peak = st.games[0].peak;
    eq(peak.allEntered, true); eq(peak.revealIndex, 0); eq(peak.allRevealed, false);
    for (let i = 0; i < 5; i++) {
      const lane = LANES[i];
      eq(peak.slots.blue[lane].heroId, b[i]); eq(peak.slots.red[lane].heroId, r[i]);
      eq(peak.slots.blue[lane].playerId, st.teams.blue.players[i].id, 'blue player lane ' + lane);
      eq(peak.slots.red[lane].playerId, st.teams.red.players[i].id, 'red player lane ' + lane);
    }
    eq(peak.slots.blue.top.videoUrl, 'https://example.invalid/v1.mp4');
    // 非法批量：缺路/重复/未知英雄
    errIs(await api.put('/api/rooms/' + code + '/peak/lineup', { blue: { top: { heroId: b[0] } }, red: {} }), 400, 'VALIDATION_ERROR');
    const dupBody = { blue: {}, red: {} };
    LANES.forEach((l, i) => { dupBody.blue[l] = { heroId: b[i] }; dupBody.red[l] = { heroId: r[i] }; });
    dupBody.blue.mid.heroId = b[0];
    errIs(await api.put('/api/rooms/' + code + '/peak/lineup', dupBody), 409, 'HERO_UNAVAILABLE');
    // 逐路 reveal（缺省 lane = 下一个未揭晓）
    const expectedLanes = LANES.slice();
    for (let i = 0; i < 5; i++) {
      const res = await api.post('/api/rooms/' + code + '/peak/reveal', {});
      eq(res.status, 200, 'reveal ' + i);
      st = await api.state(code); peak = st.games[0].peak;
      const lane = expectedLanes[i];
      eq(peak.slots.blue[lane].revealed, true, 'blue ' + lane + ' revealed');
      eq(peak.slots.red[lane].revealed, true, 'red ' + lane + ' revealed');
      eq(peak.revealIndex, i + 1, 'revealIndex');
      if (i < 4) {
        eq(peak.allRevealed, false); eq(peak.currentLane, expectedLanes[i + 1]);
        eq(st.games[0].lineup.revealed, false, 'lineup hidden until all revealed');
        eq(st.games[0].phase, 'pending');
      }
    }
    st = await api.state(code); peak = st.games[0].peak;
    eq(peak.allRevealed, true); eq(peak.revealIndex, 5); eq(peak.currentLane, null);
    assert(typeof peak.completedAt === 'number', 'peak.completedAt');
    eq(st.games[0].phase, 'playing');
    const lu = st.games[0].lineup;
    eq(lu.source, 'peak'); eq(lu.revealed, true);
    for (let i = 0; i < 5; i++) {
      deepEq(lu.teams.blue[LANES[i]], { heroId: b[i], playerId: st.teams.blue.players[i].id }, 'lineup blue ' + LANES[i]);
      deepEq(lu.teams.red[LANES[i]], { heroId: r[i], playerId: st.teams.red.players[i].id }, 'lineup red ' + LANES[i]);
    }
    // 再 reveal -> PEAK_ALREADY_REVEALED；已录入 lane 再 entry -> PEAK_ALREADY_REVEALED / PEAK_LOCKED
    errIs(await api.post('/api/rooms/' + code + '/peak/reveal', {}), 409, 'PEAK_ALREADY_REVEALED');
    const after = await api.post('/api/rooms/' + code + '/peak/entry', { side: 'blue', lane: 'top', heroId: b[1] });
    eq(after.status, 409);
    assert(['PEAK_ALREADY_REVEALED', 'PEAK_LOCKED'].includes(after.json.error.code), 'entry after reveal code=' + after.json.error.code);
    await api.del('/api/rooms/' + code);
  });

  await run.test('巅峰对决：指定 lane 乱序揭晓后 revealed 计数与 revealIndex 一致', async () => {
    const code = await setupPeakRoom();
    const b = pool(55, 5), r = pool(65, 5);
    await fillPeak(code, b, r);
    const res = await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'mid' });
    eq(res.status, 200);
    const st = await api.state(code); const peak = st.games[0].peak;
    let revealedLanes = 0;
    for (const lane of LANES) if (peak.slots.blue[lane].revealed && peak.slots.red[lane].revealed) revealedLanes++;
    eq(revealedLanes, 1, 'one lane revealed');
    // 契约 §5.2：revealIndex = 已揭晓分路数（0..5）；§6：每次 reveal 后 revealIndex++
    eq(peak.revealIndex, 1, 'revealIndex should equal number of revealed lanes');
    eq(peak.currentLane, 'top', 'currentLane = next unrevealed lane');
    await api.del('/api/rooms/' + code);
  });

  await run.test('peak 指定 lane reveal、reset（保留/清空录入）、peak/clock、场景切换约束', async () => {
    const code = await setupPeakRoom();
    const b = pool(50, 5), r = pool(60, 5);
    await fillPeak(code, b, r);
    // 指定 lane 乱序揭晓 mid
    let res = await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'mid' });
    eq(res.status, 200);
    let st = await api.state(code); let peak = st.games[0].peak;
    eq(peak.slots.blue.mid.revealed, true); eq(peak.slots.blue.top.revealed, false);
    await api.post('/api/rooms/' + code + '/peak/reveal-next', {}); // 缺省 -> 下一个未揭晓(顺序中第一个) top
    await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'jungle' });
    await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'adc' });
    await api.post('/api/rooms/' + code + '/peak/reveal', { lane: 'support' });
    st = await api.state(code); peak = st.games[0].peak;
    eq(peak.allRevealed, true, 'all revealed after 5 lanes');
    // reset 保留录入
    const rr = await api.post('/api/rooms/' + code + '/peak/reset', { clearEntries: false });
    eq(rr.status, 200);
    st = await api.state(code); peak = st.games[0].peak;
    eq(peak.revealIndex, 0); eq(peak.allRevealed, false); eq(peak.slots.blue.top.revealed, false); eq(peak.slots.blue.top.revealedAt, null);
    eq(peak.slots.blue.top.heroId, b[0], 'entry key preserved');
    eq(peak.allEntered, true);
    eq(st.games[0].lineup.revealed, false, 'lineup hidden after reset');
    eq(st.games[0].phase, 'pending', 'game.phase back to pending');
    // reset 清空录入
    const rc = await api.post('/api/rooms/' + code + '/peak/reset', { clearEntries: true });
    eq(rc.status, 200);
    st = await api.state(code); peak = st.games[0].peak;
    eq(peak.slots.blue.top.heroId, null); eq(peak.allEntered, false);
    // peak clock
    const setC = await api.post('/api/rooms/' + code + '/peak/clock', { action: 'set', seconds: 20 });
    eq(setC.status, 200);
    const startC = await api.post('/api/rooms/' + code + '/peak/clock', { action: 'start' });
    eq(startC.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.clock.running, true);
    const pauseC = await api.post('/api/rooms/' + code + '/peak/clock', { action: 'pause' });
    eq(pauseC.status, 200);
    st = await api.state(code);
    eq(st.games[0].peak.clock.running, false);
    errIs(await api.post('/api/rooms/' + code + '/peak/clock', { action: 'bogus' }), 400, 'VALIDATION_ERROR');
    // 场景 peak 可切（active）
    eq((await api.put('/api/rooms/' + code + '/scene', { current: 'peak' })).status, 200);
    // 非 active 的 room -> 409 PEAK_NOT_ACTIVE
    const { code: c2 } = await createConfiguredRoom(api, { bo: 3, rules: { peakDuel: false } });
    errIs(await api.put('/api/rooms/' + c2 + '/scene', { current: 'peak' }), 409, 'PEAK_NOT_ACTIVE');
    await api.del('/api/rooms/' + code); await api.del('/api/rooms/' + c2);
  });

  run.group('阵容 Lineup');

  await run.test('BP 完成后 lineup 自动填充；手动阵容、揭晓开关、切回 bp；非法阵内容 400', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const heroes = pool(70, 10);
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await playBp(api, code, heroes);
    let st = await api.state(code);
    eq(st.games[0].lineup.revealed, false, 'hidden before confirm');
    await confirmBothSwaps(api, code);
    st = await api.state(code);
    eq(st.games[0].lineup.source, 'bp'); eq(st.games[0].lineup.revealed, true);
    // 隐藏/显示（手动 POST /lineup {revealed:false}）
    let r = await api.post('/api/rooms/' + code + '/lineup', { revealed: false });
    eq(r.status, 200);
    eq((await api.state(code)).games[0].lineup.revealed, false);
    r = await api.post('/api/rooms/' + code + '/lineup', { revealed: true });
    eq(r.status, 200);
    eq((await api.state(code)).games[0].lineup.revealed, true);
    // 手动阵容
    const manual = {
      blue: { top: { heroId: heroes[4], playerId: 'team_cangming-p1' }, jungle: { heroId: heroes[3], playerId: 'team_cangming-p2' }, mid: { heroId: heroes[2], playerId: 'team_cangming-p3' }, adc: { heroId: heroes[1], playerId: 'team_cangming-p4' }, support: { heroId: heroes[0], playerId: 'team_cangming-p5' } },
      red: { top: { heroId: heroes[9], playerId: 'team_lingyun-p1' }, jungle: { heroId: heroes[8], playerId: 'team_lingyun-p2' }, mid: { heroId: heroes[7], playerId: 'team_lingyun-p3' }, adc: { heroId: heroes[6], playerId: 'team_lingyun-p4' }, support: { heroId: heroes[5], playerId: 'team_lingyun-p5' } },
    };
    r = await api.post('/api/rooms/' + code + '/lineup', { teams: manual, revealed: true });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].lineup.source, 'manual'); eq(st.games[0].lineup.revealed, true);
    deepEq(st.games[0].lineup.teams.blue.top, { heroId: heroes[4], playerId: 'team_cangming-p1' });
    assert(st.games[0].lineup.manual && st.games[0].lineup.manual.blue, 'manual snapshot stored');
    // 非法：同方重复英雄 / 未知英雄 / 非本队选手 / source 组合
    const bad1 = structuredClone(manual); bad1.blue.mid.heroId = heroes[4];
    errIs(await api.post('/api/rooms/' + code + '/lineup', { teams: bad1 }), 400, 'VALIDATION_ERROR');
    const bad2 = structuredClone(manual); bad2.blue.top.heroId = 'nope';
    errIs(await api.post('/api/rooms/' + code + '/lineup', { teams: bad2 }), 400, 'VALIDATION_ERROR');
    const bad3 = structuredClone(manual); bad3.blue.top.playerId = 'team_lingyun-p1';
    errIs(await api.post('/api/rooms/' + code + '/lineup', { teams: bad3 }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/lineup', { source: 'peak', teams: manual }), 400, 'VALIDATION_ERROR');
    // 切回 bp 来源
    r = await api.post('/api/rooms/' + code + '/lineup', { source: 'bp', revealed: true });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].lineup.source, 'bp');
    deepEq(st.games[0].lineup.teams.blue.top, { heroId: heroes[0], playerId: 'team_cangming-p1' }, 'bp source restored');
    // 切 peak 来源（未激活）-> 409
    const pk = await api.post('/api/rooms/' + code + '/lineup', { source: 'peak' });
    eq(pk.status, 409);
    assert(['INVALID_STATE', 'PEAK_NOT_ACTIVE'].includes(pk.json.error.code), 'source peak code=' + pk.json.error.code);
    // 无手动数据切 manual -> 400
    const { code: c2 } = await createConfiguredRoom(api, { bo: 3 });
    errIs(await api.post('/api/rooms/' + c2 + '/lineup', { source: 'manual' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code); await api.del('/api/rooms/' + c2);
  });

  run.group('场景 / 样式 / 场景设置 / 倒计时 / 推送');

  await run.test('场景切换：previous/current/pushCounter、transition 校验、postgame/peak 约束、未知场景 400', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { peakDuel: false } });
    let st = await api.state(code);
    eq(st.scene.current, 'blank'); eq(st.scene.previous, null); eq(st.scene.pushCounter, 0);
    let r = await api.put('/api/rooms/' + code + '/scene', { current: 'bp', transition: 'wipe' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.scene.current, 'bp'); eq(st.scene.previous, 'blank'); eq(st.scene.pushCounter, 1); eq(st.scene.transition, 'wipe');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.scene.current, 'lineup'); eq(st.scene.previous, 'bp'); eq(st.scene.pushCounter, 2); eq(st.scene.transition, 'wipe', 'transition kept');
    // transition 与未知场景校验
    errIs(await api.put('/api/rooms/' + code + '/scene', { current: 'bp', transition: 'zoom' }), 400, 'VALIDATION_ERROR');
    errIs(await api.put('/api/rooms/' + code + '/scene', { current: 'event' }), 400, 'VALIDATION_ERROR');
    errIs(await api.put('/api/rooms/' + code + '/scene', { current: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.put('/api/rooms/' + code + '/scene', {}), 400, 'VALIDATION_ERROR');
    // postgame 不完整 -> 409 POSTGAME_INCOMPLETE (details.missing 存在)
    const pg = await api.put('/api/rooms/' + code + '/scene', { current: 'postgame' });
    const e = errIs(pg, 409, 'POSTGAME_INCOMPLETE');
    assert(e.details && Array.isArray(e.details.missing), 'details.missing array');
    // peak 未激活 -> 409 PEAK_NOT_ACTIVE
    errIs(await api.put('/api/rooms/' + code + '/scene', { current: 'peak' }), 409, 'PEAK_NOT_ACTIVE');
    // 状态未变
    st = await api.state(code);
    eq(st.scene.current, 'lineup');
    // push
    const before = st.scene.pushCounter;
    const pr = await api.post('/api/rooms/' + code + '/push', {});
    eq(pr.status, 200);
    st = await api.state(code);
    eq(st.scene.pushCounter, before + 1); eq(st.scene.current, 'lineup');
    // GET scene
    const gs = await api.get('/api/rooms/' + code + '/scene');
    eq(gs.status, 200); eq(gs.json.current, 'lineup');
    await api.del('/api/rooms/' + code);
  });

  await run.test('PATCH scene/settings：blank/beside/starting 字段合并与校验', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    let r = await api.patch('/api/rooms/' + code + '/scene/settings', {
      beside: { title: '中场休息', subtitle: '稍后回来', message: '下一局即将开始', countdownSec: 90 },
      starting: { eventText: 'ARENA 2026 总决赛', matchText: 'BO7 · 19:00', vsPlayerId: { blue: 'team_cangming-p1', red: 'team_lingyun-p4' } },
      blank: { overlayOpacity: 0.85, showObsBackground: false },
    });
    eq(r.status, 200);
    let st = await api.state(code);
    eq(st.scene.settings.beside.title, '中场休息'); eq(st.scene.settings.beside.countdownSec, 90);
    eq(st.scene.settings.starting.eventText, 'ARENA 2026 总决赛'); deepEq(st.scene.settings.starting.vsPlayerId, { blue: 'team_cangming-p1', red: 'team_lingyun-p4' });
    eq(st.scene.settings.blank.overlayOpacity, 0.85); eq(st.scene.settings.blank.showObsBackground, false);
    // 只更新一个字段，其他保持在
    r = await api.patch('/api/rooms/' + code + '/scene/settings', { beside: { title: '新标题' } });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.scene.settings.beside.title, '新标题'); eq(st.scene.settings.beside.subtitle, '稍后回来');
    // 校验
    errIs(await api.patch('/api/rooms/' + code + '/scene/settings', { bogus: {} }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scene/settings', { blank: { overlayOpacity: 2 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scene/settings', { beside: { title: 123 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scene/settings', { starting: { vsPlayerId: 'x' } }), 400, 'VALIDATION_ERROR');
    st = await api.state(code);
    eq(st.scene.settings.beside.title, '新标题');
    await api.del('/api/rooms/' + code);
  });

  await run.test('全局倒计时：start 走表、到期 expired、pause/resume 冻结、reset/hide、static 模式与参数校验', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    let r = await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 2, title: '比赛暂停', mode: 'countdown' });
    eq(r.status, 200);
    let cd = (await api.state(code)).countdown;
    eq(cd.running, true); eq(cd.visible, true); eq(cd.mode, 'countdown'); eq(cd.title, '比赛暂停'); eq(cd.totalSec, 2);
    assert(cd.deadlineAt > Date.now() - 50, 'deadlineAt future'); assert(cd.remainMs > 0 && cd.remainMs <= 2000, 'remainMs ' + cd.remainMs);
    await waitFor(async () => { const s = await api.state(code); return s.countdown.expired === true; }, 3500, 120, 'countdown expired');
    cd = (await api.state(code)).countdown;
    eq(cd.running, false); eq(cd.expired, true); eq(cd.remainMs, 0);
    // pause/resume
    await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 60 });
    await sleep(150);
    await api.post('/api/rooms/' + code + '/countdown', { action: 'pause' });
    cd = (await api.state(code)).countdown;
    eq(cd.running, false); const rem1 = cd.remainMs;
    await sleep(250);
    cd = (await api.state(code)).countdown;
    eq(cd.remainMs, rem1, 'paused remainMs frozen');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'resume' });
    cd = (await api.state(code)).countdown;
    eq(cd.running, true); assert(cd.deadlineAt > Date.now(), 'deadline resumed');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'reset' });
    cd = (await api.state(code)).countdown;
    eq(cd.running, false); eq(cd.remainMs, 60000); eq(cd.expired, false);
    await api.post('/api/rooms/' + code + '/countdown', { action: 'hide' });
    cd = (await api.state(code)).countdown;
    eq(cd.visible, false); eq(cd.running, false);
    // static
    await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 5, mode: 'static', visible: true });
    cd = (await api.state(code)).countdown;
    eq(cd.mode, 'static'); eq(cd.running, false); eq(cd.remainMs, 5000); eq(cd.visible, true);
    // 校验
    errIs(await api.post('/api/rooms/' + code + '/countdown', { action: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: -1 }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/countdown', { action: 'start', mode: 'bogus' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  run.group('音乐');

  await run.test('音乐默认态、PATCH 配置校验、bgm transport（select/play/pause/stop/next/prev）、voice 瞬时', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3 });
    let m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.trackId, TRACKS.find((t) => t.id === 'bp-tension') ? 'bp-tension' : TRACKS[0].id);
    eq(m.bgm.playing, false); eq(m.bgm.volume, 0.6); eq(m.bgm.loop, true);
    eq(m.swapDoneTrackId, 'pick-confirm');
    eq(m.heroVoice.enabled, true); eq(m.heroVoice.volume, 0.8);
    for (const scene of ['blank', 'beside', 'starting', 'bp', 'peak', 'lineup', 'scoreboard', 'postgame', 'mvp', 'match']) {
      assert(m.sceneMusic[scene] && typeof m.sceneMusic[scene].trackId === 'string', 'sceneMusic ' + scene);
    }
    // PATCH 配置（不改 transport）
    let r = await api.patch('/api/rooms/' + code + '/music', { bgm: { volume: 0.8, loop: false }, sceneMusic: { bp: { trackId: 'peak-duel', volume: 0.7, loop: false } }, swapDoneTrackId: 'victory', heroVoice: { enabled: false, volume: 0.4 } });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.volume, 0.8); eq(m.bgm.loop, false); eq(m.bgm.playing, false, 'config patch does not start transport');
    eq(m.sceneMusic.bp.trackId, 'peak-duel'); eq(m.sceneMusic.bp.volume, 0.7); eq(m.sceneMusic.bp.loop, false);
    eq(m.sceneMusic.blank.trackId, 'intermission', 'other scene music kept');
    eq(m.swapDoneTrackId, 'victory'); eq(m.heroVoice.enabled, false); eq(m.heroVoice.volume, 0.4);
    // 校验
    errIs(await api.patch('/api/rooms/' + code + '/music', { bgm: { volume: 1.5 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/music', { bgm: { loop: 'yes' } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/music', { sceneMusic: { bogus: { trackId: 'victory' } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/music', { sceneMusic: { bp: { trackId: 'no-track' } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/music', { swapDoneTrackId: 'no-track' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/music', { heroVoice: { volume: -0.1 } }), 400, 'VALIDATION_ERROR');
    // select
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select', trackId: 'peak-duel', positionMs: 0 });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.trackId, 'peak-duel'); eq(m.bgm.playing, true); assert(typeof m.bgm.startedAt === 'number', 'startedAt');
    // pause -> positionMs 累积
    await sleep(120);
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'pause' });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.playing, false); eq(m.bgm.startedAt, null); assert(m.bgm.positionMs >= 100, 'positionMs accumulated ' + m.bgm.positionMs);
    const posPaused = m.bgm.positionMs;
    // play -> 从暂停位置继续
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'play' });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.playing, true); eq(m.bgm.positionMs, posPaused, 'play resumes position');
    // stop
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'stop' });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.playing, false); eq(m.bgm.positionMs, 0); eq(m.bgm.trackId, 'peak-duel');
    // next / prev 循环：曲目链仅含内置原创曲目（8 首）
    const chainIds = TRACKS.map((t) => t.id);
    const curIdx = chainIds.indexOf('peak-duel');
    const nextId = chainIds[(curIdx + 1) % chainIds.length];
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'next' });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.trackId, nextId); eq(m.bgm.playing, true);
    r = await api.post('/api/rooms/' + code + '/music/bgm', { action: 'prev' });
    eq(r.status, 200);
    m = (await api.get('/api/rooms/' + code + '/music')).json;
    eq(m.bgm.trackId, 'peak-duel');
    // select 不带 trackId / 未知曲目 / 非法 action
    errIs(await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select', trackId: 'nope' }), 404, 'TRACK_NOT_FOUND');
    errIs(await api.post('/api/rooms/' + code + '/music/bgm', { action: 'rewind' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/music/bgm', { action: 'select', trackId: 'victory', positionMs: -5 }), 400, 'VALIDATION_ERROR');
    // voice：瞬时，不存状态、不增 revision
    const revBefore = (await api.state(code)).revision;
    r = await api.post('/api/rooms/' + code + '/music/voice', { heroId: HERO_IDS[0] });
    eq(r.status, 200);
    eq(r.json.revision, revBefore, 'voice transient should not bump revision');
    eq((await api.state(code)).revision, revBefore);
    const { heroId: _h, voiceUrl: _v, ...rest } = r.json.result || {};
    assert(r.json.result.heroId === HERO_IDS[0], 'voice result heroId');
    errIs(await api.post('/api/rooms/' + code + '/music/voice', { heroId: 'nope' }), 404, 'HERO_NOT_FOUND');
    errIs(await api.post('/api/rooms/' + code + '/music/voice', {}), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

} catch (e) {
  console.error('FATAL in api-flow1:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  const out = run.save('api-flow1.json', { serverLogTail: srv.logs.slice(-1000) });
  await srv.cleanup();
  process.exit(out.failed > 0 ? 1 : 0);
}
