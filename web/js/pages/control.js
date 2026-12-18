// ARENA STUDIO — 固定预览控制台（v1.11.1）
// 布局：左侧场景栏 + 中央 16:9 预览 + 预览条 + 底部控制坞 + 右侧场景属性栏。
import { POST, PATCH } from '../api.js';
import { esc, fmtClock } from '../util.js';
import { icon } from '../icons.js';
import { teamOf, getHeroes, getHero, loadCatalog, LANES } from '../heroes.js';
import { openEditRoomModal } from '../room-style.js';
import { bpOpsHtml, bindBpOps } from '../bp-ops.js';
import { laneSvg } from '../scene-stage-render.js';

const SCENE_SHORT = { blank: '空白', beside: '赛间', starting: '首发', bp: 'BP', peak: '巅峰对决', lineup: '阵容', scoreboard: '计分板', postgame: '赛后数据', mvp: 'MVP', match: '比分', event: '赛事信息' };
const PAGE_DESC = {
  control: '固定预览导播台', settings: '房间 / 队伍 / 主题与规则', bp: '禁选与选用操作', lineup: '5v5 对位与揭晓', score: '计分板 / 时间 / 数据横幅', postgame: '赛后三页 / MVP 发布',
  peak: '巅峰对决逐路揭晓', music: '背景音乐与音效', records: '赛程 / 历史记录', capture: '窗口采集与监看'
};
const SPELLS = [
  { key: 'shanxian', name: '闪现', short: '闪' }, { key: 'chuji', name: '惩击', short: '惩' }, { key: 'zhiliaoshu', name: '治疗术', short: '疗' },
  { key: 'zhongjie', name: '终结', short: '终' }, { key: 'kuangbao', name: '狂暴', short: '暴' }, { key: 'jipao', name: '疾跑', short: '疾' },
  { key: 'ganrao', name: '干扰', short: '扰' }, { key: 'yunxuan', name: '晕眩', short: '晕' }, { key: 'jinghua', name: '净化', short: '净' },
  { key: 'ruohua', name: '弱化', short: '弱' }, { key: 'chuansong', name: '传送', short: '传' }, { key: 'wuxingqianshan', name: '雾行千山', short: '雾' }
];
const SPELL_BY_KEY = Object.fromEntries(SPELLS.map(s => [s.key, s]));
const PG_LABELS = { players: '英雄数据', resources: '资源数据', matchup: '战队数据' };
const PG_LANES = [['top', '对抗路'], ['jungle', '打野'], ['mid', '中路'], ['adc', '发育路'], ['support', '游走']];

function sceneIcon(k) { return ({ blank: 'eye', beside: 'clock', starting: 'shield', bp: 'bp', peak: 'peak', lineup: 'lineup', scoreboard: 'score', postgame: 'postgame', mvp: 'postgame', match: 'records', event: 'tv' }[k] || 'tv'); }
function sceneName(k) { const s = (window.__ARENA_SCENES__ || []).find(x => x.key === k); return s ? s.name : ({ blank: '空白', beside: '赛间', starting: '首发', bp: 'BP', peak: '巅峰对决', lineup: '阵容', scoreboard: '计分板', postgame: '赛后数据', mvp: 'MVP', match: '系列赛比分', event: '赛事信息' }[k] || k); }
function sceneDesc(k) { const s = (window.__ARENA_SCENES__ || []).find(x => x.key === k); return s ? (s.desc || '') : ''; }
function connLabel(s) { return ({ ws: '已连接', sse: 'SSE 回退', connecting: '连接中', reconnecting: '重连中', offline: '离线', idle: '未连接' }[s] || '未连接'); }
function connFull(s) { return ({ ws: 'WebSocket 已连接', sse: 'SSE 回退模式', connecting: '连接中…', reconnecting: '重连中…', offline: '离线', idle: '未连接' }[s] || '未连接'); }
function playerName(st, pid) {
  for (const side of ['blue', 'red']) { const t = teamOf(st, side); if (!t) continue; const p = (t.players || []).find(x => String(x.id) === String(pid)); if (p) return p.name || p.id; }
  return String(pid);
}
function copyText(text, okMsg, ctx) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(() => ctx.toast(okMsg || '已复制', 'success', 1500)).catch(() => ctx.toast('复制失败', 'error', 1600)); return; } } catch (e) {}
  ctx.toast('复制失败', 'error', 1600);
}
function badge(team, side, cls) {
  const ch = ((team && (team.shortName || team.name)) || (side === 'blue' ? '蓝方' : '红方')).slice(0, 2);
  return '<span class="stg-badge ' + (side === 'blue' ? 'blue ' : 'red ') + (cls || '') + '"><em>' + esc(ch) + '</em></span>';
}
function playerAtLane(team, lane, idx) {
  const list = (team && team.players) || [];
  return list.find(p => p.lane === lane) || list[idx] || null;
}
function spellName(key) { return (SPELL_BY_KEY[key] && SPELL_BY_KEY[key].name) || '闪现'; }
function spellShort(key) { return (SPELL_BY_KEY[key] && SPELL_BY_KEY[key].short) || '闪'; }
function defaultSpells() {
  const o = {};
  for (const side of ['blue', 'red']) for (const l of LANES) o[side + '.' + l.key] = l.key === 'jungle' ? 'chuji' : 'shanxian';
  return o;
}
function loadPrefs(ps) {
  if (!ps.spells) { ps.spells = defaultSpells(); try { const saved = JSON.parse(localStorage.getItem('arena.director.spells') || 'null'); if (saved && typeof saved === 'object') for (const k of Object.keys(ps.spells)) if (typeof saved[k] === 'string') ps.spells[k] = saved[k]; } catch (e) {} }
  if (ps.besideAuto === undefined || ps.besideNames === undefined || ps.besideDesc === undefined) {
    const def = { auto: false, names: false, desc: false };
    try { Object.assign(def, JSON.parse(localStorage.getItem('arena.director.besidePrefs') || '{}') || {}); } catch (e) {}
    ps.besideAuto = !!def.auto; ps.besideNames = !!def.names; ps.besideDesc = !!def.desc;
  }
  if (!ps.dock) { try { ps.dock = Object.assign({ float: false, board: false, replay: false, autoPlay: false }, JSON.parse(localStorage.getItem('arena.director.dockPrefs') || '{}') || {}); } catch (e) { ps.dock = { float: false, board: false, replay: false, autoPlay: false }; } }
  if (!ps.mvpAnim) ps.mvpAnim = '';
  if (ps.pgAuto === undefined) ps.pgAuto = false;
  if (ps.bpSearch === undefined) ps.bpSearch = '';
}
function savePref(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }
function spellParam(ps) {
  const parts = [];
  for (const side of ['blue', 'red']) for (const l of LANES) parts.push(side + '.' + l.key + ':' + (ps.spells[side + '.' + l.key] || (l.key === 'jungle' ? 'chuji' : 'shanxian')));
  return parts.join(',');
}
function cdRemainSec(cd, now) {
  if (!cd) return 0;
  const ms = cd.running && cd.deadlineAt ? Math.max(0, cd.deadlineAt - now) : Math.max(0, Number(cd.remainMs) || (Number(cd.totalSec) || 0) * 1000);
  const sec = Math.ceil(ms / 1000);
  if (cd.mode === 'countup') return Math.max(0, (Number(cd.totalSec) || 0) - sec);
  return sec;
}
function sceneViewUrl(code, scene, ps) {
  if (scene === 'bp') return '/overlay/bp?room=' + encodeURIComponent(code);
  return '/overlay/scene?room=' + encodeURIComponent(code) + '&modern=1&spells=' + encodeURIComponent(spellParam(ps));
}
function applyViewMode(root, ps, code) {
  const ifr = ps.iframe; if (!ifr) return;
  const director = root.querySelector('.director');
  const scene = director ? director.dataset.scene : '';
  const src = sceneViewUrl(code, scene, ps);
  if (ifr.getAttribute('src') !== src) ifr.setAttribute('src', src);
  root.querySelectorAll('[data-dir-view]').forEach(b => { const on = b.dataset.dirView === ps.viewMode; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
  const osd = root.querySelector('.osd-live'); if (osd) osd.innerHTML = '<i></i>' + (ps.viewMode === 'live' ? '直播输出' : '实时预览');
  const scr = root.querySelector('.screen'); if (scr) scr.dataset.mode = ps.viewMode;
  root.querySelectorAll('.stg-dot-float').forEach(d => { d.classList.toggle('is-on', !!ps.dock.float); d.setAttribute('aria-checked', ps.dock.float ? 'true' : 'false'); });
}
function applyFit(root, ps) {
  const director = root.querySelector('.director'); if (!director) return;
  const vw = window.innerWidth || 1920, vh = window.innerHeight || 1080;
  const body = root.querySelector('.stg-body');
  const rect = (body || director).getBoundingClientRect();
  const top = Math.max(0, rect.top + (window.scrollY || 0));
  const avail = Math.max(560, Math.floor(vh - top - 14));
  director.style.setProperty('--stage-h', avail + 'px');
  const ifr = ps.iframe;
  const scr = root.querySelector('#c-preview'); if (!scr) return;
  const sw = Math.max(240, scr.clientWidth || 800);
  if (ifr) { ifr.style.width = '1920px'; ifr.style.height = '1080px'; ifr.style.transformOrigin = '0 0'; ifr.style.transform = 'scale(' + (sw / 1920) + ')'; }
  const activeTile = root.querySelector('.stg-rail .tile.is-on'); const ink = root.querySelector('.stg-rail .rail-ink');
  if (activeTile && ink) { ink.style.height = activeTile.offsetHeight + 'px'; ink.style.transform = 'translateY(' + activeTile.offsetTop + 'px)'; ink.style.opacity = '1'; }
}

function mvpPanel(ctx, st, game, mvp, ps) {
  const blue = teamOf(st, 'blue'), red = teamOf(st, 'red');
  const effId = mvp.playerId || ((blue && blue.players && blue.players[0]) || {}).id || null;
  const hero = mvp.heroId ? getHero(mvp.heroId) : null;
  const heroes = getHeroes();
  const stats = mvp.stats || {};
  function teamBlock(side, team) {
    const rows = LANES.map((l, i) => {
      const p = playerAtLane(team, l.key, i); if (!p) return '';
      const sel = effId === p.id;
      return '<button class="mp-player' + (sel ? ' is-sel' : '') + '" type="button" data-mvp-player="' + esc(p.id) + '" title="设为 MVP：' + esc(p.name || p.id) + '"><span class="mp-pl-ico">' + laneSvg(l.key) + '</span><span class="mp-pl-name">' + esc(p.name || p.id) + '</span></button>';
    }).join('');
    return '<div class="mp-team ' + side + '"><div class="mp-team-head">' + badge(team, side, 'sm') + '<b>' + esc((team && team.name) || (side === 'blue' ? '蓝方' : '红方')) + '</b></div><div class="mp-players">' + rows + '</div></div>';
  }
  const picker = ps.mvpHeroOpen ? '<div class="mp-hero-picker"><div class="mp-picker-head"><b>选择英雄</b><button type="button" class="stg-link" data-mvp-hero="">清除</button></div><div class="mp-picker-grid">' + heroes.map(h => '<button type="button" class="mp-pick' + (mvp.heroId === h.id ? ' is-on' : '') + '" data-mvp-hero="' + esc(h.id) + '" title="' + esc(h.name) + '"><img src="' + esc((h.images && (h.images.portrait || h.images.avatar)) || '') + '" alt="" loading="lazy"><span>' + esc(h.name) + '</span></button>').join('') + '</div></div>' : '';
  const num = (id, val, ph) => '<input class="stg-inp mp-num" id="' + id + '" type="number" min="0" step="any" value="' + (val === null || val === undefined ? '' : esc(val)) + '" placeholder="' + (ph || '0') + '">';
  return '<div class="stg-panel mp-panel">' +
    '<div class="mp-teams">' + teamBlock('blue', blue) + teamBlock('red', red) + '</div>' +
    '<section class="stg-sec"><h3>英雄</h3><div class="mp-hero-row"><span class="mp-hero-av">' + (hero ? '<img src="' + esc((hero.images && (hero.images.portrait || hero.images.avatar)) || '') + '" alt="">' : '<i>—</i>') + '</span><div class="mp-hero-copy"><b>' + (hero ? esc(hero.name) : '暂无') + '</b><small>' + (hero ? '本局使用英雄' : '为该选手选择 MVP 英雄') + '</small></div><button class="stg-btn is-soft" type="button" id="mvp-hero-toggle">' + (ps.mvpHeroOpen ? '收起' : '更换') + '</button></div>' + picker + '</section>' +
    '<section class="stg-sec"><h3>数据</h3><div class="mp-stat-grid">' +
      '<label class="mp-stat-row"><span>伤害占比</span>' + num('mvp-stat-damageShare', stats.damageShare, '例如 28.5') + '</label>' +
      '<div class="mp-stat-row"><span>K / D / A</span><span class="mp-kda">' + num('mvp-stat-kills', stats.kills, '0') + '<i>/</i>' + num('mvp-stat-deaths', stats.deaths, '0') + '<i>/</i>' + num('mvp-stat-assists', stats.assists, '0') + '</span></div>' +
      '<label class="mp-stat-row"><span>参团率</span>' + num('mvp-stat-participation', stats.participation, '例如 75') + '</label>' +
    '</div><div class="mp-save-row"><button class="stg-btn is-soft" type="button" id="mvp-save-stats">保存数据</button><small>保存后同步到 MVP 画面</small></div></section>' +
    '<section class="stg-sec"><h3>称号</h3><input class="stg-inp" id="mvp-title" type="text" value="' + esc(mvp.title || '全场最佳') + '" placeholder="全场最佳" maxlength="24"><div class="mp-anim-row"><button class="stg-btn is-soft" type="button" id="mvp-anim">' + icon('star', 13) + '<span>预设动画' + (ps.mvpAnim ? '：' + esc(({ glow: '流光', pulse: '心跳', shine: '扫光' })[ps.mvpAnim] || ps.mvpAnim) : '') + '</span></button><small>点击切换画面入场效果</small></div></section>' +
  '</div>';
}

function besidePanel(ctx, st, cd, ps) {
  const bs = (st.scene && st.scene.settings && st.scene.settings.beside) || {};
  const now = ctx.now ? ctx.now() : Date.now();
  const remain = cdRemainSec(cd, now);
  const total = Number(cd.totalSec) || Number(bs.countdownSec) || 300;
  const phase = cd.visible ? (cd.running ? '计时中' : (cd.expired ? '已结束' : '已暂停')) : '未显示在画面';
  const blue = teamOf(st, 'blue'), red = teamOf(st, 'red');
  let named = 0, totalPlayers = 0;
  for (const side of ['blue', 'red']) { const t = teamOf(st, side); if (!t) continue; for (const p of (t.players || [])) { totalPlayers++; if (p.name && String(p.name).trim()) named++; } }
  const nameNote = named >= totalPlayers && totalPlayers > 0 ? '已填写 ' + named + ' 名选手，可正常显示' : ((totalPlayers - named) + ' 名选手尚未填写，前往填写');
  const descNote = '选手个人描述尚未录入，前往填写';
  const sw = (id, on, extra) => '<button type="button" class="stg-switch' + (on ? ' is-on' : '') + '" role="switch" id="' + id + '" aria-checked="' + (on ? 'true' : 'false') + '"' + (extra || '') + '><i></i></button>';
  return '<div class="stg-panel bs-panel">' +
    '<div class="bs-timer-wrap"><div class="bs-timer-big" id="c-ctd-time" aria-live="off">' + esc(fmtClock(remain)) + '</div><div class="bs-timer-meta"><span class="bs-state' + (cd.running ? ' is-on' : '') + '"><i></i>' + esc(phase) + '</span><span class="bs-total">总时长 ' + esc(fmtClock(total)) + '</span></div></div>' +
    '<div class="bs-time-inputs"><label class="bs-field"><span>时长（秒）</span><input class="stg-inp" type="number" id="c-ctd-sec" min="1" max="86400" value="' + esc(total) + '"></label><label class="bs-field"><span>计时模式</span><select class="stg-inp" id="c-ctd-mode"><option value="countdown"' + ((cd.mode || 'countdown') === 'countdown' ? ' selected' : '') + '>倒计时</option><option value="countup"' + (cd.mode === 'countup' ? ' selected' : '') + '>正计时</option><option value="static"' + (cd.mode === 'static' ? ' selected' : '') + '>静态</option></select></label></div>' +
    '<div class="bs-actions"><button type="button" class="stg-btn is-primary bs-main-btn" id="c-ctd-start">' + icon('play', 14) + '<span>开始</span></button><button type="button" class="stg-btn" id="c-ctd-resume">' + icon('play', 13) + '<span>继续</span></button><button type="button" class="stg-btn" id="c-ctd-reset">' + icon('refresh', 13) + '<span>重置</span></button><button type="button" class="stg-btn is-icon" id="c-ctd-pause" title="暂停" aria-label="暂停">' + icon('pause', 13) + '</button><button type="button" class="stg-btn is-icon" id="c-ctd-hide" title="隐藏计时器" aria-label="隐藏计时器">' + icon('eye', 13) + '</button></div>' +
    '<div class="bs-fields"><label class="bs-field"><span>倒计时下方文案</span><input class="stg-inp" type="text" id="c-ctd-title" value="' + esc(cd.title || bs.title || '') + '" placeholder="距离比赛开始还有" maxlength="40"></label><label class="bs-field"><span>底部标题</span><input class="stg-inp" type="text" id="bs-subtitle" value="' + esc(bs.subtitle || ((st.eventName || '') + (st.stage ? '·' + st.stage : ''))) + '" placeholder="星海杯春季赛·季后赛" maxlength="48"></label><label class="bs-field"><span>补充说明（可选）</span><input class="stg-inp" type="text" id="bs-message" value="' + esc(bs.message || '') + '" placeholder="显示在比分条下方的小字" maxlength="60"></label><div class="bs-save-row"><button type="button" class="stg-btn is-soft" id="bs-save">保存画面文案</button><small>同步到赛间预览</small></div></div>' +
    '<div class="bs-toggles">' +
      '<div class="bs-tg-row"><div><span>切换到赛间时自动开始倒计时</span><small>开启后点击「赛间」场景会立即按上方时长开始计时</small></div>' + sw('bs-tg-auto', ps.besideAuto) + '</div>' +
      '<div class="bs-tg-row"><div><span>显示选手真实姓名</span><small>' + esc(nameNote) + ' <button type="button" class="stg-link" data-go="settings">前往填写</button></small></div>' + sw('bs-tg-names', ps.besideNames) + '</div>' +
      '<div class="bs-tg-row"><div><span>显示选手个人描述</span><small>' + esc(descNote) + ' <button type="button" class="stg-link" data-go="settings">前往填写</button></small></div>' + sw('bs-tg-desc', ps.besideDesc) + '</div>' +
    '</div>' +
    '<div class="bs-edit-row"><div><b>赛间画面</b><small>背景、配色、字体与版式</small></div><button type="button" class="stg-btn is-soft" id="bs-edit-style">' + icon('settings', 13) + '<span>编辑画面</span></button></div>' +
  '</div>';
}

function peakPanel(ctx, st, game, peak) {
  if (!peak.active) {
    return '<div class="stg-panel pk-empty-panel"><div class="pk-illu"><svg viewBox="0 0 220 150" width="220" height="150" aria-hidden="true"><defs><linearGradient id="pkSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dbeeff"/><stop offset="1" stop-color="#f4f9ff"/></linearGradient><linearGradient id="pkMt1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c6d9f3"/><stop offset="1" stop-color="#e3eefc"/></linearGradient><linearGradient id="pkMt2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9c5ea"/><stop offset="1" stop-color="#dbe8fa"/></linearGradient></defs><rect x="26" y="14" width="168" height="112" rx="14" fill="url(#pkSky)" stroke="#b8cfe9" stroke-width="2"/><rect x="40" y="28" width="140" height="84" rx="8" fill="#fff" opacity=".72"/><circle cx="150" cy="48" r="11" fill="#ffe9a8"/><path d="M40 100 L82 58 L112 92 L138 68 L180 100 L180 112 L40 112 Z" fill="url(#pkMt1)"/><path d="M62 112 L104 74 L136 104 L160 86 L180 104 L180 112 Z" fill="url(#pkMt2)"/><rect x="96" y="126" width="28" height="8" rx="4" fill="#a9c5ea"/><rect x="78" y="134" width="64" height="6" rx="3" fill="#c6d9f3"/></svg></div><b class="pk-empty-title">本局不是巅峰对决</b><p class="pk-empty-sub">将本局设为巅峰对决后，可在逐路揭晓中依次公开双方英雄。</p><button class="stg-btn is-primary pk-enable-btn" type="button" id="pk-enable">将本局设为巅峰对决</button></div>';
  }
  const slots = peak.slots || {};
  const lanesHtml = LANES.map(l => {
    const b = (slots.blue && slots.blue[l.key]) || {}, r = (slots.red && slots.red[l.key]) || {};
    const laneRev = !!(b.revealed && r.revealed);
    const bh = b.revealed && b.heroId ? getHero(b.heroId) : null, rh = r.revealed && r.heroId ? getHero(r.heroId) : null;
    const bn = bh ? bh.name : (b.heroId ? '待揭晓' : '待选');
    const rn = rh ? rh.name : (r.heroId ? '待揭晓' : '待选');
    return '<div class="pk-row' + (laneRev ? ' is-revealed' : '') + '"><div class="pk-side blue' + (b.revealed ? ' is-rev' : '') + '"><span>' + laneSvg(l.key) + l.name + '</span><b' + (bh ? '' : ' class="pk-pending"') + '>' + esc(bn) + '</b></div><div class="pk-vs">VS</div><div class="pk-side red' + (r.revealed ? ' is-rev' : '') + '"><b' + (rh ? '' : ' class="pk-pending"') + '>' + esc(rn) + '</b><span>' + l.name + laneSvg(l.key) + '</span></div><span class="pk-state' + (laneRev ? ' is-on' : '') + '">' + (laneRev ? '已揭晓' : '待揭晓') + '</span></div>';
  }).join('');
  let filled = 0, revealed = 0;
  for (const side of ['blue', 'red']) for (const l of LANES) { const c = (slots[side] && slots[side][l.key]) || {}; if (c.heroId) filled++; }
  for (const l of LANES) { const b = (slots.blue && slots.blue[l.key]) || {}, r = (slots.red && slots.red[l.key]) || {}; if (b.revealed && r.revealed) revealed++; }
  const allRev = peak.allRevealed || revealed >= LANES.length;
  return '<div class="stg-panel pk-active-panel"><div class="pk-active-head"><b>巅峰对决 · 逐路揭晓</b><span>已录入 ' + filled + ' / 10 位 · 已揭晓 ' + revealed + ' / ' + LANES.length + ' 路</span></div><div class="pk-rows">' + lanesHtml + '</div>' + '<div class="pk-actions"><button type="button" class="stg-btn is-primary" id="pk-reveal-next"' + (allRev || filled < 10 ? ' disabled' : '') + '>' + icon('eye', 13) + '<span>揭晓下一路</span></button><button type="button" class="stg-btn" id="pk-reveal-all"' + (allRev || filled < 10 ? ' disabled' : '') + '>' + icon('play', 12) + '<span>全部揭晓</span></button><button type="button" class="stg-btn" id="pk-reset">' + icon('refresh', 13) + '<span>重置揭晓</span></button></div><div class="pk-note"><button type="button" class="stg-btn is-soft" data-go="peak">' + icon('peak', 13) + '<span>前往巅峰对决页录入 / 调整阵容</span></button></div></div>';
}

function lineupPanel(ctx, st, game, ps) {
  const lineup = game.lineup || {};
  const teams = (lineup.teams) || {};
  function teamSec(side, team) {
    const rows = LANES.map((l, i) => {
      const p = playerAtLane(team, l.key, i);
      const key = ps.spells[side + '.' + l.key];
      const opts = SPELLS.map(s => '<option value="' + s.key + '"' + (s.key === key ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('');
      return '<div class="lu-row"><span class="lu-li">' + laneSvg(l.key) + '</span><span class="lu-name">' + esc((p && p.name) || ('选手 ' + (i + 1))) + '</span><span class="lu-spell-wrap"><span class="lu-spell-dot ' + (key === 'chuji' ? 'smite' : '') + '" data-spell-dot="' + side + '.' + l.key + '">' + spellShort(key) + '</span><select class="stg-inp lu-spell" data-spell-side="' + side + '" data-spell-lane="' + l.key + '" aria-label="' + esc(((p && p.name) || '选手') + ' 召唤师技能') + '">' + opts + '</select></span></div>';
    }).join('');
    return '<div class="lu-team ' + side + '"><div class="lu-team-head">' + badge(team, side, 'sm') + '<b>' + esc((team && team.name) || (side === 'blue' ? '蓝方' : '红方')) + '</b></div><div class="lu-rows">' + rows + '</div></div>';
  }
  return '<div class="stg-panel lu-panel"><div class="lu-panel-title"><b>阵容 · 召唤师技能</b><small>技能选择会实时同步到当前预览</small></div>' + teamSec('blue', teamOf(st, 'blue')) + teamSec('red', teamOf(st, 'red')) + '<div class="lu-foot"><button type="button" class="stg-btn is-soft" data-go="lineup">' + icon('lineup', 13) + '<span>前往阵容页调整对位与揭晓</span></button></div></div>';
}

function postgamePanel(ctx, st, game, pg, ps) {
  const tab = pg.tab || 'players';
  const pageBtns = [['players', '英雄数据'], ['matchup', '战队数据'], ['resources', '资源数据']].map(([id, label]) => '<button type="button" class="pg-page-btn' + (tab === id ? ' is-on' : '') + '" data-pg-tab="' + id + '" aria-pressed="' + (tab === id ? 'true' : 'false') + '">' + esc(label) + '</button>').join('');
  const laneBtns = PG_LANES.map(([id, label]) => '<button type="button" class="pg-page-btn is-lane" data-pg-lane="' + id + '" title="在赛后页面查看分路数据">' + esc(label) + '</button>').join('');
  const sw = '<button type="button" class="stg-switch' + (ps.pgAuto ? ' is-on' : '') + '" role="switch" id="pg-autoplay" aria-checked="' + (ps.pgAuto ? 'true' : 'false') + '"><i></i></button>';
  return '<div class="stg-panel pg-panel">' +
    '<section class="pg-upload-card"><div class="pg-upload-ico">' + icon('camera', 20) + '</div><div class="pg-upload-copy"><b>上传赛后数据截图自动识别</b><p>上传游戏结算截图，快速识别英雄数据与资源数据；也可手动编辑。</p></div><div class="pg-upload-acts"><button type="button" class="stg-btn is-soft" id="pg-upload">上传截图</button><button type="button" class="stg-btn" id="pg-edit-data">编辑数据</button></div></section>' +
    '<section class="stg-sec pg-pages-sec"><h3>选择当前播出页面</h3><div class="pg-page-grid">' + pageBtns + laneBtns + '</div><small class="pg-pages-note">当前赛后面板：' + esc(PG_LABELS[tab] || '英雄数据') + '</small></section>' +
    '<div class="pg-auto-row"><div><span>自动连播</span><small>每 8 秒在英雄数据 / 资源数据 / 战队数据之间循环（本地偏好）</small></div>' + sw + '</div>' +
    '<div class="pg-links"><button type="button" class="stg-btn is-soft" data-go="postgame">' + icon('postgame', 13) + '<span>前往赛后 / MVP 详细页</span></button></div>' +
  '</div>';
}

function genericPanel(ctx, st, game, cur, ps) {
  const sb = game.scoreboard || {}, mvp = game.mvp || {}, bp = game.bp || {}, pg = game.postgame || {}, lineup = game.lineup || {};
  const flow = [
    { label: 'BP 阶段', value: ({ idle: '未开始', banning: '禁用中', picking: '选用中', swapping: '交换英雄', done: '已完成' })[bp.phase] || bp.phase || '—' },
    { label: '阵容', value: lineup.revealed ? '已揭晓' : (lineup.source === 'peak' ? '来自巅峰' : '未揭晓') },
    { label: '对局', value: ({ pending: '待开始', bp: 'BP 中', playing: '对局中', finished: '已结束' })[game.phase] || game.phase || '—' },
    { label: '计分板', value: sb.visible ? ('显示中 · ' + (sb.mode === 'hollow' ? '镂空' : '数据')) : '隐藏' },
    { label: '赛后', value: pg.ready ? '三页就绪' : ((pg.validation && pg.validation.canBroadcast) ? '可播出' : '未就绪') },
    { label: 'MVP', value: mvp.visible ? ('已发布' + (mvp.playerId ? ' · ' + playerName(st, mvp.playerId) : '')) : '未发布' }
  ];
  const flowHtml = flow.map(f => '<div class="gp-flow"><span>' + esc(f.label) + '</span><b>' + esc(f.value) + '</b></div>').join('');
  const titleMap = { blank: '空白场景', starting: '首发阵容', scoreboard: '顶部计分板', match: '系列赛比分', event: '赛事信息' };
  const btn = (id, page, ic, label, cls) => '<button type="button" class="stg-btn ' + (cls || '') + '" id="' + id + '" data-go="' + page + '">' + icon(ic, 13) + '<span>' + label + '</span></button>';
  let special = '';
  if (cur === 'scoreboard' || cur === 'match') {
    special = '<div class="gp-row"><button type="button" class="stg-btn" id="gp-sb-toggle">' + icon('eye', 13) + '<span>' + (sb.visible ? '隐藏顶部计分板' : '显示顶部计分板') + '</span></button></div>';
  }
  return '<div class="stg-panel gp-panel">' +
    '<div class="gp-head"><span class="gp-head-ico">' + icon(sceneIcon(cur), 20) + '</span><div><b>' + esc(sceneName(cur) || titleMap[cur] || cur) + '</b><small>' + esc(sceneDesc(cur) || '当前直播场景') + '</small></div></div>' +
    '<section class="stg-sec"><h3>本局流程</h3><div class="gp-flows">' + flowHtml + '</div></section>' +
    '<section class="stg-sec"><h3>画面与操作</h3><div class="gp-actions">' + special + btn('c-go-settings', 'settings', 'settings', '房间与队伍设置', 'is-soft') + btn('c-go-records', 'records', 'records', '赛程与记录', 'is-soft') + btn('c-bp', 'bp', 'bp', 'BP 操作台', 'is-soft') + btn('c-go-lineup', 'lineup', 'lineup', '阵容页', 'is-soft') + btn('c-go-score', 'score', 'score', '计分板 / 数据', 'is-soft') + btn('c-go-post', 'postgame', 'postgame', '赛后 / MVP', 'is-soft') + btn('c-go-peak', 'peak', 'peak', '巅峰对决', 'is-soft') + btn('c-bp-edit', 'control', 'settings', '编辑房间画面样式', '') + '</div></section>' +
  '</div>';
}

export function render(root, ctx) {
  const st = ctx.state; if (!st) return;
  const app = ctx.app;
  const ps = app.pageState.control || (app.pageState.control = { viewMode: 'preview', lastScene: undefined, toolsOpen: false, dragRatio: null });
  if (ps.viewMode !== 'live' && ps.viewMode !== 'preview') ps.viewMode = 'preview';
  loadPrefs(ps);
  if (ps.disposers) { for (const d of ps.disposers) { try { d(); } catch (e) {} } }
  ps.disposers = [];

  const prevScroll = (() => { const el = root.querySelector('.props-scroll'); return el ? el.scrollTop : 0; })();

  const game = st.games[Math.min(st.currentGameIndex || 0, st.games.length - 1)] || {};
  const bp = game.bp || {}, peak = game.peak || {}, lineup = game.lineup || {}, sb = game.scoreboard || {}, mvp = game.mvp || {}, pg = game.postgame || {};
  const cur = (st.scene && st.scene.current) || 'blank';
  const conns = st.connections || {};
  const cd = st.countdown || {};
  const blue = teamOf(st, 'blue'), red = teamOf(st, 'red');
  const score = (st.match && st.match.scoreBySide) || { blue: 0, red: 0 };
  const gameNo = game.number || ((st.currentGameIndex || 0) + 1);
  const pushCounter = (st.scene && st.scene.pushCounter) || 0;
  const status = (ctx.store && ctx.store.status) || 'idle';
  const rev = ctx.store ? ctx.store.revision : (st.revision || 0);
  const obsScene = location.origin + (cur === 'bp' ? '/overlay/bp?room=' + encodeURIComponent(st.code) : '/overlay/scene?room=' + encodeURIComponent(st.code) + '&modern=1');
  const obsScore = location.origin + '/overlay/scoreboard?room=' + encodeURIComponent(st.code) + '&mode=' + encodeURIComponent(sb.mode || 'data') + '&banner=1&killfeed=1';
  const blueName = (blue && blue.name) || '蓝方';
  const redName = (red && red.name) || '红方';

  if (!getHeroes().length) { try { loadCatalog().then(() => { try { if (ctx.rerender) ctx.rerender(); } catch (e) {} }).catch(() => {}); } catch (e) {} }

  if (!ps.iframe) {
    const f = document.createElement('iframe');
    f.className = 'dir-frame';
    f.title = '当前直播画面预览';
    f.tabIndex = -1;
    f.setAttribute('aria-hidden', 'true');
    f.style.width = '1920px'; f.style.height = '1080px'; f.style.transformOrigin = '0 0'; f.style.border = '0'; f.style.display = 'block';
    ps.iframe = f;
  }

  const tiles = ctx.SCENES.map(s => {
    const active = s.key === cur;
    return '<button class="tile' + (active ? ' is-on' : '') + (s.key === 'event' ? ' is-preview-only' : '') + '" data-scene-btn="' + s.key + '" aria-label="切换到场景：' + esc(s.name) + '" aria-pressed="' + (active ? 'true' : 'false') + '" title="' + esc(s.name + ' · ' + (s.desc || '')) + '">' +
      '<span class="tile-art">' + icon(sceneIcon(s.key), 24) + '</span><span class="tile-name">' + esc(SCENE_SHORT[s.key] || s.name) + '</span>' +
      (active ? '<span class="tile-live">直播</span>' : '<span class="tile-tag">' + (s.key === 'event' ? '扩展' : '') + '</span>') + '</button>';
  }).join('');

  const toolPages = ctx.PAGES.filter(p => p.key !== 'control').map(p =>
    '<button class="dir-tool" type="button" data-dir-page="' + p.key + '" title="' + esc(PAGE_DESC[p.key] || p.name) + '"><span class="dir-tool-ico">' + icon(p.icon, 17) + '</span><span class="dir-tool-copy"><b>' + esc(p.name) + '</b><small>' + esc(PAGE_DESC[p.key] || '') + '</small></span><span class="dir-tool-arrow">›</span></button>'
  ).join('');
  const toolsMenuOpen = !!ps.toolsOpen;
  const bgmState = (st.music && st.music.bgm) || {};
  const bgmId = bgmState.trackId || '';
  const bgmPlaying = !!bgmState.playing;
  const bgmVol = bgmState.volume == null ? 0.6 : Number(bgmState.volume);
  const bgmText = bgmId ? (bgmPlaying ? '正在播放' : '已暂停') : '未播放';
  const overlayLive = Number(conns.overlay) || 0;
  const animClass = ps.mvpAnim ? ' stg-mvp-' + ps.mvpAnim : '';

  let panelHtml = '';
  let panelClass = 'props stg-props';
  if (cur === 'mvp') panelHtml = mvpPanel(ctx, st, game, mvp, ps);
  else if (cur === 'beside') panelHtml = besidePanel(ctx, st, cd, ps);
  else if (cur === 'peak') panelHtml = peakPanel(ctx, st, game, peak);
  else if (cur === 'lineup') panelHtml = lineupPanel(ctx, st, game, ps);
  else if (cur === 'postgame') panelHtml = postgamePanel(ctx, st, game, pg, ps);
  else panelHtml = genericPanel(ctx, st, game, cur, ps);
  if (cur !== 'beside') {
    const legacySec = Number(cd.totalSec) || Number((st.scene && st.scene.settings && st.scene.settings.beside && st.scene.settings.beside.countdownSec)) || 300;
    panelHtml += '<div class="stg-legacy-ctd" hidden aria-hidden="true"><span id="c-ctd-time">' + esc(fmtClock(cdRemainSec(cd, ctx.now()))) + '</span><input id="c-ctd-sec" type="number" value="' + legacySec + '"><input id="c-ctd-title" type="text" value="' + esc(cd.title || '') + '"></div>';
  }

  const dockCards = [
    { key: 'scoreboard', label: '顶部计分板', ic: 'score', status: sb.visible ? '显示中' : '未连接', on: !!sb.visible, tone: sb.visible ? 'ok' : 'warn', toggle: 'data-dock-toggle="scoreboard"', gear: 'data-dock-go="score"' },
    { key: 'float', label: '桌面悬浮窗', ic: 'tv', status: '尚未接入', on: false, tone: 'muted', unsupported: true },
    { key: 'board', label: '选手数据板', ic: 'records', status: sb.visible ? '已开启' : '无数据', on: !!sb.visible, tone: sb.visible ? 'ok' : 'muted', toggle: 'data-dock-go="score"', gear: 'data-dock-go="score"' },
    { key: 'replay', label: '局内回放', ic: 'refresh', status: '尚未接入', on: false, tone: 'muted', unsupported: true }
  ];
  const dockHtml = dockCards.map(d => {
    const off = !!d.unsupported;
    return '<div class="stg-dock-card' + (off ? ' is-upcoming' : '') + '" data-dock-card="' + d.key + '"><div class="stg-dock-top"><span class="stg-dock-label">' + esc(d.label) + '</span><span class="stg-dock-state ' + d.tone + '"><i></i>' + esc(d.status) + '</span></div><div class="stg-dock-ctl"><span class="stg-dock-switch' + (d.on ? ' is-on' : '') + (off ? ' is-disabled' : '') + '" role="switch" aria-checked="' + (d.on ? 'true' : 'false') + '" ' + (off ? 'aria-disabled="true" tabindex="-1" title="尚未接入"' : 'tabindex="0" ' + d.toggle) + ' aria-label="' + esc(d.label + (off ? '（尚未接入）' : ' 开关')) + '"><i></i></span><button type="button" class="stg-dock-gear" ' + (off ? 'disabled aria-disabled="true"' : d.gear) + ' title="' + esc(d.label + (off ? '（尚未接入）' : ' 设置')) + '" aria-label="' + esc(d.label + (off ? '（尚未接入）' : ' 设置')) + '">' + icon('settings', 13) + '</button></div></div>';
  }).join('');

  const statusCls = status === 'ws' || status === 'sse' ? 'on' : '';
  const canPush = status === 'ws' || status === 'sse';
  const pushSynced = pushCounter > 0 && Number(ps.lastPushCounter) === Number(pushCounter);
  const scoreTeam = (side, team, name) => {
    const val = side === 'blue' ? (score.blue || 0) : (score.red || 0);
    return '<div class="stg-vs-team ' + side + '">' + badge(team, side) + '<b class="stg-vs-name">' + esc(name) + '</b><span class="stg-vs-scorebox"><button type="button" class="stg-score-btn" data-score-side="' + side + '" data-score-delta="-1" aria-label="' + esc(name) + ' 比分减一"' + (val <= 0 ? ' disabled' : '') + '>−</button><span class="stg-vs-score">' + esc(val) + '</span><button type="button" class="stg-score-btn" data-score-side="' + side + '" data-score-delta="1" aria-label="' + esc(name) + ' 比分加一">+</button></span></div>';
  };

  root.innerHTML =
    '<div class="director stg-director' + animClass + '" data-scene="' + esc(cur) + '">' +
      '<header class="stg-top" role="banner">' +
        '<div class="stg-top-left">' +
          '<button class="stg-sq" id="dir-back" type="button" aria-label="返回房间列表" title="返回房间列表">' + icon('overview', 16) + '</button>' +
          '<button class="stg-sq" id="dir-help" type="button" aria-label="快捷键帮助" title="快捷键帮助 (F1)">' + icon('help', 16) + '</button>' +
          '<span class="stg-status ' + statusCls + '" id="tb-conn" role="status" title="' + esc(connFull(status)) + '"><i></i>导播端 ' + esc(status === 'ws' ? '在线' : connLabel(status)) + '</span>' +
          '<span class="stg-status ' + (overlayLive > 0 ? 'on' : '') + '" title="OBS / 浏览器源连接数">' + '<i></i>直播端 ' + (overlayLive > 0 ? '已连接 ' + overlayLive : '未打开') + '</span>' +
          '<button class="stg-top-key" id="dir-keys" type="button" title="快捷键帮助 (F1)">' + icon('settings', 13) + '<span>快捷键</span></button>' +
        '</div>' +
        '<div class="stg-top-mid"><span class="stg-pro-banner">' + icon('star', 13) + '<span>本地离线工作台 · ' + esc(st.name || '未命名房间') + ' · 房间 <b class="mono">' + esc(st.code) + '</b></span></span></div>' +
        '<div class="stg-top-right">' +
          '<button class="bar-act bar-act-edit stg-top-act" type="button" id="dir-edit" title="编辑房间 · 画面样式">' + icon('settings', 15) + '<span>编辑房间</span></button>' +
          '<button class="stg-sq" id="dir-obs" type="button" aria-label="OBS 链接" title="全部 OBS 链接">' + icon('link', 16) + '</button>' +
          '<button class="stg-top-act bar-keys" id="dir-tools" type="button" aria-haspopup="menu" aria-expanded="' + (toolsMenuOpen ? 'true' : 'false') + '">' + icon('settings', 14) + '<span>工作台</span></button>' +
          '<button class="stg-top-room" id="dir-room" type="button" title="点击复制房间码"><span class="mono">' + esc(st.code) + '</span></button>' +
          '<div class="dir-tools-menu" id="dir-tools-menu" role="menu"' + (toolsMenuOpen ? '' : ' hidden') + '>' +
    '<div class="dir-tools-head"><b>工作台工具</b><span>v1.11.1 · 本地离线</span></div>' +
            '<div class="dir-tools-grid">' + toolPages + '</div>' +
          '</div>' +
        '</div>' +
      '</header>' +
      '<div class="stg-body">' +
        '<aside class="rail stg-rail" aria-label="场景列表"><div class="rail-title">场景</div><div class="rail-ink" aria-hidden="true"></div>' + tiles + '</aside>' +
        '<div class="stg-center">' +
          '<div class="screen-statusbar" role="status" aria-live="polite"><span class="osd-live"><i></i>' + (ps.viewMode === 'live' ? '直播输出' : '实时预览') + '</span><span class="osd-scene">' + esc(sceneName(cur)) + '</span><span class="osd-size">1920×1080</span><span class="osd-hint">预览与 OBS 直播输出使用同一画面</span></div>' +
          '<div class="screen' + animClass + '" id="c-preview" data-mode="' + ps.viewMode + '" data-scene="' + esc(cur) + '">' +
            '<div class="screen-inner"></div>' +
            '<div class="screen-flash" aria-hidden="true"></div>' +
          '</div>' +
          '<div class="deck stg-deck">' +
            '<div class="stg-deck-row">' +
              '<div class="screen-tabs stg-tabs" role="tablist" aria-label="画面模式">' +
                '<button class="screen-tab' + (ps.viewMode === 'preview' ? ' is-on' : '') + '" type="button" role="tab" aria-selected="' + (ps.viewMode === 'preview' ? 'true' : 'false') + '" data-dir-view="preview" title="干净预览：不叠加调试层">预览</button>' +
                '<button class="screen-tab' + (ps.viewMode === 'live' ? ' is-on' : '') + '" type="button" role="tab" aria-selected="' + (ps.viewMode === 'live' ? 'true' : 'false') + '" data-dir-view="live" title="与 OBS 浏览器源一致的直播输出">实时</button>' +
              '</div>' +
              '<div class="stg-versus" aria-label="系列赛比分">' + scoreTeam('blue', blue, blueName) + '<span class="stg-vs-colon">:</span>' + scoreTeam('red', red, redName) + '</div>' +
              '<button class="push stg-push ' + (canPush ? (pushSynced ? 'is-synced' : 'is-ready') : 'is-offline') + '" id="c-push" type="button" aria-label="推送到直播端" title="' + (canPush ? '推送当前场景到直播端' : '导播端未连接，仍可记录推送计数') + '">' + icon('send', 15) + '<span>' + (pushSynced ? '已推送' : '推送到直播端') + '</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="stg-dock">' +
            '<div class="stg-dock-grid">' + dockHtml + '</div>' +
            '<div class="stg-dock-foot">' +
              '<button type="button" class="stg-banner-btn" data-go="score"><span class="stg-banner-ico">' + icon('tv', 16) + '</span><span>数据横幅</span></button>' +
              '<div class="stg-objects">' +
                '<div class="stg-obj-row blue"><span class="stg-obj-team">' + badge(blue, 'blue', 'xs') + '</span><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="blue-tyrant" title="暗影暴君计时（未接入）">暗影暴君</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="blue-overlord" title="暗影主宰计时（未接入）">暗影主宰</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="blue-dragon1" title="风暴龙王计时（未接入）">风暴龙王</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="blue-dragon2" title="风暴龙王计时（未接入）">风暴龙王</button></div>' +
                '<div class="stg-obj-row red"><span class="stg-obj-team">' + badge(red, 'red', 'xs') + '</span><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="red-tyrant" title="暗影暴君计时（未接入）">暗影暴君</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="red-overlord" title="暗影主宰计时（未接入）">暗影主宰</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="red-dragon1" title="风暴龙王计时（未接入）">风暴龙王</button><button type="button" class="stg-obj-btn" disabled aria-disabled="true" data-obj-stub="red-dragon2" title="风暴龙王计时（未接入）">风暴龙王</button></div>' +
              '</div>' +
            '</div>' +
            '<div class="stg-dock-meta"><span>当前：<b>' + esc(sceneName(cur)) + '</b></span><i></i><span>第 ' + esc(gameNo) + ' 局 · BO' + esc(st.bo) + '</span><i></i><span>已推送 ' + esc(pushCounter) + ' 次</span><span class="stg-dock-spacer"></span><span class="mono">rev ' + esc(rev) + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="side-col stg-side">' +
          bpOpsHtml(ctx, st, ps) +
          '<aside class="' + panelClass + '" aria-label="场景属性"><h2 class="props-title">场景属性</h2><div class="props-scroll">' + panelHtml + '</div></aside>' +
          '<aside class="audio stg-audio" aria-label="音频">' +
            '<div class="audio-head"><h3>' + icon('music', 15) + '背景音乐</h3><span class="audio-state' + (bgmPlaying ? ' is-on' : '') + '"><i></i>' + esc(bgmText) + '</span></div>' +
            '<div class="audio-body"><div class="stg-audio-info"><b class="mono">' + esc(bgmId || '未选择曲目') + '</b><small>音量 ' + Math.round(Math.max(0, Math.min(1, bgmVol)) * 100) + '% · 跟随房间同步</small></div><button class="stg-btn is-soft" type="button" id="c-go-music">' + icon('music', 13) + '音乐控制台</button></div>' +
          '</aside>' +
        '</div>' +
      '</div>' +
    '</div>';

  const inner = root.querySelector('#c-preview .screen-inner');
  if (inner && ps.iframe.parentNode !== inner) inner.appendChild(ps.iframe);
  const ifr = ps.iframe;
  if (ifr) { ifr.style.width = '1920px'; ifr.style.height = '1080px'; ifr.style.display = 'block'; ifr.style.border = '0'; ifr.style.transformOrigin = '0 0'; }
  applyViewMode(root, ps, st.code);

  if (ps.lastScene !== undefined && ps.lastScene !== cur) {
    const scr = root.querySelector('.screen'); if (scr) { scr.classList.remove('is-flash'); void scr.offsetWidth; scr.classList.add('is-flash'); }
  }
  ps.lastScene = cur;

  applyFit(root, ps);
  requestAnimationFrame(() => { try { if (document.body.contains(root)) applyFit(root, ps); } catch (e) {} });
  const onResize = () => { if (!document.body.contains(root)) { window.removeEventListener('resize', onResize); return; } applyFit(root, ps); };
  window.addEventListener('resize', onResize); ps.disposers.push(() => window.removeEventListener('resize', onResize));
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => applyFit(root, ps)); ps.ro = ro; ro.observe(root.querySelector('.stg-center') || root); ps.disposers.push(() => { try { ro.disconnect(); } catch (e) {} }); }
  const scrollEl = root.querySelector('.props-scroll'); if (scrollEl && prevScroll) scrollEl.scrollTop = prevScroll;

  const $one = (sel) => root.querySelector(sel);
  const $all = (sel) => Array.from(root.querySelectorAll(sel));
  const on = (sel, ev, fn) => { const el = $one(sel); if (el) el.addEventListener(ev, fn); };
  const onAll = (sel, ev, fn) => { $all(sel).forEach(el => el.addEventListener(ev, (e) => fn(e, el))); };

  on('#dir-back', 'click', () => { location.hash = '#/'; });
  on('#dir-edit', 'click', () => openEditRoomModal(ctx, st));
  on('#dir-room', 'click', () => copyText(st.code, '房间码已复制', ctx));
  on('#dir-help', 'click', () => ctx.openHelp());
  on('#dir-keys', 'click', () => ctx.openHelp());
  on('#dir-obs', 'click', () => ctx.openObsLinks());
  const toolsBtn = $one('#dir-tools'), toolsMenu = $one('#dir-tools-menu');
  const setTools = (open) => { ps.toolsOpen = !!open; if (toolsMenu) toolsMenu.hidden = !open; if (toolsBtn) toolsBtn.setAttribute('aria-expanded', open ? 'true' : 'false'); };
  if (toolsBtn) toolsBtn.addEventListener('click', (e) => { e.stopPropagation(); setTools(!ps.toolsOpen); });
  const dirEl = $one('.director');
  if (dirEl) dirEl.addEventListener('click', (e) => { if (ps.toolsOpen && !(e.target && e.target.closest && e.target.closest('.stg-top-right'))) setTools(false); });
  onAll('[data-dir-page]', 'click', (e, b) => { setTools(false); ctx.go(b.dataset.dirPage); });
  on('#c-go-music', 'click', () => ctx.go('music'));

  onAll('[data-go]', 'click', (e, b) => {
    const page = b.dataset.go;
    if (page === 'control') { openEditRoomModal(ctx, st); return; }
    ctx.go(page);
  });

  onAll('[data-scene-btn]', 'click', (e, b) => {
    const k = b.dataset.sceneBtn;
    if (k === 'beside' && ps.besideAuto) {
      const sec = Number(($one('#c-ctd-sec') || {}).value) || Number((st.scene && st.scene.settings && st.scene.settings.beside && st.scene.settings.beside.countdownSec)) || 300;
      const title = ($one('#c-ctd-title') || {}).value || '';
      ctx.switchScene(k);
      setTimeout(() => { POST(ctx.roomApi('/countdown'), { action: 'start', seconds: sec, title: title, mode: 'countdown' }).catch(() => {}); }, 80);
    } else ctx.switchScene(k);
  });
  onAll('[data-dir-view]', 'click', (e, b) => { ps.viewMode = b.dataset.dirView === 'live' ? 'live' : 'preview'; applyViewMode(root, ps, st.code); });
  on('#c-push', 'click', async () => {
    const nextCounter = (pushCounter || 0) + 1;
    const res = await ctx.act(() => POST(ctx.roomApi('/push'), {}), { ok: '已推送' });
    if (res !== undefined) { ps.lastPushCounter = nextCounter; if (ctx.rerender) { try { ctx.rerender(); } catch (e) {} } }
  });

  onAll('[data-score-side]', 'click', (e, b) => {
    const side = b.dataset.scoreSide; const delta = Number(b.dataset.scoreDelta) || 0;
    const next = { blue: Math.max(0, Number(score.blue) || 0), red: Math.max(0, Number(score.red) || 0) };
    next[side] = Math.max(0, next[side] + delta);
    ctx.act(() => PATCH(ctx.roomApi('/match'), { score: next }), { prefix: '修改比分失败' });
  });

  // 底部控制坞：顶部计分板真实联动，其余明确提示未接入/本地偏好
  onAll('[data-dock-toggle="scoreboard"]', 'click', () => { ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), { visible: !sb.visible }), { ok: !sb.visible ? '顶部计分板已显示' : '顶部计分板已隐藏', prefix: '切换计分板失败' }); });
  onAll('[data-dock-stub]', 'click', (e, el) => {
    const k = el.dataset.dockStub;
    if (k === 'float') {
      ps.dock.float = !ps.dock.float; savePref('arena.director.dockPrefs', ps.dock);
      root.querySelectorAll('.stg-dot-float').forEach(d => { d.classList.toggle('is-on', !!ps.dock.float); d.setAttribute('aria-checked', ps.dock.float ? 'true' : 'false'); });
      ctx.toast(ps.dock.float ? '已记录悬浮窗偏好；系统级悬浮窗需由桌面端提供' : '已关闭悬浮窗偏好', 'info', 2200);
    } else if (k === 'replay') { ctx.toast('局内回放尚未接入：当前版本没有游戏内回放抓取能力', 'info', 2200); }
  });
  onAll('[data-dock-go]', 'click', (e, el) => { const k = el.dataset.dockGo; if (k) ctx.go(k); });
  onAll('[data-obj-stub]', 'click', () => ctx.toast('野区资源计时尚未接入：仅保留入口样式，不会写入直播数据', 'info', 2000));
  onAll('[data-score-side] .stg-vs-score', 'click', () => {});
  onAll('.stg-vs-score', 'click', () => ctx.go('score'));

  // 各场景属性栏
  // MVP
  onAll('[data-mvp-player]', 'click', (e, b) => { const pid = b.dataset.mvpPlayer; if (!pid) return; ctx.act(() => POST(ctx.roomApi('/mvp/select'), { playerId: pid }), { ok: '已设为 MVP', prefix: '设置 MVP 失败' }); });
  on('#mvp-hero-toggle', 'click', () => { ps.mvpHeroOpen = !ps.mvpHeroOpen; if (ctx.rerender) ctx.rerender(); });
  onAll('[data-mvp-hero]', 'click', (e, b) => { const hid = b.dataset.mvpHero || null; ps.mvpHeroOpen = false; ctx.act(() => PATCH(ctx.roomApi('/mvp'), { heroId: hid }), { ok: hid ? 'MVP 英雄已更新' : '已清除 MVP 英雄', prefix: '更新英雄失败' }).then(() => { try { if (ctx.rerender) ctx.rerender(); } catch (er) {} }); });
  on('#mvp-save-stats', 'click', () => {
    const val = (id) => { const el = $one('#' + id); if (!el) return null; const t = String(el.value || '').trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
    const stats = { damageShare: val('mvp-stat-damageShare'), kills: val('mvp-stat-kills'), deaths: val('mvp-stat-deaths'), assists: val('mvp-stat-assists'), participation: val('mvp-stat-participation') };
    ctx.act(() => PATCH(ctx.roomApi('/mvp'), { stats: stats }), { ok: 'MVP 数据已保存', prefix: '保存 MVP 数据失败' });
  });
  on('#mvp-title', 'change', (e) => { const el = e.target; ctx.act(() => PATCH(ctx.roomApi('/mvp'), { title: String(el.value || '') }), { ok: 'MVP 称号已保存', prefix: '保存称号失败' }); });
  on('#mvp-anim', 'click', () => { const order = ['', 'glow', 'pulse', 'shine']; const i = order.indexOf(ps.mvpAnim || ''); ps.mvpAnim = order[(i + 1) % order.length]; if (ctx.rerender) ctx.rerender(); ctx.toast(ps.mvpAnim ? '已切换预设动画：' + ({ glow: '流光', pulse: '心跳', shine: '扫光' }[ps.mvpAnim] || ps.mvpAnim) : '已恢复默认入场', 'success', 1500); });

  // 赛间
  on('#c-ctd-start', 'click', () => {
    const sec = Number(($one('#c-ctd-sec') || {}).value) || 300;
    const title = ($one('#c-ctd-title') || {}).value || '';
    const mode = ($one('#c-ctd-mode') || {}).value || 'countdown';
    ctx.act(() => POST(ctx.roomApi('/countdown'), { action: 'start', seconds: sec, title: title, mode: mode }), { prefix: '开始倒计时失败' });
  });
  on('#c-ctd-pause', 'click', () => ctx.act(() => POST(ctx.roomApi('/countdown'), { action: 'pause' }), { prefix: '暂停失败' }));
  on('#c-ctd-resume', 'click', () => ctx.act(() => POST(ctx.roomApi('/countdown'), { action: 'resume' }), { prefix: '继续失败' }));
  on('#c-ctd-reset', 'click', () => ctx.act(() => POST(ctx.roomApi('/countdown'), { action: 'reset' }), { prefix: '重置失败' }));
  on('#c-ctd-hide', 'click', () => ctx.act(() => POST(ctx.roomApi('/countdown'), { action: 'hide' }), { prefix: '隐藏失败' }));
  const saveBesideField = (sel, key) => on(sel, 'change', (e) => { const body = {}; body[key] = String(e.target.value || ''); ctx.act(() => PATCH(ctx.roomApi('/scene/settings'), { beside: body }), { ok: '赛间文案已保存', prefix: '保存失败' }); });
  saveBesideField('#c-ctd-title', 'title'); saveBesideField('#bs-subtitle', 'subtitle'); saveBesideField('#bs-message', 'message');
  on('#bs-save', 'click', () => {
    const body = { title: String(($one('#c-ctd-title') || {}).value || ''), subtitle: String(($one('#bs-subtitle') || {}).value || ''), message: String(($one('#bs-message') || {}).value || '') };
    const sec = Number(($one('#c-ctd-sec') || {}).value) || 0;
    if (sec > 0) body.countdownSec = sec;
    ctx.act(() => PATCH(ctx.roomApi('/scene/settings'), { beside: body }), { ok: '赛间画面文案已保存', prefix: '保存失败' });
  });
  on('#bs-edit-style', 'click', () => openEditRoomModal(ctx, st));
  const toggleBesidePref = (id, key) => on(id, 'click', () => {
    ps.besideAuto = key === 'auto' ? !ps.besideAuto : ps.besideAuto;
    ps.besideNames = key === 'names' ? !ps.besideNames : ps.besideNames;
    ps.besideDesc = key === 'desc' ? !ps.besideDesc : ps.besideDesc;
    savePref('arena.director.besidePrefs', { auto: !!ps.besideAuto, names: !!ps.besideNames, desc: !!ps.besideDesc });
    if (ctx.rerender) ctx.rerender();
  });
  toggleBesidePref('#bs-tg-auto', 'auto'); toggleBesidePref('#bs-tg-names', 'names'); toggleBesidePref('#bs-tg-desc', 'desc');

  // 巅峰对决
  on('#pk-enable', 'click', () => ctx.act(() => POST(ctx.roomApi('/bp/set-peak'), { active: true }), { ok: '已设为本局巅峰对决', prefix: '设置失败' }));
  on('#pk-reveal-next', 'click', () => ctx.act(() => POST(ctx.roomApi('/peak/reveal-next'), {}), { ok: '已揭晓下一路', prefix: '揭晓失败' }));
  on('#pk-reveal-all', 'click', () => ctx.act(() => POST(ctx.roomApi('/peak/reveal'), {}), { ok: '已全部揭晓', prefix: '揭晓失败' }));
  on('#pk-reset', 'click', () => ctx.act(() => POST(ctx.roomApi('/peak/reset'), { clearEntries: false }), { confirm: { title: '重置揭晓', message: '将重置本局逐路揭晓进度，已录入的英雄保留。', okText: '重置', danger: true }, ok: '已重置揭晓', prefix: '重置失败' }));

  // 阵容
  onAll('.lu-spell', 'change', (e, sel) => {
    const side = sel.dataset.spellSide, lane = sel.dataset.spellLane;
    ps.spells[side + '.' + lane] = sel.value;
    savePref('arena.director.spells', ps.spells);
    const dot = $one('[data-spell-dot="' + side + '.' + lane + '"]'); if (dot) { dot.textContent = spellShort(sel.value); dot.classList.toggle('smite', sel.value === 'chuji'); }
    applyViewMode(root, ps, st.code);
  });

  // 赛后数据
  on('#pg-upload', 'click', () => { ctx.toast('本机未接入 OCR 识别服务；请在赛后页面手动编辑数据', 'info', 2400); ctx.go('postgame'); });
  on('#pg-edit-data', 'click', () => ctx.go('postgame'));
  onAll('[data-pg-tab]', 'click', (e, b) => { const tab = b.dataset.pgTab; if (!tab || tab === (pg.tab || 'players')) return; ctx.act(() => PATCH(ctx.roomApi('/postgame'), { tab: tab }), { ok: '播出页面已切换：' + (PG_LABELS[tab] || tab), prefix: '切换失败' }); });
  onAll('[data-pg-lane]', 'click', (e, b) => { ctx.toast('分路数据在赛后页面查看：' + (b.textContent || ''), 'info', 1600); ctx.go('postgame'); });
  on('#pg-autoplay', 'click', () => { ps.pgAuto = !ps.pgAuto; if (ctx.rerender) ctx.rerender(); });
  if (ps.pgAuto) {
    const order = ['players', 'resources', 'matchup'];
    const timer = setInterval(() => {
      try { const stNow = ctx.state; if (!stNow) return; const g = stNow.games[Math.min(stNow.currentGameIndex || 0, stNow.games.length - 1)] || {}; const curTab = (g.postgame && g.postgame.tab) || 'players'; const next = order[(order.indexOf(curTab) + 1) % order.length]; PATCH(ctx.roomApi('/postgame'), { tab: next }).catch(() => {}); } catch (e) {}
    }, 8000);
    ps.disposers.push(() => clearInterval(timer));
  }

  // 通用其它场景
  on('#gp-sb-toggle', 'click', () => { ctx.act(() => PATCH(ctx.roomApi('/scoreboard'), { visible: !sb.visible }), { ok: !sb.visible ? '顶部计分板已显示' : '顶部计分板已隐藏', prefix: '切换计分板失败' }); });

  bindBpOps(root, ctx, st, ps);
}
