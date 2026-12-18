// ARENA STUDIO — In-game scoreboard control (teams, dragons, clock, banner, kill feed, result)
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, openModal, confirmDialog, fmtClock, fmtMs, fmtGold, fmtNum } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_KEYS, getHero, heroName, heroImg, searchHeroes, teamOf, playerAtLane } from '../heroes.js';

const DRAGONS = [
  { key: 'tyrant', name: '暴君', en: 'TYRANT' },
  { key: 'overlord', name: '主宰', en: 'OVERLORD' },
  { key: 'shadowTyrant', name: '暗影暴君', en: 'SHADOW TYRANT' },
  { key: 'shadowOverlord', name: '暗影主宰', en: 'SHADOW OVERLORD' },
  { key: 'stormDragon', name: '风暴龙王', en: 'STORM DRAGON' }
];
const STAT_FIELDS = [
  ['kills', '击杀', 'number'], ['deaths', '死亡', 'number'], ['assists', '助攻', 'number'],
  ['gold', '经济', 'number'], ['damageDealt', '输出伤害', 'number'], ['damageTaken', '承受伤害', 'number'],
  ['damageShare', '输出占比 %', 'number'], ['participation', '参团率 %', 'number']
];
function curGame(st) { return (st.games || [])[st.currentGameIndex || 0] || null; }
function sideName(s) { return s === 'blue' ? '蓝方' : '红方'; }
function gameOutcome(g) { return g && g.result && g.result.winnerSide ? g.result.winnerSide : null; }
function ensureSb(g) {
  const sb = g.scoreboard || {};
  return {
    visible: sb.visible !== false, mode: sb.mode === 'hollow' ? 'hollow' : 'data',
    transform: sb.transform || { x: 0, y: 0, scale: 1 },
    clock: sb.clock || { running: false, baseSec: 0, startedAt: 0 },
    durationSec: sb.durationSec || 0, paused: !!sb.paused,
    teams: {
      blue: sb.teams && sb.teams.blue || {}, red: sb.teams && sb.teams.red || {}
    },
    banner: sb.banner || { visible: false, lane: null, bluePlayerId: null, redPlayerId: null, stats: [], title: '' },
    killFeed: Array.isArray(sb.killFeed) ? sb.killFeed : [],
    effects: Array.isArray(sb.effects) ? sb.effects : []
  };
}
function teamDragonVals(sbTeam) { const d = (sbTeam && sbTeam.dragons) || {}; const o = {}; DRAGONS.forEach(x => o[x.key] = Number(d[x.key] || 0)); return o; }
function statOf(sbTeam, pid, lane, idx) {
  const arr = (sbTeam && sbTeam.players) || [];
  return arr.find(p => p && p.playerId === pid) || arr.find(p => p && p.lane === lane) || arr[idx] || {};
}
function heroForLane(st, game, side, lane, idx) {
  const lu = game.lineup && game.lineup.teams && game.lineup.teams[side];
  if (lu && lu[lane] && lu[lane].heroId) return lu[lane].heroId;
  const bp = game.bp || {};
  if (bp.picks && bp.picks[side] && bp.picks[side][idx] && bp.picks[side][idx].heroId) return bp.picks[side][idx].heroId;
  return '';
}
function clockElapsed(clock, now) {
  const c = clock || {};
  const base = Number(c.baseSec || 0);
  return c.running ? base + Math.max(0, (now - Number(c.startedAt || now)) / 1000) : base;
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.score || (app.pageState.score = {});
  if (ps.roomCode !== ctx.code) { ps.roomCode = ctx.code; }
  const game = curGame(st);
  if (!game) { root.innerHTML = '<div class="card card-pad">暂无对局数据</div>'; return; }
  const idx = st.currentGameIndex || 0;
  const sb = ensureSb(game);
  const teams = { blue: teamOf(st, 'blue') || {}, red: teamOf(st, 'red') || {} };
  const match = st.match || {};
  const sc = match.scoreBySide || { blue: 0, red: 0 };
  const outcome = gameOutcome(game);
  const now = Date.now();
  const clockText = fmtClock(Math.floor(clockElapsed(sb.clock, Date.now())));

  function teamBox(side) {
    const t = teams[side]; const sbt = sb.teams[side] || {};
    const dv = teamDragonVals(sbt);
    const color = t.color || (side === 'blue' ? '#2f7cff' : '#e04848');
    return '<div class="team-score-box ' + side + '">' +
      '<div class="tsb-head"><span class="te-badge" style="background:' + esc(color) + '">' + esc((t.shortName || t.name || sideName(side)).slice(0, 2)) + '</span><div><b>' + esc(t.name || sideName(side)) + '</b><small>' + sideName(side) + ' · ' + (side === 'blue' ? 'BLUE' : 'RED') + '</small></div><span class="tsb-kills" data-t="kills-' + side + '">' + esc(sbt.kills || 0) + '</span><small class="dim">击杀</small></div>' +
      '<div class="team-fields">' +
      '<div class="field"><label class="field-label">击杀</label><input class="input input-sm" type="number" min="0" step="1" data-sb="' + side + '.kills" value="' + esc(sbt.kills || 0) + '" data-fk="sb-' + side + '-kills" aria-label="' + sideName(side) + '击杀"></div>' +
      '<div class="field"><label class="field-label">经济</label><input class="input input-sm" type="number" min="0" step="100" data-sb="' + side + '.gold" value="' + esc(sbt.gold || 0) + '" data-fk="sb-' + side + '-gold" aria-label="' + sideName(side) + '经济"></div>' +
      '<div class="field"><label class="field-label">推塔</label><input class="input input-sm" type="number" min="0" step="1" data-sb="' + side + '.towers" value="' + esc(sbt.towers || 0) + '" data-fk="sb-' + side + '-towers" aria-label="' + sideName(side) + '推塔"></div>' +
      '<div class="field"><label class="field-label">经济</label><div class="input input-sm" style="display:flex;align-items:center;background:var(--surface-2);border-style:dashed" aria-label="经济格式化">' + fmtGold(sbt.gold || 0) + '</div></div>' +
      '</div>' +
      '<div class="dragon-fields">' + DRAGONS.map(d => '<div class="field"><label class="field-label" title="' + esc(d.en) + '">' + esc(d.name) + '</label><input class="input input-sm" type="number" min="0" step="1" data-sb="' + side + '.dragons.' + d.key + '" value="' + esc(dv[d.key]) + '" data-fk="sb-' + side + '-d-' + d.key + '" aria-label="' + sideName(side) + d.name + '数量"></div>').join('') + '</div>' +
      '</div>';
  }

  function playerRows(side) {
    const t = teams[side]; const sbt = sb.teams[side] || {};
    return LANES.map((l, i) => {
      const p = (t.players || [])[i] || {};
      const stat = statOf(sbt, p.id, l.key, i);
      const heroId = stat.heroId || heroForLane(st, game, side, l.key, i);
      const h = heroId ? getHero(heroId) : null;
      return '<tr><td><div class="pl-who">' + (h ? heroImg(h) : '<span class="hero-ph">?</span>') + '<div><b>' + esc(p.name || p.id || '—') + '</b><small>' + esc(l.name) + ' · ' + esc(h ? h.name : '未选英雄') + '</small></div></div></td>' +
        STAT_FIELDS.map(f => '<td><input class="input input-sm" type="number" min="0" step="' + (f[0] === 'gold' || f[0] === 'damageDealt' || f[0] === 'damageTaken' ? '100' : '1') + '" data-pl="' + side + '|' + esc(p.id || ('p' + i)) + '|' + f[0] + '" value="' + esc(stat[f[0]] !== undefined && stat[f[0]] !== null ? stat[f[0]] : 0) + '" data-fk="pl-' + side + '-' + i + '-' + f[0] + '" aria-label="' + sideName(side) + ' ' + esc(p.name || '') + ' ' + f[1] + '"></td>').join('') + '</tr>';
    }).join('');
  }

  const paused = !!(sb.paused || game.phase === 'finished');
  const bannerLane = sb.banner.lane || 'mid';
  const bannerLaneIdx = LANE_KEYS.indexOf(bannerLane);
  const bannerBlueP = (teams.blue.players || [])[Math.max(0, bannerLaneIdx)];
  const bannerRedP = (teams.red.players || [])[Math.max(0, bannerLaneIdx)];
  const clockRunning = sb.clock && sb.clock.running;

  root.innerHTML =
    '<div class="page-head"><div><h1>对局计分</h1><p>第 ' + esc(game.number || idx + 1) + ' 局 · BO' + esc(st.bo || 1) + ' · 大比分 ' + esc(sc.blue || 0) + ' : ' + esc(sc.red || 0) + ' · 阶段 ' + esc(game.phase || 'pending') + '</p></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<span class="tag ' + (sb.visible ? 'tag-green' : 'tag-gray') + '">计分板' + (sb.visible ? '显示中' : '已隐藏') + '</span>' +
    '<button class="btn btn-sm" data-sb-visible="' + (sb.visible ? '0' : '1') + '" aria-label="' + (sb.visible ? '隐藏' : '显示') + '计分板" title="切换计分板可见性（PATCH /scoreboard {visible}）">' + icon('eye', 13) + (sb.visible ? '隐藏计分板' : '显示计分板') + '</button>' +
    '<button class="btn btn-sm btn-primary" data-show-score aria-label="切换直播场景到计分板" title="切换场景到计分板">' + icon('tv', 13) + '切到计分板画面</button>' +
    '<button class="btn btn-sm" data-copy-score aria-label="复制计分板 OBS 链接">' + icon('copy', 13) + '复制 OBS 链接</button></div></div>' +

    '<div class="grid g-score"><div class="stack">' +

    '<div class="card"><div class="card-head"><h3>' + icon('score', 15) + '双方数据</h3><div class="row" style="gap:8px"><span class="tiny muted">修改后点击右侧「保存数据」</span><button class="btn btn-sm btn-primary" id="sc-save-teams" aria-label="保存双方数据" title="PATCH /scoreboard 保存击杀/推塔/经济/龙">' + icon('check', 13) + '保存数据</button></div></div>' +
    '<div class="card-pad"><div class="grid g2">' + teamBox('blue') + teamBox('red') + '</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('lineup', 15) + '选手数据</h3><div class="row" style="gap:8px"><span class="tag tag-blue">蓝方</span><span class="tag tag-red">红方</span></div></div><div class="card-pad" style="overflow-x:auto">' +
    '<div class="pg-section-title" style="color:var(--blue)">蓝方选手 · ' + esc(teams.blue.name || '') + '</div>' +
    '<table class="pl-table"><thead><tr><th>选手 / 英雄</th>' + STAT_FIELDS.map(f => '<th>' + esc(f[1]) + '</th>').join('') + '</tr></thead><tbody>' + playerRows('blue') + '</tbody></table>' +
    '<div class="pg-section-title" style="color:var(--red);margin-top:14px">红方选手 · ' + esc(teams.red.name || '') + '</div>' +
    '<table class="pl-table"><thead><tr><th>选手 / 英雄</th>' + STAT_FIELDS.map(f => '<th>' + esc(f[1]) + '</th>').join('') + '</tr></thead><tbody>' + playerRows('red') + '</tbody></table>' +
    '<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn btn-primary btn-sm" id="sc-save-teams2" aria-label="保存选手数据" title="PATCH /scoreboard 保存选手数据">' + icon('check', 13) + '保存数据</button></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('records', 15) + '本局胜负与系列赛</h3><div class="row" style="gap:6px"><span class="tag tag-gray">系列赛 ' + esc(match.state || 'ongoing') + '</span><span class="tag tag-accent">胜场需求 ' + esc(match.winsNeeded || Math.ceil((st.bo || 1) / 2)) + '</span></div></div><div class="card-pad stack">' +
    '<div class="result-buttons">' +
    '<button class="btn btn-blue btn-lg ' + (outcome === 'blue' ? 'is-active' : '') + '" data-result="blue" aria-label="记录蓝方获胜" title="POST /games/current/result {winnerSide:blue}"><span class="te-badge" style="background:' + esc(teams.blue.color || '#2f7cff') + '">' + esc((teams.blue.shortName || '蓝').slice(0, 2)) + '</span>蓝方获胜</button>' +
    '<button class="btn btn-red btn-lg ' + (outcome === 'red' ? 'is-active' : '') + '" data-result="red" aria-label="记录红方获胜" title="POST /games/current/result {winnerSide:red}"><span class="te-badge" style="background:' + esc(teams.red.color || '#e04848') + '">' + esc((teams.red.shortName || '红').slice(0, 2)) + '</span>红方获胜</button>' +
    '</div>' +
    '<div class="row wrap" style="gap:8px">' +
    (outcome ? '<span class="res-badge ' + outcome + '">本局结果：' + sideName(outcome) + ' 胜' + (game.result && game.result.note ? ' · ' + esc(game.result.note) : '') + '</span><button class="btn btn-sm btn-danger-ghost" id="sc-undo-result" aria-label="撤销本局结果" title="DELETE /games/current/result">' + icon('undo', 13) + '撤销结果</button>' : '<span class="res-badge none">尚未记录本局结果</span>') +
    '</div>' +
    '<div class="divider-v"></div>' +
    '<div class="grid g2"><div class="field"><label class="field-label">调整大比分 · 蓝方（' + esc(teams.blue.name || '蓝') + '）</label><div class="row" style="gap:6px"><input class="input input-sm" type="number" min="0" max="99" id="sc-adj-blue" value="' + esc(sc.blue || 0) + '" style="width:90px" data-fk="sc-adj-blue" aria-label="蓝方大比分"><button class="btn btn-sm" id="sc-adj-save" aria-label="保存调整后的大比分">保存比分</button></div></div>' +
    '<div class="field"><label class="field-label">调整大比分 · 红方（' + esc(teams.red.name || '红') + '）</label><div class="row" style="gap:6px"><input class="input input-sm" type="number" min="0" max="99" id="sc-adj-red" value="' + esc(sc.red || 0) + '" style="width:90px" data-fk="sc-adj-red" aria-label="红方大比分"></div></div></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<button class="btn btn-primary" id="sc-next-game" aria-label="开始下一局" title="POST /games/next">' + icon('plus', 13) + '开始下一局</button>' +
    '<button class="btn btn-sm" id="sc-finish" aria-label="结束系列赛" title="POST /match/finish（按当前比分判定胜者）" ' + (match.state === 'finished' ? 'disabled ' : '') + '>' + icon('check', 13) + '结束系列赛</button>' +
    '<span class="tiny muted">当前第 ' + esc(idx + 1) + ' 局 / 共 ' + esc((st.games || []).length) + ' 局</span>' +
    '</div>' +
    '<div class="games-strip">' + (function () { const gs = st.games || {}; const a = []; for (let gi = 0; gi < (gs.length || 0); gi++) a.push(gs[gi]); return a; })().map((g, i) => { const w = gameOutcome(g); return '<div class="game-dot' + (i === idx ? ' cur' : '') + (w ? ' ' + w : '') + '" title="第 ' + esc(g.number || i + 1) + ' 局 · ' + esc(g.phase || '') + (w ? ' · ' + sideName(w) + '胜' : '') + '"><b>' + esc(g.number || i + 1) + '</b><small>' + (w ? sideName(w) : esc(g.phase || 'pending')) + '</small>' + (g.isTiebreaker ? '<span class="tag tag-warn" style="padding:0 4px;font-size:9px">巅峰</span>' : '') + '</div>'; }).join('') + '</div>' +
    '</div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '计分板显示与效果</h3></div><div class="card-pad stack">' +
    '<div class="field"><label class="field-label">计分板样式 mode</label><div class="mode-btns" style="grid-template-columns:1fr 1fr"><button class="mode-btn' + (sb.mode === 'data' ? ' on' : '') + '" data-sb-mode="data" aria-label="数据版计分板" title="mode=data：显示完整数据的顶部条"><b>数据版</b><small>data · 击杀 / 经济 / 推塔完整数据</small></button><button class="mode-btn' + (sb.mode === 'hollow' ? ' on' : '') + '" data-sb-mode="hollow" aria-label="镂空版计分板" title="mode=hollow：轻量镂空版"><b>镂空版</b><small>hollow · 镂空轻量样式</small></button></div></div>' +
    '<div class="toggle-row"><div><b>暂停状态</b><div class="tiny muted">对局暂停时在画面显示「比赛暂停」标识</div></div><label class="switch" title="PATCH /scoreboard {paused}"><input type="checkbox" id="sc-paused" ' + (sb.paused ? 'checked ' : '') + ' aria-label="切换暂停状态"><span class="track"></span></label></div>' +
    '<div class="field"><label class="field-label">数据横幅</label><div class="row wrap" style="gap:6px"><select class="input input-sm" id="sc-banner-lane" aria-label="横幅分路" style="width:120px">' + LANES.map(l => '<option value="' + l.key + '"' + (l.key === bannerLane ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select><input class="input input-sm" id="sc-banner-title" placeholder="横幅标题（可空）" value="' + esc(sb.banner.title || '') + '" data-fk="sc-banner-title" aria-label="横幅标题" style="flex:1;min-width:120px' + '"></div>' +
    '<div class="row wrap" style="gap:6px;margin-top:6px"><button class="btn btn-sm btn-primary" id="sc-banner-show" aria-label="显示数据横幅" title="PATCH /scoreboard/banner {visible:true, lane, bluePlayerId, redPlayerId, title}">' + icon('eye', 13) + '弹出数据横幅</button><button class="btn btn-sm" id="sc-banner-hide" aria-label="隐藏数据横幅" title="PATCH /scoreboard/banner {visible:false}">隐藏横幅</button><span class="tag ' + (sb.banner.visible ? 'tag-green' : 'tag-gray') + '">' + (sb.banner.visible ? '横幅显示中' : '横幅隐藏') + '</span></div></div>' +
    '<div class="field"><label class="field-label">场上时间 clock</label><div class="row wrap" style="gap:6px;align-items:center"><span class="ctd-big" style="margin:0"><span data-t="clock">' + clockText + '</span></span><span class="tag ' + (clockRunning ? 'tag-green' : 'tag-gray') + '">' + (clockRunning ? '走表中' : '已暂停/停止') + '</span></div>' +
    '<div class="row wrap" style="gap:6px;margin-top:6px"><button class="btn btn-sm btn-primary" data-sb-clock="start" aria-label="开始计时" title="POST /scoreboard/clock {action:start}">' + icon('play', 13) + '开始</button><button class="btn btn-sm" data-sb-clock="pause" aria-label="暂停计时" title="POST /scoreboard/clock {action:pause}">' + icon('pause', 13) + '暂停</button><button class="btn btn-sm" data-sb-clock="resume" aria-label="继续计时" title="POST /scoreboard/clock {action:resume}">' + icon('play', 13) + '继续</button><button class="btn btn-sm btn-danger-ghost" data-sb-clock="reset" aria-label="重置计时" title="POST /scoreboard/clock {action:reset}">' + icon('refresh', 13) + '重置</button><input class="input input-sm" type="number" min="0" max="99999" id="sc-clock-sec" placeholder="秒" style="width:82px" value="' + Math.floor(clockElapsed(sb.clock, Date.now())) + '" data-fk="sc-clock-sec" aria-label="设置计时秒数"><button class="btn btn-sm" data-sb-clock="set" aria-label="设置计时" title="POST /scoreboard/clock {action:set, seconds}">设置</button></div></div>' +
    '<div class="tiny muted">场上时间由服务端时钟驱动；控制台通过 data-t="clock" 本地插值显示，不轮询。</div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('bp', 15) + '击杀提示 / 特效</h3><div class="row" style="gap:6px"><button class="btn btn-sm btn-primary" id="sc-kill-add" aria-label="弹出击杀提示" title="POST /scoreboard/kill">' + icon('plus', 13) + '弹出击杀提示</button><button class="btn btn-sm" id="sc-effect-btn" aria-label="触发画面特效" title="POST /scoreboard/effect">' + icon('tv', 13) + '触发特效</button></div></div><div class="card-pad stack">' +
    (sb.killFeed.length ? '<div class="kill-list">' + sb.killFeed.map(k => '<div class="kill-item ' + (k.side === 'red' ? 'red' : 'blue') + '"><span class="ki-text">' + esc(k.text || killText(k)) + '</span><span class="ki-ttl tiny muted">' + esc(k.expireAt ? '剩余 ' + Math.max(0, Math.ceil((k.expireAt - Date.now()) / 1000)) + 's' : '') + '</span><button class="btn btn-xs btn-ghost" data-kill-del="' + esc(k.id) + '" aria-label="移除击杀提示" title="DELETE /scoreboard/kill/:id">' + icon('x', 12) + '</button></div>').join('') + '</div>' : '<div class="tiny muted">当前没有存活的击杀提示。点击「弹出击杀提示」选择击杀方、击杀者与受害者。</div>') +
    '<div class="tiny muted">击杀提示会在 Overlay 左侧（killFeed）滑入并自动过期；特效（effect）用于全屏击杀/龙/暂停/回放等提示。</div>' +
    '</div></div>' +
    '</div></div>';

  function killText(k) {
    const kn = (k.killer && (k.killer.heroName || k.killer.playerName)) || '?';
    const vn = (k.victim && (k.victim.heroName || k.victim.playerName)) || '?';
    return (k.killer && k.killer.teamName ? k.killer.teamName + ' · ' : '') + kn + ' 击杀了 ' + (k.victim && k.victim.teamName ? k.victim.teamName + ' · ' : '') + vn;
  }

  // ---- save teams
  async function saveTeams() {
    const st2 = ctx.state; const g = curGame(st2); const sb2 = ensureSb(g);
    const body = { teams: {} };
    for (const side of ['blue', 'red']) {
      const get = (sel) => { const el = root.querySelector('[data-sb="' + side + sel + '"]'); return el ? Number(el.value || 0) : 0; };
      const dragons = {}; DRAGONS.forEach(d => dragons[d.key] = Math.max(0, Math.round(get('.dragons.' + d.key))));
      const players = [];
      LANES.forEach((l, i) => {
        const p = (teams[side].players || [])[i] || { id: 'p' + i };
        const row = { playerId: p.id, lane: l.key };
        const existing = statOf(sb2.teams[side], p.id, l.key, i);
        row.heroId = existing.heroId || heroForLane(st2, g, side, l.key, i) || null;
        STAT_FIELDS.forEach(f => {
          const el = root.querySelector('[data-pl="' + side + '|' + p.id + '|' + f[0] + '"]');
          row[f[0]] = el ? Math.max(0, Number(el.value || 0)) : 0;
        });
        players.push(row);
      });
      body.teams[side] = { kills: Math.max(0, Math.round(get('.kills'))), gold: Math.max(0, Math.round(get('.gold'))), towers: Math.max(0, Math.round(get('.towers'))), dragons, players };
    }
    const res = await ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), body), { ok: '计分数据已保存', prefix: '保存计分数据失败' });
    if (res !== undefined) setTimeout(() => ctx.rerender(true), 250);
  }
  root.querySelector('#sc-save-teams').addEventListener('click', saveTeams);
  root.querySelector('#sc-save-teams2').addEventListener('click', saveTeams);

  root.querySelector('[data-sb-visible]').addEventListener('click', (e) => {
    const v = e.currentTarget.getAttribute('data-sb-visible') === '1';
    ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), { visible: v }), { ok: v ? '计分板已显示' : '计分板已隐藏', prefix: '操作失败' });
  });
  root.querySelectorAll('[data-sb-mode]').forEach(b => b.addEventListener('click', () => {
    const mode = b.getAttribute('data-sb-mode');
    if (mode === sb.mode) return;
    ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), { mode }), { ok: '计分板样式：' + (mode === 'data' ? '数据版' : '镂空版'), prefix: '切换样式失败' });
  }));
  root.querySelector('#sc-paused').addEventListener('change', (e) => {
    const v = e.target.checked;
    ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), { paused: v }), { ok: v ? '已进入暂停状态' : '已解除暂停', prefix: '设置暂停失败' });
  });
  root.querySelector('#sc-banner-show').addEventListener('click', () => {
    const lane = root.querySelector('#sc-banner-lane').value;
    const li = Math.max(0, LANE_KEYS.indexOf(lane));
    const bp0 = (teams.blue.players || [])[li] || {}, rp0 = (teams.red.players || [])[li] || {};
    const title = (root.querySelector('#sc-banner-title').value || '').trim();
    const cur = sb.banner || {};
    const body = { visible: true, lane, bluePlayerId: cur.bluePlayerId && cur.lane === lane ? cur.bluePlayerId : (bp0.id || null), redPlayerId: cur.redPlayerId && cur.lane === lane ? cur.redPlayerId : (rp0.id || null) };
    if (title) body.title = title;
    ctx.act(() => PATCH(ctx.roomApi('/scoreboard/banner'), body), { ok: '数据横幅已显示', prefix: '显示横幅失败' });
  });
  root.querySelector('#sc-banner-hide').addEventListener('click', () => ctx.act(() => PATCH(ctx.roomApi('/scoreboard/banner'), { visible: false }), { ok: '数据横幅已隐藏', prefix: '隐藏横幅失败' }));
  root.querySelectorAll('[data-sb-clock]').forEach(b => b.addEventListener('click', () => {
    const action = b.getAttribute('data-sb-clock'); const body = { action };
    if (action === 'set') { const el = root.querySelector('#sc-clock-sec'); body.seconds = Math.max(0, Number(el && el.value || 0)); }
    ctx.act(() => POST(ctx.roomApi('/scoreboard/clock'), body), { ok: '计时已更新', prefix: '计时操作失败' });
  }));
  root.querySelectorAll('[data-result]').forEach(b => b.addEventListener('click', () => {
    const side = b.getAttribute('data-result');
    ctx.act(() => POST(ctx.roomApi('/games/current/result'), { winnerSide: side }), { ok: '已记录：' + sideName(side) + ' 获胜', prefix: '记录结果失败' });
  }));
  const undo = root.querySelector('#sc-undo-result');
  if (undo) undo.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '撤销本局结果？', message: '将删除本局胜负记录，大比分随之回退。', okText: '撤销结果', danger: true }))) return;
    ctx.act(() => DEL(ctx.roomApi('/games/current/result')), { ok: '已撤销本局结果', prefix: '撤销失败' });
  });
  root.querySelector('#sc-adj-save').addEventListener('click', () => {
    const blue = Math.max(0, Math.round(Number(root.querySelector('#sc-adj-blue').value || 0)));
    const red = Math.max(0, Math.round(Number(root.querySelector('#sc-adj-red').value || 0)));
    ctx.act(() => PATCH(ctx.roomApi('/match'), { score: { blue, red } }), { ok: '大比分已调整', prefix: '调整比分失败' });
  });
  root.querySelector('#sc-next-game').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '开始下一局？', message: '将基于当前系列赛创建下一局，已录入的本局数据会保留在历史局中。', okText: '开始下一局', danger: true }))) return;
    ctx.act(() => POST(ctx.roomApi('/games/next'), {}), { ok: '已开始下一局', prefix: '开始下一局失败' });
    setTimeout(() => ctx.rerender(true), 400);
  });
  root.querySelector('#sc-finish').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '结束系列赛？', message: '将按当前大比分判定系列赛胜者并结束系列赛。', okText: '结束系列赛', danger: true }))) return;
    ctx.act(() => POST(ctx.roomApi('/match/finish'), {}), { ok: '系列赛已结束', prefix: '结束系列赛失败' });
  });
  root.querySelector('[data-show-score]').addEventListener('click', () => ctx.switchScene('scoreboard'));
  root.querySelector('[data-copy-score]').addEventListener('click', () => {
    const url = location.origin + '/overlay/scoreboard?room=' + encodeURIComponent(st.code) + '&mode=' + sb.mode + '&banner=1&killfeed=1';
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('计分板 OBS 链接已复制', 'success', 1800)).catch(() => toast('复制失败', 'error'));
  });
  root.querySelectorAll('[data-kill-del]').forEach(b => b.addEventListener('click', () => ctx.act(() => DEL(ctx.roomApi('/scoreboard/kill/' + encodeURIComponent(b.getAttribute('data-kill-del')))), { ok: '已移除击杀提示', prefix: '移除失败' })));

  // kill modal
  root.querySelector('#sc-kill-add').addEventListener('click', () => {
    const opts = (side) => {
      const t = teams[side];
      const players = LANES.map((l, i) => { const p = (t.players || [])[i] || {}; const h = heroForLane(st, game, side, l.key, i); return '<option value="' + esc(side + ':' + (p.id || ('p' + i))) + '">' + esc((p.name || p.id || '选手') + ' · ' + (h ? heroName(h) : l.name)) + '</option>'; }).join('');
      return '<optgroup label="' + esc(t.name || sideName(side)) + '">' + players + '</optgroup>';
    };
    const body = '<div class="form-grid cols-2">' +
      '<div class="field"><label class="field-label">击杀方（side）</label><select class="input" id="kl-side"><option value="blue">蓝方 · ' + esc(teams.blue.name || '') + '</option><option value="red">红方 · ' + esc(teams.red.name || '') + '</option></select></div>' +
      '<div class="field"><label class="field-label">提示停留（ttlMs）</label><input class="input" type="number" id="kl-ttl" value="6000" min="1000" step="500"></div>' +
      '<div class="field"><label class="field-label">击杀者 killer</label><select class="input" id="kl-killer">' + opts('blue') + opts('red') + '</select></div>' +
      '<div class="field"><label class="field-label">受害者 victim</label><select class="input" id="kl-victim">' + opts('blue') + opts('red') + '</select></div>' +
      '<div class="field" style="grid-column:1/-1"><label class="field-label">自定义文本（可选，留空由服务端自动生成）</label><input class="input" id="kl-text" placeholder="例如：蓝方 · 关羽 击杀了 红方 · 后羿" autocomplete="off"></div>' +
      '<div class="field" style="grid-column:1/-1"><label class="check"><input type="checkbox" id="kl-inc" checked><span>同时为击杀方击杀数 +1（incrementKills）</span></label></div></div>';
    const m = openModal({ title: '弹出击杀提示', width: 560, body, footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="ok">' + esc('弹出提示') + '</button>' });
    m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
    m.$('[data-act="ok"]').addEventListener('click', async () => {
      const side = m.$('#kl-side').value;
      const parseWho = (val) => {
        const [s, pid] = String(val).split(':'); const t = teams[s]; const ps = t.players || [];
        const p = ps.find(x => x.id === pid) || ps[Number(pid.replace(/^p/, ''))] || {};
        const lane = LANES[ps.indexOf(p)] || { key: '' };
        const h = heroForLane(ctx.state, curGame(ctx.state), s, lane.key, ps.indexOf(p));
        return { playerId: p.id || pid, playerName: p.name || p.id || '', heroId: h || '', heroName: h ? heroName(h) : '', teamName: t.name || sideName(s) };
      };
      const body2 = { side, killer: parseWho(m.$('#kl-killer').value), victim: parseWho(m.$('#kl-victim').value), incrementKills: m.$('#kl-inc').checked, ttlMs: Math.max(1000, Number(m.$('#kl-ttl').value || 6000)) };
      const tl = (m.$('#kl-text').value || '').trim(); if (tl) body2.text = tl;
      const res = await ctx.act(() => POST(ctx.roomApi('/scoreboard/kill'), body2), { ok: '击杀提示已弹出', prefix: '弹出击杀提示失败' });
      if (res !== undefined) m.close();
    });
  });
  // effect modal
  root.querySelector('#sc-effect-btn').addEventListener('click', () => {
    const body = '<div class="form-grid cols-2">' +
      '<div class="field"><label class="field-label">特效类型 type</label><select class="input" id="ef-type"><option value="kill">kill · 击杀</option><option value="dragon">dragon · 龙</option><option value="baron">baron · 主宰/男爵</option><option value="pause">pause · 暂停</option><option value="replay">replay · 回放</option><option value="custom">custom · 自定义</option></select></div>' +
      '<div class="field"><label class="field-label">阵营 side（可选）</label><select class="input" id="ef-side"><option value="">—</option><option value="blue">蓝方</option><option value="red">红方</option></select></div>' +
      '<div class="field" style="grid-column:1/-1"><label class="field-label">文本 text（可选）</label><input class="input" id="ef-text" placeholder="例如：风暴龙王已刷新" autocomplete="off"></div>' +
      '<div class="field"><label class="field-label">持续毫秒 durationMs</label><input class="input" type="number" id="ef-dur" value="3000" min="200" step="100"></div></div>';
    const m = openModal({ title: '触发画面特效', width: 520, body, footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="ok">触发</button>' });
    m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
    m.$('[data-act="ok"]').addEventListener('click', async () => {
      const b = { type: m.$('#ef-type').value, durationMs: Math.max(200, Number(m.$('#ef-dur').value || 3000)) };
      const s = m.$('#ef-side').value; if (s) b.side = s;
      const t = (m.$('#ef-text').value || '').trim(); if (t) b.text = t;
      const res = await ctx.act(() => POST(ctx.roomApi('/scoreboard/effect'), b), { ok: '特效已触发', prefix: '触发特效失败' });
      if (res !== undefined) m.close();
    });
  });
}
