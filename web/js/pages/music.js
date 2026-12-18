// ARENA STUDIO — Music control (catalog tracks, BGM transport, scene music, hero voice)
import { GET, POST, PATCH } from '../api.js';
import { $, $$, esc, toast, debounce, fmtClock } from '../util.js';
import { icon } from '../icons.js';
import { getHeroes, getHero, heroName, heroImg, searchHeroes } from '../heroes.js';

const SCENE_LABELS = [
  ['blank', '空白'], ['beside', '赛间'], ['starting', '首发/开场'], ['bp', 'BP 禁选'], ['peak', '巅峰对决'],
  ['lineup', '阵容'], ['scoreboard', '对局计分'], ['postgame', '赛后数据'], ['mvp', 'MVP'], ['match', '对阵/赛果'], ['event', '赛事信息']
];
const CAT_LABEL = { bgm: '配乐 BGM', scene: '场景', swap: '选人确认', voice: '英雄语音' };
const FALLBACK_TRACKS = [
  ['bp-tension', 'BP 紧张', 'bgm', '01-bp-tension.mp3'], ['pick-confirm', '选人确认', 'swap', '02-pick-confirm.mp3'],
  ['prematch-intro', '赛前开场', 'scene', '03-prematch-intro.mp3'], ['ingame-loop', '局内循环', 'bgm', '04-ingame-loop.mp3'],
  ['victory', '胜利', 'scene', '05-victory.mp3'], ['mvp-award', 'MVP / 颁奖', 'scene', '06-mvp-award.mp3'],
  ['intermission', '赛间', 'scene', '07-intermission.mp3'], ['peak-duel', '巅峰对决', 'scene', '08-peak-duel.mp3']
].map(x => ({ id: x[0], name: x[1], category: x[2], url: '/assets/music/' + x[3], durationSec: 0, artist: 'Arena Studio' }));

async function loadCatalog(app) {
  const ps = app.pageState.music || (app.pageState.music = {});
  if (ps.tracks) return ps.tracks;
  if (ps.loading) return null;
  ps.loading = true;
  try {
    const res = await GET('/api/catalog/music');
    const items = (res && res.items) || [];
    ps.tracks = items.map(t => ({ id: t.id, name: t.name || t.title || t.id, category: t.category || 'bgm', url: t.url || '', durationSec: t.durationSec || t.seconds || 0, artist: t.artist || 'Arena Studio' }));
    ps.defaults = (res && res.defaults) || {};
    ps.source = 'api';
  } catch (e) {
    try {
      const res = await GET('/assets/music/_manifest.json');
      const items = Array.isArray(res) ? res : ((res && res.items) || []);
      ps.tracks = items.map(t => ({ id: t.id, name: t.title || t.name || t.id, category: t.category || (t.id === 'pick-confirm' ? 'swap' : (/loop|bp-tension/.test(t.id) ? 'bgm' : 'scene')), url: '/assets/music/' + (t.fileName || (t.id + '.mp3')), durationSec: t.seconds || t.durationSec || 0, artist: 'Arena Studio' }));
      ps.defaults = { bgm: 'ingame-loop', swapDone: 'pick-confirm' };
      ps.source = 'manifest';
    } catch (e2) {
      ps.tracks = FALLBACK_TRACKS; ps.defaults = { bgm: 'ingame-loop', swapDone: 'pick-confirm' }; ps.source = 'builtin';
    }
  }
  ps.loading = false;
  return ps.tracks;
}

export function render(root, ctx) {
  const app = ctx.app, st = ctx.state;
  if (!st) return;
  const ps = app.pageState.music || (app.pageState.music = {});
  if (!ps.tracks) { loadCatalog(app).then(() => { if (ctx.page === 'music') ctx.rerender(true); }); }
  const tracks = ps.tracks || [];
  const defaults = ps.defaults || {};
  const musicState = st.music || {};
  const bgm = musicState.bgm || {};
  const sceneMusic = musicState.sceneMusic || {};
  const heroVoice = musicState.heroVoice || { enabled: true, volume: 0.8 };
  if (ps.sceneDraftStamp !== JSON.stringify(sceneMusic)) { ps.sceneDraftStamp = JSON.stringify(sceneMusic); ps.sceneDraft = JSON.parse(JSON.stringify(sceneMusic)); }
  const sd = ps.sceneDraft || {};
  const curTrack = tracks.find(t => t.id === bgm.trackId) || (bgm.trackId ? { id: bgm.trackId, name: bgm.trackId, category: 'bgm', durationSec: 0 } : null);
  const playing = !!bgm.playing;
  const trackById = (id) => tracks.find(t => t.id === id);
  const posMs = curTrack ? Math.max(0, Number(bgm.positionMs || 0)) : 0;
  function trackRow(t, i) {
    const isCur = bgm.trackId === t.id;
    const safeId = String(t.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    return '<div class="track-item' + (isCur ? ' playing' : '') + '">' +
      '<span class="ti-idx">' + (isCur && playing ? '▶' : String(i + 1).padStart(2, '0')) + '</span>' +
      '<div class="ti-main"><div class="ti-title">' + esc(t.name) + (isCur ? '<span class="tag ' + (playing ? 'tag-green' : 'tag-gray') + '" style="margin-left:8px">' + (playing ? '播放中' : '已暂停') + '</span>' : '') + '</div><div class="ti-desc">' + esc(t.id) + ' · ' + esc(CAT_LABEL[t.category] || t.category) + ' · ' + (t.durationSec ? fmtClock(Math.round(t.durationSec)) : '—') + '</div></div>' +
      '<button class="btn btn-sm ' + (isCur ? 'btn-primary' : '') + '" data-track="' + esc(t.id) + '" aria-label="播放 ' + esc(t.name) + '" title="POST /music/bgm {action:select, trackId}">' + icon('play', 12) + (isCur ? '重播' : '播放') + '</button>' +
      '</div>';
  }
  const sceneRows = SCENE_LABELS.map(([k, label]) => {
    const v = sd[k] || {};
    const curId = v.trackId || '';
    return '<div class="scene-music-row" data-scene-row="' + k + '"><span class="sm-label">' + esc(label) + '</span>' +
      '<select class="input input-sm" data-sm="' + k + '|trackId" aria-label="' + esc(label) + ' 场景配乐" data-fk="sm-' + k + '-track"><option value="">跟随主配乐 / 无</option>' + tracks.map(t => '<option value="' + esc(t.id) + '"' + (t.id === curId ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select>' +
      '<input class="input input-sm" type="number" min="0" max="100" step="1" data-sm="' + k + '|volume" value="' + esc(Math.round((v.volume === undefined ? (bgm.volume === undefined ? 0.6 : bgm.volume) : v.volume) * 100)) + '" data-fk="sm-' + k + '-vol" aria-label="' + esc(label) + ' 音量百分比" title="音量 0-100">' +
      '<label class="check" title="循环播放"><input type="checkbox" data-sm="' + k + '|loop" ' + (v.loop ? 'checked ' : '') + ' aria-label="' + esc(label) + ' 循环"><span>循环</span></label></div>';
  }).join('');

  root.innerHTML =
    '<div class="page-head"><div><h1>音乐</h1><p>主配乐（BGM）、场景配乐映射、选人确认音效与英雄语音音量。曲目共 ' + esc(tracks.length || 8) + ' 首' + (ps.source && ps.source !== 'api' ? ' · 本地曲库清单' : '') + '。</p></div>' +
    '<div class="row wrap" style="gap:8px">' +
    '<span class="tag ' + (playing ? 'tag-green' : 'tag-gray') + '">' + (playing ? 'BGM 播放中' : (bgm.trackId ? 'BGM 已暂停' : 'BGM 未开始')) + '</span>' +
    '<span class="tag tag-accent">音量 ' + Math.round((bgm.volume === undefined ? 0.6 : bgm.volume) * 100) + '%</span>' +
    '<button class="btn btn-sm" id="mu-refresh" aria-label="刷新曲目列表">' + icon('refresh', 13) + '刷新曲目</button></div></div>' +

    '<div class="grid g-music"><div class="stack">' +
    '<div class="card music-now"><div class="mn-disc' + (playing ? ' spin' : '') + '" aria-hidden="true">' + icon('music', 34) + '</div>' +
    '<div class="mn-info"><div class="mn-k">当前播放 · NOW PLAYING</div><div class="mn-title" id="mu-now-title">' + esc(curTrack ? curTrack.name : '未选择曲目') + '</div>' +
    '<div class="mn-sub">' + (curTrack ? esc(CAT_LABEL[curTrack.category] || curTrack.category) + ' · ' + esc(curTrack.id) : '从下方曲目列表选择一首开始播放') + ' · 库内 ' + tracks.length + ' 首</div>' +
    '<div class="mn-ctl">' +
    '<button class="btn btn-sm" data-mu="prev" aria-label="上一首" title="POST /music/bgm {action:prev}">' + icon('undo', 14) + '</button>' +
    '<button class="btn btn-primary" data-mu="' + (playing ? 'pause' : 'play') + '" aria-label="' + (playing ? '暂停' : '播放') + '" title="POST /music/bgm {action:' + (playing ? 'pause' : 'play') + '}">' + icon(playing ? 'pause' : 'play', 15) + (playing ? '暂停' : '播放') + '</button>' +
    '<button class="btn btn-sm" data-mu="stop" aria-label="停止" title="POST /music/bgm {action:stop}">' + icon('x', 14) + '停止</button>' +
    '<button class="btn btn-sm" data-mu="next" aria-label="下一首" title="POST /music/bgm {action:next}">' + icon('redo', 14) + '</button>' +
    '</div></div></div>' +
    '<div class="card"><div class="card-head"><h3>' + icon('music', 15) + '播放设置</h3><span class="tiny muted">PATCH /music</span></div><div class="card-pad stack">' +
    '<div class="slider-row"><span class="sl-label">' + icon('music', 14) + ' 主音量</span><input type="range" id="mu-vol" min="0" max="100" step="1" value="' + Math.round((bgm.volume === undefined ? 0.6 : bgm.volume) * 100) + '" aria-label="主音量"><span class="val" id="mu-vol-val">' + Math.round((bgm.volume === undefined ? 0.6 : bgm.volume) * 100) + '%</span></div>' +
    '<div class="toggle-row"><div><b>循环播放主配乐</b><div class="tiny muted">loop · 当前 ' + (bgm.loop ? '开启' : '关闭') + '</div></div><label class="switch" title="PATCH /music {bgm:{loop}}"><input type="checkbox" id="mu-loop" ' + (bgm.loop ? 'checked ' : '') + ' aria-label="循环播放主配乐"><span class="track"></span></label></div>' +
    '<div class="field"><label class="field-label">选人/交换确认音效（swapDoneTrackId）</label><select class="input input-sm" id="mu-swapdone" aria-label="选人确认音效" data-fk="mu-swapdone"><option value="">— 无 —</option>' + tracks.map(t => '<option value="' + esc(t.id) + '"' + (musicState.swapDoneTrackId === t.id ? ' selected' : '') + '>' + esc(t.name) + ' · ' + esc(t.id) + '</option>').join('') + '</select>' +
    '<div class="row" style="gap:6px;margin-top:6px"><button class="btn btn-sm" id="mu-swapdone-save" aria-label="保存选人确认音效">保存音效</button><span class="tiny muted">默认：' + esc(defaults.swapDone || 'pick-confirm') + '</span></div></div>' +
    '<div class="tiny muted">主音量与循环即时生效（PATCH /music {bgm:{volume,loop}}）；播控使用 POST /music/bgm，状态会通过 WebSocket 的 music.status 同步到导播台与 Overlay。</div>' +
    '</div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('tv', 15) + '场景配乐</h3><div class="row" style="gap:8px"><button class="btn btn-sm btn-primary" id="mu-scene-save" aria-label="保存场景配乐" title="PATCH /music {sceneMusic}">' + icon('check', 13) + '保存场景配乐</button></div></div><div class="card-pad">' +
    '<div class="tiny muted" style="margin-bottom:8px">为每个直播场景指定独立配乐（可留空跟随主配乐）；音量 0-100 与循环开关随场景保存。</div>' +
    '<div class="scene-music-list">' + sceneRows + '</div>' +
    '</div></div>' +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('music', 15) + '曲目列表</h3><span class="tag tag-gray">' + tracks.length + ' / 8 首</span></div><div class="card-pad"><div class="track-list">' + (tracks.length ? tracks.map(trackRow).join('') : '<div class="tiny muted" style="padding:16px;text-align:center">曲目加载中…</div>') + '</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('music', 15) + '英雄语音</h3><span class="tag ' + (heroVoice.enabled ? 'tag-green' : 'tag-gray') + '">' + (heroVoice.enabled ? '已启用' : '已关闭') + '</span></div><div class="card-pad stack">' +
    '<div class="toggle-row"><div><b>英雄选择/禁用语音</b><div class="tiny muted">heroVoice.enabled · BP 锁定时播放英雄语音</div></div><label class="switch" title="开启或关闭英雄语音"><input type="checkbox" id="mu-voice-enabled" ' + (heroVoice.enabled ? 'checked ' : '') + ' aria-label="启用英雄语音"><span class="track"></span></label></div>' +
    '<div class="slider-row"><span class="sl-label">语音音量</span><input type="range" id="mu-voice-vol" min="0" max="100" step="1" value="' + Math.round((heroVoice.volume === undefined ? 0.8 : heroVoice.volume) * 100) + '" aria-label="英雄语音音量"><span class="val" id="mu-voice-vol-val">' + Math.round((heroVoice.volume === undefined ? 0.8 : heroVoice.volume) * 100) + '%</span></div>' +
    '<div class="field"><label class="field-label">试听英雄语音</label><div class="row" style="gap:6px"><input class="input input-sm" id="mu-voice-search" placeholder="搜索英雄名 / 拼音" list="mu-voice-list" autocomplete="off" data-fk="mu-voice-search" aria-label="搜索要试听语音的英雄"><datalist id="mu-voice-list">' + getHeroes().map(h => '<option value="' + esc(h.name) + '"></option>').join('') + '</datalist><button class="btn btn-sm" id="mu-voice-play" aria-label="播放英雄语音">' + icon('play', 12) + '试听</button></div>' +
    '<div class="tiny muted" style="margin-top:6px">当前音量与开关即时保存；若英雄无语音资源服务端会返回错误提示。</div></div>' +
    '</div></div>' +
    '</div></div>';

  // ---- transport
  root.querySelectorAll('[data-mu]').forEach(b => b.addEventListener('click', () => {
    const action = b.getAttribute('data-mu');
    ctx.act(() => POST(ctx.roomApi('/music/bgm'), { action }), { prefix: '音乐控制失败' });
  }));
  root.querySelectorAll('[data-track]').forEach(b => b.addEventListener('click', () => {
    const trackId = b.getAttribute('data-track');
    ctx.act(() => POST(ctx.roomApi('/music/bgm'), { action: 'select', trackId }), { ok: '正在播放：' + ((trackById(trackId) || {}).name || trackId), prefix: '播放失败' });
  }));
  try { if (window.__arenaRefreshAudioHint) window.__arenaRefreshAudioHint(); } catch (e) {}
  const vol = root.querySelector('#mu-vol'), volVal = root.querySelector('#mu-vol-val');
  const saveVol = debounce(async (v) => { try { await PATCH(ctx.roomApi('/music'), { bgm: { volume: v } }); } catch (e) { toast((e && e.message) || '调整音量失败', 'error'); } }, 260);
  if (vol) vol.addEventListener('input', () => { volVal.textContent = vol.value + '%'; saveVol(Number(vol.value) / 100); });
  const loopEl = root.querySelector('#mu-loop');
  if (loopEl) loopEl.addEventListener('change', () => ctx.act(() => PATCH(ctx.roomApi('/music'), { bgm: { loop: loopEl.checked } }), { ok: loopEl.checked ? '已开启循环' : '已关闭循环', prefix: '设置循环失败' }));
  const swd = root.querySelector('#mu-swapdone-save');
  if (swd) swd.addEventListener('click', () => {
    const id = root.querySelector('#mu-swapdone').value;
    ctx.act(() => PATCH(ctx.roomApi('/music'), { swapDoneTrackId: id || null }), { ok: '选人确认音效已保存', prefix: '保存音效失败' });
  });
  // scene draft
  function onSceneEdit(e) {
    const el = e.target; if (!el || !el.getAttribute) return;
    const a = el.getAttribute('data-sm'); if (!a) return;
    const [k, field] = a.split('|');
    const d = ps.sceneDraft || (ps.sceneDraft = {});
    const row = d[k] || (d[k] = {});
    if (field === 'trackId') row.trackId = el.value || null;
    else if (field === 'volume') row.volume = Math.min(1, Math.max(0, Number(el.value || 0) / 100));
    else if (field === 'loop') row.loop = el.checked;
  }
  root.addEventListener('change', onSceneEdit);
  const saveScene = root.querySelector('#mu-scene-save');
  if (saveScene) saveScene.addEventListener('click', () => {
    const body = {};
    for (const [k] of SCENE_LABELS) {
      const v = (ps.sceneDraft || {})[k];
      if (v && v.trackId) body[k] = { trackId: v.trackId, volume: typeof v.volume === 'number' ? v.volume : 0.6, loop: !!v.loop };
      else body[k] = null;
    }
    ctx.act(() => PATCH(ctx.roomApi('/music'), { sceneMusic: body }), { ok: '场景配乐已保存', prefix: '保存场景配乐失败' });
  });
  // voice
  const ve = root.querySelector('#mu-voice-enabled');
  if (ve) ve.addEventListener('change', () => ctx.act(() => PATCH(ctx.roomApi('/music'), { heroVoice: { enabled: ve.checked } }), { ok: ve.checked ? '英雄语音已启用' : '英雄语音已关闭', prefix: '设置失败' }));
  const vv = root.querySelector('#mu-voice-vol'), vvv = root.querySelector('#mu-voice-vol-val');
  const saveVV = debounce(async (v) => { try { await PATCH(ctx.roomApi('/music'), { heroVoice: { volume: v } }); } catch (e) { toast((e && e.message) || '调整语音音量失败', 'error'); } }, 260);
  if (vv) vv.addEventListener('input', () => { vvv.textContent = vv.value + '%'; saveVV(Number(vv.value) / 100); });
  const vp = root.querySelector('#mu-voice-play');
  if (vp) vp.addEventListener('click', () => {
    const q = (root.querySelector('#mu-voice-search').value || '').trim();
    if (!q) { toast('请输入英雄名称', 'warn', 1600); return; }
    const hits = searchHeroes(q);
    const hero = hits.length ? hits[0].hero : null;
    if (!hero) { toast('未找到匹配英雄：' + q, 'warn', 2000); return; }
    ctx.act(() => POST(ctx.roomApi('/music/voice'), { heroId: hero.id }), { ok: '已试听：' + hero.name, prefix: '播放英雄语音失败' });
  });
  const rf = root.querySelector('#mu-refresh');
  if (rf) rf.addEventListener('click', () => { ps.tracks = null; ps.loading = false; ctx.rerender(true); });
}
