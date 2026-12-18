// Peak duel (巅峰对决) engine
import { fail, validationError, isPlainObject, LANES, SIDES, clone } from './util.mjs';
import { findHero } from './catalog.mjs';
import { gameTeam, createLineup, emptyLaneMap, syncGameFromLineup, materializePeak } from './state.mjs';
import { currentGame, clockAction } from './bp.mjs';

function recomputePeak(peak) {
  const slot = (side, lane) => (peak.slots && peak.slots[side] ? peak.slots[side][lane] : null);
  let allEntered = true;
  for (const side of SIDES) for (const lane of LANES) { const s = slot(side, lane); if (!s || !s.heroId) allEntered = false; }
  peak.allEntered = allEntered;
  const fully = (lane) => { const b = slot('blue', lane), r = slot('red', lane); return !!(b && r && b.revealed && r.revealed); };
  let count = 0;
  for (const lane of LANES) if (fully(lane)) count++;
  peak.revealIndex = count;
  peak.allRevealed = LANES.every(fully);
  peak.currentLane = peak.active ? (LANES.find((l) => !fully(l)) || null) : null;
  return peak;
}

function defaultPlayerFor(room, game, side, lane) {
  const team = gameTeam(room, game, side);
  return team.players.find((p) => p.lane === lane) || team.players[LANES.indexOf(lane)] || null;
}

function validatePlayer(room, game, side, playerId) {
  if (playerId === null || playerId === undefined) return null;
  const team = gameTeam(room, game, side);
  if (typeof playerId !== 'string' || !team.players.some((p) => p.id === playerId)) validationError(['playerId'], '选手不属于该队首发');
  return playerId;
}

function validateHero(rawHeroId, side, peak, lane) {
  if (rawHeroId === null || rawHeroId === undefined || rawHeroId === '') return null;
  if (typeof rawHeroId !== 'string') validationError(['heroId'], 'heroId 必须为字符串或 null');
  const hero = findHero(rawHeroId);
  if (!hero) fail('HERO_NOT_FOUND', '英雄不存在', { heroId: rawHeroId });
  for (const other of LANES) {
    if (other === lane) continue;
    if (peak.slots[side][other].heroId === hero.id) {
      fail('HERO_UNAVAILABLE', '同一方 5 个分路不能重复选择同一英雄', { heroId: hero.id, reason: 'peak_dup', side, lane: other });
    }
  }
  return hero.id;
}

function buildPeakLineup(room, game, peak, now) {
  const teams = { blue: emptyLaneMap(), red: emptyLaneMap() };
  for (const side of SIDES) for (const lane of LANES) {
    const s = peak.slots[side][lane];
    teams[side][lane] = { heroId: s.heroId, playerId: s.playerId };
  }
  const lu = game.lineup;
  lu.source = 'peak'; lu.revealed = true; lu.teams = teams; lu.updatedAt = now;
  void room;
  return lu;
}

export function peakEntry(app, room, rt, body) {
  const game = currentGame(room, body);
  const peak = game.peak;
  const now = Date.now();
  if (!peak.active) fail('PEAK_NOT_ACTIVE', '本局未开启巅峰对决');
  materializePeak(room, game, now);
  if (!isPlainObject(body)) validationError(['body'], '请求体必须是对象');
  const side = body.side, lane = body.lane;
  if (!SIDES.includes(side)) validationError(['side'], 'side 必须为 blue|red');
  if (!LANES.includes(lane)) validationError(['lane'], 'lane 无效');
  const slot = peak.slots[side][lane];
  if (slot.revealed) fail('PEAK_ALREADY_REVEALED', '该分路已揭晓，不能修改');
  if (peak.allRevealed) fail('PEAK_LOCKED', '巅峰对决已全部揭晓');
  if (!Object.prototype.hasOwnProperty.call(body, 'heroId')) validationError(['heroId'], 'heroId 必填（可为 null）');
  const heroId = validateHero(body.heroId, side, peak, lane);
  let playerId = slot.playerId;
  if (Object.prototype.hasOwnProperty.call(body, 'playerId')) {
    playerId = validatePlayer(room, game, side, body.playerId);
    if (playerId === null && body.playerId === undefined) playerId = slot.playerId;
  }
  if (playerId === null && heroId) {
    const p = defaultPlayerFor(room, game, side, lane);
    playerId = p ? p.id : null;
  }
  let videoUrl = slot.videoUrl;
  if (Object.prototype.hasOwnProperty.call(body, 'videoUrl')) {
    if (body.videoUrl !== null && typeof body.videoUrl !== 'string') validationError(['videoUrl'], 'videoUrl 必须为字符串或 null');
    videoUrl = body.videoUrl;
  }
  if (!heroId) { playerId = null; }
  slot.heroId = heroId; slot.playerId = heroId ? playerId : null; slot.videoUrl = videoUrl;
  recomputePeak(peak);
  app.commit(room, { type: 'peak.entry', side, lane, revealIndex: peak.revealIndex, revealed: false, allRevealed: peak.allRevealed, allEntered: peak.allEntered, videoUrl: slot.videoUrl });
  return { peak };
}

export function peakLineup(app, room, rt, body) {
  const game = currentGame(room, body);
  const peak = game.peak;
  if (!peak.active) fail('PEAK_NOT_ACTIVE', '本局未开启巅峰对决');
  materializePeak(room, game, Date.now());
  if (!isPlainObject(body)) validationError(['body'], '请求体必须是对象');
  const fields = [];
  for (const side of SIDES) {
    if (!isPlainObject(body[side])) { fields.push({ field: side, message: '必须提供 ' + side + ' 全部 5 个分路' }); continue; }
    for (const lane of LANES) {
      const e = body[side][lane];
      if (!isPlainObject(e)) { fields.push({ field: side + '.' + lane, message: '缺少分路数据' }); continue; }
      if (peak.slots[side][lane].revealed) { fields.push({ field: side + '.' + lane, message: '该分路已揭晓' }); continue; }
      if (e.heroId === null || e.heroId === undefined || e.heroId === '') { fields.push({ field: side + '.' + lane + '.heroId', message: 'heroId 不能为空' }); continue; }
      if (typeof e.heroId !== 'string') { fields.push({ field: side + '.' + lane + '.heroId', message: 'heroId 必须为字符串' }); continue; }
      if (!findHero(e.heroId)) { fields.push({ field: side + '.' + lane + '.heroId', message: '英雄不存在: ' + e.heroId }); continue; }
      if (e.videoUrl !== undefined && e.videoUrl !== null && typeof e.videoUrl !== 'string') fields.push({ field: side + '.' + lane + '.videoUrl', message: '必须为字符串或 null' });
      if (e.playerId !== undefined && e.playerId !== null && typeof e.playerId !== 'string') fields.push({ field: side + '.' + lane + '.playerId', message: '必须为字符串或 null' });
    }
    const heroes = LANES.map((l) => body[side][l] && body[side][l].heroId).filter(Boolean);
    const dup = heroes.find((h, i) => heroes.indexOf(h) !== i);
    if (dup) fail('HERO_UNAVAILABLE', '同一方 5 个分路不能重复选择同一英雄', { heroId: dup, reason: 'peak_dup', side });
  }
  if (fields.length) validationError(fields);
  const now = Date.now();
  const next = clone(peak.slots);
  for (const side of SIDES) {
    const team = gameTeam(room, game, side);
    for (const lane of LANES) {
      const e = body[side][lane];
      let pid = e.playerId !== undefined ? e.playerId : (next[side][lane].playerId);
      if (pid && !team.players.some((p) => p.id === pid)) validationError([side + '.' + lane + '.playerId'], '选手不属于该队首发');
      if (!pid) { const p = defaultPlayerFor(room, game, side, lane); pid = p ? p.id : null; }
      next[side][lane] = { lane, heroId: e.heroId, playerId: pid, videoUrl: e.videoUrl !== undefined ? e.videoUrl : next[side][lane].videoUrl, revealed: false, revealedAt: null };
    }
  }
  peak.slots = next;
  recomputePeak(peak);
  app.commit(room, { type: 'peak.entry', side: 'both', lane: null, revealIndex: peak.revealIndex, revealed: false, allRevealed: peak.allRevealed, allEntered: peak.allEntered });
  return { peak };
}

export function peakReveal(app, room, rt, body) {
  const game = currentGame(room, body);
  const peak = game.peak;
  const now = Date.now();
  if (!peak.active) fail('PEAK_NOT_ACTIVE', '本局未开启巅峰对决');
  materializePeak(room, game, now);
  let lane = body && body.lane !== undefined && body.lane !== null ? body.lane : null;
  if (lane !== null && !LANES.includes(lane)) validationError(['lane'], 'lane 无效');
  if (lane === null) {
    lane = peak.revealOrder.find((l) => !(peak.slots.blue[l].revealed && peak.slots.red[l].revealed)) || null;
    if (!lane) fail('PEAK_ALREADY_REVEALED', '全部 5 路均已揭晓');
  }
  const bs = peak.slots.blue[lane], rs = peak.slots.red[lane];
  if (bs.revealed && rs.revealed) fail('PEAK_ALREADY_REVEALED', '该分路已揭晓', { lane });
  if (!bs.heroId || !rs.heroId) {
    const missingSides = [];
    if (!bs.heroId) missingSides.push('blue');
    if (!rs.heroId) missingSides.push('red');
    fail('PEAK_INCOMPLETE', '该分路双方尚未全部录入英雄', { lane, missingSides });
  }
  bs.revealed = true; bs.revealedAt = now;
  rs.revealed = true; rs.revealedAt = now;
  recomputePeak(peak);
  let lineup = null;
  if (peak.allRevealed) {
    peak.completedAt = now;
    if (game.phase === 'pending') { game.phase = 'playing'; game.startedAt = game.startedAt || now; }
    lineup = buildPeakLineup(room, game, peak, now);
    syncGameFromLineup(room, game, now);
  }
  const videoUrl = peak.autoPlayVideo ? (bs.videoUrl || rs.videoUrl || null) : (bs.videoUrl || rs.videoUrl || null);
  app.commit(room, {
    type: 'peak.reveal', lane, revealIndex: peak.revealIndex, revealed: true, allRevealed: peak.allRevealed,
    videoUrl, blue: { heroId: bs.heroId, playerId: bs.playerId, videoUrl: bs.videoUrl }, red: { heroId: rs.heroId, playerId: rs.playerId, videoUrl: rs.videoUrl },
  });
  if (peak.allRevealed) {
    // lineup already included in same patch; return it
  }
  return { peak, lineup: game.lineup };
}

export function peakReset(app, room, rt, body) {
  const game = currentGame(room, body);
  const peak = game.peak;
  const now = Date.now();
  if (game.result && game.result.winnerSide) fail('INVALID_STATE', '本局已记录结果');
  if (peak.active) materializePeak(room, game, now);
  const clearEntries = !!(body && body.clearEntries);
  for (const side of SIDES) for (const lane of LANES) {
    const s = peak.slots[side] && peak.slots[side][lane];
    if (!s) continue;
    s.revealed = false; s.revealedAt = null;
    if (clearEntries) { s.heroId = null; s.playerId = null; s.videoUrl = null; }
  }
  peak.revealOrder = LANES.slice();
  peak.revealIndex = 0; peak.allRevealed = false; peak.startedAt = null; peak.completedAt = null;
  recomputePeak(peak);
  if (!peak.active) peak.currentLane = null;
  game.lineup = createLineup(now);
  if (game.phase === 'playing' && !(game.result && game.result.winnerSide)) { game.phase = 'pending'; game.startedAt = null; }
  peak.timer && (peak.timer = clockAction(peak.timer, 'reset', undefined, now));
  app.commit(room, { type: 'peak.reset', lane: null, revealIndex: 0, revealed: false, allRevealed: false, cleared: clearEntries });
  return { peak, lineup: game.lineup };
}

export function peakClock(app, room, rt, body) {
  const game = currentGame(room, body);
  const peak = game.peak;
  const now = Date.now();
  const action = body && body.action;
  if (!['start', 'pause', 'resume', 'reset', 'set'].includes(action)) validationError(['action'], 'action 无效');
  if (!peak.active) fail('PEAK_NOT_ACTIVE', '本局未开启巅峰对决');
  materializePeak(room, game, now);
  clockAction(peak.clock, action, body.seconds, now);
  app.commit(room, { type: 'peak.clock', action, stepIndex: game.bp.stepIndex, phase: game.phase });
  return { timer: peak.clock };
}

export { recomputePeak };
