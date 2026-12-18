// ARENA STUDIO — 真实音频播放引擎（BGM）。浏览器 <audio> 实际播放，跟随房间状态 music.bgm 同步。
// 支持内置 8 首原创配乐（/assets/music/*.mp3）。
// 本文件不引入任何外链，曲库地址仅来自同源 /api/catalog/music。

const BUILTIN_FALLBACK = {
  'bp-tension': '/assets/music/01-bp-tension.mp3', 'pick-confirm': '/assets/music/02-pick-confirm.mp3',
  'prematch-intro': '/assets/music/03-prematch-intro.mp3', 'ingame-loop': '/assets/music/04-ingame-loop.mp3',
  'victory': '/assets/music/05-victory.mp3', 'mvp-award': '/assets/music/06-mvp-award.mp3',
  'intermission': '/assets/music/07-intermission.mp3', 'peak-duel': '/assets/music/08-peak-duel.mp3',
};

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export function createBgm(opts = {}) {
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = 0.6;
  const urls = new Map(Object.entries(BUILTIN_FALLBACK));
  let catalogState = 'idle'; // idle|loading|done|failed
  let catalogPromise = null;
  let curId = null;
  let curSrc = '';
  let wantPlaying = false;
  let pendingSeek = null;
  let blocked = false;
  let lastError = '';
  let endedSig = null;
  let lastBgm = null;
  let tickTimer = null;
  let stopped = false;
  const listeners = new Set();
  const api = { audio, onchange: null };

  function emit() {
    const st = getState();
    for (const fn of listeners) { try { fn(st); } catch (e) {} }
    if (typeof api.onchange === 'function') { try { api.onchange(st); } catch (e) {} }
  }
  function getState() {
    let dur = NaN;
    try { dur = audio.duration; } catch (e) {}
    return {
      trackId: curId, src: curSrc, wantPlaying, playing: !audio.paused && !audio.ended,
      currentTime: Number(audio.currentTime) || 0, duration: isFinite(dur) ? dur : 0,
      volume: audio.volume, loop: !!audio.loop, blocked, error: lastError, readyState: audio.readyState, catalog: catalogState,
    };
  }
  async function loadCatalogs() {
    if (catalogState === 'done') return;
    if (catalogPromise) return catalogPromise;
    catalogState = 'loading';
    catalogPromise = (async () => {
      try {
        const r1 = await fetch('/api/catalog/music', { headers: { Accept: 'application/json' } });
        if (r1.ok) {
          const j = await r1.json();
          for (const t of (j && j.items) || []) { if (t && t.id && t.url) urls.set(t.id, t.url); }
        }
      } catch (e) {}
      catalogState = 'done';
    })();
    await catalogPromise;
    emit();
  }
  function desiredSec(bgm, nowMs) {
    if (!bgm) return 0;
    let ms = Number(bgm.positionMs) || 0;
    if (bgm.playing && bgm.startedAt != null) ms += Math.max(0, nowMs - Number(bgm.startedAt));
    return Math.max(0, ms / 1000);
  }
  function clampSeek(sec) {
    let dur = NaN;
    try { dur = audio.duration; } catch (e) {}
    if (isFinite(dur) && dur > 0) return clamp(sec, 0, Math.max(0, dur - 0.05));
    return Math.max(0, sec);
  }
  function applySeek(sec) {
    if (audio.readyState >= 1) { try { audio.currentTime = clampSeek(sec); } catch (e) {} }
    else pendingSeek = sec;
  }
  let unlockArmed = false;
  function unlock() {
    if (!blocked) return;
    blocked = false; emit();
    if (wantPlaying && !audio.ended) tryPlay();
  }
  function armUnlock() {
    if (unlockArmed || typeof document === 'undefined') return;
    unlockArmed = true;
    const once = () => {
      unlockArmed = false;
      try { document.removeEventListener('pointerdown', once, true); } catch (e) {}
      try { document.removeEventListener('keydown', once, true); } catch (e) {}
      try { document.removeEventListener('touchstart', once, true); } catch (e) {}
      unlock();
    };
    document.addEventListener('pointerdown', once, true);
    document.addEventListener('keydown', once, true);
    document.addEventListener('touchstart', once, true);
  }
  function tryPlay() {
    if (stopped || !curSrc) return;
    let p;
    try { p = audio.play(); } catch (e) { lastError = (e && e.message) || String(e); emit(); return; }
    if (p && typeof p.then === 'function') {
      p.then(() => { if (blocked) { blocked = false; emit(); } }).catch((err) => {
        const name = err && err.name;
        if (name === 'NotAllowedError') { blocked = true; armUnlock(); emit(); }
        else if (name !== 'AbortError') { lastError = (err && err.message) || String(err); emit(); }
      });
    }
  }
  function onMeta() {
    if (pendingSeek != null) { const s = pendingSeek; pendingSeek = null; applySeek(s); }
    if (wantPlaying && !audio.ended) tryPlay();
  }
  audio.addEventListener('loadedmetadata', onMeta);
  audio.addEventListener('canplay', () => { if (wantPlaying && audio.paused && !audio.ended) tryPlay(); });
  audio.addEventListener('error', () => { if (curSrc) { lastError = '音频加载失败（格式不支持或文件缺失）'; emit(); } });
  audio.addEventListener('pause', emit);
  audio.addEventListener('play', emit);
  audio.addEventListener('playing', emit);
  audio.addEventListener('ended', () => { if (!audio.loop) { endedSig = lastBgm ? (lastBgm.trackId + '|' + lastBgm.startedAt + '|' + lastBgm.positionMs) : 'ended'; } emit(); });
  audio.addEventListener('volumechange', emit);

  function ensureTicker() {
    if (tickTimer || typeof setInterval !== 'function') return;
    tickTimer = setInterval(() => {
      if (stopped || !wantPlaying || !lastBgm || audio.paused || audio.ended || audio.readyState < 2) return;
      const want = clampSeek(desiredSec(lastBgm, nowFn()));
      if (Math.abs(audio.currentTime - want) > 1.6) { try { audio.currentTime = want; } catch (e) {} }
    }, 2000);
  }

  api.sync = function sync(bgm, nowMs) {
    if (stopped || typeof Audio === 'undefined') return getState();
    const now = typeof nowMs === 'number' ? nowMs : nowFn();
    lastBgm = bgm && bgm.trackId ? bgm : null;
    if (!lastBgm) {
      if (curSrc) { try { audio.pause(); } catch (e) {} audio.removeAttribute('src'); try { audio.load(); } catch (e) {} curId = null; curSrc = ''; wantPlaying = false; endedSig = null; blocked = false; lastError = ''; emit(); }
      return getState();
    }
    const id = lastBgm.trackId;
    const src = urls.get(id) || null;
    const want = clamp(lastBgm.volume === undefined ? 0.6 : Number(lastBgm.volume), 0, 1);
    if (Math.abs(audio.volume - want) > 0.001) audio.volume = want;
    const loop = lastBgm.loop !== false;
    if (audio.loop !== loop) audio.loop = loop;
    const playing = !!lastBgm.playing;
    if (!src) {
      if (curSrc) { try { audio.pause(); } catch (e) {} curId = null; curSrc = ''; wantPlaying = false; emit(); }
      if (catalogState !== 'loading' && catalogState !== 'done') {
        loadCatalogs().then(() => { if (lastBgm && lastBgm.trackId === id) api.sync(lastBgm, nowFn()); });
      } else if (catalogState === 'done') {
        lastError = '未找到曲目音频地址：' + id; emit();
      }
      return getState();
    }
    const sig = id + '|' + lastBgm.startedAt + '|' + lastBgm.positionMs;
    if (!playing) endedSig = null;
    const desired = desiredSec(lastBgm, now);
    if (curId !== id || curSrc !== src) {
      curId = id; curSrc = src; pendingSeek = desired; lastError = ''; endedSig = null;
      try { audio.src = src; audio.load(); } catch (e) { lastError = (e && e.message) || String(e); emit(); return getState(); }
    }
    wantPlaying = playing && endedSig !== sig;
    ensureTicker();
    if (playing) {
      if (endedSig === sig) { return getState(); }
      if (audio.readyState >= 1) {
        if (curId === id && pendingSeek == null) {
          // 已在播放且偏离不大时不打断；暂停恢复 / 拖动 / 重播指定位置时校准
          if (audio.paused) { applySeek(desired); tryPlay(); }
          else if (Math.abs(audio.currentTime - desired) > 1.6) { applySeek(desired); if (!blocked) tryPlay(); }
        }
      } else {
        pendingSeek = desired; emit();
      }
    } else {
      if (!audio.paused) { try { audio.pause(); } catch (e) {} }
      if (audio.readyState >= 1) { const wantPos = clampSeek(desired); if (Math.abs(audio.currentTime - wantPos) > 0.08) applySeek(wantPos); }
      else pendingSeek = desired;
      emit();
    }
    return getState();
  };
  api.retry = function retry() { blocked = false; return api.sync(lastBgm, nowFn()); };
  api.stop = function stop() {
    stopped = true;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    try { audio.pause(); } catch (e) {}
    try { audio.removeAttribute('src'); audio.load(); } catch (e) {}
    curId = null; curSrc = ''; wantPlaying = false; pendingSeek = null; blocked = false; endedSig = null; lastBgm = null;
    emit();
  };
  api.start = function start() { stopped = false; };
  api.getState = getState;
  api.onChange = function onChange(fn) { if (typeof fn === 'function') listeners.add(fn); return () => listeners.delete(fn); };
  api.describe = function describe() { return { urls: Object.fromEntries(urls), catalogState }; };
  return api;
}
