// Room recovery is independent of HTTP, sockets and file I/O. A snapshot is
// accepted as a whole: never silently drop a room before rewriting state.json.
import { clone, genId, isPlainObject } from './util.mjs';
import { projectGlobalUsed } from './bp.mjs';
import {
  computePostgameValidation, pauseScoreboard, recomputeGlobalUsed,
  recomputeMvpCount, syncRoomDerived, unavailableFor,
} from './state.mjs';

function timestamp(value) {
  const ms = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

function pauseTimer(timer, savedAt, now) {
  if (!timer) return;
  if (timer.running) {
    const total = Math.max(0, Number(timer.totalSec) || 0) * 1000;
    const remaining = Number.isFinite(timer.deadlineAt)
      ? timer.deadlineAt - savedAt
      : timer.remainMs ?? total;
    timer.remainMs = Math.round(Math.max(0, Math.min(total, remaining)));
    timer.expired = timer.remainMs === 0;
    timer.running = false;
    timer.updatedAt = now;
  }
  timer.deadlineAt = null;
}

function restoreGame(game, savedAt, now) {
  const board = game?.scoreboard;
  if (!isPlainObject(game?.bp) || !isPlainObject(board?.clock) || !Number.isFinite(board.clock.baseSec)) {
    throw new Error('invalid game');
  }
  pauseTimer(game.bp.timer, savedAt, now);
  pauseTimer(game.peak?.clock, savedAt, now);
  if (board.clock.running) pauseScoreboard(board, savedAt);
  delete board.clock.paused; // Older builds accidentally put the flag inside clock.
  // Transient overlays expire in wall time, unlike clocks frozen at save time.
  if (Array.isArray(board.killFeed)) board.killFeed = board.killFeed.filter(k => k && k.expireAt > now);
  if (Array.isArray(board.effects)) board.effects = board.effects.filter(e => e && Number(e.at) + Number(e.durationMs) > now);
}

function restoreRoom(raw, snapshotTime, now) {
  if (typeof raw?.code !== 'string' || !raw.code.trim() || !Array.isArray(raw.games) || !raw.games.length ||
      typeof raw.name !== 'string' || typeof raw.scene?.current !== 'string') {
    throw new Error('invalid room');
  }
  const room = clone(raw);
  // Legacy snapshots lack savedAt. Never count downtime as playing time.
  const savedAt = timestamp(snapshotTime) ?? timestamp(room.updatedAt) ?? now;
  delete room.connections;
  room.code = room.code.trim().toUpperCase();
  if (!room.directorToken) room.directorToken = genId('dir', 16);
  if (!Number.isInteger(room.revision) || room.revision < 1) room.revision = 1;
  room.updatedAt = timestamp(room.updatedAt) ?? savedAt;
  if (!Number.isInteger(room.currentGameIndex) || !room.games[room.currentGameIndex]) room.currentGameIndex = 0;
  pauseTimer(room.countdown, savedAt, now);
  for (const game of room.games) restoreGame(game, savedAt, now);

  const current = room.games[room.currentGameIndex];
  syncRoomDerived(room, now);
  recomputeGlobalUsed(room);
  projectGlobalUsed(room, current);
  unavailableFor(room, current);
  if (current.postgame) computePostgameValidation(room, current);
  recomputeMvpCount(room);
  return room;
}

export function restoreRooms({ rooms, savedAt }, now = Date.now()) {
  const restored = new Map();
  for (const [index, raw] of rooms.entries()) {
    let room;
    try {
      room = restoreRoom(raw, savedAt, now);
    } catch {
      throw new Error(`state.json 的第 ${index + 1} 个房间结构异常或无法恢复`);
    }
    if (restored.has(room.code)) throw new Error(`state.json 的第 ${index + 1} 个房间号重复`);
    restored.set(room.code, room);
  }
  return restored;
}
