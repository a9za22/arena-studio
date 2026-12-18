// ARENA STUDIO · 经典固定预览 BP 场景渲染（1920×1080）
// 浅色玻璃双队卡 + 禁用槽 + 比分选人面板，纯前端自绘实现。
// 样式使用自有类名 stg-*；主题色由 #stage[data-stage-theme] 控制。
import { getHero, teamOf, LANES } from './heroes.js';

function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
}
const SIDE_CN = { blue: '蓝色方', red: '红色方' };
const SIDE_EN = { blue: 'BLUE SIDE', red: 'RED SIDE' };
const ACTION_CN = { ban: '禁用', pick: '选用' };

function laneIcon(lane) {
  const P = {
    top: '<path d="M5 4l15 15M19 4L4 19"/><path d="M4 8l4-4M16 20l4-4"/><path d="M17 7l-2 2M7 17l2-2"/>',
    jungle: '<path d="M12 3c3 3 5 7 4 12-1 4-4 6-4 6s-3-2-4-6c-1-5 1-9 4-12z"/><path d="M12 8v13"/><path d="M12 12l4-3M12 15l-4-3"/>',
    mid: '<path d="M12 3l8 9-8 9-8-9z"/><path d="M12 8l4 4-4 4-4-4z"/>',
    adc: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    support: '<path d="M12 20s-7-4.2-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.8-7 10-7 10z"/>'
  };
  return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[lane] || P.mid) + '</svg>';
}
function logoHtml(team, side, cls) {
  const t = team || {};
  const name = t.shortName || t.name || (side === 'blue' ? '蓝' : '红');
  if (t.logoUrl) {
    return '<span class="stg-logo ' + (cls || '') + ' ' + side + '"><img src="' + esc(t.logoUrl) + '" alt="" draggable="false" onerror="this.style.display=&quot;none&quot;;this.parentNode.classList.add(&quot;is-fallback&quot;)"><b>' + esc(String(name).slice(0, 2)) + '</b></span>';
  }
  return '<span class="stg-logo ' + (cls || '') + ' ' + side + ' is-fallback"><b>' + esc(String(name).slice(0, 2)) + '</b></span>';
}
function findPlayer(st, id) {
  if (!id) return null;
  const t = (st && st.teams) || {};
  const lists = [(t.blue && t.blue.players) || [], (t.red && t.red.players) || [], (t.blue && t.blue.subs) || [], (t.red && t.red.subs) || []];
  for (let i = 0; i < lists.length; i++) for (let j = 0; j < lists[i].length; j++) if (lists[i][j] && lists[i][j].id === id) return lists[i][j];
  return null;
}
function heroPic(h) {
  const im = (h && h.images) || {};
  return im.portrait || im.avatar || im.ban || '';
}

export function renderBpStage(st, game, env) {
  const bp = (game && game.bp) || {};
  const rule = bp.rule || st.rules || {};
  const banCount = Math.max(0, Math.min(5, Number(rule.banCount) || 0));
  const banSlots = Math.max(5, banCount);
  const phase = bp.phase || 'idle';
  const turn = (phase === 'banning' || phase === 'picking' || phase === 'swapping') ? (bp.turn || null) : null;
  const pres0 = bp.preselect || null;
  const pres = (pres0 && turn && pres0.heroId) ? pres0 : null;
  const picks = bp.picks || { blue: [], red: [] };
  const bans = bp.bans || { blue: [], red: [] };
  const fresh = (env && env.bpNew) || { picks: { blue: [], red: [] }, bans: { blue: [], red: [] } };
  const blue = teamOf(st, 'blue') || { name: '蓝色方', players: [] };
  const red = teamOf(st, 'red') || { name: '红色方', players: [] };
  const sc = (st.match && st.match.scoreBySide) || { blue: 0, red: 0 };
  const gameNo = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);

  function playerAt(team, side, i) {
    const s = (picks[side] || [])[i] || {};
    return findPlayer(st, s.playerId) || (team.players && team.players[i]) || { name: '待定 · ' + ((LANES[i] && LANES[i].name) || '') };
  }

  function teamPanel(side) {
    const team = side === 'blue' ? blue : red;
    const isTurn = !!(turn && turn.side === side && (turn.action === 'pick' || turn.action === 'ban'));
    let roster = '';
    for (let i = 0; i < 5; i++) {
      const lane = LANES[i] || { key: 'mid', name: '中路' };
      const p = (team.players && team.players[i]) || {};
      roster += '<div class="stg-player"><span class="stg-role">' + laneIcon(lane.key) + '</span><b>' + esc(p.name || p.id || ('选手 ' + (i + 1))) + '</b><small>' + esc(lane.name) + '</small></div>';
    }
    return '<section class="stg-team ' + side + (isTurn ? ' is-turn' : '') + '" data-stg-side="' + side + '">' +
      '<span class="stg-team-tag">' + SIDE_CN[side] + ' · ' + SIDE_EN[side] + '</span>' +
      '<div class="stg-team-brand">' + logoHtml(team, side, 'big') + '<h1>' + esc(team.name || SIDE_CN[side]) + '</h1></div>' +
      '<div class="stg-team-sigil" aria-hidden="true"></div>' +
      '<div class="stg-roster">' + roster + '</div>' +
      '</section>';
  }

  function pickRow(side) {
    const team = side === 'blue' ? blue : red;
    let cells = '';
    for (let i = 0; i < 5; i++) {
      const lane = LANES[i] || { key: 'mid', name: '中路', short: '中路' };
      const s = (picks[side] || [])[i] || {};
      const heroId = s.heroId || '';
      const pre = !!(pres && pres.side === side && pres.heroId && turn && turn.action === 'pick' && (Number(turn.slot) - 1) === i && (!pres.stepIndex || pres.stepIndex === bp.stepIndex));
      const shownId = heroId || (pre ? pres.heroId : '');
      const h = shownId ? getHero(shownId) : null;
      const active = !!(turn && turn.side === side && turn.action === 'pick' && (Number(turn.slot) - 1) === i);
      const isNew = !!(heroId && fresh.picks && fresh.picks[side] && fresh.picks[side].indexOf(i) >= 0);
      const p = playerAt(team, side, i);
      const cls = 'stg-slot ' + side + (heroId ? ' is-filled' : '') + (pre && !heroId ? ' is-pre' : '') + (active ? ' is-active' : '') + (isNew ? ' is-new' : '') + (h ? ' has-hero' : '');
      if (h) {
        cells += '<div class="' + cls + '" data-slot="' + i + '">' +
          '<img class="stg-slot-img" src="' + esc(heroPic(h)) + '" alt="' + esc(h.name) + '" draggable="false">' +
          '<span class="stg-slot-shade"></span>' +
          (active ? '<span class="stg-slot-flag"><i></i>选择中</span>' : (pre && !heroId ? '<span class="stg-slot-flag is-pre">预选</span>' : '')) +
          '<span class="stg-slot-foot"><b>' + esc(h.name || '') + '</b><small>' + esc(p.name || '') + '</small></span>' +
          '</div>';
      } else {
        cells += '<div class="' + cls + '" data-slot="' + i + '">' +
          '<span class="stg-slot-dash">—</span>' +
          (active ? '<span class="stg-slot-flag"><i></i>选择中</span>' : '') +
          '<span class="stg-slot-lane">' + esc(lane.name) + '</span>' +
          '<span class="stg-slot-foot"><small>' + esc(p.name || '') + '</small></span>' +
          '</div>';
      }
    }
    return '<div class="stg-pickrow ' + side + (turn && turn.side === side && turn.action === 'pick' ? ' is-turn' : '') + '" data-stg-side="' + side + '">' + cells + '</div>';
  }

  function bansRow(side) {
    const list = bans[side] || [];
    let out = '';
    for (let i = 0; i < banSlots; i++) {
      const s = list[i] || {};
      const heroId = s.heroId || '';
      const h = heroId ? getHero(heroId) : null;
      const active = !!(turn && turn.side === side && turn.action === 'ban' && (Number(turn.slot) - 1) === i);
      const isNew = !!(heroId && fresh.bans && fresh.bans[side] && fresh.bans[side].indexOf(i) >= 0);
      const cls = 'stg-ban ' + side + (heroId ? ' is-filled' : '') + (active ? ' is-active' : '') + (isNew ? ' is-new' : '');
      if (h) {
        out += '<span class="' + cls + '" title="' + esc(h.name) + '"><img src="' + esc(heroPic(h)) + '" alt="" draggable="false"><i class="stg-ban-x">×</i></span>';
      } else {
        out += '<span class="' + cls + '"' + (active ? ' title="禁用中"' : '') + '><i class="stg-ban-empty"></i></span>';
      }
    }
    return '<div class="stg-bans ' + side + '">' + out + '</div>';
  }

  function miniRow(side) {
    const team = side === 'blue' ? blue : red;
    let cells = '';
    for (let i = 0; i < 5; i++) {
      const lane = LANES[i] || { key: 'mid', name: '中路' };
      const s = (picks[side] || [])[i] || {};
      const heroId = s.heroId || '';
      const h = heroId ? getHero(heroId) : null;
      const p = playerAt(team, side, i);
      const isNew = !!(heroId && fresh.picks && fresh.picks[side] && fresh.picks[side].indexOf(i) >= 0);
      const active = !!(turn && turn.side === side && turn.action === 'pick' && (Number(turn.slot) - 1) === i);
      cells += '<div class="stg-mini ' + side + (h ? ' has-hero' : '') + (isNew ? ' is-new' : '') + (active ? ' is-active' : '') + '">' +
        (h ? '<span class="stg-mini-pic"><img src="' + esc(heroPic(h)) + '" alt="" draggable="false"></span>' : '<span class="stg-mini-ico">' + laneIcon(lane.key) + '</span>') +
        '<b>' + esc(p.name || p.id || '—') + '</b><small>' + esc(h ? h.name : lane.name) + '</small></div>';
    }
    return '<div class="stg-mini-row ' + side + '">' + cells + '</div>';
  }

  const teamsHtml = teamPanel('blue') + teamPanel('red');
  const picksHtml = pickRow('blue') + pickRow('red');
  const usedHtml = '<div class="stg-used">' + bansRow('blue') +
    '<div class="stg-used-label"><span>已使用英雄</span><small>' + esc(gameNo ? ('第 ' + gameNo + ' 局') : '全局 BP') + (phase === 'done' ? ' · 已完成' : '') + '</small></div>' +
    bansRow('red') + '</div>';

  const scoreHtml = '<div class="stg-score' + (turn ? ' is-live' : '') + '">' +
    '<div class="stg-score-ends" aria-hidden="true"><i></i><i></i><span class="stg-score-ends-right"><i></i><i></i></span></div>' +
    '<div class="stg-score-head">' +
      '<div class="stg-score-side blue"><span class="stg-score-name">' + esc(blue.name || blue.shortName || SIDE_CN.blue) + '</span>' + logoHtml(blue, 'blue', 'sm') + '</div>' +
      '<div class="stg-score-center"><b class="blue">' + esc(Number(sc.blue) || 0) + '</b><i>–</i><b class="red">' + esc(Number(sc.red) || 0) + '</b></div>' +
      '<div class="stg-score-side red">' + logoHtml(red, 'red', 'sm') + '<span class="stg-score-name">' + esc(red.name || red.shortName || SIDE_CN.red) + '</span></div>' +
    '</div>' +
    '<div class="stg-score-rosters">' + miniRow('blue') + '<span class="stg-score-midline" aria-hidden="true"></span>' + miniRow('red') + '</div>' +
    '</div>';

  return '<div class="stgbp" data-stg-phase="' + esc(phase) + '" data-stg-game="' + esc(gameNo) + '">' +
    '<div class="stgbp-bg" aria-hidden="true"><i class="stg-mesh m1"></i><i class="stg-mesh m2"></i><i class="stg-mesh m3"></i><i class="stg-mesh m4"></i><span class="stg-grain"></span></div>' +
    '<div class="stgbp-inner">' +
      '<div class="stg-teams">' + teamsHtml + '</div>' +
      '<div class="stg-picks">' + picksHtml + '</div>' +
      usedHtml +
      scoreHtml +
    '</div>' +
    '</div>';
}
