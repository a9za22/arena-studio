// Flow helpers shared by API tests (zero deps)
import { eq, deepEq, errIs, assert, LANES, sleep, waitFor } from './harness.mjs';

export const CN = (side) => (side === 'blue' ? '蓝' : '红');

// Contract §5.7 buildSteps reference implementation (independent re-implementation for expectations)
export function expectedSteps(banCount) {
  const steps = [];
  const pickSlots = { blue: 0, red: 0 };
  const pushBan = (side, round) => {
    const slot = steps.filter((s) => s.action === 'ban' && s.side === side).length + 1;
    steps.push({ index: 0, side, action: 'ban', slot, round, label: CN(side) + ' BAN' });
  };
  const pushPick = (side) => {
    pickSlots[side] += 1;
    steps.push({ index: 0, side, action: 'pick', slot: pickSlots[side], round: 1, label: CN(side) + ' ' + pickSlots[side] + '楼' });
  };
  const seq = (count, first) => {
    const second = first === 'blue' ? 'red' : 'blue';
    const out = [];
    for (let i = 0; i < count; i++) { out.push(first, second); }
    return out;
  };
  if (banCount >= 1 && banCount < 4) seq(banCount, 'blue').forEach((s) => pushBan(s, 1));
  else if (banCount >= 4) seq(2, 'blue').forEach((s) => pushBan(s, 1));
  if (banCount < 4) ['blue', 'red', 'red', 'blue', 'blue', 'red', 'red', 'blue', 'blue', 'red'].forEach(pushPick);
  else {
    ['blue', 'red', 'red', 'blue', 'blue', 'red'].forEach(pushPick);
    seq(banCount - 2, 'red').forEach((s) => pushBan(s, 2));
    ['red', 'blue', 'blue', 'red'].forEach(pushPick);
  }
  return steps.map((s, i) => ({ ...s, index: i }));
}

export function briefSteps(bp) {
  return (bp.steps || []).map((s) => ({ index: s.index, side: s.side, action: s.action, slot: s.slot, round: s.round, label: s.label }));
}

export function stepTurn(s) { return { side: s.side, action: s.action, slot: s.slot, round: s.round }; }

// Play the remaining BP steps. seq: array of heroId | 'EMPTY' (ban only) | null (empty ban) in step order.
export async function playBp(api, code, seq, opts = {}) {
  let st = await api.state(code);
  let game = st.games[st.currentGameIndex];
  let bp = game.bp;
  const startIdx = bp.stepIndex;
  const remaining = bp.steps.slice(startIdx);
  if (seq.length < remaining.length) throw new Error('playBp: seq too short (' + seq.length + ' < ' + remaining.length + ')');
  const locked = [];
  let firstPickDone = false;
  for (let i = 0; i < remaining.length; i++) {
    const step = remaining[i];
    const choice = seq[i];
    const prevRev = st.revision;
    let res;
    if (step.action === 'ban' && (choice === null || choice === 'EMPTY')) {
      res = await api.post('/api/rooms/' + code + '/bp/empty-ban', {});
      if (res.status !== 200) throw new Error('empty-ban failed at step ' + (startIdx + i) + ': ' + res.status + ' ' + res.text.slice(0, 300));
      const nb = res.json.result.bp || res.json.bp;
      if (opts.expectRevision !== false) eq(res.json.revision, prevRev + 1, 'revision after empty-ban');
      locked.push({ step, empty: true });
    } else {
      if (!choice) throw new Error('playBp: pick step ' + (startIdx + i) + ' needs heroId');
      if (step.action === 'pick' && opts.preselect && !firstPickDone) {
        const pre = await api.post('/api/rooms/' + code + '/bp/preselect', { heroId: choice });
        if (pre.status !== 200) throw new Error('preselect failed at step ' + (startIdx + i) + ': ' + pre.status + ' ' + pre.text.slice(0, 300));
        if (opts.expectRevision !== false) eq(pre.json.revision, prevRev + 1, 'revision after preselect');
        const midState = await api.state(code);
        const mbp = midState.games[midState.currentGameIndex].bp;
        assert(mbp.preselect && mbp.preselect.heroId === choice, 'preselect stored');
        eq(mbp.stepIndex, startIdx + i, 'preselect must not advance step');
        const lr = await api.post('/api/rooms/' + code + '/bp/lock', {});
        if (lr.status !== 200) throw new Error('lock(preselect) failed: ' + lr.status + ' ' + lr.text.slice(0, 300));
        if (opts.expectRevision !== false) eq(lr.json.revision, midState.revision + 1, 'revision after lock');
        res = lr;
        firstPickDone = true;
      } else {
        res = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: choice });
        if (res.status !== 200) throw new Error('lock failed at step ' + (startIdx + i) + ' (' + step.label + ', hero ' + choice + '): ' + res.status + ' ' + res.text.slice(0, 300));
        if (opts.expectRevision !== false) eq(res.json.revision, prevRev + 1, 'revision after lock');
      }
      const nb = res.json.result.bp || res.json.bp;
      locked.push({ step, heroId: choice });
    }
    st = await api.state(code);
    bp = st.games[st.currentGameIndex].bp;
    eq(bp.stepIndex, startIdx + i + 1, 'stepIndex after step ' + (startIdx + i));
    if (startIdx + i + 1 < bp.totalSteps) {
      const next = bp.steps[bp.stepIndex];
      deepEq(bp.turn, stepTurn(next), 'next turn after step ' + (startIdx + i));
      eq(bp.phase, next.action === 'ban' ? 'banning' : 'picking', 'phase after step');
    } else {
      eq(bp.phase, 'swapping', 'phase after final pick');
      eq(bp.turn, null, 'turn null after final pick');
    }
  }
  return { state: st, bp, locked };
}

// Complete swap by default confirmations for both sides. returns final state.
export async function confirmBothSwaps(api, code, opts = {}) {
  const order = opts.order || ['blue', 'red'];
  let st;
  for (const side of order) {
    const r = await api.post('/api/rooms/' + code + '/bp/swap/confirm', { side });
    if (r.status !== 200) throw new Error('swap confirm ' + side + ' failed: ' + r.status + ' ' + r.text.slice(0, 300));
    st = await api.state(code);
    if (!opts.noCheck) {
      const bp = st.games[st.currentGameIndex].bp;
      if (order.indexOf(side) === 0 && order.length === 2) {
        assert(bp.swap && bp.swap[side + 'Confirmed'] === true, side + ' confirmed flag');
        assert(st.games[st.currentGameIndex].lineup.revealed === false, 'lineup stays hidden before both confirm');
      }
    }
  }
  return api.state(code);
}

export async function fillScoreboard(api, code, st, opts = {}) {
  const g = st.games[st.currentGameIndex];
  const sides = ['blue', 'red'];
  const makeStat = (team, idx, extra = {}) => ({
    playerId: team.players[idx].id, lane: LANES[idx], heroId: null,
    kills: idx + 1, deaths: idx, assists: idx + 2, gold: 6000 + idx * 500,
    damageDealt: 15000 + idx * 1000, damageTaken: 12000 + idx * 800, damageShare: 20, participation: 55, ...extra,
  });
  const teams = {};
  for (const side of sides) {
    const team = st.teams[side];
    teams[side] = {
      kills: 8, gold: 38000, towers: 4,
      dragons: { tyrant: 1, overlord: 0, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 },
      players: team.players.map((p, i) => makeStat(team, i)),
    };
  }
  return api.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: opts.mode || 'data', teams });
}

export const PG_SIDES_FIELDS = ['heroId', 'kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];
export function pgRow(playerId, overrides = {}) {
  return {
    playerId,
    heroId: null,
    kills: 1, deaths: 1, assists: 2, gold: 7000, damageDealt: 15000, damageTaken: 12000, damageShare: 20, participation: 55,
    ...overrides,
  };
}

export async function fillPostgame(api, code, st, opts = {}) {
  let s = await api.state(code);
  const g = s.games[s.currentGameIndex];
  const teams = {};
  for (const side of ['blue', 'red']) {
    const team = opts.teams ? null : null;
    const t = s.teams[side];
    const heroes = (opts.heroes && opts.heroes[side]) || deriveLineupHeroes(g, side);
    teams[side] = {
      players: t.players.map((p, i) => pgRow(p.id, { heroId: heroes[i] || null, kills: opts.zero ? 0 : i + 1, deaths: opts.zero ? 0 : i, assists: opts.zero ? 0 : i + 1 })),
      resources: { kills: opts.zero ? 0 : 9, towers: opts.zero ? 0 : 4, gold: 38500, tyrant: 1, overlord: 0, shadowTyrant: 0, shadowOverlord: 0, stormDragon: opts.zero ? 0 : 1 },
    };
  }
  const r = await api.patch('/api/rooms/' + code + '/postgame', { tab: 'players', source: 'manual', teams });
  if (r.status !== 200) throw new Error('fillPostgame failed: ' + r.status + ' ' + r.text.slice(0, 400));
  return r.json.result.postgame;
}

export function deriveLineupHeroes(game, side) {
  const out = [];
  const teamSide = game.lineup.teams[side] || {};
  for (const lane of LANES) out.push(teamSide[lane] ? teamSide[lane].heroId : null);
  return out;
}
