// ARENA STUDIO — Room / event / team settings
import { GET, POST, PATCH, PUT, DEL } from '../api.js';
import { $, $$, esc, toast, confirmDialog, uuid } from '../util.js';
import { icon } from '../icons.js';
import { LANES, LANE_NAME, loadCatalog } from '../heroes.js';

const THEMES = [
  { id: 'classic-silver', name: '经典银白红蓝（默认）' },
  { id: 'peak-purple', name: '巅峰紫金（银白紫金水晶翼）' },
  { id: 'warm-gold', name: '暖金盛典（暖象牙白 + 朱红鎏金）' }
];

function clonePlayer(p, lane, idx) {
  return {
    id: (p && p.id) || ('p' + uuid().slice(0, 8)),
    name: (p && p.name) || '',
    lane: lane || (p && p.lane) || 'top',
    photoUrl: (p && p.photoUrl) || '',
    signatureHeroId: (p && p.signatureHeroId) || '',
    nationality: (p && p.nationality) || ''
  };
}
function cloneTeam(state, side) {
  const t = (state.teams && state.teams[side]) || {};
  const byLane = {};
  (t.players || []).forEach(p => { byLane[p.lane] = p; });
  const players = LANES.map((l, i) => clonePlayer(byLane[l.key] || (t.players || [])[i], l.key, i));
  return {
    id: t.id || '',
    name: t.name || (side === 'blue' ? '蓝方' : '红方'),
    shortName: t.shortName || (side === 'blue' ? '蓝' : '红'),
    logoUrl: t.logoUrl || '',
    color: t.color || (side === 'blue' ? '#2f6fe4' : '#e04848'),
    region: t.region || 'ARENA',
    players,
    subs: (t.subs || []).map(s => Object.assign({}, s))
  };
}
function buildDraft(state) {
  const r = state.rules || {};
  const pol = r.globalBpPolicy || {};
  return {
    meta: {
      name: state.name || '', eventName: state.eventName || '', stage: state.stage || '',
      platform: state.platform || '', posterUrl: state.posterUrl || '', bo: String(state.bo || 1)
    },
    rules: {
      banCount: String(r.banCount || 0), globalBp: !!r.globalBp, peakDuel: !!r.peakDuel,
      sideSelect: r.sideSelect || 'alternate', firstSide: r.firstSide || 'blue',
      bpSeconds: String(r.bpSeconds === undefined ? 30 : r.bpSeconds),
      peakSeconds: String(r.peakSeconds === undefined ? 30 : r.peakSeconds),
      ruleTitle: r.ruleTitle || '', ruleLine1: r.ruleLine1 || '', ruleLine2: r.ruleLine2 || '',
      autoPlayPeakVideo: !!r.autoPlayPeakVideo,
      banOpponentUsed: pol.banOpponentUsed !== false, reuseSelfUsed: !!pol.reuseSelfUsed, pickOpponentUsed: pol.pickOpponentUsed !== false,
      randomSeed: r.randomSeed === undefined || r.randomSeed === null ? '' : String(r.randomSeed)
    },
    teams: { blue: cloneTeam(state, 'blue'), red: cloneTeam(state, 'red') },
    style: { theme: (state.style && state.style.theme) || 'classic-silver' }
  };
}
function setPath(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { if (o == null) return; o = o[parts[i]]; }
  if (o != null) o[parts[parts.length - 1]] = value;
}

export function render(root, ctx) {
  const app = ctx.app;
  const st = ctx.state;
  if (!st || !st.teams) return;
  const ps = app.pageState.settings || (app.pageState.settings = {});
  if (!ps.draft) ps.draft = buildDraft(st);
  const d = ps.draft;
  const game = st.games[Math.min(st.currentGameIndex || 0, st.games.length - 1)] || {};
  const bpPhase = game.bp && game.bp.phase;
  const rulesLocked = !!bpPhase && bpPhase !== 'idle';
  const roundDone = bpPhase === 'done' || (bpPhase === 'swapping' && false) || !!(st.match && st.match.state === 'finished');
  const lockedTag = roundDone ? '对局已结束 · 规则已锁定' : 'BP 进行中 · 规则已锁定';
  const lockedNotice = roundDone
    ? '当前对局已结束，赛制与规则已锁定，后续对局将沿用当前规则。'
    : '当前第 ' + (game.number || 1) + ' 局 BP 正在进行，赛制与规则暂不可修改。如需调整，请先完成本局或重置 BP。';
  const blueT = st.teams.blue, redT = st.teams.red;
  const fkV = (k, v) => 'data-fk="' + k + '" data-bind="' + k + '" value="' + esc(v == null ? '' : v) + '"';

  function teamEditor(side, t) {
    const players = LANES.map((l, i) => {
      const p = t.players[i];
      return '<div class="player-cell"><div class="lane">' + esc(l.name) + ' <span>' + esc(l.en) + '</span></div>' +
        '<input class="input input-sm" placeholder="选手 ID" aria-label="' + side + ' ' + esc(l.name) + ' 选手 ID" title="选手 ID（队内唯一）" data-fk="' + side + '-pid-' + i + '" data-bind="teams.' + side + '.players.' + i + '.id" value="' + esc(p.id) + '">' +
        '<input class="input input-sm" placeholder="昵称 / ID" aria-label="' + side + ' ' + esc(l.name) + ' 昵称" title="显示昵称" data-fk="' + side + '-pname-' + i + '" data-bind="teams.' + side + '.players.' + i + '.name" value="' + esc(p.name) + '">' +
        '</div>';
    }).join('');
    return '<section class="team-editor ' + side + '">' +
      '<div class="team-editor-head"><span class="te-badge" style="background:' + esc(t.color || (side === 'blue' ? '#2f6fe4' : '#e04848')) + '">' + esc((t.shortName || (side === 'blue' ? '蓝' : '红')).slice(0, 1)) + '</span>' +
      '<div><b>' + (side === 'blue' ? '蓝方队伍' : '红方队伍') + '</b><small>BLUE SIDE · 首局位置以选边规则为准</small></div>' +
      '<span class="spacer"></span><button class="btn btn-sm btn-primary" data-save-team="' + side + '" aria-label="保存' + (side === 'blue' ? '蓝方' : '红方') + '队伍" title="保存队伍（PUT /teams/' + side + '）">' + icon('check', 12) + '保存队伍</button></div>' +
      '<div class="form-grid cols-3" style="margin-bottom:10px">' +
      '<div class="field"><label class="field-label">队伍名称</label><input class="input input-sm" data-fk="' + side + '-tname" data-bind="teams.' + side + '.name" value="' + esc(t.name) + '" placeholder="例如：沧溟战队" aria-label="' + side + ' 队伍名称"></div>' +
      '<div class="field"><label class="field-label">简称（≤4 字）</label><input class="input input-sm" maxlength="4" data-fk="' + side + '-tshort" data-bind="teams.' + side + '.shortName" value="' + esc(t.shortName) + '" placeholder="沧" aria-label="' + side + ' 队伍简称"></div>' +
      '<div class="field"><label class="field-label">赛区</label><input class="input input-sm" data-fk="' + side + '-tregion" data-bind="teams.' + side + '.region" value="' + esc(t.region || '') + '" placeholder="ARENA" aria-label="' + side + ' 赛区"></div>' +
      '<div class="field" style="grid-column:span 2"><label class="field-label">队标 URL（可空 · 当前以简称占位）</label><input class="input input-sm" data-fk="' + side + '-tlogo" data-bind="teams.' + side + '.logoUrl" value="' + esc(t.logoUrl || '') + '" placeholder="https://… 或留空使用简称占位" aria-label="' + side + ' 队标 URL"></div>' +
      '<div class="field"><label class="field-label">主色</label><div class="row" style="gap:6px"><input type="color" data-fk="' + side + '-tcolor" data-bind="teams.' + side + '.color" value="' + esc(/^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : (side === 'blue' ? '#2f6fe4' : '#e04848')) + '" aria-label="' + side + ' 队伍主色" style="width:38px;height:32px;border:1px solid var(--border);border-radius:4px;background:#fff;padding:2px"><input class="input input-sm" data-fk="' + side + '-tcolor2" data-bind="teams.' + side + '.color" value="' + esc(t.color || '') + '" aria-label="' + side + ' 主色 HEX"></div></div>' +
      '</div>' +
      '<div class="player-grid" style="grid-template-columns:repeat(5,1fr)">' + players + '</div>' +
      '<div class="tiny muted" style="margin-top:8px">每队 5 名选手，分路固定为 对抗路 / 打野 / 中路 / 发育路 / 游走；留空的昵称会以“未命名”显示。队标与照片可留空。</div>' +
      '</section>';
  }

  root.innerHTML =
    '<div class="page-head"><div><h1>房间设置</h1><p>配置赛事信息、BP 规则、主题风格与双方队伍选手；规则仅在 BP 未开始时可以修改。</p></div>' +
    '<div class="row" style="gap:8px"><button class="btn" id="set-reload" aria-label="重新读取服务端数据" title="丢弃未保存修改并重新读取">' + icon('refresh', 14) + '重新读取</button><button class="btn btn-primary" id="set-save" aria-label="保存房间与规则" title="保存赛事信息与规则">' + icon('check', 14) + '保存房间与规则</button></div></div>' +

    '<div class="grid g-settings">' +
    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('settings', 15) + '赛事信息</h3><span class="tiny muted">房间码 <b class="mono" style="font-family:var(--mono)">' + esc(st.code) + '</b></span></div><div class="card-pad">' +
    '<div class="form-grid cols-3">' +
    '<div class="field" style="grid-column:span 2"><label class="field-label" for="s-name">房间 / 赛事标题</label><input class="input" id="s-name" data-fk="s-name" data-bind="meta.name" value="' + esc(d.meta.name) + '" placeholder="例如：星海杯春季赛 · 总决赛" maxlength="80"></div>' +
    '<div class="field"><label class="field-label" for="s-bo">赛制（BO）</label><select class="input" id="s-bo" data-fk="s-bo" data-bind="meta.bo">' + [1, 3, 5, 7, 9, 11, 13].map(n => '<option value="' + n + '"' + (String(n) === String(d.meta.bo) ? ' selected' : '') + '>BO' + n + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="field-label" for="s-event">赛事名称</label><input class="input" id="s-event" data-fk="s-event" data-bind="meta.eventName" value="' + esc(d.meta.eventName) + '" placeholder="星海杯春季赛" maxlength="80"></div>' +
    '<div class="field"><label class="field-label" for="s-stage">赛事阶段</label><input class="input" id="s-stage" data-fk="s-stage" data-bind="meta.stage" value="' + esc(d.meta.stage) + '" placeholder="总决赛 / 常规赛第 2 轮" maxlength="40"></div>' +
    '<div class="field"><label class="field-label" for="s-platform">平台 / 项目</label><input class="input" id="s-platform" data-fk="s-platform" data-bind="meta.platform" value="' + esc(d.meta.platform) + '" placeholder="5v5 MOBA" maxlength="40"></div>' +
    '<div class="field" style="grid-column:1/-1"><label class="field-label" for="s-poster">赛事海报 URL（可空，用于赛事信息画面）</label><input class="input" id="s-poster" data-fk="s-poster" data-bind="meta.posterUrl" value="' + esc(d.meta.posterUrl) + '" placeholder="https://… 或 /assets/… 留空使用默认海报排版"></div>' +
    '</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('shield', 15) + 'BP 规则</h3>' + (rulesLocked ? '<span class="tag tag-warn">' + esc(lockedTag) + '</span>' : '<span class="tag tag-green">可编辑</span>') + '</div><div class="card-pad">' +
    (rulesLocked ? '<div class="notice warn" style="margin-bottom:10px">' + esc(lockedNotice) + '</div>' : '') +
    '<div class="form-grid cols-3">' +
    '<div class="field"><label class="field-label" for="s-ban">每方禁用位</label><select class="input" id="s-ban" data-fk="s-ban" data-bind="rules.banCount" ' + (rulesLocked ? 'disabled' : '') + '>' + [0, 1, 2, 3, 4, 5].map(n => '<option value="' + n + '"' + (String(n) === String(d.rules.banCount) ? ' selected' : '') + '>' + (n === 0 ? '0 · 无禁用位' : n + ' 个禁用位') + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="field-label" for="s-sidesel">选边规则</label><select class="input" id="s-sidesel" data-fk="s-sidesel" data-bind="rules.sideSelect" ' + (rulesLocked ? 'disabled' : '') + '>' +
    [['alternate', '交替选边'], ['loser', '败方选边'], ['random', '随机选边'], ['host', '房主决定']].map(o => '<option value="' + o[0] + '"' + (d.rules.sideSelect === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
    '<div class="field"><label class="field-label" for="s-firstside">首局选边</label><select class="input" id="s-firstside" data-fk="s-firstside" data-bind="rules.firstSide" ' + (rulesLocked ? 'disabled' : '') + '><option value="blue"' + (d.rules.firstSide === 'blue' ? ' selected' : '') + '>蓝方</option><option value="red"' + (d.rules.firstSide === 'red' ? ' selected' : '') + '>红方</option></select></div>' +
    '<div class="field"><label class="field-label" for="s-bpsec">BP 每步倒计时（秒，0–120）</label><input class="input" id="s-bpsec" type="number" min="0" max="120" data-fk="s-bpsec" data-bind="rules.bpSeconds" value="' + esc(d.rules.bpSeconds) + '" ' + (rulesLocked ? 'disabled' : '') + '></div>' +
    '<div class="field"><label class="field-label" for="s-peak-rule">巅峰对决规则</label><select class="input" id="s-peak-rule" data-fk="s-peakrule" ' + (rulesLocked ? 'disabled' : '') + '>' +
    '<option value="off"' + (!d.rules.peakDuel ? ' selected' : '') + '>关闭</option><option value="last"' + (d.rules.peakDuel ? ' selected' : '') + '>最后局自动开启（peakDuel）</option><option value="manual"' + (ps.peakManual ? ' selected' : '') + '>手动（由巅峰对决页 / BP 台设为本局）</option></select>' +
    '<div class="tiny muted" style="margin-top:4px">“手动”仅作界面提示：将关闭自动规则，请到「巅峰对决」页或 BP 台点击「设为本局巅峰对决」。</div></div>' +
    '<div class="field"><label class="field-label" for="s-peaksec">巅峰对决揭晓计时（秒）</label><input class="input" id="s-peaksec" type="number" min="0" max="300" data-fk="s-peaksec" data-bind="rules.peakSeconds" value="' + esc(d.rules.peakSeconds) + '" ' + (rulesLocked ? 'disabled' : '') + '></div>' +
    '</div>' +
    '<div class="rule-summary"><b>' + esc(d.rules.globalBp ? '全局 BP · 已用英雄带入后续小局' : '非全局 BP · 每局独立') + '</b><span>' + (Number(d.rules.banCount) === 0 ? '本局不设禁用位，直接进入选人阶段（10 步）。' : '双方各 ' + d.rules.banCount + ' 个禁用位；' + ((Number(d.rules.banCount) >= 4) ? '第二轮禁用后完成剩余选人。' : '禁用结束后进入选人阶段。')) + (d.rules.peakDuel ? ' 巅峰对决在最后一局自动启用。' : '') + '</span></div>' +
    '<div class="hr"></div><div class="row wrap" style="gap:18px;margin-bottom:12px">' +
    '<label class="check"><input type="checkbox" data-fk="s-global" data-bind="rules.globalBp" ' + (d.rules.globalBp ? 'checked' : '') + ' ' + (rulesLocked ? 'disabled' : '') + '><span>全局 BP（globalBp）</span></label>' +
    '<label class="check"><input type="checkbox" data-fk="s-autopeakvideo" data-bind="rules.autoPlayPeakVideo" ' + (d.rules.autoPlayPeakVideo ? 'checked' : '') + ' ' + (rulesLocked ? 'disabled' : '') + '><span>巅峰对决揭晓时自动播放选手视频</span></label>' +
    '</div>' +
    '<div class="form-grid cols-3">' +
    '<label class="check"><input type="checkbox" data-fk="s-pol-ban" data-bind="rules.banOpponentUsed" ' + (d.rules.banOpponentUsed ? 'checked' : '') + ' ' + (rulesLocked ? 'disabled' : '') + '><span>对方已用英雄不可再禁用</span></label>' +
    '<label class="check"><input type="checkbox" data-fk="s-pol-reuse" data-bind="rules.reuseSelfUsed" ' + (d.rules.reuseSelfUsed ? 'checked' : '') + ' ' + (rulesLocked ? 'disabled' : '') + '><span>己方已用英雄不可再选</span></label>' +
    '<label class="check"><input type="checkbox" data-fk="s-pol-pick" data-bind="rules.pickOpponentUsed" ' + (d.rules.pickOpponentUsed ? 'checked' : '') + ' ' + (rulesLocked ? 'disabled' : '') + '><span>对方已用英雄可选</span></label>' +
    '</div>' +
    '<div class="form-grid cols-3" style="margin-top:10px">' +
    '<div class="field"><label class="field-label" for="s-ruletitle">自定义规则标题（可空）</label><input class="input" id="s-ruletitle" data-fk="s-ruletitle" data-bind="rules.ruleTitle" value="' + esc(d.rules.ruleTitle) + '" placeholder="空 = 自动生成" ' + (rulesLocked ? 'disabled' : '') + '></div>' +
    '<div class="field"><label class="field-label" for="s-rule1">自定义规则第一行（可空）</label><input class="input" id="s-rule1" data-fk="s-rule1" data-bind="rules.ruleLine1" value="' + esc(d.rules.ruleLine1) + '" placeholder="空 = 自动生成" ' + (rulesLocked ? 'disabled' : '') + '></div>' +
    '<div class="field"><label class="field-label" for="s-rule2">自定义规则第二行（可空）</label><input class="input" id="s-rule2" data-fk="s-rule2" data-bind="rules.ruleLine2" value="' + esc(d.rules.ruleLine2) + '" placeholder="空 = 自动生成" ' + (rulesLocked ? 'disabled' : '') + '></div>' +
    '</div></div></div>' +

    teamEditor('blue', d.teams.blue) + teamEditor('red', d.teams.red) +
    '</div>' +

    '<div class="stack">' +
    '<div class="card"><div class="card-head"><h3>' + icon('tv', 15) + '画面主题</h3><span class="tiny muted">StyleConfig</span></div><div class="card-pad">' +
    '<div class="field"><label class="field-label" for="s-theme">全局主题（style.theme）</label><select class="input" id="s-theme" data-fk="s-theme" data-bind="style.theme">' + THEMES.map(t => '<option value="' + t.id + '"' + (d.style.theme === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select></div>' +
    '<div class="tiny muted" style="margin:8px 0 10px">主题同时影响所有 Overlay 的配色。单场景主题覆盖（perScene）可在 Overlay 链接后用 &style=classic-silver | peak-purple | warm-gold 临时指定。</div>' +
    '<button class="btn btn-sm btn-primary" id="set-save-style" aria-label="保存主题" title="保存主题 (PATCH /style)">' + icon('check', 12) + '保存主题</button></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('swap', 15) + '换边与房间操作</h3></div><div class="card-pad stack-sm">' +
    '<button class="btn btn-block" id="set-swap-sides" aria-label="交换蓝红双方位置" title="交换蓝红（仅 BP 未开始时允许）">' + icon('swap', 14) + '交换蓝红位置</button>' +
    '<div class="tiny muted">仅当当前局 BP 为 idle 且未记录结果时服务端允许换边；否则返回 GAME_IN_PROGRESS。</div>' +
    '<div class="hr"></div>' +
    '<button class="btn btn-block btn-danger-ghost" id="set-delete" aria-label="删除本房间" title="删除房间">' + icon('trash', 14) + '删除房间</button>' +
    '<div class="tiny muted">删除房间将同时清除所有对局数据，无法恢复。</div></div></div>' +

    '<div class="card"><div class="card-head"><h3>' + icon('eye', 15) + '规则自动生成预览</h3></div><div class="card-pad">' +
    '<div class="rule-line">' + esc(previewRule(st, d)) + '</div>' +
    '<div class="tiny muted" style="margin-top:8px">以上为前端按当前草稿估算，实际以服务端 BP 状态返回的 ruleTitle / ruleLines 为准。</div></div></div>' +
    '</div></div>';

  // bind draft updates
  const onEdit = (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-bind]') : null;
    if (!b) return;
    if (b.type === 'checkbox') setPath(d, b.dataset.bind, b.checked);
    else if (b.tagName === 'SELECT' && b.dataset.bind === 'style.theme') { d.style.theme = b.value; }
    else setPath(d, b.dataset.bind, b.value);
    if (b.id === 's-peak-rule') {
      const v = b.value;
      d.rules.peakDuel = v === 'last';
      ps.peakManual = v === 'manual';
    }
  };
  root.addEventListener('input', onEdit);
  root.addEventListener('change', onEdit);

  const collectRules = () => {
    const r = d.rules;
    const out = {
      banCount: Number(r.banCount) || 0, globalBp: !!r.globalBp, peakDuel: !!r.peakDuel,
      sideSelect: r.sideSelect, firstSide: r.firstSide,
      bpSeconds: Math.max(0, Math.min(120, Number(r.bpSeconds) || 0)),
      peakSeconds: Math.max(0, Math.min(300, Number(r.peakSeconds) || 0)),
      autoPlayPeakVideo: !!r.autoPlayPeakVideo,
      globalBpPolicy: { banOpponentUsed: !!r.banOpponentUsed, reuseSelfUsed: !!r.reuseSelfUsed, pickOpponentUsed: !!r.pickOpponentUsed },
      ruleTitle: (r.ruleTitle || '').trim(), ruleLine1: (r.ruleLine1 || '').trim(), ruleLine2: (r.ruleLine2 || '').trim()
    };
    if (String(r.randomSeed || '').trim() !== '' && Number.isFinite(Number(r.randomSeed))) out.randomSeed = Number(r.randomSeed);
    return out;
  };

  // After a save, show fresh server state — but never discard edits the user
  // already started while the request/toast timer was in flight.
  const finishDraftSave = (snapshot, delay = 350) => setTimeout(() => {
    if (ps.draft && JSON.stringify(ps.draft) !== snapshot) return;
    ps.draft = null;
    ctx.rerender(true);
  }, delay);

  const saveRoom = async () => {
    if (!String(d.meta.name || '').trim()) { toast('请填写房间 / 赛事标题', 'warn', 1800); return; }
    const body = {
      name: d.meta.name.trim(), eventName: (d.meta.eventName || '').trim(), stage: (d.meta.stage || '').trim(),
      platform: (d.meta.platform || '').trim(), posterUrl: (d.meta.posterUrl || '').trim() || null
    };
    if (!rulesLocked) {
      body.bo = Number(d.meta.bo) || 1;
      body.rules = collectRules();
    }
    const snap = JSON.stringify(ps.draft);
    const res = await ctx.act(() => PATCH(ctx.roomApi(''), body), { ok: rulesLocked ? '赛事信息已保存（当前局已开始，赛制与规则已锁定）' : '房间与规则已保存', prefix: '保存失败' });
    if (res !== undefined) finishDraftSave(snap);
  };
  root.querySelector('#set-save').addEventListener('click', saveRoom);
  root.querySelector('#set-reload').addEventListener('click', () => { ps.draft = null; ps.peakManual = false; ctx.rerender(true); toast('已重新读取服务端数据', 'info', 1400); });
  root.querySelector('#set-save-style').addEventListener('click', async () => {
    const snap = JSON.stringify(ps.draft);
    const res = await ctx.act(() => PATCH(ctx.roomApi('/style'), { theme: d.style.theme }), { ok: '主题已保存', prefix: '保存主题失败' });
    if (res !== undefined) finishDraftSave(snap);
  });
  root.querySelector('#set-swap-sides').addEventListener('click', async () => {
    const snap = JSON.stringify(ps.draft);
    const res = await ctx.act(() => POST(ctx.roomApi('/teams/swap'), {}), { ok: '蓝红双方已交换', prefix: '换边失败' });
    if (res !== undefined) finishDraftSave(snap);
  });
  root.querySelector('#set-delete').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: '删除房间', message: '确定删除房间 ' + st.code + ' 吗？所有对局数据将被清除，无法恢复。', okText: '确认删除', danger: true });
    if (!ok) return;
    try { await DEL(ctx.roomApi('')); toast('房间已删除', 'success', 1600); location.hash = '#/'; }
    catch (e) { toast(e.message || '删除失败', 'error'); }
  });
  root.querySelectorAll('[data-save-team]').forEach(btn => btn.addEventListener('click', async () => {
    const side = btn.dataset.saveTeam;
    const t = d.teams[side];
    if (!String(t.name || '').trim()) { toast('请填写' + (side === 'blue' ? '蓝方' : '红方') + '队伍名称', 'warn', 1800); return; }
    const players = LANES.map((l, i) => {
      const p = t.players[i] || {};
      return {
        id: String(p.id || '').trim() || ('p' + uuid().slice(0, 8)),
        name: String(p.name || '').trim() || ('选手' + (i + 1)),
        lane: l.key,
        photoUrl: p.photoUrl || null,
        signatureHeroId: p.signatureHeroId || null,
        nationality: p.nationality || undefined
      };
    });
    const ids = new Set(players.map(p => p.id));
    if (ids.size !== 5) { toast('5 名选手的 ID 必须互不相同', 'error'); return; }
    const body = {
      id: t.id || undefined, name: t.name.trim(), shortName: (t.shortName || t.name).trim().slice(0, 4),
      logoUrl: (t.logoUrl || '').trim() || null, color: /^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : (side === 'blue' ? '#2f6fe4' : '#e04848'),
      region: (t.region || '').trim(), players, subs: t.subs || []
    };
    const snap = JSON.stringify(ps.draft);
    const res = await ctx.act(() => PUT(ctx.roomApi('/teams/' + side), body), { ok: (side === 'blue' ? '蓝方' : '红方') + '队伍已保存', prefix: '保存队伍失败' });
    if (res !== undefined) finishDraftSave(snap);
  }));
}

function previewRule(st, d) {
  const parts = ['BO' + (d.meta.bo || 1)];
  const ban = Number(d.rules.banCount) || 0;
  if (ban === 0) parts.push('无禁用位'); else parts.push('每方禁用 ' + ban + ' 位');
  if (d.rules.globalBp) parts.push('全局 BP');
  else parts.push('非全局 BP');
  if (d.rules.peakDuel) parts.push('巅峰对决（最后一局）');
  if (d.rules.autoPlayPeakVideo && d.rules.peakDuel) parts.push('揭晓自动播放选手视频');
  if (d.rules.sideSelect === 'alternate') parts.push('选边交替（首局' + (d.rules.firstSide === 'red' ? '红方' : '蓝方') + '）');
  else if (d.rules.sideSelect === 'loser') parts.push('败方选边');
  else if (d.rules.sideSelect === 'random') parts.push('随机选边');
  else parts.push('房主选边');
  return (d.rules.ruleTitle ? d.rules.ruleTitle + ' · ' : '') + parts.join(' · ');
}
