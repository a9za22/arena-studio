// ARENA STUDIO — Director Console entry (hash routed, WS + SSE live)
import { GET, POST, PATCH, PUT, DEL } from './api.js';
import { createStore } from './store.js';
import { createLive } from './live.js';
import { $, $$, esc, toast, openModal, closeAllModals, confirmDialog, copyText, fmtClock, fmtMs, fmtDate, fmtGold } from './util.js';
import { loadCatalog, getHeroes } from './heroes.js';
import { icon } from './icons.js';
import * as homePage from './pages/home.js';
import * as controlPage from './pages/control.js';
import * as settingsPage from './pages/settings.js';
import * as bpPage from './pages/bp.js';
import * as lineupPage from './pages/lineup.js';
import * as peakPage from './pages/peak.js';
import * as scorePage from './pages/score.js';
import * as postgamePage from './pages/postgame.js';
import * as musicPage from './pages/music.js';
import * as recordsPage from './pages/records.js';
import * as capturePage from './pages/capture.js';
import * as openapiPage from './pages/openapi.js';
import { createBgm } from './bgm.js';

export const SCENES = [
  { key: 'blank', name: '空白', desc: '空白 / OBS 底图' },
  { key: 'beside', name: '赛间', desc: '赛间休息信息' },
  { key: 'starting', name: '首发', desc: '首发阵容对阵' },
  { key: 'bp', name: 'BP', desc: 'BP 画面' },
  { key: 'peak', name: '巅峰对决', desc: '巅峰对决逐路揭晓' },
  { key: 'lineup', name: '阵容', desc: '阵容确认 5v5' },
  { key: 'scoreboard', name: '计分板', desc: '对局计分板 / 数据横幅' },
  { key: 'postgame', name: '赛后数据', desc: '赛后三页数据' },
  { key: 'mvp', name: 'MVP', desc: '本局 MVP 海报' },
  { key: 'match', name: '比分', desc: '系列赛 / 最终比分' },
  { key: 'event', name: '赛事信息', desc: '赛事信息 / 对阵总览' }
];
try { window.__ARENA_SCENES__ = SCENES; } catch (e) {}
export const PAGES = [
  { key: 'control', name: '控制台', icon: 'tv', group: '本房间' },
  { key: 'settings', name: '房间设置', icon: 'settings', group: '本房间' },
  { key: 'bp', name: 'BP 操作台', icon: 'bp', group: '赛事执行' },
  { key: 'lineup', name: '阵容', icon: 'lineup', group: '赛事执行' },
  { key: 'score', name: '对局计分', icon: 'score', group: '赛事执行' },
  { key: 'postgame', name: '赛后 / MVP', icon: 'postgame', group: '赛事执行' },
  { key: 'peak', name: '巅峰对决', icon: 'peak', group: '赛事执行' },
  { key: 'music', name: '音乐', icon: 'music', group: '赛事执行' },
  { key: 'records', name: '赛程 / 记录', icon: 'records', group: '本房间' },
  { key: 'capture', name: '采集监看', icon: 'camera', group: '数据 / 记录' }
];
const PAGE_MODULES = { control: controlPage, settings: settingsPage, bp: bpPage, lineup: lineupPage, peak: peakPage, score: scorePage, postgame: postgamePage, music: musicPage, records: recordsPage, capture: capturePage };
const VALID_PAGES = new Set(PAGES.map(p => p.key));

const app = {
  route: null, code: null, page: 'home', store: null, live: null, token: '',
  rooms: [], roomsLoading: false, roomsError: null,
  catalogReady: false, catalogError: null,
  pageState: {},
  roomError: null,
  pendingPageRender: false,
  renderQueued: false,
  pendingForce: false,
  lastSceneEventAt: 0,
  SCENES, PAGES
};
const routeCtx = {};

// 真实音频引擎：全局唯一，跟随当前房间 music.bgm；离开房间即停止
const bgm = createBgm({ now: () => (app.store && app.store.now ? app.store.now() : Date.now()) });
window.__arenaBgm = bgm;
function refreshAudioHint() {
  const el = document.getElementById('mu-audio-hint');
  if (!el) return;
  const a = bgm.getState();
  if (a.blocked) el.textContent = '浏览器已拦截自动播放：点击页面任意位置，或再点一次「播放」启用声音';
  else if (a.error) el.textContent = '音频：' + a.error;
  else if (a.playing) el.textContent = '正在发声 · ' + a.currentTime.toFixed(1) + 's' + (a.duration ? ' / ' + Math.round(a.duration) + 's' : '');
  else if (a.trackId) el.textContent = '已暂停';
  else el.textContent = '';
}
bgm.onChange(refreshAudioHint);
window.__arenaRefreshAudioHint = refreshAudioHint;
try { setInterval(() => { if (bgm.getState().wantPlaying) refreshAudioHint(); }, 500); } catch (e) {}

function normalizePage(p) { return VALID_PAGES.has(p) ? p : 'control'; }
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/').filter(Boolean);
  if (parts[0] === 'room' && parts[1]) {
    return { view: 'room', code: decodeURIComponent(parts[1]).toUpperCase(), page: normalizePage(parts[2]) };
  }
  if (parts[0] === 'openapi') {
    return { view: 'openapi' };
  }
  return { view: 'home' };
}
function go(page, opts = {}) {
  if (app.route && app.route.view === 'room') {
    if (opts.replace) history.replaceState(null, '', '#/room/' + app.code + '/' + page);
    location.hash = '#/room/' + app.code + '/' + page;
  }
}

// ---------- action wrapper ----------
async function act(fn, opts = {}) {
  if (opts.confirm) {
    const c = opts.confirm === true ? { title: '请确认', message: '确定执行此操作吗？' } : opts.confirm;
    const ok = await confirmDialog(Object.assign({ title: '请确认', okText: '确认', danger: true }, c));
    if (!ok) return undefined;
  }
  try {
    const res = await fn();
    if (opts.ok) toast(opts.ok, 'success', 1600);
    if (app.live && !app.live.isWsOpen() && app.store && app.store.status !== 'sse') {
      try { await app.live.refreshHttp(); } catch (e) {}
    }
    return res === undefined ? true : res;
  } catch (e) {
    if (e && e.name === 'AbortError') return undefined;
    const msg = (opts.prefix ? opts.prefix + '：' : '') + (e && e.message ? e.message : String(e));
    toast(msg, 'error', 4600);
    if (opts.onError) { try { opts.onError(e); } catch (_) {} }
    return undefined;
  }
}
function roomApi(path) { return '/api/rooms/' + encodeURIComponent(app.code || '') + path; }

const ctx = {
  app,
  get state() { return app.store ? app.store.state : null; },
  get store() { return app.store; },
  get live() { return app.live; },
  get bgm() { return bgm; },
  get code() { return app.code; },
  get page() { return app.page; },
  get pageState() { return app.pageState; },
  SCENES, PAGES,
  act,
  api: { GET, POST, PATCH, PUT, DEL },
  roomApi,
  rerender: (force = true) => scheduleRender(force),
  go,
  toast, openModal, confirmDialog, copyText, icon,
  switchScene,
  openObsLinks,
  openHelp,
  now: () => (app.store ? app.store.now() : Date.now()),
  setTitle: (t) => { try { document.title = t ? t + ' · ARENA STUDIO' : 'ARENA STUDIO 导播台'; } catch (e) {} }
};
routeCtx.ctx = ctx;

// ---------- scene switching / links ----------
async function switchScene(kind) {
  if (!app.store || !app.store.state) return;
  if (kind === 'event') {
    // Contract SceneKind has no "event": this is a frontend-only overlay poster (/overlay/event).
    // Never send an illegal PUT /scene; just guide the director to the OBS link.
    toast('「赛事信息」是独立扩展画面（/overlay/event），不占用房间直播场景；请在右上角「OBS 链接」中复制使用。', 'info', 4200);
    return;
  }
  await act(() => PUT(roomApi('/scene'), { current: kind }), { prefix: '切换场景失败' });
}
function overlayUrl(kind, params = {}) {
  const q = new URLSearchParams();
  q.set('room', app.code || '');
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  return location.origin + '/overlay/' + kind + '?' + q.toString();
}
function obsUrls() {
  const c = app.code || '';
  const st = app.store && app.store.state;
  const g = st && st.games ? st.games[st.currentGameIndex || 0] : null;
  const sb = (g && g.scoreboard) || {};
  return [
    { key: 'scene', name: '场景画面（推荐 · OBS 主场景）', desc: '跟随导播台当前场景切换，含可选计分板叠加', url: overlayUrl('scene', {}) },
    { key: 'bp', name: 'BP 画面', desc: 'BP 双方禁选 / 倒计时 / 规则条', url: overlayUrl('bp', {}) },
    { key: 'lineup', name: '阵容确认画面', desc: '5v5 对位阵容（交换完成后一次性揭晓）', url: overlayUrl('lineup', {}) },
    { key: 'peak', name: '巅峰对决画面', desc: '逐路揭晓盲选英雄', url: overlayUrl('peak', {}) },
    { key: 'scoreboard', name: '对局画面（计分板 + 数据横幅 + 击杀）', desc: 'OBS「对局画面」场景；叠加于游戏画面之上', url: overlayUrl('scoreboard', { mode: (sb && sb.mode) || 'data', banner: '1', killfeed: '1' }) },
    { key: 'postgame', name: '赛后数据画面', desc: '三页数据（选手 / 资源 / 对位）', url: overlayUrl('postgame', {}) },
    { key: 'mvp', name: 'MVP 画面', desc: '本局最佳选手海报（紫金主题）', url: overlayUrl('mvp', {}) },
    { key: 'starting', name: '首发对阵画面', desc: '双方首发 5 人 + VS', url: overlayUrl('starting', {}) },
    { key: 'beside', name: '赛间画面', desc: '赛间休息信息 / 倒计时', url: overlayUrl('beside', {}) },
    { key: 'match', name: '系列赛比分画面', desc: '系列赛 / 最终比分', url: overlayUrl('match', {}) },
    { key: 'event', name: '赛事信息画面', desc: '赛事信息 / 对阵总览海报', url: overlayUrl('event', {}) }
  ];
}
function copyTextToClipboard(text, okMsg) {
  copyText(text).then(ok => toast(ok ? (okMsg || '已复制到剪贴板') : '复制失败，请手动复制', ok ? 'success' : 'error', 1800));
}
function openObsLinks() {
  if (!app.code) return;
  const links = obsUrls();
  const rows = links.map(l =>
    '<div class="obs-link-row" style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #eef0f2">' +
    '<div style="flex:1;min-width:0"><div style="font-weight:600;font-size:13px">' + esc(l.name) + '</div><div class="tiny muted">' + esc(l.desc) + '</div>' +
    '<input class="input input-sm mono" data-obs-url readonly value="' + esc(l.url) + '" aria-label="' + esc(l.name) + ' 链接" style="margin-top:4px;font-family:var(--mono);font-size:11px" onclick="this.select()"></div>' +
    '<button class="btn btn-sm btn-soft" data-copy-url="' + esc(l.url) + '" aria-label="复制 ' + esc(l.name) + ' 链接" title="复制链接">复制</button></div>').join('');
  const m = openModal({
    title: 'OBS 浏览器源链接 · 房间 ' + app.code,
    width: 760,
    body: '<div class="notice" style="margin-bottom:6px">' + esc('OBS → 添加「浏览器」源：宽 1920 / 高 1080，URL 粘贴下方链接；默认透明底叠加在游戏画面上。数据横幅与击杀提示可在「对局计分」页单独控制。') + '</div>' + rows +
      '<div class="tiny muted" style="margin-top:8px">场景画面 ' + esc(overlayUrl('scene', {})) + ' 会跟随导播台「场景切换」自动变化。</div>',
    footer: '<button class="btn" data-act="close">关闭</button>'
  });
  m.$$('[data-copy-url]').forEach(b => b.addEventListener('click', () => { const u = b.getAttribute('data-copy-url'); copyText(u).then(ok => toast(ok ? '已复制链接' : '复制失败', ok ? 'success' : 'error', 1500)); }));
  m.$('[data-act="close"]').addEventListener('click', () => m.close());
}

// ---------- help ----------
function openHelp() {
  const rows = [
    ['? / F1', '打开 / 关闭本帮助'], ['Alt + 1…9', '切换场景（空白→MVP 依次）'], ['Alt + 0', '切换场景到「系列赛比分」'],
    ['Enter', 'BP：预选 → 锁定当前英雄（搜索命中唯一英雄时先选中）'], ['/', 'BP：聚焦英雄搜索框'], ['Esc', 'BP：清空搜索 / 取消预选'],
    ['Space', 'BP：当前为禁用回合时执行「空 Ban」'], ['Z / Ctrl+Z', 'BP：撤回上一步'], ['Y / Ctrl+Shift+Z', 'BP：重做'],
    ['1…5', 'BP：选择第 1…5 个分路槽位（锁定选人时）'], ['双击英雄', 'BP：直接预选并锁定（以锁定按钮为准）']
  ];
  const h = rows.map(r => '<div class="help-row"><span>' + esc(r[1]) + '</span><span class="kbd">' + esc(r[0]) + '</span></div>').join('');
  const m = openModal({
    title: '快捷键与操作说明', width: 560,
    body: '<div class="help-grid" style="grid-template-columns:1fr">' + h + '</div>' +
      '<div class="tiny muted" style="margin-top:10px">提示：在输入框内输入时快捷键不生效；所有破坏性操作（重置本局、开始下一局、重置赛后数据）都会二次确认。未在接口契约中定义的动作不会发送请求。</div>',
    footer: '<button class="btn btn-primary" data-act="close">知道了</button>'
  });
  m.$('[data-act="close"]').addEventListener('click', () => m.close());
}

// ---------- shell rendering ----------
function buildShell() {
  const root = $('#app');
  if (root.dataset.built === '1') return;
  root.dataset.built = '1';
  root.innerHTML =
    '<a class="skip-link" href="#page">跳到主内容</a>' +
    '<aside class="sidebar" id="sidebar" aria-label="主导航"></aside>' +
    '<div class="main"><div id="topbar"></div><main id="page" class="page-area" tabindex="-1"></main>' +
    '<div class="foot-note" id="foot">ARENA STUDIO · 5v5 MOBA 赛事导播系统 · 本地离线运行</div></div>';
}
const RAIL_LABELS = { control: '控制台', bp: 'BP', lineup: '阵容', score: '计分', postgame: '赛后', peak: '巅峰', music: '音乐', records: '记录', capture: '采集监看', settings: '设置' };
function renderSidebar() {
  const el = $('#sidebar'); if (!el) return;
  const isRoom = app.route && app.route.view === 'room';
  const rootEl = $('#app'); if (rootEl) { rootEl.dataset.shell = isRoom ? 'room' : 'home'; if (isRoom) rootEl.dataset.view = app.page === 'control' ? 'director' : 'room'; else rootEl.removeAttribute('data-view'); }
  let html = '';
  if (!isRoom) {
    el.className = 'sidebar home-side';
    html =
      '<div class="brand brand-home">' +
        '<div class="brand-mark" aria-hidden="true"><span>K</span></div>' +
        '<div class="brand-copy"><div class="brand-name">Arena Studio</div><div class="brand-sub">5v5 MOBA 赛事导播台</div></div>' +
      '</div>' +
      '<div class="game-card" title="当前项目：5v5 MOBA · 峡谷征召">' +
        '<span class="game-ico">王</span>' +
        '<div class="game-copy"><b>5v5 MOBA</b><small>标准征召 · 5v5 竞技</small></div>' +
        '<span class="game-lock">' + icon('shield', 14) + '</span>' +
      '</div>' +
      '<nav class="nav home-nav" aria-label="页面导航">' +
        '<div class="nav-card">' +
          '<div class="nav-group">工作台</div>' +
          '<button class="nav-item" data-nav="home" aria-label="房间管理" title="房间管理">' + icon('overview', 17) + '<span>房间管理</span><i class="nav-dot"></i></button>' +
          '<button class="nav-item" data-nav="new" aria-label="新建房间" title="新建房间">' + icon('plus', 17) + '<span>新建房间</span></button>' +
          '<button class="nav-item" data-nav="openapi" aria-label="开放接口" title="开放接口（PRO）">' + icon('shield', 17) + '<span>开放接口</span><span class="oa-nav-tag">PRO</span></button>' +
        '</div>' +
        '<div class="nav-card">' +
          '<div class="nav-group">帮助与说明</div>' +
          '<button class="nav-item" data-help="1" aria-label="快捷键说明" title="快捷键说明">' + icon('help', 17) + '<span>快捷键说明</span><span class="nav-badge">?</span></button>' +
        '</div>' +
        '<div class="side-feature">' +
          '<div class="side-feature-tag">本地离线运行</div>' +
          '<div class="side-feature-t">从 BP 到 MVP，一套工作台</div>' +
          '<p>禁选、阵容、计分板、赛后数据、高光音乐与采集监看，全部在本机完成，直播画面通过 OBS 浏览器源叠加输出。</p>' +
        '</div>' +
      '</nav>' +
      '<div class="sidebar-foot home-foot">' +
        '<div class="sf-card">' +
          '<div class="sf-status"><span class="sf-dot"></span>本地离线模式</div>' +
      '<div class="sf-row"><span>版本</span><span class="mono">v1.11.1</span></div>' +
      '<div class="brand-ver">ARENA STUDIO · DIRECTOR CONSOLE · v1.11.1</div>' +
        '</div>' +
      '</div>';
  } else {
    el.className = 'sidebar rail';
    const order = ['control', 'bp', 'lineup', 'score', 'postgame', 'peak', 'music', 'records', 'capture', 'settings'];
    let items = '';
    for (const key of order) {
      const meta = PAGES.find(x => x.key === key); if (!meta) continue;
      items += '<button class="nav-item" data-page="' + key + '" aria-label="' + esc(meta.name) + '" title="' + esc(meta.name) + '">' +
        '<span class="rail-ico">' + icon(meta.icon, 19) + '</span><span class="rail-label">' + esc(RAIL_LABELS[key] || meta.name) + '</span></button>';
    }
    html =
      '<div class="rail-head">' +
        '<div class="brand-mark rail-brand" aria-hidden="true"><span>K</span></div>' +
    '<div class="brand-ver rail-ver">v1.11.1</div>' +
      '</div>' +
      '<nav class="nav rail-nav" aria-label="页面导航">' + items + '</nav>' +
      '<div class="rail-foot">' +
        '<button class="rail-btn" data-nav="home" aria-label="返回房间列表" title="返回房间列表">' + icon('overview', 18) + '<span>房间</span></button>' +
        '<button class="rail-btn" data-help="1" aria-label="快捷键说明" title="快捷键说明 (?)">' + icon('help', 18) + '<span>帮助</span></button>' +
        '<div class="rail-code" title="当前房间码">' + esc(app.code || '') + '</div>' +
      '</div>';
  }
  el.innerHTML = html;
  const activeView = app.route ? app.route.view : 'home';
  el.querySelectorAll('.nav-item, .rail-btn').forEach(btn => {
    btn.classList.toggle('active', !!((app.route && app.route.view === 'room' && btn.dataset.page === app.page) || (activeView === 'home' && btn.dataset.nav === 'home') || (activeView === 'openapi' && btn.dataset.nav === 'openapi')));
    btn.addEventListener('click', () => {
      if (btn.dataset.help) { openHelp(); return; }
      if (btn.dataset.nav === 'home') { location.hash = '#/'; return; }
      if (btn.dataset.nav === 'new') { homePage.openNewRoomModal(ctx); return; }
      if (btn.dataset.nav === 'openapi') { location.hash = '#/openapi'; return; }
      if (btn.dataset.page) { const target = '#/room/' + app.code + '/' + btn.dataset.page; if (location.hash === target) { /* force */ } location.hash = target; }
    });
  });
}

function connInfo(status) {
  const map = {
    ws: ['ws', 'WebSocket 已连接'], sse: ['sse', 'SSE 回退模式'], connecting: ['connecting', '连接中…'],
    reconnecting: ['reconnecting', '重连中…'], offline: ['offline', '离线'], idle: ['offline', '未连接']
  };
  return map[status] || map.idle;
}
function countdownInfo(state, now) {
  const cd = state && state.countdown;
  if (!cd) return { visible: false, text: '--:--', running: false, mode: 'countdown' };
  let rem = 0;
  if (cd.running && cd.deadlineAt) rem = Math.max(0, cd.deadlineAt - now);
  else rem = Math.max(0, Number(cd.remainMs) || 0);
  let sec = Math.ceil(rem / 1000);
  if (cd.mode === 'countup') sec = Math.max(0, (Number(cd.totalSec) || 0) - sec);
  return { visible: !!cd.visible, text: fmtClock(sec), running: !!cd.running, mode: cd.mode || 'countdown', title: cd.title || '' };
}

function renderTopbar() {
  const el = $('#topbar'); if (!el) return;
  const st = app.store && app.store.state;
  if (!app.code) { el.innerHTML = ''; return; }
  const conn = connInfo(app.store ? app.store.status : 'idle');
  const score = (st && st.match && st.match.scoreBySide) || { blue: 0, red: 0 };
  const game = st && st.games ? st.games[Math.min(st.currentGameIndex || 0, st.games.length - 1)] : null;
  const gameNo = game ? (game.number || ((st.currentGameIndex || 0) + 1)) : 1;
  const bo = (st && st.bo) || 1;
  const blueTeam = st && st.teams ? st.teams.blue : null;
  const redTeam = st && st.teams ? st.teams.red : null;
  const curScene = st && st.scene ? st.scene.current : null;
  const cd = countdownInfo(st, ctx.now());
  let html = '<div class="tb-row tb-main-row">' +
    '<div class="tb-room">' +
    '<button class="code-chip" id="tb-code" aria-label="复制房间码" title="点击复制房间码">' + esc(app.code) + '</button>' +
    '<div style="min-width:0"><div class="tb-title" title="' + esc((st && st.name) || '') + '">' + esc((st && st.name) || '加载中…') + '</div>' +
    '<div class="tb-sub">' + esc((st && st.eventName) || '') + (st && st.stage ? ' · ' + esc(st.stage) : '') + '</div></div></div>' +
    '<span class="conn ' + conn[0] + '" id="tb-conn" role="status"><span class="dot"></span>' + esc(conn[1]) + '</span>' +
    '<span class="rev-chip" id="tb-rev" title="房间状态 revision">rev ' + esc(app.store ? app.store.revision : 0) + '</span>' +
    '<div class="tb-score" title="系列赛大比分">' +
    '<span class="ts-blue">' + esc(blueTeam ? (blueTeam.shortName || blueTeam.name) : '蓝方') + '</span><b>' + esc(score.blue || 0) + '</b><span class="dim">:</span><b>' + esc(score.red || 0) + '</b><span class="ts-red">' + esc(redTeam ? (redTeam.shortName || redTeam.name) : '红方') + '</span></div>' +
    '<span class="tag tag-accent">第 ' + esc(gameNo) + ' 局 / BO' + esc(bo) + '</span>' +
    (game && game.isTiebreaker ? '<span class="tag tag-warn">巅峰对决</span>' : '') +
    (game && game.phase ? '<span class="tag">' + esc(({ pending: '待开始', bp: 'BP 中', playing: '进行中', finished: '已结束' })[game.phase] || game.phase) + '</span>' : '') +
    '<div class="tb-spacer"></div>' +
    '<button class="btn btn-sm" id="tb-copy-obs" aria-label="复制当前场景 OBS 链接" title="复制「场景画面」OBS 链接">' + icon('copy', 14) + '复制 OBS</button>' +
    '<button class="btn btn-sm" id="tb-obs" aria-label="全部 OBS 链接" title="全部 Overlay OBS 链接">' + icon('link', 14) + 'OBS 链接</button>' +
    '<button class="btn btn-sm btn-ghost" id="tb-help" aria-label="快捷键帮助" title="快捷键帮助 (?)">' + icon('help', 15) + '</button>' +
    '</div>';
  // row 2: scenes + countdown
  html += '<div class="tb-row tb-tools-row"><div class="tb-scenes" role="group" aria-label="场景切换">';
  const sceneShort = { blank: '空白', beside: '赛间', starting: '首发', bp: 'BP', peak: '巅峰对决', lineup: '阵容', scoreboard: '计分板', postgame: '赛后', mvp: 'MVP', match: '比分', event: '赛事信息' };
  for (const s of app.SCENES) {
    html += '<button class="scene-chip' + (curScene === s.key ? ' active' : '') + (s.key === 'event' ? ' preview-only' : '') + '" data-scene="' + s.key + '" aria-label="' + (s.key === 'event' ? '赛事信息（独立扩展画面，不切换房间场景）' : '切换到场景：' + esc(s.name)) + '" title="' + esc(s.key === 'event' ? (s.name + ' · ' + s.desc + '（前端扩展画面，不写入房间场景；请用 OBS 链接）') : (s.name + ' · ' + s.desc)) + '">' + esc(sceneShort[s.key] || s.name) + (curScene === s.key ? '<i class="live-dot"></i>' : '') + '</button>';
  }
  html += '</div><div class="tb-spacer"></div><div class="tb-ctd" role="group" aria-label="倒计时控制">' +
    '<span class="ctd-time' + (cd.visible ? '' : ' off') + '" id="ctd-time" title="' + esc(cd.title || '倒计时') + '">' + esc(cd.visible ? cd.text : '--:--') + '</span>' +
    '<input type="number" id="ctd-sec" min="1" max="3600" value="300" aria-label="倒计时秒数" title="倒计时秒数" data-fk="ctd-sec">' +
    '<input type="text" id="ctd-title" placeholder="标题（可空）" value="' + esc(cd.title || '') + '" aria-label="倒计时标题" title="倒计时标题" data-fk="ctd-title">' +
    '<button class="btn btn-sm btn-primary" id="ctd-start" aria-label="开始倒计时" title="开始倒计时">' + icon('play', 12) + '开始</button>' +
    '<button class="btn btn-sm" id="ctd-pause" aria-label="暂停倒计时" title="暂停倒计时">' + icon('pause', 12) + '暂停</button>' +
    '<button class="btn btn-sm" id="ctd-reset" aria-label="倒计时归零" title="倒计时归零">' + icon('refresh', 12) + '归零</button>' +
    '<button class="btn btn-sm" id="ctd-hide" aria-label="隐藏倒计时" title="隐藏倒计时">' + icon('eye', 12) + '隐藏</button>' +
    '<button class="btn btn-sm btn-dark" id="tb-push" aria-label="推送到直播端" title="推送当前场景（pushCounter +1）">' + icon('send', 12) + '推送</button>' +
    '</div></div>';
  el.innerHTML = html;
  // bindings
  const on = (id, ev, fn) => { const b = document.getElementById(id); if (b) b.addEventListener(ev, fn); };
  on('tb-code', 'click', () => copyTextToClipboard(app.code, '房间码已复制'));
  on('tb-copy-obs', 'click', () => copyTextToClipboard(overlayUrl('scene', {}), '场景画面 OBS 链接已复制'));
  on('tb-obs', 'click', openObsLinks);
  on('tb-help', 'click', openHelp);
  el.querySelectorAll('[data-scene]').forEach(b => b.addEventListener('click', () => switchScene(b.dataset.scene)));
  on('ctd-start', 'click', () => {
    const sec = Number(($('#ctd-sec') || {}).value) || 300;
    const title = ($('#ctd-title') || {}).value || '';
    act(() => POST(roomApi('/countdown'), { action: 'start', seconds: sec, title, mode: 'countdown' }), { prefix: '开始倒计时失败' });
  });
  on('ctd-pause', 'click', () => {
    const cdNow = app.store && app.store.state && app.store.state.countdown;
    const action = cdNow && cdNow.running ? 'pause' : 'resume';
    act(() => POST(roomApi('/countdown'), { action }), { prefix: '倒计时操作失败' });
  });
  on('ctd-reset', 'click', () => act(() => POST(roomApi('/countdown'), { action: 'reset' }), { prefix: '倒计时归零失败' }));
  on('ctd-hide', 'click', () => act(() => POST(roomApi('/countdown'), { action: 'hide' }), { prefix: '隐藏倒计时失败' }));
  on('tb-push', 'click', () => act(() => POST(roomApi('/push'), {}), { ok: '已推送' }));
}

function renderPageLoading() {
  const el = $('#page'); if (!el) return;
  el.className = 'page-area';
  el.innerHTML = '<div class="card card-pad"><div class="loading"><span class="spinner"></span>正在连接房间 ' + esc(app.code || '') + ' …</div></div>';
}
function renderCurrentPage(pageEl, force = false) {
  const st = app.store && app.store.state;
  if (app.page !== 'capture') { try { capturePage.deactivate(); } catch (e) {} }
  if (!st) {
    pageEl.className = 'page-area';
    if (app.roomError) {
      pageEl.innerHTML = '<div class="card card-pad" style="max-width:640px;margin:30px auto;text-align:center"><div style="font-size:32px;margin-bottom:6px">⚠️</div><h3 style="margin-bottom:6px">无法加载房间 ' + esc(app.code) + '</h3><p class="muted" style="margin-bottom:12px">' + esc(app.roomError) + '</p><div class="btn-row" style="justify-content:center"><button class="btn btn-primary" id="room-retry">重试连接</button><button class="btn" id="room-home">返回我的房间</button></div></div>';
      const r = $('#room-retry'); if (r) r.addEventListener('click', () => enterRoom(app.code, true));
      const h = $('#room-home'); if (h) h.addEventListener('click', () => { location.hash = '#/'; });
    } else {
      pageEl.innerHTML = '<div class="card card-pad"><div class="loading"><span class="spinner"></span>正在加载房间数据…</div></div>';
    }
    return;
  }
  const mod = PAGE_MODULES[app.page] || controlPage;
  const snap = captureFocus(pageEl);
  pageEl.className = 'page-area' + (app.page === 'control' || app.page === 'bp' || app.page === 'score' ? '' : '');
  try {
    mod.render(pageEl, ctx);
    ensureA11yHeadings(pageEl);
  } catch (e) {
    console.error('[page render]', app.page, e);
    pageEl.innerHTML = '<div class="card card-pad"><div class="notice error">页面渲染出错：' + esc(e && e.message ? e.message : String(e)) + '</div></div>';
  }
  restoreFocus(pageEl, snap);
}
function ensureA11yHeadings(pageEl) {
  if (!pageEl) return;
  if (!pageEl.querySelector('h1')) {
    const h1 = document.createElement('h1');
    h1.className = 'sr-only';
    h1.textContent = (app.page === 'control' ? '导播控制台' : pageName(app.page)) + (app.code ? ' · 房间 ' + app.code : '');
    pageEl.prepend(h1);
  }
  const hs = Array.from(pageEl.querySelectorAll('h1,h2,h3,h4,h5,h6'));
  let prev = 0;
  for (const h of hs) {
    if (h.classList.contains('sr-only')) { prev = Number(h.tagName.slice(1)); continue; }
    const lvl = Number(h.tagName.slice(1));
    if (prev && lvl > prev + 1) {
      for (let l = prev + 1; l < lvl; l++) {
        const pad = document.createElement('h' + l);
        pad.className = 'sr-only';
        pad.textContent = l === 2 ? '功能分区导航' : '分区';
        h.parentNode.insertBefore(pad, h);
      }
    }
    prev = lvl;
  }
}
function captureFocus(root) {
  const a = document.activeElement;
  if (!a || !root.contains(a)) return null;
  const key = a.getAttribute && a.getAttribute('data-fk');
  if (!key) return null;
  return { key, start: a.selectionStart, end: a.selectionEnd, value: a.value };
}
function restoreFocus(root, snap) {
  if (!snap) return;
  try {
    let el = null;
    root.querySelectorAll('[data-fk]').forEach(e => { if (e.getAttribute('data-fk') === snap.key) el = e; });
    if (el) { el.focus({ preventScroll: true }); if (snap.start !== null && snap.start !== undefined && el.setSelectionRange && /^(text|search|number|url|tel|password)$/.test(el.type || 'text')) { try { el.setSelectionRange(snap.start, snap.end); } catch (e) {} } }
  } catch (e) {}
}

function scheduleRender(force = false) {
  if (force) app.pendingForce = true;
  if (app.renderQueued) return;
  app.renderQueued = true;
  requestAnimationFrame(() => {
    app.renderQueued = false;
    const forceNow = app.pendingForce; app.pendingForce = false;
    if (!app.route || app.route.view !== 'room' || !app.store) return;
    renderSidebar(); renderTopbar();
    const pageEl = $('#page'); if (!pageEl) return;
    const st = app.store && app.store.state;
    if (!st) { renderCurrentPage(pageEl, true); return; }
    const active = document.activeElement;
    const typing = active && pageEl.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !['checkbox', 'radio', 'button', 'submit', 'color', 'file', 'range'].includes((active.type || '').toLowerCase());
    if (typing && !forceNow) {
      app.pendingPageRender = true;
      return;
    }
    app.pendingPageRender = false;
    renderCurrentPage(pageEl, true);
  });
}
function flushPendingPage() {
  if (!app.pendingPageRender) return;
  app.pendingPageRender = false;
  const pageEl = $('#page'); if (!pageEl || !app.route || app.route.view !== 'room' || !app.store) return;
  renderCurrentPage(pageEl, true);
}

// ---------- live wiring ----------
function makeStoreHandler(store) {
  return (type, detail) => {
    if (app.store !== store) return;
    if (type === 'sync' || type === 'patch' || type === 'music') {
      try { const st = store.state; bgm.sync(st && st.music ? st.music.bgm : store.bgm, store.now()); } catch (e) {}
      scheduleRender(false);
    } else if (type === 'presence') {
      // 连接数变化只做局部更新：整页重绘会重建预览 iframe → overlay 重连 → presence 循环
      updateConnDom();
    } else if (type === 'status') {
      scheduleRender(false);
    } else if (type === 'server-error') {
      const msg = (detail && (detail.message || (detail.error && detail.error.message))) || '服务端返回错误';
      toast(msg, 'error');
    }
  };
}
async function enterRoom(code, retry = false) {
  app.roomError = null;
  if (app.live) { try { app.live.stop(); } catch (e) {} }
  const store = createStore();
  app.store = store;
  app.pageState = {};
  const qToken = new URLSearchParams(location.search).get('token');
  const token = qToken || (function () { try { return localStorage.getItem('arena:token:' + code) || localStorage.getItem('arena:token') || ''; } catch (e) { return ''; } })();
  app.token = token;
  if (qToken) { try { localStorage.setItem('arena:token:' + code, qToken); } catch (e) {} }
  store.subscribe(makeStoreHandler(store));
  const live = createLive({ code, role: 'director', token, store });
  app.live = live;
  bgm.start();
  try { bgm.sync(store.bgm, store.now()); } catch (e) {}
  scheduleRender(false);
  try {
    const st = await GET('/api/rooms/' + encodeURIComponent(code) + '/state', { token });
    if (app.store !== store) return;
    if (st && typeof st === 'object') {
      if (!st.code) st.code = code;
      store.setState(st, Date.now(), 'http');
    }
    app.catalogReady = true;
    scheduleRender(true);
  } catch (e) {
    if (app.store !== store) return;
    app.roomError = e && e.message ? e.message : '加载房间失败';
    scheduleRender(true);
  }
  if (app.store === store) live.connect();
}
function teardownLive() {
  try { bgm.stop(); } catch (e) {}
  try { capturePage.deactivate(); } catch (e) {}
  try { openapiPage.deactivate(); } catch (e) {}
  if (app.live) { try { app.live.stop(); } catch (e) {} app.live = null; }
  if (app.store) { app.store = null; }
}

// ---------- routing ----------
async function onRoute() {
  closeAllModals('route');
  const r = parseHash();
  const prevCode = app.code;
  app.route = r;
  if (r.view === 'home') {
    teardownLive(); app.code = null; app.page = 'home'; app.pageState = {};
    buildShell(); renderSidebar(); $('#topbar').innerHTML = '';
    $('#page').className = 'page-area';
    ctx.setTitle('导播台');
    renderHome();
    return;
  }
  if (r.view === 'openapi') {
    teardownLive(); app.code = null; app.page = 'openapi'; app.pageState = {};
    buildShell(); renderSidebar(); $('#topbar').innerHTML = '';
    ctx.setTitle('开放接口');
    renderOpenApi();
    return;
  }
  if (app.code !== r.code || !app.store) {
    teardownLive();
    app.code = r.code; app.page = r.page; app.pageState = {};
    const prevRoute = r;
    buildShell(); renderSidebar(); renderTopbar(); renderPageLoading();
    ctx.setTitle(r.code + ' · ' + r.page);
    await loadCatalog().catch(() => {});
    if (app.route !== r) return;
    await enterRoom(r.code);
    if (app.route !== r) return;
    scheduleRender(true);
    return;
  }
  const changed = app.page !== r.page;
  app.page = r.page;
  if (changed) app.pageState = {};
  buildShell(); renderSidebar(); renderTopbar();
  const pageEl = $('#page'); if (pageEl) { pageEl.scrollTop = 0; }
  ctx.setTitle(r.code + ' · ' + pageName(r.page));
  scheduleRender(true);
}
function pageName(p) { const m = PAGES.find(x => x.key === p); return m ? m.name : p; }

// ---------- home ----------
function normalizeRoomSummary(r) {
  const src = r && typeof r === 'object' ? r : {};
  const sc = src.score || src.scoreBySide || (src.match && src.match.scoreBySide) || {};
  const score = { blue: Number(sc.blue) || 0, red: Number(sc.red) || 0 };
  const status = src.status || (src.match && src.match.state) || 'idle';
  const sceneKey = typeof src.scene === 'string' ? src.scene : ((src.scene && src.scene.current) || '');
  return Object.assign({}, src, {
    score: score, status: status, scene: sceneKey,
    match: Object.assign({}, src.match || {}, { state: status === 'finished' ? 'finished' : status, scoreBySide: score })
  });
}
async function loadRooms() {
  app.roomsLoading = true; app.roomsError = null;
  try {
    const res = await GET('/api/rooms');
    const items = Array.isArray(res) ? res : (res.items || res.rooms || []);
    app.rooms = items.map(normalizeRoomSummary);
  } catch (e) {
    app.roomsError = e && e.message ? e.message : '加载房间列表失败';
    app.rooms = [];
  }
  app.roomsLoading = false;
}
async function renderHome() {
  const pageEl = $('#page'); if (!pageEl) return;
  pageEl.className = 'page-area';
  if (!app.rooms.length && !app.roomsLoading && !app.roomsError) await loadRooms();
  try { homePage.render(pageEl, ctx); } catch (e) { console.error('[home render]', e); pageEl.innerHTML = '<div class="card card-pad"><div class="notice error">页面渲染出错：' + esc(e && e.message ? e.message : String(e)) + '</div></div>'; }
}
ctx.loadRooms = loadRooms;
ctx.renderHome = renderHome;
function renderOpenApi() {
  const pageEl = $('#page'); if (!pageEl) return;
  pageEl.className = 'page-area';
  try { openapiPage.render(pageEl, ctx); } catch (e) { console.error('[openapi render]', e); pageEl.innerHTML = '<div class="card card-pad"><div class="notice error">页面渲染出错：' + esc(e && e.message ? e.message : String(e)) + '</div></div>'; }
}
ctx.renderOpenApi = renderOpenApi;

// ---------- global keyboard ----------
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  if (e.key === 'F1' || (e.key === '?' && !typing)) {
    e.preventDefault(); openHelp(); return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    let idx = -1;
    if (/^[1-9]$/.test(e.key)) idx = Number(e.key) - 1;
    else if (e.key === '0') idx = 9;
    if (idx >= 0 && app.route && app.route.view === 'room' && app.store) {
      const s = app.SCENES[Math.min(idx, 9)];
      if (s && s.key !== 'event') { e.preventDefault(); switchScene(s.key); }
      return;
    }
  }
  if (typing) {
    if (e.key === 'Escape') {
      // allow page-level Esc (BP search blur / preselect clear)
      const mod = PAGE_MODULES[app.page];
      if (mod && mod.onKey) { try { mod.onKey(e, ctx); } catch (err) {} }
    }
    return;
  }
  if (app.route && app.route.view === 'room') {
    const mod = PAGE_MODULES[app.page];
    if (mod && mod.onKey) { try { mod.onKey(e, ctx); } catch (err) { console.error(err); } }
  }
});
// typing protection flush
document.addEventListener('click', () => { if (app.pendingPageRender) setTimeout(flushPendingPage, 0); }, true);
document.addEventListener('focusout', () => { if (app.pendingPageRender) setTimeout(() => { const a = document.activeElement; if (!a || !$('#page') || !$('#page').contains(a)) flushPendingPage(); }, 60); }, true);

// ---------- boot ----------
window.addEventListener('hashchange', () => { onRoute(); });
window.addEventListener('beforeunload', () => { teardownLive(); });
(async function boot() {
  loadCatalog().catch(() => {});
  await onRoute();
  // live ticker: countdown, bp timer/ring, scoreboard clock
  let last = 0;
  function tick(ts) {
    requestAnimationFrame(tick);
    if (ts - last < 80) return; // ~12fps is plenty for 1s clocks and smooth enough for rings
    last = ts;
    try { tickDom(); } catch (e) {}
  }
  requestAnimationFrame(tick);
})();

function tickDom() {
  const store = app.store;
  const st = store && store.state;
  if (!st) return;
  const now = store.now();
  const ctd = document.getElementById('ctd-time');
  if (ctd) {
    const cd = countdownInfo(st, now);
    ctd.textContent = cd.visible ? cd.text : '--:--';
    ctd.classList.toggle('off', !cd.visible);
  }
  // BP timer + ring
  const game = st.games ? st.games[Math.min(st.currentGameIndex || 0, st.games.length - 1)] : null;
  const bp = game && game.bp;
  if (bp && bp.timer) {
    const timer = bp.timer;
    const rem = timer.running && timer.deadlineAt ? Math.max(0, timer.deadlineAt - now) : Math.max(0, Number(timer.remainMs) || 0);
    const sec = Math.ceil(rem / 1000);
    $$('[data-t="bp-timer"]').forEach(el => {
      el.textContent = timer.running || !timer.expired ? fmtClock(sec) : '00:00';
      el.classList.toggle('warn', timer.running && sec <= 5);
      el.classList.toggle('off', !timer.running && !timer.expired);
    });
    $$('[data-t="bp-ring"]').forEach(el => {
      const total = Math.max(1, Number(timer.totalSec) || 1);
      const frac = Math.max(0, Math.min(1, rem / (total * 1000)));
      el.style.setProperty('--p', String(frac));
    });
  }
  // scoreboard clock
  const sb = game && game.scoreboard;
  if (sb && sb.clock) {
    const base = Number(sb.clock.baseSec) || 0;
    const elapsed = sb.clock.running ? base + Math.max(0, (now - (Number(sb.clock.startedAt) || now)) / 1000) : base;
    $$('[data-t="clock"]').forEach(el => { el.textContent = fmtClock(elapsed); });
  }
}

function updateConnDom() {
  const store = app.store; const st = store && store.state; if (!st) return;
  const c = store.connections || st.connections || {};
  $$('[data-t="conn"]').forEach(el => {
    const k = el.getAttribute('data-key');
    el.textContent = String(k ? (c[k] || 0) : 0);
  });
  $$('[data-t="revision"]').forEach(el => { el.textContent = 'revision ' + (store.revision || 0); });
}

// expose a few helpers for page modules
export { ctx };
