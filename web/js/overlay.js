// ARENA STUDIO Overlay bootstrap: routing, theme, live sync, rAF timers, event FX
import { createStore } from './store.js';
import { createLive } from './live.js';
import { loadCatalog } from './heroes.js';
import { build, fmtSec, esc } from './ov-render.js';
import { createBgm } from './bgm.js';

const KINDS = ['scene', 'blank', 'beside', 'starting', 'bp', 'peak', 'lineup', 'scoreboard', 'postgame', 'mvp', 'match', 'event'];
const TEMPLATE_STYLES = ['classic-silver', 'peak-purple', 'warm-gold'];
const ALIASES = { eventinfo: 'event', 'event-info': 'event', 'post-game': 'postgame', peakduel: 'peak' };
const qs = new URLSearchParams(location.search);
const segs = location.pathname.split('/').filter(Boolean); // ['overlay', kind, code?]
let kindRaw = (segs[1] || 'scene').toLowerCase();
kindRaw = ALIASES[kindRaw] || kindRaw;
const kind = KINDS.indexOf(kindRaw) >= 0 ? kindRaw : kindRaw;
let pathCode = segs[2] ? decodeURIComponent(segs[2]) : '';
let roomCode = (qs.get('room') || pathCode || '').toUpperCase();
const token = qs.get('token') || '';
const debug = qs.get('debug') === '1';
const transparent = qs.get('transparent') !== '0';
const mute = qs.get('mute') === '1';
const scaleParam = Math.max(0.25, Math.min(2, Number(qs.get('scale')) || 1));
const transport = qs.get('transport') || '';
const styleParam = (qs.get('style') || '').toLowerCase();

const stage = document.getElementById('stage');
const content = document.getElementById('content');
const fxLayer = document.getElementById('fx-layer');
const transition = document.getElementById('transition');
const offline = document.getElementById('offline');
const debugbar = document.getElementById('debugbar');
const scaler = document.getElementById('scaler');
const tokensLink = document.getElementById('theme-tokens');

const store = createStore();
const bgmOn = qs.get('mute') !== '1';
const bgm = createBgm({ now: () => store.now() });
window.__arenaBgm = bgm;
if (!transparent) document.body.classList.add('ov-solid');
scaler.style.transform = 'scale(' + scaleParam + ')';
document.documentElement.classList.toggle('ov-debug', debug);
if (mute) document.body.classList.add('ov-mute');
stage.setAttribute('data-kind', kind);
if (!roomCode) {
  offline.classList.remove('hidden');
  document.getElementById('offline-title').textContent = '缺少房间码';
  document.getElementById('offline-sub').textContent = '请在 URL 中提供 ?room=CODE';
}
offline.classList.add('show');

let live = null;
let renderQueued = false;
let lastHtml = '';
let prevScene = null;
let prevRevealed = {};
let prevBpSeen = null;
let bpNewSet = { picks: { blue: [], red: [] }, bans: { blue: [], red: [] } };
let lastRevealLane = null;
let lastRevealAt = 0;
let lastPeakActive = false;
let currentCssTheme = '';
let currentRawTheme = '';
let autoTimer = null;
let autoPage = null;
let autoScene = null;
let frameCount = 0;

const timers = { bp: null, countdown: null, clock: null };
const preloaded = new Set();
const cache = { bpTimer: [], bpRing: [], bpState: [], clock: [], besideTimer: [], besideRing: [], kf: [], fx: [] };
const env = { kind: kind, query: qs, now: Date.now(), page: null, lastRevealLane: null, lastRevealAt: 0, baseKind: kind };

function nowMs() { return Date.now() + (store.serverOffset || 0); }
function mapStyle(s) {
  if (!s) return '';
  const v = String(s).toLowerCase();
  if (TEMPLATE_STYLES.indexOf(v) >= 0) return v;
  if (v === 'theme-finals-dark' || v === 'theme-summer' || v === 'theme-spring' || v === 'theme-challenger' || v === 'theme-obsidian' || v === 'theme-azure' || v === 'theme-amber' || v === 'theme-jade' || v === 'theme-crimson' || v === 'theme-cobalt') return 'classic-silver';
  return '';
}
function effectiveBaseKind() {
  const st = store.state;
  if (kind === 'scene') return (st && st.scene && st.scene.current) || 'blank';
  return kind;
}
function resolveStyle() {
  // Priority (contract §11 / §7): ?style= query > room style.perScene[scene] > style.theme > built-in default
  let s = mapStyle(styleParam);
  if (s) return s;
  const bk = effectiveBaseKind();
  const st = store.state;
  const rs = (st && st.style && typeof st.style === 'object') ? st.style : null;
  if (rs) {
    const ps = rs.perScene && typeof rs.perScene === 'object' ? rs.perScene : null;
    const v = ps ? ps[bk] : '';
    if (v && String(v).toLowerCase() !== 'follow') {
      s = mapStyle(v);
      if (s) return s;
    }
    s = mapStyle(rs.theme);
    if (s) return s;
  }
  return (bk === 'peak' || bk === 'mvp') ? 'peak-purple' : 'classic-silver';
}
function resolveRawTheme() {
  // 与 resolveStyle 相同的优先级，但保留原始主题 id（theme-* 等），供主题视觉变体使用。
  const sp = (styleParam || '').trim().toLowerCase();
  if (sp && mapStyle(sp)) return sp;
  const st = store.state;
  const bk = effectiveBaseKind();
  const rs = (st && st.style && typeof st.style === 'object') ? st.style : null;
  if (rs) {
    const ps = rs.perScene && typeof rs.perScene === 'object' ? rs.perScene : null;
    const v = ps ? ps[bk] : '';
    if (v && String(v).toLowerCase() !== 'follow' && mapStyle(v)) return String(v).toLowerCase();
    if (rs.theme && mapStyle(rs.theme)) return String(rs.theme).toLowerCase();
  }
  return (bk === 'peak' || bk === 'mvp') ? 'peak-purple' : 'classic-silver';
}
function applyTheme(force) {
  const theme = resolveStyle();
  const raw = resolveRawTheme();
  if (theme === currentCssTheme && raw === currentRawTheme && !force) return;
  currentCssTheme = theme;
  currentRawTheme = raw;
  env.stageTheme = raw;
  stage.setAttribute('data-theme', theme);
  stage.setAttribute('data-stage-theme', raw);
  if (tokensLink) tokensLink.setAttribute('href', '/assets/templates/' + theme + '/tokens.css');
}
function showOffline(title, sub) {
  offline.classList.remove('hidden');
  offline.classList.add('show');
  if (title) document.getElementById('offline-title').textContent = title;
  if (sub !== undefined) document.getElementById('offline-sub').textContent = sub;
  document.getElementById('offline-code').textContent = roomCode ? ('ROOM · ' + roomCode) : '';
  if (!lastHtml) content.innerHTML = '';
}
function hideOffline() { offline.classList.add('hidden'); offline.classList.remove('show'); }

// ---------- render ----------
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(doRender);
}
function clearAuto() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
}
function setupPostgameAuto(st, game) {
  const q = qs;
  const activePage = kind === 'postgame' || (kind === 'scene' && st.scene && st.scene.current === 'postgame');
  const pageQ = q.get('page');
  const fixedPage = (pageQ === 'players' || pageQ === 'resources' || pageQ === 'matchup') ? pageQ : null;
  const autoOn = q.get('auto') === '1' && activePage && !fixedPage;
  const rotateSec = Math.max(3, Math.min(60, Number(q.get('rotateSec')) || 8));
  const gameKey = st.code + '|' + (st.currentGameIndex || 0) + '|' + (game && game.postgame ? game.postgame.updatedAt : '');
  if (!autoOn) { clearAuto(); autoPage = null; autoScene = null; }
  else {
    if (autoTimer && autoScene === gameKey) return;
    clearAuto(); autoScene = gameKey;
    autoPage = (game && game.postgame && game.postgame.tab) || 'players';
    autoTimer = setInterval(function () {
      const stt = store.state; if (!stt) return;
      const g = (stt.games || [])[stt.currentGameIndex || 0] || {};
      const pg = g.postgame || {};
      const order = ['players', 'resources', 'matchup'];
      let valid = order.slice();
      if (pg.validation && pg.validation.readyPages) {
        const rp = pg.validation.readyPages;
        const v = order.filter(function (p) { return rp[p] || (p === 'matchup' && rp.players); });
        if (v.length) valid = v;
      }
      const idx = valid.indexOf(autoPage);
      autoPage = valid[(idx + 1) % valid.length];
      env.page = autoPage;
      scheduleRender();
    }, rotateSec * 1000);
  }
}
function doRender() {
  renderQueued = false;
  const st = store.state;
  applyTheme();
  if (!st) { if (!roomCode) return; return; }
  const game = (st.games || [])[st.currentGameIndex || 0] || { number: 1, bp: {}, peak: {}, lineup: {}, scoreboard: {}, postgame: {}, mvp: {} };
  env.now = nowMs();
  env.lastRevealLane = lastRevealLane;
  env.lastRevealAt = lastRevealAt;
  env.page = env.page || autoPage || null;
  const baseKind = effectiveBaseKind();
  env.baseKind = baseKind;
  stage.setAttribute('data-base-kind', baseKind || 'blank');
  stage.classList.toggle('ov-fullbg', baseKind === 'bp' || baseKind === 'lineup' || baseKind === 'peak');
  stage.classList.toggle('ov-bp', baseKind === 'bp');
  stage.classList.toggle('ov-arena', baseKind === 'bp' || baseKind === 'lineup' || baseKind === 'peak' || baseKind === 'postgame' || baseKind === 'mvp' || baseKind === 'starting' || baseKind === 'beside' || baseKind === 'match' || baseKind === 'event');
  // BP：只给「本次状态变化新落位」的英雄/禁用位打动画标记，避免无关刷新让整板重播入场动画
  if (baseKind === 'bp') {
    const nbpo = (game && game.bp) || {};
    const seenBp = { picks: { blue: ['', '', '', '', ''], red: ['', '', '', '', ''] }, bans: { blue: ['', '', '', '', ''], red: ['', '', '', '', ''] } };
    const freshBp = { picks: { blue: [], red: [] }, bans: { blue: [], red: [] } };
    let bpChanged = prevBpSeen === null;
    const nbanSeen = Math.max(0, Math.min(5, Number(nbpo.rule && nbpo.rule.banCount) || Number(st.rules && st.rules.banCount) || 0));
    ['blue', 'red'].forEach(function (side) {
      for (let i = 0; i < 5; i++) {
        const id = (((nbpo.picks && nbpo.picks[side]) || [])[i] || {}).heroId || '';
        seenBp.picks[side][i] = id;
        const old = prevBpSeen ? prevBpSeen.picks[side][i] : '';
        if (id !== old) { bpChanged = true; if (id) freshBp.picks[side].push(i); }
      }
      for (let i = 0; i < 5; i++) {
        const id = i < nbanSeen ? ((((nbpo.bans && nbpo.bans[side]) || [])[i]) || {}).heroId || '' : '';
        seenBp.bans[side][i] = id;
        const old = prevBpSeen ? (prevBpSeen.bans[side][i] || '') : '';
        if (id !== old) { bpChanged = true; if (id) freshBp.bans[side].push(i); }
      }
    });
    prevBpSeen = seenBp;
    if (bpChanged) bpNewSet = freshBp;
    env.bpNew = bpNewSet;
  } else {
    env.bpNew = null;
  }
  // detect peak reveals for pop animation
  const pk = (game && game.peak && game.peak.slots) || { blue: {}, red: {} };
  const nowRev = {};
  ['blue', 'red'].forEach(function (s) { Object.keys(pk[s] || {}).forEach(function (l) { if (pk[s][l] && pk[s][l].revealed) nowRev[s + ':' + l] = true; }); });
  if (baseKind === 'peak' || kind === 'peak') {
    for (const k in nowRev) { if (!prevRevealed[k]) { lastRevealLane = k.split(':')[1]; lastRevealAt = nowMs(); } }
    for (const k in prevRevealed) { if (!nowRev[k] && lastRevealAt && nowMs() - lastRevealAt > 9000) {} }
  }
  prevRevealed = nowRev;
  env.lastRevealLane = lastRevealLane; env.lastRevealAt = lastRevealAt;
  let html;
  html = build(kind, st, env);
  // scene transition handling
  const cur = st.scene && st.scene.current;
  const sceneChanged = kind === 'scene' && prevScene !== null && prevScene !== cur;
  const baseChanged = kind !== 'scene' && prevScene !== null && prevScene !== baseKind;
  if (kind === 'scene' && prevScene === null) prevScene = cur;
  if (kind === 'scene') prevScene = cur;
  if (html !== lastHtml) {
    lastHtml = html;
    content.innerHTML = html;
    content.classList.remove('scene-enter');
    if (sceneChanged || baseChanged || kind === 'scene') {
      if (qs.get('transition') !== '0' && !debug) {
        content.classList.add('scene-enter');
        if (kind === 'scene' && st.scene) {
          const tr = st.scene.transition || 'fade';
          if (tr !== 'none' && transition) {
            transition.className = 'transition run ' + tr;
            setTimeout(function () { transition.className = 'transition'; }, 700);
          }
        }
      }
    }
    afterRender(st, game);
  }
  // postgame auto
  setupPostgameAuto(st, game);
  hideOffline();
  updateDebug(st);
  // scene kind theme may depend on new cur
  applyTheme();
}
function afterRender(st, game) {
  // cached timer/effect nodes
  cache.bpTimer = Array.prototype.slice.call(content.querySelectorAll('[data-ov="bp-timer"]'));
  cache.bpRing = Array.prototype.slice.call(content.querySelectorAll('[data-ov="bp-ring"]'));
  cache.bpState = Array.prototype.slice.call(content.querySelectorAll('[data-ov="bp-timer-state"]'));
  cache.clock = Array.prototype.slice.call(content.querySelectorAll('[data-ov="clock"], [data-ov="clock-mini"]'));
  cache.besideTimer = Array.prototype.slice.call(content.querySelectorAll('[data-ov="beside-timer"]'));
  cache.besideRing = Array.prototype.slice.call(content.querySelectorAll('[data-ov="beside-ring"]'));
  cache.kf = Array.prototype.slice.call(content.querySelectorAll('.kf-item[data-expire]'));
  cache.fx = Array.prototype.slice.call(content.querySelectorAll('[data-until]'));
  // videos
  const vids = content.querySelectorAll('video');
  for (let i = 0; i < vids.length; i++) {
    const v = vids[i];
    try { v.muted = true; v.playsInline = true; if (qs.get('video') !== '0') { const p = v.play(); if (p && p.catch) p.catch(function () {}); } } catch (e) {}
  }
  // preload avatar images not yet seen
  const imgs = content.querySelectorAll('img');
  let added = 0;
  for (let i = 0; i < imgs.length && added < 30; i++) {
    const s = imgs[i].getAttribute('src');
    if (!s || preloaded.has(s)) continue;
    preloaded.add(s); added++;
    const im = new Image(); im.src = s;
    im.onload = function () { try { applyTheme(); scheduleRender(); } catch (e) {} };
  }
  // hero catalog related fallback retrigger when names were unresolved
  if (!catalogReady && !catalogRequested) loadHeroCatalog();
}
let catalogReady = false, catalogRequested = false;
function loadHeroCatalog() {
  if (catalogRequested) return;
  catalogRequested = true;
  loadCatalog().then(function () { catalogReady = true; lastHtml = ''; scheduleRender(); }).catch(function () { catalogRequested = false; setTimeout(function () { loadHeroCatalog(); }, 4000); });
}

// ---------- timer math ----------
function remainOf(t, now) {
  if (!t) return 0;
  const total = Math.max(0, Number(t.totalSec) || 0) * 1000;
  if (t.running && t.deadlineAt) return Math.max(0, Math.min(total || Number.MAX_SAFE_INTEGER, Number(t.deadlineAt) - now));
  if (t.running && t.remainMs) return Math.max(0, Number(t.remainMs));
  let rem = Number(t.remainMs);
  if (!isFinite(rem) && t.expired) rem = 0;
  if (!isFinite(rem)) rem = total;
  return Math.max(0, Math.min(total || rem, rem));
}
function tick(ts) {
  requestAnimationFrame(tick);
  const st = store.state;
  if (!st) return;
  const now = nowMs();
  frameCount++;
  const game = (st.games || [])[st.currentGameIndex || 0] || {};
  const bp = game.bp || {};
  const timer = timers.bp || bp.timer || null;
  // bp timer + ring
  const totalMs = Math.max(1, (Number(timer && timer.totalSec) || Number((bp.rule && bp.rule.bpSeconds) || (st.rules && st.rules.bpSeconds) || 30)) * 1000);
  let rem = timer ? remainOf(timer, now) : totalMs;
  const secs = Math.ceil(rem / 1000);
  const txt = fmtSec(secs);
  const pct = Math.max(0, Math.min(100, rem / totalMs * 100));
  for (let i = 0; i < cache.bpTimer.length; i++) { const el = cache.bpTimer[i]; if (el.textContent !== txt) el.textContent = txt; el.classList.toggle('warn', !!(timer && timer.running && secs <= 5)); }
  const bpPhase = bp.phase || 'idle';
  const bpState = (bpPhase === 'idle' || bpPhase === 'done' || bpPhase === 'swapping') ? 'idle' : (!timer ? 'paused' : (timer.running ? (secs <= 0 ? 'expired' : 'running') : ((timer.expired || (Number(timer.remainMs) === 0 && Number(timer.totalSec) > 0)) ? 'expired' : 'paused')));
  const bpStateText = ({ idle: '未计时', running: '计时中', expired: '已超时 · 请导播处理', paused: '已暂停' })[bpState];
  for (let i = 0; i < cache.bpRing.length; i++) { const el = cache.bpRing[i]; el.style.setProperty('--p', pct.toFixed(1)); el.classList.toggle('warn', !!(timer && timer.running && secs <= 5)); el.classList.toggle('is-expired', bpState === 'expired'); }
  for (let i = 0; i < cache.bpState.length; i++) { const el = cache.bpState[i]; if (el.textContent !== bpStateText) el.textContent = bpStateText; el.className = 'bp-timer-state is-' + bpState; }
  // scoreboard clock
  const sb = game.scoreboard || {};
  const clk = timers.clock || sb.clock || { running: false, baseSec: 0, startedAt: 0 };
  let elapsed = Number(clk.baseSec) || 0;
  if (clk.running && clk.startedAt) elapsed += Math.max(0, (now - Number(clk.startedAt)) / 1000);
  if (elapsed < 0) elapsed = 0;
  const ctxt = fmtSec(elapsed);
  for (let i = 0; i < cache.clock.length; i++) { const el = cache.clock[i]; if (el.textContent !== ctxt) el.textContent = ctxt; }
  // countdown (beside)
  if (cache.besideTimer.length || cache.besideRing.length) {
    const cd = timers.countdown || st.countdown || {};
    let crem = 0;
    if (cd.running && cd.deadlineAt) crem = Math.max(0, Number(cd.deadlineAt) - now);
    else crem = Math.max(0, Number(cd.remainMs) || 0);
    if (cd.mode === 'countup') crem = Math.max(0, (Number(cd.totalSec) || 0) * 1000 - crem);
    const csec = Math.ceil(crem / 1000);
    const ctxt2 = fmtSec(csec);
    for (let i = 0; i < cache.besideTimer.length; i++) { if (cache.besideTimer[i].textContent !== ctxt2) cache.besideTimer[i].textContent = ctxt2; }
    const ctotal = Math.max(1, (Number(cd.totalSec) || 1) * 1000);
    const cpct = Math.max(0, Math.min(100, crem / ctotal * 100));
    for (let i = 0; i < cache.besideRing.length; i++) cache.besideRing[i].style.setProperty('--p', cpct.toFixed(1));
  }
  // killfeed expiry
  for (let i = 0; i < cache.kf.length; i++) {
    const el = cache.kf[i]; const exp = Number(el.getAttribute('data-expire')) || 0;
    if (exp && now > exp && el.style.display !== 'none') el.style.display = 'none';
  }
  // effects expiry
  for (let i = 0; i < cache.fx.length; i++) {
    const el = cache.fx[i]; const until = Number(el.getAttribute('data-until')) || 0;
    if (until && now > until && el.style.display !== 'none') el.style.display = 'none';
  }
  if (debug && frameCount % 20 === 0) updateDebug(st);
}
function updateDebug(st) {
  if (!debug || !st) return;
  debugbar.classList.remove('hidden');
  const mode = resolveStyle();
  debugbar.textContent = 'kind=' + kind + (kind === 'scene' ? (' → ' + ((st.scene && st.scene.current) || 'blank')) : '') +
    ' · room=' + st.code + ' · rev=' + (st.revision || store.revision || 0) + ' · ' + store.status + ' · style=' + mode +
    ' · transport=' + (live && live.isWsOpen() ? 'ws' : (live && live.es ? 'sse' : store.status)) + ' · ' + scaleParam + 'x';
}

// ---------- live events ----------
function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function fetchState() {
  if (!roomCode) return;
  try {
    const res = await fetch('/api/rooms/' + encodeURIComponent(roomCode) + '/state', { headers: { 'Accept': 'application/json' }, cache: 'no-store' });
    if (!res.ok) {
      if (!store.state) showOffline(res.status === 404 ? '房间不存在' : '读取房间失败（' + res.status + '）', '房间 ' + roomCode);
      return;
    }
    const data = await res.json();
    store.setState(data, Date.now(), 'http');
    scheduleRender();
  } catch (e) {
    if (!store.state) showOffline('等待导播台数据…', '连接服务中');
  }
}
let fxTimer = null;
function flashFx(text, cls) {
  if (debug) return;
  if (!fxLayer) return;
  const el = document.createElement('div');
  el.className = 'ov-flash ' + (cls || '');
  el.innerHTML = '<span>' + esc(text || '') + '</span>';
  fxLayer.appendChild(el);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1100);
}
function onPatch(detail) {
  const ev = detail && detail.event;
  const type = (ev && (ev.type || ev.event || ev)) || (typeof ev === 'string' ? ev : '');
  const t = String(type || '');
  if (t === 'peak.reveal' || t === 'peak.set') flashFx(t === 'peak.reveal' ? '揭晓' : '', 'gold');
  else if (t === 'lineup.update') flashFx('', 'soft');
  else if (t === 'result.recorded' || t === 'match.finish') flashFx('', 'win');
  else if (t === 'mvp.update') flashFx('', 'gold');
  else if (t === 'bp.lock' || t === 'bp.ban') flashFx('', 'soft');
  // schedule render
  scheduleRender();
}
function onTimer(msg) {
  if (!msg) return;
  // Compact timer messages omit fields that are static in state (totalSec, mode...);
  // merge with the latest state snapshot so the overlay keeps full precision.
  const st = store.state || {};
  const game = (st.games || [])[st.currentGameIndex || 0] || {};
  if (msg.bp) timers.bp = Object.assign({}, (game.bp && game.bp.timer) || {}, msg.bp);
  if (msg.countdown) timers.countdown = Object.assign({}, st.countdown || {}, msg.countdown);
  if (msg.clock) timers.clock = Object.assign({}, (game.scoreboard && game.scoreboard.clock) || {}, msg.clock);
  // if timer arrives without state for bp? values still read from cached rules; no re-render required
}
function onSync() {
  timers.bp = null; timers.countdown = null; timers.clock = null;
  prevRevealed = {};
  prevBpSeen = null;
  scheduleRender();
}
function startLive() {
  if (!roomCode) return;
  if (live) { try { live.stop(); } catch (e) {} }
  live = createLive({ code: roomCode, role: 'overlay', token: token, store: store, onFatal: function () {
    if (!store.state) showOffline('实时连接不可用', '将自动重试…');
  } });
  if (transport === 'sse') { try { live.useSse(); } catch (e) {} }
  live.connect();
}
store.subscribe(function (type, detail) {
  if (type === 'sync' || type === 'patch' || type === 'music') {
    try { if (bgmOn) bgm.sync(store.state && store.state.music ? store.state.music.bgm : store.bgm, store.now()); } catch (e) {}
  }
  if (type === 'sync') onSync();
  else if (type === 'patch') { timers.bp = null; timers.countdown = null; onPatch(detail); }
  else if (type === 'timer') onTimer(detail);
  else if (type === 'status') { if (detail && detail.status) {} updateDebug(store.state); }
  else if (type === 'server-error') { /* ignore for overlay; reconnect handled by live */ }
});
document.addEventListener('visibilitychange', function () {
  if (!document.hidden && live) { if (store.status === 'offline' || store.status === 'reconnecting') { try { live.reconnectNow(); } catch (e) {} } scheduleRender(); }
});

// ---------- boot ----------
(async function boot() {
  if (roomCode) showOffline('等待导播台数据…', '房间 ' + roomCode);
  applyTheme(true);
  if (roomCode) {
    loadHeroCatalog();
    await fetchState();
    startLive();
    // safety: if nothing arrives in 8s and no state, surface message
    setTimeout(function () { if (!store.state) showOffline('暂无数据', '请在导播台创建房间并切到本画面（' + roomCode + '）'); }, 8000);
  }
  requestAnimationFrame(tick);
})();
