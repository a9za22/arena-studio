// HTTP API handlers (business logic). Each handler receives (app, room, rt, body, params).
import {
  fail, validationError, clone, isPlainObject, genId, SIDES, SCENES, LANES, BO_VALUES, TRANSITIONS,
  EFFECT_TYPES, randomCode, timerStart, timerPause, timerResume, timerReset, timerSet, applyMergePatch, mulberry32, isInt,
} from './util.mjs';
import { heroes, findHero, tracks, findTrack, styleIds } from './catalog.mjs';
import {
  DEFAULT_RULES, createRoomState, normalizeRules, normalizeStyle, normalizeTeam, defaultSceneSettings, defaultStyle,
  createBp, createLineup, createScoreboard, createPostgame, createMvp, createGame, emptyLaneMap, emptyMvpStats,
  computePostgameValidation, recomputeMvpCount, recomputeGlobalUsed, unavailableFor,
  syncGameFromLineup, syncScoreBySide, pauseScoreboard, syncDuration, lineupHeroFor, gameTeam, emptyPostgameRow, emptyResources,
  roomSummary, RESOURCE_KEYS, MVP_STAT_KEYS, ALL_POSTGAME_PLAYER_FIELDS, POSTGAME_PLAYER_REQUIRED,
} from './state.mjs';
import { currentGame, snapshotRuleRebuild, projectGlobalUsed as projectGU, refreshUndoFlags as refreshFlags } from './bp.mjs';
import { heroUnavailableReason } from './state.mjs';

const DEFAULT_ROOM_NAME = '未命名赛事房间';

// ---------------- helpers ----------------
function reqSide(side, field = 'side') { if (!SIDES.includes(side)) validationError([field], '必须为 blue|red'); return side; }
function optStr(v, field, { allowNull = false, nonEmpty = false, max = 500 } = {}) {
  if (v === null && allowNull) return null;
  if (typeof v !== 'string') validationError([field], '必须为字符串' + (allowNull ? '或 null' : ''));
  if (nonEmpty && !v.trim()) validationError([field], '不能为空');
  if (v.length > max) validationError([field], '过长');
  return v;
}
function requireBodyObj(body) { if (!isPlainObject(body)) validationError(['body'], '请求体必须为 JSON 对象'); return body; }

export function roomSummaryList(app, status, query) {
  let items = [...app.rooms.values()].map(roomSummary);
  if (status) items = items.filter((r) => r.status === status);
  if (query && query.q) { const q = String(query.q).toLowerCase(); items = items.filter((r) => r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)); }
  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return { items, total: items.length };
}

// ---------------- Rooms ----------------
export function createRoom(app, body) {
  if (body === undefined || body === null) body = {};
  requireBodyObj(body);
  const now = Date.now();
  const fields = [];
  const name = body.name === undefined ? DEFAULT_ROOM_NAME : body.name;
  if (typeof name !== 'string' || !name.trim() || name.length > 120) fields.push({ field: 'name', message: '必须为非空且不超过 120 字的字符串' });
  const strFields = {};
  for (const k of ['eventName', 'stage', 'platform']) {
    const v = body[k] === undefined ? '' : body[k];
    if (typeof v !== 'string') fields.push({ field: k, message: '必须为字符串' }); else strFields[k] = v;
  }
  let posterUrl = null;
  if (body.posterUrl !== undefined) { if (body.posterUrl !== null && typeof body.posterUrl !== 'string') fields.push({ field: 'posterUrl', message: '必须为字符串或 null' }); else posterUrl = body.posterUrl; }
  const bo = body.bo === undefined ? 7 : body.bo;
  if (!BO_VALUES.includes(bo)) fields.push({ field: 'bo', message: '必须为 1/3/5/7/9/11/13' });
  if (fields.length) validationError(fields);
  let rules;
  try { rules = normalizeRules(body.rules, DEFAULT_RULES); } catch (e) { if (e instanceof Error && e.details) throw e; throw e; }
  let style;
  style = normalizeStyle(body.style, null);
  let teams = null;
  if (body.teams !== undefined) {
    if (!isPlainObject(body.teams)) validationError(['teams'], 'teams 必须为对象');
    teams = {};
    for (const side of SIDES) {
      const t = body.teams[side];
      if (t === undefined) continue;
      if (!isPlainObject(t)) validationError(['teams.' + side], '必须为对象');
      if (typeof t.name !== 'string' || !t.name.trim()) validationError(['teams.' + side + '.name'], '队伍名必填');
      const base = { id: genId('team'), name: '', shortName: '', logoUrl: null, color: side === 'blue' ? '#2f8dff' : '#ff4d62', region: '', players: [], subs: [] };
      // fill players default if not provided
      if (t.players === undefined) {
        const { makePlaceholderTeam } = { makePlaceholderTeam: null };
        void makePlaceholderTeam;
        const ph = side === 'blue' ? '蓝' : '红';
        base.players = LANES.map((lane, i) => ({ id: genId('ply'), name: ph + '方选手' + (i + 1), lane, photoUrl: null, signatureHeroId: null, nationality: '中国' }));
      }
      teams[side] = normalizeTeam(t, side, base);
    }
  }
  let code;
  for (let i = 0; i < 50; i++) { code = randomCode(6); if (!app.rooms.has(code)) break; code = null; }
  if (!code) code = randomCode(8);
  const room = createRoomState({ code, now, name, eventName: strFields.eventName, stage: strFields.stage, platform: strFields.platform, posterUrl, bo, rules, style, teams });
  room.directorToken = genId('dir', 16);
  app.addRoom(room);
  app.commit(room, { type: 'room.create' }, { silent: true });
  const state = app.snapshot(room);
  if (app.authEnabled) state.directorToken = room.directorToken;
  return { status: 201, body: state };
}

export function patchRoom(app, room, rt, body) {
  requireBodyObj(body);
  const now = Date.now();
  const fields = [];
  const allowed = new Set(['name', 'eventName', 'stage', 'platform', 'posterUrl', 'bo', 'rules', 'style']);
  for (const k of Object.keys(body)) if (!allowed.has(k)) fields.push({ field: k, message: '字段不可修改' });
  if (fields.length) validationError(fields);
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) validationError(['name'], '必须为非空字符串');
  for (const k of ['eventName', 'stage', 'platform']) if (body[k] !== undefined && typeof body[k] !== 'string') validationError([k], '必须为字符串');
  if (body.posterUrl !== undefined && body.posterUrl !== null && typeof body.posterUrl !== 'string') validationError(['posterUrl'], '必须为字符串或 null');
  if (body.bo !== undefined && !BO_VALUES.includes(body.bo)) validationError(['bo'], '必须为 1/3/5/7/9/11/13');
  let newRules = room.rules;
  if (body.rules !== undefined) newRules = normalizeRules(body.rules, room.rules);
  let newStyle = room.style;
  if (body.style !== undefined) newStyle = normalizeStyle(body.style, room.style);
  const game = room.games[room.currentGameIndex];
  const structural = body.rules !== undefined || body.bo !== undefined;
  if (structural) {
    if (!(game.phase === 'pending' && game.bp.phase === 'idle') || (game.result && game.result.winnerSide)) {
      fail('RULES_LOCKED', '当前局已开始，规则与赛制不可修改', { gameIndex: game.index, phase: game.phase, bpPhase: game.bp.phase });
    }
  }
  let onlyStyle = body.style !== undefined && Object.keys(body).every((k) => k === 'style');
  if (body.name !== undefined) room.name = body.name.trim();
  for (const k of ['eventName', 'stage', 'platform']) if (body[k] !== undefined) room[k] = body[k];
  if (body.posterUrl !== undefined) room.posterUrl = body.posterUrl;
  if (body.bo !== undefined) { room.bo = body.bo; room.match.bo = body.bo; room.match.winsNeeded = (body.bo + 1) / 2; }
  if (body.rules !== undefined) {
    // peak.mode auto/manual: rules peakDuel change recompute auto peak if manual not set
    const prevManual = game.peak && game.peak.mode === 'manual';
    room.rules = newRules;
    snapshotRuleRebuild(room, game, now);
    if (prevManual) { game.peak.mode = 'manual'; }
    rt.undo = []; rt.redo = [];
    refreshFlags(room, rt, game);
  }
  if (body.style !== undefined) room.style = newStyle;
  recomputeGlobalUsed(room); projectGU(room, game); unavailableFor(room, game);
  app.commit(room, { type: onlyStyle ? 'style.update' : 'room.update' });
  return { room: app.snapshot(room) };
}

export function deleteRoom(app, room, rt) {
  app.removeRoom(room.code);
  return { status: 204 };
}

export function getScene(app, room) { return { scene: room.scene }; }

// ---------------- Teams ----------------
function remapTeamId(room, oldId, newId, now) {
  if (oldId === newId) return;
  for (const g of room.games) {
    if (g.blueTeamId === oldId) g.blueTeamId = newId;
    if (g.redTeamId === oldId) g.redTeamId = newId;
  }
  const m = room.match;
  if (m.score[oldId] !== undefined) { m.score[newId] = m.score[oldId]; delete m.score[oldId]; }
  if (m.winnerTeamId === oldId) m.winnerTeamId = newId;
  if (room.globalUsed[oldId]) { room.globalUsed[newId] = room.globalUsed[oldId]; delete room.globalUsed[oldId]; }
  void now;
}

function resyncGameForTeamChange(room, game, now) {
  const scene = game.phase;
  if (scene === 'pending' && game.bp.phase === 'idle') {
    game.scoreboard = createScoreboard(room, game, now);
    const pg = createPostgame(room, game, now);
    game.postgame = pg;
    computePostgameValidation(room, game);
    syncGameFromLineup(room, game, now);
  }
}

export function updateTeam(app, room, rt, body, params, { replace = false, sideOnly = false } = {}) {
  const now = Date.now();
  if (sideOnly) {
    const side = reqSide(params.side);
    const existing = room.teams[side];
    if (replace) {
      if (!isPlainObject(body)) validationError(['body'], 'Team 必须为对象');
      if (body.name === undefined) validationError(['name'], '队伍名必填');
      const normalized = normalizeTeam({ ...body, id: body.id ?? existing.id }, side, { ...existing, id: existing.id });
      if (normalized.id !== existing.id) remapTeamId(room, existing.id, normalized.id, now);
      room.teams[side] = normalized;
    } else {
      requireBodyObj(body);
      if (body.id !== undefined && body.id !== existing.id) {
        if (body.id === room.teams[side === 'blue' ? 'red' : 'blue'].id) validationError(['id'], '队伍 id 不能与对方相同');
      }
      const normalized = normalizeTeam(body, side, existing);
      if (normalized.id !== existing.id) remapTeamId(room, existing.id, normalized.id, now);
      room.teams[side] = normalized;
    }
    const game = room.games[room.currentGameIndex];
    resyncGameForTeamChange(room, game, now);
    if (room.teams[side].players.length === 5) {
      // keep game team ids in sync if game side team changed
      if (game.blueTeamId === room.teams[side].id || game.redTeamId === room.teams[side].id) { /* noop */ }
    }
    recomputeGlobalUsed(room); projectGU(room, game); unavailableFor(room, game);
    recomputeMvpCount(room);
    app.commit(room, { type: 'team.update', side });
    return { team: room.teams[side] };
  }
  // both
  requireBodyObj(body);
  if (!isPlainObject(body.blue) || !isPlainObject(body.red)) validationError(['teams'], '需要 blue 与 red 两支队伍');
  if (body.blue.name === undefined) validationError(['blue.name'], '队伍名必填');
  if (body.red.name === undefined) validationError(['red.name'], '队伍名必填');
  // With firstSide='red', the team supplied as "red" is the one that plays blue in game 1;
  // keep the room's blue/red slots oriented to the first game so scoreBySide/lineups stay consistent.
  const flipped = room.rules.firstSide === 'red';
  const srcBlue = flipped ? body.red : body.blue;
  const srcRed = flipped ? body.blue : body.red;
  const blue = normalizeTeam({ ...srcBlue, id: srcBlue.id ?? room.teams.blue.id }, 'blue', { ...room.teams.blue, id: room.teams.blue.id });
  const red = normalizeTeam({ ...srcRed, id: srcRed.id ?? room.teams.red.id }, 'red', { ...room.teams.red, id: room.teams.red.id });
  if (blue.id === red.id) validationError(['id'], '两队 id 不能相同');
  remapTeamId(room, room.teams.blue.id, blue.id, now);
  remapTeamId(room, room.teams.red.id, red.id, now);
  room.teams = { blue, red };
  const game = room.games[room.currentGameIndex];
  resyncGameForTeamChange(room, game, now);
  recomputeGlobalUsed(room); projectGU(room, game); unavailableFor(room, game);
  recomputeMvpCount(room);
  app.commit(room, { type: 'team.update', side: 'both' });
  return { teams: room.teams };
}

export function updatePlayer(app, room, rt, body, params) {
  const side = reqSide(params.side);
  const team = room.teams[side];
  const p = team.players.find((x) => x.id === params.playerId);
  if (!p) fail('NOT_FOUND', '选手不存在', { playerId: params.playerId });
  requireBodyObj(body);
  const fields = [];
  const next = { ...p };
  if (body.name !== undefined) { if (typeof body.name !== 'string' || !body.name.trim()) fields.push({ field: 'name', message: '必须为非空字符串' }); else next.name = body.name.trim(); }
  if (body.lane !== undefined) {
    if (!LANES.includes(body.lane)) fields.push({ field: 'lane', message: '分路无效' });
    else if (body.lane !== p.lane && team.players.some((x) => x.id !== p.id && x.lane === body.lane)) fields.push({ field: 'lane', message: '分路已被占用' });
    else next.lane = body.lane;
  }
  for (const k of ['photoUrl', 'signatureHeroId']) { if (body[k] !== undefined) { if (body[k] !== null && typeof body[k] !== 'string') fields.push({ field: k, message: '必须为字符串或 null' }); else next[k] = body[k]; } }
  if (body.nationality !== undefined) { if (typeof body.nationality !== 'string') fields.push({ field: 'nationality', message: '必须为字符串' }); else next.nationality = body.nationality; }
  if (body.id !== undefined && body.id !== p.id) fields.push({ field: 'id', message: '不能修改选手 id' });
  if (fields.length) validationError(fields);
  const now = Date.now();
  Object.assign(p, next);
  team.players = team.players.slice().sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane));
  const game = room.games[room.currentGameIndex];
  const ts = game.scoreboard.teams[side];
  for (const ps of ts.players) if (ps.playerId === p.id) ps.lane = p.lane;
  resyncGameForTeamChange(room, game, now);
  app.commit(room, { type: 'team.update', side, playerId: p.id });
  return { player: p, team };
}

export function rosterSwap(app, room, rt, body, params) {
  const side = reqSide(params.side);
  requireBodyObj(body);
  const { outPlayerId, inPlayerId } = body;
  if (typeof outPlayerId !== 'string' || typeof inPlayerId !== 'string') validationError(['outPlayerId'], 'outPlayerId / inPlayerId 必填');
  if (outPlayerId === inPlayerId) validationError(['inPlayerId'], '换入换出不能是同一人');
  const team = room.teams[side];
  const outIdx = team.players.findIndex((p) => p.id === outPlayerId);
  const inIdx = team.subs.findIndex((p) => p.id === inPlayerId);
  const altOutSub = team.subs.findIndex((p) => p.id === outPlayerId);
  const altInStarter = team.players.findIndex((p) => p.id === inPlayerId);
  let outPlayer, inPlayer, fromPlayers;
  if (outIdx >= 0 && inIdx >= 0) { outPlayer = team.players[outIdx]; inPlayer = team.subs[inIdx]; fromPlayers = true; }
  else if (altOutSub >= 0 && altInStarter >= 0) { outPlayer = team.subs[altOutSub]; inPlayer = team.players[altInStarter]; fromPlayers = false; }
  else validationError(['outPlayerId'], '需要一名首发与一名替补互换');
  const now = Date.now();
  if (fromPlayers) {
    const sub = team.subs[inIdx];
    const starter = { ...team.players[outIdx], id: sub.id, name: sub.name || team.players[outIdx].name, lane: team.players[outIdx].lane, photoUrl: sub.photoUrl ?? null, signatureHeroId: sub.signatureHeroId ?? null, nationality: sub.nationality ?? '' };
    const benched = { ...team.players[outIdx] };
    team.players[outIdx] = starter;
    team.subs[inIdx] = benched;
  } else {
    const starter = team.players[altInStarter];
    const sub = team.subs[altOutSub];
    team.players[altInStarter] = { ...sub, lane: starter.lane };
    team.subs[altOutSub] = { ...starter, lane: sub.lane };
  }
  const newId = inPlayer.id;
  const game = room.games[room.currentGameIndex];
  if (game.bp.phase !== 'idle' && game.bp.phase !== 'done') {
    for (const p of game.bp.picks[side]) if (p.locked && p.playerId === outPlayerId) p.playerId = newId;
  }
  // update scoreboard/postgame rows for current game
  for (const ps of game.scoreboard.teams[side].players) if (ps.playerId === outPlayerId) ps.playerId = newId;
  for (const row of game.postgame.teams[side].players) if (row.playerId === outPlayerId) row.playerId = newId;
  computePostgameValidation(room, game);
  recomputeMvpCount(room);
  app.commit(room, { type: 'team.update', side, rosterSwap: { outPlayerId, inPlayerId } });
  return { team, gameIndex: game.index };
}

export function swapLanes(app, room, rt, body, params) {
  const side = reqSide(params.side);
  requireBodyObj(body);
  const { playerAId, playerBId } = body;
  if (typeof playerAId !== 'string' || typeof playerBId !== 'string') validationError(['playerAId'], 'playerAId / playerBId 必填');
  if (playerAId === playerBId) validationError(['playerBId'], '不能与同一选手交换');
  const team = room.teams[side];
  const a = team.players.find((p) => p.id === playerAId), b = team.players.find((p) => p.id === playerBId);
  if (!a || !b) fail('NOT_FOUND', '选手不存在', { playerAId, playerBId });
  const now = Date.now();
  const laneA = a.lane, laneB = b.lane;
  a.lane = laneB; b.lane = laneA;
  team.players = team.players.slice().sort((x, y) => LANES.indexOf(x.lane) - LANES.indexOf(y.lane));
  const game = room.games[room.currentGameIndex];
  if (game.bp.phase !== 'idle' && game.bp.phase !== 'done') {
    for (const p of game.bp.picks[side]) {
      if (p.locked) { const t = team.players[p.slot - 1]; if (t) p.playerId = t.id; }
    }
  }
  for (const ps of game.scoreboard.teams[side].players) { const t = team.players.find((x) => x.id === ps.playerId); if (t) ps.lane = t.lane; }
  resyncGameForTeamChange(room, game, now);
  app.commit(room, { type: 'team.update', side, laneSwap: { playerAId, playerBId } });
  return { team };
}

export function addSub(app, room, rt, body, params) {
  const side = reqSide(params.side);
  requireBodyObj(body);
  const team = room.teams[side];
  if (typeof body.name !== 'string' || !body.name.trim()) validationError(['name'], '替补名必填');
  const lane = body.lane === undefined ? 'top' : body.lane;
  if (!LANES.includes(lane)) validationError(['lane'], '分路无效');
  if (body.id !== undefined && (typeof body.id !== 'string' || !body.id.trim())) validationError(['id'], '必须为非空字符串');
  const id = body.id ? body.id.trim() : genId('ply');
  if (team.players.some((p) => p.id === id) || team.subs.some((p) => p.id === id)) validationError(['id'], '选手 id 已存在');
  const sub = { id, name: body.name.trim(), lane, photoUrl: body.photoUrl ?? null, signatureHeroId: body.signatureHeroId ?? null, nationality: body.nationality ?? '' };
  team.subs.push(sub);
  app.commit(room, { type: 'team.update', side, addedSub: sub.id });
  return { sub, team };
}

export function removeSub(app, room, rt, body, params) {
  const side = reqSide(params.side);
  const team = room.teams[side];
  const idx = team.subs.findIndex((p) => p.id === params.playerId);
  if (idx < 0) fail('NOT_FOUND', '替补不存在', { playerId: params.playerId });
  team.subs.splice(idx, 1);
  app.commit(room, { type: 'team.update', side, removedSub: params.playerId });
  return { team };
}

export function swapTeams(app, room, rt, body) {
  const game = room.games[room.currentGameIndex];
  if (!(game.phase === 'pending' && game.bp.phase === 'idle') || (game.result && game.result.winnerSide)) {
    fail('GAME_IN_PROGRESS', '当前局已开始，不能换边', { phase: game.phase, bpPhase: game.bp.phase });
  }
  const now = Date.now();
  const b = room.teams.blue, r = room.teams.red;
  room.teams = { blue: r, red: b };
  game.blueTeamId = r.id; game.redTeamId = b.id;
  // swap side-keyed data on the current game (idle so mostly empty, but keep consistent)
  const tmpB = game.bp.bans.blue; game.bp.bans.blue = game.bp.bans.red; game.bp.bans.red = tmpB;
  const tmpP = game.bp.picks.blue; game.bp.picks.blue = game.bp.picks.red; game.bp.picks.red = tmpP;
  if (game.bp.swap) {
    const s = game.bp.swap;
    const ba = s.assignments.blue; s.assignments.blue = s.assignments.red; s.assignments.red = ba;
    const bc = s.blueConfirmed; s.blueConfirmed = s.redConfirmed; s.redConfirmed = bc;
  }
  const lt = game.lineup.teams.blue; game.lineup.teams.blue = game.lineup.teams.red; game.lineup.teams.red = lt;
  const st = game.scoreboard.teams.blue; game.scoreboard.teams.blue = game.scoreboard.teams.red; game.scoreboard.teams.red = st;
  const pt = game.postgame.teams.blue; game.postgame.teams.blue = game.postgame.teams.red; game.postgame.teams.red = pt;
  game.peak.slots = { blue: game.peak.slots.red, red: game.peak.slots.blue };
  // scoreboard/postgame players must reflect new side teams
  resyncGameForTeamChange(room, game, now);
  syncScoreBySide(room);
  recomputeGlobalUsed(room); projectGU(room, game); unavailableFor(room, game);
  rt.undo = []; rt.redo = []; refreshFlags(room, rt, game);
  computePostgameValidation(room, game);
  recomputeMvpCount(room);
  app.commit(room, { type: 'team.update', side: 'swap' });
  return { teams: room.teams, game };
}

// ---------------- Lineup ----------------
function validateLineupTeams(room, game, teams) {
  if (!isPlainObject(teams)) validationError(['teams'], 'teams 必须为对象');
  const out = { blue: emptyLaneMap(), red: emptyLaneMap() };
  const fields = [];
  // teams 允许只给一侧（契约: { blue?: {...}, red?: {...} }）：缺省一侧沿用已有手动阵容，否则沿用当前生效阵容
  const base = game.lineup.manual || game.lineup.teams;
  for (const side of SIDES) {
    const src = teams[side];
    if (src === undefined) {
      const b = (base && base[side]) || {};
      for (const lane of LANES) {
        const e = b[lane];
        out[side][lane] = e ? { heroId: e.heroId ?? null, playerId: e.playerId ?? null } : { heroId: null, playerId: null };
      }
      continue;
    }
    if (!isPlainObject(src)) { fields.push({ field: 'teams.' + side, message: '必须为对象' }); continue; }
    const team = gameTeam(room, game, side);
    const seen = new Set();
    for (const lane of LANES) {
      const e = src[lane];
      if (e === undefined || e === null) { out[side][lane] = { heroId: null, playerId: null }; continue; }
      if (!isPlainObject(e)) { fields.push({ field: 'teams.' + side + '.' + lane, message: '必须为对象或 null' }); continue; }
      const heroId = e.heroId ?? null, playerId = e.playerId ?? null;
      if (heroId !== null) {
        if (typeof heroId !== 'string') fields.push({ field: 'teams.' + side + '.' + lane + '.heroId', message: '必须为字符串或 null' });
        else if (!findHero(heroId)) fields.push({ field: 'teams.' + side + '.' + lane + '.heroId', message: '英雄不存在: ' + heroId });
        else if (seen.has(heroId)) fields.push({ field: 'teams.' + side + '.' + lane + '.heroId', message: '同方英雄重复: ' + heroId });
        else seen.add(heroId);
      }
      if (playerId !== null) {
        if (typeof playerId !== 'string') fields.push({ field: 'teams.' + side + '.' + lane + '.playerId', message: '必须为字符串或 null' });
        else if (!team.players.some((p) => p.id === playerId)) fields.push({ field: 'teams.' + side + '.' + lane + '.playerId', message: '选手不属于该队首发' });
      }
      out[side][lane] = { heroId, playerId };
    }
  }
  if (fields.length) validationError(fields);
  return out;
}

export function postLineup(app, room, rt, body) {
  const game = currentGame(room, body);
  const lu = game.lineup;
  const now = Date.now();
  requireBodyObj(body);
  if (body.source !== undefined && !['bp', 'peak', 'manual'].includes(body.source)) validationError(['source'], 'source 必须为 bp|peak|manual');
  if (body.revealed !== undefined && typeof body.revealed !== 'boolean') validationError(['revealed'], '必须为布尔值');
  const fields = [];
  if (body.teams !== undefined) {
    if (body.source !== undefined && body.source !== 'manual') fields.push({ field: 'source', message: '提供 teams 时 source 必须为 manual' });
  }
  if (fields.length) validationError(fields);
  let manualTeams = null;
  if (body.teams !== undefined) manualTeams = validateLineupTeams(room, game, body.teams);
  const source = body.source ?? (manualTeams ? 'manual' : lu.source);
  if (source === 'manual') {
    if (manualTeams) lu.manual = manualTeams;
    if (!lu.manual) fail('VALIDATION_ERROR', '尚无手动阵容数据', { reason: 'missing_manual_teams' });
    lu.teams = clone(lu.manual);
    lu.source = 'manual';
  } else if (source === 'bp') {
    if (game.bp.phase !== 'done' || !game.bp.swap) fail('INVALID_STATE', 'BP 尚未完成交换，无法生成 BP 阵容');
    recomputeLineupFromBpLocal(room, game, lu);
  } else if (source === 'peak') {
    if (!game.peak.active || !game.peak.allRevealed) fail('INVALID_STATE', '巅峰对决尚未完全揭晓');
    lu.source = 'peak';
    for (const side of SIDES) for (const lane of LANES) {
      const s = game.peak.slots[side][lane];
      lu.teams[side][lane] = { heroId: s.heroId, playerId: s.playerId };
    }
  }
  if (body.revealed !== undefined) lu.revealed = body.revealed;
  lu.updatedAt = now;
  syncGameFromLineup(room, game, now);
  computePostgameValidation(room, game);
  app.commit(room, { type: 'lineup.update', source: lu.source, revealed: lu.revealed });
  return { lineup: lu };
}

import { recomputeLineupFromBp } from './state.mjs';
function recomputeLineupFromBpLocal(room, game, lu) {
  const bp = game.bp;
  const teams = { blue: emptyLaneMap(), red: emptyLaneMap() };
  for (const side of SIDES) {
    const team = gameTeam(room, game, side);
    const assign = (bp.swap.assignments && bp.swap.assignments[side]) || {};
    for (const p of team.players.slice(0, 5)) {
      const heroId = assign[p.id] ?? null;
      if (heroId) teams[side][p.lane] = { heroId, playerId: p.id };
    }
  }
  lu.source = 'bp'; lu.teams = teams; lu.revealed = true;
  void recomputeLineupFromBp;
}

// ---------------- Scene / style / push / countdown ----------------
export function putScene(app, room, rt, body) {
  requireBodyObj(body);
  const current = body.current;
  if (!SCENES.includes(current)) validationError(['current'], '未知场景: ' + String(current));
  if (body.transition !== undefined && !TRANSITIONS.includes(body.transition)) validationError(['transition'], '必须为 fade|wipe|none');
  const game = room.games[room.currentGameIndex];
  if (current === 'peak' && !game.peak.active) fail('PEAK_NOT_ACTIVE', '本局未开启巅峰对决，无法切到巅峰对决场景');
  if (current === 'postgame' && !game.postgame.validation.canBroadcast) fail('POSTGAME_INCOMPLETE', '赛后数据不完整，无法播出', { missing: game.postgame.validation.missing });
  const from = room.scene.current;
  room.scene.previous = from;
  room.scene.current = current;
  if (body.transition !== undefined) room.scene.transition = body.transition;
  room.scene.pushCounter += 1;
  app.commit(room, { type: 'scene.change', from, to: current, transition: room.scene.transition, pushCounter: room.scene.pushCounter });
  return { scene: room.scene };
}

export function patchSceneSettings(app, room, rt, body) {
  requireBodyObj(body);
  const allowed = ['blank', 'beside', 'starting'];
  const fields = [];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '未知设置分组' });
  for (const k of allowed) if (body[k] !== undefined && !isPlainObject(body[k])) fields.push({ field: k, message: '必须为对象' });
  if (fields.length) validationError(fields);
  const next = clone(room.scene.settings);
  for (const k of allowed) {
    if (body[k] === undefined) continue;
    const v = body[k];
    if (k === 'blank') {
      if (v.overlayOpacity !== undefined && (typeof v.overlayOpacity !== 'number' || v.overlayOpacity < 0 || v.overlayOpacity > 1)) validationError(['blank.overlayOpacity'], '必须为 0-1 的数字');
      if (v.greenScreen !== undefined && (!isPlainObject(v.greenScreen) || (v.greenScreen.enabled !== undefined && typeof v.greenScreen.enabled !== 'boolean') || (v.greenScreen.color !== undefined && typeof v.greenScreen.color !== 'string'))) validationError(['blank.greenScreen'], '格式错误');
      if (v.showObsBackground !== undefined && typeof v.showObsBackground !== 'boolean') validationError(['blank.showObsBackground'], '必须为布尔值');
      for (const f of ['bgImage', 'bgVideo']) if (v[f] !== undefined && v[f] !== null && typeof v[f] !== 'string') validationError(['blank.' + f], '必须为字符串或 null');
    } else if (k === 'beside') {
      for (const f of ['title', 'subtitle', 'message']) if (v[f] !== undefined && typeof v[f] !== 'string') validationError(['beside.' + f], '必须为字符串');
      if (v.bgImage !== undefined && v.bgImage !== null && typeof v.bgImage !== 'string') validationError(['beside.bgImage'], '必须为字符串或 null');
      if (v.countdownSec !== undefined && (typeof v.countdownSec !== 'number' || !Number.isFinite(v.countdownSec))) validationError(['beside.countdownSec'], '必须为数字');
    } else if (k === 'starting') {
      for (const f of ['eventText', 'matchText']) if (v[f] !== undefined && typeof v[f] !== 'string') validationError(['starting.' + f], '必须为字符串');
      if (v.badgeUrl !== undefined && v.badgeUrl !== null && typeof v.badgeUrl !== 'string') validationError(['starting.badgeUrl'], '必须为字符串或 null');
      if (v.vsPlayerId !== undefined) {
        if (!isPlainObject(v.vsPlayerId)) validationError(['starting.vsPlayerId'], '必须为对象');
        for (const s of SIDES) if (v.vsPlayerId[s] !== undefined && v.vsPlayerId[s] !== null && typeof v.vsPlayerId[s] !== 'string') validationError(['starting.vsPlayerId.' + s], '必须为字符串或 null');
      }
    }
    next[k] = applyMergePatch(next[k], v);
  }
  room.scene.settings = next;
  app.commit(room, { type: 'scene.change', action: 'settings', from: room.scene.current, to: room.scene.current, transition: room.scene.transition, pushCounter: room.scene.pushCounter });
  return { scene: room.scene };
}

export function patchStyle(app, room, rt, body) {
  requireBodyObj(body);
  room.style = normalizeStyle(body, room.style);
  app.commit(room, { type: 'style.update' });
  return { style: room.style };
}

export function pushRoom(app, room, rt) {
  room.scene.pushCounter += 1;
  const ev = { type: 'scene.push', from: room.scene.current, to: room.scene.current, transition: room.scene.transition, pushCounter: room.scene.pushCounter };
  app.commit(room, ev, { full: true });
  return { scene: room.scene };
}

export function postCountdown(app, room, rt, body) {
  requireBodyObj(body);
  const action = body.action;
  if (!['start', 'pause', 'resume', 'reset', 'hide'].includes(action)) validationError(['action'], 'action 无效');
  if (body.seconds !== undefined && (typeof body.seconds !== 'number' || !Number.isFinite(body.seconds) || body.seconds < 0 || body.seconds > 86400)) validationError(['seconds'], 'seconds 必须为 0-86400');
  if (body.title !== undefined && typeof body.title !== 'string') validationError(['title'], '必须为字符串');
  if (body.mode !== undefined && !['countdown', 'static'].includes(body.mode)) validationError(['mode'], '必须为 countdown|static');
  if (body.visible !== undefined && typeof body.visible !== 'boolean') validationError(['visible'], '必须为布尔值');
  const now = Date.now();
  const cd = room.countdown;
  if (body.title !== undefined) cd.title = body.title;
  if (body.mode !== undefined) cd.mode = body.mode;
  if (action === 'start') {
    cd.totalSec = body.seconds !== undefined ? body.seconds : (cd.totalSec > 0 ? cd.totalSec : 300);
    timerSet(cd, cd.totalSec, now);
    cd.visible = body.visible !== undefined ? body.visible : true;
    if (cd.mode === 'static') { cd.running = false; cd.deadlineAt = null; cd.remainMs = Math.round(cd.totalSec * 1000); cd.expired = cd.totalSec === 0; }
    else timerStart(cd, now);
  } else if (action === 'pause') {
    timerPause(cd, now);
    if (body.visible !== undefined) cd.visible = body.visible;
  } else if (action === 'resume') {
    if (cd.mode === 'static') { cd.running = false; cd.expired = false; } else timerResume(cd, now);
    if (body.visible !== undefined) cd.visible = body.visible;
  } else if (action === 'reset') {
    timerReset(cd, now);
    if (body.visible !== undefined) cd.visible = body.visible;
  } else if (action === 'hide') {
    timerReset(cd, now);
    cd.visible = false;
  }
  if (cd.mode === 'static') { cd.expired = false; cd.running = false; }
  cd.updatedAt = now;
  app.commit(room, { type: 'countdown', action, visible: cd.visible, totalSec: cd.totalSec });
  return { countdown: cd };
}

// ---------------- Music ----------------
export function patchMusic(app, room, rt, body) {
  requireBodyObj(body);
  const fields = [];
  const m = room.music;
  if (body.bgm !== undefined) {
    if (!isPlainObject(body.bgm)) fields.push({ field: 'bgm', message: '必须为对象' });
    else {
      if (body.bgm.volume !== undefined && (typeof body.bgm.volume !== 'number' || body.bgm.volume < 0 || body.bgm.volume > 1)) fields.push({ field: 'bgm.volume', message: '必须为 0-1' });
      if (body.bgm.loop !== undefined && typeof body.bgm.loop !== 'boolean') fields.push({ field: 'bgm.loop', message: '必须为布尔值' });
    }
  }
  if (body.swapDoneTrackId !== undefined) {
    if (body.swapDoneTrackId !== null && (typeof body.swapDoneTrackId !== 'string' || !findTrack(body.swapDoneTrackId))) fields.push({ field: 'swapDoneTrackId', message: '曲目不存在' });
  }
  if (body.heroVoice !== undefined) {
    if (!isPlainObject(body.heroVoice)) fields.push({ field: 'heroVoice', message: '必须为对象' });
    else {
      if (body.heroVoice.enabled !== undefined && typeof body.heroVoice.enabled !== 'boolean') fields.push({ field: 'heroVoice.enabled', message: '必须为布尔值' });
      if (body.heroVoice.volume !== undefined && (typeof body.heroVoice.volume !== 'number' || body.heroVoice.volume < 0 || body.heroVoice.volume > 1)) fields.push({ field: 'heroVoice.volume', message: '必须为 0-1' });
    }
  }
  let sceneMusic = null;
  if (body.sceneMusic !== undefined) {
    if (!isPlainObject(body.sceneMusic)) fields.push({ field: 'sceneMusic', message: '必须为对象' });
    else {
      sceneMusic = clone(m.sceneMusic);
      for (const [scene, cfg] of Object.entries(body.sceneMusic)) {
        if (!SCENES.includes(scene)) { fields.push({ field: 'sceneMusic.' + scene, message: '未知场景' }); continue; }
        if (!isPlainObject(cfg)) { fields.push({ field: 'sceneMusic.' + scene, message: '必须为对象' }); continue; }
        if (cfg.trackId !== undefined && cfg.trackId !== null && (typeof cfg.trackId !== 'string' || !findTrack(cfg.trackId))) { fields.push({ field: 'sceneMusic.' + scene + '.trackId', message: '曲目不存在' }); continue; }
        if (cfg.volume !== undefined && (typeof cfg.volume !== 'number' || cfg.volume < 0 || cfg.volume > 1)) { fields.push({ field: 'sceneMusic.' + scene + '.volume', message: '必须为 0-1' }); continue; }
        if (cfg.loop !== undefined && typeof cfg.loop !== 'boolean') { fields.push({ field: 'sceneMusic.' + scene + '.loop', message: '必须为布尔值' }); continue; }
        sceneMusic[scene] = { ...(sceneMusic[scene] || { trackId: null, volume: 0.5, loop: true }), ...cfg };
      }
    }
  }
  if (fields.length) validationError(fields);
  if (body.bgm !== undefined) {
    if (body.bgm.volume !== undefined) m.bgm.volume = body.bgm.volume;
    if (body.bgm.loop !== undefined) m.bgm.loop = body.bgm.loop;
  }
  if (sceneMusic) m.sceneMusic = sceneMusic;
  if (body.swapDoneTrackId !== undefined) m.swapDoneTrackId = body.swapDoneTrackId;
  if (body.heroVoice !== undefined) {
    if (body.heroVoice.enabled !== undefined) m.heroVoice.enabled = body.heroVoice.enabled;
    if (body.heroVoice.volume !== undefined) m.heroVoice.volume = body.heroVoice.volume;
  }
  app.commit(room, { type: 'music.update' });
  app.sendMusicStatus(room);
  return { music: m };
}

export function postMusicBgm(app, room, rt, body) {
  requireBodyObj(body);
  const actions = ['play', 'pause', 'stop', 'next', 'prev', 'select'];
  if (!actions.includes(body.action)) validationError(['action'], '必须为 play|pause|stop|next|prev|select');
  if (body.positionMs !== undefined && (typeof body.positionMs !== 'number' || !Number.isFinite(body.positionMs) || body.positionMs < 0)) validationError(['positionMs'], '必须为非负数字');
  const now = Date.now();
  const bgm = room.music.bgm;
  if (body.trackId !== undefined && body.trackId !== null) {
    if (typeof body.trackId !== 'string') validationError(['trackId'], '必须为字符串');
    if (!findTrack(body.trackId)) fail('TRACK_NOT_FOUND', '曲目不存在', { trackId: body.trackId });
  }
  const curIdx = tracks.findIndex((t) => t.id === bgm.trackId);
  const allTracks = tracks;
  const pickFrom = (idx) => allTracks[((idx % allTracks.length) + allTracks.length) % allTracks.length];
  const curAllIdx = allTracks.findIndex((t) => t.id === bgm.trackId);
  const action = body.action;
  if (action === 'pause') {
    if (bgm.playing && bgm.startedAt != null) bgm.positionMs = Math.max(0, bgm.positionMs + (now - bgm.startedAt));
    bgm.playing = false; bgm.startedAt = null;
  } else if (action === 'stop') {
    bgm.playing = false; bgm.startedAt = null; bgm.positionMs = 0;
  } else if (action === 'play') {
    if (body.trackId) { bgm.trackId = body.trackId; if (body.trackId !== (bgm._prevTrackId || bgm.trackId)) { bgm.positionMs = body.positionMs ?? 0; } }
    if (body.positionMs !== undefined) bgm.positionMs = body.positionMs;
    bgm.playing = true; bgm.startedAt = now;
  } else if (action === 'select') {
    const tid = body.trackId;
    if (!tid) validationError(['trackId'], 'select 需要 trackId');
    bgm.trackId = tid;
    bgm.positionMs = body.positionMs ?? 0;
    bgm.startedAt = now; bgm.playing = true;
  } else if (action === 'next' || action === 'prev') {
    let idx = curAllIdx < 0 ? 0 : curAllIdx;
    if (body.trackId) idx = allTracks.findIndex((t) => t.id === body.trackId);
    if (idx < 0) idx = 0;
    idx = action === 'next' ? idx + 1 : idx - 1;
    const t = pickFrom(idx);
    bgm.trackId = t.id; bgm.positionMs = body.positionMs ?? 0; bgm.startedAt = now; bgm.playing = true;
  }
  delete bgm._prevTrackId;
  app.commit(room, { type: 'music.update', action });
  app.sendMusicStatus(room);
  return { bgm };
}

export function postMusicVoice(app, room, rt, body) {
  requireBodyObj(body);
  if (typeof body.heroId !== 'string' || !body.heroId) validationError(['heroId'], 'heroId 必填');
  const hero = findHero(body.heroId);
  if (!hero) fail('HERO_NOT_FOUND', '英雄不存在', { heroId: body.heroId });
  const msg = { type: 'music.voice', room: room.code, heroId: hero.id, voiceUrl: hero.voiceUrl ?? null };
  app.broadcastTransient(room, msg, 'music.voice');
  return { heroId: hero.id, voiceUrl: hero.voiceUrl ?? null };
}

// ---------------- Scoreboard ----------------
function numField(v, field, { min = 0, allowNull = false } = {}) {
  if (v === null && allowNull) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) validationError([field], '必须为数字' + (allowNull ? '或 null' : ''));
  if (v < min) validationError([field], '不能小于 ' + min);
  return v;
}
function mergePlayerStat(stat, patch, field, { allowNew = false } = {}) {
  requireBodyObj(patch);
  const fields = [];
  for (const k of ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation']) {
    if (patch[k] !== undefined) { if (typeof patch[k] !== 'number' || !Number.isFinite(patch[k]) || patch[k] < 0) fields.push({ field: field + '.' + k, message: '必须为非负数字' }); }
  }
  if (patch.heroId !== undefined) { if (patch.heroId !== null && typeof patch.heroId !== 'string') fields.push({ field: field + '.heroId', message: '必须为字符串或 null' }); else if (typeof patch.heroId === 'string' && !findHero(patch.heroId)) fields.push({ field: field + '.heroId', message: '英雄不存在: ' + patch.heroId }); }
  if (patch.lane !== undefined && patch.lane !== null && !LANES.includes(patch.lane)) fields.push({ field: field + '.lane', message: '分路无效' });
  if (patch.items !== undefined) {
    if (!Array.isArray(patch.items) || patch.items.length > 6) fields.push({ field: field + '.items', message: '必须为长度不超过 6 的数组' });
    else if (patch.items.some((x) => x !== null && typeof x !== 'string')) fields.push({ field: field + '.items', message: '元素必须为字符串或 null' });
  }
  if (patch.level !== undefined && (!Number.isInteger(patch.level) || patch.level < 0)) fields.push({ field: field + '.level', message: '必须为非负整数' });
  if (patch.spell !== undefined && patch.spell !== null && typeof patch.spell !== 'string') fields.push({ field: field + '.spell', message: '必须为字符串或 null' });
  if (patch.playerId !== undefined && stat && patch.playerId !== stat.playerId) fields.push({ field: field + '.playerId', message: '不能修改 playerId' });
  if (fields.length) validationError(fields);
  const out = { ...stat };
  for (const k of ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation', 'lane', 'level']) if (patch[k] !== undefined) out[k] = patch[k];
  if (patch.heroId !== undefined) out.heroId = patch.heroId;
  if (patch.items !== undefined) out.items = patch.items.slice();
  if (patch.spell !== undefined) out.spell = patch.spell;
  void allowNew;
  return out;
}

export function patchScoreboard(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  const now = Date.now();
  const board = clone(game.scoreboard);
  const fields = [];
  const allowed = ['visible', 'mode', 'transform', 'clock', 'durationSec', 'paused', 'teams', 'banner'];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '字段不可修改' });
  if (fields.length) validationError(fields);
  if (body.visible !== undefined) { if (typeof body.visible !== 'boolean') validationError(['visible'], '必须为布尔值'); board.visible = body.visible; }
  if (body.mode !== undefined) { if (!['data', 'hollow'].includes(body.mode)) validationError(['mode'], '必须为 data|hollow'); board.mode = body.mode; }
  if (body.paused !== undefined) { if (typeof body.paused !== 'boolean') validationError(['paused'], '必须为布尔值'); board.paused = body.paused; }
  if (body.transform !== undefined) {
    if (!isPlainObject(body.transform)) validationError(['transform'], '必须为对象');
    for (const k of ['x', 'y', 'scale']) {
      if (body.transform[k] !== undefined) { if (typeof body.transform[k] !== 'number' || !Number.isFinite(body.transform[k])) validationError(['transform.' + k], '必须为数字'); }
    }
    if (body.transform.scale !== undefined && body.transform.scale <= 0) validationError(['transform.scale'], '必须大于 0');
    board.transform = { ...board.transform, ...body.transform };
  }
  if (body.teams !== undefined) {
    if (!isPlainObject(body.teams)) validationError(['teams'], '必须为对象');
    for (const side of Object.keys(body.teams)) {
      if (!SIDES.includes(side)) { fields.push({ field: 'teams.' + side, message: 'side 必须为 blue|red' }); continue; }
      const src = body.teams[side];
      if (!isPlainObject(src)) { fields.push({ field: 'teams.' + side, message: '必须为对象' }); continue; }
      const dst = board.teams[side];
      const sf = [];
      for (const k of ['kills', 'gold', 'towers']) {
        if (src[k] !== undefined) { if (typeof src[k] !== 'number' || !Number.isFinite(src[k]) || src[k] < 0) sf.push({ field: 'teams.' + side + '.' + k, message: '必须为非负数字' }); else dst[k] = src[k]; }
      }
      if (src.dragons !== undefined) {
        if (!isPlainObject(src.dragons)) sf.push({ field: 'teams.' + side + '.dragons', message: '必须为对象' });
        else for (const [dk, dv] of Object.entries(src.dragons)) {
          if (!Object.prototype.hasOwnProperty.call(dst.dragons, dk)) sf.push({ field: 'teams.' + side + '.dragons.' + dk, message: '未知资源' });
          else if (typeof dv !== 'number' || !Number.isFinite(dv) || dv < 0) sf.push({ field: 'teams.' + side + '.dragons.' + dk, message: '必须为非负数字' });
          else dst.dragons[dk] = dv;
        }
      }
      if (src.players !== undefined) {
        if (!Array.isArray(src.players)) sf.push({ field: 'teams.' + side + '.players', message: '必须为数组' });
        else {
          for (let i = 0; i < src.players.length; i++) {
            const pp = src.players[i];
            if (!isPlainObject(pp) || typeof pp.playerId !== 'string' || !pp.playerId) { sf.push({ field: 'teams.' + side + '.players[' + i + '].playerId', message: 'playerId 必填' }); continue; }
            let idx = dst.players.findIndex((p) => p.playerId === pp.playerId);
            if (idx < 0) {
              if (dst.players.length >= 5) { sf.push({ field: 'teams.' + side + '.players[' + i + ']', message: '选手上限 5 人' }); continue; }
              const team = gameTeam(room, game, side);
              const roster = team.players.find((p) => p.id === pp.playerId);
              const tmpl = { playerId: pp.playerId, heroId: null, lane: roster ? roster.lane : undefined, kills: 0, deaths: 0, assists: 0, gold: 0, damageDealt: 0, damageTaken: 0, damageShare: 0, participation: 0, items: [], level: 1, spell: null };
              dst.players.push(tmpl);
              idx = dst.players.length - 1;
            }
            try { dst.players[idx] = mergePlayerStat(dst.players[idx], pp, 'teams.' + side + '.players[' + i + ']'); }
            catch (e) { if (e && e.details && e.details.fields) sf.push(...e.details.fields); else throw e; }
          }
        }
      }
      if (sf.length) fields.push(...sf);
    }
  }
  if (body.clock !== undefined) {
    if (!isPlainObject(body.clock)) validationError(['clock'], '必须为对象');
    if (body.clock.running !== undefined && typeof body.clock.running !== 'boolean') validationError(['clock.running'], '必须为布尔值');
    if (body.clock.baseSec !== undefined) numField(body.clock.baseSec, 'clock.baseSec');
    if (body.clock.startedAt !== undefined && body.clock.startedAt !== null && typeof body.clock.startedAt !== 'number') validationError(['clock.startedAt'], '必须为数字或 null');
    board.clock = { ...board.clock, ...body.clock };
  }
  if (body.durationSec !== undefined) numField(body.durationSec, 'durationSec');
  if (body.banner !== undefined) {
    if (!isPlainObject(body.banner)) validationError(['banner'], '必须为对象');
    try { board.banner = mergeBanner(board.banner, body.banner); } catch (e) { if (e && e.details && e.details.fields) fields.push(...e.details.fields); else throw e; }
  }
  if (fields.length) validationError(fields);
  if (body.durationSec !== undefined) board.durationSec = body.durationSec;
  board.updatedAt = now;
  game.scoreboard = board;
  syncDuration(game.scoreboard, now);
  app.commit(room, { type: 'scoreboard.update', section: 'state' });
  return { scoreboard: game.scoreboard };
}

function mergeBanner(base, patch) {
  requireBodyObj(patch);
  const fields = [];
  const out = { ...base };
  if (patch.visible !== undefined) { if (typeof patch.visible !== 'boolean') fields.push({ field: 'banner.visible', message: '必须为布尔值' }); else out.visible = patch.visible; }
  if (patch.lane !== undefined) { if (patch.lane !== null && !LANES.includes(patch.lane)) fields.push({ field: 'banner.lane', message: '分路无效' }); else out.lane = patch.lane; }
  for (const k of ['bluePlayerId', 'redPlayerId']) if (patch[k] !== undefined) { if (patch[k] !== null && typeof patch[k] !== 'string') fields.push({ field: 'banner.' + k, message: '必须为字符串或 null' }); else out[k] = patch[k]; }
  if (patch.title !== undefined) { if (typeof patch.title !== 'string') fields.push({ field: 'banner.title', message: '必须为字符串' }); else out.title = patch.title; }
  if (patch.stats !== undefined) {
    if (!Array.isArray(patch.stats)) fields.push({ field: 'banner.stats', message: '必须为数组' });
    else {
      const stats = [];
      patch.stats.forEach((s, i) => {
        if (!isPlainObject(s)) { fields.push({ field: 'banner.stats[' + i + ']', message: '必须为对象' }); return; }
        if (typeof s.key !== 'string' || !s.key) fields.push({ field: 'banner.stats[' + i + '].key', message: 'key 必填' });
        if (typeof s.label !== 'string') fields.push({ field: 'banner.stats[' + i + '].label', message: 'label 必须为字符串' });
        for (const k of ['blue', 'red']) if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) fields.push({ field: 'banner.stats[' + i + '].' + k, message: '必须为数字' });
        if (s.unit !== undefined && typeof s.unit !== 'string') fields.push({ field: 'banner.stats[' + i + '].unit', message: '必须为字符串' });
        if (s.format !== undefined && !['number', 'percent', 'k'].includes(s.format)) fields.push({ field: 'banner.stats[' + i + '].format', message: 'format 无效' });
        stats.push({ key: s.key, label: s.label ?? '', blue: s.blue, red: s.red, ...(s.unit !== undefined ? { unit: s.unit } : {}), ...(s.format !== undefined ? { format: s.format } : {}) });
      });
      out.stats = stats;
    }
  }
  if (fields.length) validationError(fields);
  return out;
}

export function postScoreboardClock(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  const action = body.action;
  if (!['start', 'pause', 'resume', 'reset', 'set'].includes(action)) validationError(['action'], 'action 无效');
  if (body.seconds !== undefined && (typeof body.seconds !== 'number' || !Number.isFinite(body.seconds) || body.seconds < 0 || body.seconds > 864000)) validationError(['seconds'], 'seconds 必须为非负数字');
  const now = Date.now();
  const board = game.scoreboard;
  const c = board.clock;
  if (action === 'start' || action === 'resume') {
    if (!c.running) { c.running = true; c.startedAt = now; board.paused = false; }
  } else if (action === 'pause') {
    pauseScoreboard(board, now);
  } else if (action === 'reset') {
    c.running = false; c.startedAt = null; c.baseSec = 0; board.paused = false;
  } else if (action === 'set') {
    if (body.seconds === undefined) validationError(['seconds'], 'set 需要 seconds');
    const wasRunning = c.running;
    c.baseSec = body.seconds; c.startedAt = wasRunning ? now : null; c.running = wasRunning;
  }
  board.updatedAt = now;
  syncDuration(board, now);
  app.commit(room, { type: 'scoreboard.update', action, clock: clone(board.clock) });
  return { clock: board.clock, durationSec: board.durationSec };
}

function resolvePerson(room, game, side, who) {
  const team = gameTeam(room, game, side);
  const otherSide = side === 'blue' ? 'red' : 'blue';
  const otherTeam = gameTeam(room, game, otherSide);
  const out = { playerId: null, heroId: null, playerName: undefined, heroName: undefined, teamName: team.name };
  if (isPlainObject(who)) {
    if (who.playerId !== undefined && who.playerId !== null) {
      if (typeof who.playerId !== 'string') validationError(['playerId'], 'playerId 必须为字符串');
      out.playerId = who.playerId;
      const search = [team, otherTeam, room.teams.blue, room.teams.red];
      let found = null, foundTeam = null;
      for (const t of search) { const p = t.players.find((x) => x.id === who.playerId) || t.subs.find((x) => x.id === who.playerId); if (p) { found = p; foundTeam = t; break; } }
      if (found) { out.playerName = found.name; if (foundTeam) out.teamName = foundTeam.name; }
    }
    if (who.heroId !== undefined && who.heroId !== null) {
      if (typeof who.heroId !== 'string') validationError(['heroId'], 'heroId 必须为字符串');
      const h = findHero(who.heroId);
      if (!h) fail('HERO_NOT_FOUND', '英雄不存在', { heroId: who.heroId });
      out.heroId = h.id; out.heroName = h.name;
    }
  } else if (who !== undefined) validationError(['person'], '必须为对象');
  return out;
}

export function postKill(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  const side = reqSide(body.side);
  if (body.text !== undefined && typeof body.text !== 'string') validationError(['text'], '必须为字符串');
  if (body.incrementKills !== undefined && typeof body.incrementKills !== 'boolean') validationError(['incrementKills'], '必须为布尔值');
  if (body.ttlMs !== undefined && (typeof body.ttlMs !== 'number' || !Number.isFinite(body.ttlMs) || body.ttlMs < 1000 || body.ttlMs > 60000)) validationError(['ttlMs'], 'ttlMs 必须为 1000-60000');
  const ttlMs = body.ttlMs !== undefined ? Math.round(body.ttlMs) : 8000;
  const now = Date.now();
  const other = side === 'blue' ? 'red' : 'blue';
  const killer = resolvePerson(room, game, side, body.killer);
  const victim = resolvePerson(room, game, other, body.victim);
  const board = game.scoreboard;
  const kp = killer.playerName || killer.heroName || (killer.playerId || '未知');
  const vp = victim.playerName || victim.heroName || (victim.playerId || '未知');
  const text = body.text !== undefined ? body.text : ((killer.teamName ? killer.teamName + '·' : '') + kp + ' 击杀了 ' + (victim.teamName ? victim.teamName + '·' : '') + vp);
  const item = { id: genId('kill'), side, killer, victim, text, at: now, expireAt: now + ttlMs };
  if (body.incrementKills !== false) board.teams[side].kills += 1;
  board.killFeed.push(item);
  board.updatedAt = now;
  app.commit(room, { type: 'scoreboard.kill', id: item.id, side, ttlMs });
  return { item, teams: { blue: { kills: board.teams.blue.kills }, red: { kills: board.teams.red.kills } }, scoreboard: board };
}

export function deleteKill(app, room, rt, body, params) {
  const game = currentGame(room, body);
  const board = game.scoreboard;
  const killId = (params && (params.id !== undefined ? params.id : params.killId));
  const idx = board.killFeed.findIndex((k) => k.id === killId);
  if (idx < 0) return { removed: false };
  board.killFeed.splice(idx, 1);
  board.updatedAt = Date.now();
  app.commit(room, { type: 'scoreboard.kill_expired', id: killId });
  return { removed: true, id: killId };
}

export function patchBanner(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  game.scoreboard.banner = mergeBanner(game.scoreboard.banner, body);
  game.scoreboard.updatedAt = now;
  app.commit(room, { type: 'scoreboard.update', section: 'banner' });
  return { banner: game.scoreboard.banner };
}

export function patchScoreboardPlayer(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  const side = reqSide(body.side);
  if (typeof body.playerId !== 'string' || !body.playerId) validationError(['playerId'], 'playerId 必填');
  if (!isPlainObject(body.patch)) validationError(['patch'], 'patch 必须为对象');
  const board = game.scoreboard;
  const idx = board.teams[side].players.findIndex((p) => p.playerId === body.playerId);
  if (idx < 0) fail('NOT_FOUND', '选手统计不存在', { side, playerId: body.playerId });
  const next = mergePlayerStat(board.teams[side].players[idx], body.patch, 'patch');
  board.teams[side].players[idx] = next;
  board.updatedAt = Date.now();
  app.commit(room, { type: 'scoreboard.update', side, playerId: body.playerId });
  return { player: next, scoreboard: board };
}

export function postEffect(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  if (!EFFECT_TYPES.includes(body.type)) validationError(['type'], 'type 必须为 kill|dragon|baron|pause|replay|custom');
  if (body.side !== undefined && body.side !== null && !SIDES.includes(body.side)) validationError(['side'], 'side 必须为 blue|red|null');
  if (body.text !== undefined && typeof body.text !== 'string') validationError(['text'], '必须为字符串');
  let durationMs = 4000;
  if (body.durationMs !== undefined) { if (typeof body.durationMs !== 'number' || !Number.isFinite(body.durationMs) || body.durationMs < 50 || body.durationMs > 600000) validationError(['durationMs'], 'durationMs 必须为 50-600000'); durationMs = Math.round(body.durationMs); }
  const now = Date.now();
  const board = game.scoreboard;
  const item = { id: genId('fx'), type: body.type, side: body.side ?? null, ...(body.text !== undefined ? { text: body.text } : {}), at: now, durationMs };
  board.effects.push(item);
  board.updatedAt = now;
  app.commit(room, { type: 'scoreboard.effect', id: item.id, type: item.type, side: item.side, durationMs });
  return { effect: item, effects: board.effects };
}

// ---------------- Results / match / games ----------------
function recomputeMatchFromScore(room) {
  const m = room.match;
  syncScoreBySide(room);
  const need = m.winsNeeded;
  const blue = m.scoreBySide.blue, red = m.scoreBySide.red;
  if (blue >= need || red >= need) {
    const ws = blue >= need ? 'blue' : 'red';
    m.state = 'finished'; m.winnerSide = ws; m.winnerTeamId = ws === 'blue' ? room.teams.blue.id : room.teams.red.id; m.finishedAt = m.finishedAt || Date.now();
  }
  return m;
}

export function postResult(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  const side = reqSide(body.winnerSide, 'winnerSide');
  if (body.note !== undefined && typeof body.note !== 'string') validationError(['note'], '必须为字符串');
  if (body.force !== undefined && typeof body.force !== 'boolean') validationError(['force'], '必须为布尔值');
  if (game.result.winnerSide) fail('RESULT_ALREADY_RECORDED', '本局已记录结果', { gameIndex: game.index });
  if (!body.force) {
    const peakActive = !!(game.peak && game.peak.active);
    const bpDone = !!(game.bp && game.bp.phase === 'done');
    const lineupRevealed = !!(game.lineup && game.lineup.revealed);
    const complete = peakActive ? !!(game.peak.allRevealed && lineupRevealed) : (bpDone && lineupRevealed);
    if (peakActive && !complete) fail('PEAK_INCOMPLETE', '巅峰对决尚未全部揭晓，不能记录本局结果', { gameIndex: game.index, revealedLanes: game.peak.revealIndex });
    if (!complete || !(game.phase === 'playing' || game.phase === 'finished')) fail('NOT_ALL_PICKED', 'BP 尚未完成或阵容未揭晓，不能记录本局结果', { gameIndex: game.index, phase: game.phase, bpPhase: game.bp ? game.bp.phase : null, lineupRevealed });
  }
  const now = Date.now();
  const winnerTeamId = side === 'blue' ? game.blueTeamId : game.redTeamId;
  game.result = { winnerSide: side, winnerTeamId, recordedAt: now, ...(body.note !== undefined ? { note: body.note } : {}) };
  game.phase = 'finished'; game.finishedAt = now;
  room.match.score[winnerTeamId] = (room.match.score[winnerTeamId] || 0) + 1;
  syncScoreBySide(room);
  if (room.match.state === 'ongoing' && room.match.score[winnerTeamId] >= room.match.winsNeeded) {
    room.match.state = 'finished';
    room.match.winnerSide = side; room.match.winnerTeamId = winnerTeamId; room.match.finishedAt = now;
  }
  app.commit(room, { type: 'result.recorded', winnerSide: side, winnerTeamId, scoreBySide: clone(room.match.scoreBySide), matchState: room.match.state });
  return { result: game.result, match: room.match, game };
}

export function deleteResult(app, room, rt, body) {
  const game = currentGame(room, body);
  if (!game.result.winnerSide) fail('INVALID_STATE', '本局尚未记录结果');
  const prevTeamId = game.result.winnerTeamId;
  const m = room.match;
  m.score[prevTeamId] = Math.max(0, (m.score[prevTeamId] || 0) - 1);
  game.result = { winnerSide: null, winnerTeamId: null, recordedAt: null };
  game.finishedAt = null;
  if (game.bp.phase === 'done' || (game.peak.active && game.peak.allRevealed)) game.phase = 'playing';
  else game.phase = 'bp';
  if (m.state === 'finished') { m.state = 'ongoing'; m.winnerSide = null; m.winnerTeamId = null; m.finishedAt = null; }
  syncScoreBySide(room);
  app.commit(room, { type: 'result.undo', winnerSide: null, winnerTeamId: null, scoreBySide: clone(m.scoreBySide), matchState: m.state });
  return { result: game.result, match: m, game };
}

export function patchResult(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  if (!game.result.winnerSide) fail('INVALID_STATE', '本局尚未记录结果');
  if (body.winnerSide !== undefined && !SIDES.includes(body.winnerSide)) validationError(['winnerSide'], '必须为 blue|red');
  if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') validationError(['note'], '必须为字符串或 null');
  const m = room.match;
  const oldSide = game.result.winnerSide, oldTeamId = game.result.winnerTeamId;
  const newSide = body.winnerSide ?? oldSide;
  if (newSide !== oldSide) {
    const newTeamId = newSide === 'blue' ? game.blueTeamId : game.redTeamId;
    m.score[oldTeamId] = Math.max(0, (m.score[oldTeamId] || 0) - 1);
    m.score[newTeamId] = (m.score[newTeamId] || 0) + 1;
    game.result.winnerSide = newSide; game.result.winnerTeamId = newTeamId;
  }
  if (body.note !== undefined) { if (body.note === null || body.note === '') delete game.result.note; else game.result.note = body.note; }
  syncScoreBySide(room);
  const winnerScore = m.score[game.result.winnerTeamId] || 0;
  if (winnerScore >= m.winsNeeded) { m.state = 'finished'; m.winnerSide = game.result.winnerSide; m.winnerTeamId = game.result.winnerTeamId; m.finishedAt = m.finishedAt || Date.now(); }
  else if (m.state === 'finished') { m.state = 'ongoing'; m.winnerSide = null; m.winnerTeamId = null; m.finishedAt = null; }
  app.commit(room, { type: 'result.patch', winnerSide: game.result.winnerSide, winnerTeamId: game.result.winnerTeamId, scoreBySide: clone(m.scoreBySide), matchState: m.state });
  return { result: game.result, match: m, game };
}

export function postMatchFinish(app, room, rt, body) {
  if (body === undefined || body === null) body = {};
  requireBodyObj(body);
  if (body.winnerSide !== undefined && body.winnerSide !== null && !SIDES.includes(body.winnerSide)) validationError(['winnerSide'], '必须为 blue|red');
  const m = room.match;
  syncScoreBySide(room);
  let side = body.winnerSide;
  if (!side) {
    if (m.scoreBySide.blue === m.scoreBySide.red) validationError(['winnerSide'], '大比分平分，无法确定胜方，请指定 winnerSide');
    side = m.scoreBySide.blue > m.scoreBySide.red ? 'blue' : 'red';
  }
  const now = Date.now();
  m.state = 'finished'; m.winnerSide = side; m.winnerTeamId = side === 'blue' ? room.teams.blue.id : room.teams.red.id; m.finishedAt = now;
  if (body.seriesMvp !== undefined) m.seriesMvp = body.seriesMvp === null ? null : buildMvpFromInput(app, room, body.seriesMvp, { requirePlayer: true });
  recomputeMvpCount(room);
  app.commit(room, { type: 'match.finish', state: m.state, winnerSide: m.winnerSide, scoreBySide: clone(m.scoreBySide) });
  return { match: m };
}

export function patchMatch(app, room, rt, body) {
  requireBodyObj(body);
  const m = room.match;
  const fields = [];
  const allowed = ['state', 'score', 'winnerSide', 'seriesMvp', 'bo'];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '字段不可修改' });
  if (fields.length) validationError(fields);
  if (body.state !== undefined && !['ongoing', 'finished'].includes(body.state)) validationError(['state'], '必须为 ongoing|finished');
  if (body.winnerSide !== undefined && body.winnerSide !== null && !SIDES.includes(body.winnerSide)) validationError(['winnerSide'], '必须为 blue|red|null');
  if (body.bo !== undefined && !BO_VALUES.includes(body.bo)) validationError(['bo'], 'bo 无效');
  const newScore = body.score !== undefined;
  if (body.score !== undefined) {
    if (!isPlainObject(body.score)) validationError(['score'], '必须为对象');
    for (const k of Object.keys(body.score)) if (!['blue', 'red'].includes(k)) validationError(['score.' + k], '只允许 blue/red');
    for (const k of ['blue', 'red']) if (body.score[k] !== undefined && (!Number.isInteger(body.score[k]) || body.score[k] < 0)) validationError(['score.' + k], '必须为非负整数');
  }
  let seriesMvp;
  if (body.seriesMvp !== undefined) seriesMvp = body.seriesMvp === null ? null : buildMvpFromInput(app, room, body.seriesMvp, { requirePlayer: true });
  const now = Date.now();
  const bo = body.bo !== undefined ? body.bo : m.bo;
  const winsNeeded = (bo + 1) / 2;
  // Validate everything against a candidate copy first so a failed PATCH has zero side effects.
  const candScore = { ...m.score };
  for (const side of SIDES) {
    const tid = side === 'blue' ? room.teams.blue.id : room.teams.red.id;
    if (candScore[tid] === undefined) candScore[tid] = 0;
    if (newScore && body.score[side] !== undefined) candScore[tid] = body.score[side];
  }
  const maxScore = Math.max(0, ...Object.values(candScore));
  if (winsNeeded < maxScore) validationError(['bo'], 'BO 过小：胜场需求小于当前最大比分');
  const candBlueId = room.teams.blue.id, candRedId = room.teams.red.id;
  const sb = { blue: candScore[candBlueId] || 0, red: candScore[candRedId] || 0 };
  let cState = m.state, cWinnerSide = m.winnerSide, cWinnerTeamId = m.winnerTeamId, cFinishedAt = m.finishedAt;
  if (body.state === 'ongoing') { cState = 'ongoing'; cWinnerSide = null; cWinnerTeamId = null; cFinishedAt = null; }
  else if (body.state === 'finished') {
    let side = body.winnerSide ?? cWinnerSide;
    if (!side) {
      if (sb.blue === sb.red) validationError(['winnerSide'], '大比分平分，请指定 winnerSide');
      side = sb.blue > sb.red ? 'blue' : 'red';
    }
    cState = 'finished'; cWinnerSide = side; cWinnerTeamId = side === 'blue' ? candBlueId : candRedId; cFinishedAt = cFinishedAt || now;
  } else if (body.winnerSide !== undefined) {
    if (body.winnerSide === null) { cWinnerSide = null; cWinnerTeamId = null; if (cState === 'finished') { cState = 'ongoing'; cFinishedAt = null; } }
    else { cWinnerSide = body.winnerSide; cWinnerTeamId = body.winnerSide === 'blue' ? candBlueId : candRedId; }
  }
  if (body.score !== undefined && cState === 'finished' && !body.state && !body.winnerSide) {
    const wt = cWinnerSide ? (cWinnerSide === 'blue' ? candBlueId : candRedId) : null;
    if (!wt || (candScore[wt] || 0) < winsNeeded) { cState = 'ongoing'; cWinnerSide = null; cWinnerTeamId = null; cFinishedAt = null; }
  }
  // All validations passed — apply atomically.
  for (const k of Object.keys(m.score)) if (!(k in candScore)) delete m.score[k];
  Object.assign(m.score, candScore);
  m.bo = bo; m.winsNeeded = winsNeeded;
  if (body.bo !== undefined) room.bo = bo;
  syncScoreBySide(room);
  if (seriesMvp !== undefined) m.seriesMvp = seriesMvp;
  m.state = cState; m.winnerSide = cWinnerSide; m.winnerTeamId = cWinnerTeamId; m.finishedAt = cFinishedAt;
  recomputeMvpCount(room);
  app.commit(room, { type: 'match.update', state: m.state, winnerSide: m.winnerSide, scoreBySide: clone(m.scoreBySide) });
  return { match: m };
}

function buildMvpFromInput(app, room, input, { requirePlayer = false } = {}) {
  void app;
  if (!isPlainObject(input)) validationError(['mvp'], '必须为对象');
  const game = room.games[room.currentGameIndex];
  const fields = [];
  if (typeof input.playerId !== 'string' || !input.playerId) fields.push({ field: 'playerId', message: 'playerId 必填' });
  else {
    const all = [...room.teams.blue.players, ...room.teams.red.players];
    if (!all.some((p) => p.id === input.playerId)) fields.push({ field: 'playerId', message: '选手不属于任一队首发' });
  }
  if (input.heroId !== undefined && input.heroId !== null) { if (typeof input.heroId !== 'string') fields.push({ field: 'heroId', message: '必须为字符串或 null' }); else if (!findHero(input.heroId)) fields.push({ field: 'heroId', message: '英雄不存在: ' + input.heroId }); }
  if (input.title !== undefined && typeof input.title !== 'string') fields.push({ field: 'title', message: '必须为字符串' });
  if (input.stats !== undefined) {
    if (!isPlainObject(input.stats)) fields.push({ field: 'stats', message: '必须为对象' });
    else for (const [k, v] of Object.entries(input.stats)) {
      if (![...MVP_STAT_KEYS, 'kda'].includes(k)) fields.push({ field: 'stats.' + k, message: '未知统计项' });
      else if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) fields.push({ field: 'stats.' + k, message: '必须为非负数字或 null' });
    }
  }
  if (fields.length) validationError(fields);
  const now = Date.now();
  const stats = { ...emptyMvpStats() };
  if (input.stats) for (const k of MVP_STAT_KEYS) if (input.stats[k] !== undefined) stats[k] = input.stats[k];
  if (input.stats && input.stats.kda !== undefined) stats.kda = input.stats.kda;
  else if (stats.kills !== null || stats.assists !== null || stats.deaths !== null) stats.kda = round2(((stats.kills || 0) + (stats.assists || 0)) / Math.max(1, stats.deaths || 0));
  let heroId = input.heroId !== undefined ? input.heroId : mvpAutoHero(room, game, input.playerId);
  return {
    visible: true, playerId: input.playerId, heroId, title: (input.title && input.title.trim()) || '全场最佳', stats,
    mvpCount: 0, updatedAt: now,
  };
}

export function postGamesNext(app, room, rt, body) {
  if (body === undefined || body === null) body = {};
  requireBodyObj(body);
  const now = Date.now();
  if (body.swapSides !== undefined && typeof body.swapSides !== 'boolean') validationError(['swapSides'], '必须为布尔值');
  if (body.addTiebreaker !== undefined && typeof body.addTiebreaker !== 'boolean') validationError(['addTiebreaker'], '必须为布尔值');
  if (body.loserChoice !== undefined && !SIDES.includes(body.loserChoice)) validationError(['loserChoice'], '必须为 blue|red');
  if (body.note !== undefined && typeof body.note !== 'string') validationError(['note'], '必须为字符串');
  const addTiebreaker = !!body.addTiebreaker;
  if (room.match.state === 'finished' && !addTiebreaker) fail('MATCH_FINISHED', '整场比赛已结束，需先重开或使用 addTiebreaker');
  const prev = room.games[room.currentGameIndex];
  if (!prev.result.winnerSide) fail('GAME_NOT_FINISHED', '当前局尚未记录结果');
  let swap = false;
  const winnerSide = prev.result.winnerSide;
  const loserSide = winnerSide === 'blue' ? 'red' : 'blue';
  if (typeof body.swapSides === 'boolean') swap = body.swapSides;
  else {
    switch (room.rules.sideSelect) {
      case 'alternate': swap = true; break;
      case 'loser': if (body.loserChoice !== undefined) swap = body.loserChoice === winnerSide; else swap = false; break;
      case 'random': {
        if (room.rules.randomSeed === null || room.rules.randomSeed === undefined) room.rules.randomSeed = room.createdAt % 2147483647;
        const rnd = mulberry32((room.rules.randomSeed + prev.index * 104729) >>> 0);
        swap = rnd() < 0.5;
        break;
      }
      case 'host': swap = false; break;
      default: swap = false;
    }
  }
  if (swap) {
    const b = room.teams.blue; room.teams.blue = room.teams.red; room.teams.red = b;
  }
  if (addTiebreaker && room.match.state === 'finished') { room.match.state = 'ongoing'; room.match.winnerSide = null; room.match.winnerTeamId = null; room.match.finishedAt = null; }
  syncScoreBySide(room);
  const index = room.games.length;
  const number = index + 1;
  const isTiebreaker = addTiebreaker || !!prev.isTiebreaker;
  const game = createGame(room, number, room.teams.blue.id, room.teams.red.id, { isTiebreaker, now });
  if (body.note !== undefined) game.note = body.note;
  room.games.push(game);
  room.currentGameIndex = index;
  room.scene.previous = room.scene.current;
  room.scene.current = 'blank';
  room.scene.pushCounter += 1;
  rt.undo = []; rt.redo = [];
  recomputeGlobalUsed(room); projectGU(room, game); unavailableFor(room, game);
  refreshFlags(room, rt, game);
  computePostgameValidation(room, game);
  recomputeMvpCount(room);
  app.commit(room, { type: 'game.next', gameIndex: index, number, swappedSides: swap });
  return { game, match: room.match, room: room.code };
}

export function patchGame(app, room, rt, body, params) {
  const idx = Number(params.index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= room.games.length) fail('GAME_NOT_FOUND', '局不存在', { index: params.index });
  requireBodyObj(body);
  const allowed = ['isTiebreaker', 'note'];
  const fields = [];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '字段不可修改' });
  if (body.isTiebreaker !== undefined && typeof body.isTiebreaker !== 'boolean') fields.push({ field: 'isTiebreaker', message: '必须为布尔值' });
  if (body.note !== undefined && typeof body.note !== 'string') fields.push({ field: 'note', message: '必须为字符串' });
  if (fields.length) validationError(fields);
  const game = room.games[idx];
  if (body.isTiebreaker !== undefined) game.isTiebreaker = body.isTiebreaker;
  if (body.note !== undefined) game.note = body.note;
  app.commit(room, { type: 'game.update', gameIndex: idx });
  return { game };
}

// ---------------- Postgame ----------------
function pgRowFromBody(row, body, fieldPrefix, opts) {
  requireBodyObj(body);
  const fields = [];
  const allowPlayerId = !!(opts && opts.allowPlayerId);
  for (const k of Object.keys(body)) {
    if (k === 'playerId' && allowPlayerId) continue; // PATCH /postgame 以 playerId 定位行，允许回传同一 playerId
    if (!ALL_POSTGAME_PLAYER_FIELDS.includes(k)) fields.push({ field: fieldPrefix + '.' + k, message: '字段不可修改' });
  }
  const out = { ...row };
  if (Object.prototype.hasOwnProperty.call(body, 'heroId')) {
    if (body.heroId !== null && typeof body.heroId !== 'string') fields.push({ field: fieldPrefix + '.heroId', message: '必须为字符串或 null' });
    else out.heroId = body.heroId;
  }
  for (const k of POSTGAME_PLAYER_REQUIRED) {
    if (k === 'heroId' || !Object.prototype.hasOwnProperty.call(body, k)) continue;
    const v = body[k];
    if (v === null) out[k] = null;
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fields.push({ field: fieldPrefix + '.' + k, message: '必须为非负数字或 null' });
    else out[k] = v;
  }
  const optNums = ['damageShare'];
  for (const k of optNums) {
    if (!Object.prototype.hasOwnProperty.call(body, k)) continue;
    const v = body[k];
    if (v === null) out[k] = null;
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fields.push({ field: fieldPrefix + '.' + k, message: '必须为非负数字或 null' });
    else out[k] = v;
  }
  if (fields.length) validationError(fields);
  return out;
}

function pgResourcePatch(current, patch, prefix) {
  requireBodyObj(patch);
  const fields = [];
  const out = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (!RESOURCE_KEYS.includes(k)) { fields.push({ field: prefix + '.' + k, message: '未知资源字段' }); continue; }
    if (v === null) out[k] = null;
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fields.push({ field: prefix + '.' + k, message: '必须为非负数字或 null' });
    else out[k] = v;
  }
  if (fields.length) validationError(fields);
  return out;
}

export function applyPostgamePatch(room, game, body, now) {
  requireBodyObj(body);
  const allowed = ['tab', 'source', 'teams'];
  const fields = [];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '字段不可修改' });
  if (body.tab !== undefined && !['players', 'resources', 'matchup'].includes(body.tab)) fields.push({ field: 'tab', message: '必须为 players|resources|matchup' });
  if (body.source !== undefined && body.source !== null && !['manual', 'ocr'].includes(body.source)) fields.push({ field: 'source', message: '必须为 manual|ocr|null' });
  if (body.teams !== undefined && !isPlainObject(body.teams)) fields.push({ field: 'teams', message: '必须为对象' });
  if (fields.length) validationError(fields);
  const pg = game.postgame;
  const next = clone(pg.teams);
  const knownPlayers = {};
  for (const side of SIDES) knownPlayers[side] = new Set(gameTeam(room, game, side).players.map((p) => p.id));
  if (body.teams) {
    for (const side of Object.keys(body.teams)) {
      if (!SIDES.includes(side)) { fields.push({ field: 'teams.' + side, message: 'side 必须为 blue|red' }); continue; }
      const src = body.teams[side];
      if (!isPlainObject(src)) { fields.push({ field: 'teams.' + side, message: '必须为对象' }); continue; }
      for (const k of Object.keys(src)) if (!['players', 'resources'].includes(k)) fields.push({ field: 'teams.' + side + '.' + k, message: '字段不可修改' });
      if (src.players !== undefined) {
        if (!Array.isArray(src.players)) { fields.push({ field: 'teams.' + side + '.players', message: '必须为数组' }); }
        else {
          for (let i = 0; i < src.players.length; i++) {
            const pp = src.players[i];
            if (!isPlainObject(pp) || typeof pp.playerId !== 'string' || !pp.playerId) { fields.push({ field: 'teams.' + side + '.players[' + i + '].playerId', message: 'playerId 必填' }); continue; }
            if (!knownPlayers[side].has(pp.playerId)) { fields.push({ field: 'teams.' + side + '.players[' + i + '].playerId', message: '选手不属于该队首发: ' + pp.playerId }); continue; }
            let idx = next[side].players.findIndex((p) => p.playerId === pp.playerId);
            if (idx < 0) { if (next[side].players.length >= 5) { fields.push({ field: 'teams.' + side + '.players[' + i + ']', message: '选手上限 5 人' }); continue; } next[side].players.push(emptyPostgameRow(pp.playerId)); idx = next[side].players.length - 1; }
            try { next[side].players[idx] = pgRowFromBody(next[side].players[idx], pp, 'teams.' + side + '.players[' + i + ']', { allowPlayerId: true }); } catch (e) { if (e && e.details && e.details.fields) fields.push(...e.details.fields); else throw e; }
          }
        }
      }
      if (src.resources !== undefined) {
        try { next[side].resources = pgResourcePatch(next[side].resources, src.resources, 'teams.' + side + '.resources'); } catch (e) { if (e && e.details && e.details.fields) fields.push(...e.details.fields); else throw e; }
      }
    }
  }
  if (fields.length) validationError(fields);
  const prevTab = pg.tab;
  if (body.tab !== undefined) pg.tab = body.tab;
  if (body.source !== undefined) pg.source = body.source;
  pg.teams = next;
  pg.updatedAt = now;
  computePostgameValidation(room, game);
  return { tabChanged: prevTab !== pg.tab };
}

export function patchPostgame(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  const { tabChanged } = applyPostgamePatch(room, game, body, now);
  app.commit(room, { type: tabChanged ? 'postgame.tab' : 'postgame.update', tab: game.postgame.tab });
  return { postgame: game.postgame };
}

export function putPostgamePlayer(app, room, rt, body, params) {
  const game = currentGame(room, body);
  const side = reqSide(params.side);
  const now = Date.now();
  const pg = game.postgame;
  const idx = pg.teams[side].players.findIndex((p) => p.playerId === params.playerId);
  if (idx < 0) fail('NOT_FOUND', '该选手不在赛后数据中', { side, playerId: params.playerId });
  requireBodyObj(body);
  const row = {};
  for (const k of ALL_POSTGAME_PLAYER_FIELDS) row[k] = body[k] !== undefined ? body[k] : null;
  const updated = pgRowFromBody(emptyPostgameRow(params.playerId), row, 'player');
  updated.playerId = params.playerId;
  pg.teams[side].players[idx] = updated;
  pg.updatedAt = now;
  computePostgameValidation(room, game);
  app.commit(room, { type: 'postgame.update', side, playerId: params.playerId });
  return { postgame: pg };
}

export function postPostgameReset(app, room, rt, body) {
  const game = currentGame(room, body);
  if (body !== undefined && body !== null) requireBodyObj(body);
  const now = Date.now();
  const pg = game.postgame;
  const keepTab = !!(body && body.keepTab);
  if (!keepTab) pg.tab = 'players';
  for (const side of SIDES) {
    pg.teams[side].players = gameTeam(room, game, side).players.slice(0, 5).map((p) => emptyPostgameRow(p.id));
    pg.teams[side].resources = emptyResources();
  }
  pg.source = null; pg.ocr = { status: 'idle' }; pg.updatedAt = now;
  computePostgameValidation(room, game);
  app.commit(room, { type: 'postgame.update', reset: true });
  return { postgame: pg };
}

export function postPostgameOcr(app, room, rt, body) {
  void app;
  fail('OCR_UNAVAILABLE', 'OCR 服务未配置，无法识别截图（请手动填写赛后数据）');
}

// ---------------- MVP ----------------
function mvpAutoHero(room, game, playerId) {
  const lu = game.lineup;
  if (lu && lu.teams) {
    for (const side of SIDES) {
      const map = lu.teams[side] || {};
      for (const lane of LANES) {
        const e = map[lane];
        if (e && e.playerId === playerId && e.heroId) return e.heroId;
      }
    }
  }
  const team = [...gameTeam(room, game, 'blue').players, ...gameTeam(room, game, 'red').players].find((p) => p.id === playerId);
  if (!team) return null;
  return lineupHeroFor(room, game, 'blue', playerId, team.lane) || lineupHeroFor(room, game, 'red', playerId, team.lane) || null;
}

function round2(n) { return Math.round(n * 100) / 100; }

export function applyMvpPatch(room, game, body, now) {
  requireBodyObj(body);
  const allowed = ['visible', 'playerId', 'heroId', 'title', 'stats'];
  const fields = [];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) fields.push({ field: k, message: '字段不可修改' });
  if (body.visible !== undefined && typeof body.visible !== 'boolean') fields.push({ field: 'visible', message: '必须为布尔值' });
  if (body.playerId !== undefined && body.playerId !== null) {
    if (typeof body.playerId !== 'string' || !body.playerId) fields.push({ field: 'playerId', message: '必须为非空字符串或 null' });
    else {
      const all = [...gameTeam(room, game, 'blue').players, ...gameTeam(room, game, 'red').players];
      if (!all.some((p) => p.id === body.playerId)) fields.push({ field: 'playerId', message: '选手不属于当前局任一队首发' });
    }
  }
  if (body.heroId !== undefined && body.heroId !== null) {
    if (typeof body.heroId !== 'string') fields.push({ field: 'heroId', message: '必须为字符串或 null' });
    else if (!findHero(body.heroId)) fields.push({ field: 'heroId', message: '英雄不存在: ' + body.heroId });
  }
  if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') fields.push({ field: 'title', message: '必须为字符串' });
  if (body.stats !== undefined) {
    if (!isPlainObject(body.stats)) fields.push({ field: 'stats', message: '必须为对象' });
    else for (const [k, v] of Object.entries(body.stats)) {
      if (![...MVP_STAT_KEYS, 'kda'].includes(k)) fields.push({ field: 'stats.' + k, message: '未知统计项' });
      else if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) fields.push({ field: 'stats.' + k, message: '必须为非负数字或 null' });
    }
  }
  if (fields.length) validationError(fields);
  const mvp = game.mvp;
  const prevPlayerId = mvp.playerId;
  if (body.visible !== undefined) mvp.visible = body.visible;
  let playerIdChanged = false;
  if (body.playerId !== undefined) {
    if (body.playerId === null) {
      mvp.playerId = null; mvp.heroId = null; mvp.stats = emptyMvpStats();
      playerIdChanged = prevPlayerId !== null;
    } else {
      playerIdChanged = body.playerId !== prevPlayerId;
      mvp.playerId = body.playerId;
      if (playerIdChanged && body.heroId === undefined) mvp.heroId = mvpAutoHero(room, game, body.playerId);
      if (playerIdChanged) mvp.stats = emptyMvpStats();
    }
  }
  if (body.heroId !== undefined) mvp.heroId = body.heroId;
  if (body.title !== undefined) mvp.title = (body.title && body.title.trim()) || '全场最佳';
  if (body.stats !== undefined && mvp.playerId !== null) {
    for (const [k, v] of Object.entries(body.stats)) {
      if (k === 'kda') continue;
      mvp.stats[k] = v;
    }
    if (body.stats.kda !== undefined) mvp.stats.kda = body.stats.kda;
    else if (mvp.stats.kills !== null || mvp.stats.assists !== null || mvp.stats.deaths !== null) {
      mvp.stats.kda = round2(((mvp.stats.kills || 0) + (mvp.stats.assists || 0)) / Math.max(1, mvp.stats.deaths || 0));
    }
  }
  mvp.updatedAt = now;
  recomputeMvpCount(room);
  return mvp;
}

export function patchMvp(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  const mvp = applyMvpPatch(room, game, body, now);
  app.commit(room, { type: 'mvp.update', visible: mvp.visible, playerId: mvp.playerId, mvpCount: mvp.mvpCount });
  return { mvp };
}

export function postMvpSelect(app, room, rt, body) {
  const game = currentGame(room, body);
  requireBodyObj(body);
  if (typeof body.playerId !== 'string' || !body.playerId) validationError(['playerId'], 'playerId 必填');
  const now = Date.now();
  const patch = { ...body, playerId: body.playerId, visible: true };
  delete patch.gameIndex;
  const mvp = applyMvpPatch(room, game, patch, now);
  app.commit(room, { type: 'mvp.update', visible: mvp.visible, playerId: mvp.playerId, mvpCount: mvp.mvpCount });
  return { mvp };
}

export { createMvp, createPostgame, createScoreboard, createLineup, heroUnavailableReason };
