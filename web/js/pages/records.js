// ARENA STUDIO — Series schedule / records over the room's games + room directory
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, confirmDialog, fmtDate } from '../util.js';
import { icon } from '../icons.js';
import { LANES } from '../heroes.js';

function sideName(s) { return s === 'blue' ? '蓝方' : '红方'; }
function phaseLabel(p) { return ({ pending: '未开始', bp: 'BP 中', playing: '进行中', finished: '已结束' })[p] || p || '—'; }

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.records || (app.pageState.records = {});
  if (ps.roomCode !== ctx.code) { ps.roomCode = ctx.code; ps.loadingRooms = false; }
  const teams = { blue: (st.teams && st.teams.blue) || {}, red: (st.teams && st.teams.red) || {} };
  const teamById = (id) => { if (!id) return null; for (const s of ['blue', 'red']) if (teams[s].id === id || teams[s].name === id) return { side: s, team: teams[s] }; return null; };
  const match = st.match || {};
  const sc = match.scoreBySide || { blue: 0, red: 0 };
  const idx = st.currentGameIndex || 0;
  const games = (function () { const gs = st.games || {}; if (Array.isArray(gs)) return gs; const a = []; for (let i = 0; i < (gs.length || 0); i++) a.push(gs[i]); return a; })();
  const rule = (st.rules || {});
  const cur = games[idx] || null;
  const bpRule = (cur && cur.bp && cur.bp.rule) || {};

  function teamChip(side) {
    const t = teams[side];
    return '<span class="te-badge" style="background:' + esc(t.color || (side === 'blue' ? '#2f7cff' : '#e04848')) + '">' + esc((t.shortName || t.name || sideName(side)).slice(0, 2)) + '</span><b>' + esc(t.name || sideName(side)) + '</b>';
  }

  const gameRows = games.map((g, i) => {
    const bsId = g.blueTeamId, rsId = g.redTeamId;
    const bs = (teams.blue.id && teams.blue.id === bsId) ? 'blue' : ((teams.blue.id && teams.blue.id === rsId) ? 'red' : null);
    const bTeam = bs ? teams[bs] : (teamById(bsId) || {}).team || { name: bsId || '蓝方', shortName: '蓝' };
    const rSide = bs === 'blue' ? 'red' : (bs === 'red' ? 'blue' : null);
    const rTeam = rSide ? teams[rSide] : (teamById(rsId) || {}).team || { name: rsId || '红方', shortName: '红' };
    const winnerId = g.result && g.result.winnerTeamId;
    const winnerSide = winnerId ? (winnerId === bsId ? 'left' : 'right') : (g.result && g.result.winnerSide ? (g.result.winnerSide === bs ? 'left' : 'right') : null);
    const isCur = i === idx;
    return '<div class="rec-game' + (isCur ? ' cur' : '') + '">' +
      '<div class="rec-no"><b>G' + esc(g.number || i + 1) + '</b><small>' + (isCur ? '当前局' : '第 ' + (i + 1) + ' 局') + '</small>' + (g.isTiebreaker ? '<span class="tag tag-warn" style="padding:1px 5px;font-size:10px;margin-top:4px">巅峰对决</span>' : '') + '</div>' +
      '<div class="rec-teams"><div class="rec-team' + (winnerSide === 'left' ? ' win' : '') + '">' + esc(bTeam.name || bsId || '蓝方') + (winnerSide === 'left' ? ' <span class="tag tag-green" style="padding:0 5px;font-size:10px">胜</span>' : '') + '</div><span class="rec-vs">VS</span><div class="rec-team right' + (winnerSide === 'right' ? ' win' : '') + '">' + esc(rTeam.name || rsId || '红方') + (winnerSide === 'right' ? ' <span class="tag tag-green" style="padding:0 5px;font-size:10px">胜</span>' : '') + '</div></div>' +
      '<div class="rec-meta"><span class="tag ' + (g.phase === 'finished' ? 'tag-green' : g.phase === 'pending' ? 'tag-gray' : 'tag-accent') + '">' + esc(phaseLabel(g.phase)) + '</span>' +
      (g.bp && g.bp.phase ? '<span class="tag tag-gray">BP ' + esc(g.bp.phase) + '</span>' : '') +
      (g.result && g.result.note ? '<span class="tiny muted ellipsis" title="' + esc(g.result.note) + '">' + esc(g.result.note) + '</span>' : '') +
      (g.startedAt ? '<span class="tiny muted">' + esc(fmtDate(g.startedAt)) + '</span>' : '') + '</div>' +
      '<div class="rec-actions"><span class="rec-stat">大比分 ' + esc(sc.blue || 0) + ' : ' + esc(sc.red || 0) + '</span>' +
      (!isCur && g.phase === 'pending' ? '<button class="btn btn-xs" data-toggle-tb="' + i + '" aria-label="' + (g.isTiebreaker ? '取消' : '设为') + '第' + (i + 1) + '局巅峰对决" title="PATCH /games/:index {isTiebreaker}">' + icon('peak', 11) + (g.isTiebreaker ? '取消巅峰' : '设为巅峰局') + '</button>' : '') +
      (isCur ? '<button class="btn btn-xs btn-soft" data-go-page="score" aria-label="前往对局计分">' + icon('score', 11) + '计分页</button>' : '') +
      '</div></div>';
  }).join('');

  const rooms = Array.isArray(app.rooms) ? app.rooms : [];
  const roomRows = rooms.map(r => {
    const code = r.code || r.state && r.state.code;
    const name = r.name || (r.state && r.state.name) || code;
    const rBo = r.bo || (r.state && r.state.bo) || 1;
    const rsc = r.score || (r.match && r.match.scoreBySide) || r.scoreBySide || (r.state && r.state.match && r.state.match.scoreBySide) || { blue: 0, red: 0 };
    const rStatus = String(r.status || (r.match && r.match.state) || 'idle');
    const rScene = typeof r.scene === 'string' ? r.scene : ((r.scene && r.scene.current) || '');
    const rStateLabel = rStatus === 'finished' ? '已结束' : ((rStatus === 'live' || rStatus === 'playing') ? (rScene === 'bp' ? 'BP 中' : '直播中') : '筹备中');
    return '<div class="roster-row" style="justify-content:space-between"><div class="row" style="gap:8px;min-width:0"><span class="code-chip">' + esc(code) + '</span><div style="min-width:0"><div class="ellipsis"><b>' + esc(name) + '</b></div><div class="tiny muted">BO' + esc(rBo) + ' · ' + esc(rsc.blue || 0) + ' : ' + esc(rsc.red || 0) + ' · ' + esc(rStateLabel) + (r.updatedAt ? ' · ' + esc(fmtDate(r.updatedAt)) : '') + '</div></div></div><button class="btn btn-xs btn-soft" data-open-room="' + esc(code) + '" aria-label="打开房间 ' + esc(code) + '">进入</button></div>';
  }).join('');

  const obsLinks = [
    ['全景场景', '/overlay/scene?room=' + st.code], ['BP 画面', '/overlay/bp?room=' + st.code], ['阵容画面', '/overlay/lineup?room=' + st.code],
    ['计分板', '/overlay/scoreboard?room=' + st.code + '&mode=data&banner=1&killfeed=1'], ['巅峰对决', '/overlay/peak?room=' + st.code],
    ['赛后数据', '/overlay/postgame?room=' + st.code], ['MVP', '/overlay/mvp?room=' + st.code], ['对阵/赛果', '/overlay/match?room=' + st.code],
    ['首发', '/overlay/starting?room=' + st.code], ['赛间', '/overlay/beside?room=' + st.code], ['赛事信息', '/overlay/event?room=' + st.code], ['空白', '/overlay/blank?room=' + st.code]
  ];

  root.innerHTML =
    '<div class="page-head"><div><h1>赛程 / 记录</h1><p>房间 ' + esc(st.code) + ' · ' + esc(st.name || '') + ' · 系列赛进度、对局记录与 OBS 画面链接。</p></div>' +
    '<div class="row wrap" style="gap:8px"><button class="btn btn-sm" id="rec-open-obs" aria-label="查看全部 OBS 链接">' + icon('link', 13) + '全部 OBS 链接</button><button class="btn btn-sm" id="rec-refresh" aria-label="刷新房间列表">' + icon('refresh', 13) + '刷新</button></div></div>' +

    '<div class="grid g-rec"><div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('records', 15) + '系列赛进程</h3><div class="row wrap" style="gap:6px"><span class="tag ' + (match.state === 'finished' ? 'tag-green' : 'tag-accent') + '">' + (match.state === 'finished' ? '系列赛已结束' : '进行中') + '</span><span class="tag tag-gray">BO' + esc(st.bo || 1) + ' · 先胜 ' + esc(match.winsNeeded || Math.ceil((st.bo || 1) / 2)) + ' 场</span></div></div><div class="card-pad">' +
    '<div class="series-score" style="margin-bottom:12px"><div class="ss-side blue"><span class="ss-badge" style="background:' + esc(teams.blue.color || '#2f7cff') + '">' + esc((teams.blue.shortName || '蓝').slice(0, 2)) + '</span><div><b>' + esc(teams.blue.name || '蓝方') + '</b><small>蓝方 · ' + Math.round(Number(sc.blue || 0)) + ' 胜</small></div></div><div class="ss-mid"><b>' + esc(sc.blue || 0) + ' : ' + esc(sc.red || 0) + '</b><small>' + (match.winnerTeamId ? '胜者：' + esc((teamById(match.winnerTeamId) || {}).team ? teamById(match.winnerTeamId).team.name : match.winnerTeamId) : (match.state === 'finished' ? '已结束' : '系列赛进行中')) + '</small></div><div class="ss-side red"><div><b>' + esc(teams.red.name || '红方') + '</b><small>红方 · ' + Math.round(Number(sc.red || 0)) + ' 胜</small></div><span class="ss-badge" style="background:' + esc(teams.red.color || '#e04848') + '">' + esc((teams.red.shortName || '红').slice(0, 2)) + '</span></div></div>' +
    (games.length ? gameRows : '<div class="empty dim" style="padding:24px;text-align:center">暂无对局记录</div>') +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('tv', 15) + 'OBS 画面链接（' + obsLinks.length + ' 个场景）</h3><button class="btn btn-xs btn-soft" id="rec-copy-all" aria-label="复制全部链接" title="每行一个链接复制到剪贴板">' + icon('copy', 11) + '复制全部</button></div><div class="card-pad stack">' +
    obsLinks.map(([label, p]) => { const url = location.origin + p; return '<div class="obs-row"><span class="obs-label">' + esc(label) + '</span><code class="obs-url ellipsis" title="' + esc(url) + '">' + esc(url) + '</code><button class="btn btn-xs btn-soft" data-copy-url="' + esc(url) + '" aria-label="复制' + esc(label) + '链接" title="复制链接">' + icon('copy', 11) + '</button></div>'; }).join('') +
    '<div class="tiny muted">OBS 浏览器源建议 1920×1080；所有 Overlay 默认透明底、无滚动条、无鼠标；可加 style=classic-silver|peak-purple|warm-gold、transparent=0、scale=0.8 等参数。</div>' +
    '</div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('settings', 15) + '房间信息</h3><span class="tag tag-gray">rev ' + esc(st.revision || 0) + '</span></div><div class="card-pad"><div class="kv-grid">' +
    '<div class="kv"><span>房间码</span><b class="mono">' + esc(st.code) + '</b></div><div class="kv"><span>房间名</span><b>' + esc(st.name || '—') + '</b></div>' +
    '<div class="kv"><span>赛事</span><b>' + esc(st.eventName || '—') + '</b></div><div class="kv"><span>阶段</span><b>' + esc(st.stage || '—') + '</b></div>' +
    '<div class="kv"><span>平台</span><b>' + esc(st.platform || '—') + '</b></div><div class="kv"><span>赛制</span><b>BO' + esc(st.bo || 1) + '</b></div>' +
    '<div class="kv"><span>禁用位</span><b>' + esc(rule.banCount || 0) + ' / 方</b></div><div class="kv"><span>全局 BP</span><b>' + (rule.globalBp ? '开启' : '关闭') + '</b></div>' +
    '<div class="kv"><span>巅峰对决规则</span><b>' + (rule.peakDuel ? '最后一局自动' : '关闭') + '</b></div><div class="kv"><span>选边规则</span><b>' + esc(({ alternate: '交替', loser: '败方选边', random: '随机', host: '房主' })[rule.sideSelect] || rule.sideSelect || '—') + '</b></div>' +
    '<div class="kv"><span>BP 倒计时</span><b>' + esc(rule.bpSeconds || 0) + ' 秒</b></div><div class="kv"><span>创建时间</span><b>' + esc(st.createdAt ? fmtDate(st.createdAt) : '—') + '</b></div>' +
    '</div><div class="rule-line" style="margin-top:10px">' + esc(bpRule.ruleTitle || rule.ruleTitle || 'BP 规则') + '</div><div class="tiny muted" style="margin-top:6px">' + esc(bpRule.ruleLine1 || rule.ruleLine1 || '') + (bpRule.ruleLine2 || rule.ruleLine2 ? ' · ' + esc(bpRule.ruleLine2 || rule.ruleLine2) : '') + '</div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('overview', 15) + '最近房间</h3><span class="tag tag-gray">' + rooms.length + ' 个</span></div><div class="card-pad stack">' +
    (rooms.length ? roomRows : '<div class="tiny muted">' + (app.roomsLoading === false && app.roomsError ? '房间列表加载失败：' + esc(app.roomsError) : '点击刷新加载房间列表') + '</div>') +
    '</div></div>' +
    '</div></div>';

  root.querySelectorAll('[data-toggle-tb]').forEach(b => b.addEventListener('click', () => {
    const i = Number(b.getAttribute('data-toggle-tb')); const g = games[i] || {};
    ctx.act(() => PATCH(ctx.roomApi('/games/' + i), { isTiebreaker: !g.isTiebreaker }), { ok: g.isTiebreaker ? '已取消巅峰对决标记' : '已标记为巅峰对决局', prefix: '操作失败' });
  }));
  root.querySelectorAll('[data-go-page]').forEach(b => b.addEventListener('click', () => ctx.go(b.getAttribute('data-go-page'))));
  root.querySelectorAll('[data-open-room]').forEach(b => b.addEventListener('click', () => { location.hash = '#/room/' + b.getAttribute('data-open-room') + '/control'; }));
  root.querySelectorAll('[data-copy-url]').forEach(b => b.addEventListener('click', async () => {
    const url = b.getAttribute('data-copy-url');
    try { await navigator.clipboard.writeText(url); toast('链接已复制', 'success', 1400); } catch (e) { toast('复制失败，请手动选择链接文本', 'error', 2000); }
  }));
  const copyAll = root.querySelector('#rec-copy-all');
  if (copyAll) copyAll.addEventListener('click', async () => {
    const text = obsLinks.map(([label, p]) => label + ': ' + location.origin + p).join('\n');
    try { await navigator.clipboard.writeText(text); toast('已复制全部 ' + obsLinks.length + ' 个 OBS 链接', 'success', 1800); } catch (e) { toast('复制失败', 'error'); }
  });
  const openObs = root.querySelector('#rec-open-obs');
  if (openObs) openObs.addEventListener('click', () => ctx.openObsLinks());
  const rf = root.querySelector('#rec-refresh');
  if (rf) rf.addEventListener('click', async () => {
    await ctx.loadRooms();
    if (ctx.page === 'records') ctx.rerender(true);
  });
}
