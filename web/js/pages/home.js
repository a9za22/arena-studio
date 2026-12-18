// ARENA STUDIO — Home (overview / rooms)
import { GET, POST, DEL } from '../api.js';
import { $, $$, esc, toast, openModal, fmtDate } from '../util.js';
import { icon } from '../icons.js';

function scoreOf(item) {
  const s = item.score || (item.match && item.match.scoreBySide) || item.scoreBySide || {};
  return { blue: Number(s.blue) || 0, red: Number(s.red) || 0 };
}
function posterClass(i) { return i % 3 === 1 ? ' alt' : i % 3 === 2 ? ' alt2' : ''; }
function overlayUrl(code, kind, params) {
  const q = new URLSearchParams({ room: code });
  for (const [k, v] of Object.entries(params || {})) q.set(k, v);
  return location.origin + '/overlay/' + kind + '?' + q.toString();
}
function copyLink(text) {
  const done = ok => toast(ok ? '已复制到剪贴板' : '复制失败，请手动复制', ok ? 'success' : 'error', 1800);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
  else done(false);
}

export function render(root, ctx) {
  const app = ctx.app;
  ctx.setTitle && ctx.setTitle('导播台');
  const rooms = app.rooms || [];
  const cards = rooms.map((r, i) => {
    const sc = scoreOf(r);
    const blue = (r.teams && r.teams.blue) || {};
    const red = (r.teams && r.teams.red) || {};
    const blueN = blue.shortName || blue.name || '蓝方';
    const redN = red.shortName || red.name || '红方';
    const status = String(r.status || (r.match && r.match.state) || 'idle');
    const sceneKey = typeof r.scene === 'string' ? r.scene : ((r.scene && r.scene.current) || '');
    let phaseLabel = '筹备中', tagCls = 'tag-green';
    if (status === 'finished') { phaseLabel = '已结束'; tagCls = 'tag-gray'; }
    else if (status === 'live' || status === 'playing') {
      if (sceneKey === 'bp') { phaseLabel = 'BP 中'; tagCls = 'tag-warn'; }
      else if (sceneKey === 'peak') { phaseLabel = '巅峰对决'; tagCls = 'tag-warn'; }
      else { phaseLabel = '直播中'; tagCls = 'tag-accent'; }
    }
    const pstyle = '--rp-blue:' + esc((blue && blue.color) || '#19748f') + ';--rp-red:' + esc((red && red.color) || '#122e4c') + ';';
    return '<article class="room-card" data-code="' + esc(r.code) + '">' +
      '<button class="room-poster' + posterClass(i) + '" style="' + pstyle + '" type="button" data-open="' + esc(r.code) + '" aria-label="进入房间 ' + esc(r.code) + ' 导播台" title="进入导播台">' +
      '<span class="rp-ornament" aria-hidden="true"></span>' +
      '<span class="rp-top"><span class="rp-event">' + esc(r.eventName || 'ARENA STUDIO') + '</span><span class="rp-stage">' + esc(r.stage || (r.bo ? 'BO' + r.bo : 'BO1')) + '</span></span>' +
      '<span class="rp-score"><span class="rp-team blue">' + esc(blueN) + '</span><b>' + sc.blue + '<i>:</i>' + sc.red + '</b><span class="rp-team red">' + esc(redN) + '</span></span>' +
      '<span class="rp-bottom"><span class="rp-name">' + esc(r.name || r.code) + '</span><span class="rp-enter">' + icon('tv', 12) + '进入导播台</span></span>' +
      '</button>' +
      '<div class="room-info">' +
      '<div class="room-title-row"><h3 class="room-name ellipsis" title="' + esc(r.name || r.code) + '">' + esc(r.name || ('房间 ' + r.code)) + '</h3><span class="tag ' + tagCls + '">' + phaseLabel + '</span></div>' +
      '<div class="room-teams"><span class="tag tag-blue">' + esc(blueN) + '</span><span class="dim vs">VS</span><span class="tag tag-red">' + esc(redN) + '</span><span class="room-score-mini">' + sc.blue + ' : ' + sc.red + '</span></div>' +
      '<div class="room-meta">' + esc(r.eventName || '未命名赛事') + (r.stage ? ' · ' + esc(r.stage) : '') + ' · BO' + esc(r.bo || 1) + '</div>' +
      '<div class="room-meta room-meta-last"><span>房间码 <b class="mono">' + esc(r.code) + '</b></span><span>更新于 ' + esc(fmtDate(r.updatedAt || r.createdAt)) + '</span></div>' +
      '</div>' +
      '<div class="room-actions">' +
      '<button class="btn btn-primary btn-sm" type="button" data-open="' + esc(r.code) + '" aria-label="打开 ' + esc(r.code) + ' 导播端" title="进入导播台">' + icon('tv', 13) + '导播端</button>' +
      '<button class="btn btn-sm" type="button" data-copy="' + esc(r.code) + '" aria-label="复制房间码" title="复制房间码">' + icon('copy', 13) + '复制链接</button>' +
      '<button class="btn btn-sm" type="button" data-copyscene="' + esc(r.code) + '" aria-label="复制 OBS 场景链接" title="复制 OBS 场景画面链接">OBS 链接</button>' +
      '<button class="btn btn-sm btn-icon btn-danger-ghost" type="button" data-del="' + esc(r.code) + '" aria-label="删除房间 ' + esc(r.code) + '" title="删除房间">' + icon('trash', 14) + '</button>' +
      '</div></article>';
  }).join('');
  const newCard = '<button class="room-new" id="home-new" type="button" aria-label="新建房间" title="新建房间">' +
    '<span class="rn-plus">' + icon('plus', 26) + '</span>' +
    '<span class="rn-title">新建房间</span>' +
    '<span class="rn-sub">创建后获得 6 位房间码，立即开始 BP 与直播</span>' +
    '<span class="rn-foot"><i></i>当前 ' + rooms.length + ' 个房间</span>' +
    '</button>';
  const emptyCard = '<button class="room-new room-new-empty" id="home-new-empty" type="button" aria-label="新建房间" title="新建房间">' +
    '<span class="rn-plus">' + icon('plus', 26) + '</span>' +
    '<span class="rn-title">还没有房间，新建第一个赛事房间</span>' +
    '<span class="rn-sub">创建后获得 6 位房间码，立即开始 BP 与直播</span>' +
    '<span class="rn-foot">点击打开新建房间向导</span>' +
    '</button>';
  let grid;
  if (app.roomsLoading) grid = '<div class="card card-pad home-state-card"><div class="loading"><span class="spinner"></span>正在加载房间…</div></div>';
  else if (app.roomsError) grid = '<div class="card card-pad home-state-card"><div class="notice error">加载房间列表失败：' + esc(app.roomsError) + ' <button class="btn btn-sm" id="home-retry" style="margin-left:8px">重试</button></div></div>';
  else if (!rooms.length) grid = emptyCard;
  else grid = newCard + cards;

  root.innerHTML =
    '<div class="home-wrap arena-home">' +
    '<div class="home-head">' +
    '<div class="home-head-copy">' +
    '<div class="home-kicker"><span class="home-kicker-mark"></span>ARENA STUDIO · WORKSPACE</div>' +
    '<h1>房间管理<span class="home-count">' + rooms.length + ' 个房间</span></h1>' +
    '<p>创建赛事房间并进入导播端，或输入房间码直达现场。</p>' +
    '</div>' +
    '<div class="home-head-actions">' +
    '<div class="code-load"><span class="code-load-ico">' + icon('search', 14) + '</span><input class="input input-sm" id="home-code" maxlength="12" placeholder="输入房间码" aria-label="房间码" title="输入 6 位房间码后回车加载" data-fk="home-code"><button class="btn btn-sm" id="home-load" aria-label="按房间码加载" title="按房间码加载">加载</button></div>' +
    '<button class="btn btn-primary" id="home-new-btn" aria-label="新建房间" title="新建房间">' + icon('plus', 14) + '新建房间</button>' +
    '<button class="btn btn-icon" id="home-help-btn" aria-label="查看快捷键" title="快捷键说明">' + icon('help', 16) + '</button>' +
    '</div></div>' +
    '<div class="home-section-bar"><div><h2>全部房间</h2><p>点击房间封面或「导播端」进入控制台</p></div>' +
    '<div class="home-legend"><span><i class="lg-dot green"></i>直播中</span><span><i class="lg-dot amber"></i>BP 中</span><span><i class="lg-dot gray"></i>已结束</span><span><i class="lg-dot idle"></i>筹备中</span></div></div>' +
    '<div class="rooms-grid" id="rooms-grid">' + grid + '</div>' +
    '<div class="home-tips">' +
    '<div class="home-tip"><span class="tip-ico">' + icon('settings', 16) + '</span><div><b>先完善房间设置</b><p>录入队伍、选手与赛制，BP 与直播画面才会显示真实队名。</p></div></div>' +
    '<div class="home-tip"><span class="tip-ico">' + icon('tv', 16) + '</span><div><b>OBS 浏览器源叠加</b><p>复制房间链接后，在 OBS 中添加浏览器源，输出 1920×1080 透明画面。</p></div></div>' +
    '<div class="home-tip"><span class="tip-ico">' + icon('camera', 16) + '</span><div><b>采集监看与高光</b><p>导播端支持窗口采集监看、截图与区域裁剪，赛中随时留存高光素材。</p></div></div>' +
    '</div>' +
    '</div>';

  const open = code => { location.hash = '#/room/' + encodeURIComponent(code) + '/control'; };
  root.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => open(b.dataset.open)));
  root.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyLink(location.origin + '/#/room/' + b.dataset.copy + '/control')));
  root.querySelectorAll('[data-copyscene]').forEach(b => b.addEventListener('click', () => copyLink(overlayUrl(b.dataset.copyscene, 'scene', {}))));
  root.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    const code = b.dataset.del;
    if (!confirm('确定删除房间 ' + code + ' 吗？该操作不可恢复。')) return;
    b.disabled = true;
    try { await DEL('/api/rooms/' + encodeURIComponent(code)); toast('房间已删除', 'success', 1800); await ctx.loadRooms(); ctx.renderHome(); }
    catch (e) { b.disabled = false; toast(e.message || '删除失败', 'error'); }
  }));
  const nb = root.querySelector('#home-new-btn'); if (nb) nb.addEventListener('click', () => openNewRoomModal(ctx));
  const ne = root.querySelector('#home-new-empty'); if (ne) ne.addEventListener('click', () => openNewRoomModal(ctx));
  const hn = root.querySelector('#home-new'); if (hn) hn.addEventListener('click', () => openNewRoomModal(ctx));
  const nh = root.querySelector('#home-help-btn'); if (nh) nh.addEventListener('click', () => { if (ctx.openHelp) ctx.openHelp(); });
  const rt = root.querySelector('#home-retry'); if (rt) rt.addEventListener('click', async () => { await ctx.loadRooms(); ctx.renderHome(); });
  const loadByCode = () => {
    const inp = root.querySelector('#home-code'); if (!inp) return;
    const code = (inp.value || '').trim().toUpperCase();
    if (!code) { toast('请输入房间码', 'warn', 1600); return; }
    open(code);
  };
  const lb = root.querySelector('#home-load'); if (lb) lb.addEventListener('click', loadByCode);
  const ci = root.querySelector('#home-code'); if (ci) ci.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); loadByCode(); } });
}

export function openNewRoomModal(ctx) {
  const body =
    '<div class="form-grid cols-2">' +
    '<div class="field" style="grid-column:1/-1"><label class="field-label" for="nr-name">房间名称 *</label><input class="input" id="nr-name" placeholder="例如：星海杯春季赛 · 总决赛" maxlength="60" autocomplete="off"></div>' +
    '<div class="field"><label class="field-label" for="nr-event">赛事名称</label><input class="input" id="nr-event" placeholder="例如：星海杯春季赛" maxlength="60"></div>' +
    '<div class="field"><label class="field-label" for="nr-stage">赛事阶段</label><input class="input" id="nr-stage" placeholder="例如：总决赛 / 第 2 轮" maxlength="30"></div>' +
    '<div class="field"><label class="field-label" for="nr-platform">平台 / 项目</label><input class="input" id="nr-platform" value="5v5 MOBA" maxlength="30"></div>' +
    '<div class="field"><label class="field-label" for="nr-bo">赛制（BO）</label><select class="input" id="nr-bo">' + [1, 3, 5, 7, 9, 11, 13].map(n => '<option value="' + n + '"' + (n === 5 ? ' selected' : '') + '>BO' + n + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="field-label" for="nr-ban">每方禁用位</label><select class="input" id="nr-ban">' + [0, 1, 2, 3, 4, 5].map(n => '<option value="' + n + '"' + (n === 3 ? ' selected' : '') + '>每方 ' + n + ' 禁</option>').join('') + '</select></div>' +
    '<div class="field"><label class="field-label" for="nr-bpsec">BP 倒计时（秒）</label><input class="input" id="nr-bpsec" type="number" min="0" max="120" value="30"></div>' +
    '<div class="field"><label class="field-label" for="nr-sidesel">选边规则</label><select class="input" id="nr-sidesel">' +
    '<option value="alternate">交替选边</option><option value="loser">败方选边</option><option value="random">随机选边</option><option value="host">房主决定</option></select></div>' +
    '<div class="field"><label class="field-label" for="nr-firstside">首局选边</label><select class="input" id="nr-firstside"><option value="blue">蓝方</option><option value="red">红方</option></select></div>' +
    '<div class="field" style="grid-column:1/-1"><div class="row wrap" style="gap:18px;padding-top:4px">' +
    '<label class="check"><input type="checkbox" id="nr-global"><span>全局 BP（已用英雄带入后续小局）</span></label>' +
    '<label class="check"><input type="checkbox" id="nr-peak"><span>启用巅峰对决规则</span></label>' +
    '</div></div>' +
    '<div class="field" style="grid-column:1/-1"><div class="notice">创建后会得到一个 6 位房间码。队伍名称、选手与队标可在「房间设置」中完善；规则在 BP 开始前可随时修改。</div></div>' +
    '</div>';
  const m = openModal({
    title: '新建房间', width: 660, body,
    footer: '<button class="btn" data-act="cancel">取消</button><button class="btn btn-primary" data-act="ok" id="nr-submit">' + '创建房间并进入设置</button>'
  });
  m.$('[data-act="cancel"]').addEventListener('click', () => m.close());
  const submit = m.$('#nr-submit');
  submit.addEventListener('click', async () => {
    const name = (m.$('#nr-name').value || '').trim();
    if (!name) { toast('请填写房间名称', 'warn', 1800); m.$('#nr-name').focus(); return; }
    const payload = {
      name,
      eventName: (m.$('#nr-event').value || '').trim() || name,
      stage: (m.$('#nr-stage').value || '').trim(),
      platform: (m.$('#nr-platform').value || '').trim() || '5v5 MOBA',
      bo: Number(m.$('#nr-bo').value) || 5,
      rules: {
        banCount: Number(m.$('#nr-ban').value) || 0,
        globalBp: m.$('#nr-global').checked,
        peakDuel: m.$('#nr-peak').checked,
        sideSelect: m.$('#nr-sidesel').value,
        firstSide: m.$('#nr-firstside').value,
        bpSeconds: Number(m.$('#nr-bpsec').value) || 30
      }
    };
    submit.disabled = true; submit.textContent = '创建中…';
    try {
      const res = await POST('/api/rooms', payload);
      const room = (res && (res.room || res.state)) || res || {};
      const code = room.code || res.code;
      if (res && res.directorToken) { try { localStorage.setItem('arena:token:' + code, res.directorToken); localStorage.setItem('arena:token', res.directorToken); } catch (e) {} }
      if (!code) throw new Error('服务端未返回房间码');
      m.close();
      toast('房间已创建：' + code, 'success', 2200);
      if (ctx.loadRooms) ctx.loadRooms().catch(() => {});
      location.hash = '#/room/' + encodeURIComponent(code) + (ctx.app && ctx.app.rooms ? '/settings' : '/settings');
    } catch (e) {
      submit.disabled = false; submit.textContent = '创建房间并进入设置';
      toast(e.message || '创建失败', 'error', 4200);
    }
  });
  setTimeout(() => { const el = m.$('#nr-name'); if (el) el.focus(); }, 30);
}
