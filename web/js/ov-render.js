// ARENA STUDIO overlay renderers (pure HTML builders, 1920x1080)
import { getHero, teamOf, LANES, LANE_NAME, LANE_EN, LANE_KEYS } from './heroes.js';
import { renderBpStage } from './bp-stage-render.js';
import { renderSceneStage } from './scene-stage-render.js';

export function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
}
const SIDE_CN = { blue: '蓝色方', red: '红色方' };
const SIDE_EN = { blue: 'BLUE SIDE', red: 'RED SIDE' };
const ACTION_CN = { ban: '禁用', pick: '选用' };
const PHASE_CN = { idle: '未开始', banning: '禁用阶段', picking: '选用阶段', swapping: '交换阶段', done: 'BP 完成' };
const LANE_SHORT = { top: '对抗路', jungle: '打野', mid: '中路', adc: '发育路', support: '游走' };
const PHASE_GAME = { pending: '待开始', bp: 'BP 中', playing: '对局中', finished: '已结束' };

function imgs(h) { return (h && h.images) || {}; }
export function av(heroId, cls) {
  const h = heroId ? getHero(heroId) : null;
  if (!h) return '<span class="av av-ph ' + (cls || '') + '">?</span>';
  const src = imgs(h).portrait || imgs(h).avatar || '';
  return '<span class="av ' + (cls || '') + '"><img src="' + esc(src) + '" alt="" draggable="false" onerror="this.style.display=&quot;none&quot;;this.parentNode.classList.add(&quot;broken&quot;)"><i>' + esc((h.name || '?').slice(0, 1)) + '</i></span>';
}
export function hname(id) {
  if (!id) return '';
  const h = getHero(id);
  return h && h.name ? h.name : String(id);
}
export function teamForSide(st, game, side) {
  const t = (st && st.teams) || {};
  const id = game ? (side === 'blue' ? game.blueTeamId : game.redTeamId) : null;
  if (id) {
    if (t.blue && t.blue.id === id) return t.blue;
    if (t.red && t.red.id === id) return t.red;
  }
  return t[side] || { id: side, name: SIDE_CN[side], shortName: side === 'blue' ? '蓝' : '红', players: [] };
}
export function findPlayer(st, id) {
  if (!id) return null;
  const t = (st && st.teams) || {};
  const lists = [(t.blue && t.blue.players) || [], (t.blue && t.blue.subs) || [], (t.red && t.red.players) || [], (t.red && t.red.subs) || []];
  for (let i = 0; i < lists.length; i++) {
    for (let j = 0; j < lists[i].length; j++) { if (lists[i][j] && lists[i][j].id === id) return lists[i][j]; }
  }
  return null;
}
export function pname(st, id, fallback) {
  const p = findPlayer(st, id);
  return p ? (p.name || p.id || fallback || '—') : (fallback || '—');
}
export function badge(team, cls) {
  const t = team || {};
  const logo = t.logoUrl ? '<img src="' + esc(t.logoUrl) + '" alt="" onerror="this.style.display=&quot;none&quot;">' : '';
  const txt = (t.shortName || t.name || (t.id === 'red' ? '红' : '蓝')).slice(0, 2);
  return '<span class="ov-badge ' + (cls || '') + '">' + logo + '<em>' + esc(txt) + '</em></span>';
}
function eventText(st) {
  return [st.eventName || st.name || '', st.stage || ''].filter(Boolean).join(' · ') || 'ARENA STUDIO';
}
export function currentGame(st) {
  const gs = st.games || [];
  return gs[Math.min(Math.max(0, Number(st.currentGameIndex) || 0), Math.max(0, gs.length - 1))] || { number: 1, bp: {}, peak: {}, lineup: {}, scoreboard: {}, postgame: {}, mvp: {} };
}
function scoreOf(st) {
  const m = st.match || {};
  const sb = m.scoreBySide || {};
  return { blue: Number(sb.blue) || 0, red: Number(sb.red) || 0 };
}
function tagsOf(st) {
  const out = [];
  out.push('BO' + (st.bo || 1));
  if (st.rules && st.rules.globalBp) out.push('全局 BP');
  if (st.rules && st.rules.banCount) out.push('每方禁用 ' + st.rules.banCount);
  return out.join('<i>·</i>');
}
export function topbar(st, game, opts) {
  opts = opts || {};
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  const center = opts.center || ('第 ' + no + ' 局');
  const sub = opts.sub || '';
  const showScore = opts.showScore !== false;
  const title = opts.title || '';
  const tags = opts.tags !== undefined ? opts.tags : tagsOf(st);
  const ev = opts.event !== undefined ? opts.event : eventText(st);
  function sideHtml(side) {
    const t = side === 'blue' ? blue : red;
    const name = t.name || SIDE_CN[side];
    const small = [t.shortName && t.shortName !== name ? t.shortName : '', SIDE_CN[side] + ' · ' + SIDE_EN[side]].filter(Boolean).join(' · ');
    const tm = '<div class="ov-team">' + badge(t, side) + '<div class="ov-tn"><b>' + esc(name) + '</b><small>' + esc(small) + '</small></div></div>';
    const scb = showScore ? '<div class="ov-top-score">' + (side === 'blue' ? sc.blue : sc.red) + '</div>' : '';
    return '<div class="ov-top-side ' + side + '">' + (side === 'blue' ? tm + scb : scb + tm) + '</div>';
  }
  return '<header class="ov-top">' + sideHtml('blue') +
    '<div class="ov-top-c"><div class="ov-top-ev">' + esc(ev) + '</div><div class="ov-top-title">' + esc(title || center) + '</div>' +
    (title && center && title !== center ? '<div class="ov-top-sub">' + esc(center) + '</div>' : (sub ? '<div class="ov-top-sub">' + esc(sub) + '</div>' : '<div class="ov-top-tags">' + (tags || '') + '</div>')) +
    '</div>' + sideHtml('red') + '</header>';
}

/* ============================== BP ============================== */
export function renderBp(st, game, env) {
  const bp = (game && game.bp) || {};
  const rule = bp.rule || st.rules || {};
  const banCount = Math.max(0, Math.min(5, Number(rule.banCount) || 0));
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const phase = bp.phase || 'idle';
  const turn = bp.turn || null;
  const pres = bp.preselect || null;
  const picks = bp.picks || { blue: [], red: [] };
  const bans = bp.bans || { blue: [], red: [] };
  const totalSteps = Number(bp.totalSteps) || (bp.steps ? bp.steps.length : 0);
  const stepIndex = Number(bp.stepIndex) || 0;
  const steps = bp.steps || [];
  const mirrored = env && env.query && String(env.query.get('mirror')) === '1' ? !bp.mirrored : !!bp.mirrored;
  const revealHeroName = !(env && env.query && String(env.query.get('revealHeroName')) === '0');
  const freshBp = (env && env.bpNew) || null;

  function banRow(side) {
    if (!banCount) return '';
    let h = '<div class="bp-bans">';
    for (let i = 0; i < banCount; i++) {
      const s = (bans[side] && bans[side][i]) || {};
      const heroId = s.heroId || '';
      const active = turn && turn.side === side && turn.action === 'ban' && (Number(turn.slot) - 1) === i;
      const isNewBan = !!(heroId && freshBp && freshBp.bans && freshBp.bans[side] && freshBp.bans[side].indexOf(i) >= 0);
      h += '<div class="bp-ban' + (heroId ? ' filled' : '') + (active ? ' active' : '') + (isNewBan ? ' bp-new-ban' : '') + '">' +
        (heroId ? av(heroId, 'small') + '<span class="bp-ban-x">×</span>' : '<span class="bp-ban-empty">' + (active ? '' : '禁用位') + '</span>') +
        '<small>' + (heroId ? esc(hname(heroId)) : (active ? '禁用中' : '')) + '</small></div>';
    }
    return h + '</div>';
  }
  function pickCards(side) {
    const team = side === 'blue' ? blue : red;
    const list = picks[side] || [];
    let h = '<div class="bp-picks">';
    for (let i = 0; i < 5; i++) {
      const s = list[i] || {};
      const lane = LANES[i] ? LANES[i].key : LANE_KEYS[i];
      const laneCn = lane ? LANE_SHORT[lane] : '';
      const heroId = s.heroId || '';
      const active = turn && turn.side === side && turn.action === 'pick' && (Number(turn.slot) - 1) === i;
      const pre = pres && pres.side === side && turn && turn.action === 'pick' && (Number(turn.slot) - 1) === i && pres.heroId && pres.stepIndex === bp.stepIndex ? pres.heroId : '';
      const hh = heroId || pre;
      const pn = pname(st, s.playerId, (team.players && team.players[i] && (team.players[i].name || team.players[i].id)) || '待定');
      if (hh) {
        const hobj = getHero(hh);
        const nm = hname(hh);
        const nmCls = nm.length > 3 ? 'long' : (nm.length === 3 ? 'mid' : '');
        const isNewPick = !!(heroId && !(pre && !heroId) && freshBp && freshBp.picks && freshBp.picks[side] && freshBp.picks[side].indexOf(i) >= 0);
        h += '<div class="bp-card filled' + (active ? ' active' : '') + (pre && !heroId ? ' preselected' : '') + (isNewPick ? ' bp-new-pick' : '') + '">' +
          '<span class="bp-card-lane">' + esc(laneCn) + '</span><span class="bp-card-no">' + (i + 1) + '</span>' +
          '<div class="bp-card-bg">' + av(hh) + '</div><div class="bp-card-char ' + nmCls + '">' + (revealHeroName ? esc(nm) : '?') + '</div>' +
          '<div class="bp-card-foot"><b>' + (revealHeroName ? esc(nm) : '待揭晓') + '</b><small>' + esc(pn) + '</small></div>' +
          (pre && !heroId ? '<span class="bp-pre-tag">预选</span>' : '') +
          (hobj && hobj.title ? '<span class="bp-card-title">' + esc(hobj.title) + '</span>' : '') +
          '</div>';
      } else {
        h += '<div class="bp-card empty' + (active ? ' active' : '') + '">' +
          '<span class="bp-card-lane">' + esc(laneCn) + '</span><span class="bp-card-no">' + (i + 1) + '</span>' +
          '<div class="bp-card-empty"><span class="q">?</span><small>' + (active ? '选择中' : '待选择') + '</small></div>' +
          '<div class="bp-card-foot"><b>待选择</b><small>' + esc(pn) + '</small></div></div>';
      }
    }
    return h + '</div>';
  }
  function panel(side) {
    const team = side === 'blue' ? blue : red;
    const list = picks[side] || [];
    const picked = list.filter(function (x) { return x && x.heroId; }).length;
    const banned = bannersTmp ? 0 : ((bans[side] || []).filter(function (x) { return x && x.heroId; }).length);
    return '<section class="bp-side ' + side + '">' +
      '<div class="bp-side-head"><div class="bp-side-name">' + badge(team, side) + '<div><b>' + esc(team.name || SIDE_CN[side]) + '</b><small>' + SIDE_CN[side] + ' · ' + SIDE_EN[side] + '</small></div></div>' +
      '<div class="bp-counts">' + (banCount ? '<span>禁用 ' + ((bans[side] || []).filter(function (x) { return x && x.heroId; }).length) + ' / ' + banCount + '</span>' : '') + '<span>选用 ' + picked + ' / 5</span></div></div>' +
      banRow(side) +
      '<div class="bp-picks-label"><span>' + SIDE_CN[side] + ' 选用</span><i></i><span>' + picked + ' / 5</span></div>' +
      pickCards(side) + '</section>';
  }
  let bannersTmp = 0;

  // center column
  const sideOrder = ['blue', 'red'];
  const panels = sideOrder.map(panel);
  const panelHtml = mirrored ? panels[1] + panels[0] : panels[0] + panels[1];
  let turnSide = turn ? turn.side : null;
  let turnAction = turn ? turn.action : null;
  let turnNo = turn ? Number(turn.slot) : 0;
  let centerTop = '';
  if (phase === 'idle') { centerTop = '<div class="bp-turn-idle">等待开始</div>'; }
  else if (phase === 'done') { centerTop = '<div class="bp-turn-idle">BP 已完成</div>'; }
  else if (phase === 'swapping') { centerTop = '<div class="bp-turn-idle">交换英雄阶段</div>'; }
  else if (turn) {
    centerTop = '<div class="bp-turn-side ' + turnSide + '">' + SIDE_CN[turnSide] + ' · ' + (ACTION_CN[turnAction] || '') + '</div>' +
      '<div class="bp-turn-no">第 ' + turnNo + ' 楼</div>';
  }
  const clockTotalMs = Math.max(1, (Number((bp.timer && bp.timer.totalSec) || rule.bpSeconds || 30)) * 1000);
  const pct0 = 100;
  const tmr = bp.timer || null;
  const nowT = (env && Number(env.now)) || Date.now();
  let tRemain = null;
  if (tmr) {
    if (tmr.running && tmr.deadlineAt) tRemain = Math.max(0, Math.min(clockTotalMs, Number(tmr.deadlineAt) - nowT));
    else if (Number.isFinite(Number(tmr.remainMs))) tRemain = Math.max(0, Math.min(clockTotalMs, Number(tmr.remainMs)));
    else tRemain = tmr.expired ? 0 : clockTotalMs;
  }
  const initSecs = Math.ceil((tRemain != null ? tRemain : clockTotalMs) / 1000);
  const tState = (phase === 'idle' || phase === 'done' || phase === 'swapping') ? 'idle' : (tmr && tmr.running ? 'running' : (tmr && tmr.expired ? 'expired' : 'paused'));
  const tStateText = ({ idle: '未计时', running: '计时中', expired: '已超时 · 请导播处理', paused: '已暂停' })[tState];
  let presHtml = '';
  if (pres && pres.heroId) {
    const side = pres.side || 'blue';
    presHtml = '<div class="bp-pres ' + side + '">' +
      '<div class="bp-pres-pic">' + av(pres.heroId) + '<span class="bp-pres-char">' + esc(hname(pres.heroId)) + '</span></div>' +
      '<div class="bp-pres-info"><b>' + esc(hname(pres.heroId)) + '</b><small>' + esc((getHero(pres.heroId) && getHero(pres.heroId).title) || '预选英雄') + '</small></div>' +
      '<div class="bp-pres-tag">' + (phase === 'banning' ? 'BAN' : 'PICK') + ' · ' + SIDE_CN[side] + '</div></div>';
  } else {
    presHtml = '<div class="bp-pres empty"><div class="bp-pres-empty">' + (phase === 'idle' ? '未开始' : phase === 'done' ? '已完成' : phase === 'swapping' ? '分配英雄' : '等待预选') + '</div><small>' + (phase === 'idle' ? '等待导播开始 BP' : phase === 'done' ? '阵容已确认' : '') + '</small></div>';
  }
  let pips = '';
  if (totalSteps) {
    pips = '<div class="bp-pips">';
    for (let i = 0; i < totalSteps; i++) {
      const s = steps[i] || {};
      const cls = i < stepIndex ? 'done ' : '';
      const cur = i === stepIndex && phase !== 'done' && phase !== 'idle';
      pips += '<span class="bp-pip ' + cls + (s.side || '') + (s.action === 'ban' ? ' ban' : ' pick') + (cur ? ' cur' : '') + '"></span>';
    }
    pips += '</div>';
  }
  const stepLabel = !totalSteps ? (PHASE_CN[phase] || '') : (stepIndex + 1) + ' / ' + totalSteps + ' · ' + (turn ? (ACTION_CN[turnAction] || '') + ' ' + SIDE_CN[turnSide] : (PHASE_CN[phase] || ''));
  const ruleTitle = bp.ruleTitle || rule.ruleTitle || '';
  const ruleLines = (bp.ruleLines && bp.ruleLines.length ? bp.ruleLines : [rule.ruleLine1, rule.ruleLine2]).filter(Boolean);
  let ruleText = ruleLines.join(' · ');
  if (!ruleText) ruleText = rule.globalBp ? '本局开启全局 BP，已使用英雄将被锁定' : '本局为常规 BP';
  const center = '<div class="bp-center">' +
    '<div class="bp-turn">' + centerTop + '</div>' +
    '<div class="bp-clock' + (tState === 'expired' ? ' is-expired' : '') + '" data-ov="bp-ring" style="--p:' + pct0 + '"><div class="bp-clock-in"><span data-ov="bp-timer">' + esc(fmtClock(initSecs)) + '</span><small>SECONDS</small></div></div>' +
    '<div class="bp-timer-state is-' + tState + '" data-ov="bp-timer-state" role="status" aria-live="polite">' + esc(tStateText) + '</div>' +
    presHtml + pips + '<div class="bp-step-label">' + esc(stepLabel) + '</div>' +
    '</div>';
  const rulebar = '<div class="ov-rulebar">' + (ruleTitle ? '<b>' + esc(ruleTitle) + '</b>' : '') + '<span>' + esc(ruleText) + '</span></div>';
  return topbar(st, game, { center: '第 ' + ((game && game.number) || 1) + ' 局', title: 'BP 禁选' }) + rulebar +
    '<div class="bp-main">' + panelHtml.replace('</section><section', '</section>' + center + '<section') + '</div>' +
    (phase === 'done' ? '<div class="bp-done-tag">BP 完成 · 等待阵容确认</div>' : '');
}
export function fmtClock(sec) {
  sec = Math.max(0, Math.ceil(Number(sec) || 0));
  const m = Math.floor(sec / 60), s = sec % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}
function fmtSec(sec) { sec = Math.max(0, Math.ceil(Number(sec) || 0)); const m = Math.floor(sec / 60), s = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }
export { fmtSec };

/* ============================== LINEUP ============================== */
function lineupTeams(st, game) {
  const lu = (game && game.lineup) || {};
  const src = lu.teams || {};
  const out = { blue: [], red: [] };
  ['blue', 'red'].forEach(function (side) {
    const tm = src[side] || {};
    const team = teamForSide(st, game, side);
    for (let i = 0; i < 5; i++) {
      const lane = LANE_KEYS[i];
      let cell = tm[lane];
      if (!cell && Array.isArray(tm)) cell = tm[i];
      cell = cell || {};
      let playerId = cell.playerId || (team.players && team.players[i] && team.players[i].id) || '';
      let heroId = cell.heroId || '';
      out[side].push({ lane: lane, heroId: heroId, playerId: playerId });
    }
  });
  return { revealed: !!lu.revealed, source: lu.source, teams: out };
}
export function renderLineup(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const lt = lineupTeams(st, game);
  let revealed = lt.revealed;
  if (q.get('reveal') === '0') revealed = false;
  if (q.get('reveal') === '1') revealed = true;
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  function sideHtml(side) {
    const team = side === 'blue' ? blue : red;
    let cards = '';
    lt.teams[side].forEach(function (c, i) {
      const h = c.heroId ? getHero(c.heroId) : null;
      const nm = c.heroId ? hname(c.heroId) : '';
      const pn = pname(st, c.playerId, (team.players && team.players[i] && (team.players[i].name || team.players[i].id)) || '—');
      const sizeCls = nm.length > 3 ? 'long' : (nm.length === 3 ? 'mid' : '');
      cards += '<div class="lu-card' + (h && revealed ? ' filled' : ' empty') + '" style="--i:' + i + '">' +
        '<div class="lu-card-lane"><span>' + esc(LANE_NAME[c.lane] || '') + '</span><small>' + esc(LANE_EN[c.lane] || '') + '</small></div>' +
        '<div class="lu-card-avatar">' + (h ? av(c.heroId) : '<span class="av av-ph">?</span>') + '</div>' +
        (h && revealed ? '<div class="lu-card-char ' + sizeCls + '">' + esc(nm) + '</div>' : '<div class="lu-card-hidden"><span>?</span><small>' + (revealed ? '待选择' : '待揭晓') + '</small></div>') +
        '<div class="lu-card-foot"><b>' + (h && revealed ? esc(nm) : '待揭晓') + '</b><small>' + esc(pn) + '</small></div>' +
        '</div>';
    });
    return '<section class="lu-side ' + side + '">' +
      '<div class="lu-head"><div class="lu-head-team">' + badge(team, side) + '<div><b>' + esc(team.name || SIDE_CN[side]) + '</b><small>' + SIDE_EN[side] + ' · 首发阵容</small></div></div><div class="lu-head-score">' + (side === 'blue' ? sc.blue : sc.red) + '</div></div>' +
      '<div class="lu-cards">' + cards + '</div></section>';
  }
  const center = '<div class="lu-center"><div class="lu-center-k">LINEUP</div><div class="lu-center-vs">VS</div>' +
    '<div class="lu-center-box"><b>BO' + esc(st.bo || 1) + (st.rules && st.rules.globalBp ? ' · 全局 BP' : '') + ' · 第 ' + esc(no) + ' 局</b><small>' + esc(eventText(st)) + '</small></div></div>';
  return topbar(st, game, { center: '第 ' + no + ' 局', title: '阵容确认' }) +
    '<div class="lu-main">' + sideHtml('blue') + center + sideHtml('red') + '</div>' +
    (lt.source === 'peak' ? '<div class="ov-foot-tag">巅峰对决 · 盲选阵容</div>' : '');
}

/* ============================== PEAK ============================== */
export function renderPeak(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const peak = (game && game.peak) || {};
  const active = !!peak.active;
  const slots = peak.slots || { blue: {}, red: {} };
  const lanes = LANES;
  const order = (peak.revealOrder && peak.revealOrder.length ? peak.revealOrder : LANE_KEYS).slice();
  const revealIndex = Number(peak.revealIndex) || 0;
  const allRevealed = !!peak.allRevealed;
  const curLane = peak.currentLane || order[Math.min(revealIndex, order.length - 1)] || 'top';
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const focusLane = q.get('lane');
  const videoOK = q.get('video') !== '0';
  function cell(side, lane) {
    const s = (slots[side] && slots[side][lane]) || {};
    const revealed = !!s.revealed;
    const heroId = s.heroId || '';
    const team = side === 'blue' ? blue : red;
    const idx = LANE_KEYS.indexOf(lane);
    const pn = pname(st, s.playerId, (team.players && team.players[idx] && (team.players[idx].name || team.players[idx].id)) || '—');
    const isCur = !allRevealed && lane === curLane && !revealed && active;
    const laneOpen = (peak.slots && peak.slots.blue && peak.slots.blue[lane] && peak.slots.blue[lane].heroId) && (peak.slots.red && peak.slots.red[lane] && peak.slots.red[lane].heroId);
    const justRevealed = !!revealed && (Number(s.revealedAt) || 0) > 0 && env && env.lastRevealLane === lane && env.lastRevealAt && (env.now - env.lastRevealAt < 6000);
    return '<div class="pk-cell ' + side + (revealed && heroId ? ' revealed' : '') + (isCur ? ' cur' : '') + (justRevealed ? ' pop' : '') + '" data-lane="' + lane + '">' +
      '<div class="pk-cell-tag">' + (side === 'blue' ? '蓝' : '红') + '方</div>' +
      (revealed && heroId ? av(heroId) + '<div class="pk-cell-char">' + esc(hname(heroId)) + '</div>' :
        '<div class="pk-q"><span>?</span><small>' + (isCur ? '待揭晓' : (laneOpen ? '即将揭晓' : '待揭晓')) + '</small></div>') +
      '<div class="pk-cell-foot"><b>' + (revealed && heroId ? esc(hname(heroId)) : '未揭晓') + '</b><small>' + esc(pn) + '</small></div>' +
      '</div>';
  }
  let cols = '';
  order.forEach(function (lane, i) {
    const done = i < revealIndex;
    const cur = i === revealIndex && !allRevealed;
    const l = LANES.find(function (x) { return x.key === lane; }) || { name: LANE_SHORT[lane] || lane, en: '' };
    cols += '<div class="pk-col' + (done ? ' done' : '') + (cur ? ' cur' : '') + (focusLane === lane ? ' focus' : '') + '" style="--i:' + i + '">' +
      '<div class="pk-col-head"><b>' + esc(l.name) + '</b><small>' + esc(l.en || '') + '</small></div>' +
      cell('blue', lane) + '<div class="pk-vs">VS</div>' + cell('red', lane) + '</div>';
  });
  // video for revealed lane
  let videoHtml = '';
  if (videoOK) {
    let vLane = null;
    const tryLanes = [focusLane, curLane].concat(order.slice().reverse());
    for (let i = 0; i < tryLanes.length; i++) {
      const l = tryLanes[i]; if (!l) continue;
      const bs = (slots.blue || {})[l] || {}, rs = (slots.red || {})[l] || {};
      if ((bs.revealed && bs.videoUrl) || (rs.revealed && rs.videoUrl)) { vLane = l; break; }
    }
    if (vLane) {
      const bs = (slots.blue || {})[vLane] || {}, rs = (slots.red || {})[vLane] || {};
      const vurl = (bs.revealed && bs.videoUrl) ? bs.videoUrl : (rs.revealed && rs.videoUrl ? rs.videoUrl : '');
      if (vurl) videoHtml = '<div class="pk-video-box"><div class="pk-video-k">' + esc((LANES.find(function (x) { return x.key === vLane; }) || {}).name || '') + ' · 选手高光</div><video class="pk-video" src="' + esc(vurl) + '" autoplay muted loop playsinline preload="metadata"></video></div>';
    }
  }
  const title = active ? (allRevealed ? '巅峰对决 · 阵容揭晓' : '巅峰对决') : '巅峰对决';
  const sub = active ? (allRevealed ? '5 路盲选已全部揭晓' : '逐路揭晓 · ' + Math.min(revealIndex, 5) + ' / 5') : '本局未启用巅峰对决';
  return topbar(st, game, { center: '第 ' + ((game && game.number) || 1) + ' 局', title: title }) +
    '<div class="pk-head">' + (active ? '' : '<div class="pk-inactive">本局未启用巅峰对决</div>') +
    '<div class="ov-rulebar pk-rule"><b>PEAK DUEL</b><span>' + esc(sub) + (st.rules && st.rules.globalBp ? ' · 全局 BP' : '') + '</span></div></div>' +
    '<div class="pk-grid">' + cols + '</div>' +
    (allRevealed ? '<div class="pk-done">' + badge(blue, 'small') + '<span>对位阵容已全部揭晓</span>' + badge(red, 'small') + '</div>' : '') +
    videoHtml;
}

/* ============================== SCOREBOARD ============================== */
const DEFAULT_BANNER_STATS = [
  { key: 'gold', label: '总经济', format: 'k' },
  { key: 'damageDealt', label: '输出伤害', format: 'k' },
  { key: 'damageTaken', label: '承受伤害', format: 'k' },
  { key: 'damageShare', label: '输出占比', format: 'percent' },
  { key: 'participation', label: '参团率', format: 'percent' }
];
export function fmtK(v) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '—';
  const n = Number(v);
  if (Math.abs(n) >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(Math.round(n * 10) / 10);
}
function normScoreboard(st, game) {
  const sb = (game && game.scoreboard) || {};
  const sbT = sb.teams || {};
  function sideT(side) {
    const t = sbT[side] || {};
    const tm = teamForSide(st, game, side);
    const players = (Array.isArray(t.players) && t.players.length ? t.players : (tm.players || []).map(function (p, i) { return { playerId: p.id, heroId: '', lane: p.lane, kills: 0, deaths: 0, assists: 0, gold: 0, damageDealt: 0, damageTaken: 0, damageShare: 0, participation: 0 }; }));
    return {
      kills: Number(t.kills) || 0, gold: Number(t.gold) || 0, towers: Number(t.towers) || 0,
      dragons: t.dragons || {}, players: players
    };
  }
  return {
    visible: sb.visible !== false, mode: sb.mode === 'hollow' ? 'hollow' : 'data',
    transform: sb.transform || { x: 0, y: 0, scale: 1 },
    clock: sb.clock || { running: false, baseSec: 0, startedAt: 0 },
    durationSec: Number(sb.durationSec) || 0, paused: !!sb.paused,
    teams: { blue: sideT('blue'), red: sideT('red') },
    banner: sb.banner || { visible: false, lane: null, bluePlayerId: null, redPlayerId: null, stats: [], title: '' },
    killFeed: Array.isArray(sb.killFeed) ? sb.killFeed : [],
    effects: Array.isArray(sb.effects) ? sb.effects : []
  };
}
function statValue(v, def) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '—';
  const fmt = def.format || (def.unit === '%' ? 'percent' : (def.unit === 'K' ? 'k' : 'number'));
  if (fmt === 'percent') return Math.round(Number(v)) + '%';
  if (fmt === 'k') return fmtK(v);
  return String(Math.round(Number(v) * 10) / 10);
}
export function renderScoreboard(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const sb = normScoreboard(st, game);
  const mode = (q.get('mode') === 'hollow' || q.get('mode') === 'data') ? q.get('mode') : sb.mode;
  const showBanner = q.get('banner') !== '0' && sb.banner.visible;
  const showFeed = q.get('killfeed') !== '0';
  const useTransform = q.get('transform') !== '0';
  const showClock = q.get('clock') !== '0';
  const showPlayers = q.get('players') !== '0';
  const now = (env && env.now) || Date.now();
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const bT = sb.teams.blue, rT = sb.teams.red;
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  const tf = sb.transform || {};
  const tx = Number(tf.x) || 0, ty = Number(tf.y) || 0, ts = Number(tf.scale) || 1;
  const transformStyle = useTransform ? ' style="--tx:' + tx + 'px;--ty:' + ty + 'px;--ts:' + ts + '"' : '';
  // clock
  let elapsed = Number(sb.clock.baseSec) || 0;
  if (sb.clock.running) elapsed += Math.max(0, ((env && env.now) || Date.now()) - (Number(sb.clock.startedAt) || now)) / 1000;
  const clockTxt = fmtSec(elapsed);
  const goldDiff = bT.gold - rT.gold;
  const lead = Math.abs(goldDiff) < 50 ? '双方经济持平' : (goldDiff > 0 ? '蓝方' : '红方') + '经济领先 ' + fmtK(Math.abs(goldDiff));
  const top =
    '<div class="sb-top ' + mode + (sb.paused ? ' paused' : '') + '"' + transformStyle + '>' +
    '<div class="sb-side blue"><div class="sb-team">' + badge(blue, 'side') + '<div class="sb-tn"><b>' + esc(blue.name || SIDE_CN.blue) + '</b><small>BLUE · 经济 ' + fmtK(bT.gold) + '</small></div></div><div class="sb-kills">' + bT.kills + '</div></div>' +
    '<div class="sb-center"><div class="sb-series">大比分 <b>' + sc.blue + '</b> : <b>' + sc.red + '</b> · 第 ' + no + ' 局</div>' +
    (showClock ? '<div class="sb-clock" data-ov="clock">' + clockTxt + '</div>' : '') +
    '<div class="sb-lead">' + esc(lead) + '</div>' +
    (sb.paused ? '<div class="sb-paused"><i></i> 比赛暂停 PAUSED</div>' : '') +
    '</div>' +
    '<div class="sb-side red"><div class="sb-kills">' + rT.kills + '</div><div class="sb-team"><div class="sb-tn"><b>' + esc(red.name || SIDE_CN.red) + '</b><small>RED · 经济 ' + fmtK(rT.gold) + '</small></div>' + badge(red, 'side') + '</div></div>' +
    '</div>';
  // killfeed
  let feed = '';
  if (showFeed) {
    const items = sb.killFeed.slice().sort(function (a, b) { return (Number(a.at) || 0) - (Number(b.at) || 0); });
    const alive = items.filter(function (it) { return !it.expireAt || Number(it.expireAt) > now; }).slice(-6);
    if (alive.length) {
      feed = '<div class="kf-list">';
      alive.forEach(function (it) {
        const k = it.killer || {}, v = it.victim || {};
        const side = it.side === 'red' ? 'red' : 'blue';
        const fresh = (now - (Number(it.at) || 0)) < 2500 ? ' in' : '';
        const kHero = k.heroId || '';
        const vHero = v.heroId || '';
        const kTxt = it.text ? esc(it.text) : (esc([k.teamName, k.playerName].filter(Boolean).join(' · ') || (kHero ? hname(kHero) : '')) + '<em>击杀了</em>' + esc([v.teamName, v.playerName].filter(Boolean).join(' · ') || (vHero ? hname(vHero) : '')));
        feed += '<div class="kf-item ' + side + fresh + '" data-expire="' + esc(it.expireAt || 0) + '">' +
          '<span class="kf-bar"></span>' + (kHero ? av(kHero, 'kf') : '') + '<span class="kf-text">' + kTxt + '</span>' + (vHero ? av(vHero, 'kf') : '') + '</div>';
      });
      feed += '</div>';
    }
  }
  // banner
  let banner = '';
  if (showBanner) {
    const bn = sb.banner;
    const laneIdx = Math.max(0, LANE_KEYS.indexOf(bn.lane || ''));
    const lane = LANE_NAME[bn.lane] || LANE_NAME[LANE_KEYS[laneIdx]] || '对位';
    const bP = sb.teams.blue.players.find(function (p) { return p.playerId === bn.bluePlayerId; }) || sb.teams.blue.players[laneIdx] || {};
    const rP = sb.teams.red.players.find(function (p) { return p.playerId === bn.redPlayerId; }) || sb.teams.red.players[laneIdx] || {};
    const bPlayer = findPlayer(st, bP.playerId) || { name: bP.playerId || '—' };
    const rPlayer = findPlayer(st, rP.playerId) || { name: rP.playerId || '—' };
    const bHeroId = bP.heroId || (lineupTeams(st, game).teams.blue[laneIdx] || {}).heroId || '';
    const rHeroId = rP.heroId || (lineupTeams(st, game).teams.red[laneIdx] || {}).heroId || '';
    const defs = (Array.isArray(bn.stats) && bn.stats.length ? bn.stats : DEFAULT_BANNER_STATS);
    const rows = defs.map(function (def) {
      const bv = bP[def.key], rv = rP[def.key];
      const bnum = Number(bv) || 0, rnum = Number(rv) || 0;
      const mx = Math.max(Math.abs(bnum), Math.abs(rnum), 1);
      const bw = Math.round(Math.min(100, Math.abs(bnum) / mx * 100));
      const rw = Math.round(Math.min(100, Math.abs(rnum) / mx * 100));
      const bWin = bnum > rnum ? ' win' : '', rWin = rnum > bnum ? ' win' : '';
      return '<div class="bn-row">' +
        '<div class="bn-l' + bWin + '"><span class="bn-val">' + esc(statValue(bv, def)) + '</span><span class="bn-bar"><i style="width:' + bw + '%"></i></span></div>' +
        '<div class="bn-k">' + esc(def.label || def.key) + '</div>' +
        '<div class="bn-r' + rWin + '"><span class="bn-bar"><i style="width:' + rw + '%"></i></span><span class="bn-val">' + esc(statValue(rv, def)) + '</span></div>' +
        '</div>';
    }).join('');
    const title = bn.title || '对位数据';
    banner = '<div class="bn-wrap ' + mode + '">' +
      '<div class="bn-head"><div class="bn-head-l"><b>' + esc(title) + '</b><span>' + esc(lane) + ' · 第 ' + no + ' 局</span></div><div class="bn-head-r">' + esc(eventText(st)) + '</div></div>' +
      '<div class="bn-body">' +
      '<div class="bn-player blue">' + av(bHeroId, 'bn-av') + '<div class="bn-pn"><b>' + esc(bPlayer.name || '—') + '</b><small>' + esc((blue.name || SIDE_CN.blue)) + (bHeroId ? ' · ' + esc(hname(bHeroId)) : '') + '</small></div></div>' +
      '<div class="bn-rows">' + rows + '</div>' +
      '<div class="bn-player red"><div class="bn-pn"><b>' + esc(rPlayer.name || '—') + '</b><small>' + esc((red.name || SIDE_CN.red)) + (rHeroId ? ' · ' + esc(hname(rHeroId)) : '') + '</small></div>' + av(rHeroId, 'bn-av') + '</div>' +
      '</div></div>';
  }
  // effects
  const actfx = sb.effects.filter(function (e) { return !e.at || (Number(e.at) + (Number(e.durationMs) || 3000)) > now; }).slice(-3);
  let fx = '';
  if (actfx.length) {
    fx = '<div class="sb-effects">' + actfx.map(function (e, i) {
      const type = e.type || 'custom';
      const side = e.side === 'red' ? 'red' : (e.side === 'blue' ? 'blue' : '');
      const labels = { kill: '击杀', dragon: '暴君', baron: '主宰', pause: '比赛暂停', replay: '回放', custom: '' };
      const txt = e.text || labels[type] || '';
      const until = Number(e.at || now) + (Number(e.durationMs) || 3000);
      return '<div class="sb-fx ' + type + ' ' + side + ' fx-in" data-until="' + until + '"><b>' + esc(txt) + '</b></div>';
    }).join('') + '</div>';
  }
  return '<div class="sb-root ' + mode + '">' + top + feed + banner + fx + '</div>';
}

/* ============================== POSTGAME ============================== */
const PG_RES = [
  ['kills', '击杀'], ['towers', '推塔'], ['gold', '总经济'],
  ['tyrant', '暴君'], ['overlord', '主宰'], ['shadowTyrant', '暗影暴君'], ['shadowOverlord', '暗影主宰'], ['stormDragon', '风暴龙王']
];
const PG_STATS = [
  { key: 'kills', label: '击杀', fmt: 'int' }, { key: 'deaths', label: '死亡', fmt: 'int' }, { key: 'assists', label: '助攻', fmt: 'int' },
  { key: 'gold', label: '总经济', fmt: 'k' }, { key: 'damageDealt', label: '输出伤害', fmt: 'k' }, { key: 'damageTaken', label: '承受伤害', fmt: 'k' },
  { key: 'damageShare', label: '输出占比', fmt: 'pct' }, { key: 'participation', label: '参团率', fmt: 'pct' }
];
function pgFmt(v, fmt) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '—';
  const n = Number(v);
  if (fmt === 'k') return fmtK(n);
  if (fmt === 'pct') return Math.round(n) + '%';
  return String(Math.round(n));
}
function pgNormTeams(st, game) {
  const pg = (game && game.postgame) || {};
  const pt = pg.teams || {};
  const out = {};
  ['blue', 'red'].forEach(function (side) {
    const team = teamForSide(st, game, side);
    const raw = pt[side] || {};
    let rawP = raw.players || [];
    const players = [];
    for (let i = 0; i < 5; i++) {
      const lane = LANE_KEYS[i];
      let r = rawP.find(function (x) { return x && (x.lane === lane || x.playerId === (team.players && team.players[i] && team.players[i].id)); }) || rawP[i] || {};
      const player = (team.players && team.players[i]) || {};
      r = Object.assign({ playerId: player.id || r.playerId, heroId: r.heroId || '' }, r);
      players.push(r);
    }
    out[side] = { players: players, resources: raw.resources || {} };
  });
  return out;
}
export function renderPostgame(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const pg = (game && game.postgame) || {};
  const page = env && env.page ? env.page : (q.get('page') === 'resources' || q.get('page') === 'matchup' || q.get('page') === 'players' ? q.get('page') : (pg.tab || 'players'));
  const activePage = ['players', 'resources', 'matchup'].indexOf(page) >= 0 ? page : 'players';
  const teams = pgNormTeams(st, game);
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  const tabs = '<div class="pg-tabs">' +
    [['players', '选手数据', 'PLAYERS'], ['resources', '资源数据', 'RESOURCES'], ['matchup', '对位数据', 'MATCHUP']].map(function (t) {
      return '<div class="pg-tab' + (activePage === t[0] ? ' on' : '') + '"><b>' + t[1] + '</b><small>' + t[2] + '</small></div>';
    }).join('') + '</div>';
  const head = '<div class="pg-head">' +
    '<div class="pg-head-l"><div class="pg-kicker">POST-MATCH DATA</div><h2>赛后数据</h2><small>' + esc(eventText(st)) + ' · BO' + esc(st.bo || 1) + ' · 第 ' + esc(no) + ' 局</small></div>' +
    '<div class="pg-head-c"><div class="pg-team blue">' + badge(blue, 'side') + '<div><b>' + esc(blue.name || SIDE_CN.blue) + '</b><small>' + SIDE_EN.blue + '</small></div><strong>' + sc.blue + '</strong></div><div class="pg-vs">:</div><div class="pg-team red"><strong>' + sc.red + '</strong><div><b>' + esc(red.name || SIDE_CN.red) + '</b><small>' + SIDE_EN.red + '</small></div>' + badge(red, 'side') + '</div></div>' +
    tabs + '</div>';
  let body = '';
  if (activePage === 'players') {
    body = '<div class="pg-players">';
    ['blue', 'red'].forEach(function (side) {
      const team = side === 'blue' ? blue : red;
      const rows = teams[side].players.map(function (p, i) {
        const heroId = p.heroId || '';
        const player = findPlayer(st, p.playerId) || (team.players && team.players[i]) || {};
        const kda = (p.kills === null || p.kills === undefined ? '—' : Math.round(Number(p.kills) || 0)) + ' / ' + (p.deaths === null || p.deaths === undefined ? '—' : Math.round(Number(p.deaths) || 0)) + ' / ' + (p.assists === null || p.assists === undefined ? '—' : Math.round(Number(p.assists) || 0));
        const dmgShare = p.damageShare;
        const bars = '<span class="pg-bar"><i style="width:' + Math.max(0, Math.min(100, Number(p.participation) || 0)) + '%"></i></span>';
        return '<div class="pg-row ' + side + '" style="--i:' + i + '">' +
          '<div class="pg-who"><div class="pg-av">' + av(heroId) + '</div><div class="pg-wt"><b>' + esc(player.name || p.playerId || '—') + '</b><small>' + esc(LANE_NAME[LANE_KEYS[i]] || '') + ' · ' + esc(heroId ? hname(heroId) : '—') + '</small></div></div>' +
          '<div class="pg-kda"><b>' + esc(kda) + '</b><small>K / D / A</small></div>' +
          '<div class="pg-cell"><b>' + pgFmt(p.gold, 'k') + '</b><small>总经济</small></div>' +
          '<div class="pg-cell"><b>' + pgFmt(p.damageDealt, 'k') + '</b><small>输出伤害</small></div>' +
          '<div class="pg-cell"><b>' + pgFmt(p.damageTaken, 'k') + '</b><small>承受伤害</small></div>' +
          '<div class="pg-cell"><b>' + pgFmt(dmgShare, 'pct') + '</b><small>输出占比</small></div>' +
          '<div class="pg-cell pg-part"><b>' + pgFmt(p.participation, 'pct') + '</b><small>参团率</small>' + bars + '</div>' +
          '</div>';
      }).join('');
      body += '<div class="pg-side ' + side + '"><div class="pg-side-head">' + badge(team, 'small') + '<b>' + esc(team.name || SIDE_CN[side]) + '</b><small>' + SIDE_EN[side] + ' · 选手数据</small></div>' + rows + '</div>';
    });
    body += '</div>';
  } else if (activePage === 'resources') {
    const allRes = teams;
    function resVal(side, k) { const r = allRes[side].resources || {}; const v = r[k]; if (k === 'gold') return Number(v) || 0; return (v === null || v === undefined || v === '') ? null : (Number(v) || 0); }
    function resCell(side, k, label, big) {
      const v = teams[side].resources ? teams[side].resources[k] : null;
      const txt = k === 'gold' ? (v === null || v === undefined || isNaN(Number(v)) ? '—' : fmtK(Number(v))) : (v === null || v === undefined || v === '' ? '—' : String(Math.round(Number(v))));
      return '<div class="pg-res' + (big ? ' big' : '') + '"><small>' + label + '</small><b>' + txt + '</b></div>';
    }
    body = '<div class="pg-resources"><div class="pg-res-side blue"><div class="pg-side-head">' + badge(blue, 'small') + '<b>' + esc(blue.name || SIDE_CN.blue) + '</b></div>' +
      '<div class="pg-res-grid">' + resCell('blue', 'kills', '击杀', true) + resCell('blue', 'towers', '推塔', true) + resCell('blue', 'gold', '总经济', true) + '</div>' +
      '<div class="pg-res-dragons">' + [['tyrant', '暴君'], ['overlord', '主宰'], ['shadowTyrant', '暗影暴君'], ['shadowOverlord', '暗影主宰'], ['stormDragon', '风暴龙王']].map(function (d) { return resCell('blue', d[0], d[1], false); }).join('') + '</div></div>' +
      '<div class="pg-res-mid"><div class="pg-resbar"><span>总经济</span><div class="pg-barbox"><i class="b" style="width:' + (function () { const b = Number(teams.blue.resources && teams.blue.resources.gold) || 0, r = Number(teams.red.resources && teams.red.resources.gold) || 0, m = Math.max(b, r, 1); return Math.round(b / m * 100); })() + '%"></i><i class="r" style="width:' + (function () { const b = Number(teams.blue.resources && teams.blue.resources.gold) || 0, r = Number(teams.red.resources && teams.red.resources.gold) || 0, m = Math.max(b, r, 1); return Math.round(r / m * 100); })() + '%"></i></div></div><div class="pg-resbar"><span>击杀</span><div class="pg-barbox"><i class="b" style="width:' + (function () { const b = Number(teams.blue.resources && teams.blue.resources.kills) || 0, r = Number(teams.red.resources && teams.red.resources.kills) || 0, m = Math.max(b, r, 1); return Math.round(b / m * 100); })() + '%"></i><i class="r" style="width:' + (function () { const b = Number(teams.blue.resources && teams.blue.resources.kills) || 0, r = Number(teams.red.resources && teams.red.resources.kills) || 0, m = Math.max(b, r, 1); return Math.round(r / m * 100); })() + '%"></i></div></div><div class="pg-res-note">资源数据 · 双方对比</div></div>' +
      '<div class="pg-res-side red"><div class="pg-side-head">' + badge(red, 'small') + '<b>' + esc(red.name || SIDE_CN.red) + '</b></div>' +
      '<div class="pg-res-grid">' + resCell('red', 'kills', '击杀', true) + resCell('red', 'towers', '推塔', true) + resCell('red', 'gold', '总经济', true) + '</div>' +
      '<div class="pg-res-dragons">' + [['tyrant', '暴君'], ['overlord', '主宰'], ['shadowTyrant', '暗影暴君'], ['shadowOverlord', '暗影主宰'], ['stormDragon', '风暴龙王']].map(function (d) { return resCell('red', d[0], d[1], false); }).join('') + '</div></div></div>';
  } else {
    const lanes = ['gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];
    const labels = { gold: '总经济', damageDealt: '输出伤害', damageTaken: '承受伤害', damageShare: '输出占比', participation: '参团率' };
    let rows = '';
    for (let i = 0; i < 5; i++) {
      const bp = teams.blue.players[i] || {}, rp = teams.red.players[i] || {};
      const bpl = findPlayer(st, bp.playerId) || (blue.players && blue.players[i]) || {};
      const rpl = findPlayer(st, rp.playerId) || (red.players && red.players[i]) || {};
      const bHero = bp.heroId || (lineupTeams(st, game).teams.blue[i] || {}).heroId || '';
      const rHero = rp.heroId || (lineupTeams(st, game).teams.red[i] || {}).heroId || '';
      const brows = lanes.map(function (k) {
        const bn = Number(bp[k]) || 0, rn = Number(rp[k]) || 0, mx = Math.max(bn, rn, 1);
        const f = (k === 'gold' || k === 'damageDealt' || k === 'damageTaken') ? 'k' : 'pct';
        return '<div class="mu-row"><span class="mu-val' + (bn > rn ? ' win' : '') + '">' + pgFmt(bp[k], f) + '</span><span class="mu-bar l"><i style="width:' + Math.round(bn / mx * 100) + '%"></i></span><span class="mu-k">' + labels[k] + '</span><span class="mu-bar r"><i style="width:' + Math.round(rn / mx * 100) + '%"></i></span><span class="mu-val' + (rn > bn ? ' win' : '') + '">' + pgFmt(rp[k], f) + '</span></div>';
      }).join('');
      rows += '<div class="mu-lane" style="--i:' + i + '">' +
        '<div class="mu-side blue"><div class="mu-av">' + av(bHero, 'lg') + '</div><div><b>' + esc(bpl.name || bp.playerId || '—') + '</b><small>' + esc(heroNameOf(bHero)) + '</small></div></div>' +
        '<div class="mu-bars"><div class="mu-lane-tag">' + esc(LANE_NAME[LANE_KEYS[i]] || '') + ' 对位</div>' + brows + '</div>' +
        '<div class="mu-side red"><div><b>' + esc(rpl.name || rp.playerId || '—') + '</b><small>' + esc(heroNameOf(rHero)) + '</small></div><div class="mu-av">' + av(rHero, 'lg') + '</div></div>' +
        '</div>';
    }
    body = '<div class="pg-matchup">' + rows + '</div>';
  }
  return '<div class="pg-root ' + activePage + '">' + head + '<div class="pg-body">' + body + '</div>' +
    '<div class="pg-foot"><span>ARENA STUDIO · 赛后数据</span><span>' + esc(eventText(st)) + '</span></div></div>';
}
function heroNameOf(id) { return id ? hname(id) : '—'; }

/* ============================== MVP ============================== */
export function renderMvp(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const seriesMode = q.get('series') === '1';
  const mvp = seriesMode ? ((st.match && st.match.seriesMvp) || {}) : ((game && game.mvp) || {});
  const visible = !!mvp.playerId || (seriesMode ? !!mvp.playerId : !!mvp.visible);
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  const compact = q.get('compact') === '1';
  const player = findPlayer(st, mvp.playerId) || null;
  // player could be in a team not matching game side; find side by team
  let team = null;
  if (player) { team = blue.players && blue.players.some(function (p) { return p.id === player.id; }) ? blue : red; }
  const heroId = mvp.heroId || (player && player.signatureHeroId) || '';
  const hero = heroId ? getHero(heroId) : null;
  const heroNm = heroId ? hname(heroId) : '—';
  const stats = mvp.stats || {};
  const laneKey = player && player.lane ? player.lane : (LANE_KEYS[(player && team && team.players ? team.players.findIndex(function (p) { return p.id === player.id; }) : -1)] || '');
  const kicker = seriesMode ? 'SERIES MVP' : 'FINALS MVP';
  const title = mvp.title || (seriesMode ? '系列赛最佳选手' : '全场最佳');
  const sub = eventText(st) + ' · ' + (seriesMode ? 'BO' + (st.bo || 1) + ' 系列赛' : '第 ' + no + ' 局');
  if (!visible || !player) {
    return '<div class="mvp-root empty ' + (compact ? 'compact' : '') + '">' +
      '<div class="mvp-left"><div class="mvp-ring"></div><div class="mvp-bigchar">MVP</div></div>' +
      '<div class="mvp-right"><div class="mvp-kicker">' + kicker + '</div><h1>等待 MVP 数据</h1><p>' + esc(sub) + '</p><div class="mvp-hint">导播台选定 MVP 后此处自动更新</div></div></div>';
  }
  const statDefs = [
    { k: 'kda', label: 'K / D / A', val: function () { const k = stats.kills, d = stats.deaths, a = stats.assists; if ((k === null || k === undefined) && (d === null || d === undefined) && (a === null || a === undefined)) return stats.kda || '—'; return (k === null || k === undefined ? '—' : k) + ' / ' + (d === null || d === undefined ? '—' : d) + ' / ' + (a === null || a === undefined ? '—' : a); }, raw: true },
    { k: 'participation', label: '参团率', fmt: 'pct' },
    { k: 'damageDealt', label: '输出伤害', fmt: 'k' },
    { k: 'damageTaken', label: '承受伤害', fmt: 'k' },
    { k: 'gold', label: '总经济', fmt: 'k' },
    { k: 'damageShare', label: '输出占比', fmt: 'pct' }
  ];
  const statCells = statDefs.map(function (d) {
    let v;
    if (d.raw) v = d.val();
    else {
      const x = stats[d.k];
      if (x === null || x === undefined || x === '' || isNaN(Number(x))) v = '—';
      else if (d.fmt === 'pct') v = Math.round(Number(x)) + '<em>%</em>';
      else v = fmtK(x).replace('K', '<em>K</em>');
    }
    return '<div class="mvp-stat"><small>' + d.label + '</small><b>' + v + '</b></div>';
  }).join('');
  const mvpCount = Number(mvp.mvpCount) || 0;
  const countTxt = mvpCount > 0 ? (seriesMode ? '系列赛 MVP' : '本赛季第 ' + mvpCount + ' 次') : '—';
  const imgUrl = hero ? ((hero.images && (hero.images.portrait || hero.images.avatar)) || '') : '';
  return '<div class="mvp-root ' + (compact ? 'compact' : '') + '">' +
    '<div class="mvp-left"><div class="mvp-ring"></div><div class="mvp-rings"></div>' +
    '<div class="mvp-portrait">' + (hero ? '<img src="' + esc(imgUrl) + '" alt="" onerror="this.style.display=&quot;none&quot;">' : '') + '<span class="mvp-bigchar">' + esc((heroNm || 'M').slice(0, 1)) + '</span></div>' +
    '<div class="mvp-plaque"><div class="mvp-pill">MVP · ' + esc(title) + '</div>' +
    '<div class="mvp-namebox"><span>' + esc(heroNm) + '</span></div>' +
    '<div class="mvp-lane">' + esc(LANE_NAME[laneKey] || (player.lane ? LANE_NAME[player.lane] : '选手')) + ' · ' + esc(LANE_EN[laneKey] || 'PLAYER') + '</div>' +
    '<div class="mvp-who"><b>' + esc(player.name || player.id || '—') + '</b><span>' + esc(team ? (team.name || SIDE_CN[team === blue ? 'blue' : 'red']) : '') + '</span></div>' +
    '</div></div>' +
    '<div class="mvp-right">' +
    '<div class="mvp-kicker">' + kicker + '</div><h1>' + esc(title) + '</h1><p class="mvp-sub">' + esc(sub) + '</p>' +
    '<div class="mvp-stats">' + statCells +
    '<div class="mvp-stat mvp-count"><small>MVP 次数</small><b>' + esc(countTxt) + '</b></div></div>' +
    '<div class="mvp-foot"><span>ARENA STUDIO</span><span>' + esc(player.name || '') + ' · ' + esc(heroNm) + '</span></div>' +
    '</div></div>';
}

/* ============================== STARTING ============================== */
export function renderStarting(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const showVs = q.get('vs') !== '0';
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  // scene.settings.starting (contract StartingSceneSettings): eventText / matchText / vsPlayerId / badgeUrl
  const ss = ((st.scene && st.scene.settings && st.scene.settings.starting) || {});
  const customEvent = String(ss.eventText || '').trim();
  const customMatch = String(ss.matchText || '').trim();
  const badgeUrl = String(ss.badgeUrl || '').trim();
  const vsIds = (ss.vsPlayerId && typeof ss.vsPlayerId === 'object') ? ss.vsPlayerId : {};
  const autoEvent = eventText(st);
  const headEvent = customEvent || autoEvent;
  const headStage = customMatch || ('BO' + (st.bo || 1) + ' · 第 ' + no + ' 局');
  function featPlayer(side) {
    const id = vsIds[side];
    if (!id) return null;
    const p = findPlayer(st, id);
    if (!p) return null;
    return { id: p.id || id, name: p.name || p.id || '—', heroId: p.signatureHeroId || '' };
  }
  const featBlue = featPlayer('blue'), featRed = featPlayer('red');
  function roster(side) {
    const team = side === 'blue' ? blue : red;
    const feat = side === 'blue' ? featBlue : featRed;
    let h = '<div class="st-roster">';
    for (let i = 0; i < 5; i++) {
      const lane = LANES[i];
      const p = (team.players || [])[i] || { name: '—', id: '' };
      const sig = p.signatureHeroId || '';
      const isFeat = !!(feat && p.id && p.id === feat.id);
      const sigLine = isFeat ? ('对阵焦点' + (sig ? ' · 绝活 ' + hname(sig) : '')) : (sig ? '绝活 · ' + hname(sig) : (team.events || ''));
      h += '<div class="st-player ' + side + (isFeat ? ' featured' : '') + '" style="--i:' + i + '">' +
        '<div class="st-lane"><b>' + esc(lane.name) + '</b><small>' + esc(lane.en) + '</small></div>' +
        '<div class="st-av">' + (sig ? av(sig) : '<span class="av av-ph">' + esc((p.name || '?').slice(0, 1)) + '</span>') + '</div>' +
        '<div class="st-pn"><b>' + esc(p.name || p.id || '—') + '</b><small>' + esc(sigLine) + '</small></div>' +
        (isFeat ? '<i class="st-feat-dot">VS</i>' : '') +
        '</div>';
    }
    h += '</div>';
    return h;
  }
  function featRow(f, side) {
    if (!f) return '';
    return '<div class="st-vs-p ' + side + '">' + (f.heroId ? av(f.heroId, 'small') : '<span class="av av-ph">' + esc((f.name || '?').slice(0, 1)) + '</span>') + '<b>' + esc(f.name) + '</b><small>' + (side === 'blue' ? 'BLUE' : 'RED') + '</small></div>';
  }
  const vsFeat = (featBlue || featRed) ? '<div class="st-vs-feat">' + featRow(featBlue, 'blue') + '<i class="st-vs-feat-vs">VS</i>' + featRow(featRed, 'red') + '</div>' : '';
  return '<div class="st-root">' +
    '<div class="st-bgleft"></div><div class="st-bgright"></div>' +
    '<div class="st-head">' +
      '<div class="st-event">' + (badgeUrl ? '<img class="st-event-badge" src="' + esc(badgeUrl) + '" alt="" onerror="this.style.display=&quot;none&quot;">' : '') + esc(headEvent) + '</div>' +
      '<div class="st-title">首发阵容 <small>STARTING LINEUP</small></div>' +
      '<div class="st-stage">' + esc(headStage) + '</div>' +
      (customEvent && customEvent !== autoEvent ? '<div class="st-event-sub">' + esc(autoEvent) + '</div>' : '') +
    '</div>' +
    '<div class="st-rosters">' +
    '<div class="st-team blue"><div class="st-team-head">' + badge(blue, 'side') + '<div><b>' + esc(blue.name || SIDE_CN.blue) + '</b><small>' + (featBlue ? 'BLUE SIDE · 焦点 ' + esc(featBlue.name) : SIDE_EN.blue) + '</small></div><strong>' + sc.blue + '</strong></div>' + roster('blue') + '</div>' +
    (showVs ? '<div class="st-vs"><div class="st-vs-ring"><span>VS</span></div><div class="st-vs-sub">' + esc(st.stage || 'ARENA') + '</div>' + vsFeat + '</div>' : '') +
    '<div class="st-team red"><div class="st-team-head"><strong>' + sc.red + '</strong><div><b>' + esc(red.name || SIDE_CN.red) + '</b><small>' + (featRed ? 'RED SIDE · 焦点 ' + esc(featRed.name) : SIDE_EN.red) + '</small></div>' + badge(red, 'side') + '</div>' + roster('red') + '</div>' +
    '</div>' +
    '<div class="st-foot"><span>' + esc(st.platform || '5v5 MOBA') + '</span><span>' + esc(headStage) + '</span><span>ARENA STUDIO</span></div>' +
    '</div>';
}

/* ============================== BESIDE ============================== */
export function renderBeside(st, game, env) {
  const bs = ((st.scene && st.scene.settings && st.scene.settings.beside) || {});
  const cd = st.countdown || {};
  const title = bs.title || '赛间休息';
  const subtitle = bs.subtitle || eventText(st) + ' · 第 ' + ((game && game.number) || 1) + ' 局';
  const message = bs.message || '精彩马上回来，请稍候';
  let cdHtml = '';
  if (cd.visible) {
    let rem = 0;
    if (cd.running && cd.deadlineAt) rem = Math.max(0, cd.deadlineAt - (env && env.now || Date.now()));
    else rem = Math.max(0, Number(cd.remainMs) || 0);
    const secs = Math.ceil(rem / 1000);
    const total = Math.max(1, Number(cd.totalSec) || 1);
    const pct = Math.max(0, Math.min(1, rem / (total * 1000)));
    cdHtml = '<div class="bs-cd"><div class="bs-ring" data-ov="beside-ring" style="--p:' + Math.round(pct * 100) + '"><div class="bs-ring-in"><span data-ov="beside-timer">' + fmtSec(secs) + '</span><small>' + esc(cd.title || '倒计时') + '</small></div></div></div>';
  } else if (Number(bs.countdownSec) > 0) {
    cdHtml = '<div class="bs-cd"><div class="bs-static">' + fmtSec(Number(bs.countdownSec)) + '</div></div>';
  }
  const bg = bs.bgImage ? '<div class="bs-bg" style="background-image:url(&quot;' + esc(bs.bgImage) + '&quot;)"></div>' : '';
  return '<div class="bs-root">' + bg +
    '<div class="bs-grid"></div>' +
    '<div class="bs-content"><div class="bs-kicker">' + esc(eventText(st)) + '</div>' +
    '<h1 class="bs-title">' + esc(title) + '</h1><div class="bs-sub">' + esc(subtitle) + '</div>' +
    '<div class="bs-msg">' + esc(message) + '</div>' + cdHtml +
    '<div class="bs-foot"><span>ARENA STUDIO</span><span>BO' + esc(st.bo || 1) + (st.stage ? ' · ' + esc(st.stage) : '') + '</span></div></div>' +
    '</div>';
}

/* ============================== BLANK ============================== */
export function renderBlank(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const bl = ((st.scene && st.scene.settings && st.scene.settings.blank) || {});
  let mode = q.get('bg') || '';
  if (['image', 'video', 'green', 'none'].indexOf(mode) < 0) mode = '';
  if (!mode) {
    if (bl.greenScreen && bl.greenScreen.enabled) mode = 'green';
    else if (bl.bgVideo) mode = 'video';
    else if (bl.bgImage) mode = 'image';
    else mode = 'none';
  }
  const style = Number(bl.overlayOpacity) >= 0 ? ' style="opacity:' + Math.max(0, Math.min(1, Number(bl.overlayOpacity))) + '"' : '';
  if (mode === 'green') {
    const color = (bl.greenScreen && bl.greenScreen.color) || '#00b140';
    return '<div class="bl-root green" style="background:' + esc(color) + '"></div>';
  }
  if (mode === 'image' && bl.bgImage) return '<div class="bl-root"' + style + '><img class="bl-img" src="' + esc(bl.bgImage) + '" alt=""></div>';
  if (mode === 'video' && bl.bgVideo) return '<div class="bl-root"' + style + '><video class="bl-img" src="' + esc(bl.bgVideo) + '" autoplay muted loop playsinline></video></div>';
  return '<div class="bl-root empty"></div>';
}

/* ============================== MATCH ============================== */
export function renderMatch(st, game, env) {
  const q = (env && env.query) || new URLSearchParams();
  const mode = q.get('mode') === 'final' ? 'final' : 'series';
  const m = st.match || {};
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const blueId = blue.id, redId = red.id;
  let bs = 0, rs = 0;
  if (m.scoreBySide) { bs = Number(m.scoreBySide.blue) || 0; rs = Number(m.scoreBySide.red) || 0; }
  else if (m.score) { bs = Number(m.score[blueId]) || 0; rs = Number(m.score[redId]) || 0; }
  const finished = m.state === 'finished';
  const winSide = m.winnerSide || (finished ? (bs > rs ? 'blue' : (rs > bs ? 'red' : '')) : '');
  const title = mode === 'final' ? (finished ? '最终比分' : '系列赛比分') : '系列赛';
  const games = st.games || [];
  let strips = '';
  for (let i = 0; i < games.length; i++) {
    const g = games[i] || {};
    const r = g.result || {};
    let w = r.winnerSide || '';
    if (!w && r.winnerTeamId) w = (blueId && r.winnerTeamId === blueId) ? 'blue' : (redId && r.winnerTeamId === redId ? 'red' : '');
    if (!w) w = (g.phase === 'finished' && r.winnerTeamId) ? '' : (g.phase === 'finished' ? '' : '');
    const isCur = i === (Number(st.currentGameIndex) || 0);
    strips += '<div class="mt-strip' + (w ? ' ' + w : '') + (isCur ? ' cur' : '') + '"><small>G' + (g.number || i + 1) + '</small><b>' + (w ? (w === 'blue' ? 'W' : 'L') : '·') + '</b><span>' + (w ? esc((w === 'blue' ? blue.name : red.name) || '') : (g.phase === 'pending' ? '未开始' : PHASE_GAME[g.phase] || '')) + '</span>' + (g.isTiebreaker ? '<em>巅峰对决</em>' : '') + '</div>';
  }
  const smvp = m.seriesMvp && m.seriesMvp.playerId ? (findPlayer(st, m.seriesMvp.playerId) || {}) : null;
  return '<div class="mt-root ' + mode + (finished ? ' finished' : '') + '">' +
    '<div class="mt-kicker">' + esc(eventText(st)) + '</div>' +
    '<div class="mt-title">' + esc(title) + ' <small>BO' + esc(st.bo || 1) + ' · 系列赛</small></div>' +
    '<div class="mt-board">' +
    '<div class="mt-team blue' + (winSide === 'blue' ? ' win' : '') + '"><div class="mt-badge">' + badge(blue, 'big') + '</div><div class="mt-name">' + esc(blue.name || SIDE_CN.blue) + '</div><small>' + SIDE_EN.blue + '</small>' + (winSide === 'blue' ? '<div class="mt-win">WINNER</div>' : '') + '</div>' +
    '<div class="mt-score"><span class="' + (winSide === 'blue' ? 'win' : '') + '">' + bs + '</span><em>:</em><span class="' + (winSide === 'red' ? 'win' : '') + '">' + rs + '</span></div>' +
    '<div class="mt-team red' + (winSide === 'red' ? ' win' : '') + '"><div class="mt-badge">' + badge(red, 'big') + '</div><div class="mt-name">' + esc(red.name || SIDE_CN.red) + '</div><small>' + SIDE_EN.red + '</small>' + (winSide === 'red' ? '<div class="mt-win">WINNER</div>' : '') + '</div>' +
    '</div>' +
    '<div class="mt-meta"><span>' + (finished ? '系列赛已结束' : '系列赛进行中') + '</span><span>胜场需求 ' + esc(m.winsNeeded || Math.ceil((st.bo || 1) / 2)) + '</span>' + (smvp ? '<span>系列赛 MVP · ' + esc(smvp.name || smvp.id || '') + '</span>' : '') + '</div>' +
    (games.length ? '<div class="mt-strips">' + strips + '</div>' : '') +
    '<div class="mt-foot"><span>ARENA STUDIO</span><span>' + esc(st.stage || '') + '</span></div>' +
    '</div>';
}

/* ============================== EVENT ============================== */
export function renderEvent(st, game, env) {
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  const bg = st.posterUrl ? '<div class="ev-bg" style="background-image:url(&quot;' + esc(st.posterUrl) + '&quot;)"></div>' : '';
  const rules = st.rules || {};
  const ruleText = rules.ruleTitle || (rules.globalBp ? '全局 BP' : '常规 BP');
  const dateTxt = st.updatedAt ? new Date(Number(st.updatedAt)).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '.') : '';
  return '<div class="ev-root">' + bg + '<div class="ev-grid"></div><div class="ev-glow"></div>' +
    '<div class="ev-top"><span class="ev-brand">ARENA STUDIO</span><span class="ev-plat">' + esc(st.platform || '5v5 MOBA') + '</span></div>' +
    '<div class="ev-main">' +
    '<div class="ev-kicker">' + esc(st.stage || '赛事信息') + '</div>' +
    '<h1 class="ev-title">' + esc(st.eventName || st.name || 'ARENA 赛事') + '</h1>' +
    '<div class="ev-sub">' + esc(st.name || '') + '</div>' +
    '<div class="ev-match"><div class="ev-team blue">' + badge(blue, 'big') + '<b>' + esc(blue.name || SIDE_CN.blue) + '</b><small>' + SIDE_EN.blue + '</small></div>' +
    '<div class="ev-vs"><span>VS</span><em>' + esc('BO' + (st.bo || 1)) + '</em></div>' +
    '<div class="ev-team red"><b>' + esc(red.name || SIDE_CN.red) + '</b><small>' + SIDE_EN.red + '</small>' + badge(red, 'big') + '</div></div>' +
    '<div class="ev-chips"><span>第 ' + esc(no) + ' 局</span><span>' + esc(ruleText) + '</span><span>每方禁用 ' + esc(rules.banCount || 0) + '</span>' + (dateTxt ? '<span>' + esc(dateTxt) + '</span>' : '') + '</div>' +
    '</div>' +
    '<div class="ev-foot"><span>' + esc(st.eventName || st.name || '') + '</span><span>比赛第 ' + esc(no) + ' 局 · 大比分 ' + sc.blue + ' : ' + sc.red + '</span></div>' +
    '</div>';
}

/* ============================== SCENE / BUILD ============================== */
export function renderPlaceholder(title, sub, code) {
  return '<div class="ov-placeholder"><div class="op-brand">ARENA STUDIO</div><div class="op-kicker">OVERLAY</div><h2>' + esc(title || '等待数据') + '</h2><p>' + esc(sub || '') + '</p>' + (code ? '<div class="op-code">ROOM · ' + esc(code) + '</div>' : '') + '</div>';
}
function miniScore(st, game) {
  const sb = normScoreboard(st, game);
  const blue = teamForSide(st, game, 'blue'), red = teamForSide(st, game, 'red');
  const sc = scoreOf(st);
  return '<div class="sc-mini"><span class="blue">' + esc(blue.shortName || blue.name || '蓝') + ' <b>' + sb.teams.blue.kills + '</b></span><span class="sc-mini-c"><i data-ov="clock-mini">' + fmtSec(Number(sb.clock.baseSec) || 0) + '</i><small>大比分 ' + sc.blue + ' : ' + sc.red + '</small></span><span class="red"><b>' + sb.teams.red.kills + '</b> ' + esc(red.shortName || red.name || '红') + '</span></div>';
}
// BP 板固定使用 .stgbp 渲染（/overlay/bp、控制台预览/直播、OBS 直链一致）。
export function build(kind, st, env) {
  const game = currentGame(st);
  const e = Object.assign({}, env || {}, { st: st, game: game });
  if (!st) return renderPlaceholder('等待数据', '正在连接导播台…', (env && env.code) || '');
  if (e.query && e.query.get && e.query.get('modern') === '1' && kind !== 'scene' && kind !== 'bp') {
    const z = renderSceneStage(kind, st, game, e);
    if (z) return z;
  }
  switch (kind) {
    case 'bp': return renderBpStage(st, game, e);
    case 'lineup': return renderLineup(st, game, e);
    case 'peak': return renderPeak(st, game, e);
    case 'scoreboard': return renderScoreboard(st, game, e);
    case 'postgame': return renderPostgame(st, game, e);
    case 'mvp': return renderMvp(st, game, e);
    case 'starting': return renderStarting(st, game, e);
    case 'beside': return renderBeside(st, game, e);
    case 'blank': return renderBlank(st, game, e);
    case 'match': return renderMatch(st, game, e);
    case 'event': return renderEvent(st, game, e);
    case 'scene': {
      const q = e.query || new URLSearchParams();
      const cur = (st.scene && st.scene.current) || 'blank';
      let html;
      if (['bp', 'lineup', 'peak', 'scoreboard', 'postgame', 'mvp', 'starting', 'beside', 'blank', 'match', 'event'].indexOf(cur) >= 0) html = build(cur, st, e);
      else html = renderPlaceholder('场景：' + cur, '当前场景类型没有独立画面', st.code);
      if (q.get('withScoreboard') === '1' && ['bp', 'lineup', 'peak', 'starting'].indexOf(cur) >= 0) {
        const sb = (game && game.scoreboard) || {};
        if (sb.visible !== false) html += miniScore(st, game);
      }
      return html;
    }
    default: return renderPlaceholder('未知画面类型：' + kind, '可用路由：scene / bp / lineup / peak / scoreboard / postgame / mvp / starting / beside / blank / match / event', st.code);
  }
}
