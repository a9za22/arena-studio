// Arena Studio API E2E — flow 2: scoreboard, results/match/games-next/sideSelect, postgame, MVP
import { startServer, makeApi, createConfiguredRoom, makeTeam, DEFAULT_TEAMS, LANES, TestRun, assert, eq, deepEq, errIs, sleep, waitFor } from './lib/harness.mjs';
import { expectedSteps, playBp, confirmBothSwaps } from './lib/flow.mjs';

const srv = await startServer({ tag: 'api-flow2' });
const api = makeApi(srv.base);
const run = new TestRun('API E2E — scoreboard/results/postgame/mvp');
let HERO_IDS = [];
const pool = (off, n) => HERO_IDS.slice(off % HERO_IDS.length).concat(HERO_IDS.slice(0, off % HERO_IDS.length)).slice(0, n);

try {
  HERO_IDS = (await api.get('/api/catalog/heroes')).json.items.map((h) => h.id);

  async function winGame(code, winnerSide, offset, opts = {}) {
    let st = await api.state(code);
    const start = await api.post('/api/rooms/' + code + '/bp/start', {});
    if (start.status !== 200) throw new Error('bp/start failed: ' + start.status + ' ' + start.text.slice(0, 200));
    await playBp(api, code, pool(offset, 10));
    const done = await api.post('/api/rooms/' + code + '/bp/swap/complete', {});
    if (done.status !== 200) throw new Error('swap/complete failed: ' + done.status + ' ' + done.text.slice(0, 200));
    if (opts.noResult) return done;
    return api.post('/api/rooms/' + code + '/games/current/result', { winnerSide });
  }
  async function scoreboardRoom(rules = {}) {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0, ...rules } });
    return code;
  }

  run.group('计分板 Scoreboard');

  await run.test('默认 ScoreboardState 结构与 PATCH visible/mode/transform/paused；非法值 400 且不变状态', async () => {
    const code = await scoreboardRoom();
    const st = await api.state(code);
    const g = st.games[0];
    const sb = g.scoreboard;
    eq(sb.visible, false); eq(sb.mode, 'data'); eq(sb.paused, false);
    deepEq(sb.transform, { x: 0, y: 0, scale: 1 });
    deepEq(sb.clock, { running: false, baseSec: 0, startedAt: null });
    eq(sb.durationSec, 0);
    eq(sb.banner.visible, false); eq(sb.banner.lane, null); eq(sb.banner.title, '对位数据');
    assert(Array.isArray(sb.killFeed) && sb.killFeed.length === 0, 'killFeed []');
    assert(Array.isArray(sb.effects) && sb.effects.length === 0, 'effects []');
    for (const side of ['blue', 'red']) {
      const ts = sb.teams[side];
      eq(ts.kills, 0); eq(ts.gold, 0); eq(ts.towers, 0);
      deepEq(ts.dragons, { tyrant: 0, overlord: 0, shadowTyrant: 0, shadowOverlord: 0, stormDragon: 0 });
      eq(ts.players.length, 5);
      deepEq(ts.players.map((p) => p.playerId), st.teams[side].players.map((p) => p.id), 'players order ' + side);
      deepEq(ts.players.map((p) => p.lane), LANES, 'players lanes ' + side);
      for (const p of ts.players) { eq(p.kills, 0); eq(p.heroId, null); }
    }
    // GET endpoint 顶层
    const gsb = await api.get('/api/rooms/' + code + '/scoreboard');
    eq(gsb.status, 200); eq(gsb.json.mode, 'data');
    // PATCH
    let r = await api.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: 'hollow', paused: true, transform: { x: 120, y: -40, scale: 0.8 } });
    eq(r.status, 200);
    let st2 = await api.state(code); let sb2 = st2.games[0].scoreboard;
    eq(sb2.visible, true); eq(sb2.mode, 'hollow'); eq(sb2.paused, true);
    deepEq(sb2.transform, { x: 120, y: -40, scale: 0.8 });
    // 局部 transform
    await api.patch('/api/rooms/' + code + '/scoreboard', { transform: { scale: 1.2 } });
    sb2 = (await api.state(code)).games[0].scoreboard;
    deepEq(sb2.transform, { x: 120, y: -40, scale: 1.2 }, 'transform merged');
    const rev = (await api.state(code)).revision;
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { mode: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { visible: 'yes' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { transform: { scale: 0 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { bogus: 1 }), 400, 'VALIDATION_ERROR');
    const st3 = await api.state(code);
    eq(st3.revision, rev, 'failed patches do not bump revision');
    eq(st3.games[0].scoreboard.mode, 'hollow');
    await api.del('/api/rooms/' + code);
  });

  await run.test('teams 深合并：players 按 playerId 合并、dragons 深合并、其他整体替换；错误不污染状态', async () => {
    const code = await scoreboardRoom();
    let st = await api.state(code);
    const p0 = st.teams.blue.players[0].id, p1 = st.teams.blue.players[1].id, r0 = st.teams.red.players[0].id;
    const r = await api.patch('/api/rooms/' + code + '/scoreboard', {
      teams: {
        blue: { kills: 8, gold: 38200, towers: 4, dragons: { tyrant: 2, shadowTyrant: 1 }, players: [{ playerId: p0, heroId: HERO_IDS[0], kills: 3, deaths: 1, assists: 5, gold: 8200, damageDealt: 22000, damageTaken: 16000, damageShare: 26.5, participation: 70, level: 12, spell: 'flash' }] },
        red: { kills: 5, gold: 35000, players: [{ playerId: r0, kills: 2 }] },
      },
    });
    eq(r.status, 200);
    let sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.teams.blue.kills, 8); eq(sb.teams.blue.gold, 38200); eq(sb.teams.blue.towers, 4);
    deepEq(sb.teams.blue.dragons, { tyrant: 2, overlord: 0, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 }, 'dragons merged');
    const bp0 = sb.teams.blue.players[0];
    eq(bp0.playerId, p0); eq(bp0.heroId, HERO_IDS[0]); eq(bp0.kills, 3); eq(bp0.deaths, 1); eq(bp0.assists, 5); eq(bp0.gold, 8200);
    eq(bp0.damageDealt, 22000); eq(bp0.damageShare, 26.5); eq(bp0.participation, 70); eq(bp0.level, 12); eq(bp0.spell, 'flash');
    assert(bp0.items !== undefined, 'items field kept/initialized');
    eq(sb.teams.blue.players.length, 5, 'players count unchanged');
    eq(sb.teams.blue.players[1].playerId, p1); eq(sb.teams.blue.players[1].kills, 0, 'other player untouched');
    // 第二次只更新 kills，保留其他字段
    await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { players: [{ playerId: p0, kills: 10 }] } } });
    sb = (await api.state(code)).games[0].scoreboard;
    const bp0b = sb.teams.blue.players.find((p) => p.playerId === p0);
    eq(bp0b.kills, 10); eq(bp0b.heroId, HERO_IDS[0], 'merge keeps hero'); eq(bp0b.gold, 8200, 'merge keeps gold');
    eq(sb.teams.red.players.find((p) => p.playerId === r0).kills, 2);
    // 错误：负数 / 未知资源 / 6 人上限（已有 5 人时新 id 追加会超限）/ 未知英雄
    const rev = (await api.state(code)).revision;
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { kills: -1 } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { dragons: { dragonX: 1 } } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { players: [{ playerId: 'unknown-p', kills: 1 }] } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { players: [{ playerId: p0, heroId: 'nope' }] } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard', { teams: { blue: { players: [{ playerId: p1, kills: -2 }] } } }), 400, 'VALIDATION_ERROR');
    const after = await api.state(code);
    eq(after.revision, rev, 'failed team patch no revision bump');
    eq(after.games[0].scoreboard.teams.blue.kills, 8, 'failed patch did not partially mutate');
    await api.del('/api/rooms/' + code);
  });

  await run.test('scoreboard/player 单选手更新、404、校验；banner PATCH 与校验', async () => {
    const code = await scoreboardRoom();
    const st = await api.state(code);
    const p0 = st.teams.blue.players[0].id;
    let r = await api.patch('/api/rooms/' + code + '/scoreboard/player', { side: 'blue', playerId: p0, patch: { kills: 4, deaths: 2, assists: 6, gold: 9000, heroId: HERO_IDS[5] } });
    eq(r.status, 200);
    eq(r.json.result.player.kills, 4); eq(r.json.result.player.heroId, HERO_IDS[5]);
    let sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.teams.blue.players[0].kills, 4); eq(sb.teams.blue.players[0].deaths, 2);
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/player', { side: 'blue', playerId: 'nope', patch: { kills: 1 } }), 404, 'NOT_FOUND');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/player', { side: 'blue', playerId: p0, patch: { kills: -1 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/player', { side: 'green', playerId: p0, patch: { kills: 1 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/player', { side: 'blue', playerId: p0, patch: { playerId: 'x' } }), 400, 'VALIDATION_ERROR');
    sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.teams.blue.players[0].kills, 4, 'failed player patch no mutation');
    // banner
    r = await api.patch('/api/rooms/' + code + '/scoreboard/banner', { visible: true, lane: 'mid', title: '对位数据 · 中路', stats: [{ key: 'gold', label: '总经济', blue: 8000, red: 7500, format: 'k' }] });
    eq(r.status, 200);
    sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.banner.visible, true); eq(sb.banner.lane, 'mid'); eq(sb.banner.title, '对位数据 · 中路');
    eq(sb.banner.stats.length, 1); eq(sb.banner.stats[0].key, 'gold'); eq(sb.banner.stats[0].blue, 8000);
    await api.patch('/api/rooms/' + code + '/scoreboard/banner', { stats: [] });
    sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.banner.stats.length, 0, 'stats replaced');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/banner', { lane: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/banner', { stats: [{ key: 'gold', label: 'x', blue: 'a', red: 1 }] }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/scoreboard/banner', { visible: 'yes' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('scoreboard/clock：start 走表 durationSec 派生（GET state 应返回最新）、pause 冻结、resume、reset、set', async () => {
    const code = await scoreboardRoom();
    let r = await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'start' });
    eq(r.status, 200);
    let g = (await api.state(code)).games[0];
    eq(g.scoreboard.clock.running, true); assert(typeof g.scoreboard.clock.startedAt === 'number', 'startedAt');
    await sleep(1250);
    // 契约：durationSec 为派生整数秒（运行中 = baseSec + floor((now-startedAt)/1000)），读取 state/scoreboard 应反映
    g = (await api.state(code)).games[0];
    assert(g.scoreboard.durationSec >= 1, '契约偏差：运行中的 durationSec 在 GET /state 中未派生更新（得到 ' + g.scoreboard.durationSec + '）');
    const gsb = await api.get('/api/rooms/' + code + '/scoreboard');
    assert(gsb.json.durationSec >= 1, 'GET /scoreboard durationSec should advance, got ' + gsb.json.durationSec);
    // pause 冻结
    await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'pause' });
    g = (await api.state(code)).games[0];
    eq(g.scoreboard.clock.running, false); eq(g.scoreboard.clock.startedAt, null); eq(g.scoreboard.paused, true);
    const d1 = g.scoreboard.durationSec; assert(d1 >= 1, 'frozen duration ' + d1);
    await sleep(300);
    g = (await api.state(code)).games[0];
    eq(g.scoreboard.durationSec, d1, 'duration frozen while paused');
    // resume
    await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'resume' });
    g = (await api.state(code)).games[0];
    eq(g.scoreboard.clock.running, true); eq(g.scoreboard.paused, false);
    // reset
    r = await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'reset' });
    eq(r.status, 200);
    g = (await api.state(code)).games[0];
    eq(g.scoreboard.clock.running, false); eq(g.scoreboard.clock.baseSec, 0); eq(g.scoreboard.durationSec, 0);
    // set
    r = await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'set', seconds: 120 });
    eq(r.status, 200);
    g = (await api.state(code)).games[0];
    eq(g.scoreboard.clock.baseSec, 120); eq(g.scoreboard.durationSec, 120);
    eq(g.scoreboard.clock.running, false, 'set on stopped clock stays stopped');
    // set 运行中：按实现保持运行（契约措辞"设置 baseSec 并重置"存在歧义）；验证 baseSec/时长
    await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'start' });
    await sleep(120);
    r = await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'set', seconds: 60 });
    eq(r.status, 200);
    eq(r.json.result.clock.baseSec, 60);
    g = (await api.state(code)).games[0];
    assert(g.scoreboard.durationSec >= 60 && g.scoreboard.durationSec <= 61, 'duration near 60 got ' + g.scoreboard.durationSec);
    // 校验
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'set' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'set', seconds: -1 }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('击杀提示：incrementKills、自动补全名称、TTL 到期清除与 revision/patch；DELETE 幂等；特效到期', async () => {
    const code = await scoreboardRoom();
    let st = await api.state(code);
    const bJ = st.teams.blue.players[1].id, rM = st.teams.red.players[2].id;
    let r = await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', killer: { playerId: bJ, heroId: HERO_IDS[1] }, victim: { playerId: rM, heroId: HERO_IDS[2] }, ttlMs: 6000 });
    eq(r.status, 200);
    const item = r.json.result.item;
    assert(item.id && item.id.startsWith('kill'), 'kill id');
    eq(item.side, 'blue'); eq(item.killer.playerId, bJ); eq(item.killer.playerName, st.teams.blue.players[1].name); eq(item.killer.heroName, (await api.get('/api/catalog/heroes/' + HERO_IDS[1])).json.name);
    eq(item.killer.teamName, '沧溟战队'); eq(item.victim.playerName, '林逸风'); eq(item.victim.teamName, '凌云战队');
    eq(item.expireAt - item.at, 6000);
    assert(typeof item.text === 'string' && item.text.includes('击杀了'), 'auto text: ' + item.text);
    deepEq(r.json.result.teams, { blue: { kills: 1 }, red: { kills: 0 } }, 'kills incremented');
    let sb = (await api.state(code)).games[0].scoreboard;
    eq(sb.teams.blue.kills, 1); eq(sb.killFeed.length, 1);
    // incrementKills=false 且自定义 text
    r = await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'red', text: '自定义击杀文本', incrementKills: false, ttlMs: 50000 });
    eq(r.status, 200);
    eq(r.json.result.item.text, '自定义击杀文本');
    eq(r.json.result.teams.blue.kills, 1); eq(r.json.result.teams.red.kills, 0);
    // 校验
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'green' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', ttlMs: 500 }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', ttlMs: 999999 }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'blue', killer: { heroId: 'nope' } }), 404, 'HERO_NOT_FOUND');
    // DELETE
    const id2 = r.json.result.item.id;
    r = await api.del('/api/rooms/' + code + '/scoreboard/kill/' + id2);
    eq(r.status, 200); eq(r.json.result.removed, true);
    const revAfterDel = (await api.state(code)).revision;
    r = await api.del('/api/rooms/' + code + '/scoreboard/kill/' + id2);
    eq(r.status, 200); eq(r.json.result.removed, false);
    eq((await api.state(code)).revision, revAfterDel, 'idempotent delete does not bump revision');
    // TTL 到期（1s）
    r = await api.post('/api/rooms/' + code + '/scoreboard/kill', { side: 'red', killer: { playerId: rM }, ttlMs: 1000, incrementKills: false });
    eq(r.status, 200);
    const expId = r.json.result.item.id;
    const revBeforeExp = (await api.state(code)).revision;
    await waitFor(async () => { const s = await api.state(code); return !s.games[0].scoreboard.killFeed.some((k) => k.id === expId); }, 3500, 120, 'kill expired');
    const stExp = await api.state(code);
    assert(stExp.revision > revBeforeExp, 'kill expiry bumps revision');
    // effect：默认 vs 自定义时长 + 到期清除
    r = await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'dragon', side: 'blue', text: '暴君已击杀', durationMs: 900 });
    eq(r.status, 200);
    const fx = r.json.result.effect;
    eq(fx.type, 'dragon'); eq(fx.side, 'blue'); eq(fx.text, '暴君已击杀'); eq(fx.durationMs, 900);
    sb = (await api.state(code)).games[0].scoreboard;
    assert(sb.effects.some((e) => e.id === fx.id), 'effect added');
    await waitFor(async () => { const s = await api.state(code); return !s.games[0].scoreboard.effects.some((e) => e.id === fx.id); }, 3500, 120, 'effect expired');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', durationMs: 10 }), 400, 'VALIDATION_ERROR');
    // 默认 effect 时长 4000
    r = await api.post('/api/rooms/' + code + '/scoreboard/effect', { type: 'custom', text: 'x' });
    eq(r.status, 200); eq(r.json.result.effect.durationMs, 4000);
    await api.del('/api/rooms/' + code);
  });

  run.group('本局胜负 / 大比分 / 整场 / 加赛 / 选边');

  await run.test('结果记录/改判/撤销：大比分、phase、match 状态联动；重复记录 409', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    await winGame(code, 'blue', 0, { noResult: true });
    let st = await api.state(code);
    eq(st.games[0].phase, 'playing'); eq(st.games[0].result.winnerSide, null);
    let r = await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].phase, 'finished'); assert(typeof st.games[0].finishedAt === 'number', 'finishedAt');
    deepEq(st.games[0].result.winnerSide, 'blue'); eq(st.games[0].result.winnerTeamId, 'team_cangming'); assert(st.games[0].result.recordedAt > 0, 'recordedAt');
    deepEq(st.match.scoreBySide, { blue: 1, red: 0 }); eq(st.match.score['team_cangming'], 1); eq(st.match.state, 'ongoing');
    eq((await api.get('/api/rooms/' + code)).json.games[0].phase, 'finished');
    // 重复记录
    errIs(await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'red' }), 409, 'RESULT_ALREADY_RECORDED');
    // 改判为 red
    r = await api.patch('/api/rooms/' + code + '/games/current/result', { winnerSide: 'red', note: '改判' });
    eq(r.status, 200);
    st = await api.state(code);
    deepEq(st.match.scoreBySide, { blue: 0, red: 1 }); eq(st.match.score['team_lingyun'], 1); eq(st.match.score['team_cangming'], 0);
    eq(st.games[0].result.winnerSide, 'red'); eq(st.games[0].result.winnerTeamId, 'team_lingyun'); eq(st.games[0].result.note, '改判');
    // 仅改 note
    r = await api.patch('/api/rooms/' + code + '/games/current/result', { note: '备注2' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].result.note, '备注2'); deepEq(st.match.scoreBySide, { blue: 0, red: 1 });
    // 撤销
    r = await api.del('/api/rooms/' + code + '/games/current/result');
    eq(r.status, 200);
    st = await api.state(code);
    deepEq(st.match.scoreBySide, { blue: 0, red: 0 });
    eq(st.games[0].phase, 'playing', 'phase back to playing after bp done');
    eq(st.games[0].result.winnerSide, null); eq(st.games[0].finishedAt, null);
    eq(st.match.state, 'ongoing');
    errIs(await api.del('/api/rooms/' + code + '/games/current/result'), 409, 'INVALID_STATE');
    errIs(await api.patch('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' }), 409, 'INVALID_STATE');
    errIs(await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'green' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('BO3 结束与加赛：match.finish 手动结束（平分 400、领先方默认）、seriesMvp', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    // 平分时 match/finish -> 400 VALIDATION_ERROR
    errIs(await api.post('/api/rooms/' + code + '/match/finish', {}), 400, 'VALIDATION_ERROR');
    await winGame(code, 'blue', 0);
    let r = await api.post('/api/rooms/' + code + '/match/finish', {});
    eq(r.status, 200);
    let st = await api.state(code);
    eq(st.match.state, 'finished'); eq(st.match.winnerSide, 'blue'); eq(st.match.winnerTeamId, 'team_cangming'); assert(typeof st.match.finishedAt === 'number', 'finishedAt');
    // 重开 ongoing 后设置 seriesMvp
    await api.patch('/api/rooms/' + code + '/match', { state: 'ongoing' });
    r = await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'team_cangming-p2', heroId: HERO_IDS[3], title: '', stats: { kills: 5, deaths: 1, assists: 8 } } });
    eq(r.status, 200);
    st = await api.state(code);
    assert(st.match.seriesMvp && st.match.seriesMvp.playerId === 'team_cangming-p2', 'seriesMvp saved');
    eq(st.match.seriesMvp.title, '全场最佳'); eq(st.match.seriesMvp.heroId, HERO_IDS[3]);
    eq(st.match.seriesMvp.stats.kills, 5); eq(st.match.seriesMvp.stats.deaths, 1); eq(st.match.seriesMvp.stats.assists, 8);
    assert(typeof st.match.seriesMvp.stats.kda === 'number', 'seriesMvp kda computed');
    // 非法 playerId/heroId/stats
    errIs(await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'nope' } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'team_cangming-p2', heroId: 'nope' } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'team_cangming-p2', stats: { kills: -1 } } }), 400, 'VALIDATION_ERROR');
    // 手动结束可指定 winnerSide 并覆盖 seriesMvp
    r = await api.post('/api/rooms/' + code + '/match/finish', { winnerSide: 'red', seriesMvp: { playerId: 'team_lingyun-p1' } });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.match.winnerSide, 'red'); eq(st.match.winnerTeamId, 'team_lingyun'); eq(st.match.seriesMvp.playerId, 'team_lingyun-p1');
    errIs(await api.post('/api/rooms/' + code + '/match/finish', { winnerSide: 'green' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('PATCH /match：score 按当前 side 映射、state ongoing 清 winner、bo 同步 winsNeeded、bo 过小 400 且不得污染状态', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 7, rules: { banCount: 0 } });
    let st = await api.state(code);
    eq(st.match.winsNeeded, 4);
    let r = await api.patch('/api/rooms/' + code + '/match', { score: { blue: 2, red: 1 } });
    eq(r.status, 200);
    st = await api.state(code);
    deepEq(st.match.scoreBySide, { blue: 2, red: 1 });
    eq(st.match.score['team_cangming'], 2); eq(st.match.score['team_lingyun'], 1);
    // bo -> 5 (winsNeeded 3 >= max 2)
    r = await api.patch('/api/rooms/' + code + '/match', { bo: 5 });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.match.bo, 5); eq(st.bo, 5); eq(st.match.winsNeeded, 3);
    // bo 过小（BO3 winsNeeded2 < 当前最高 2? 需用 1:2? 当前 2:1 max=2，BO1 winsNeeded=1 < 2） -> 400 且不得修改 score
    const before = await api.state(code);
    r = await api.patch('/api/rooms/' + code + '/match', { score: { blue: 5 }, bo: 3 });
    errIs(r, 400, 'VALIDATION_ERROR');
    const after = await api.state(code);
    // 契约 §1.1：失败不产生任何状态变更
    eq(after.revision, before.revision, 'failed patch no revision bump');
    deepEq(after.match.score, before.match.score, '契约偏差：失败的 PATCH /match 污染了 match.score');
    eq(after.match.bo, before.match.bo);
    // state finished + 平分但未指定 winner -> 400 且不污染
    await api.del('/api/rooms/' + code);
  });

  await run.test('firstSide=red 首局：game.blueTeamId/redTeamId 与 room.teams 及 scoreBySide 归属一致', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'alternate', firstSide: 'red' } });
    const st = await api.state(code);
    // 首局红方执蓝：g0.blueTeamId 应为 teams.red.id；则 game 的 side 映射必须与 room.teams 一致
    eq(st.games[0].blueTeamId, 'team_lingyun');
    eq(st.teams.blue.id, 'team_lingyun', '房间当前蓝方队伍应与首局 blueTeamId 一致（否则 lineup/选边/scoreBySide 错位）');
    await winGame(code, 'blue', 0);
    const after = await api.state(code);
    eq(after.games[0].result.winnerTeamId, 'team_lingyun');
    // 记录"蓝方获胜"后，大比分显示应按当前 side：蓝方（team_lingyun）1:0
    eq(after.match.scoreBySide.blue, 1, 'blue win should show scoreBySide.blue=1');
    eq(after.match.scoreBySide.red, 0);
    await api.del('/api/rooms/' + code);
  });

  await run.test('GET 子资源 gameIndex 查询参数校验（≠ currentGameIndex 应 409 INVALID_STATE）', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0 } });
    await winGame(code, 'blue', 0);
    await api.post('/api/rooms/' + code + '/games/next', {});
    // 当前 currentGameIndex=1；显式传 gameIndex=0 必须 409
    for (const sub of ['bp', 'peak', 'scoreboard', 'postgame', 'mvp']) {
      const r = await api.get('/api/rooms/' + code + '/' + sub + '?gameIndex=0');
      errIs(r, 409, 'INVALID_STATE', 'GET /' + sub + '?gameIndex=0');
    }
    const ok = await api.get('/api/rooms/' + code + '/bp?gameIndex=1');
    eq(ok.status, 200);
    await api.del('/api/rooms/' + code);
  });

  await run.test('games/next：GAME_NOT_FINISHED、swapSides 强制、scene 回 blank、新局重置、gameIndex 校验', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'alternate', firstSide: 'blue' } });
    // 当前局未记录结果 -> GAME_NOT_FINISHED
    errIs(await api.post('/api/rooms/' + code + '/games/next', {}), 409, 'GAME_NOT_FINISHED');
    await winGame(code, 'blue', 0);
    // 切场景 lineup 后 next
    await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' });
    let st = await api.state(code);
    const pc = st.scene.pushCounter;
    const nx = await api.post('/api/rooms/' + code + '/games/next', { swapSides: false, note: '第二局' });
    eq(nx.status, 200);
    st = await api.state(code);
    eq(st.games.length, 2); eq(st.currentGameIndex, 1); eq(st.games[1].number, 2);
    eq(st.teams.blue.id, 'team_cangming', 'swapSides=false no swap');
    eq(st.games[1].blueTeamId, 'team_cangming'); eq(st.games[1].note, '第二局');
    eq(st.games[1].phase, 'pending'); eq(st.games[1].bp.phase, 'idle'); eq(st.games[1].bp.stepIndex, 0);
    eq(st.games[1].lineup.revealed, false); eq(st.games[1].lineup.source, 'bp');
    eq(st.games[1].scoreboard.durationSec, 0); eq(st.games[1].scoreboard.visible, false);
    assert(st.games[1].postgame.validation.canBroadcast === false, 'new game postgame invalid');
    eq(st.scene.current, 'blank'); eq(st.scene.previous, 'lineup'); eq(st.scene.pushCounter, pc + 1);
    // 旧局保留
    eq(st.games[0].result.winnerSide, 'blue'); eq(st.games[0].phase, 'finished');
    // gameIndex 必须等于 currentGameIndex，否则 409 INVALID_STATE
    errIs(await api.post('/api/rooms/' + code + '/bp/start', { gameIndex: 0 }), 409, 'INVALID_STATE');
    eq((await api.post('/api/rooms/' + code + '/bp/start', { gameIndex: 1 })).status, 200);
    // PATCH /games/:index
    let pg = await api.patch('/api/rooms/' + code + '/games/1', { isTiebreaker: true, note: '加赛备注' });
    eq(pg.status, 200);
    st = await api.state(code);
    eq(st.games[1].isTiebreaker, true); eq(st.games[1].note, '加赛备注');
    errIs(await api.patch('/api/rooms/' + code + '/games/99', { note: 'x' }), 404, 'GAME_NOT_FOUND');
    errIs(await api.patch('/api/rooms/' + code + '/games/0', { bogus: 1 }), 400, 'VALIDATION_ERROR');
    // 校验 games/next 参数
    errIs(await api.post('/api/rooms/' + code + '/games/next', { swapSides: 'yes' }), 400, 'VALIDATION_ERROR');
    await api.del('/api/rooms/' + code);
  });

  await run.test('选边规则：alternate / loser（loserChoice）/ random（确定性种子）/ host / firstSide', async () => {
    // alternate（firstSide=blue）
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'alternate', firstSide: 'blue' } });
      const st = await api.state(code);
      eq(st.games[0].blueTeamId, 'team_cangming'); eq(st.teams.blue.id, 'team_cangming');
      await winGame(code, 'blue', 0);
      await api.post('/api/rooms/' + code + '/games/next', {});
      const st2 = await api.state(code);
      eq(st2.teams.blue.id, 'team_lingyun', 'alternate swaps after game 1');
      eq(st2.games[1].blueTeamId, 'team_lingyun');
      await api.del('/api/rooms/' + code);
    }
    // loser 规则：蓝胜（wolves 当前蓝），败方为 red(team_lingyun)；loserChoice='blue' -> 败方下局执蓝 -> 换边
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'loser', firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      let r = await api.post('/api/rooms/' + code + '/games/next', { loserChoice: 'blue' });
      eq(r.status, 200);
      let st = await api.state(code);
      eq(st.teams.blue.id, 'team_lingyun', '败方选蓝 -> 败方(AG)成为新蓝方');
      eq(st.games[1].blueTeamId, 'team_lingyun'); eq(st.games[1].redTeamId, 'team_cangming');
      await api.del('/api/rooms/' + code);
    }
    // loserChoice='red'（败方选择保持红）-> 不换
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'loser', firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      await api.post('/api/rooms/' + code + '/games/next', { loserChoice: 'red' });
      const st = await api.state(code);
      eq(st.teams.blue.id, 'team_cangming', '败方选红 -> 不换边');
      await api.del('/api/rooms/' + code);
    }
    // loser 不给 loserChoice -> 保持（不换）
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'loser', firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      await api.post('/api/rooms/' + code + '/games/next', {});
      const st = await api.state(code);
      eq(st.teams.blue.id, 'team_cangming', '缺省 loserChoice 保持不换');
      await api.del('/api/rooms/' + code);
    }
    // random：固定 seed 两个房间结果一致；且完成后其他局 random 可复现
    async function randomSwapOutcome(seed) {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'random', randomSeed: seed, firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      const r = await api.post('/api/rooms/' + code + '/games/next', {});
      if (r.status !== 200) throw new Error('next failed ' + r.status + ' ' + r.text.slice(0, 200));
      const st = await api.state(code);
      const swapped = st.teams.blue.id === 'team_lingyun';
      await api.del('/api/rooms/' + code);
      return swapped;
    }
    const a1 = await randomSwapOutcome(123456);
    const a2 = await randomSwapOutcome(123456);
    eq(a1, a2, 'random seed 确定性');
    // seed 为 null 时首次 next 自动落 seed
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'random', randomSeed: null, firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      await api.post('/api/rooms/' + code + '/games/next', {});
      const st = await api.state(code);
      assert(Number.isInteger(st.rules.randomSeed), 'randomSeed persisted: ' + st.rules.randomSeed);
      await api.del('/api/rooms/' + code);
    }
    // host：默认不换；swapSides=true 强制换
    {
      const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0, sideSelect: 'host', firstSide: 'blue' } });
      await winGame(code, 'blue', 0);
      await api.post('/api/rooms/' + code + '/games/next', {});
      let st = await api.state(code);
      eq(st.teams.blue.id, 'team_cangming', 'host default no swap');
      await winGame(code, 'blue', 20);
      await api.post('/api/rooms/' + code + '/games/next', { swapSides: true });
      st = await api.state(code);
      eq(st.teams.blue.id, 'team_lingyun', 'host swapSides=true forces swap');
      await api.del('/api/rooms/' + code);
    }
  });

  run.group('赛后三页 Postgame');

  await run.test('初始 postgame validation 应列出缺失项（契约 §5.5/§9.1）', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const pg = (await api.get('/api/rooms/' + code + '/postgame')).json;
    eq(pg.validation.canBroadcast, false);
    assert(Array.isArray(pg.validation.missing), 'missing array');
    // 契约：missing 逐项列出缺失字段（10 名选手 + 双方资源）
    assert(pg.validation.missing.length >= 12, '契约偏差：初始 PostgameState validation.missing 为空数组（应列出 10 名选手与双方资源缺失项），实际 length=' + pg.validation.missing.length);
    assert(pg.validation.errors.length > 0, 'errors should describe missing data');
    await api.del('/api/rooms/' + code);
  });

  await run.test('PATCH players 按 playerId 合并、PUT 整行替换、两条路径填满后 validation 完整；0 合法；heroId 可由 lineup 带入', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 3, rules: { banCount: 0 } });
    const heroes = pool(0, 10);
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await playBp(api, code, heroes);
    await confirmBothSwaps(api, code);
    let st = await api.state(code);
    const pg0 = st.games[0].postgame;
    eq(pg0.tab, 'players'); eq(pg0.source, null); eq(pg0.ready, false); eq(pg0.validation.canBroadcast, false);
    for (const side of ['blue', 'red']) {
      eq(pg0.teams[side].players.length, 5);
      deepEq(pg0.teams[side].players.map((p) => p.playerId), st.teams[side].players.map((p) => p.id), 'pg rows ' + side);
      for (const row of pg0.teams[side].players) {
        for (const f of ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation']) eq(row[f], null, 'initial null ' + f);
        // BP 完成后 syncGameFromLineup 会把 lineup 英雄带入 postgame 行（契约：heroId 可由 lineup 带入）
        assert(row.heroId === null || typeof row.heroId === 'string', 'heroId null or filled');
      }
    }
    // PATCH 部分更新 blue p0（kills=0 合法）
    const bp0 = st.teams.blue.players[0].id;
    let r = await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { players: [{ playerId: bp0, kills: 0, deaths: 0, assists: 0 }] } } });
    eq(r.status, 200);
    let pg = (await api.state(code)).games[0].postgame;
    let row0 = pg.teams.blue.players.find((p) => p.playerId === bp0);
    eq(row0.kills, 0); eq(row0.deaths, 0); eq(row0.assists, 0); eq(row0.gold, null);
    eq(pg.validation.canBroadcast, false);
    assert(pg.validation.missing.some((m) => m.page === 'players' && m.side === 'blue' && m.playerId === bp0 && m.fields.includes('gold') && !m.fields.includes('kills')), 'missing lists gold not kills(0 valid): ' + JSON.stringify(pg.validation.missing.find((m) => m.playerId === bp0)));
    // 非法 playerId / 负数 / 未知字段
    const rev = (await api.state(code)).revision;
    errIs(await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { players: [{ playerId: 'unknown-x', kills: 1 }] } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { players: [{ playerId: bp0, gold: -1 }] } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { players: [{ playerId: bp0, bogus: 1 }] } } }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/postgame', { tab: 'bogus' }), 400, 'VALIDATION_ERROR');
    errIs(await api.patch('/api/rooms/' + code + '/postgame', { source: 'auto' }), 400, 'VALIDATION_ERROR');
    eq((await api.state(code)).revision, rev, 'failed postgame patches no revision bump');
    // 用 PATCH 填满双方所有选手字段（不传 heroId，依赖 lineup 带入）
    const teams = { blue: { players: [] }, red: { players: [] } };
    for (const side of ['blue', 'red']) {
      st.teams[side].players.forEach((p, i) => {
        teams[side].players.push({ playerId: p.id, kills: i, deaths: i === 0 ? 0 : 1, assists: i + 1, gold: 6000 + i * 500, damageDealt: 15000 + i * 100, damageTaken: 12000 + i * 100, damageShare: 20 + i, participation: 50 + i });
      });
    }
    r = await api.patch('/api/rooms/' + code + '/postgame', { teams });
    eq(r.status, 200);
    pg = (await api.state(code)).games[0].postgame;
    eq(pg.validation.readyPages.players, true, 'players ready with heroId from lineup');
    eq(pg.validation.readyPages.resources, false);
    eq(pg.validation.readyPages.matchup, true, 'matchup derived from players');
    eq(pg.validation.canBroadcast, false);
    assert(pg.validation.missing.every((m) => m.page === 'resources'), 'only resources missing');
    // 资源还缺：scene postgame -> 409 POSTGAME_INCOMPLETE
    const sp = await api.put('/api/rooms/' + code + '/scene', { current: 'postgame' });
    const e = errIs(sp, 409, 'POSTGAME_INCOMPLETE');
    assert(e.details.missing.length > 0 && e.details.missing.every((m) => m.page === 'resources'), 'details.missing resources');
    // PUT 行接口：红方 p0 整行替换（给全字段），未给字段 -> null
    const rp0 = st.teams.red.players[0].id;
    const put1 = await api.put('/api/rooms/' + code + '/postgame/team/red/player/' + rp0, { kills: 9 });
    eq(put1.status, 200);
    pg = (await api.state(code)).games[0].postgame;
    let rr = pg.teams.red.players.find((p) => p.playerId === rp0);
    eq(rr.kills, 9); eq(rr.deaths, null); eq(rr.gold, null); eq(rr.heroId, null, 'PUT replaces whole row, unspecified -> null');
    assert(pg.validation.missing.some((m) => m.side === 'red' && m.playerId === rp0 && m.fields.includes('gold') && m.fields.includes('deaths')), 'numeric fields missing after PUT null: ' + JSON.stringify(pg.validation.missing.find((m) => m.playerId === rp0)));
    // 恢复该行完整数据
    const fix = await api.put('/api/rooms/' + code + '/postgame/team/red/player/' + rp0, { heroId: heroes[5], kills: 9, deaths: 1, assists: 2, gold: 7000, damageDealt: 17000, damageTaken: 13000, damageShare: 25, participation: 60 });
    eq(fix.status, 200);
    pg = (await api.state(code)).games[0].postgame;
    eq(pg.validation.readyPages.players, true);
    // 资源填满（双方）
    r = await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { resources: { kills: 12, towers: 5, gold: 40000, tyrant: 1, overlord: 0, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 } }, red: { resources: { kills: 5, towers: 2, gold: 35000, tyrant: 0, overlord: 1, shadowTyrant: 0, shadowOverlord: 0, stormDragon: 0 } } } });
    eq(r.status, 200);
    pg = (await api.state(code)).games[0].postgame;
    deepEq(pg.validation.readyPages, { players: true, resources: true, matchup: true });
    eq(pg.validation.canBroadcast, true); eq(pg.validation.missing.length, 0); eq(pg.validation.errors.length, 0); eq(pg.ready, true);
    // 切 postgame 成功
    const sc = await api.put('/api/rooms/' + code + '/scene', { current: 'postgame' });
    eq(sc.status, 200);
    // tab/source 更新
    r = await api.patch('/api/rooms/' + code + '/postgame', { tab: 'resources', source: 'manual' });
    eq(r.status, 200);
    st = await api.state(code);
    eq(st.games[0].postgame.tab, 'resources'); eq(st.games[0].postgame.source, 'manual');
    // 非法 side / 不存在选手 PUT -> 404
    errIs(await api.put('/api/rooms/' + code + '/postgame/team/red/player/unknown', { kills: 1 }), 404, 'NOT_FOUND');
    errIs(await api.put('/api/rooms/' + code + '/postgame/team/green/player/' + rp0, { kills: 1 }), 400, 'VALIDATION_ERROR');
    // reset keepTab
    r = await api.post('/api/rooms/' + code + '/postgame/reset', { keepTab: true });
    eq(r.status, 200);
    pg = (await api.state(code)).games[0].postgame;
    eq(pg.tab, 'resources'); eq(pg.source, null); eq(pg.ocr.status, 'idle');
    eq(pg.validation.canBroadcast, false); eq(pg.ready, false);
    assert(pg.validation.missing.length >= 12, 'missing repopulated after reset: ' + pg.validation.missing.length);
    for (const side of ['blue', 'red']) for (const row of pg.teams[side].players) { eq(row.kills, null); eq(row.heroId, null); }
    for (const side of ['blue', 'red']) for (const k of ['kills', 'towers', 'gold', 'tyrant', 'overlord', 'shadowTyrant', 'shadowOverlord', 'stormDragon']) eq(pg.teams[side].resources[k], null);
    // reset 不带 keepTab -> tab 回 players
    await api.patch('/api/rooms/' + code + '/postgame', { tab: 'matchup' });
    await api.post('/api/rooms/' + code + '/postgame/reset', {});
    pg = (await api.state(code)).games[0].postgame;
    eq(pg.tab, 'players');
    // OCR 未配置 -> 501
    const ocr = await api.post('/api/rooms/' + code + '/postgame/ocr', { page: 'players', side: 'blue', imageBase64: 'aGVsbG8=' });
    errIs(ocr, 501, 'OCR_UNAVAILABLE');
    const ocr2 = await api.post('/api/rooms/' + code + '/postgame/ocr', { page: 'resources', imageUrl: 'https://example.invalid/a.png' });
    errIs(ocr2, 501, 'OCR_UNAVAILABLE');
    await api.del('/api/rooms/' + code);
  });

  run.group('MVP');

  await run.test('MVP 选择/更新：自动英雄、title 回落、stats/kda、mvpCount 跨局统计、seriesMvp', async () => {
    const { code } = await createConfiguredRoom(api, { bo: 5, rules: { banCount: 0 } });
    let st = await api.state(code);
    let mvp = st.games[0].mvp;
    eq(mvp.visible, false); eq(mvp.playerId, null); eq(mvp.heroId, null); eq(mvp.title, '全场最佳'); eq(mvp.mvpCount, 0);
    deepEq(mvp.stats, { kills: null, deaths: null, assists: null, gold: null, damageDealt: null, damageTaken: null, damageShare: null, participation: null });
    // 先完成 BP 以获得 lineup（自动英雄）
    const heroes = pool(10, 10);
    await api.post('/api/rooms/' + code + '/bp/start', {});
    await playBp(api, code, heroes);
    await confirmBothSwaps(api, code);
    st = await api.state(code);
    const bp0 = st.teams.blue.players[0].id, bp1 = st.teams.blue.players[1].id;
    // select：不传 heroId -> 自动取 lineup 英雄；title 空 -> 全场最佳
    let r = await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp0, title: '  ', stats: { kills: 7, deaths: 1, assists: 6, gold: 9000, damageDealt: 25000, damageTaken: 15000, damageShare: 32, participation: 75 } });
    eq(r.status, 200);
    st = await api.state(code); mvp = st.games[0].mvp;
    eq(mvp.visible, true); eq(mvp.playerId, bp0); eq(mvp.heroId, heroes[0], 'auto hero from lineup');
    eq(mvp.title, '全场最佳'); eq(mvp.mvpCount, 1);
    eq(mvp.stats.kills, 7); eq(mvp.stats.damageDealt, 25000); eq(mvp.stats.damageShare, 32); eq(mvp.stats.participation, 75);
    eq(mvp.stats.kda, 13, 'kda=(7+6)/1');
    assert(typeof mvp.updatedAt === 'number', 'updatedAt');
    // 非法 playerId/统计/英雄
    errIs(await api.post('/api/rooms/' + code + '/mvp/select', { playerId: 'nope' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp0, heroId: 'nope' }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp0, stats: { kills: -1 } }), 400, 'VALIDATION_ERROR');
    errIs(await api.post('/api/rooms/' + code + '/mvp/select', {}), 400, 'VALIDATION_ERROR');
    // PATCH visible/title/stats/heroId
    r = await api.patch('/api/rooms/' + code + '/mvp', { visible: false, title: '本局MVP', heroId: heroes[3] });
    eq(r.status, 200);
    st = await api.state(code); mvp = st.games[0].mvp;
    eq(mvp.visible, false); eq(mvp.title, '本局MVP'); eq(mvp.heroId, heroes[3]);
    eq(mvp.stats.kills, 7, 'stats kept when only title/hero/visible changed');
    // 切换选手 -> 自动新英雄并清空 stats
    r = await api.patch('/api/rooms/' + code + '/mvp', { playerId: bp1 });
    eq(r.status, 200);
    st = await api.state(code); mvp = st.games[0].mvp;
    eq(mvp.playerId, bp1); eq(mvp.heroId, heroes[3], 'auto hero for new player (slot2 = 4th step pick)'); eq(mvp.stats.kills, null, 'stats reset on player change');
    // 清空选手：visible 不变、英雄清空
    r = await api.patch('/api/rooms/' + code + '/mvp', { playerId: null });
    eq(r.status, 200);
    st = await api.state(code); mvp = st.games[0].mvp;
    eq(mvp.playerId, null); eq(mvp.heroId, null); eq(mvp.visible, false, 'visible unchanged when clearing'); eq(mvp.mvpCount, 0);
    // 重新选 bp0，记录结果并进入第二局，同选手再选 -> mvpCount=2
    await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp0 });
    await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' });
    await api.post('/api/rooms/' + code + '/games/next', { swapSides: false });
    await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp0 });
    st = await api.state(code);
    eq(st.games[1].mvp.mvpCount, 2, 'mvpCount across games');
    eq(st.games[0].mvp.mvpCount, 2, 'previous game mvpCount recomputed');
    // 切换第二局 MVP 到 bp1 -> bp0 count 1, bp1 count 1
    await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp1 });
    st = await api.state(code);
    eq(st.games[1].mvp.mvpCount, 1); eq(st.games[0].mvp.mvpCount, 1);
    // PATCH /mvp playerId 切换（非 select）不改变 visible
    await api.patch('/api/rooms/' + code + '/mvp', { visible: false });
    await api.patch('/api/rooms/' + code + '/mvp', { playerId: bp0 });
    st = await api.state(code);
    eq(st.games[1].mvp.visible, false, 'PATCH playerId keeps visible'); eq(st.games[1].mvp.playerId, bp0);
    // seriesMvp mvpCount
    await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: bp0, heroId: heroes[0] } });
    st = await api.state(code);
    eq(st.match.seriesMvp.playerId, bp0); eq(st.match.seriesMvp.mvpCount, 2, 'seriesMvp mvpCount = 2');
    // 清空本局 MVP -> mvpCount 重算
    await api.patch('/api/rooms/' + code + '/mvp', { playerId: null });
    st = await api.state(code);
    eq(st.games[1].mvp.mvpCount, 0); eq(st.games[0].mvp.mvpCount, 1); eq(st.match.seriesMvp.mvpCount, 1);
    await api.del('/api/rooms/' + code);
  });

} catch (e) {
  console.error('FATAL in api-flow2:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  const out = run.save('api-flow2.json', { serverLogTail: srv.logs.slice(-1000) });
  await srv.cleanup();
  process.exit(out.failed > 0 ? 1 : 0);
}
