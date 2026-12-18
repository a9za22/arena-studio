// BP engine: start, preselect, lock, empty-ban, undo/redo, swap, complete, mirror, clock, reset, set-peak
import {
  ApiError, fail, validationError, clone, isPlainObject, SIDES,
  timerSet, timerStart, timerPause, timerResume, timerReset,
} from './util.mjs';
import { findHero } from './catalog.mjs';
import {
  createBp, createLineup, bpRuleFrom, ruleLinesFor, bpRuleTitle, gameTeam,
  recomputeGlobalUsed, unavailableFor, heroUnavailableReason, recomputeLineupFromBp,
  syncGameFromLineup, emptyLaneMap, materializePeak,
} from './state.mjs';

export function currentGame(room, body, query) {
  let gi = body?.gameIndex;
  if (gi === undefined || gi === null || gi === '') {
    if (query && typeof query.get === 'function') gi = query.get('gameIndex');
    else gi = query?.gameIndex;
  }
  if (gi !== undefined && gi !== null && gi !== '') {
    const n = Number(gi);
    if (!Number.isInteger(n) || n !== room.currentGameIndex) fail('INVALID_STATE', '只能操作当前局', { currentGameIndex: room.currentGameIndex });
  }
  return room.games[room.currentGameIndex];
}

export function projectGlobalUsed(room, game) {
  const bp = game.bp;
  if (!bp) return;
  bp.globalUsed = {
    blue: (room.globalUsed[game.blueTeamId] || []).slice(),
    red: (room.globalUsed[game.redTeamId] || []).slice(),
  };
}

export function refreshUndoFlags(room, rt, game) {
  const bp = game.bp;
  const undoN = rt.undo.filter((e) => e.gameIndex === game.index).length;
  const redoN = rt.redo.filter((e) => e.gameIndex === game.index).length;
  bp.canUndo = undoN > 0; bp.canRedo = redoN > 0; bp.undoCount = undoN; bp.redoCount = redoN;
  return bp;
}

function pushUndo(room, rt, game) {
  rt.undo.push({ gameIndex: game.index, bp: clone(game.bp), lineup: clone(game.lineup), gamePhase: game.phase });
  if (rt.undo.length > 200) rt.undo.shift();
  rt.redo = [];
}

function turnOf(step) { return step ? { side: step.side, action: step.action, slot: step.slot, round: step.round } : null; }

function resetStepTimer(bp, now, { run = true } = {}) {
  timerSet(bp.timer, bp.rule.bpSeconds, now);
  bp.timer.remainMs = bp.rule.bpSeconds * 1000;
  bp.timer.expired = false;
  if (run && bp.rule.bpSeconds > 0) timerStart(bp.timer, now);
  return bp.timer;
}

function advanceStep(room, game, now) {
  const bp = game.bp;
  bp.stepIndex += 1;
  // 清空 preselect：用删除键而非显式 null，使 RFC7386 稀疏 merge patch（null=删键）
  // 在 WS/HTTP 两端保持一致（否则对象→null 的转换无法用普通 merge patch 表达，
  // 会迫使整个 games 回退为数组全量替换）。HTTP/前端对缺失键与 null 等价处理。
  delete bp.preselect;
  if (bp.stepIndex >= bp.totalSteps) {
    bp.phase = 'swapping'; bp.turn = null;
    bp.swap = { stage: 'swapping', blueConfirmed: false, redConfirmed: false, assignments: { blue: null, red: null } };
    timerSet(bp.timer, bp.rule.bpSeconds, now);
    bp.timer.remainMs = 0; bp.timer.expired = false;
    game.lineup.revealed = false;
  } else {
    const step = bp.steps[bp.stepIndex];
    bp.phase = step.action === 'ban' ? 'banning' : 'picking';
    bp.turn = turnOf(step);
    resetStepTimer(bp, now, { run: true });
  }
}

function heroError(reason, heroId, action) {
  if (reason === 'global_opp_banned' && action === 'ban') fail('GLOBAL_BAN_FORBIDDEN', '该英雄已被对手在之前的对局中使用，全局 BP 下不可禁用', { heroId, reason });
  if (reason === 'global_self' || reason === 'global_opp_banned') fail('GLOBAL_PICK_FORBIDDEN', '全局 BP 限制：该英雄不可选择', { heroId, reason });
  fail('HERO_UNAVAILABLE', '英雄不可用', { heroId, reason });
}

export function requireRoster(room, game) {
  for (const side of SIDES) {
    const team = gameTeam(room, game, side);
    const players = team.players || [];
    if (players.length !== 5) fail('ROSTER_INCOMPLETE', '队伍首发未填满 5 人', { side, count: players.length });
    const ids = new Set();
    for (const p of players) {
      if (!p.name || !p.name.trim() || !p.id || ids.has(p.id)) fail('ROSTER_INCOMPLETE', '队伍选手信息不完整', { side });
      ids.add(p.id);
    }
  }
}

export function bpStart(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (game.peak && game.peak.active) fail('ILLEGAL_TRANSITION', '本局为巅峰对决，请使用巅峰对决流程', { reason: 'peak_active' });
  if (game.phase !== 'pending' || bp.phase !== 'idle') fail('ALREADY_STARTED', 'BP 已开始', { phase: bp.phase, gamePhase: game.phase });
  if (game.result && game.result.winnerSide) fail('ALREADY_STARTED', '本局已记录结果');
  requireRoster(room, game);
  bp.phase = bp.steps[0].action === 'ban' ? 'banning' : 'picking';
  bp.stepIndex = 0;
  bp.turn = turnOf(bp.steps[0]);
  bp.startedAt = now; bp.completedAt = null; bp.preselect = null; bp.swap = null;
  bp.mirrored = bp.mirrored || false;
  resetStepTimer(bp, now, { run: true });
  game.phase = 'bp'; game.startedAt = game.startedAt || now;
  rt.undo = []; rt.redo = [];
  recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
  refreshUndoFlags(room, rt, game);
  const ev = { type: 'bp.start', side: bp.turn.side, action: bp.turn.action, stepIndex: 0, phase: bp.phase };
  app.commit(room, ev);
  return { bp };
}

export function bpPreselect(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.phase !== 'banning' && bp.phase !== 'picking') fail('NOT_STARTED', 'BP 尚未开始');
  if (!bp.turn) fail('TURN_MISMATCH', '当前没有行动回合');
  if (!isPlainObject(body) || typeof body.heroId !== 'string' || !body.heroId) validationError(['heroId'], 'heroId 必填');
  const hero = findHero(body.heroId);
  if (!hero) fail('HERO_NOT_FOUND', '英雄不存在', { heroId: body.heroId });
  const reason = heroUnavailableReason(room, game, hero.id, bp.turn.side, bp.turn.action);
  if (reason) fail('HERO_UNAVAILABLE', '英雄不可用', { heroId: hero.id, reason });
  if (bp.preselect && bp.preselect.heroId === hero.id && bp.preselect.stepIndex === bp.stepIndex && bp.preselect.side === bp.turn.side) {
    return { preselect: bp.preselect, stepIndex: bp.stepIndex };
  }
  bp.preselect = { side: bp.turn.side, heroId: hero.id, stepIndex: bp.stepIndex, selectedAt: now };
  app.commit(room, { type: 'bp.preselect', side: bp.turn.side, stepIndex: bp.stepIndex, slot: bp.turn.slot, heroId: hero.id });
  return { preselect: bp.preselect, stepIndex: bp.stepIndex };
}

export function bpPreselectClear(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  if (!bp.preselect) return { preselect: null, stepIndex: bp.stepIndex };
  const prev = bp.preselect;
  delete bp.preselect;
  app.commit(room, { type: 'bp.preselect', side: prev.side, stepIndex: bp.stepIndex, slot: bp.turn?.slot, heroId: null, cleared: true });
  return { preselect: null, stepIndex: bp.stepIndex };
}

export function bpLock(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.phase !== 'banning' && bp.phase !== 'picking') {
    if (bp.phase === 'swapping' || bp.phase === 'done') fail('TURN_MISMATCH', 'BP 已结束，无待锁定回合', { phase: bp.phase });
    fail('NOT_STARTED', 'BP 尚未开始');
  }
  if (!bp.turn) fail('TURN_MISMATCH', '当前没有行动回合');
  const turn = bp.turn;
  const heroId = (body && body.heroId !== undefined && body.heroId !== null) ? body.heroId : (bp.preselect ? bp.preselect.heroId : null);
  if (!heroId || typeof heroId !== 'string') validationError(['heroId'], '需要 heroId 或先 preselect');
  const hero = findHero(heroId);
  if (!hero) fail('HERO_NOT_FOUND', '英雄不存在', { heroId });
  const reason = heroUnavailableReason(room, game, hero.id, turn.side, turn.action);
  if (reason) heroError(reason, hero.id, turn.action);
  const side = turn.side;
  const team = gameTeam(room, game, side);
  let playerId = null;
  if (turn.action === 'pick') {
    if (body && body.playerId !== undefined && body.playerId !== null) {
      if (typeof body.playerId !== 'string') validationError(['playerId'], 'playerId 必须为字符串');
      if (!team.players.some((p) => p.id === body.playerId)) validationError(['playerId'], '选手不属于该队首发');
      const used = bp.picks[side].some((p) => p.locked && p.playerId === body.playerId);
      if (used) validationError(['playerId'], '该选手已在本局选择过英雄');
      playerId = body.playerId;
    } else {
      const p = team.players[turn.slot - 1];
      if (!p) fail('ROSTER_INCOMPLETE', '队伍选手不足');
      if (bp.picks[side].some((x) => x.locked && x.playerId === p.id)) {
        // fallback to first unused player
        const alt = team.players.find((x) => !bp.picks[side].some((q) => q.locked && q.playerId === x.id));
        if (!alt) fail('ROSTER_INCOMPLETE', '没有可用选手');
        playerId = alt.id;
      } else playerId = p.id;
    }
  }
  pushUndo(room, rt, game);
  if (turn.action === 'ban') {
    const slot = bp.bans[side][turn.slot - 1];
    if (!slot) fail('INVALID_STATE', '禁用位不存在');
    bp.bans[side][turn.slot - 1] = { slot: turn.slot, round: slot.round, heroId: hero.id, empty: false, locked: true, createdAt: now };
    advanceStep(room, game, now);
    refreshUndoFlags(room, rt, game);
    const idx = bp.stepIndex;
    recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
    const ev = { type: 'bp.ban', side, stepIndex: idx, slot: turn.slot, heroId: hero.id, round: slot.round, phase: bp.phase, nextTurn: bp.turn };
    app.commit(room, ev);
  } else {
    bp.picks[side][turn.slot - 1] = { slot: turn.slot, heroId: hero.id, playerId, locked: true, revealed: false, createdAt: now };
    advanceStep(room, game, now);
    refreshUndoFlags(room, rt, game);
    recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
    const ev = { type: 'bp.lock', side, stepIndex: bp.stepIndex, slot: turn.slot, heroId: hero.id, playerId, round: 1, phase: bp.phase, nextTurn: bp.turn };
    app.commit(room, ev);
  }
  if (bp.phase === 'swapping' || bp.phase === 'done') return { bp, ...(game.lineup ? { lineup: game.lineup } : {}) };
  return { bp };
}

export function bpEmptyBan(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.phase !== 'banning' && bp.phase !== 'picking') fail('NOT_STARTED', 'BP 尚未开始');
  if (!bp.turn) fail('TURN_MISMATCH', '当前没有行动回合');
  if (bp.turn.action !== 'ban') fail('NOT_BAN_STEP', '当前不是禁用回合');
  const turn = bp.turn;
  const side = turn.side;
  pushUndo(room, rt, game);
  bp.bans[side][turn.slot - 1] = { slot: turn.slot, round: turn.round, heroId: null, empty: true, locked: true, createdAt: now };
  advanceStep(room, game, now);
  refreshUndoFlags(room, rt, game);
  unavailableFor(room, game);
  app.commit(room, { type: 'bp.empty_ban', side, stepIndex: bp.stepIndex, slot: turn.slot, round: turn.round, phase: bp.phase });
  return { bp };
}

function restoreSnapshot(room, game, entry, now) {
  game.bp = entry.bp;
  game.lineup = entry.lineup;
  game.phase = entry.gamePhase;
  const bp = game.bp;
  if (bp.phase === 'banning' || bp.phase === 'picking') {
    resetStepTimer(bp, now, { run: true });
  } else {
    timerSet(bp.timer, bp.rule.bpSeconds, now);
    bp.timer.remainMs = 0; bp.timer.expired = false;
  }
  recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
  syncGameFromLineup(room, game, now);
}

export function bpUndo(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  if (game.result && game.result.winnerSide) fail('INVALID_STATE', '本局已记录结果，无法撤回 BP');
  const bp = game.bp;
  if (bp.phase === 'idle') fail('NOTHING_TO_UNDO', '没有可撤回的操作');
  if (!rt.undo.length) fail('NOTHING_TO_UNDO', '没有可撤回的操作');
  const entry = rt.undo[rt.undo.length - 1];
  if (entry.gameIndex !== game.index) fail('NOTHING_TO_UNDO', '没有可撤回的操作');
  rt.undo.pop();
  rt.redo.push({ gameIndex: game.index, bp: clone(game.bp), lineup: clone(game.lineup), gamePhase: game.phase });
  if (rt.redo.length > 200) rt.redo.shift();
  restoreSnapshot(room, game, entry, now);
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.undo', stepIndex: game.bp.stepIndex, phase: game.bp.phase, mirrored: game.bp.mirrored });
  return { bp: game.bp };
}

export function bpRedo(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  if (game.result && game.result.winnerSide) fail('INVALID_STATE', '本局已记录结果，无法重做 BP');
  if (!rt.redo.length) fail('NOTHING_TO_REDO', '没有可重做的操作');
  const entry = rt.redo[rt.redo.length - 1];
  if (entry.gameIndex !== game.index) fail('NOTHING_TO_REDO', '没有可重做的操作');
  rt.redo.pop();
  rt.undo.push({ gameIndex: game.index, bp: clone(game.bp), lineup: clone(game.lineup), gamePhase: game.phase });
  if (rt.undo.length > 200) rt.undo.shift();
  restoreSnapshot(room, game, entry, now);
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.redo', stepIndex: game.bp.stepIndex, phase: game.bp.phase, mirrored: game.bp.mirrored });
  return { bp: game.bp };
}

export function bpReset(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  if (game.result && game.result.winnerSide) fail('INVALID_STATE', '本局已记录结果，需先删除结果', { gameIndex: game.index });
  const fresh = createBp(room, game, now);
  fresh.mirrored = game.bp.mirrored;
  game.bp = fresh;
  game.phase = 'pending';
  game.startedAt = null; game.finishedAt = null;
  game.lineup = createLineup(now);
  game.lineup.manual = null;
  rt.undo = []; rt.redo = [];
  recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.reset', stepIndex: 0, phase: 'idle' });
  return { bp: game.bp, lineup: game.lineup };
}

export function bpMirror(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const next = (body && typeof body.mirrored === 'boolean') ? body.mirrored : !bp.mirrored;
  if (next === bp.mirrored) return { bp };
  bp.mirrored = next;
  app.commit(room, { type: 'bp.mirror', stepIndex: bp.stepIndex, phase: bp.phase, mirrored: bp.mirrored });
  return { bp };
}

function defaultAssignments(room, game, side) {
  const bp = game.bp;
  const team = gameTeam(room, game, side);
  const out = {};
  const players = team.players.slice(0, 5);
  for (let i = 0; i < 5; i++) {
    const p = bp.picks[side][i];
    if (!p || !p.locked || !p.heroId) fail('NOT_ALL_PICKED', '尚未完成全部选择');
    out[players[i].id] = p.heroId;
  }
  return out;
}

function validateAssignments(room, game, side, assignments) {
  const bp = game.bp;
  const team = gameTeam(room, game, side);
  if (!isPlainObject(assignments)) fail('INVALID_SWAP_ASSIGNMENT', 'assignments 必须为 {playerId: heroId} 对象');
  const pids = team.players.slice(0, 5).map((p) => p.id);
  const heroIds = bp.picks[side].map((p) => p.heroId);
  if (heroIds.some((h) => !h)) fail('NOT_ALL_PICKED', '尚未完成全部选择');
  const keys = Object.keys(assignments);
  if (keys.length !== 5 || pids.some((id) => !keys.includes(id))) fail('INVALID_SWAP_ASSIGNMENT', 'assignments 的选手集合必须等于本方 5 名首发');
  const values = keys.map((k) => assignments[k]);
  for (const v of values) if (typeof v !== 'string') fail('INVALID_SWAP_ASSIGNMENT', '英雄 id 必须为字符串');
  const vs = new Set(values), hs = new Set(heroIds);
  if (vs.size !== 5 || hs.size !== 5 || [...hs].some((h) => !vs.has(h))) fail('INVALID_SWAP_ASSIGNMENT', 'assignments 的英雄集合必须等于本方已选 5 个英雄（双射）');
  const out = {};
  for (const id of pids) out[id] = assignments[id];
  return out;
}

function requireSwap(bp) {
  if (bp.phase === 'done' || bp.phase === 'idle' || bp.phase === 'banning' || bp.phase === 'picking') {
    if (bp.stepIndex < bp.totalSteps || bp.phase === 'idle' || bp.phase === 'banning' || bp.phase === 'picking') fail('NOT_ALL_PICKED', '尚未完成全部 10 个选择');
    fail('NOT_SWAPPING', '当前不在交换阶段');
  }
  if (bp.phase !== 'swapping' || !bp.swap) fail('NOT_SWAPPING', '当前不在交换阶段');
}

function finalizeSwap(room, game, now) {
  const bp = game.bp, swap = bp.swap;
  for (const side of SIDES) {
    if (!swap.assignments[side]) swap.assignments[side] = defaultAssignments(room, game, side);
    swap[side + 'Confirmed'] = true;
    for (const p of bp.picks[side]) p.revealed = true;
  }
  swap.stage = 'done';
  bp.phase = 'done';
  bp.turn = null; bp.preselect = null;
  bp.completedAt = now;
  recomputeLineupFromBp(room, game);
  game.lineup.updatedAt = now;
  if (game.phase === 'bp' || game.phase === 'pending') game.phase = 'playing';
  game.startedAt = game.startedAt || now;
  recomputeGlobalUsed(room); projectGlobalUsed(room, game);
  syncGameFromLineup(room, game, now);
}

export function bpSwap(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.phase !== 'swapping') {
    if (bp.stepIndex < bp.totalSteps) fail('NOT_ALL_PICKED', '尚未完成全部 10 个选择');
    fail('NOT_SWAPPING', '当前不在交换阶段');
  }
  if (!body || !SIDES.includes(body.side)) validationError(['side'], 'side 必须为 blue|red');
  const side = body.side;
  const normalized = validateAssignments(room, game, side, body.assignments);
  pushUndo(room, rt, game);
  const swap = bp.swap;
  swap.assignments[side] = normalized;
  swap[side + 'Confirmed'] = false;
  const other = side === 'blue' ? 'red' : 'blue';
  swap.stage = swap[other + 'Confirmed'] ? other + '_confirmed' : 'swapping';
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.swap', side, stage: swap.stage, revealed: game.lineup.revealed });
  return { swap, bp };
}

export function bpSwapConfirm(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.stepIndex < bp.totalSteps) fail('NOT_ALL_PICKED', '尚未完成全部 10 个选择');
  if (bp.phase !== 'swapping' || !bp.swap) fail('NOT_SWAPPING', '当前不在交换阶段');
  if (!body || !SIDES.includes(body.side)) validationError(['side'], 'side 必须为 blue|red');
  const side = body.side;
  const swap = bp.swap;
  if (swap[side + 'Confirmed']) {
    // idempotent; if both confirmed but phase still swapping, finalize
    if (swap.blueConfirmed && swap.redConfirmed) {
      pushUndo(room, rt, game);
      finalizeSwap(room, game, now);
      refreshUndoFlags(room, rt, game);
      app.commit(room, { type: 'bp.complete', side, stage: 'done', revealed: true });
      return { bp, lineup: game.lineup };
    }
    return { bp, lineup: game.lineup };
  }
  pushUndo(room, rt, game);
  if (!swap.assignments[side]) swap.assignments[side] = defaultAssignments(room, game, side);
  swap[side + 'Confirmed'] = true;
  if (swap.blueConfirmed && swap.redConfirmed) {
    finalizeSwap(room, game, now);
    refreshUndoFlags(room, rt, game);
    app.commit(room, { type: 'bp.complete', side, stage: 'done', revealed: true });
    return { bp, lineup: game.lineup };
  }
  swap.stage = side + '_confirmed';
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.swap_confirm', side, stage: swap.stage, revealed: game.lineup.revealed });
  return { bp, lineup: game.lineup };
}

export function bpSwapComplete(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  if (bp.stepIndex < bp.totalSteps) fail('NOT_ALL_PICKED', '尚未完成全部 10 个选择');
  if (bp.phase !== 'swapping' || !bp.swap) fail('NOT_SWAPPING', '当前不在交换阶段');
  pushUndo(room, rt, game);
  finalizeSwap(room, game, now);
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'bp.complete', stage: 'done', revealed: true });
  return { bp, lineup: game.lineup };
}

export function clockAction(timer, action, seconds, now, { runningRequired = false } = {}) {
  switch (action) {
    case 'start':
      if (timer.totalSec <= 0) timer.totalSec = 30;
      timerSet(timer, timer.totalSec, now);
      timerStart(timer, now);
      break;
    case 'pause': timerPause(timer, now); break;
    case 'resume': timerResume(timer, now); break;
    case 'reset': timerReset(timer, now); break;
    case 'set': {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0 || seconds > 86400) validationError(['seconds'], 'seconds 必须为 0-86400 的数字');
      timerSet(timer, seconds, now);
      break;
    }
    default: validationError(['action'], 'action 必须为 start|pause|resume|reset|set');
  }
  void runningRequired;
  return timer;
}

export function bpClock(app, room, rt, body) {
  const game = currentGame(room, body);
  const bp = game.bp;
  const now = Date.now();
  const action = body && body.action;
  if (!['start', 'pause', 'resume', 'reset', 'set'].includes(action)) validationError(['action'], 'action 无效');
  if (action === 'start' && !bp.turn) fail('INVALID_STATE', '当前无进行中的步骤');
  if (action === 'start' && bp.timer.running) return { timer: bp.timer };
  if (action === 'resume' && (bp.timer.running || bp.timer.remainMs === 0)) { if (!bp.timer.running && bp.timer.remainMs === 0) fail('INVALID_STATE', '计时已归零，请先 reset 或 start'); return { timer: bp.timer }; }
  clockAction(bp.timer, action, body.seconds, now);
  app.commit(room, { type: 'bp.clock', action, stepIndex: bp.stepIndex, phase: bp.phase });
  return { timer: bp.timer };
}

export function setPeakMode(app, room, rt, body) {
  const game = currentGame(room, body);
  const now = Date.now();
  if (game.result && game.result.winnerSide) fail('INVALID_STATE', '本局已记录结果');
  if (game.bp.phase !== 'idle' || game.phase !== 'pending') fail('PEAK_LOCKED', 'BP 已开始或已结束，无法切换巅峰对决');
  if (!body || typeof body.active !== 'boolean') validationError(['active'], 'active 必须为布尔值');
  const peak = game.peak;
  if (body.active) {
    peak.active = true; peak.mode = 'manual';
    materializePeak(room, game, now);
    peak.startedAt = peak.startedAt || now;
    peak.currentLane = peak.revealOrder.find((l) => !peak.slots.blue[l].revealed && !peak.slots.red[l].revealed) || null;
    // clear bp in-progress state
    const fresh = createBp(room, game, now);
    fresh.mirrored = game.bp.mirrored;
    game.bp = fresh;
    game.lineup = createLineup(now);
    game.phase = 'pending';
  } else {
    const auto = !!(room.rules.peakDuel && game.number === 2 * room.match.winsNeeded - 1);
    peak.mode = 'auto';
    peak.active = auto;
    if (!auto) { peak.currentLane = null; peak.startedAt = null; }
  }
  rt.undo = []; rt.redo = [];
  recomputeGlobalUsed(room); projectGlobalUsed(room, game); unavailableFor(room, game);
  refreshUndoFlags(room, rt, game);
  app.commit(room, { type: 'peak.set', active: peak.active, mode: peak.mode });
  return { peak };
}

export function snapshotRuleRebuild(room, game, now) {
  // rebuild idle BP after rules patch
  const mirrored = game.bp?.mirrored || false;
  const fresh = createBp(room, game, now);
  fresh.mirrored = mirrored;
  game.bp = fresh;
  if (game.phase === 'pending') {
    // recompute peak auto state only if not manual
    if (game.peak && game.peak.mode === 'auto') {
      const auto = !!(room.rules.peakDuel && game.number === 2 * room.match.winsNeeded - 1);
      game.peak.active = auto;
      if (auto) materializePeak(room, game, now);
      game.peak.currentLane = auto ? (game.peak.revealOrder.find((l) => !game.peak.slots.blue[l].revealed && !game.peak.slots.red[l].revealed) || null) : null;
      if (auto) game.peak.startedAt = game.peak.startedAt || now;
    }
    game.lineup = createLineup(now);
  }
  return fresh;
}

export function bpRuleInfo(room, game) {
  void room; void game; void bpRuleFrom; void ruleLinesFor; void bpRuleTitle; void emptyLaneMap;
}
