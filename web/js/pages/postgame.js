// ARENA STUDIO — Postgame data (players / resources / matchup), validation, OCR, MVP
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, openModal, confirmDialog, fmtGold, fmtNum } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_KEYS, getHero, heroName, heroImg } from '../heroes.js';
import { openHeroPicker } from './peak.js';

const RES_FIELDS = [
  ['kills', '击杀', 'number'], ['towers', '推塔', 'number'], ['gold', '经济', 'number'],
  ['tyrant', '暴君', 'number'], ['overlord', '主宰', 'number'], ['shadowTyrant', '暗影暴君', 'number'],
  ['shadowOverlord', '暗影主宰', 'number'], ['stormDragon', '风暴龙王', 'number']
];
const PLAYER_FIELDS = [
  ['kills', '击杀'], ['deaths', '死亡'], ['assists', '助攻'], ['gold', '经济'],
  ['damageDealt', '输出伤害'], ['damageTaken', '承受伤害'], ['damageShare', '输出占比%'], ['participation', '参团率%']
];
const MVP_STAT_KEYS = ['kills', 'deaths', 'assists', 'gold', 'damageDealt', 'damageTaken', 'damageShare', 'participation'];
function curGame(st) { return (st.games || [])[st.currentGameIndex || 0] || null; }
function sideName(s) { return s === 'blue' ? '蓝方' : '红方'; }
function laneName(k) { const l = LANES.find(x => x.key === k); return l ? l.name : k; }
function num(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return isNaN(n) ? null : n; }
function fmtVal(v, f) {
  if (v === null || v === undefined || v === '') return '—';
  if (f === 'gold') return fmtGold(v);
  if (f === 'percent') return v + '%';
  return String(v);
}
function heroAt(st, game, side, lane, idx, stat) {
  if (stat && stat.heroId) return stat.heroId;
  const lu = game.lineup && game.lineup.teams && game.lineup.teams[side];
  if (lu && lu[lane] && lu[lane].heroId) return lu[lane].heroId;
  const bp = game.bp || {};
  if (bp.picks && bp.picks[side] && bp.picks[side][idx] && bp.picks[side][idx].heroId) return bp.picks[side][idx].heroId;
  return null;
}
function buildDraft(st, game) {
  const pg = game.postgame || {};
  const out = { blue: { players: [], resources: {} }, red: { players: [], resources: {} } };
  for (const side of ['blue', 'red']) {
    const team = (st.teams && st.teams[side]) || {};
    const pgTeam = (pg.teams && pg.teams[side]) || {};
    const res = pgTeam.resources || {};
    RES_FIELDS.forEach(f => out[side].resources[f[0]] = res[f[0]] === undefined ? null : res[f[0]]);
    const lp = (pgTeam.players || []);
    LANES.forEach((l, i) => {
      const p = (team.players || [])[i] || {};
      const row = lp.find(x => x && x.playerId === p.id) || lp[i] || {};
      const o = { playerId: p.id || ('p' + i) };
      o.heroId = heroAt(st, game, side, l.key, i, row);
      PLAYER_FIELDS.forEach(f => o[f[0]] = row[f[0]] === undefined ? null : row[f[0]]);
      out[side].players.push(o);
    });
  }
  return out;
}
function validateLocal(draft, st) {
  const res = { blue: { players: [], resources: [] }, red: { blue: [], red: [] }, bluePlayers: [], redPlayers: [] };
  const out = { players: [], resources: [], matchup: [], fields: { blue: { players: [], resources: [] }, red: { players: [], resources: [] } } };
  for (const side of ['blue', 'red']) {
    LANES.forEach((l, i) => {
      const p = draft[side].players[i] || {};
      const miss = PLAYER_FIELDS.map(f => f[0]).filter(k => p[k] === null || p[k] === undefined || p[k] === '');
      if (!p.heroId) miss.unshift('heroId');
      if (miss.length) { out.fields[side].players.push({ lane: l.key, playerId: p.playerId, fields: miss }); out.players.push(side + ' ' + laneName(l.key) + ': ' + miss.join(',')); }
    });
    const r = draft[side].resources;
    const missR = RES_FIELDS.map(f => f[0]).filter(k => r[k] === null || r[k] === undefined || r[k] === '');
    if (missR.length) { out.fields[side].resources = missR; out.resources.push(sideName(side) + ': ' + missR.join(',')); }
  }
  return out;
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.postgame || (app.pageState.postgame = {});
  const game = curGame(st);
  if (!game) { root.innerHTML = '<div class="card card-pad">暂无对局数据</div>'; return; }
  const pg = game.postgame || {};
  const stamp = ctx.code + '|' + (st.currentGameIndex || 0) + '|' + (pg.updatedAt || '') + '|' + (pg.tab || '');
  if (ps.stamp !== stamp) {
    ps.stamp = stamp; ps.draft = buildDraft(st, game); ps.serverTab = pg.tab || 'players';
  }
  if (!ps.draft) ps.draft = buildDraft(st, game);
  const draft = ps.draft;
  const tab = ps.serverTab || 'players';
  const validation = pg.validation || { readyPages: {}, missing: [], canBroadcast: false };
  const local = validateLocal(draft, st);
  // server validation preferred when available
  const ready = validation.readyPages || {};
  const readyPlayers = ready.players !== undefined ? !!ready.players : (local.players.length === 0);
  const readyResources = ready.resources !== undefined ? !!ready.resources : (local.resources.length === 0);
  const readyMatchup = ready.matchup !== undefined ? !!ready.matchup : readyPlayers;
  const canBroadcast = validation.canBroadcast !== undefined ? !!validation.canBroadcast : (readyPlayers && readyResources);
  const missing = Array.isArray(validation.missing) ? validation.missing : [];
  const mvp = game.mvp || {};
  const teams = { blue: (st.teams && st.teams.blue) || {}, red: (st.teams && st.teams.red) || {} };
  const mvpPlayer = findPlayer(mvp.playerId);
  const seriesMvp = (st.match && st.match.seriesMvp) || null;
  ps.mvpVideoUrl = ps.mvpVideoUrl || '';

  function findPlayer(pid) {
    if (!pid) return null;
    for (const side of ['blue', 'red']) {
      const t = teams[side]; const idx = (t.players || []).findIndex(p => p.id === pid);
      if (idx >= 0) return { side, idx, player: t.players[idx], team: t, lane: LANES[idx] || { key: 'top', name: '对抗路' } };
    }
    return null;
  }
  function heroForPlayer(side, idx) {
    const p = draft[side].players[idx] || {};
    return p.heroId || heroAt(st, game, side, (LANES[idx] || { key: 'top' }).key, idx, null);
  }

  // ---------- tabs
  function tabsHtml() {
    const items = [['players', '选手数据', readyPlayers], ['resources', '资源数据', readyResources], ['matchup', '对位数据', readyMatchup]];
    return '<div class="tabs" role="tablist">' + items.map(([k, label, ok]) => '<button type="button" role="tab" class="' + (tab === k ? 'on' : '') + (ok ? ' ok' : '') + '" data-pg-tab="' + k + '" aria-label="' + label + '页" aria-selected="' + (tab === k) + '"><span class="dot"></span>' + label + '<span class="cnt">' + (ok ? '完整' : '待补全') + '</span></button>').join('') + '</div>';
  }

  function playersTab() {
    return ['blue', 'red'].map(side => {
      const t = teams[side];
      return '<div class="pg-section-title" style="color:' + (side === 'blue' ? 'var(--blue)' : 'var(--red)') + '">' + sideName(side) + ' · ' + esc(t.name || '') + ' 选手数据</div>' +
        '<div style="overflow-x:auto"><table class="pg-table"><thead><tr><th>分路</th><th>选手</th><th>英雄</th>' + PLAYER_FIELDS.map(f => '<th>' + esc(f[1]) + '</th>').join('') + '</tr></thead><tbody>' +
        LANES.map((l, i) => {
          const p = (t.players || [])[i] || {}; const row = draft[side].players[i] || {};
          const h = row.heroId ? getHero(row.heroId) : null;
          return '<tr><td class="lane">' + esc(l.name) + '</td><td><div class="pl-who"><b>' + esc(p.name || p.id || '—') + '</b></div></td>' +
            '<td><button type="button" class="btn btn-xs btn-soft pg-hero-btn" data-pg-pick="' + side + '|' + i + '" aria-label="选择' + sideName(side) + laneName(l.key) + '英雄" title="点击选择英雄">' + (h ? heroImg(h) + '<span>' + esc(h.name) + '</span>' : '<span class="hero-ph">?</span><span>未选</span>') + '</button></td>' +
            PLAYER_FIELDS.map(f => '<td><input class="input input-sm pg-num" type="number" min="0" step="1" data-pg="' + side + '|p|' + i + '|' + f[0] + '" value="' + (row[f[0]] === null || row[f[0]] === undefined ? '' : esc(row[f[0]])) + '" placeholder="—" data-fk="pgp-' + side + '-' + i + '-' + f[0] + '" aria-label="' + sideName(side) + ' ' + esc(p.name || '') + ' ' + f[1] + '"></td>').join('') +
            '</tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="row" style="justify-content:flex-end;margin:8px 0 18px"><button class="btn btn-primary btn-sm" data-pg-save="' + side + '|players" aria-label="保存' + sideName(side) + '选手数据" title="PATCH /postgame 保存选手数据">' + icon('check', 13) + '保存' + sideName(side) + '选手数据</button></div>';
    }).join('');
  }
  function resourcesTab() {
    return '<div class="grid g2">' + ['blue', 'red'].map(side => {
      const t = teams[side]; const r = draft[side].resources;
      return '<div class="card" style="box-shadow:none"><div class="card-head"><h3><span class="te-badge" style="background:' + esc(t.color || (side === 'blue' ? '#2f7cff' : '#e04848')) + '">' + esc((t.shortName || sideName(side)).slice(0, 2)) + '</span>' + sideName(side) + ' · ' + esc(t.name || '') + '</h3><button class="btn btn-primary btn-sm" data-pg-save="' + side + '|resources" aria-label="保存' + sideName(side) + '资源数据" title="PATCH /postgame 保存资源数据">' + icon('check', 13) + '保存</button></div>' +
        '<div class="card-pad"><div class="form-grid cols-2">' + RES_FIELDS.map(f => '<div class="field"><label class="field-label">' + esc(f[1]) + '</label><input class="input" type="number" min="0" step="' + (f[0] === 'gold' ? '100' : '1') + '" data-pg="' + side + '|r|' + f[0] + '" value="' + (r[f[0]] === null || r[f[0]] === undefined ? '' : esc(r[f[0]])) + '" placeholder="未录入" data-fk="pgr-' + side + '-' + f[0] + '" aria-label="' + sideName(side) + ' ' + f[1] + '"></div>').join('') + '</div>' +
        '<div class="tiny muted" style="margin-top:8px">资源数据 8 项全部填写后才能播出资源页' + (f0(r) ? '（已填 ' + f0(r) + '/8）' : '') + '。</div></div></div>';
    }).join('') + '</div>';
  }
  function f0(r) { return RES_FIELDS.filter(f => r[f[0]] !== null && r[f[0]] !== undefined && r[f[0]] !== '').length; }

  function matchupTab() {
    function cells(side, i, f, fmt) {
      const p = draft[side].players[i] || {};
      return { v: p[f], s: fmtVal(p[f], fmt) };
    }
    if (local.players.length) {
      return '<div class="notice warn">对位数据由双方的选手数据计算，当前选手数据尚未完整。请先补全「选手数据」页后再播出对位页。</div>' + LANES.map((l, i) => {
        return matchupCard(l, i);
      }).join('');
    }
    return LANES.map((l, i) => matchupCard(l, i)).join('');
  }
  function matchupCard(l, i) {
    const bp = draft.blue.players[i] || {}, rp = draft.red.players[i] || {};
    const bh = bp.heroId ? getHero(bp.heroId) : null, rh = rp.heroId ? getHero(rp.heroId) : null;
    const pp = (teams.blue.players || [])[i] || {}, rpp = (teams.red.players || [])[i] || {};
    const rows = [
      ['总经济', 'gold', 'gold', 'gold'], ['输出伤害', 'damageDealt', 'k', 'number'], ['承受伤害', 'damageTaken', 'k', 'number'], ['输出占比', 'damageShare', 'percent', 'percent'], ['参团率', 'participation', 'percent', 'percent']
    ];
    return '<div class="matchup-card"><div class="matchup-head"><b>' + esc(l.name) + ' 对位</b><small>' + esc(l.en) + '</small></div>' +
      '<div class="matchup-grid">' +
      '<div class="matchup-side"><div class="ms-avatar">' + (bh ? heroImg(bh, 'lg') : '<span class="hero-ph">?</span>') + '</div><div><div class="ms-name">' + esc(pp.name || pp.id || '—') + '</div><div class="ms-sub">' + esc(teams.blue.name || '蓝方') + ' · ' + esc(bh ? bh.name : '未选英雄') + '</div></div></div>' +
      '<div class="matchup-bars">' + rows.map(([label, key, fmt]) => {
        const b = Number(bp[key] === null || bp[key] === undefined ? 0 : bp[key]); const r = Number(rp[key] === null || rp[key] === undefined ? 0 : rp[key]);
        const max = Math.max(b, r, 1);
        return '<div class="mb-row"><span class="mb-l" style="color:' + (b >= r ? 'var(--ink-1)' : 'var(--ink-3)') + '">' + fmtVal(bp[key], fmt) + '</span><span class="bar l"><i style="width:' + (b / max * 100).toFixed(1) + '%"></i></span><span class="mb-c">' + esc(label) + '</span><span class="bar r"><i style="width:' + (r / max * 100).toFixed(1) + '%"></i></span><span class="mb-r" style="color:' + (r >= b ? 'var(--ink-1)' : 'var(--ink-3)') + '">' + fmtVal(rp[key], fmt) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="matchup-side right"><div><div class="ms-name">' + esc(rpp.name || rpp.id || '—') + '</div><div class="ms-sub">' + esc(teams.red.name || '红方') + ' · ' + esc(rh ? rh.name : '未选英雄') + '</div></div><div class="ms-avatar">' + (rh ? heroImg(rh, 'lg') : '<span class="hero-ph">?</span>') + '</div></div>' +
      '</div></div>';
  }

  // ---------- MVP panel
  function mvpStatsFor(side, idx) {
    const p = draft[side].players[idx] || {};
    const out = {}; MVP_STAT_KEYS.forEach(k => out[k] = p[k] === undefined ? null : p[k]);
    return out;
  }
  function mvpSelectOptions() {
    let html = '<option value="">— 选择选手 —</option>';
    for (const side of ['blue', 'red']) {
      const t = teams[side];
      html += '<optgroup label="' + esc(sideName(side) + ' · ' + (t.name || '')) + '">' + LANES.map((l, i) => { const p = (t.players || [])[i] || {}; return '<option value="' + side + ':' + i + '"' + (mvpPlayer && mvpPlayer.side === side && mvpPlayer.idx === i ? ' selected' : '') + '>' + esc((p.name || p.id || '选手') + ' · ' + l.name) + '</option>'; }).join('') + '</optgroup>';
    }
    return html;
  }
  const stStats = mvp.stats || {};
  function mvpPanel() {
    const selSide = mvpPlayer ? mvpPlayer.side : 'blue';
    const selIdx = mvpPlayer ? mvpPlayer.idx : 0;
    const selHero = mvpPlayer ? (mvp.heroId || heroForPlayer(mvpPlayer.side, mvpPlayer.idx)) : (mvp.heroId || null);
    const h = selHero ? getHero(selHero) : null;
    const stDefs = [['kills', '击杀'], ['deaths', '死亡'], ['assists', '助攻'], ['gold', '经济'], ['damageDealt', '输出伤害'], ['damageTaken', '承受伤害'], ['damageShare', '输出占比 %'], ['participation', '参团率 %']];
    return '<div class="card"><div class="card-head"><h3>' + icon('mvp', 15) + '本局 MVP</h3><div class="row wrap" style="gap:6px"><span class="tag ' + (mvp.visible ? 'tag-green' : 'tag-gray') + '">' + (mvp.visible ? 'MVP 已激活显示' : '未激活') + '</span><span class="tag tag-accent">本局第 ' + esc(mvp.mvpCount || 0) + ' 次 · 本场第 ' + esc(mvp.mvpCount || 0) + ' 次</span></div></div><div class="card-pad">' +
      '<div class="grid g-mvp"><div class="stack">' +
      '<div class="form-grid cols-2">' +
      '<div class="field"><label class="field-label">MVP 选手</label><select class="input" id="mvp-player" data-fk="mvp-player" aria-label="MVP 选手">' + mvpSelectOptions() + '</select></div>' +
      '<div class="field"><label class="field-label">使用英雄</label><button type="button" class="btn pg-hero-btn" id="mvp-hero" style="width:100%;justify-content:flex-start" aria-label="选择 MVP 英雄" title="点击选择英雄">' + (h ? heroImg(h) + '<span>' + esc(h.name) + '</span>' : '<span class="hero-ph">?</span><span>自动 / 未选</span>') + '</button></div>' +
      '<div class="field" style="grid-column:1/-1"><label class="field-label">称号（默认：全场最佳）</label><input class="input" id="mvp-title" value="' + esc(mvp.title || '') + '" placeholder="全场最佳" maxlength="24" data-fk="mvp-title" aria-label="MVP 称号"></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">MVP 视频链接（仅本机页面记录，不写入服务端）</label><input class="input" id="mvp-video-url" type="url" placeholder="https://…（可留空；仅保存在当前页面，刷新后不保留）" value="' + esc(ps.mvpVideoUrl || '') + '" data-fk="mvp-video-url" aria-label="MVP 视频链接"></div>' +
      '<div class="row wrap" style="gap:8px">' +
      '<button class="btn btn-primary" id="mvp-select-btn" aria-label="选择并显示 MVP" title="POST /mvp/select {playerId, heroId, title, stats}，自动激活显示">' + icon('mvp', 13) + '选择并显示 MVP</button>' +
      '<button class="btn" id="mvp-visible-btn" aria-label="' + (mvp.visible ? '隐藏 MVP' : '显示 MVP') + '" title="PATCH /mvp {visible}" ' + (mvp.playerId ? '' : 'disabled ') + '>' + icon('eye', 13) + (mvp.visible ? '隐藏 MVP 画面' : '显示 MVP 画面') + '</button>' +
      '<button class="btn" id="mvp-fill-btn" aria-label="从选手数据带入 MVP 数据" title="用本局赛后选手数据填充下方 MVP 数据">' + icon('refresh', 13) + '从赛后数据带入</button>' +
      '</div>' +
      '<div class="mvp-select"><div class="num-grid">' + stDefs.map(([k, label]) => '<div class="field"><label class="field-label">' + esc(label) + '</label><input class="input input-sm" type="number" min="0" step="' + (k === 'gold' || k === 'damageDealt' || k === 'damageTaken' ? '100' : '1') + '" data-mvp-stat="' + k + '" value="' + (stDefs && (ps.mvpStatsDraft && ps.mvpStatsDraft[k] !== undefined ? ps.mvpStatsDraft[k] : (stStats[k] === null || stStats[k] === undefined ? '' : stStats[k]))) + '" data-fk="mvp-st-' + k + '" aria-label="MVP ' + label + '"></div>').join('') + '</div></div>' +
      '<div class="row wrap" style="gap:8px">' +
      '<button class="btn btn-sm" id="mvp-series-btn" aria-label="设为系列赛 MVP" title="PATCH /match {seriesMvp:{playerId,heroId,title,stats}}">' + icon('star', 13) + '设为系列赛 MVP</button>' +
      (seriesMvp ? '<span class="tag tag-warn">系列赛 MVP：' + esc((findPlayer(seriesMvp.playerId) || {}).player ? findPlayer(seriesMvp.playerId).player.name : (seriesMvp.playerId || '—')) + (seriesMvp.title ? ' · ' + esc(seriesMvp.title) : '') + '</span>' : '<span class="tiny muted">尚未设置系列赛 MVP</span>') +
      '</div>' +
      '<div class="tiny muted">MVP 数据默认取本局赛后选手数据；可在上方逐项调整后再点「选择并显示 MVP」。系列赛 MVP 写入 match.seriesMvp。</div>' +
      '</div>' +
      '<div class="mvp-preview"><div class="mvp-preview-k">' + esc((st.eventName || 'ARENA') + ' · 本场最佳') + '</div><div class="mvp-preview-hero">' + (h ? heroImg(h, 'xl') : '<span class="hero-ph">?</span>') + '</div><div class="mvp-preview-name">' + esc(selHero ? heroName(selHero) : '英雄待选') + '</div><div class="mvp-preview-title">' + esc(mvp.title || '全场最佳') + '</div><div class="mvp-preview-player">' + esc(mvpPlayer ? (mvpPlayer.player.name || mvpPlayer.player.id) + ' · ' + (mvpPlayer.team.name || '') : '选手待选') + '</div><div class="tiny muted" style="margin-top:8px">MVP 画面预览（实际以 /overlay/mvp 为准）</div></div>' +
      '</div></div></div>';
  }

  // ---------- validation panel
  const missItems = missing.length ? missing.map(m => '<div class="mi"><span class="tag ' + (m.side === 'blue' ? 'tag-blue' : m.side === 'red' ? 'tag-red' : 'tag-gray') + '">' + esc(m.page || '') + ' · ' + esc(m.side ? sideName(m.side) : '') + (m.lane ? ' ' + laneName(m.lane) : '') + '</span><span>' + esc((m.fields || []).join('、')) + '</span></div>').join('')
    : (!readyPlayers || !readyResources ? [].concat(local.fields.blue.players.concat(local.fields.red.players).map(m => '<div class="mi"><span class="tag ' + (m.side === 'blue' ? 'tag-blue' : 'tag-red') + '">players ' + esc(sideName(m.side)) + ' ' + laneName(m.lane) + '</span><span>' + esc(m.fields.join('、')) + '</span></div>'), local.fields.blue.resources.length ? '<div class="mi"><span class="tag tag-blue">resources 蓝方</span><span>' + esc(local.fields.blue.resources.join('、')) + '</span></div>' : '', local.fields.red.resources.length ? '<div class="mi"><span class="tag tag-red">resources 红方</span><span>' + esc(local.fields.red.resources.join('、')) + '</span></div>' : '').join('') : []).join('');

  root.innerHTML =
    '<div class="page-head"><div><h1>赛后 / MVP</h1><p>第 ' + esc(game.number || ((st.currentGameIndex || 0) + 1)) + ' 局 · 赛后三页（选手 / 资源 / 对位）录入、完整性校验与播出，以及本局 / 系列赛 MVP。</p></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<button class="btn btn-sm ' + (canBroadcast ? 'btn-primary' : '') + '" id="pg-broadcast" aria-label="播出赛后数据画面" title="PUT /scene {current:postgame}（需选手页与资源页完整）">' + icon('tv', 13) + '切到赛后画面</button>' +
    '<button class="btn btn-sm" id="pg-copy" aria-label="复制赛后画面 OBS 链接">' + icon('copy', 13) + '复制 OBS 链接</button>' +
    '<button class="btn btn-sm" id="pg-fill-sb" aria-label="从计分板带入赛后数据" title="将当前计分板（选手与资源）带入赛后数据并保存">' + icon('refresh', 13) + '从计分板带入</button>' +
    '<button class="btn btn-sm btn-danger-ghost" id="pg-reset" aria-label="重置赛后数据" title="POST /postgame/reset {keepTab:true}">' + icon('trash', 13) + '重置赛后数据</button>' +
    '</div></div>' +

    '<div class="grid g-post"><div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('postgame', 15) + '赛后数据录入</h3><div class="row wrap" style="gap:6px"><span class="tag ' + (canBroadcast ? 'tag-green' : 'tag-warn') + '">' + (canBroadcast ? '可播出' : '数据未完整（无法播出）') + '</span><span class="tag tag-gray">来源：' + esc(pg.source || 'manual') + '</span></div></div>' +
    '<div class="card-pad">' + tabsHtml() +
    '<div style="margin-top:12px">' + (tab === 'players' ? playersTab() : tab === 'resources' ? resourcesTab() : matchupTab()) + '</div>' +
    '</div></div>' +
    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '画面预览</h3><span class="tiny muted">/overlay/postgame?room=' + esc(st.code) + '&page=' + esc(tab) + '</span></div><div class="card-pad"><div class="bp-preview-wrap" id="pg-preview-box"><div class="bp-preview-bar"><span class="bp-preview-tag">赛后画面 · 1920×1080</span></div><iframe id="pg-preview" title="赛后画面预览" src="/overlay/postgame?room=' + encodeURIComponent(st.code) + '&page=' + encodeURIComponent(tab) + '&debug=1&_=' + Date.now() + '" scrolling="no"></iframe></div></div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('check', 15) + '完整性校验与 OCR</h3></div><div class="card-pad stack">' +
    '<div class="valid-grid">' +
    '<div class="valid-item ' + (readyPlayers ? 'ok' : 'bad') + '"><span class="vi-ico">' + (readyPlayers ? '✓' : '!') + '</span><div><b>选手数据 players</b><small>' + (readyPlayers ? '5 路双方首发所需字段完整' : '存在缺失字段') + '</small></div></div>' +
    '<div class="valid-item ' + (readyResources ? 'ok' : 'bad') + '"><span class="vi-ico">' + (readyResources ? '✓' : '!') + '</span><div><b>资源数据 resources</b><small>' + (readyResources ? '8 项资源数据完整' : '存在缺失字段') + '</small></div></div>' +
    '<div class="valid-item ' + (readyMatchup ? 'ok' : 'bad') + '"><span class="vi-ico">' + (readyMatchup ? '✓' : '!') + '</span><div><b>对位数据 matchup</b><small>' + (readyMatchup ? '由选手数据自动生成' : '依赖选手数据完整') + '</small></div></div>' +
    '</div>' +
    '<div class="notice ' + (canBroadcast ? '' : 'warn') + '">' + (canBroadcast ? '选手页与资源页均已完整，可以切换到赛后画面播出。' : '选手页与资源页全部完整后才能播出；对位页由选手数据自动生成。') + '</div>' +
    (missItems ? '<div class="missing-list">' + missItems + '</div>' : '') +
    '<div class="ocr-box"><div class="row" style="gap:8px;justify-content:space-between"><b>' + icon('postgame', 14) + ' 截图 OCR 识别</b><span class="tag tag-gray">支持 PNG/JPG</span></div>' +
    '<div class="row wrap" style="gap:6px;margin-top:8px"><select class="input input-sm" id="ocr-page" aria-label="OCR 页面" style="width:110px"><option value="players">选手数据</option><option value="resources">资源数据</option></select><select class="input input-sm" id="ocr-side" aria-label="OCR 队伍" style="width:100px"><option value="blue">蓝方</option><option value="red">红方</option></select><input class="input input-sm" type="file" id="ocr-file" accept="image/png,image/jpeg,image/webp" aria-label="选择赛后截图" style="flex:1;min-width:140px"></div>' +
    '<div class="row" style="gap:8px;margin-top:8px"><button class="btn btn-sm btn-primary" id="ocr-go" aria-label="上传截图并识别">' + icon('send', 13) + '上传并识别</button><span class="tiny muted" id="ocr-status">' + (pg.ocr && pg.ocr.status ? 'OCR 状态：' + esc(pg.ocr.status) + (pg.ocr.progress !== undefined ? ' ' + esc(pg.ocr.progress) + '%' : '') + (pg.ocr.error ? ' · ' + esc(pg.ocr.error) : '') : '尚未发起 OCR') + '</span></div>' +
    '<div class="tiny muted" style="margin-top:6px">POST /postgame/ocr（202 排队处理中）。若服务端未配置 OCR，会返回 501 OCR_UNAVAILABLE，本页会给出提示并保留手动录入。</div></div>' +
    '</div></div>' +
    mvpPanel() +
    '</div></div>';

  // ---------- events
  root.querySelectorAll('[data-pg-tab]').forEach(b => b.addEventListener('click', () => {
    const t = b.getAttribute('data-pg-tab'); ps.serverTab = t;
    ctx.act(() => PATCH(ctx.roomApi('/postgame'), { tab: t }), { prefix: '切换数据页失败' });
    ctx.rerender(true);
  }));
  // capture draft edits via delegation
  root.addEventListener('input', onDraftInput);
  root.addEventListener('change', onDraftInput);
  function onDraftInput(e) {
    const el = e.target; if (!el || !el.getAttribute) return;
    const pgAttr = el.getAttribute('data-pg');
    if (pgAttr) {
      const parts = pgAttr.split('|'); const side = parts[0];
      if (parts[1] === 'p') { draft[side].players[Number(parts[2])][parts[3]] = num(el.value); }
      else if (parts[1] === 'r') { draft[side].resources[parts[2]] = num(el.value); }
      return;
    }
    const ms = el.getAttribute('data-mvp-stat');
    if (ms) { ps.mvpStatsDraft = ps.mvpStatsDraft || {}; ps.mvpStatsDraft[ms] = num(el.value); }
    if (el.id === 'mvp-video-url') ps.mvpVideoUrl = el.value;
  }
  root.querySelectorAll('[data-pg-pick]').forEach(b => b.addEventListener('click', () => {
    const [side, iRaw] = b.getAttribute('data-pg-pick').split('|'); const i = Number(iRaw);
    const cur = draft[side].players[i].heroId || '';
    openHeroPicker('选择英雄 · ' + sideName(side) + ' ' + laneName((LANES[i] || {}).key), cur, (heroId) => {
      draft[side].players[i].heroId = heroId;
      ctx.rerender(true);
    });
  }));

  root.querySelectorAll('[data-pg-save]').forEach(b => b.addEventListener('click', async () => {
    const [side, kind] = b.getAttribute('data-pg-save').split('|');
    let body;
    if (kind === 'players') {
      // PUT /postgame/team/:side/player/:playerId 逐行保存（每位选手一次请求，避免部分失败）
      const res = await ctx.act(async () => {
        for (const p of draft[side].players) {
          const o = { heroId: p.heroId || null };
          PLAYER_FIELDS.forEach(f => o[f[0]] = p[f[0]] === undefined ? null : p[f[0]]);
          await PUT(ctx.roomApi('/postgame/team/' + side + '/player/' + encodeURIComponent(p.playerId)), o);
        }
        return await PATCH(ctx.roomApi('/postgame'), { source: 'manual' });
      }, { ok: '已保存 ' + sideName(side) + ' 选手数据', prefix: '保存赛后数据失败' });
      if (res !== undefined) setTimeout(() => ctx.rerender(true), 250);
    } else {
      const r = {}; RES_FIELDS.forEach(f => r[f[0]] = draft[side].resources[f[0]] === undefined ? null : draft[side].resources[f[0]]);
      body = { teams: { [side]: { resources: r } }, source: 'manual' };
      const res = await ctx.act(() => PATCH(ctx.roomApi('/postgame'), body), { ok: '已保存 ' + sideName(side) + ' 资源数据', prefix: '保存赛后数据失败' });
      if (res !== undefined) setTimeout(() => ctx.rerender(true), 250);
    }
  }));
  root.querySelector('#pg-broadcast').addEventListener('click', () => ctx.switchScene('postgame'));
  root.querySelector('#pg-copy').addEventListener('click', () => {
    const url = location.origin + '/overlay/postgame?room=' + encodeURIComponent(st.code);
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('赛后画面 OBS 链接已复制', 'success', 1800)).catch(() => toast('复制失败', 'error'));
  });
  root.querySelector('#pg-reset').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '重置赛后数据？', message: '将清空本局赛后选手与资源数据（保留当前标签页）。', okText: '重置赛后数据', danger: true }))) return;
    ps.mvpStatsDraft = null;
    ctx.act(() => POST(ctx.roomApi('/postgame/reset'), { keepTab: true }), { ok: '赛后数据已重置', prefix: '重置失败' });
    setTimeout(() => ctx.rerender(true), 350);
  });
  // fill from scoreboard
  root.querySelector('#pg-fill-sb').addEventListener('click', async () => {
    const g = curGame(ctx.state); const sb = (g && g.scoreboard) || {};
    if (!sb.teams) { toast('当前局暂无计分板数据', 'warn', 1800); return; }
    const body = { source: 'manual', teams: {} };
    const puts = [];
    for (const side of ['blue', 'red']) {
      const st0 = sb.teams[side] || {}; const dg = st0.dragons || {};
      body.teams[side] = {
        resources: {
          kills: st0.kills ?? null, towers: st0.towers ?? null, gold: st0.gold ?? null,
          tyrant: dg.tyrant ?? null, overlord: dg.overlord ?? null, shadowTyrant: dg.shadowTyrant ?? null, shadowOverlord: dg.shadowOverlord ?? null, stormDragon: dg.stormDragon ?? null
        }
      };
      LANES.forEach((l, i) => {
        const p = (teams[side].players || [])[i] || {};
        const srow = (st0.players || []).find(x => x && x.playerId === p.id) || (st0.players || [])[i] || {};
        puts.push([side, p.id, {
          heroId: srow.heroId || heroForPlayer(side, i) || null,
          kills: srow.kills ?? null, deaths: srow.deaths ?? null, assists: srow.assists ?? null, gold: srow.gold ?? null,
          damageDealt: srow.damageDealt ?? null, damageTaken: srow.damageTaken ?? null, damageShare: srow.damageShare ?? null, participation: srow.participation ?? null
        }]);
      });
    }
    const res = await ctx.act(async () => {
      for (const [side, pid, row] of puts) { if (pid) await PUT(ctx.roomApi('/postgame/team/' + side + '/player/' + encodeURIComponent(pid)), row); }
      return await PATCH(ctx.roomApi('/postgame'), body);
    }, { ok: '已从计分板带入赛后数据', prefix: '带入失败' });
    if (res !== undefined) setTimeout(() => ctx.rerender(true), 300);
  });
  // OCR
  root.querySelector('#ocr-go').addEventListener('click', () => {
    const fileEl = root.querySelector('#ocr-file');
    const page = root.querySelector('#ocr-page').value, side = root.querySelector('#ocr-side').value;
    const file = fileEl.files && fileEl.files[0];
    if (!file) { toast('请先选择一张截图文件', 'warn', 1800); return; }
    if (file.size > 8 * 1024 * 1024) { toast('图片过大（上限 8MB），请压缩后再上传', 'warn', 2200); return; }
    const statusEl = root.querySelector('#ocr-status'); statusEl.textContent = '正在上传…';
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result || '').replace(/^data:[^,]*,/, '');
      const body = { page, side, imageBase64: b64 };
      try {
        await POST(ctx.roomApi('/postgame/ocr'), body);
        toast('截图已提交 OCR，识别中…', 'success', 2200);
        statusEl.textContent = 'OCR 处理中…';
        if (ctx.live) ctx.live.refreshHttp();
        setTimeout(() => { if (ctx.page === 'postgame') ctx.rerender(true); }, 1500);
      } catch (err) {
        if (err && (err.status === 501 || err.code === 'OCR_UNAVAILABLE')) {
          statusEl.textContent = '服务端未启用 OCR（501）';
          toast(err.message || '服务端未配置 OCR（OCR_UNAVAILABLE），请继续手动录入', 'warn', 3600);
        } else if (err && (err.status === 404 || err.status === 400)) {
          statusEl.textContent = 'OCR 请求被拒绝';
          toast(err.message || 'OCR 接口不可用或不支持该图片', 'error', 3200);
        } else {
          statusEl.textContent = 'OCR 请求失败';
          toast((err && err.message) || 'OCR 请求失败', 'error', 3200);
        }
      }
    };
    reader.onerror = () => { statusEl.textContent = '读取文件失败'; toast('读取图片失败', 'error'); };
    reader.readAsDataURL(file);
  });

  // MVP events
  const playerSel = root.querySelector('#mvp-player');
  if (playerSel) playerSel.addEventListener('change', () => {
    ps.mvpDraft = { sideIdx: playerSel.value, heroId: null, stats: null }; ps.mvpStatsDraft = null;
    const [s, iRaw] = String(playerSel.value || '').split(':'); const i = Number(iRaw);
    const p = ps.mvpDraft;
    if (s) {
      const idx = i; const drow = draft[s].players[idx] || {};
      ps.mvpStatsDraft = {}; MVP_STAT_KEYS.forEach(k => ps.mvpStatsDraft[k] = drow[k] === undefined ? null : drow[k]);
      p.heroId = heroForPlayer(s, idx);
    }
  });
  // Since draft MVP selection is kept in pageState, rebuild view if user changes player
  if (ps.mvpDraft && ps.mvpDraft.sideIdx && playerSel && playerSel.value !== ps.mvpDraft.sideIdx) {
    // paint selected option from draft
    playerSel.value = ps.mvpDraft.sideIdx;
  }
  const mvpHeroBtn = root.querySelector('#mvp-hero');
  if (mvpHeroBtn) mvpHeroBtn.addEventListener('click', () => {
    const selVal = (ps.mvpDraft && ps.mvpDraft.sideIdx) || (playerSel && playerSel.value) || (mvpPlayer ? mvpPlayer.side + ':' + mvpPlayer.idx : 'blue:0');
    const [s, iRaw] = String(selVal).split(':'); const idx = Number(iRaw) || 0;
    const curHero = (ps.mvpDraft && ps.mvpDraft.heroId) || mvp.heroId || heroForPlayer(s, idx) || '';
    openHeroPicker('选择 MVP 英雄', curHero, (heroId) => {
      ps.mvpDraft = ps.mvpDraft || {}; ps.mvpDraft.heroId = heroId;
      ctx.rerender(true);
    });
  });
  function collectMvp() {
    const selVal = (playerSel && playerSel.value) || (ps.mvpDraft && ps.mvpDraft.sideIdx) || '';
    if (!selVal) { toast('请先选择 MVP 选手', 'warn', 1800); return null; }
    const [s, iRaw] = String(selVal).split(':'); const idx = Number(iRaw);
    const p = (teams[s].players || [])[idx] || {};
    const heroId = (ps.mvpDraft && ps.mvpDraft.heroId) || (mvpPlayer && mvpPlayer.side === s && mvpPlayer.idx === idx ? mvp.heroId : null) || heroForPlayer(s, idx) || null;
    const title = (root.querySelector('#mvp-title').value || '').trim() || '全场最佳';
    const stats = {};
    const sd = ps.mvpStatsDraft || {};
    MVP_STAT_KEYS.forEach(k => {
      const el = root.querySelector('[data-mvp-stat="' + k + '"]');
      stats[k] = el ? num(el.value) : (sd[k] === undefined ? (draft[s].players[idx] || {})[k] ?? null : sd[k]);
    });
    return { playerId: p.id, heroId, title, stats };
  }
  const mvpSelBtn = root.querySelector('#mvp-select-btn');
  if (mvpSelBtn) mvpSelBtn.addEventListener('click', async () => {
    const mv = collectMvp(); if (!mv) return;
    const res = await ctx.act(() => POST(ctx.roomApi('/mvp/select'), mv), { ok: 'MVP 已选中并显示', prefix: '选择 MVP 失败' });
    if (res !== undefined) { ps.mvpDraft = null; ps.mvpStatsDraft = null; setTimeout(() => ctx.rerender(true), 300); }
  });
  const mvpVis = root.querySelector('#mvp-visible-btn');
  if (mvpVis) mvpVis.addEventListener('click', () => ctx.act(() => PATCH(ctx.roomApi('/mvp'), { visible: !mvp.visible }), { ok: mvp.visible ? 'MVP 画面已隐藏' : 'MVP 画面已显示', prefix: '切换 MVP 显示失败' }));
  const mvpFill = root.querySelector('#mvp-fill-btn');
  if (mvpFill) mvpFill.addEventListener('click', () => {
    const selVal = (playerSel && playerSel.value) || '';
    if (!selVal) { toast('请先选择 MVP 选手', 'warn', 1800); return; }
    const [s, iRaw] = String(selVal).split(':'); const idx = Number(iRaw);
    const drow = draft[s].players[idx] || {};
    ps.mvpStatsDraft = {}; MVP_STAT_KEYS.forEach(k => ps.mvpStatsDraft[k] = drow[k] === undefined ? null : drow[k]);
    ps.mvpDraft = ps.mvpDraft || {}; ps.mvpDraft.sideIdx = selVal; ps.mvpDraft.heroId = drow.heroId || ps.mvpDraft.heroId || heroForPlayer(s, idx);
    ctx.rerender(true);
    toast('已带入本局选手数据', 'success', 1500);
  });
  const mvpSeries = root.querySelector('#mvp-series-btn');
  if (mvpSeries) mvpSeries.addEventListener('click', async () => {
    const mv = collectMvp(); if (!mv) return;
    const res = await ctx.act(() => PATCH(ctx.roomApi('/match'), { seriesMvp: mv }), { ok: '系列赛 MVP 已保存', prefix: '设置系列赛 MVP 失败' });
    if (res !== undefined) setTimeout(() => ctx.rerender(true), 300);
  });

  // ---- scale postgame preview iframe (1920x1080 design scaled to card width)
  const pvBox = root.querySelector('#pg-preview-box');
  if (pvBox) {
    const pvScale = () => {
      const iframe = pvBox.querySelector('iframe'); if (!iframe) return;
      const w = pvBox.clientWidth || 800;
      const s = w / 1920;
      iframe.style.transform = 'scale(' + s + ')';
      iframe.style.width = '1920px';
      iframe.style.height = '1080px';
      pvBox.style.height = Math.round(s * 1080) + 'px';
    };
    pvScale(); requestAnimationFrame(pvScale); setTimeout(pvScale, 120);
    if (window.ResizeObserver) { if (ps.ro) try { ps.ro.disconnect(); } catch (e) {} ps.ro = new ResizeObserver(pvScale); ps.ro.observe(pvBox); }
  }
}
