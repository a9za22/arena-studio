// ARENA STUDIO — Peak Duel (巅峰对决) blind-pick entry, lane-by-lane reveal
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, openModal, confirmDialog } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_KEYS, getHeroes, getHero, heroName, heroImg, searchHeroes, teamOf } from '../heroes.js';

function curGame(st) { return (st.games || [])[st.currentGameIndex || 0] || null; }
function sideName(s) { return s === 'blue' ? '蓝方' : '红方'; }
function laneIndex(k) { return LANE_KEYS.indexOf(k); }

export function openHeroPicker(title, currentId, onPick, opts) {
  opts = opts || {};
  let sel = currentId || '';
  const body = '<div class="field"><input class="input" id="hp-search" placeholder="搜索英雄：中文名 / 拼音 / 首字母 / 别名" autocomplete="off" aria-label="搜索英雄" data-fk="hp-search"></div>' +
    '<div class="lm-grid" id="hp-grid" style="max-height:420px;overflow:auto;margin-top:10px"></div>' +
    '<div class="row" style="gap:8px;margin-top:10px"><span class="tiny muted">已选：</span><b id="hp-picked">' + esc(sel ? heroName(sel) : '未选择') + '</b><button class="btn btn-xs" id="hp-clear" type="button" aria-label="清空选择">清空</button></div>';
  const m = openModal({
    title, width: 680, body,
    footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="ok">' + esc(opts.okText || '确认选择') + '</button>'
  });
  const grid = m.$('#hp-grid'), search = m.$('#hp-search'), picked = m.$('#hp-picked');
  function paint() {
    const q = (search.value || '').trim();
    const list = q ? searchHeroes(q).map(x => x.hero) : getHeroes();
    if (!list.length) { grid.innerHTML = '<div class="tiny muted" style="grid-column:1/-1;padding:16px;text-align:center">无匹配英雄</div>'; return; }
    grid.innerHTML = list.slice(0, 200).map(h => '<button type="button" class="lm-hero' + (String(h.id) === String(sel) ? ' on' : '') + '" data-h="' + esc(h.id) + '" aria-label="' + esc(h.name) + '" title="' + esc(h.name) + '">' + heroImg(h) + '<span>' + esc(h.name) + '</span></button>').join('');
    grid.querySelectorAll('.lm-hero').forEach(b => b.addEventListener('click', () => { sel = b.dataset.h; picked.textContent = heroName(sel); grid.querySelectorAll('.lm-hero').forEach(x => x.classList.toggle('on', x === b)); }));
  }
  paint();
  search.addEventListener('input', paint);
  setTimeout(() => { try { search.focus(); } catch (e) {} }, 30);
  m.$('#hp-clear').addEventListener('click', () => { sel = ''; picked.textContent = '未选择'; grid.querySelectorAll('.lm-hero').forEach(x => x.classList.remove('on')); });
  m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
  m.$('[data-act="ok"]').addEventListener('click', () => { m.close(); onPick(sel || null); });
  return m;
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.peak || (app.pageState.peak = {});
  if (ps.roomCode !== ctx.code) { ps.roomCode = ctx.code; ps.draft = {}; ps.focus = false; }
  const game = curGame(st);
  if (!game) { root.innerHTML = '<div class="card card-pad">暂无对局数据</div>'; return; }
  const pk = game.peak || {};
  const bp = game.bp || {};
  const rule = (bp.rule || st.rules || {});
  const active = !!pk.active;
  const slots = pk.slots || { blue: {}, red: {} };
  const mode = pk.mode || (rule.peakDuel ? 'auto' : 'manual');
  const bpIdle = (bp.phase || 'idle') === 'idle';
  const revealIndex = pk.revealIndex || 0;
  const order = (pk.revealOrder && pk.revealOrder.length ? pk.revealOrder : LANE_KEYS);
  const curLane = pk.currentLane || order[Math.min(revealIndex, order.length - 1)];
  const lastGame = (game.index === (st.bo || 1) - 1) || game.isTiebreaker;
  const team = { blue: teamOf(st, 'blue') || {}, red: teamOf(st, 'red') || {} };
  const allEntered = !!pk.allEntered;
  const allRevealed = !!pk.allRevealed;

  // local dup check
  function localDup(side, lane, heroId) {
    return LANE_KEYS.some(l => l !== lane && slots[side] && slots[side][l] && slots[side][l].heroId === heroId);
  }
  const draftOf = (side, lane) => {
    const k = side + ':' + lane;
    return ps.draft[k] || {};
  };

  function entryCell(side, lane) {
    const s = (slots[side] && slots[side][lane]) || {};
    const d = draftOf(side, lane);
    const heroId = d.heroId !== undefined ? d.heroId : (s.heroId || '');
    const videoUrl = d.videoUrl !== undefined ? d.videoUrl : (s.videoUrl || '');
    const h = heroId ? getHero(heroId) : null;
    const revealed = !!s.revealed;
    const locked = revealed || !active;
    const p = ((team[side].players || [])[laneIndex(lane)]) || null;
    return '<div class="peak-cell ' + side + (revealed ? ' revealed' : '') + '">' +
      '<div class="peak-hero-wrap">' +
      '<button type="button" class="peak-hero-btn' + (h ? ' has' : '') + '" data-pick="' + side + ':' + lane + '" ' + (locked ? 'disabled ' : '') + ' aria-label="为' + sideName(side) + ' ' + laneName(lane) + '选择英雄" title="' + (locked ? (revealed ? '已揭晓，不可修改' : '未启用巅峰对决') : '点击选择英雄') + '">' +
      (h ? heroImg(h, 'lg') + '<span class="ph-name">' + esc(h.name) + '</span>' : '<span class="hero-ph">?</span><span class="ph-name dim">未选择</span>') +
      '</button>' +
      '<span class="tiny muted">' + esc(p ? (p.name || p.id) : '—') + '</span>' +
      '</div>' +
      '<div class="peak-url">' +
      '<input class="input input-sm" type="url" placeholder="选手视频 URL（可留空）" value="' + esc(videoUrl) + '" data-peak-url="' + side + ':' + lane + '" data-fk="pkurl-' + side + '-' + lane + '" ' + (locked ? 'disabled ' : '') + ' aria-label="' + sideName(side) + ' ' + laneName(lane) + ' 选手视频 URL">' +
      '<button type="button" class="btn btn-xs btn-soft" data-save-url="' + side + ':' + lane + '" ' + (locked || !heroId ? 'disabled ' : '') + ' aria-label="保存视频 URL" title="保存视频 URL（POST /peak/entry）">' + icon('check', 12) + '保存</button>' +
      '</div>' +
      '</div>';
  }

  function slotView(side, lane) {
    const s = (slots[side] && slots[side][lane]) || {};
    const revealed = !!s.revealed;
    const isCur = active && !allRevealed && lane === curLane;
    const h = revealed && s.heroId ? getHero(s.heroId) : null;
    return '<div class="peak-slot ' + side + (revealed ? ' on' : '') + (isCur ? ' cur' : '') + '">' +
      (revealed && h ? heroImg(h, 'lg') + '<div class="ps-info"><b>' + esc(h.name) + '</b><small>' + esc(s.videoUrl ? '有选手视频' : '已揭晓') + '</small></div>' : '<span class="hero-ph">' + (isCur ? '…' : '?') + '</span><div class="ps-info"><b>' + (isCur ? '待揭晓' : (active ? '未揭晓' : '未启用')) + '</b><small>' + (isCur ? '当前分路' : '') + '</small></div>') +
      '</div>';
  }

  const rows = LANES.map(l => {
    const slotInfo = (side) => {
      const s = (slots[side] && slots[side][l.key]) || {};
      const entered = !!s.heroId;
      const canReveal = active && entered && !!((slots[side === 'blue' ? 'red' : 'blue'] || {})[l.key] || {}).heroId && !s.revealed && !allRevealed;
      return '<button type="button" class="btn btn-xs ' + (canReveal ? 'btn-primary' : '') + '" data-reveal-lane="' + l.key + '" ' + (canReveal && (laneUnrevealed(l.key)) ? '' : 'disabled ') + ' aria-label="揭晓' + l.name + '分路" title="揭晓该分路（需双方都已录入，POST /peak/reveal {lane}）">' + icon('eye', 12) + '揭晓</button>';
    };
    function laneUnrevealed(k) {
      const bs = (slots.blue || {})[k] || {}, rs = (slots.red || {})[k] || {};
      return !bs.revealed && !rs.revealed;
    }
    return '<div class="peak-row' + (active && !allRevealed && l.key === curLane ? ' cur' : '') + '">' +
      '<div class="peak-lane"><b>' + esc(l.name) + '</b><small>' + esc(l.en) + '</small></div>' +
      entryCell('blue', l.key) +
      '<div class="peak-mid"><div class="peak-slots">' + slotView('blue', l.key) + '<div class="peak-vs">VS</div>' + slotView('red', l.key) + '</div>' + slotBtn(l.key) + '</div>' +
      entryCell('red', l.key) +
      '</div>';
    function slotBtn(k) { return '<div class="peak-reveal-btn">' + slotInfo('blue') + '</div>'; }
  }).join('');

  const fullLineup = LANES.map(l => {
    const bs = (slots.blue || {})[l.key] || {}, rs = (slots.red || {})[l.key] || {};
    const bh = bs.revealed && bs.heroId ? getHero(bs.heroId) : null;
    const rh = rs.revealed && rs.heroId ? getHero(rs.heroId) : null;
    const bp0 = (team.blue.players || [])[laneIndex(l.key)] || {};
    const rp0 = (team.red.players || [])[laneIndex(l.key)] || {};
    return '<div class="peak-final-row"><div class="pfr-cell blue">' + (bh ? heroImg(bh) + '<div><b>' + esc(bh.name) + '</b><small>' + esc(bp0.name || bp0.id || '—') + '</small></div>' : '<span class="hero-ph">?</span><small class="dim">待揭晓</small>') + '</div>' +
      '<div class="pfr-lane">' + esc(l.name) + '</div>' +
      '<div class="pfr-cell red">' + (rh ? '<div><b>' + esc(rh.name) + '</b><small>' + esc(rp0.name || rp0.id || '—') + '</small></div>' + heroImg(rh) : '<small class="dim">待揭晓</small><span class="hero-ph">?</span>') + '</div></div>';
  }).join('');

  root.innerHTML =
    '<div class="page-head"><div><h1>巅峰对决</h1><p>第 ' + esc(game.number || ((st.currentGameIndex || 0) + 1)) + ' 局 · 双方盲选 5 路英雄（同方不可重复，双方可相同），逐路揭晓。</p></div>' +
    '<div class="row wrap" style="gap:8px">' +
    (active
      ? '<button class="btn btn-sm btn-danger-ghost" id="pk-disable" ' + (bpIdle ? '' : 'disabled ') + ' aria-label="取消本局巅峰对决" title="' + (bpIdle ? '取消本局巅峰对决（POST /bp/set-peak {active:false}）' : '需在 BP 未开始（idle）时才能取消') + '">' + icon('x', 13) + '取消本局巅峰对决</button>'
      : '<button class="btn btn-sm btn-primary" id="pk-enable" ' + (bpIdle ? '' : 'disabled ') + ' aria-label="将本局设为巅峰对决" title="' + (bpIdle ? '将本局设为巅峰对决（POST /bp/set-peak {active:true}）' : '需在 BP 未开始（idle）时才能设定') + '">' + icon('peak', 13) + '设为本局巅峰对决</button>') +
    '<button class="btn btn-sm" data-copy-peak aria-label="复制巅峰对决 OBS 链接">' + icon('copy', 13) + '复制画面链接</button>' +
    '<button class="btn btn-sm" data-show-peak ' + (active ? '' : 'disabled ') + ' aria-label="切换直播场景到巅峰对决">' + icon('tv', 13) + '切到巅峰画面</button>' +
    '</div></div>' +

    '<div class="grid g-bp"><div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('peak', 15) + '盲选录入 · 5 路对位</h3>' +
    '<div class="row wrap" style="gap:6px"><span class="tag ' + (active ? 'tag-accent' : 'tag-gray') + '">' + (active ? '已启用 · ' + (mode === 'auto' ? '最后一局自动' : '手动设定') : '未启用') + '</span><span class="tag ' + (allEntered ? 'tag-green' : 'tag-gray') + '">' + (allEntered ? '双方已录满' : '录入未完成') + '</span><span class="tag ' + (allRevealed ? 'tag-green' : 'tag-gray') + '">揭晓 ' + esc(revealIndex) + ' / 5</span></div></div>' +
    '<div class="card-pad">' +
    (!active ? '<div class="notice warn">本局尚未启用巅峰对决。' + (rule.peakDuel ? '规则为「最后一局自动」：' + (lastGame ? '本局为最后一局，可手动启用或等待自动激活。' : '当前还不是最后一局。') : '可在 BP 未开始时点击右上角「设为本局巅峰对决」。') + '</div>' : '') +
    rows + '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '揭晓进度与完整阵容</h3><span class="tiny muted">当前分路：' + esc((LANES.find(x => x.key === curLane) || {}).name || '—') + '</span></div><div class="card-pad">' +
    '<div class="peak-progress">' + order.map((k, i) => '<div class="pp-cell' + (i < revealIndex ? ' done' : '') + (i === revealIndex && !allRevealed ? ' cur' : '') + '"><b>' + esc(laneName(k)) + '</b><small>' + (i < revealIndex ? '已揭晓' : (i === revealIndex && !allRevealed ? '当前' : '待揭晓')) + '</small></div>').join('') + '</div>' +
    '<div class="peak-final">' + fullLineup + '</div>' +
    '</div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '揭晓控制</h3></div><div class="card-pad stack">' +
    '<div class="ctd-big" style="justify-content:flex-start">' + esc(revealIndex) + ' <small>/ 5 路已揭晓</small></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<button class="btn btn-primary" id="pk-reveal-next" ' + (active && allEntered && !allRevealed ? '' : 'disabled ') + ' aria-label="揭晓下一路" title="按顺序揭晓下一路（POST /peak/reveal-next）">' + icon('eye', 13) + '揭晓下一路' + (allRevealed ? '（已完成）' : '') + '</button>' +
    '<button class="btn" id="pk-reset-keep" ' + (active ? '' : 'disabled ') + ' aria-label="重置揭晓进度但保留录入" title="重置揭晓进度，保留盲选录入（POST /peak/reset {clearEntries:false}）">' + icon('refresh', 13) + '重置揭晓</button>' +
    '<button class="btn btn-danger-ghost" id="pk-reset-clear" ' + (active ? '' : 'disabled ') + ' aria-label="清空全部录入并重置" title="清空双方全部录入并重置（POST /peak/reset {clearEntries:true}）">' + icon('trash', 13) + '清空录入</button>' +
    '</div>' +
    '<div class="notice">' + (allRevealed ? '全部 5 路已揭晓，阵容源自动切换为「巅峰对决」并揭晓。可切到阵容页查看/继续。' : allEntered ? '双方均已录满，可逐路揭晓；每次揭晓需该路双方都已录入。' : '请先为双方 5 个分路各选择一个英雄（同方不可重复，双方可相同）。') + '</div>' +
    '<div class="tiny muted">选手视频 URL 为可选字段，留空则在 Overlay 中不播放选手视频（或由 Overlay 参数 video=0 关闭）。</div>' +
    '<div class="row wrap" style="gap:8px"><button class="btn btn-sm" data-go-bp aria-label="返回 BP 操作台">' + icon('bp', 13) + 'BP 操作台</button><button class="btn btn-sm" data-go-lineup aria-label="前往阵容页">' + icon('lineup', 13) + '阵容页</button></div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('clock', 15) + '分路揭晓顺序</h3></div><div class="card-pad stack">' +
    '<div class="pill-row">' + order.map((k, i) => '<span class="tag ' + (i < revealIndex ? 'tag-green' : (i === revealIndex && !allRevealed ? 'tag-accent' : 'tag-gray')) + '">' + (i + 1) + '. ' + esc(laneName(k)) + '</span>').join('') + '</div>' +
    '<div class="tiny muted">揭晓顺序：' + order.map(k => laneName(k)).join(' → ') + '（由服务端 revealOrder 决定；每揭晓一路，Overlay 会播放该路的揭晓动画）。</div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('bp', 15) + '规则提示</h3></div><div class="card-pad stack">' +
    '<div class="rule-line">' + esc(bp.ruleTitle || rule.ruleTitle || '巅峰对决') + '</div>' +
    '<div class="tiny muted">巅峰对决模式：双方盲选，不分先后手；同方英雄不可重复，双方可以选到相同英雄；按分路逐路揭晓，全部揭晓后生成对局阵容。BP 操作台的普通禁选流程会被跳过。</div>' +
    '</div></div>' +
    '</div></div>';

  // ---- events
  function cellKey(el, attr) { return el.getAttribute(attr); }
  function payloadFor(side, lane, heroId, videoUrl) {
    const players = team[side].players || [];
    const idx = laneIndex(lane);
    const pid = players[idx] ? players[idx].id : undefined;
    const body = { side, lane, heroId: heroId || null };
    if (pid) body.playerId = pid;
    body.videoUrl = videoUrl || '';
    return body;
  }
  async function submitEntry(side, lane, heroId, videoUrl) {
    const res = await ctx.act(() => POST(ctx.roomApi('/peak/entry'), payloadFor(side, lane, heroId, videoUrl)), { ok: '已保存 ' + sideName(side) + ' ' + laneName(lane), prefix: '保存巅峰对决录入失败' });
    if (res !== undefined) {
      delete ps.draft[side + ':' + lane];
      ps.draft = ps.draft || {};
      setTimeout(() => ctx.rerender(true), 300);
    }
  }
  root.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => {
    const [side, lane] = cellKey(b, 'data-pick').split(':');
    const s = (slots[side] || {})[lane] || {};
    const d = draftOf(side, lane);
    const cur = d.heroId !== undefined ? d.heroId : (s.heroId || '');
    openHeroPicker('选择英雄 · ' + sideName(side) + ' ' + laneName(lane), cur, async (heroId) => {
      if (!heroId) { ps.draft[side + ':' + lane] = { heroId: '', videoUrl: (root.querySelector('[data-peak-url="' + side + ':' + lane + '"]') || {}).value || '' }; ctx.rerender(true); return; }
      if (localDup(side, lane, heroId)) { toast('同方英雄不可重复：' + heroName(heroId) + ' 已被' + sideName(side) + '其他分路选择', 'warn', 2400); return; }
      const urlEl = root.querySelector('[data-peak-url="' + side + ':' + lane + '"]');
      await submitEntry(side, lane, heroId, urlEl ? urlEl.value : (s.videoUrl || ''));
    });
  }));
  root.querySelectorAll('[data-peak-url]').forEach(inp => {
    inp.addEventListener('input', () => {
      const k = inp.getAttribute('data-peak-url');
      const [side, lane] = k.split(':');
      const d = draftOf(side, lane);
      ps.draft[k] = { heroId: d.heroId !== undefined ? d.heroId : ((slots[side] || {})[lane] || {}).heroId || '', videoUrl: inp.value };
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const btn = root.querySelector('[data-save-url="' + inp.getAttribute('data-peak-url') + '"]'); if (btn && !btn.disabled) btn.click(); } });
  });
  root.querySelectorAll('[data-save-url]').forEach(b => b.addEventListener('click', () => {
    const [side, lane] = b.getAttribute('data-save-url').split(':');
    const s = (slots[side] || {})[lane] || {};
    const d = draftOf(side, lane);
    const heroId = d.heroId !== undefined ? d.heroId : (s.heroId || '');
    const inp = root.querySelector('[data-peak-url="' + side + ':' + lane + '"]');
    if (!heroId) { toast('请先选择英雄再保存视频 URL', 'warn', 1800); return; }
    submitEntry(side, lane, heroId, inp ? inp.value.trim() : '');
  }));
  root.querySelectorAll('[data-reveal-lane]').forEach(b => b.addEventListener('click', () => {
    const lane = b.getAttribute('data-reveal-lane');
    ctx.act(() => POST(ctx.roomApi('/peak/reveal'), { lane }), { ok: '已揭晓 ' + laneName(lane), prefix: '揭晓失败' });
  }));
  const en = root.querySelector('#pk-enable');
  if (en) en.addEventListener('click', () => ctx.act(() => POST(ctx.roomApi('/bp/set-peak'), { active: true }), { ok: '本局已设为巅峰对决', prefix: '设定失败' }));
  const dis = root.querySelector('#pk-disable');
  if (dis) dis.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '取消本局巅峰对决？', message: '取消后本局将恢复普通 BP 规则，已录入的盲选英雄会被清空（若后端如此实现）。', okText: '取消巅峰对决', danger: true }))) return;
    ctx.act(() => POST(ctx.roomApi('/bp/set-peak'), { active: false }), { ok: '已取消巅峰对决', prefix: '取消失败' });
  });
  const next = root.querySelector('#pk-reveal-next');
  if (next) next.addEventListener('click', () => ctx.act(() => POST(ctx.roomApi('/peak/reveal-next'), {}), { ok: '已揭晓下一路', prefix: '揭晓失败' }));
  const rk = root.querySelector('#pk-reset-keep');
  if (rk) rk.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '重置揭晓进度？', message: '将重新隐藏已揭晓的分路，但保留双方录入的英雄（clearEntries=false）。', okText: '重置揭晓' }))) return;
    ps.draft = {};
    ctx.act(() => POST(ctx.roomApi('/peak/reset'), { clearEntries: false }), { ok: '已重置揭晓进度', prefix: '重置失败' });
  });
  const rc = root.querySelector('#pk-reset-clear');
  if (rc) rc.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: '清空全部录入？', message: '将清空双方已录入的全部英雄与视频 URL，并重置揭晓进度。此操作不可撤销。', okText: '清空并存', danger: true }))) return;
    ps.draft = {};
    ctx.act(() => POST(ctx.roomApi('/peak/reset'), { clearEntries: true }), { ok: '已清空巅峰对决录入', prefix: '清空失败' });
  });
  const cp = root.querySelector('[data-copy-peak]');
  if (cp) cp.addEventListener('click', () => {
    const url = location.origin + '/overlay/peak?room=' + encodeURIComponent(st.code);
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('巅峰对决 OBS 链接已复制', 'success', 1800)).catch(() => toast('复制失败', 'error'));
  });
  const sp = root.querySelector('[data-show-peak]');
  if (sp) sp.addEventListener('click', () => ctx.switchScene('peak'));
  root.querySelector('[data-go-bp]').addEventListener('click', () => ctx.go('bp'));
  root.querySelector('[data-go-lineup]').addEventListener('click', () => ctx.go('lineup'));
}
function laneName(k) { const l = LANES.find(x => x.key === k); return l ? l.name : k; }
