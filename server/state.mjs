// State builders & derivations for arena-studio
import {
  LANES, LANE_CN, SIDES, SCENES, BO_VALUES, SIDE_SELECTS, EFFECT_TYPES, TRANSITIONS,
  makeTimer, clone, isPlainObject, validationError, genId,
} from './util.mjs';
import { MUSIC_DEFAULTS, defaultSceneMusic, styleIds, DEFAULT_THEME, allowedThemeIds, heroes } from './catalog.mjs';

export const SCENE_KINDS = SCENES;
export const RESOURCE_KEYS = ['kills', 'towers', 'gold', 'tyrant', 'overlord', 'shadowTyrant', 'shadowOverlord', 'stormDragon'];
export const POSTGAME_PLAYER_REQUIRED = ['heroId', 'kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'participation'];
export const MVP_STAT_KEYS = ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];
export const ALL_POSTGAME_PLAYER_FIELDS = ['heroId', 'kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];

export const DEFAULT_RULES = {
  banCount: 0, globalBp: false, peakDuel: false, sideSelect: 'alternate', firstSide: 'blue', randomSeed: null,
  bpSeconds: 30, peakSeconds: 30,
  globalBpPolicy: { banOpponentUsed: true, reuseSelfUsed: false, pickOpponentUsed: true },
  ruleTitle: '', ruleLine1: '', ruleLine2: '', autoPlayPeakVideo: false,
};

export function defaultSceneSettings() {
  return {
    blank: { bgImage: null, bgVideo: null, showObsBackground: true, greenScreen: { enabled: false, color: '#00b140' }, overlayOpacity: 1 },
    beside: { title: '赛间休息', subtitle: '', message: '', countdownSec: 0, bgImage: null },
    starting: { eventText: '', matchText: '', badgeUrl: null, vsPlayerId: { blue: null, red: null } },
  };
}

export function defaultStyle() {
  const perScene = {};
  for (const s of SCENES) perScene[s] = 'follow';
  return { theme: DEFAULT_THEME, perScene };
}

export function validateThemeId(v, field = 'theme') {
  if (typeof v !== 'string' || !allowedThemeIds.has(v)) {
    validationError([field], '未知主题: ' + String(v));
  }
  return v;
}

export function normalizeStyle(input, base = defaultStyle()) {
  const out = clone(base || defaultStyle());
  if (base === null) out.perScene = defaultStyle().perScene;
  if (input === undefined) return out;
  if (!isPlainObject(input)) validationError(['style'], 'style 必须是对象');
  if (input.theme !== undefined) out.theme = validateThemeId(input.theme, 'style.theme');
  if (input.perScene !== undefined) {
    if (!isPlainObject(input.perScene)) validationError(['style.perScene'], 'perScene 必须是对象');
    for (const [k, v] of Object.entries(input.perScene)) {
      if (!SCENES.includes(k)) validationError(['style.perScene.' + k], '未知场景');
      if (v !== 'follow') validateThemeId(v, 'style.perScene.' + k);
      out.perScene[k] = v;
    }
  }
  return out;
}

export function normalizeRules(input, base = DEFAULT_RULES, { partial = true } = {}) {
  const out = clone(base);
  if (input === undefined) return out;
  if (!isPlainObject(input)) validationError(['rules'], 'rules 必须是对象');
  const fields = [];
  const bad = (f, m) => fields.push({ field: f, message: m });
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
  if (has('banCount')) { if (!Number.isInteger(input.banCount) || input.banCount < 0 || input.banCount > 5) bad('rules.banCount', '必须为 0-5 的整数'); else out.banCount = input.banCount; }
  for (const k of ['globalBp', 'peakDuel', 'autoPlayPeakVideo']) {
    if (has(k)) { if (typeof input[k] !== 'boolean') bad('rules.' + k, '必须为布尔值'); else out[k] = input[k]; }
  }
  if (has('sideSelect')) { if (!SIDE_SELECTS.includes(input.sideSelect)) bad('rules.sideSelect', '必须为 loser|alternate|random|host'); else out.sideSelect = input.sideSelect; }
  if (has('firstSide')) { if (!SIDES.includes(input.firstSide)) bad('rules.firstSide', '必须为 blue|red'); else out.firstSide = input.firstSide; }
  if (has('randomSeed')) { if (input.randomSeed !== null && !(Number.isInteger(input.randomSeed) && input.randomSeed >= 0 && input.randomSeed <= 2147483647)) bad('rules.randomSeed', '必须为 null 或非负整数'); else out.randomSeed = input.randomSeed; }
  for (const k of ['bpSeconds', 'peakSeconds']) {
    if (has(k)) { if (!Number.isInteger(input[k]) || input[k] < 0 || input[k] > 120) bad('rules.' + k, '必须为 0-120 的整数'); else out[k] = input[k]; }
  }
  if (has('globalBpPolicy')) {
    if (!isPlainObject(input.globalBpPolicy)) bad('rules.globalBpPolicy', '必须为对象');
    else {
      for (const k of ['banOpponentUsed', 'reuseSelfUsed', 'pickOpponentUsed']) {
        if (has.call ? Object.prototype.hasOwnProperty.call(input.globalBpPolicy, k) : false) {
          if (typeof input.globalBpPolicy[k] !== 'boolean') bad('rules.globalBpPolicy.' + k, '必须为布尔值');
          else out.globalBpPolicy[k] = input.globalBpPolicy[k];
        }
      }
    }
  }
  for (const k of ['ruleTitle', 'ruleLine1', 'ruleLine2']) {
    if (has(k)) { if (typeof input[k] !== 'string') bad('rules.' + k, '必须为字符串'); else out[k] = input[k]; }
  }
  if (fields.length) validationError(fields);
  return out;
}

// ---------------- buildSteps / rule lines ----------------
function cnShort(side) { return side === 'blue' ? '蓝' : '红'; }
function seq(count, blueFirst) {
  const first = blueFirst ? 'blue' : 'red', second = blueFirst ? 'red' : 'blue';
  const out = [];
  for (let i = 0; i < count; i++) { out.push(first); out.push(second); }
  return out;
}
function sideNames(list) { return list.map((s) => (s === 'blue' ? '蓝' : '红')).join('、'); }

export function buildSteps(banCount) {
  const steps = [];
  const pickSlots = { blue: 0, red: 0 };
  const pushBan = (side, round) => {
    const slot = steps.filter((s) => s.action === 'ban' && s.side === side).length + 1;
    steps.push({ index: 0, side, action: 'ban', slot, round, label: cnShort(side) + ' BAN' });
  };
  const pushPick = (side) => {
    pickSlots[side] += 1;
    steps.push({ index: 0, side, action: 'pick', slot: pickSlots[side], round: 1, label: cnShort(side) + ' ' + pickSlots[side] + '楼' });
  };
  if (banCount >= 1 && banCount < 4) {
    for (const side of seq(banCount, true)) pushBan(side, 1);
  } else if (banCount >= 4) {
    for (const side of seq(2, true)) pushBan(side, 1);
  }
  if (banCount < 4) {
    for (const side of ['blue', 'red', 'red', 'blue', 'blue', 'red', 'red', 'blue', 'blue', 'red']) pushPick(side);
  } else {
    for (const side of ['blue', 'red', 'red', 'blue', 'blue', 'red']) pushPick(side);
    for (const side of seq(banCount - 2, false)) pushBan(side, 2);
    for (const side of ['red', 'blue', 'blue', 'red']) pushPick(side);
  }
  return steps.map((s, i) => ({ ...s, index: i }));
}

export function rulePrefix(rule) {
  const parts = [];
  if (rule.globalBp) parts.push('全局BP');
  if (rule.peakDuel) parts.push('巅峰对决');
  return parts.length ? '本场开启' + parts.join('及') + '。' : '';
}

export function ruleLinesFor(rule) {
  if ((rule.ruleLine1 && rule.ruleLine1.trim()) || (rule.ruleLine2 && rule.ruleLine2.trim())) {
    return [rule.ruleLine1 || '', rule.ruleLine2 || ''];
  }
  const N = rule.banCount ?? 0;
  const extra = rulePrefix(rule);
  const pickSeq = '蓝方1楼，红方1、2楼，蓝方2、3楼，红方3、4楼，蓝方4、5楼，红方5楼。';
  if (N === 0) return ['本场不设禁用位，双方直接进入选择环节。', '选择顺序为' + pickSeq + extra];
  if (N < 4) return ['双方各拥有' + N + '个禁用位，按' + sideNames(seq(N, true)) + '的顺序轮流禁用。', '禁用结束后进入选择环节，顺序为' + pickSeq + extra];
  return [
    '双方各拥有' + N + '个禁用位，分两轮。第一轮按' + sideNames(seq(2, true)) + '禁用，随后选择蓝方1楼，红方1、2楼，蓝方2、3楼，红方3楼。',
    '第二轮按' + sideNames(seq(N - 2, false)) + '禁用，随后选择红方4楼，蓝方4、5楼，红方5楼。' + extra,
  ];
}

export function bpRuleFrom(room, game) {
  const r = room.rules;
  return {
    banCount: r.banCount, globalBp: r.globalBp, peakDuel: r.peakDuel, bpSeconds: r.bpSeconds,
    globalBpPolicy: clone(r.globalBpPolicy), ruleTitle: r.ruleTitle, ruleLine1: r.ruleLine1, ruleLine2: r.ruleLine2,
    ...((game && game.peak) ? {} : {}),
  };
}

export function bpRuleTitle(room, rule) {
  return (rule.ruleTitle && rule.ruleTitle.trim()) || ('BO' + room.bo);
}

// ---------------- Teams / Players ----------------
export function makePlaceholderPlayer(side, lane, index, now) {
  return {
    id: genId('ply'),
    name: (side === 'blue' ? '蓝方选手' : '红方选手') + (index + 1),
    lane,
    photoUrl: null,
    signatureHeroId: null,
    nationality: '中国',
  };
}

export function makePlaceholderTeam(side) {
  const players = LANES.map((lane, i) => makePlaceholderPlayer(side, lane, i));
  return {
    id: genId('team'),
    name: side === 'blue' ? '蓝方' : '红方',
    shortName: side === 'blue' ? '蓝' : '红',
    logoUrl: null,
    color: side === 'blue' ? '#2f8dff' : '#ff4d62',
    region: '',
    players,
    subs: [],
  };
}

export function sortPlayersByLane(players) {
  const order = new Map(LANES.map((l, i) => [l, i]));
  return players.slice().sort((a, b) => (order.get(a.lane) ?? 99) - (order.get(b.lane) ?? 99));
}

// ---------------- Game / BP / Peak / Lineup ----------------
export function createBp(room, game, now) {
  const rule = bpRuleFrom(room, game);
  const N = rule.banCount;
  const steps = buildSteps(N);
  const lines = ruleLinesFor(rule);
  const mkBans = () => {
    const arr = [];
    for (let slot = 1; slot <= N; slot++) {
      const round = N >= 4 && slot > 2 ? 2 : 1;
      arr.push({ slot, round, heroId: null, empty: false, locked: false });
    }
    return arr;
  };
  const mkPicks = () => {
    const arr = [];
    for (let slot = 1; slot <= 5; slot++) arr.push({ slot, heroId: null, playerId: null, locked: false, revealed: false });
    return arr;
  };
  const timer = makeTimer(rule.bpSeconds, now);
  timer.remainMs = 0; timer.expired = false;
  return {
    rule, phase: 'idle', steps, stepIndex: 0, totalSteps: steps.length, turn: null, timer, preselect: null,
    bans: { blue: mkBans(), red: mkBans() },
    picks: { blue: mkPicks(), red: mkPicks() },
    globalUsed: { blue: [], red: [] },
    unavailable: {},
    ruleLines: [lines[0], lines[1]],
    ruleTitle: bpRuleTitle(room, rule),
    swap: null,
    mirrored: false, canUndo: false, canRedo: false, undoCount: 0, redoCount: 0,
    startedAt: null, completedAt: null,
  };
}

export function emptyLaneMap(v) {
  const o = {};
  for (const lane of LANES) o[lane] = { heroId: (v && v[lane]?.heroId) ?? null, playerId: (v && v[lane]?.playerId) ?? null };
  return o;
}

export function createLineup(now) {
  return { source: 'bp', revealed: false, teams: { blue: emptyLaneMap(), red: emptyLaneMap() }, updatedAt: now };
}

function fullPeakSlots() {
  const mkSide = () => {
    const o = {};
    for (const lane of LANES) o[lane] = { lane, heroId: null, playerId: null, videoUrl: null, revealed: false, revealedAt: null };
    return o;
  };
  return { blue: mkSide(), red: mkSide() };
}

export function materializePeak(room, game, now = Date.now()) {
  const peak = game.peak;
  if (!peak) return null;
  const src = isPlainObject(peak.slots) ? peak.slots : {};
  const full = fullPeakSlots();
  for (const side of SIDES) {
    const existing = isPlainObject(src[side]) ? src[side] : {};
    for (const lane of LANES) {
      if (existing[lane] && typeof existing[lane] === 'object') full[side][lane] = { ...full[side][lane], ...existing[lane], lane };
    }
  }
  peak.slots = full;
  if (!Array.isArray(peak.revealOrder) || peak.revealOrder.length !== LANES.length) peak.revealOrder = LANES.slice();
  if (typeof peak.revealIndex !== 'number') peak.revealIndex = 0;
  if (typeof peak.allRevealed !== 'boolean') peak.allRevealed = false;
  if (typeof peak.allEntered !== 'boolean') peak.allEntered = false;
  if (peak.autoPlayVideo === undefined) peak.autoPlayVideo = !!(room.rules && room.rules.autoPlayPeakVideo);
  if (peak.startedAt === undefined) peak.startedAt = null;
  if (peak.completedAt === undefined) peak.completedAt = null;
  if (!peak.clock) peak.clock = makeTimer((room.rules && room.rules.peakSeconds) || 30, now);
  return peak;
}

export function createPeak(room, game, now, activeOverride) {
  const winsNeeded = room.match.winsNeeded;
  const auto = !!(room.rules.peakDuel && game.number === 2 * winsNeeded - 1);
  const active = activeOverride !== undefined ? activeOverride : auto;
  const peak = {
    active, mode: 'auto', slots: { blue: {}, red: {} },
    revealIndex: 0, currentLane: active ? LANES[0] : null,
    allRevealed: false, allEntered: false,
  };
  if (active) {
    game.peak = peak;
    materializePeak(room, game, now);
    peak.active = true;
  }
  return peak;
}

export function createTeamScore(team) {
  return {
    kills: 0, gold: 0, towers: 0,
    dragons: { tyrant: 0, overlord: 0, shadowTyrant: 0, shadowOverlord: 0, stormDragon: 0 },
    players: team.players.slice(0, 5).map((p) => ({
      playerId: p.id, heroId: null, lane: p.lane, kills: 0, deaths: 0, assists: 0, gold: 0,
      damageDealt: 0, damageTaken: 0, damageShare: 0, participation: 0, items: [],
    })),
  };
}

export function createScoreboard(room, game, now) {
  const blue = gameTeam(room, game, 'blue');
  const red = gameTeam(room, game, 'red');
  return {
    visible: false, mode: 'data', transform: { x: 0, y: 0, scale: 1 },
    clock: { running: false, baseSec: 0, startedAt: null }, durationSec: 0, paused: false,
    teams: { blue: createTeamScore(blue), red: createTeamScore(red) },
    banner: { visible: false, lane: null, bluePlayerId: null, redPlayerId: null, stats: [], title: '对位数据' },
    killFeed: [], effects: [], updatedAt: now,
  };
}

export function emptyPostgameRow(playerId) {
  return { playerId, heroId: null, kills: null, deaths: null, assists: null, gold: null, damageDealt: null, damageTaken: null, damageShare: null, participation: null };
}
export function emptyResources() {
  const o = {};
  for (const k of RESOURCE_KEYS) o[k] = null;
  return o;
}
export function createPostgame(room, game, now) {
  const blue = gameTeam(room, game, 'blue');
  const red = gameTeam(room, game, 'red');
  return {
    tab: 'players', source: null, ready: false,
    validation: { readyPages: { players: false, resources: false, matchup: false }, missing: [], canBroadcast: false, errors: [] },
    teams: {
      blue: { players: blue.players.slice(0, 5).map((p) => emptyPostgameRow(p.id)), resources: emptyResources() },
      red: { players: red.players.slice(0, 5).map((p) => emptyPostgameRow(p.id)), resources: emptyResources() },
    },
    ocr: { status: 'idle' }, updatedAt: now,
  };
}

export function emptyMvpStats() {
  return { kills: null, deaths: null, assists: null, gold: null, damageDealt: null, damageTaken: null, damageShare: null, participation: null };
}
export function createMvp(now) {
  return { visible: false, playerId: null, heroId: null, title: '全场最佳', stats: emptyMvpStats(), mvpCount: 0, updatedAt: now };
}

export function gameTeam(room, game, side) {
  const id = side === 'blue' ? game.blueTeamId : game.redTeamId;
  if (room.teams.blue.id === id) return room.teams.blue;
  if (room.teams.red.id === id) return room.teams.red;
  return side === 'blue' ? room.teams.blue : room.teams.red;
}

export function teamForSide(room, side) { return room.teams[side]; }

export function createGame(room, number, blueTeamId, redTeamId, { isTiebreaker = false, now }) {
  const game = {
    index: number - 1, number, blueTeamId, redTeamId, phase: 'pending', isTiebreaker,
    startedAt: null, finishedAt: null,
    result: { winnerSide: null, winnerTeamId: null, recordedAt: null },
    bp: null, peak: null, lineup: createLineup(now), scoreboard: null, postgame: null, mvp: createMvp(now),
  };
  game.bp = createBp(room, game, now);
  game.peak = createPeak(room, game, now);
  game.scoreboard = createScoreboard(room, game, now);
  game.postgame = createPostgame(room, game, now);
  computePostgameValidation(room, game);
  return game;
}

export function createMatch(bo, teamIds) {
  const score = {};
  for (const id of teamIds) score[id] = 0;
  return { state: 'ongoing', bo, winsNeeded: (bo + 1) / 2, score, scoreBySide: { blue: 0, red: 0 }, winnerSide: null, winnerTeamId: null, finishedAt: null, seriesMvp: null };
}

export function createRoomState({ code, now, name, eventName, stage, platform, posterUrl, bo, rules, style, teams }) {
  const room = {
    code, name, eventName, stage, platform, posterUrl, createdAt: now, updatedAt: now, revision: 1,
    bo, rules, style, teams: null, games: [], currentGameIndex: 0, globalUsed: {}, match: null,
    scene: { current: 'blank', previous: null, pushCounter: 0, transition: 'fade', settings: defaultSceneSettings() },
    countdown: Object.assign(makeTimer(0, now), { visible: false, title: '', mode: 'countdown' }),
    music: {
      bgm: { trackId: MUSIC_DEFAULTS.bgm, playing: false, volume: 0.6, loop: true, positionMs: 0, startedAt: null },
      sceneMusic: defaultSceneMusic(),
      swapDoneTrackId: MUSIC_DEFAULTS.swapDone,
      heroVoice: { enabled: true, volume: 0.8 },
    },
    connections: { director: 0, viewer: 0, overlay: 0, total: 0 },
  };
  room.teams = {
    blue: null,
    red: null,
  };
  const firstSide = rules.firstSide === 'red' ? 'red' : 'blue';
  // "首局选边 firstSide": the team given as that side plays blue in game 1, so the room's
  // current blue/red slot (and scoreBySide) must be oriented to match the first game.
  const bodyBlue = teams?.blue ? normalizeTeam(teams.blue, firstSide === 'blue' ? 'blue' : 'red', null) : null;
  const bodyRed = teams?.red ? normalizeTeam(teams.red, firstSide === 'red' ? 'blue' : 'red', null) : null;
  const curBlue = firstSide === 'blue' ? bodyBlue : bodyRed;
  const curRed = firstSide === 'blue' ? bodyRed : bodyBlue;
  room.teams.blue = curBlue || makePlaceholderTeam('blue');
  room.teams.red = curRed || makePlaceholderTeam('red');
  if (room.teams.blue.id === room.teams.red.id) room.teams.red.id = genId('team');
  room.match = createMatch(bo, [room.teams.blue.id, room.teams.red.id]);
  const g0 = createGame(room, 1, room.teams.blue.id, room.teams.red.id, { now });
  room.games.push(g0);
  room.match.score[room.teams.blue.id] = 0;
  room.match.score[room.teams.red.id] = 0;
  syncRoomDerived(room, now);
  return room;
}

export function normalizeTeam(input, side, existing) {
  if (!isPlainObject(input)) validationError(['team'], '队伍必须是对象');
  const fields = [];
  const out = existing ? clone(existing) : {
    id: genId('team'), name: '', shortName: '', logoUrl: null, color: side === 'blue' ? '#2f8dff' : '#ff4d62', region: '', players: [], subs: [],
  };
  if (input.id !== undefined) { if (typeof input.id !== 'string' || !input.id.trim()) fields.push({ field: 'id', message: '必须为非空字符串' }); else out.id = input.id.trim(); }
  if (existing && input.id === undefined) out.id = existing.id;
  if (input.name !== undefined) { if (typeof input.name !== 'string' || !input.name.trim()) fields.push({ field: 'name', message: '必须为非空字符串' }); else out.name = input.name.trim(); }
  if (input.shortName !== undefined) { if (typeof input.shortName !== 'string') fields.push({ field: 'shortName', message: '必须为字符串' }); else out.shortName = input.shortName.trim().slice(0, 4); }
  if (input.logoUrl !== undefined) { if (input.logoUrl !== null && typeof input.logoUrl !== 'string') fields.push({ field: 'logoUrl', message: '必须为字符串或 null' }); else out.logoUrl = input.logoUrl; }
  if (input.color !== undefined) { if (typeof input.color !== 'string') fields.push({ field: 'color', message: '必须为字符串' }); else out.color = input.color; }
  if (input.region !== undefined) { if (typeof input.region !== 'string') fields.push({ field: 'region', message: '必须为字符串' }); else out.region = input.region; }
  if (input.players !== undefined) {
    if (!Array.isArray(input.players)) fields.push({ field: 'players', message: '必须为数组' });
    else {
      const seen = new Set(), ids = new Set();
      const players = [];
      input.players.forEach((p, i) => {
        if (!isPlainObject(p)) { fields.push({ field: 'players[' + i + ']', message: '选手必须是对象' }); return; }
        if (typeof p.name !== 'string' || !p.name.trim()) fields.push({ field: 'players[' + i + '].name', message: '选手名不能为空' });
        if (!LANES.includes(p.lane)) fields.push({ field: 'players[' + i + '].lane', message: '分路无效: ' + String(p.lane) });
        else if (seen.has(p.lane)) fields.push({ field: 'players[' + i + '].lane', message: '分路重复: ' + p.lane });
        else seen.add(p.lane);
        const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : genId('ply');
        if (ids.has(id)) fields.push({ field: 'players[' + i + '].id', message: '选手 id 重复' });
        ids.add(id);
        players.push({
          id, name: String(p.name ?? '').trim(), lane: p.lane,
          photoUrl: p.photoUrl ?? null, signatureHeroId: p.signatureHeroId ?? null, nationality: p.nationality ?? '',
        });
      });
      if (input.players.length !== 5) fields.push({ field: 'players', message: '首发必须为 5 人' });
      out.players = sortPlayersByLane(players);
    }
  }
  if (input.subs !== undefined) {
    if (!Array.isArray(input.subs)) fields.push({ field: 'subs', message: '必须为数组' });
    else {
      out.subs = input.subs.filter(isPlainObject).map((p) => ({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : genId('ply'),
        name: String(p.name ?? '').trim(), lane: LANES.includes(p.lane) ? p.lane : 'top',
        photoUrl: p.photoUrl ?? null, signatureHeroId: p.signatureHeroId ?? null, nationality: p.nationality ?? '',
      }));
    }
  }
  if (fields.length) validationError(fields);
  return out;
}

// ---------------- Global BP & unavailable ----------------
export function recomputeGlobalUsed(room) {
  const map = {};
  const add = (teamId, heroId) => {
    if (!teamId || !heroId) return;
    if (!map[teamId]) map[teamId] = [];
    if (!map[teamId].includes(heroId)) map[teamId].push(heroId);
  };
  for (const g of room.games) {
    if (!g.bp || g.bp.phase !== 'done') continue;
    for (const side of SIDES) {
      const teamId = side === 'blue' ? g.blueTeamId : g.redTeamId;
      for (const p of g.bp.picks[side]) if (p.locked && p.heroId) add(teamId, p.heroId);
    }
  }
  for (const id of [room.teams.blue.id, room.teams.red.id]) if (!map[id]) map[id] = [];
  room.globalUsed = map;
  return map;
}

export function getHeroBannedPicked(room, game) {
  const bp = game.bp;
  const banned = new Set(), picked = new Set();
  if (bp) {
    for (const side of SIDES) {
      for (const b of bp.bans[side]) if (b.locked && b.heroId) banned.add(b.heroId);
      for (const p of bp.picks[side]) if (p.locked && p.heroId) picked.add(p.heroId);
    }
  }
  return { banned, picked };
}

export function heroUnavailableReason(room, game, heroId, side, action) {
  const bp = game.bp;
  const { banned, picked } = getHeroBannedPicked(room, game);
  if (banned.has(heroId)) return 'banned';
  if (picked.has(heroId)) return 'picked';
  const rule = bp.rule;
  if (!rule.globalBp) return null;
  const myTeamId = side === 'blue' ? game.blueTeamId : game.redTeamId;
  const oppTeamId = side === 'blue' ? game.redTeamId : game.blueTeamId;
  const myUsed = room.globalUsed[myTeamId] || [];
  const oppUsed = room.globalUsed[oppTeamId] || [];
  const pol = rule.globalBpPolicy || DEFAULT_RULES.globalBpPolicy;
  if (action === 'ban') {
    if (pol.banOpponentUsed && oppUsed.includes(heroId)) return 'global_opp_banned';
    return null;
  }
  if (!pol.reuseSelfUsed && myUsed.includes(heroId)) return 'global_self';
  if (!pol.pickOpponentUsed && oppUsed.includes(heroId)) return 'global_opp_banned';
  return null;
}

export function unavailableFor(room, game) {
  const bp = game.bp;
  const out = {};
  if (!bp) return out;
  const { banned, picked } = getHeroBannedPicked(room, game);
  for (const h of banned) out[h] = 'banned';
  for (const h of picked) if (!out[h]) out[h] = 'picked';
  if ((bp.phase === 'banning' || bp.phase === 'picking') && bp.turn) {
    const rule = bp.rule;
    const side = bp.turn.side;
    const action = bp.turn.action;
    const { banned: _b } = { banned };
    if (rule.globalBp) {
      const myTeamId = side === 'blue' ? game.blueTeamId : game.redTeamId;
      const oppTeamId = side === 'blue' ? game.redTeamId : game.blueTeamId;
      const myUsed = room.globalUsed[myTeamId] || [];
      const oppUsed = room.globalUsed[oppTeamId] || [];
      const pol = rule.globalBpPolicy || DEFAULT_RULES.globalBpPolicy;
      if (action === 'ban') {
        if (pol.banOpponentUsed) for (const h of oppUsed) if (!out[h]) out[h] = 'global_opp_banned';
      } else {
        if (!pol.reuseSelfUsed) for (const h of myUsed) if (!out[h]) out[h] = 'global_self';
        if (!pol.pickOpponentUsed) for (const h of oppUsed) if (!out[h]) out[h] = 'global_opp_banned';
      }
    }
  }
  bp.unavailable = out;
  return out;
}

// ---------------- Postgame validation ----------------
export function lineupHeroFor(room, game, side, playerId, lane) {
  const lu = game.lineup;
  if (!lu || !lu.teams || !lu.teams[side]) return null;
  const map = lu.teams[side];
  if (lane && map[lane] && map[lane].heroId) return map[lane].heroId;
  if (playerId) {
    for (const l of LANES) if (map[l] && map[l].playerId === playerId && map[l].heroId) return map[l].heroId;
  }
  return null;
}

export function computePostgameValidation(room, game) {
  const pg = game.postgame;
  const missing = [], errors = [];
  let playersReady = true, resourcesReady = true;
  void room;
  for (const side of SIDES) {
    const team = gameTeam(room, game, side);
    const pt = pg.teams[side];
    const laneOf = new Map(team.players.map((p) => [p.id, p.lane]));
    for (const row of pt.players) {
      const fields = [];
      for (const f of POSTGAME_PLAYER_REQUIRED) {
        if (f === 'heroId') {
          const eff = row.heroId ?? lineupHeroFor(room, game, side, row.playerId, laneOf.get(row.playerId));
          if (eff == null) fields.push('heroId');
        } else if (row[f] === null || row[f] === undefined) fields.push(f);
      }
      if (fields.length) {
        playersReady = false;
        const m = { page: 'players', side, playerId: row.playerId, fields };
        missing.push(m);
        if (fields.includes('heroId') && !errors.includes('缺少选手的英雄')) errors.push('缺少选手的英雄');
        if (fields.some((f) => f !== 'heroId') && !errors.includes('缺少选手的经济/输出或承伤')) errors.push('缺少选手的经济/输出或承伤');
      }
    }
    const res = pt.resources;
    const rfields = RESOURCE_KEYS.filter((k) => res[k] === null || res[k] === undefined);
    if (rfields.length) {
      resourcesReady = false;
      missing.push({ page: 'resources', side, fields: rfields });
      if (!errors.includes('资源数据不完整')) errors.push('资源数据不完整');
    }
  }
  const canBroadcast = playersReady && resourcesReady;
  if (!canBroadcast) {
    const msg = '数据不完整的页面无法播出';
    if (!errors.includes(msg)) errors.unshift(msg);
  }
  pg.validation = {
    readyPages: { players: playersReady, resources: resourcesReady, matchup: playersReady },
    missing, canBroadcast, errors,
  };
  pg.ready = canBroadcast;
  return pg.validation;
}

export function recomputeMvpCount(room) {
  const counts = {};
  for (const g of room.games) {
    const pid = g.mvp && g.mvp.playerId;
    if (pid) counts[pid] = (counts[pid] || 0) + 1;
  }
  for (const g of room.games) if (g.mvp) g.mvp.mvpCount = g.mvp.playerId ? (counts[g.mvp.playerId] || 0) : 0;
  if (room.match && room.match.seriesMvp) {
    const pid = room.match.seriesMvp.playerId;
    room.match.seriesMvp.mvpCount = pid ? (counts[pid] || 0) : 0;
  }
}

// Keep fractional seconds across pauses. Only the displayed duration is rounded.
export function pauseScoreboard(board, at) {
  const clock = board.clock;
  if (clock.running && Number.isFinite(clock.startedAt)) {
    const elapsedMs = Math.max(0, at - clock.startedAt);
    clock.baseSec = Math.max(0, clock.baseSec + elapsedMs / 1000);
  }
  clock.running = false;
  clock.startedAt = null;
  board.paused = true;
}

export function syncDuration(scoreboard, now) {
  const c = scoreboard.clock;
  if (c.running && c.startedAt != null) scoreboard.durationSec = Math.max(0, Math.floor(c.baseSec + (now - c.startedAt) / 1000));
  else scoreboard.durationSec = Math.max(0, Math.floor(c.baseSec));
  scoreboard.updatedAt = scoreboard.updatedAt || now;
  return scoreboard.durationSec;
}

export function syncScoreBySide(room) {
  const m = room.match;
  const blueId = room.teams.blue.id, redId = room.teams.red.id;
  if (m.score[blueId] === undefined) m.score[blueId] = 0;
  if (m.score[redId] === undefined) m.score[redId] = 0;
  m.scoreBySide = { blue: m.score[blueId] || 0, red: m.score[redId] || 0 };
  m.bo = room.bo;
  m.winsNeeded = (room.bo + 1) / 2;
  return m;
}

export function recomputeLineupFromBp(room, game) {
  const bp = game.bp;
  const lu = game.lineup;
  if (!bp || bp.phase !== 'done' || !bp.swap) return false;
  const teams = { blue: emptyLaneMap(), red: emptyLaneMap() };
  for (const side of SIDES) {
    const team = gameTeam(room, game, side);
    const assign = (bp.swap.assignments && bp.swap.assignments[side]) || {};
    for (const p of team.players.slice(0, 5)) {
      const heroId = assign[p.id] ?? null;
      if (heroId && teams[side][p.lane]) teams[side][p.lane] = { heroId, playerId: p.id };
    }
  }
  lu.source = 'bp'; lu.revealed = true; lu.teams = teams; lu.updatedAt = Date.now();
  return true;
}

export function syncGameFromLineup(room, game, now) {
  // propagate hero ownership into scoreboard and postgame rows when empty
  const lu = game.lineup;
  if (!lu) return;
  for (const side of SIDES) {
    const map = lu.teams[side] || {};
    const byPlayer = new Map();
    for (const lane of LANES) {
      const e = map[lane];
      if (e && e.playerId && e.heroId) byPlayer.set(e.playerId, e.heroId);
    }
    const ts = game.scoreboard?.teams?.[side];
    if (ts) {
      for (const ps of ts.players) if (byPlayer.has(ps.playerId) && byPlayer.get(ps.playerId)) { ps.heroId = ps.heroId || byPlayer.get(ps.playerId); }
    }
    const pg = game.postgame?.teams?.[side];
    if (pg) {
      for (const row of pg.players) {
        const lane = gameTeam(room, game, side).players.find((p) => p.id === row.playerId)?.lane;
        const h = byPlayer.get(row.playerId) || (lane ? map[lane]?.heroId : null);
        if (row.heroId == null && h) row.heroId = h;
      }
    }
  }
  void now;
}

export function roomSummary(room) {
  const g = room.games[room.currentGameIndex] || room.games[room.games.length - 1];
  let status = 'idle';
  if (room.match.state === 'finished') status = 'finished';
  else {
    const activeScene = room.scene.current !== 'blank' && room.scene.current !== 'beside';
    const activeGame = g && (g.phase === 'bp' || g.phase === 'playing' || g.result?.winnerSide);
    if (activeScene || activeGame) status = 'live';
  }
  return {
    code: room.code, name: room.name, eventName: room.eventName, stage: room.stage, bo: room.bo,
    teams: {
      blue: { name: room.teams.blue.name, shortName: room.teams.blue.shortName, logoUrl: room.teams.blue.logoUrl, color: room.teams.blue.color },
      red: { name: room.teams.red.name, shortName: room.teams.red.shortName, logoUrl: room.teams.red.logoUrl, color: room.teams.red.color },
    },
    score: { blue: room.match.scoreBySide.blue, red: room.match.scoreBySide.red },
    gameNumber: g ? g.number : 1, scene: room.scene.current, status, posterUrl: room.posterUrl,
    createdAt: room.createdAt, updatedAt: room.updatedAt,
  };
}

export function syncRoomDerived(room, now) {
  for (const g of room.games) {
    if (g.scoreboard) syncDuration(g.scoreboard, now || Date.now());
  }
  if (room.countdown) {
    // countdown remain updated by tick
  }
  syncScoreBySide(room);
  return room;
}
