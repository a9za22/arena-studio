// ARENA STUDIO — BP operation desk
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, fmtClock, fmtMs } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_KEYS, getHeroes, getHero, heroName, heroImg, searchHeroes, teamOf, playerById } from '../heroes.js';

const REASON_LABEL = {
  banned: '本局已禁用', picked: '本局已选用', global_self: '全局 BP · 己方已用',
  global_opp_banned: '全局 BP · 对方已用（不可用）', peak_active: '巅峰对决中'
};
const PHASE_LABEL = { idle: '未开始', banning: '禁用阶段', picking: '选用阶段', swapping: '交换英雄', done: '已完成' };

function curGame(st) { return (st.games || [])[Math.min(st.currentGameIndex || 0, Math.max(0, (st.games || []).length - 1))] || null; }
function sideName(side) { return side === 'blue' ? '蓝方' : '红方'; }
function actionLabel(a) { return a === 'ban' ? '禁用' : '选用'; }
function timerStateInfo(t, phase) {
  if (t && t.running) return { label: '计时中', cls: 'is-running' };
  if (t && t.expired) return { label: '已超时 · 请导播处理', cls: 'is-expired' };
  if (phase === 'idle' || phase === 'done' || phase === 'swapping') return { label: '未计时', cls: 'is-idle' };
  return { label: '已暂停', cls: 'is-paused' };
}

function computeUnavailable(bp, side, action, st) {
  const map = {};
  const lockedBans = [], lockedPicks = [];
  for (const sd of ['blue', 'red']) {
    (bp.bans && bp.bans[sd] || []).forEach(b => { if (b && b.locked && b.heroId) lockedBans.push(String(b.heroId)); });
    (bp.picks && bp.picks[sd] || []).forEach(p => { if (p && p.locked && p.heroId) lockedPicks.push(String(p.heroId)); });
  }
  const gu = bp.globalUsed || {};
  const myUsed = (gu[side] || []).map(String), oppUsed = (gu[side === 'blue' ? 'red' : 'blue'] || []).map(String);
  const pol = Object.assign({ banOpponentUsed: true, reuseSelfUsed: false, pickOpponentUsed: true }, bp.rule && bp.rule.globalBpPolicy || {});
  const globalBp = !!(bp.rule && bp.rule.globalBp);
  const all = getHeroes();
  for (const h of all) {
    const id = String(h.id);
    let r = null;
    if (lockedBans.includes(id)) r = 'banned';
    else if (lockedPicks.includes(id)) r = 'picked';
    else if (action === 'ban' && globalBp && pol.banOpponentUsed && oppUsed.includes(id)) r = 'global_opp_banned';
    else if (action === 'pick' && globalBp) {
      if (!pol.reuseSelfUsed && myUsed.includes(id)) r = 'global_self';
      else if (!pol.pickOpponentUsed && oppUsed.includes(id)) r = 'global_opp_banned';
    }
    if (r) map[id] = r;
  }
  return map;
}

function defaultAssignments(bp, side, st) {
  const team = teamOf(st, side) || {};
  const players = (team.players || []).slice().sort((a, b) => LANE_KEYS.indexOf(a.lane) - LANE_KEYS.indexOf(b.lane));
  const picks = (bp.picks && bp.picks[side] || []).slice().sort((a, b) => a.slot - b.slot);
  const map = {};
  players.forEach((p, i) => { map[p.id] = (picks[i] && picks[i].heroId) || null; });
  return map;
}
function currentSwapAssignments(bp, side, st, ps) {
  const base = defaultAssignments(bp, side, st);
  const saved = (bp.swap && bp.swap.assignments && bp.swap.assignments[side]) || null;
  const draft = ps.swap && ps.swap[side] || null;
  // prefer draft edits if they are still valid; else server assignments; else default
  return Object.assign({}, base, saved || {}, draft || {});
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.bp || (app.pageState.bp = {});
  if (ps.roomCode !== ctx.code) { ps.roomCode = ctx.code; ps.selected = null; ps.search = ''; ps.swap = {}; ps.draftSeconds = null; }
  const game = curGame(st);
  if (!game) { root.innerHTML = '<div class="card card-pad">暂无对局数据</div>'; return; }
  const bp = game.bp || {};
  const rule = bp.rule || {};
  const peak = game.peak || {};
  const phase = bp.phase || 'idle';
  const turn = bp.turn || null;
  const steps = bp.steps || [];
  const heroList = getHeroes();
  const blueTeam = teamOf(st, 'blue'), redTeam = teamOf(st, 'red');

  // keep selection in sync with server state
  if (phase === 'banning' || phase === 'picking') {
    if (ps.selected && ps.selectedStep !== bp.stepIndex) ps.selected = null;
    if (!ps.selected && bp.preselect && bp.preselect.stepIndex === bp.stepIndex && bp.preselect.heroId) { ps.selected = String(bp.preselect.heroId); ps.selectedStep = bp.stepIndex; }
  } else if (phase === 'idle' || phase === 'done') {
    ps.selected = null;
  }
  if (phase !== 'swapping') ps.swap = ps.swap && Object.keys(ps.swap).length ? ps.swap : ps.swap;
  // swap drafts reset when leaving swapping / when assignments come from server on first entry
  if (phase === 'swapping') { if (!ps.swap) ps.swap = {}; }
  else if (ps.swap && Object.keys(ps.swap).length) ps.swap = {};

  const currentTurn = (phase === 'banning' || phase === 'picking') && turn ? turn : null;
  const serverUnavail = bp.unavailable || {};
  const calcUnavail = currentTurn ? computeUnavailable(bp, turn.side, turn.action, st) : {};
  const liveReason = (heroId) => {
    if (!currentTurn) return null;
    return calcUnavail[String(heroId)] || null;
  };
  // after step changes clear selection
  const obs = { root, ctx, ps, st, bp, game };

  function paintHeroes() {
    const grid = root.querySelector('#bp-hero-grid');
    if (!grid) return;
    const q = (ps.search || '').trim();
    let list;
    if (q) list = searchHeroes(q).map(x => x.hero);
    else list = heroList;
    // selected first? keep catalog order to avoid jumping; mark selected
    const cnt = root.querySelector('#bp-hero-count'); if (cnt) cnt.textContent = list.length + ' / ' + heroList.length + ' 位英雄' + (q ? ' · 搜索“' + q + '”' : '');
    if (!list.length) {
      grid.innerHTML = '<div class="bp-empty-hero" style="grid-column:1/-1;padding:26px 10px;text-align:center;color:var(--ink-3)">没有匹配“' + esc(q) + '”的英雄，试试中文名 / 拼音 / 别名（如 “火舞”“huowu”）。</div>';
      return;
    }
    const preselectServer = bp.preselect && bp.preselect.heroId ? String(bp.preselect.heroId) : null;
    grid.innerHTML = list.map(h => {
      const hid = String(h.id);
      const reason = liveReason(hid);
      const sel = ps.selected && String(ps.selected) === hid;
      const prese = preselectServer === hid;
      const cls = 'hero-tile' + (sel ? ' selected' : '') + (prese && !sel ? ' preselected' : '') + (reason ? ' disabled' : '');
      return '<button type="button" role="option" id="bp-hero-opt-' + esc(hid) + '" aria-selected="' + (sel ? 'true' : 'false') + '" aria-disabled="' + (reason ? 'true' : 'false') + '" tabindex="-1" class="' + cls + '" data-hero="' + esc(hid) + '" ' + (reason ? 'data-reason="' + esc(reason) + '"' : '') +
        ' aria-label="' + esc(h.name + (reason ? '（' + (REASON_LABEL[reason] || reason) + '）' : '') + (sel ? '，已选中' : '')) + '" title="' + esc(h.name + (h.title ? ' · ' + h.title : '') + (reason ? ' · ' + (REASON_LABEL[reason] || reason) : '')) + '">' +
        heroImg(h) + '<span class="ht-name">' + esc(h.name) + '</span><span class="ht-lanes">' + esc((h.lanes || []).slice(0, 2).join(' / ') || h.pinyin || '') + '</span>' +
        (reason ? '<span class="ht-reason">' + esc(REASON_LABEL[reason] || reason) + '</span>' : '') + '</button>';
    }).join('');
    // Roving tabindex: only one stop in the listbox; arrows move among enabled tiles.
    const tiles = Array.from(grid.querySelectorAll('.hero-tile'));
    const enabled = tiles.filter(t => !t.classList.contains('disabled'));
    const current = tiles.find(t => t.classList.contains('selected')) || tiles.find(t => t.classList.contains('preselected')) || enabled[0] || tiles[0];
    if (current) current.tabIndex = 0;
    grid.setAttribute('aria-activedescendant', current ? current.id : '');
    tiles.forEach(t => t.addEventListener('click', () => onTileClick(t.dataset.hero)));
    grid.onkeydown = (ev) => {
      const cur = ev.target && ev.target.closest ? ev.target.closest('.hero-tile') : null;
      if (!cur) return;
      const keys = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
      if (keys.indexOf(ev.key) < 0) return;
      ev.preventDefault();
      const opts = Array.from(grid.querySelectorAll('.hero-tile:not(.disabled)'));
      let i = opts.indexOf(cur); if (i < 0) return;
      const cols = (getComputedStyle(grid).gridTemplateColumns || '').split(/\s+/).filter(Boolean).length || 1;
      if (ev.key === 'ArrowRight') i = Math.min(opts.length - 1, i + 1);
      else if (ev.key === 'ArrowLeft') i = Math.max(0, i - 1);
      else if (ev.key === 'ArrowDown') i = Math.min(opts.length - 1, i + cols);
      else if (ev.key === 'ArrowUp') i = Math.max(0, i - cols);
      else if (ev.key === 'Home') i = 0;
      else if (ev.key === 'End') i = opts.length - 1;
      const next = opts[i]; if (next) { tiles.forEach(t => { t.tabIndex = t === next ? 0 : -1; }); next.focus(); grid.setAttribute('aria-activedescendant', next.id); }
    };
    if (ps.focusHeroId) {
      const want = tiles.find(t => String(t.dataset.hero) === String(ps.focusHeroId));
      ps.focusHeroId = null;
      if (want) { tiles.forEach(t => { t.tabIndex = t === want ? 0 : -1; }); want.focus(); grid.setAttribute('aria-activedescendant', want.id); }
    }
  }

  async function onTileClick(heroId) {
    if (!heroId) return;
    const curBp = (curGame(ctx.state) || {}).bp || {};
    const ph = curBp.phase || 'idle';
    if (ph === 'banning' || ph === 'picking') {
      const reason = liveReason(heroId);
      if (reason) { toast(heroName(heroId) + ' 不可用：' + (REASON_LABEL[reason] || reason), 'warn', 2000); return; }
      if (ps.selected === String(heroId) && curBp.preselect && String(curBp.preselect.heroId) === String(heroId)) return;
      ps.selected = String(heroId); ps.selectedStep = curBp.stepIndex; ps.focusHeroId = String(heroId); paintHeroes();
      const res = await ctx.act(() => POST(ctx.roomApi('/bp/preselect'), { heroId: String(heroId) }), {});
      if (res === undefined) { if (ps.selected === String(heroId)) ps.selected = null; paintHeroes(); }
    } else if (ph === 'swapping') {
      toast('交换阶段：请在下方「交换英雄」面板为每位选手分配英雄', 'info', 2400);
    } else if (ph === 'idle') {
      ps.selected = String(heroId); paintHeroes();
      toast('已选择 ' + heroName(heroId) + '，开始 BP 后可预选 / 锁定', 'info', 1800);
    }
  }

  async function preselectBtn() {
    const curBp = (curGame(ctx.state) || {}).bp || {};
    const ph = curBp.phase || 'idle';
    if (ph !== 'banning' && ph !== 'picking') { toast('当前不在禁用 / 选用阶段', 'warn', 1800); return; }
    if (!ps.selected) { toast('请先在右侧英雄网格中点击一位英雄', 'warn', 2000); return; }
    const res = await ctx.act(() => POST(ctx.roomApi('/bp/preselect'), { heroId: String(ps.selected) }), { ok: '已预选 ' + heroName(ps.selected) });
    if (res === undefined) { ps.selected = null; paintHeroes(); }
  }
  async function lockBtn() {
    const curBp = (curGame(ctx.state) || {}).bp || {};
    const ph = curBp.phase || 'idle';
    if (ph !== 'banning' && ph !== 'picking') { toast('当前不在禁用 / 选用阶段', 'warn', 1800); return; }
    const sid = ps.selected ? String(ps.selected) : null;
    const serverPre = curBp.preselect && curBp.preselect.stepIndex === curBp.stepIndex ? String(curBp.preselect.heroId) : null;
    if (!sid && !serverPre) { toast('请先点击英雄完成预选，再点「锁定」', 'warn', 2200); return; }
    if (sid && serverPre !== sid) {
      const ok = await ctx.act(() => POST(ctx.roomApi('/bp/preselect'), { heroId: sid }), {});
      if (ok === undefined) return;
    }
    const res = await ctx.act(() => POST(ctx.roomApi('/bp/lock'), {}), {});
    if (res !== undefined) {
      const lockedHero = sid || serverPre;
      toast((curBp.turn ? sideName(curBp.turn.side) + ' ' + actionLabel(curBp.turn.action) : '锁定') + '：' + heroName(lockedHero), 'success', 1800);
      ps.selected = null; ps.selectedStep = null;
    }
  }
  async function emptyBan() {
    const curBp = (curGame(ctx.state) || {}).bp || {};
    if (!curBp.turn || curBp.turn.action !== 'ban') { toast('当前不是禁用回合，不能空 Ban', 'warn', 1800); return; }
    await ctx.act(() => POST(ctx.roomApi('/bp/empty-ban'), {}), { ok: '已空 Ban（不消耗英雄）' });
  }
  async function undo() { await ctx.act(() => POST(ctx.roomApi('/bp/undo'), {}), { ok: '已撤回上一步' }); }
  async function redo() { await ctx.act(() => POST(ctx.roomApi('/bp/redo'), {}), { ok: '已重做' }); }
  async function mirror() {
    const curBp = (curGame(ctx.state) || {}).bp || {};
    await ctx.act(() => POST(ctx.roomApi('/bp/mirror'), { mirrored: !curBp.mirrored }), { ok: !curBp.mirrored ? '画面已左右对调' : '已恢复默认左右' });
  }
  async function resetBp() {
    await ctx.act(() => POST(ctx.roomApi('/bp/reset'), {}), { confirm: { title: '重置本局 BP', message: '将清空本局全部禁用 / 选用 / 交换与预选并回到未开始状态，确定继续吗？', okText: '确认重置', danger: true }, ok: '本局 BP 已重置' });
  }
  async function startBp() {
    await ctx.act(() => POST(ctx.roomApi('/bp/start'), {}), { ok: 'BP 已开始', prefix: '开始 BP 失败' });
  }
  async function setPeak(active) {
    await ctx.act(() => POST(ctx.roomApi('/bp/set-peak'), { active: !!active }), { ok: active ? '本局已设为巅峰对决' : '已取消本局巅峰对决', prefix: '设置巅峰对决失败' });
  }
  async function bpClock(action) {
    const body = { action };
    if (action === 'set' || action === 'start') {
      const inp = root.querySelector('#bp-clock-sec');
      const sec = inp ? Number(inp.value) : NaN;
      if (action === 'set') { if (!Number.isFinite(sec) || sec < 0 || sec > 600) { toast('请输入 0–600 之间的秒数', 'warn', 1800); return; } body.seconds = sec; }
      else if (Number.isFinite(sec) && sec > 0) body.seconds = sec;
    }
    await ctx.act(() => POST(ctx.roomApi('/bp/clock'), body), { prefix: '计时器操作失败' });
  }
  async function confirmSwap(side) {
    const curBp = (curGame(ctx.state) || {}).bp || {};
    if (curBp.phase !== 'swapping') { toast('当前不在交换阶段', 'warn'); return; }
    const assigns = currentSwapAssignments(curBp, side, ctx.state, ps);
    const team = teamOf(ctx.state, side) || {};
    const players = (team.players || []).slice().sort((a, b) => LANE_KEYS.indexOf(a.lane) - LANE_KEYS.indexOf(b.lane));
    const picks = (curBp.picks && curBp.picks[side] || []).slice().sort((a, b) => a.slot - b.slot).map(p => p.heroId).filter(Boolean);
    const keys = players.map(p => p.id);
    const vals = keys.map(k => assigns[k]).filter(Boolean);
    const vset = new Set(vals), pset = new Set(picks);
    if (vals.length !== keys.length || vset.size !== keys.length || vset.size !== pset.size || [...pset].some(h => !vset.has(h))) {
      toast('分配必须是 5 位选手与 5 个已选英雄的一一对应，请检查是否有重复或空缺', 'error', 3600); return;
    }
    const clean = {}; keys.forEach(k => { clean[k] = assigns[k]; });
    const r1 = await ctx.act(() => POST(ctx.roomApi('/bp/swap'), { side, assignments: clean }), {});
    if (r1 === undefined) return;
    const r2 = await ctx.act(() => POST(ctx.roomApi('/bp/swap/confirm'), { side }), { ok: sideName(side) + '交换已确认' });
    if (r2 !== undefined) { if (ps.swap) delete ps.swap[side]; }
  }
  async function completeSwap() {
    await ctx.act(() => POST(ctx.roomApi('/bp/swap/complete'), {}), { confirm: { title: '完成交换并揭晓', message: '将按当前分配（未分配的使用默认对位）完成双方交换并一次性揭晓阵容，确定继续吗？', okText: '完成并揭晓' }, ok: '交换完成，阵容已揭晓' });
  }

  // ============ render ============
  const timer = bp.timer || {};
  const timerInfo = timerStateInfo(timer, phase);
  const secInputVal = ps.draftSeconds !== null && ps.draftSeconds !== undefined ? ps.draftSeconds : (timer.totalSec !== undefined ? timer.totalSec : (rule.bpSeconds === undefined ? 30 : rule.bpSeconds));
  const timerTotal = Math.max(1, Number(timer.totalSec) || Number(rule.bpSeconds) || 30);
  const timerRunning = !!timer.running;
  const ruleLines = bp.ruleLines || [];
  const ruleTitle = bp.ruleTitle || (st.bo ? 'BO' + st.bo : '');

  // turn card
  let turnHtml = '';
  if (currentTurn) {
    const ts = currentTurn;
    turnHtml = '<div class="bp-turn-card ' + ts.side + '">' +
      '<div class="bt-side"><span class="bt-badge">' + esc((ts.side === 'blue' ? (blueTeam && blueTeam.shortName) : (redTeam && redTeam.shortName)) || (ts.side === 'blue' ? '蓝' : '红')) + '</span><div><b>' + sideName(ts.side) + ' · ' + actionLabel(ts.action) + '</b><small>' + esc(steps[ts.index] ? steps[ts.index].label : '') + ' · 第 ' + esc(ts.round) + ' 轮</small></div></div>' +
      '<div class="bt-main"><div class="bt-step">第 ' + esc(ts.slot) + ' 个' + (ts.action === 'ban' ? '禁用位' : '选人位') + ' <small>' + (bp.mirrored ? '画面已左右对调' : '') + '</small></div>' +
      '<div class="bp-ring" data-t="bp-ring" style="--p:1"><div class="bp-ring-in"><span class="bp-timer-sm" data-t="bp-timer">' + esc(fmtClock(timer.expired ? 0 : (timer.running && timer.deadlineAt ? Math.ceil(Math.max(0, timer.deadlineAt - ctx.now()) / 1000) : Math.ceil((Number(timer.remainMs) || 0) / 1000)))) + '</span><small>SECONDS</small></div></div><div class="bp-timer-state ' + timerInfo.cls + '" data-bp-timer-state>' + esc(timerInfo.label) + '</div></div></div>';
  } else if (phase === 'swapping') {
    turnHtml = '<div class="bp-turn-card swapping"><div class="bt-main" style="width:100%;justify-content:space-between"><div><b style="font-size:16px">交换英雄阶段</b><div class="tiny muted" style="margin-top:3px">双方各自为 5 位选手分配本局选用的 5 个英雄，双方确认后阵容将一次性揭晓。</div></div><span class="tag tag-warn tag-lg">SWAPPING</span></div></div>';
  } else if (phase === 'done') {
    turnHtml = '<div class="bp-turn-card done"><div class="bt-main" style="width:100%;justify-content:space-between"><div><b style="font-size:16px">BP 已完成 · 阵容已揭晓</b><div class="tiny muted" style="margin-top:3px">' + esc(doneText(st)) + '</div></div><span class="tag tag-green tag-lg">DONE</span></div></div>';
  } else {
    turnHtml = '<div class="bp-turn-card idle"><div class="bt-main" style="width:100%;justify-content:space-between"><div><b style="font-size:16px">BP 尚未开始</b><div class="tiny muted" style="margin-top:3px">' + (peak.active ? '本局为巅峰对决，常规 BP 不可用，请到「巅峰对决」页盲选并逐路揭晓。' : esc('BO' + (st.bo || 1) + ' · ' + (Number(rule.banCount) || 0) + ' 禁 · ' + (rule.globalBp ? '全局 BP' : '非全局 BP') + ' · 每步 ' + (rule.bpSeconds === undefined ? 30 : rule.bpSeconds) + ' 秒' + (bp.mirrored ? ' · 画面左右对调' : ''))) + '</div></div>' +
      (peak.active ? '<button class="btn btn-primary" data-go-peak>' + icon('peak', 14) + '前往巅峰对决</button>' : '<button class="btn btn-primary btn-lg" data-bp-start>' + icon('play', 14) + '开始 BP</button>') + '</div></div>';
  }

  // action bar
  let actionsHtml = '';
  if (currentTurn) {
    const selHero = ps.selected ? getHero(ps.selected) : null;
    actionsHtml = '<div class="bp-selected" id="bp-selected">' +
      (selHero ? '<span class="sel-label">当前选择</span>' + heroImg(selHero) + '<b>' + esc(selHero.name) + '</b><span class="tag tag-accent">' + (bp.preselect && String(bp.preselect.heroId) === String(selHero.id) ? '已预选（服务端）' : '待预选') + '</span>' +
        '<span class="tiny muted">点击「锁定」确认，或按 Enter</span>' : '<span class="sel-label">当前选择</span><span class="muted">尚未选择英雄 —— 在下方网格点击英雄即可预选，或用方向键选择后按 Enter</span>') +
      '</div>' +
      '<div class="action-bar" role="group" aria-label="BP 操作">' +
      '<button class="btn btn-soft" data-bp-preselect aria-label="预选当前英雄" title="预选当前英雄">' + icon('eye', 14) + '预选</button>' +
      '<button class="btn btn-gold" data-bp-lock aria-label="锁定当前英雄" title="锁定当前英雄（Enter）">' + icon('check', 14) + '锁定' + icon('clock', 12) + '</button>' +
      '<button class="btn" data-bp-empty ' + (currentTurn.action === 'ban' ? '' : 'disabled ') + 'aria-label="空 Ban" title="空 Ban（Space，仅禁用回合可用）">空 Ban</button>' +
      '<button class="btn" data-bp-undo ' + (bp.canUndo === false || !bp.undoCount ? 'disabled ' : '') + 'aria-label="撤回" title="撤回（Z）">' + icon('undo', 14) + '撤回' + (bp.undoCount ? ' <span class="dim tiny">' + bp.undoCount + '</span>' : '') + '</button>' +
      '<button class="btn" data-bp-redo ' + (bp.canRedo === false || !bp.redoCount ? 'disabled ' : '') + 'aria-label="重做" title="重做（Y）">' + icon('redo', 14) + '重做' + (bp.redoCount ? ' <span class="dim tiny">' + bp.redoCount + '</span>' : '') + '</button>' +
      '<button class="btn' + (bp.mirrored ? ' is-active' : '') + '" data-bp-mirror aria-label="左右对调" title="画面左右对调显示（不改变逻辑蓝红）">' + icon('swap', 14) + '左右对调</button>' +
      '<button class="btn btn-ghost btn-danger-ghost" data-bp-reset aria-label="重置本局 BP" title="重置本局 BP（需确认）">' + icon('refresh', 14) + '重置本局</button>' +
      '</div>';
  } else if (phase === 'swapping') {
    actionsHtml = '<div class="action-bar"><button class="btn btn-gold" data-bp-complete aria-label="直接完成交换" title="跳过自定义，双方按默认或已有分配确认并揭晓">' + icon('check', 14) + '跳过并完成交换</button>' +
      '<button class="btn" data-bp-undo ' + (bp.canUndo === false ? 'disabled ' : '') + 'aria-label="撤回">' + icon('undo', 14) + '撤回</button>' +
      '<button class="btn btn-ghost btn-danger-ghost" data-bp-reset aria-label="重置本局 BP" title="重置本局 BP（需确认）">' + icon('refresh', 14) + '重置本局</button></div>';
  } else if (phase === 'done') {
    actionsHtml = '<div class="action-bar">' +
      '<button class="btn btn-primary" data-go-lineup aria-label="查看阵容页" title="前往阵容页">' + icon('lineup', 14) + '查看阵容</button>' +
      '<button class="btn" data-bp-undo ' + (bp.canUndo === false ? 'disabled ' : '') + 'aria-label="撤回上一步" title="撤回（Z）">' + icon('undo', 14) + '撤回</button>' +
      '<button class="btn" data-bp-redo ' + (bp.canRedo === false ? 'disabled ' : '') + 'aria-label="重做" title="重做（Y）">' + icon('redo', 14) + '重做</button>' +
      '<button class="btn' + (bp.mirrored ? ' is-active' : '') + '" data-bp-mirror>' + icon('swap', 14) + '左右对调</button>' +
      '<button class="btn btn-ghost btn-danger-ghost" data-bp-reset aria-label="重置本局 BP" title="重置本局 BP（需确认）">' + icon('refresh', 14) + '重置本局</button></div>';
  } else {
    actionsHtml = '<div class="action-bar">' +
      '<button class="btn btn-primary btn-lg" data-bp-start ' + (peak.active ? 'disabled ' : '') + ' aria-label="开始 BP" title="开始 BP（发 /bp/start）">' + icon('play', 14) + '开始 BP</button>' +
      '<button class="btn" data-bp-setpeak="true" aria-label="设为本局巅峰对决" title="设本局为巅峰对决（仅 BP 未开始时）">' + icon('peak', 14) + '设为本局巅峰对决</button>' +
      (peak.active ? '<button class="btn" data-bp-setpeak="false" aria-label="取消本局巅峰对决" title="取消手动设置的巅峰对决">取消巅峰对决</button>' : '') +
      '<button class="btn" data-bp-mirror aria-label="左右对调" title="画面左右对调">' + icon('swap', 14) + '左右对调</button>' +
      '<button class="btn btn-ghost btn-danger-ghost" data-bp-reset aria-label="重置本局 BP" title="重置本局 BP">' + icon('refresh', 14) + '重置本局</button></div>';
  }

  // swap panel
  let swapHtml = '';
  if (phase === 'swapping') {
    const swap = bp.swap || {};
    const sidePanel = (side, team) => {
      const players = ((team && team.players) || []).slice().sort((a, b) => LANE_KEYS.indexOf(a.lane) - LANE_KEYS.indexOf(b.lane));
      const picks = ((bp.picks && bp.picks[side]) || []).slice().sort((a, b) => a.slot - b.slot);
      const assigns = currentSwapAssignments(bp, side, st, ps);
      const confirmed = side === 'blue' ? !!swap.blueConfirmed : !!swap.redConfirmed;
      const rows = LANES.map((l, i) => {
        const p = players[i] || { id: 'p' + i, name: '选手' + (i + 1), lane: l.key };
        const cur = assigns[p.id];
        return '<div class="swap-row"><span class="swap-lane">' + esc(l.name) + '</span><span class="swap-player">' + esc(p.name || p.id) + '</span>' +
          '<select class="input input-sm" data-swap-side="' + side + '" data-swap-player="' + esc(p.id) + '" aria-label="' + sideName(side) + ' ' + esc(p.name) + ' 英雄分配" title="为该选手分配英雄" ' + (confirmed ? 'disabled ' : '') + '>' +
          picks.map(pk => {
            const h = getHero(pk.heroId);
            return '<option value="' + esc(pk.heroId) + '"' + (String(cur) === String(pk.heroId) ? ' selected' : '') + '>' + esc(h ? h.name : (pk.heroId || '—')) + ' · ' + (pk.slot) + '楼</option>';
          }).join('') + '</select></div>';
      }).join('');
      return '<div class="swap-side ' + side + '"><div class="swap-side-h"><span class="te-badge" style="background:' + (side === 'blue' ? 'var(--blue)' : 'var(--red)') + '">' + esc((team && team.shortName) || (side === 'blue' ? '蓝' : '红')) + '</span><b>' + sideName(side) + '分配</b>' + (confirmed ? '<span class="tag tag-green">已确认</span>' : '<span class="tag tag-warn">待确认</span>') + '</div>' + rows +
        '<div class="swap-actions">' + (confirmed ? '<span class="tiny muted">已确认，等待对方确认；如需修改可先撤回</span>' : '<button class="btn btn-sm ' + (side === 'blue' ? 'btn-blue' : 'btn-red') + '" data-swap-confirm="' + side + '" aria-label="确认' + sideName(side) + '交换">' + icon('check', 12) + '确认交换</button>') + '</div></div>';
    };
    swapHtml = '<div class="card swap-panel"><div class="card-head"><h3>' + icon('swap', 15) + '交换英雄 · 5 路双射分配</h3><span class="tiny muted">双方确认后一次性揭晓；观众端不会看到交换过程</span></div><div class="card-pad"><div class="swap-grid">' + sidePanel('blue', blueTeam) + sidePanel('red', redTeam) + '</div></div></div>';
  }

  // left cards: preview
  const previewSrc = '/overlay/bp?room=' + encodeURIComponent(st.code);

  // flow
  const flowHtml = steps.map((s, i) => {
    const isDone = phase === 'done' || phase === 'swapping' || i < bp.stepIndex;
    const isCur = !isDone && i === bp.stepIndex && (phase === 'banning' || phase === 'picking');
    let heroId = null, empty = false;
    if (s.action === 'ban') {
      const slot = (bp.bans && bp.bans[s.side] || []).find(b => b && b.slot === s.slot);
      if (slot) { heroId = slot.heroId; empty = slot.empty; }
    } else {
      const pk = (bp.picks && bp.picks[s.side] || []).find(p => p && p.slot === s.slot);
      if (pk) heroId = pk.heroId;
    }
    const h = heroId ? getHero(heroId) : null;
    const cls = 'flow-step' + (isDone ? ' done' : '') + (isCur ? ' current' : '') + ' ' + s.side + (s.action === 'ban' ? ' ban' : ' pick');
    return '<div class="' + cls + '" title="' + esc((s.label || '') + (h ? ' · ' + h.name : (empty ? ' · 空 Ban' : ''))) + '" aria-label="' + esc(s.label || '') + '">' +
      '<div class="fs-top"><span class="side">' + (s.side === 'blue' ? '蓝' : '红') + '</span><span class="num">' + (s.action === 'ban' ? 'BAN' + s.slot : s.slot + '楼') + '</span></div>' +
      '<div class="fs-hero">' + (h ? heroImg(h) : empty ? '<span class="fs-empty">空</span>' : '<span class="fs-empty">' + (isCur ? '…' : '·') + '</span>') + '</div>' +
      '<div class="fs-name">' + esc(h ? h.name : '') + '</div></div>';
  }).join('');

  // used chips
  function usedChips(side) {
    const gu = (bp.globalUsed && bp.globalUsed[side]) || [];
    const ownPicks = ((bp.picks && bp.picks[side]) || []).filter(p => p && p.locked && p.heroId).map(p => p.heroId);
    const ids = [...new Set([...gu.map(String), ...ownPicks.map(String)])];
    return ids.length ? ids.map(id => { const h = getHero(id); return '<span class="used-chip" title="' + esc(h ? h.name : id) + '">' + (h ? heroImg(h) : '') + '<span>' + esc(h ? h.name : id) + '</span></span>'; }).join('') : '<span class="tiny muted">暂无</span>';
  }
  const usedHtml = (rule.globalBp ? '<div class="used-block"><div class="used-title"><span class="tag tag-blue">蓝方</span> ' + esc((blueTeam && blueTeam.name) || '蓝方') + ' · 全局 BP 已用</div><div class="used-chips">' + usedChips('blue') + '</div></div>' +
    '<div class="used-block"><div class="used-title"><span class="tag tag-red">红方</span> ' + esc((redTeam && redTeam.name) || '红方') + ' · 全局 BP 已用</div><div class="used-chips">' + usedChips('red') + '</div></div>'
    : '<div class="tiny muted">本局为非全局 BP，每局英雄独立，不继承此前小局已用英雄。</div>');

  root.innerHTML =
    '<div class="page-head"><div><h1>BP 操作台</h1><p>第 ' + esc(game.number || ((st.currentGameIndex || 0) + 1)) + ' 局 / BO' + esc(st.bo || 1) + ' · ' + (rule.globalBp ? '全局 BP' : '非全局 BP') + ' · 每方 ' + esc(Number(rule.banCount) || 0) + ' 禁用位' + (peak.active ? ' · <b style="color:var(--warn)">本局巅峰对决</b>' : '') + '</p></div>' +
    '<div class="row" style="gap:8px"><span class="tag ' + (phase === 'idle' ? 'tag-gray' : phase === 'done' ? 'tag-green' : 'tag-warn') + ' tag-lg">' + esc(PHASE_LABEL[phase] || phase) + '</span>' +
    '<button class="btn btn-sm" data-go-lineup aria-label="前往阵容页" title="阵容页">' + icon('lineup', 13) + '阵容</button>' +
    '<button class="btn btn-sm" data-copy-bp aria-label="复制 BP 画面 OBS 链接" title="复制 BP Overlay OBS 链接">' + icon('copy', 13) + '复制 BP 画面链接</button></div></div>' +

    '<div class="grid g-bp">' +
    // ---- left
    '<div class="stack">' +
    '<div class="card bp-preview-card" id="bp-preview-card"><div class="card-head"><h3>' + icon('tv', 15) + 'BP 画面预览 <span class="tiny muted" style="font-weight:400">/overlay/bp</span></h3><div class="row" style="gap:6px;align-items:center"><span class="bp-preview-live"><i></i>LIVE</span><button type="button" class="btn btn-xs" id="bp-preview-zoom" aria-label="放大或还原 BP 画面预览" aria-pressed="false">放大预览</button></div></div>' +
    '<div class="card-pad"><div class="bp-preview-meta"><span>直播端预览 · 1920×1080 · 16:9</span><span class="bp-preview-url">OBS 浏览器源：' + esc('/overlay/bp?room=' + st.code) + '</span></div>' +
    '<div class="bp-preview-wrap" id="bp-preview"><iframe src="' + esc(previewSrc) + '" title="BP 画面实时预览" tabindex="-1" aria-hidden="true"></iframe></div></div></div>' +

    (ruleLines.length || ruleTitle ? '<div class="card"><div class="card-pad bp-rulebar"><b>' + esc(ruleTitle || 'BP 规则') + '</b>' + ruleLines.map(l => '<span>' + esc(l) + '</span>').join('') + '</div></div>' : '') +

    '<div class="card"><div class="card-head"><h3>' + icon('records', 15) + '本局流程 <span class="tiny muted" style="font-weight:400">' + esc(steps.length) + ' 步 · 第 ' + esc(Math.min((bp.stepIndex || 0) + (phase === 'done' || phase === 'swapping' ? 0 : (phase === 'idle' ? 0 : 1)), steps.length || 1)) + ' / ' + esc(steps.length) + ' 步</span></h3>' +
    '<span class="tiny muted">' + (phase === 'swapping' ? '交换阶段' : phase === 'done' ? '已完成全部步骤' : phase === 'idle' ? '等待开始' : '当前步骤高亮') + '</span></div>' +
    '<div class="card-pad"><div class="bp-flow" id="bp-flow">' + (flowHtml || '<div class="tiny muted">尚未生成步骤</div>') + '</div>' +
    '<div class="tiny muted" style="margin-top:8px">快捷操作：可按流程逐个执行；禁用回合可点「空 Ban」跳过该禁用位而不消耗英雄。</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('shield', 15) + '全局 BP · 已用英雄</h3>' + (rule.globalBp ? '<span class="tag tag-accent">GLOBAL BP</span>' : '<span class="tag tag-gray">关闭</span>') + '</div><div class="card-pad"><div class="used-grid">' + usedHtml + '</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('clock', 15) + 'BP 倒计时</h3><span class="tiny muted">bp.timer</span></div><div class="card-pad">' +
    '<div class="row wrap" style="gap:14px;align-items:flex-end">' +
    '<div class="bp-timer-box ' + timerInfo.cls + '"><span data-t="bp-timer">' + esc(fmtClock(timer.expired ? 0 : (timer.running && timer.deadlineAt ? Math.ceil(Math.max(0, timer.deadlineAt - ctx.now()) / 1000) : Math.ceil((Number(timer.remainMs) || 0) / 1000)))) + '</span><small>' + esc(timerInfo.label) + ' / 总 ' + timerTotal + ' 秒</small></div>' +
    '<div class="field" style="width:120px"><label class="field-label" for="bp-clock-sec">设置秒数</label><input class="input input-sm" type="number" id="bp-clock-sec" min="0" max="600" value="' + esc(secInputVal) + '" data-fk="bp-clock-sec" aria-label="BP 计时秒数"></div>' +
    '<div class="row wrap" style="gap:6px"><button class="btn btn-sm btn-primary" data-bp-clock="start" ' + (phase === 'idle' || phase === 'done' ? 'disabled ' : '') + 'aria-label="开始当前步计时" title="按设置秒数重新开始当前步计时">开始</button>' +
    '<button class="btn btn-sm" data-bp-clock="pause" ' + (timerRunning ? '' : 'disabled ') + 'aria-label="暂停 BP 计时">暂停</button>' +
    '<button class="btn btn-sm" data-bp-clock="resume" ' + (!timerRunning && !timer.expired && phase !== 'idle' && phase !== 'done' ? '' : 'disabled ') + 'aria-label="继续 BP 计时">继续</button>' +
    '<button class="btn btn-sm" data-bp-clock="reset" aria-label="重置 BP 计时">归零</button>' +
    '<button class="btn btn-sm" data-bp-clock="set" aria-label="保存计时秒数">设置</button></div></div>' +
    '<div class="tiny muted" style="margin-top:8px">锁定 / 空 Ban 后服务端会自动把当前步计时重置为满秒并开始下一步；到期后不会自动锁定，状态显示「已超时 · 请导播处理」，由导播手动锁定或空 Ban。</div></div></div>' +
    '</div>' +

    // ---- right
    '<div class="stack">' +
    '<div class="card bp-desk"><div class="card-pad">' +
    '<div class="row wrap" style="gap:10px;margin-bottom:10px"><div class="seg" role="group" aria-label="当前回合方"><span class="seg-item ' + (currentTurn && currentTurn.side === 'blue' ? 'on blue' : '') + '">蓝方</span><span class="seg-item ' + (currentTurn && currentTurn.side === 'red' ? 'on red' : '') + '">红方</span></div>' +
    '<span class="tiny muted" style="flex:1">第 ' + esc(game.number || ((st.currentGameIndex || 0) + 1)) + ' 局 · ' + esc(bp.mirrored ? '画面左右已对调' : '默认左右') + ' · 快捷键 Enter 锁定 / Space 空 Ban / Z 撤回 / Y 重做</span></div>' +
    turnHtml +
    '<div class="hero-search" style="margin-top:12px"><span class="hs-ico">' + icon('search', 15) + '</span><input class="input" id="bp-search" type="search" placeholder="搜索英雄：中文名 / 全拼 / 首字母 / 别名（如 少司缘、shaosiyuan、ssy）" autocomplete="off" value="' + esc(ps.search || '') + '" data-fk="bp-search" aria-label="搜索英雄"><kbd class="kbd">/</kbd><button type="button" class="btn btn-xs btn-ghost" id="bp-search-clear" aria-label="清空搜索" title="清空搜索 (Esc)">清空</button></div>' +
    actionsHtml +
    '<div class="row" style="margin:10px 0 8px;justify-content:space-between"><span class="tiny muted" id="bp-hero-count">' + esc(heroList.length + ' / ' + heroList.length + ' 位英雄') + '</span><span class="tiny muted">点击英雄 = 预选；点「锁定」确认；方向键移动、Enter 选择；置灰表示不可用</span></div>' +
    '<div class="hero-grid" id="bp-hero-grid" role="listbox" aria-label="英雄列表"></div>' +
    '</div></div>' +
    swapHtml +
    '<div class="card"><div class="card-pad rule-summary" style="margin:0"><b>' + esc(ruleTitle || ('BO' + (st.bo || 1))) + '</b><span>' + esc((ruleLines[0] || '') + (ruleLines[1] ? ' ' + ruleLines[1] : '')) + '</span></div></div>' +
    '</div></div>';

  // ---- scale preview
  const wrap = root.querySelector('#bp-preview');
  if (wrap) {
    const scalePreview = () => {
      const iframe = wrap.querySelector('iframe'); if (!iframe) return;
      const w = wrap.clientWidth || 800;
      const s = w / 1920;
      iframe.style.transform = 'scale(' + s + ')';
      wrap.style.height = Math.round(s * 1080) + 'px';
    };
    scalePreview(); requestAnimationFrame(scalePreview); setTimeout(scalePreview, 120);
    if (window.ResizeObserver) { if (ps.ro) try { ps.ro.disconnect(); } catch (e) {} ps.ro = new ResizeObserver(scalePreview); ps.ro.observe(wrap); }
  }
  // ---- heroes grid
  paintHeroes();
  ps._paintHeroes = paintHeroes;
  ps._lock = lockBtn; ps._preselect = preselectBtn; ps._emptyBan = emptyBan; ps._undo = undo; ps._redo = redo;

  // ---- bindings
  const search = root.querySelector('#bp-search');
  if (search) {
    search.addEventListener('input', () => { ps.search = search.value || ''; paintHeroes(); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const first = root.querySelector('#bp-hero-grid .hero-tile:not(.disabled)'); if (first) { onTileClick(first.dataset.hero); } }
      if (e.key === 'Escape') { e.preventDefault(); if (search.value) { search.value = ''; ps.search = ''; paintHeroes(); } else { search.blur(); } }
    });
  }
  const clr = root.querySelector('#bp-search-clear');
  if (clr) clr.addEventListener('click', () => { ps.search = ''; if (search) { search.value = ''; search.focus(); } paintHeroes(); });

  const on = (sel, fn) => { const el = root.querySelector(sel); if (el) el.addEventListener('click', fn); };
  on('[data-bp-start]', startBp);
  on('[data-bp-preselect]', preselectBtn);
  on('[data-bp-lock]', lockBtn);
  on('[data-bp-empty]', emptyBan);
  root.querySelectorAll('[data-bp-undo]').forEach(b => b.addEventListener('click', undo));
  root.querySelectorAll('[data-bp-redo]').forEach(b => b.addEventListener('click', redo));
  root.querySelectorAll('[data-bp-mirror]').forEach(b => b.addEventListener('click', mirror));
  root.querySelectorAll('[data-bp-reset]').forEach(b => b.addEventListener('click', resetBp));
  on('[data-bp-complete]', completeSwap);
  root.querySelectorAll('[data-bp-setpeak]').forEach(b => b.addEventListener('click', () => setPeak(b.dataset.bpSetpeak === 'true')));
  root.querySelectorAll('[data-bp-clock]').forEach(b => b.addEventListener('click', () => bpClock(b.dataset.bpClock)));
  const cs = root.querySelector('#bp-clock-sec');
  if (cs) cs.addEventListener('input', () => { ps.draftSeconds = cs.value; });
  on('[data-go-lineup]', () => ctx.go('lineup'));
  root.querySelectorAll('[data-go-peak]').forEach(b => b.addEventListener('click', () => ctx.go('peak')));
  on('[data-copy-bp]', () => {
    const url = location.origin + '/overlay/bp?room=' + encodeURIComponent(st.code);
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('BP 画面 OBS 链接已复制', 'success', 1800)).catch(() => toast('复制失败', 'error'));
  });
  const zoomBtn = root.querySelector('#bp-preview-zoom');
  const previewCard = root.querySelector('#bp-preview-card');
  if (zoomBtn && previewCard) zoomBtn.addEventListener('click', () => { const on = previewCard.classList.toggle('is-zoomed'); zoomBtn.textContent = on ? '还原预览' : '放大预览'; zoomBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  // swap selects
  root.querySelectorAll('[data-swap-side]').forEach(sel => {
    sel.addEventListener('change', () => {
      const side = sel.dataset.swapSide, pid = sel.dataset.swapPlayer;
      if (!ps.swap) ps.swap = {};
      if (!ps.swap[side]) ps.swap[side] = currentSwapAssignments((curGame(ctx.state) || {}).bp || {}, side, ctx.state, { swap: {} });
      ps.swap[side][pid] = sel.value;
    });
  });
  root.querySelectorAll('[data-swap-confirm]').forEach(b => b.addEventListener('click', () => confirmSwap(b.dataset.swapConfirm)));
}

function doneText(st) {
  const g = curGame(st);
  const lu = g && g.lineup;
  if (!lu) return '可前往阵容页查看或控制揭晓状态';
  return (lu.source === 'peak' ? '巅峰对决阵容' : 'BP 阵容') + (lu.revealed ? ' · 已揭晓' : ' · 尚未揭晓');
}

export function onKey(e, ctx) {
  const app = ctx.app;
  const ps = app.pageState.bp; if (!ps) return;
  const t = e.target;
  const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  if (e.key === 'Escape') {
    const zcard = document.querySelector('#bp-preview-card.is-zoomed');
    if (zcard) { e.preventDefault(); zcard.classList.remove('is-zoomed'); const zb = zcard.querySelector('#bp-preview-zoom'); if (zb) { zb.textContent = '放大预览'; zb.setAttribute('aria-pressed', 'false'); zb.focus(); } return; }
    if (typing) return;
    const cur = app.store && app.store.state ? curGame(app.store.state) : null;
    const bp = cur && cur.bp || {};
    if ((bp.phase === 'banning' || bp.phase === 'picking') && (ps.selected || bp.preselect)) {
      e.preventDefault();
      ps.selected = null; ps.selectedStep = null;
      DEL(ctx.roomApi('/bp/preselect')).catch(() => {});
      if (ps._paintHeroes) ps._paintHeroes();
    }
    return;
  }
  if (typing) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); const s = document.querySelector('#bp-search'); if (s) { s.focus(); s.select(); } return; }
  const onControl = t && t.closest && t.closest('button, a, [role="button"], [role="option"], [role="switch"], select');
  if (e.key === 'Enter') { if (onControl) return; e.preventDefault(); if (ps._lock) ps._lock(); return; }
  if (e.key === ' ' || e.code === 'Space') { if (onControl) return; e.preventDefault(); if (ps._emptyBan) ps._emptyBan(); return; }
  if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); if (ps._undo) ps._undo(); return; }
  if (e.key === 'y' || e.key === 'Y') { e.preventDefault(); if (ps._redo) ps._redo(); return; }
}
