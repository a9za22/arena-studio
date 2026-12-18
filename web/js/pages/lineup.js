// ARENA STUDIO — Lineup board (5v5 matchups, reveal control, manual edits)
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, openModal, confirmDialog } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_KEYS, LANE_NAME, getHeroes, getHero, heroName, heroImg, searchHeroes, teamOf, playerById } from '../heroes.js';

function curGame(st) { return (st.games || [])[Math.min(st.currentGameIndex || 0, Math.max(0, (st.games || []).length - 1))] || null; }
function sideName(s) { return s === 'blue' ? '蓝方' : '红方'; }
function emptyTeamMap() { const t = {}; LANE_KEYS.forEach(l => t[l] = { heroId: null, playerId: null }); return t; }
function normalizeTeams(st, lineup) {
  const out = { blue: emptyTeamMap(), red: emptyTeamMap() };
  for (const side of ['blue', 'red']) {
    const team = teamOf(st, side) || {};
    const src = (lineup && lineup.teams && lineup.teams[side]) || {};
    LANES.forEach((l, i) => {
      const cell = src[l.key] || {};
      const p = team.players && team.players[i];
      out[side][l.key] = { heroId: cell.heroId || null, playerId: cell.playerId || (p ? p.id : null) };
    });
  }
  return out;
}
function teamPlayers(st, side) {
  const team = teamOf(st, side) || {};
  return (team.players || []).slice().sort((a, b) => LANE_KEYS.indexOf(a.lane) - LANE_KEYS.indexOf(b.lane));
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.lineup || (app.pageState.lineup = {});
  if (ps.roomCode !== ctx.code) { ps.roomCode = ctx.code; ps.filter = ''; }
  const game = curGame(st);
  if (!game) { root.innerHTML = '<div class="card card-pad">暂无对局数据</div>'; return; }
  const lu = game.lineup || {};
  const peak = game.peak || {};
  const bp = game.bp || {};
  const teams = normalizeTeams(st, lu);
  const revealed = !!lu.revealed;
  const sourceLabel = lu.source === 'peak' ? '巅峰对决' : lu.source === 'manual' ? '手动指定' : 'BP 禁选';
  const blue = teamOf(st, 'blue'), red = teamOf(st, 'red');
  const score = (st.match && st.match.scoreBySide) || { blue: 0, red: 0 };
  const peakComplete = !!peak.allRevealed;
  const bpDone = bp.phase === 'done';

  function cellHtml(side, lane) {
    const team = teamOf(st, side) || {};
    const cell = teams[side][lane];
    const h = cell.heroId ? getHero(cell.heroId) : null;
    const p = (team.players || []).find(x => x.id === cell.playerId) || (team.players || [])[LANE_KEYS.indexOf(lane)];
    const unknown = !cell.heroId;
    return '<div class="lb-cell ' + side + (revealed ? '' : ' dim-reveal') + '">' +
      '<div class="lb-hero">' + (h ? heroImg(h, 'lg') : '<span class="hero-ph">?</span>') + '</div>' +
      '<div class="lb-info"><div class="lb-hero-name">' + esc(h ? h.name : '待选择') + (h && h.title ? '<small>' + esc(h.title) + '</small>' : '') + '</div>' +
      '<div class="lb-player"><span class="lb-pname">' + esc(p ? (p.name || p.id) : (cell.playerId || '—')) + '</span>' + (p && p.signatureHeroId ? '<span class="tiny muted">绝活 · ' + esc(heroName(p.signatureHeroId)) + '</span>' : '') + '</div></div>' +
      '<div class="lb-actions"><button class="btn btn-xs btn-soft" data-edit-lane="' + side + ':' + lane + '" aria-label="编辑' + sideName(side) + laneName(lane) + '英雄" title="手动指定该分路英雄与选手">编辑</button></div>' +
      '</div>';
  }

  const lanesHtml = LANES.map(l => '<div class="lb-lane"><b>' + esc(l.name) + '</b><small>' + esc(l.en) + '</small></div>' + cellHtml('blue', l.key) + cellHtml('red', l.key)).join('');

  function rosterHtml(side) {
    const team = teamOf(st, side) || {};
    const subs = team.subs || [];
    const players = teamPlayers(st, side);
    if (!subs.length) return '<div class="tiny muted">' + esc((team.name || sideName(side))) + ' 暂无替补。可在下方添加替补，或直接在「编辑」中更换分路选手。</div>';
    return '<div class="roster-row"><span class="tag ' + (side === 'blue' ? 'tag-blue' : 'tag-red') + '">' + esc(team.name || sideName(side)) + '</span>' +
      '<select class="input input-sm" data-roster-out="' + side + '" aria-label="' + sideName(side) + ' 换下首发">' + players.map(p => '<option value="' + esc(p.id) + '">' + esc((p.name || p.id) + ' · ' + laneName(p.lane)) + '</option>').join('') + '</select>' +
      '<span class="dim">⇄</span>' +
      '<select class="input input-sm" data-roster-in="' + side + '" aria-label="' + sideName(side) + ' 换上替补">' + subs.map(p => '<option value="' + esc(p.id) + '">' + esc(p.name || p.id) + '</option>').join('') + '</select>' +
      '<button class="btn btn-sm" data-roster-swap="' + side + '" aria-label="确认换人">换人</button></div>';
  }

  root.innerHTML =
    '<div class="page-head"><div><h1>阵容</h1><p>第 ' + esc(game.number || ((st.currentGameIndex || 0) + 1)) + ' 局 · 5 路对位、揭晓控制与阵容来源。</p></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<button class="btn btn-sm ' + (revealed ? '' : 'btn-primary') + '" data-reveal="1" aria-label="揭晓阵容" title="将当前阵容公开到直播画面" ' + (revealed ? 'disabled ' : '') + '>' + icon('eye', 13) + '揭晓阵容</button>' +
    '<button class="btn btn-sm" data-reveal="0" aria-label="收起揭晓" title="隐藏阵容（revealed:false）" ' + (revealed ? '' : 'disabled ') + '>' + icon('eye', 13) + '收起揭晓</button>' +
    '<button class="btn btn-sm" data-copy-lineup aria-label="复制阵容画面 OBS 链接" title="复制阵容 Overlay 链接">' + icon('copy', 13) + '复制阵容画面链接</button>' +
    '<button class="btn btn-sm btn-primary" data-show-lineup aria-label="切换直播场景到阵容" title="切换场景到阵容">' + icon('tv', 13) + '切到阵容画面</button></div></div>' +

    '<div class="grid g-bp">' +
    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('lineup', 15) + '5v5 对位阵容</h3>' +
    '<div class="row wrap" style="gap:6px"><span class="tag ' + (revealed ? 'tag-green' : 'tag-gray') + '">' + (revealed ? '已揭晓' : '未揭晓（Overlay 显示占位）') + '</span><span class="tag tag-accent">来源：' + esc(sourceLabel) + '</span></div></div>' +
    '<div class="card-pad"><div class="lineup-board">' +
    '<div class="lb-mid-head">对位</div>' +
    '<div class="lb-head blue"><span class="te-badge" style="background:' + esc((blue && blue.color) || '#2f7cff') + '">' + esc((blue && (blue.shortName || blue.name || '蓝')).slice(0, 2)) + '</span><b>' + esc((blue && blue.name) || '蓝方') + '</b><span class="lb-score">' + esc(score.blue || 0) + '</span></div>' +
    '<div class="lb-head red"><span class="lb-score">' + esc(score.red || 0) + '</span><b>' + esc((red && red.name) || '红方') + '</b><span class="te-badge" style="background:' + esc((red && red.color) || '#e04848') + '">' + esc((red && (red.shortName || red.name || '红')).slice(0, 2)) + '</span></div>' +
    lanesHtml + '</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('swap', 15) + '换人 / 替补</h3><span class="tiny muted">调整首发与替补名单</span></div><div class="card-pad stack">' +
    rosterHtml('blue') + rosterHtml('red') +
    '<div class="row wrap" style="gap:8px"><select class="input input-sm" id="sub-side" aria-label="替补所属队伍" style="width:120px"><option value="blue">蓝方</option><option value="red">红方</option></select><input class="input input-sm" id="sub-name" placeholder="新替补昵称" maxlength="20" aria-label="新替补昵称" style="width:160px" data-fk="sub-name"><select class="input input-sm" id="sub-lane" aria-label="替补分路" style="width:120px">' + LANES.map(l => '<option value="' + l.key + '">' + esc(l.name) + '</option>').join('') + '</select><button class="btn btn-sm" id="sub-add" aria-label="添加替补">' + icon('plus', 12) + '添加替补</button></div>' +
    '</div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('refresh', 15) + '阵容来源与揭晓</h3></div><div class="card-pad stack">' +
    '<div class="mode-btns">' +
    '<button class="mode-btn' + (lu.source === 'bp' ? ' on' : '') + '" data-source="bp" aria-label="使用 BP 阵容" title="切回 BP 禁选结果作为阵容来源" ' + (bpDone ? '' : 'disabled ') + '><b>' + icon('bp', 15) + ' BP 禁选阵容</b><small>' + (bpDone ? '已完成的 BP 结果与交换分配' : 'BP 尚未完成（phase=' + esc(bp.phase || 'idle') + '）') + '</small></button>' +
    '<button class="mode-btn' + (lu.source === 'peak' ? ' on' : '') + '" data-source="peak" aria-label="使用巅峰对决阵容" title="切到巅峰对决盲选阵容" ' + (peak.active ? '' : 'disabled ') + '><b>' + icon('peak', 15) + ' 巅峰对决阵容</b><small>' + (peak.active ? (peakComplete ? '巅峰对决已全部揭晓' : '已揭晓 ' + esc(peak.revealIndex || 0) + ' / 5 路') : '本局未启用巅峰对决') + '</small></button>' +
    '<button class="mode-btn' + (lu.source === 'manual' ? ' on' : '') + '" data-source="manual" aria-label="手动指定阵容" title="手动指定阵容（编辑分路后自动切为 manual）"><b>' + icon('lineup', 15) + ' 手动指定</b><small>通过编辑 / 交换分路自动切换为手动阵容</small></button>' +
    '</div>' +
    '<div class="notice">' + (revealed ? '当前阵容已揭晓：Overlay 显示全部 5 路对位。' : '当前阵容未揭晓：Overlay 显示占位（? 待揭晓）。可在上方点击「揭晓阵容」。') + '</div>' +
    '<div class="tiny muted">来源切换：BP 完成或巅峰对决已揭晓后，会选择对应结果重建阵容；「揭晓」仅控制是否在画面展示。</div>' +
    '<div class="row" style="gap:8px"><button class="btn btn-sm" data-go-bp aria-label="前往 BP 操作台">' + icon('bp', 13) + 'BP 操作台</button><button class="btn btn-sm" data-go-peak aria-label="前往巅峰对决">' + icon('peak', 13) + '巅峰对决</button></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '阵容快照</h3><span class="tiny muted">' + (lu.updatedAt ? '更新于 ' + esc(new Date(lu.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })) : '') + '</span></div><div class="card-pad">' +
    ['blue', 'red'].map(side => {
      const team = teamOf(st, side) || {};
      return '<div class="snap-team"><div class="snap-head"><span class="tag ' + (side === 'blue' ? 'tag-blue' : 'tag-red') + '">' + esc(team.name || sideName(side)) + '</span></div>' +
        LANES.map(l => { const c = teams[side][l.key]; const h = c.heroId ? getHero(c.heroId) : null; const p = (team.players || []).find(x => x.id === c.playerId); return '<div class="snap-row"><span class="tiny muted" style="width:48px">' + esc(l.name) + '</span><span style="flex:1">' + esc(p ? (p.name || p.id) : '—') + '</span><span class="tag tag-gray">' + esc(h ? h.name : '待定') + '</span></div>'; }).join('') + '</div>';
    }).join('') +
    '</div></div>' +
    '</div></div>';

  // ---- helpers for mutations
  const fullTeams = (override) => {
    const base = normalizeTeams(ctx.state, (curGame(ctx.state) || {}).lineup || {});
    if (override) for (const side of ['blue', 'red']) for (const l of LANE_KEYS) if (override[side] && override[side][l]) Object.assign(base[side][l], override[side][l]);
    return base;
  };
  async function openLaneModal(side, lane) {
    const cur = normalizeTeams(ctx.state, (curGame(ctx.state) || {}).lineup || {});
    const cell = cur[side][lane];
    const team = teamOf(ctx.state, side) || {};
    const players = teamPlayers(ctx.state, side);
    let selHero = cell.heroId || '';
    let selPlayer = cell.playerId || (players[LANE_KEYS.indexOf(lane)] ? players[LANE_KEYS.indexOf(lane)].id : '');
    const body = '<div class="form-grid cols-2">' +
      '<div class="field"><label class="field-label">分路</label><input class="input" value="' + esc(sideName(side) + ' · ' + laneName(lane)) + '" disabled></div>' +
      '<div class="field"><label class="field-label">选手</label><select class="input" id="lm-player">' + players.map(p => '<option value="' + esc(p.id) + '"' + (String(p.id) === String(selPlayer) ? ' selected' : '') + '>' + esc((p.name || p.id) + ' · ' + laneName(p.lane)) + '</option>').join('') + '</select></div>' +
      '<div class="field" style="grid-column:1/-1"><label class="field-label">搜索英雄</label><input class="input" id="lm-search" placeholder="中文名 / 拼音 / 首字母 / 别名" autocomplete="off"></div>' +
      '<div class="field" style="grid-column:1/-1"><div class="lm-grid" id="lm-grid"></div></div>' +
      '<div class="field" style="grid-column:1/-1"><div class="row" style="gap:8px"><span class="tiny muted">已选：</span><b id="lm-picked">' + esc(selHero ? heroName(selHero) : '未选择') + '</b><button class="btn btn-xs" id="lm-clear" aria-label="清空英雄">清空</button></div></div></div>';
    const m = openModal({
      title: '编辑阵容 · ' + sideName(side) + ' ' + laneName(lane), width: 660, body,
      footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="save">保存为手动阵容</button>'
    });
    const grid = m.$('#lm-grid'); const picked = m.$('#lm-picked'); const search = m.$('#lm-search');
    function paint() {
      const q = (search.value || '').trim();
      const list = q ? searchHeroes(q).map(x => x.hero) : getHeroes();
      if (!list.length) { grid.innerHTML = '<div class="tiny muted" style="padding:16px;text-align:center">无匹配英雄</div>'; return; }
      grid.innerHTML = list.slice(0, 120).map(h => '<button type="button" class="lm-hero' + (String(h.id) === String(selHero) ? ' on' : '') + '" data-h="' + esc(h.id) + '" aria-label="' + esc(h.name) + '" title="' + esc(h.name) + '">' + heroImg(h) + '<span>' + esc(h.name) + '</span></button>').join('');
      grid.querySelectorAll('.lm-hero').forEach(b => b.addEventListener('click', () => { selHero = b.dataset.h; picked.textContent = heroName(selHero); grid.querySelectorAll('.lm-hero').forEach(x => x.classList.toggle('on', x === b)); }));
    }
    paint(); search.addEventListener('input', paint);
    m.$('#lm-clear').addEventListener('click', () => { selHero = ''; picked.textContent = '未选择'; grid.querySelectorAll('.lm-hero').forEach(x => x.classList.remove('on')); });
    m.$('#lm-search').addEventListener('input', () => {});
    m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
    m.$('[data-act="save"]').addEventListener('click', async () => {
      selPlayer = m.$('#lm-player').value;
      const ov = { [side]: { [lane]: { heroId: selHero || null, playerId: selPlayer || null } } };
      const teamsBody = fullTeams(ov);
      const curLu = (curGame(ctx.state) || {}).lineup || {};
      const payload = { source: 'manual', teams: teamsBody };
      if (curLu.source === 'manual' && curLu.revealed !== undefined) payload.revealed = !!curLu.revealed;
      const res = await ctx.act(() => POST(ctx.roomApi('/lineup'), payload), { ok: '阵容已更新（手动）', prefix: '保存阵容失败' });
      if (res !== undefined) m.close();
    });
  }

  async function openSwapModal(side) {
    const cur = normalizeTeams(ctx.state, (curGame(ctx.state) || {}).lineup || {});
    const body = '<div class="form-grid cols-2">' +
      '<div class="field"><label class="field-label">分路 A</label><select class="input" id="ls-a">' + LANES.map(l => '<option value="' + l.key + '">' + esc(l.name) + ' · ' + esc(cur[side][l.key].heroId ? heroName(cur[side][l.key].heroId) : '待定') + '</option>').join('') + '</select></div>' +
      '<div class="field"><label class="field-label">分路 B</label><select class="input" id="ls-b">' + LANES.map((l, i) => '<option value="' + l.key + '"' + (i === 1 ? ' selected' : '') + '>' + esc(l.name) + ' · ' + esc(cur[side][l.key].heroId ? heroName(cur[side][l.key].heroId) : '待定') + '</option>').join('') + '</select></div>' +
      '<div class="notice" style="grid-column:1/-1">交换后该分路对应的选手与英雄会一起互换，并保存为手动阵容。</div></div>';
    const m = openModal({
      title: '交换分路 · ' + sideName(side), width: 520, body,
      footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="save">确认交换</button>'
    });
    m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
    m.$('[data-act="save"]').addEventListener('click', async () => {
      const a = m.$('#ls-a').value, b = m.$('#ls-b').value;
      if (a === b) { toast('请选择两个不同的分路', 'warn', 1600); return; }
      const base = fullTeams();
      const tmp = base[side][a]; base[side][a] = base[side][b]; base[side][b] = tmp;
      const res = await ctx.act(() => POST(ctx.roomApi('/lineup'), { source: 'manual', teams: base }), { ok: '分路已交换（手动阵容）', prefix: '交换失败' });
      if (res !== undefined) m.close();
    });
  }

  // ---- bindings
  root.querySelectorAll('[data-edit-lane]').forEach(b => b.addEventListener('click', () => { const [side, lane] = b.dataset.editLane.split(':'); openLaneModal(side, lane); }));
  root.querySelectorAll('[data-reveal]').forEach(b => b.addEventListener('click', () => ctx.act(() => POST(ctx.roomApi('/lineup'), { revealed: b.dataset.reveal === '1' }), { ok: b.dataset.reveal === '1' ? '阵容已揭晓' : '已收起揭晓', prefix: '设置揭晓失败' })));
  root.querySelectorAll('[data-source]').forEach(b => b.addEventListener('click', async () => {
    const src = b.dataset.source;
    if (src === 'manual') { toast('点击任意分路的「编辑」或「交换分路」即可切换为手动阵容', 'info', 2600); return; }
    const res = await ctx.act(() => POST(ctx.roomApi('/lineup'), { source: src }), { ok: '阵容来源已切换：' + (src === 'peak' ? '巅峰对决' : 'BP 禁选'), prefix: '切换来源失败' });
    if (res !== undefined && src === 'peak') setTimeout(() => ctx.rerender(true), 350);
  }));
  const copy = () => { const url = location.origin + '/overlay/lineup?room=' + encodeURIComponent(st.code); if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('阵容画面 OBS 链接已复制', 'success', 1800)).catch(() => toast('复制失败', 'error')); };
  root.querySelector('[data-copy-lineup]').addEventListener('click', copy);
  root.querySelector('[data-show-lineup]').addEventListener('click', () => ctx.switchScene('lineup'));
  root.querySelector('[data-go-bp]').addEventListener('click', () => ctx.go('bp'));
  root.querySelector('[data-go-peak]').addEventListener('click', () => ctx.go('peak'));
  root.querySelectorAll('[data-swap-opening]').forEach(() => {});
  root.querySelectorAll('.lb-head').forEach(h => {
    h.style.cursor = 'pointer'; h.title = '点击交换该队分路英雄';
    h.addEventListener('click', () => openSwapModal(h.classList.contains('blue') ? 'blue' : 'red'));
  });
  root.querySelectorAll('[data-roster-swap]').forEach(b => b.addEventListener('click', async () => {
    const side = b.dataset.rosterSwap;
    const outEl = root.querySelector('[data-roster-out="' + side + '"]'); const inEl = root.querySelector('[data-roster-in="' + side + '"]');
    if (!outEl || !inEl) return;
    const res = await ctx.act(() => POST(ctx.roomApi('/teams/' + side + '/roster-swap'), { outPlayerId: outEl.value, inPlayerId: inEl.value }), { ok: '换人完成', prefix: '换人失败' });
    if (res !== undefined) setTimeout(() => ctx.rerender(true), 300);
  }));
  const addBtn = root.querySelector('#sub-add');
  if (addBtn) addBtn.addEventListener('click', async () => {
    const side = root.querySelector('#sub-side').value;
    const name = (root.querySelector('#sub-name').value || '').trim();
    const lane = root.querySelector('#sub-lane').value;
    if (!name) { toast('请填写替补昵称', 'warn', 1600); return; }
    const res = await ctx.act(() => POST(ctx.roomApi('/teams/' + side + '/subs'), { name, lane }), { ok: '替补已添加', prefix: '添加替补失败' });
    if (res !== undefined) setTimeout(() => ctx.rerender(true), 300);
  });
}
function laneName(k) { const l = LANES.find(x => x.key === k); return l ? l.name : k; }
