// ARENA STUDIO — BP 操作台（固定预览控制台右侧面板）
// 与 BP 画面（bp-stage-render.js）共享房间 BP 状态：预选会即时显示在左侧预览的选人位上。
import { esc } from './util.js';
import { icon } from './icons.js';
import { LANES, getHeroes, getHero, heroName, loadCatalog } from './heroes.js';

const UNAVAIL_LABEL = { banned: '已禁用', picked: '已选用', global_self: '本方已用', global_opp_banned: '对手禁用', global_opp_used: '对手已用', global_banned: '全局禁用' };
const PHASE_LABEL = { idle: '未开始', banning: '禁用中', picking: '选用中', swapping: '交换英雄', done: '已完成' };
function sideLabel(s) { return s === 'blue' ? '蓝方' : '红方'; }
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function fmtRemain(ms) { const sec = Math.max(0, Math.ceil(Number(ms || 0) / 1000)); return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60); }
function currentBp(st) {
  const game = st.games[Math.min(st.currentGameIndex || 0, st.games.length - 1)] || {};
  return { game, bp: game.bp || {} };
}

function sideCard(st, bp, side, turnSide) {
  const team = (st.teams && st.teams[side]) || {};
  const picks = (bp.picks && bp.picks[side]) || [];
  const players = team.players || [];
  const rows = LANES.map((lane, i) => {
    const p = players.find(x => x.lane === lane.key) || players[i] || {};
    const pick = picks[i] || {};
    const h = pick.heroId ? getHero(pick.heroId) : null;
    return '<div class="bo-player' + (h ? ' has-hero' : '') + '">' +
      '<span class="bo-lane">' + esc(lane.short || lane.name) + '</span>' +
      '<span class="bo-pname">' + esc(p.name || ('选手' + (i + 1))) + '</span>' +
      '<span class="bo-pick">' + (h ? '<img src="' + esc(h.images.avatar) + '" alt=""><b>' + esc(h.name) + '</b>' : '<i>待选</i>') + '</span>' +
    '</div>';
  }).join('');
  return '<div class="bo-team is-' + side + (turnSide === side ? ' is-turn' : '') + '">' +
    '<div class="bo-team-head"><span class="bo-team-tag">' + sideLabel(side) + '</span><b>' + esc(team.name || sideLabel(side)) + '</b></div>' +
    '<div class="bo-players">' + rows + '</div></div>';
}

function bansStrip(bp, side) {
  const bans = (bp.bans && bp.bans[side]) || [];
  const cells = bans.map((b) => {
    const h = b && b.heroId ? getHero(b.heroId) : null;
    const title = h ? h.name : (b && b.empty ? '空 Ban' : '未禁用');
    return '<span class="bo-ban' + (h ? ' is-filled' : '') + (b && b.empty ? ' is-empty' : '') + '" title="' + esc(title) + '">' + (h ? esc(h.name.slice(0, 3)) : (b && b.empty ? '空' : '·')) + '</span>';
  }).join('');
  return '<div class="bo-bans is-' + side + '"><span class="bo-bans-tag">' + sideLabel(side) + '禁用</span>' + cells + '</div>';
}

export function bpOpsHtml(ctx, st, ps) {
  const { game, bp } = currentBp(st);
  if (!ps.bpSearch) ps.bpSearch = '';
  if (!ps.bpCat) ps.bpCat = '全部';
  const phase = bp.phase || 'idle';
  const gameNo = game.number || ((st.currentGameIndex || 0) + 1);
  const turn = bp.turn || null;
  const pres = (bp.preselect && bp.preselect.heroId && bp.preselect.stepIndex === bp.stepIndex) ? bp.preselect : null;
  const timer = bp.timer || {};
  const remain = (timer.running && timer.deadlineAt) ? Math.max(0, timer.deadlineAt - ctx.now()) : Math.max(0, Number(timer.remainMs) || 0);
  const hasTime = !!(timer.running || timer.expired || Number.isFinite(Number(timer.remainMs)));
  const timerLabel = timer.running ? '计时中' : (timer.expired ? '已超时' : (hasTime ? '已暂停' : '未开始'));
  const shownRemain = timer.running ? remain : Math.max(0, Number(timer.remainMs) || 0);

  let html = '<div class="bo-head"><div class="bo-head-main"><span class="bo-eyebrow">BP 操作台</span>' +
    '<h2>第 ' + esc(gameNo) + ' 局 <span class="bo-phase is-' + esc(phase) + '">' + esc(PHASE_LABEL[phase] || phase) + '</span></h2></div>' +
    '<div class="bo-head-act">' +
      '<button type="button" class="d-btn" id="stg-bp-undo" title="撤销上一步 (Z)"' + (bp.canUndo ? '' : ' disabled') + '>' + icon('undo', 13) + '撤销</button>' +
      '<button type="button" class="d-btn" id="stg-bp-redo" title="重做 (Y)"' + (bp.canRedo ? '' : ' disabled') + '>' + icon('redo', 13) + '重做</button>' +
      '<button type="button" class="d-btn bo-danger" id="stg-bp-reset" title="重置本局 BP"' + (phase === 'idle' ? ' disabled' : '') + '>' + icon('refresh', 13) + '重置</button>' +
    '</div></div>';

  let main = '';
  if (phase === 'idle') {
    main += '<div class="bo-callout bo-idle"><b>等待开始</b><p>本局 BP 尚未开始。启动后蓝红双方按规则轮流禁用与选用英雄。</p>' +
      '<button type="button" class="d-btn is-primary bo-big-btn" id="stg-bp-start">' + icon('play', 14) + '开始 BP</button></div>';
  } else if (phase === 'swapping') {
    const sw = bp.swap || {};
    main += '<div class="bo-callout bo-swap"><b>禁用与选用已完成</b><p>请确认双方选手与英雄的对应关系；如需调整可在 BP 详细页修改。</p>' +
      '<div class="bo-swap-grid">' +
        '<div class="bo-swap-side is-blue"><span>蓝方</span><b>' + (sw.blueConfirmed ? '已确认' : '待确认') + '</b><button type="button" class="d-btn" id="stg-bp-swap-blue"' + (sw.blueConfirmed ? ' disabled' : '') + '>确认蓝方交换</button></div>' +
        '<div class="bo-swap-side is-red"><span>红方</span><b>' + (sw.redConfirmed ? '已确认' : '待确认') + '</b><button type="button" class="d-btn" id="stg-bp-swap-red"' + (sw.redConfirmed ? ' disabled' : '') + '>确认红方交换</button></div>' +
      '</div>' +
      '<div class="bo-pickacts"><button type="button" class="d-btn" id="stg-bp-more">前往详细交换</button><button type="button" class="d-btn is-primary" id="stg-bp-swap-done">完成交换并揭晓阵容</button></div></div>';
  } else if (phase === 'done') {
    main += '<div class="bo-callout bo-done"><b>本局 BP 已完成</b><p>阵容已揭晓，可前往「BP 详细页」或「对局计分」继续。</p>' +
      '<div class="bo-pickacts"><button type="button" class="d-btn" id="stg-bp-more">前往 BP 详细页</button></div></div>';
  } else {
    const side = turn ? turn.side : '';
    const actionName = turn && turn.action === 'ban' ? '禁用英雄' : '选用英雄';
    main += '<div class="bo-turn is-' + esc(side) + '">' +
      '<div class="bo-turn-side"><span>' + sideLabel(side) + '</span><small>' + actionName + '</small></div>' +
      '<div class="bo-turn-meta"><b>' + (turn && turn.action === 'ban' ? '禁用' : '选用') + ' · 第 ' + esc(turn ? (turn.round || 1) : 1) + ' 轮 · 第 ' + esc(turn ? turn.slot : 1) + ' 位</b><small>已执行 ' + Math.min(bp.stepIndex || 0, bp.totalSteps || 0) + ' / ' + (bp.totalSteps || 0) + ' 步</small></div>' +
      '<div class="bo-turn-timer' + (timer.expired ? ' is-expired' : '') + '"><span class="bo-timer-top">' + icon('clock', 13) + '剩余</span><b>' + (hasTime ? fmtRemain(shownRemain) : '--:--') + '</b><small>' + timerLabel + '</small></div>' +
    '</div>';
    main += '<div class="bo-teams">' + sideCard(st, bp, 'blue', side) + sideCard(st, bp, 'red', side) + '</div>';
    main += '<div class="bo-bans-row">' + bansStrip(bp, 'blue') + bansStrip(bp, 'red') + '</div>';
    if (bp.mirrored) main += '<div class="bo-mirror-note">镜像模式已开启：蓝红选人顺序镜像显示。</div>';

    const heroes = getHeroes();
    if (!heroes.length) {
      loadCatalog().then(() => ctx.rerender()).catch(() => {});
      main += '<div class="bo-loading">英雄目录加载中…</div>';
    } else {
      const cats = ['全部'];
      for (const h of heroes) for (const c of (h.classes || [])) if (cats.indexOf(c) < 0) cats.push(c);
      if (cats.indexOf(ps.bpCat) < 0) ps.bpCat = '全部';
      const un = (bp.unavailable && typeof bp.unavailable === 'object') ? bp.unavailable : {};
      const tiles = heroes.map(h => {
        const reason = un[h.id];
        const pre = !!(pres && pres.heroId === h.id);
        const kw = [h.name, h.pinyin, h.initials].concat(h.aliases || []).join(' ').toLowerCase();
        const cls = (h.classes || []).join(',');
        const badge = pre ? '<span class="bo-hero-badge">预选</span>' : (reason ? '<span class="bo-hero-off">' + esc(UNAVAIL_LABEL[reason] || '不可选') + '</span>' : '');
        return '<button type="button" class="bo-hero' + (reason ? ' is-off' : '') + (pre ? ' is-pre' : '') + '" data-bo-hero="' + esc(h.id) + '" data-kw="' + esc(kw) + '" data-classes="' + esc(cls) + '"' + (reason ? ' disabled' : '') + ' aria-label="' + esc(h.name + (reason ? '（' + (UNAVAIL_LABEL[reason] || '不可选') + '）' : '') + ' · ' + ((h.lanes || []).join('/') || '英雄')) + '" title="' + esc(h.name + (reason ? ' · ' + (UNAVAIL_LABEL[reason] || '不可选') : '')) + '">' +
          '<span class="bo-hero-img"><img loading="lazy" src="' + esc(h.images.avatar) + '" alt=""><i>' + esc(h.name.slice(0, 1)) + '</i></span>' +
          '<b>' + esc(h.name) + '</b>' + badge + '</button>';
      }).join('');
      main += '<div class="bo-tools"><span class="bo-search-ico">' + icon('search', 14) + '</span>' +
        '<input type="text" class="d-inp bo-search" id="stg-bp-search" placeholder="搜索英雄 / 拼音首字母" value="' + esc(ps.bpSearch) + '" autocomplete="off" spellcheck="false">' +
        '<button type="button" class="d-btn bo-search-clear" id="stg-bp-search-clear" title="清空搜索">清空</button><span class="bo-count" id="stg-bo-count"></span></div>';
      main += '<div class="bo-cats">' + cats.map(c => '<button type="button" class="bo-cat' + (ps.bpCat === c ? ' is-on' : '') + '" data-bo-cat="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>';
      main += '<div class="bo-flow-hint">操作：点击英雄预选，再点下方「锁定」确认；再次点击已预选英雄也可直接锁定。</div>';
      main += '<div class="bo-grid-wrap"><div class="bo-grid">' + tiles + '</div><div class="bo-empty" id="stg-bo-empty" hidden>没有匹配的英雄，试试其他关键词或分类。</div></div>';
      const presHero = pres ? getHero(pres.heroId) : null;
      main += '<div class="bo-pickbar"><div class="bo-pickinfo">' + (presHero ? '已预选 <b>' + esc(presHero.name) + '</b> · 再次点击或按锁定确认' : '点击英雄预选，再次点击已预选英雄即可锁定') + '</div>' +
        '<div class="bo-pickacts">' +
          (turn && turn.action === 'ban' ? '<button type="button" class="d-btn" id="stg-bp-empty-ban">空 Ban</button>' : '') +
          (presHero ? '<button type="button" class="d-btn" id="stg-bp-clear-pres">取消预选</button>' : '') +
          '<button type="button" class="d-btn is-primary" id="stg-bp-lock"' + (presHero ? '' : ' disabled') + '>' + icon('check', 13) + '锁定' + (presHero ? ' · ' + esc(presHero.name) : '') + '</button>' +
        '</div></div>';
    }
  }
  return '<aside class="stg-ops" aria-label="BP 操作台">' + html + '<div class="bo-scroll">' + main + '</div></aside>';
}

export function bindBpOps(root, ctx, st, ps) {
  const box = root.querySelector('.stg-ops'); if (!box) return;
  const { bp } = currentBp(st);
  const phase = bp.phase || 'idle';
  const pres = (bp.preselect && bp.preselect.heroId && bp.preselect.stepIndex === bp.stepIndex) ? bp.preselect : null;
  const q = (sel) => box.querySelector(sel);
  const post = (path, body, opts) => ctx.act(() => ctx.api.POST(ctx.roomApi('/bp/' + path), body || {}), Object.assign({ prefix: 'BP 操作失败' }, opts || {}));
  const on = (sel, ev, fn) => { const el = q(sel); if (el) el.addEventListener(ev, fn); };
  on('#stg-bp-start', 'click', () => post('start', {}, { ok: 'BP 已开始' }));
  on('#stg-bp-undo', 'click', () => post('undo', {}, { ok: '已撤销上一步' }));
  on('#stg-bp-redo', 'click', () => post('redo', {}, { ok: '已重做' }));
  on('#stg-bp-reset', 'click', () => ctx.act(() => ctx.api.POST(ctx.roomApi('/bp/reset'), {}), { confirm: { title: '重置本局 BP', message: '将清空本局全部禁用与选用，并回到未开始状态。', okText: '重置', danger: true }, ok: '已重置本局 BP', prefix: '重置失败' }));
  on('#stg-bp-empty-ban', 'click', () => post('empty-ban', {}, { ok: '已执行空 Ban' }));
  on('#stg-bp-clear-pres', 'click', () => ctx.act(() => ctx.api.DEL(ctx.roomApi('/bp/preselect')), { ok: '已取消预选', prefix: '取消预选失败' }));
  const presHero = pres ? getHero(pres.heroId) : null;
  on('#stg-bp-lock', 'click', () => { if (!presHero) return; post('lock', { heroId: pres.heroId }, { ok: '已锁定：' + presHero.name }); });
  on('#stg-bp-swap-blue', 'click', () => post('swap/confirm', { side: 'blue' }, { ok: '蓝方交换已确认' }));
  on('#stg-bp-swap-red', 'click', () => post('swap/confirm', { side: 'red' }, { ok: '红方交换已确认' }));
  on('#stg-bp-swap-done', 'click', () => post('swap/complete', {}, { ok: '交换完成，阵容已揭晓' }));
  on('#stg-bp-more', 'click', () => ctx.go('bp'));

  const tiles = Array.prototype.slice.call(box.querySelectorAll('.bo-hero'));
  const emptyEl = q('#stg-bo-empty');
  const countEl = q('#stg-bo-count');
  const applyFilter = () => {
    const qv = String(ps.bpSearch || '').trim().toLowerCase();
    let shown = 0;
    for (const t of tiles) {
      const okQ = !qv || String(t.dataset.kw || '').indexOf(qv) >= 0;
      const okC = ps.bpCat === '全部' || String(t.dataset.classes || '').split(',').indexOf(ps.bpCat) >= 0;
      const show = okQ && okC;
      t.hidden = !show;
      if (show) shown++;
    }
    if (emptyEl) emptyEl.hidden = shown > 0;
    if (countEl) countEl.textContent = shown + ' / ' + tiles.length;
    applyFilter.shown = shown;
  };
  applyFilter();

  const searchEl = q('#stg-bp-search');
  const pickOrLock = (heroId) => {
    if (!heroId) return;
    if (pres && pres.heroId === heroId) { post('lock', { heroId }, { ok: '已锁定：' + heroName(heroId) }); return; }
    post('preselect', { heroId }, { prefix: '预选失败' });
  };
  if (searchEl) {
    searchEl.addEventListener('input', () => { ps.bpSearch = searchEl.value; applyFilter(); });
    searchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { const first = tiles.find(t => !t.hidden && !t.disabled); if (first) pickOrLock(first.dataset.boHero); }
      else if (e.key === 'Escape') { searchEl.value = ''; ps.bpSearch = ''; applyFilter(); }
    });
  }
  on('#stg-bp-search-clear', 'click', () => { if (searchEl) { searchEl.value = ''; ps.bpSearch = ''; applyFilter(); searchEl.focus(); } });
  box.querySelectorAll('[data-bo-cat]').forEach(b => b.addEventListener('click', () => {
    ps.bpCat = b.dataset.boCat || '全部';
    box.querySelectorAll('[data-bo-cat]').forEach(x => x.classList.toggle('is-on', x.dataset.boCat === ps.bpCat));
    applyFilter();
  }));
  tiles.forEach(t => {
    t.addEventListener('click', () => pickOrLock(t.dataset.boHero));
  });
}
