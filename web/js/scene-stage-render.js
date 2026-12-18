// ARENA STUDIO · 自绘场景预览渲染器（仅在 ?modern=1 时启用；纯 HTML/CSS 实现）
import { getHero, LANES, LANE_KEYS, LANE_NAME, LANE_EN } from './heroes.js';

function zesc(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
function sideTeam(st, game, side) {
  const t = (st && st.teams) || {};
  const id = game ? (side === 'blue' ? game.blueTeamId : game.redTeamId) : null;
  if (id) { if (t.blue && t.blue.id === id) return t.blue; if (t.red && t.red.id === id) return t.red; }
  return t[side] || { id: side, name: side === 'blue' ? '蓝色方' : '红色方', shortName: side === 'blue' ? '蓝' : '红', players: [] };
}
function zfindPlayer(st, id) {
  if (!id) return null; const t = (st && st.teams) || {};
  const lists = [(t.blue && t.blue.players) || [], (t.red && t.red.players) || []];
  for (const l of lists) for (const p of l) if (p && p.id === id) return p;
  return null;
}
function zBadge(team, side, cls) {
  const t = team || {}; const logo = t.logoUrl ? '<img src="' + zesc(t.logoUrl) + '" alt="" onerror="this.style.display=&quot;none&quot;">' : '';
  return '<span class="scn-badge ' + side + ' ' + (cls || '') + '">' + logo + '<em>' + zesc(String(t.shortName || t.name || (side === 'blue' ? '蓝' : '红')).slice(0, 2)) + '</em></span>';
}
function zHeroAv(id, cls) {
  const h = id ? getHero(id) : null;
  if (!h) return '<span class="scn-hav ph ' + (cls || '') + '"><i>?</i></span>';
  const img = (h.images && (h.images.portrait || h.images.avatar)) || '';
  return '<span class="scn-hav ' + (cls || '') + '"><img src="' + zesc(img) + '" alt="" onerror="this.style.display=&quot;none&quot;;this.parentNode.classList.add(&quot;broken&quot;)"><i>' + zesc((h.name || '?').slice(0, 1)) + '</i></span>';
}
function hName(id) { const h = id ? getHero(id) : null; return h && h.name ? h.name : (id ? String(id) : '—'); }
function zScore(st) { const sb = ((st.match || {}).scoreBySide) || {}; return { blue: Number(sb.blue) || 0, red: Number(sb.red) || 0 }; }
function zEvent(st) { return [st.eventName || st.name || '', st.stage || ''].filter(Boolean).join(' · ') || 'ARENA STUDIO'; }
export function laneSvg(lane) {
  const paths = {
    top: '<path d="M12 2l7 3v6c0 5-3 8-7 11-4-3-7-6-7-11V5z"/><path d="M12 8v8M8 12h8"/>',
    jungle: '<path d="M5 19c6-1 11-4 14-12M5 19c1-6 4-11 12-14M5 19l4-7M19 7l-6 3"/>',
    mid: '<path d="M12 2l4 10-4 10-4-10z"/><path d="M12 8l-2 4 2 4 2-4z"/>',
    adc: '<circle cx="12" cy="12" r="3"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    support: '<path d="M12 20s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.5-7 10-7 10z"/>'
  };
  return '<svg class="scn-lane-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (paths[lane] || paths.mid) + '</svg>';
}
function lineRows(st, game, side) {
  const lu = (game && game.lineup) || {};
  const lt = (lu.teams && lu.teams[side]) || {};
  const picks = ((game && game.bp && game.bp.picks && game.bp.picks[side]) || []);
  const team = sideTeam(st, game, side);
  return LANES.map(function (l, i) {
    const key = l.key || l; const cur = lt[key] || {};
    const pk = picks[i] || {};
    const heroId = cur.heroId || pk.heroId || null;
    const p = (team.players || [])[i] || {};
    return { lane: key, index: i, heroId: heroId, playerName: p.name || cur.playerId || '待定', playerId: cur.playerId || p.id || null };
  });
}

/* ================= 阵容 ================= */
export function renderLineupScene(st, game, env) {
  const blue = sideTeam(st, game, 'blue'), red = sideTeam(st, game, 'red');
  const sc = zScore(st); const no = (game && game.number) || ((Number(st.currentGameIndex) || 0) + 1);
  function sideHtml(side, team, score) {
    const rows = lineRows(st, game, side);
    const laneHead = rows.map(function (r) { return '<span class="scn-lu-lane">' + laneSvg(r.lane) + '<small>' + zesc(LANE_NAME[r.lane] || '') + '</small></span>'; }).join('');
    const cols = rows.map(function (r, i) {
      const h = r.heroId ? getHero(r.heroId) : null;
      const filled = !!(h && r.heroId);
      return '<div class="scn-lu-col' + (filled ? ' filled' : '') + '" style="--i:' + i + '">' +
        '<div class="scn-lu-slot">' + (filled ? zHeroAv(r.heroId, 'big') + '<b>' + zesc(hName(r.heroId)) + '</b>' : '<span class="scn-lu-slot-mark">' + laneSvg(r.lane) + '</span>') + '</div>' +
        '<div class="scn-lu-pname">' + zesc(r.playerName) + '</div></div>';
    }).join('');
    const spells = rows.map(function (r) { const j = r.lane === 'jungle'; return '<span class="scn-lu-spell' + (j ? ' smite' : '') + '" title="' + (j ? '惩击' : '闪现') + '">' + (j ? '惩' : '闪') + '</span>'; }).join('');
    return '<section class="scn-lu-side ' + side + '">' +
      '<div class="scn-lu-lanes">' + laneHead + '</div>' +
      '<div class="scn-lu-cols">' + cols + '</div>' +
      '<div class="scn-lu-spells">' + spells + '</div>' +
      '<div class="scn-lu-foot">' +
        (side === 'blue' ? '<div class="scn-lu-team"><b>' + zesc(team.name || '') + '</b>' + zBadge(team, side, 'big') + '</div>' : '') +
        '<div class="scn-lu-score">' + score + '</div>' +
        (side === 'red' ? '<div class="scn-lu-team rev"><b>' + zesc(team.name || '') + '</b>' + zBadge(team, side, 'big') + '</div>' : '') +
      '</div></section>';
  }
  return '<div class="scn-root scn-lu">' +
    '<div class="scn-sky"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div>' +
    '<div class="scn-lu-head"><span>' + zesc(zEvent(st)) + '</span><i>·</i><span>BO' + zesc(st.bo || 1) + '</span><i>·</i><span>第 ' + zesc(no) + ' 局</span></div>' +
    '<div class="scn-lu-grid">' + sideHtml('blue', blue, sc.blue) + '<div class="scn-lu-vs"><small>LINEUP</small><b>VS</b><span>阵容确认</span></div>' + sideHtml('red', red, sc.red) + '</div>' +
  '</div>';
}

/* ================= 赛间 ================= */
export function renderBesideScene(st, game, env) {
  const bs = (st.scene && st.scene.settings && st.scene.settings.beside) || {};
  const cd = st.countdown || {};
  let rem = 0;
  if (cd.visible && cd.running && cd.deadlineAt) rem = Math.max(0, cd.deadlineAt - ((env && env.now) || Date.now()));
  else if (cd.visible) rem = Math.max(0, Number(cd.remainMs) || 0);
  else if (Number(bs.countdownSec) > 0) rem = Number(bs.countdownSec) * 1000;
  const secs = Math.max(0, Math.ceil(rem / 1000));
  const mm = String(Math.floor(secs / 60)).padStart(2, '0'); const ss = String(secs % 60).padStart(2, '0');
  const blue = sideTeam(st, game, 'blue'), red = sideTeam(st, game, 'red');
  const sc = zScore(st);
  function sideList(side) {
    const team = side === 'blue' ? blue : red; const rows = lineRows(st, game, side);
    return '<div class="scn-bs-players ' + side + '">' + rows.map(function (r, i) {
      return '<div class="scn-bs-pcard" style="--i:' + i + '"><div class="scn-bs-pinfo"><b>' + zesc((((team.players || [])[i]) || {}).name || r.playerName) + '</b><small>' + zesc(LANE_NAME[r.lane] || '') + '</small></div><span class="scn-bs-lico">' + laneSvg(r.lane) + '</span></div>';
    }).join('') + '</div>';
  }
  const title = bs.title || '距离比赛开始还有';
  const sub = bs.subtitle || zEvent(st);
  return '<div class="scn-root scn-bs">' +
    '<div class="scn-sky"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div>' +
    sideList('blue') + sideList('red') +
    '<div class="scn-bs-center">' +
      '<div class="scn-bs-title">' + zesc(title) + '</div>' +
      '<div class="scn-bs-clock"><span>' + mm + '</span><em>✦</em><span>' + ss + '</span></div>' +
      '<div class="scn-bs-score"><div class="scn-bs-team blue">' + zBadge(blue, 'blue') + '<div class="scn-bs-t"><b>' + zesc(blue.name || '') + '</b><small>BLUE SIDE</small></div></div>' +
        '<div class="scn-bs-mid"><div class="scn-bs-nums"><b>' + sc.blue + '</b><i>:</i><b>' + sc.red + '</b></div><div class="scn-bs-tags"><span>BO' + zesc(st.bo || 1) + '</span><span>全局 BP</span><span>' + zesc(st.stage || '季后赛') + '</span></div></div>' +
        '<div class="scn-bs-team red"><div class="scn-bs-t"><b>' + zesc(red.name || '') + '</b><small>RED SIDE</small></div>' + zBadge(red, 'red') + '</div></div>' +
      '<div class="scn-bs-msg">' + zesc(bs.message || '') + '</div>' +
    '</div></div>';
}

/* ================= 巅峰对决 ================= */
export function renderPeakScene(st, game, env) {
  const peak = (game && game.peak) || {}; const active = !!peak.active;
  const blue = sideTeam(st, game, 'blue'), red = sideTeam(st, game, 'red');
  const slots = peak.slots || { blue: {}, red: {} };
  const order = (peak.revealOrder && peak.revealOrder.length ? peak.revealOrder : LANE_KEYS).slice();
  const revIdx = Number(peak.revealIndex) || 0; const all = !!peak.allRevealed;
  let cols = '';
  order.forEach(function (lane, i) {
    const bs = (slots.blue && slots.blue[lane]) || {}, rs = (slots.red && slots.red[lane]) || {};
    const laneName = (LANES.find(function (x) { return x.key === lane; }) || {}).name || LANE_NAME[lane] || lane;
    function cell(s, side) {
      const heroId = s.heroId || ''; const shown = !!s.revealed && !!heroId;
      const pn = zfindPlayer(st, s.playerId); const team = side === 'blue' ? blue : red;
      const idx = LANE_KEYS.indexOf(lane); const fallback = (((team.players || [])[idx] || {}).name) || '';
      return '<div class="scn-pk-cell ' + side + (shown ? ' on' : '') + '">' + zHeroAv(shown ? heroId : '', 'pk') + '<b>' + (shown ? zesc(hName(heroId)) : '待揭晓') + '</b><small>' + zesc((pn && pn.name) || fallback) + '</small></div>';
    }
    cols += '<div class="scn-pk-col' + (i < revIdx || all ? ' done' : '') + '"><div class="scn-pk-lane">' + laneSvg(lane) + '<b>' + zesc(laneName) + '</b></div>' + cell(bs, 'blue') + '<div class="scn-pk-vs">VS</div>' + cell(rs, 'red') + '</div>';
  });
  if (!active) return '<div class="scn-root scn-pk inactive"><div class="scn-sky"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div></div>';
  return '<div class="scn-root scn-pk active"><div class="scn-sky"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div>' +
    '<div class="scn-pk-head"><small>PEAK DUEL</small><h1>巅峰对决</h1><span>' + (all ? '五路阵容全部揭晓' : '逐路揭晓 ' + Math.min(revIdx, 5) + ' / 5') + '</span></div>' +
    '<div class="scn-pk-grid">' + cols + '</div>' +
    '<div class="scn-pk-foot">' + zBadge(blue, 'blue') + '<span>' + zesc(blue.name || '') + ' <b>VS</b> ' + zesc(red.name || '') + '</span>' + zBadge(red, 'red') + '</div></div>';
}

/* ================= MVP ================= */
export function renderMvpScene(st, game, env) {
  const mvp = (game && game.mvp) || {};
  let player = zfindPlayer(st, mvp.playerId);
  if (!player) player = ((sideTeam(st, game, 'blue').players || [])[0]) || null;
  const team = sideTeam(st, game, 'blue'); const red = sideTeam(st, game, 'red');
  const inBlue = !!(player && (team.players || []).some(function (p) { return p.id === player.id; }));
  const pteam = inBlue ? team : red; const side = inBlue ? 'blue' : 'red';
  const heroId = mvp.heroId || (player && player.signatureHeroId) || '';
  const hero = heroId ? getHero(heroId) : null;
  const laneKey = (player && player.lane) || 'top';
  const stats = mvp.stats || {};
  const title = mvp.title || '全场最佳';
  const pname = (player && player.name) || '等待选定';
  const sTxt = function (v) { return (v === null || v === undefined || v === '') ? '—' : String(v); };
  const kda = (stats.kills === null || stats.kills === undefined) && (stats.deaths === null || stats.deaths === undefined) && (stats.assists === null || stats.assists === undefined) ? '—' : [sTxt(stats.kills || 0), sTxt(stats.deaths || 0), sTxt(stats.assists || 0)].join(' / ');
  const pct = function (v) { return (v === null || v === undefined || v === '') ? '—' : (Math.round(Number(v)) + '%'); };
  return '<div class="scn-root scn-mvp">' +
    '<div class="scn-mvp-bg"><i></i><i></i><i></i><span class="wm">MVP</span></div>' +
    '<div class="scn-mvp-main">' +
      '<div class="scn-mvp-seal"><span>★</span><b>' + zesc(title) + '</b><small>MATCH MOST VALUABLE PLAYER</small></div>' +
      '<div class="scn-mvp-big"><span>M</span><span>V</span><span>P</span></div>' +
      '<div class="scn-mvp-name">' + zesc(pname) + '</div>' +
      '<div class="scn-mvp-meta"><span class="scn-mvp-chip">' + zesc(pteam.name || '') + '</span><span>·</span><span>' + zesc(LANE_NAME[laneKey] || '') + '</span><span>·</span><span>' + zesc(hero ? (hero.name || '') : '英雄待选择') + '</span></div>' +
      '<div class="scn-mvp-rule"><i></i><em>✦</em><i></i></div>' +
    '</div>' +
    '<div class="scn-mvp-side">' +
      '<div class="scn-mvp-hero">' + zHeroAv(heroId, 'mvp') + '<div><small>本局英雄</small><b>' + zesc(hero ? (hero.name || '') : '暂无') + '</b></div></div>' +
      '<div class="scn-mvp-stats">' +
        '<div><small>K / D / A</small><b>' + zesc(kda) + '</b></div>' +
        '<div><small>伤害占比</small><b>' + zesc(pct(stats.damageShare)) + '</b></div>' +
        '<div><small>参团率</small><b>' + zesc(pct(stats.participation)) + '</b></div>' +
      '</div>' +
      '<div class="scn-mvp-event">' + zesc(zEvent(st)) + '</div>' +
    '</div></div>';
}

/* ================= 赛后数据 ================= */
export function renderPostgameScene(st, game, env) {
  const blue = sideTeam(st, game, 'blue'), red = sideTeam(st, game, 'red');
  const pg = (game && game.postgame) || {}; const pgTeams = pg.teams || {};
  function group(side) {
    const team = side === 'blue' ? blue : red; const rows = lineRows(st, game, side);
    const pgr = (pgTeams[side] && pgTeams[side].players) || [];
    return '<div class="scn-pg-group ' + side + '">' + rows.map(function (r, i) {
      const p = ((team.players || [])[i]) || {}; const pr = pgr[i] || {};
      const heroId = r.heroId || pr.heroId || '';
      const kills = (pr.kills === null || pr.kills === undefined) ? 0 : pr.kills;
      const deaths = (pr.deaths === null || pr.deaths === undefined) ? 0 : pr.deaths;
      const assists = (pr.assists === null || pr.assists === undefined) ? 0 : pr.assists;
      return '<article class="scn-pg-card" style="--i:' + i + '">' +
        '<div class="scn-pg-orn"></div>' +
        '<div class="scn-pg-av">' + zHeroAv(heroId, 'pg') + '</div>' +
        '<div class="scn-pg-hname">' + zesc(heroId ? hName(heroId) : '待选择') + '</div>' +
        '<div class="scn-pg-div"></div>' +
        '<div class="scn-pg-stat"><small>击杀</small><b>' + zesc(kills) + '</b></div>' +
        '<div class="scn-pg-kda"><small>K / D / A</small><b>' + zesc(kills + ' / ' + deaths + ' / ' + assists) + '</b></div>' +
        '<div class="scn-pg-lane"><span>' + laneSvg(r.lane) + '</span><small>' + zesc(LANE_NAME[r.lane] || '') + '</small></div>' +
        '<div class="scn-pg-pname">' + zesc(p.name || r.playerName) + '</div>' +
      '</article>';
    }).join('') + '</div>';
  }
  return '<div class="scn-root scn-pg">' +
    '<div class="scn-pg-bg"><i class="r1"></i><i class="r2"></i><i class="r3"></i><i class="glow"></i></div>' +
    '<header class="scn-pg-head">' +
      '<div class="scn-pg-team blue"><small><em>蓝方</em> BLUE SIDE</small><div>' + zBadge(blue, 'blue', 'gold') + '<h1>' + zesc(blue.name || '') + '</h1></div></div>' +
      '<div class="scn-pg-vs"><span><i>◆</i></span><b>VS</b></div>' +
      '<div class="scn-pg-team red"><small>RED SIDE <em>红方</em></small><div><h1>' + zesc(red.name || '') + '</h1>' + zBadge(red, 'red', 'gold') + '</div></div>' +
    '</header>' +
    '<div class="scn-pg-field">' + group('blue') + '<div class="scn-pg-midline"><i></i><em>✦</em><i></i></div>' + group('red') + '</div>' +
    '<footer class="scn-pg-foot"><span>' + zesc(zEvent(st)) + '</span><i>·</i><span>BO' + zesc(st.bo || 1) + '</span><i>·</i><span>第 ' + zesc((game && game.number) || 1) + ' 局 赛后数据</span></footer>' +
  '</div>';
}

export function renderSceneStage(kind, st, game, env) {
  if (kind === 'lineup') return renderLineupScene(st, game, env);
  if (kind === 'beside') return renderBesideScene(st, game, env);
  if (kind === 'peak') return renderPeakScene(st, game, env);
  if (kind === 'mvp') return renderMvpScene(st, game, env);
  if (kind === 'postgame') return renderPostgameScene(st, game, env);
  return null;
}
