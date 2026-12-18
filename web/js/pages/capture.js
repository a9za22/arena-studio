// Arena Studio — 采集监看页面（通用扩展占位与截图档案管理）
import { GET, DEL } from '../api.js';
import { esc } from '../util.js';
import { icon } from '../icons.js';

let ctl = null;

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1048576) return (v / 1024).toFixed(1) + ' KB';
  return (v / 1048576).toFixed(2) + ' MB';
}
function pad2(x) { return String(x).padStart(2, '0'); }
function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function shotUrl(c, shot, download) {
  const qs = [];
  if (c.token) qs.push('token=' + encodeURIComponent(c.token));
  if (download) qs.push('download=1');
  return '/api/capture/shots/' + encodeURIComponent(shot.id) + (qs.length ? '?' + qs.join('&') : '');
}
function shotDesc(shot) {
  if (!shot) return '';
  if (shot.kind === 'crop') {
    const idx = shot.index !== undefined ? ('区域 ' + (shot.index + 1) + ' · ') : '';
    return idx + shot.width + '×' + shot.height;
  }
  return '整窗截图 · ' + shot.width + '×' + shot.height;
}

function buildDom() {
  return '<div class="cap-page">' +
    '<div class="page-head"><div><h1>采集监看</h1><p>本页面为本地窗口采集与截图归档的扩展入口。开源版未内置原生采集器，其余导播与 OBS 功能不受影响。</p></div>' +
    '<div class="row" style="gap:8px"><span class="cap-pill" id="cap-pill"><i></i><span id="cap-pill-text">未配置扩展</span></span></div></div>' +
    '<div class="cap-grid">' +
      '<div class="cap-main">' +
        '<div class="card"><div class="card-head"><h3>' + icon('camera', 15) + '实时画面</h3><span class="tiny muted" id="cap-source-label">未配置采集扩展</span></div>' +
        '<div class="card-pad">' +
          '<div class="cap-screen" id="cap-screen"><canvas id="cap-canvas" width="1280" height="720"></canvas>' +
          '<div class="cap-hint" id="cap-hint">当前开源版本未内置本地窗口采集器，可通过自定义插件扩展</div>' +
          '<div class="cap-osd" id="cap-osd" hidden><span class="cap-live-dot"></span>LIVE</div>' +
          '</div>' +
          '<div class="cap-controls">' +
            '<button class="btn btn-primary" id="cap-start" disabled>' + icon('play', 13) + '开始捕获</button>' +
            '<button class="btn btn-danger-ghost" id="cap-stop" disabled>' + icon('x', 13) + '停止捕获</button>' +
            '<span class="cap-sep"></span>' +
            '<button class="btn" id="cap-key" disabled>' + icon('refresh', 13) + '强制关键帧</button>' +
            '<button class="btn" id="cap-snap" disabled>' + icon('camera', 13) + '截图 PNG</button>' +
            '<span class="cap-sep"></span>' +
            '<span class="tiny muted" id="cap-dec-info">扩展未启用</span>' +
          '</div>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><h3>' + icon('bp', 15) + '区域截取</h3><span class="tiny muted">归一化坐标（百分比），最多 4 个区域</span></div>' +
        '<div class="card-pad">' +
          '<div class="cap-rects" id="cap-rects"></div>' +
          '<div class="cap-controls" style="margin-top:10px">' +
            '<button class="btn btn-sm" id="cap-add-rect">' + icon('plus', 13) + '添加区域</button>' +
            '<label class="cap-inline-label">采样帧率 <input class="input input-sm cap-num" type="number" id="cap-crop-fps" min="1" max="30" step="1" value="10"> fps</label>' +
            '<span class="cap-sep"></span>' +
            '<button class="btn btn-primary btn-sm" id="cap-crop" disabled>' + icon('score', 13) + '截取区域</button>' +
          '</div>' +
        '</div></div>' +
      '</div>' +
      '<div class="cap-side">' +
        '<div class="card"><div class="card-head"><h3>' + icon('tv', 15) + '捕获源</h3><button class="btn btn-sm btn-ghost" id="cap-refresh-win" disabled title="刷新窗口列表">' + icon('refresh', 13) + '刷新</button></div>' +
        '<div class="card-pad">' +
          '<div class="field"><label class="field-label" for="cap-window">目标窗口</label><select class="input input-sm" id="cap-window" data-fk="cap-window" disabled><option value="">未配置采集扩展（无可捕获窗口）</option></select></div>' +
          '<div class="cap-opts-grid">' +
            '<div class="field"><label class="field-label" for="cap-fps">帧率 fps</label><input class="input input-sm" type="number" id="cap-fps" min="10" max="120" value="30" data-fk="cap-fps" disabled></div>' +
            '<div class="field"><label class="field-label" for="cap-bitrate">码率 bps</label><input class="input input-sm" type="number" id="cap-bitrate" min="500000" max="50000000" step="500000" value="6000000" data-fk="cap-bitrate" disabled></div>' +
            '<div class="field"><label class="field-label" for="cap-mw">最大宽</label><input class="input input-sm" type="number" id="cap-mw" min="320" max="3840" value="1920" data-fk="cap-mw" disabled></div>' +
            '<div class="field"><label class="field-label" for="cap-mh">最大高</label><input class="input input-sm" type="number" id="cap-mh" min="180" max="2160" value="1080" data-fk="cap-mh" disabled></div>' +
          '</div>' +
          '<div class="tiny muted" id="cap-helper-missing" style="margin-top:8px;color:#b4122f">未配置本地采集扩展（接口返回 501 CAPTURE_UNAVAILABLE）</div>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><h3>' + icon('shield', 15) + '运行状态</h3><span class="tiny muted" id="cap-pid-label"></span></div>' +
        '<div class="card-pad"><div class="kv-grid">' +
          '<div class="kv"><span>服务状态</span><b id="cap-st-state">未配置</b></div>' +
          '<div class="kv"><span>扩展可用</span><b id="cap-st-avail">否</b></div>' +
          '<div class="kv"><span>接口返回</span><b>501</b></div>' +
          '<div class="kv"><span>已存截图</span><b id="cap-st-shots">0</b></div>' +
        '</div><div class="notice error" id="cap-error" hidden style="margin-top:10px"></div></div></div>' +
        '<div class="card"><div class="card-head"><h3>' + icon('records', 15) + '截图档案</h3><span class="tag tag-gray" id="cap-shots-count">0</span></div>' +
        '<div class="card-pad"><div class="cap-shots" id="cap-shots"><div class="tiny muted">暂无截图档案。</div></div></div></div>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function q(c, id) { return c.root.querySelector('#' + id); }

function renderRects(c) {
  const box = q(c, 'cap-rects');
  if (!box) return;
  box.innerHTML = c.rects.map((r, i) =>
    '<div class="cap-rect" data-idx="' + i + '">' +
      '<span class="cap-rect-tag">区域 ' + (i + 1) + '</span>' +
      '<label>X <input class="input input-sm" type="number" min="0" max="99" step="1" data-k="x" value="' + esc(r.x) + '">%</label>' +
      '<label>Y <input class="input input-sm" type="number" min="0" max="99" step="1" data-k="y" value="' + esc(r.y) + '">%</label>' +
      '<label>W <input class="input input-sm" type="number" min="1" max="100" step="1" data-k="w" value="' + esc(r.w) + '">%</label>' +
      '<label>H <input class="input input-sm" type="number" min="1" max="100" step="1" data-k="h" value="' + esc(r.h) + '">%</label>' +
      '<button class="btn btn-sm btn-ghost" type="button" data-remove="' + i + '" title="删除区域" aria-label="删除区域">' + icon('x', 12) + '</button>' +
    '</div>'
  ).join('');
  const addBtn = q(c, 'cap-add-rect');
  if (addBtn) addBtn.disabled = c.rects.length >= 4;
}

function renderShots(c) {
  const box = q(c, 'cap-shots');
  const cnt = q(c, 'cap-shots-count');
  const stCnt = q(c, 'cap-st-shots');
  if (cnt) cnt.textContent = String(c.shots.length);
  if (stCnt) stCnt.textContent = String(c.shots.length);
  if (!box) return;
  if (!c.shots.length) {
    box.innerHTML = '<div class="tiny muted">暂无截图档案。</div>';
    return;
  }
  box.innerHTML = c.shots.map((s) => {
    const url = shotUrl(c, s, false);
    const dl = shotUrl(c, s, true);
    return '<div class="cap-shot-item">' +
      '<button type="button" class="cap-shot-thumb" data-view="' + esc(s.id) + '" aria-label="预览截图"><img src="' + esc(url) + '" alt="截图预览" loading="lazy"></button>' +
      '<div class="cap-shot-meta"><b>' + esc(shotDesc(s)) + '</b><span class="tiny muted">' + esc(fmtTime(s.createdAt)) + ' · ' + esc(fmtBytes(s.bytes)) + '</span></div>' +
      '<div class="cap-shot-ops"><a class="btn btn-sm btn-ghost" href="' + esc(dl) + '" download>下载</a><button type="button" class="btn btn-sm btn-ghost" data-del="' + esc(s.id) + '">删除</button></div>' +
    '</div>';
  }).join('');
}

function previewShot(c, id) {
  const shot = c.shots.find((s) => s.id === id);
  if (!shot) return;
  const url = shotUrl(c, shot, false);
  const dl = shotUrl(c, shot, true);
  c.ctx.openModal({
    title: shotDesc(shot),
    width: 820,
    body: '<div style="text-align:center"><img src="' + esc(url) + '" alt="截图放大预览" style="max-width:100%;max-height:70vh;border-radius:8px;border:1px solid var(--border)"></div>',
    footer: '<a class="btn btn-primary" href="' + esc(dl) + '" download>下载 PNG</a><button class="btn" type="button" data-close>关闭</button>',
  });
}

async function deleteShot(c, id) {
  try {
    await DEL('/api/capture/shots/' + encodeURIComponent(id), { token: c.token });
    if (ctl !== c) return;
    c.shots = c.shots.filter((s) => s.id !== id);
    renderShots(c);
    c.ctx.toast('截图已删除', 'success', 1400);
  } catch (e) {
    c.ctx.toast(e && e.message ? e.message : '删除失败', 'error', 2400);
  }
}

async function refreshState(c) {
  try {
    const st = await GET('/api/capture/state', { token: c.token });
    if (ctl !== c) return;
    c.state = st;
    const avail = !!(st && st.available);
    const miss = q(c, 'cap-helper-missing');
    if (miss) {
      miss.hidden = avail;
      if (!avail && st && st.message) miss.textContent = st.message + '（501 CAPTURE_UNAVAILABLE）';
    }
    const stState = q(c, 'cap-st-state');
    const stAvail = q(c, 'cap-st-avail');
    if (stState) stState.textContent = avail ? '就绪' : '未配置';
    if (stAvail) stAvail.textContent = avail ? '是' : '否';
  } catch (e) {
    if (ctl !== c) return;
    const err = q(c, 'cap-error');
    if (err) { err.hidden = false; err.textContent = e && e.message ? e.message : String(e); }
  }
}

async function refreshShots(c) {
  try {
    const res = await GET('/api/capture/shots', { token: c.token });
    if (ctl !== c) return;
    c.shots = Array.isArray(res && res.items) ? res.items : [];
    renderShots(c);
  } catch {}
}

function bind(c) {
  q(c, 'cap-add-rect').addEventListener('click', () => {
    if (c.rects.length >= 4) { c.ctx.toast('最多 4 个区域', 'info', 1800); return; }
    c.rects.push({ x: 10, y: 10, w: 40, h: 40 });
    renderRects(c);
  });
  q(c, 'cap-rects').addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-remove]') : null;
    if (!btn) return;
    const i = Number(btn.getAttribute('data-remove'));
    if (Number.isFinite(i) && i >= 0 && i < c.rects.length) {
      if (c.rects.length <= 1) { c.ctx.toast('至少保留一个区域', 'info', 1800); return; }
      c.rects.splice(i, 1);
      renderRects(c);
    }
  });
  q(c, 'cap-shots').addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    const del = t.closest('[data-del]');
    if (del) { deleteShot(c, del.getAttribute('data-del')); return; }
    const view = t.closest('.cap-shot-thumb[data-view]');
    if (view) previewShot(c, view.getAttribute('data-view'));
  });
}

export function render(root, ctx) {
  if (ctl && ctl.root === root && root.querySelector('.cap-page')) {
    ctl.ctx = ctx;
    ctl.token = ctx.app.token || '';
    return;
  }
  if (ctl) deactivate();
  root.innerHTML = buildDom();
  const c = { root, ctx, token: ctx.app.token || '', state: null, shots: [], rects: [{ x: 25, y: 25, w: 50, h: 50 }] };
  ctl = c;
  bind(c);
  renderRects(c);
  renderShots(c);
  refreshState(c);
  refreshShots(c);
}

export function deactivate() {
  ctl = null;
}
