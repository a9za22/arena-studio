// ARENA STUDIO — 编辑房间 · 画面样式
// 缩略图为项目自有 CSS 绘制的示意图。
import { esc } from './util.js';
import { icon } from './icons.js';

export const STAGE_THEMES = [
  { id: 'classic-silver', name: '默认 · 银白玻璃' },
  { id: 'theme-spring', name: '清风青绿' },
  { id: 'theme-summer', name: '海蓝盛夏' },
  { id: 'theme-finals-dark', name: '曜金暗夜' },
  { id: 'theme-challenger', name: '星紫电光' },
  { id: 'theme-obsidian', name: '玄黑赤金' },
  { id: 'theme-azure', name: '蔚蓝竞技' },
  { id: 'theme-amber', name: '琥珀殿堂' },
  { id: 'theme-jade', name: '翠玉轻玻璃' },
  { id: 'theme-crimson', name: '炽红对撞' },
  { id: 'theme-cobalt', name: '钴蓝冰晶' }
];
const OUTER_TABS = [
  { key: 'basic', name: '基本' },
  { key: 'teams', name: '战队信息编辑' },
  { key: 'style', name: '画面样式' },
  { key: 'bpd', name: 'BP 画面' },
  { key: 'live', name: '直播端' }
];
const INNER_TABS = [
  { key: 'bp', name: 'BP 画面' },
  { key: 'lineup', name: '阵容画面' },
  { key: 'starting', name: '首发画面' },
  { key: 'peak', name: '巅峰对决画面' },
  { key: 'postgame', name: '赛后数据画面' },
  { key: 'mvp', name: 'MVP 画面' },
  { key: 'scoreboard', name: '计分板' }
];
const SCENE_LABEL = {};
for (const t of INNER_TABS) SCENE_LABEL[t.key] = t.name;
function themeLabel(id) { const t = STAGE_THEMES.find(x => x.id === id); return t ? t.name : id; }

function miniPreview(id) {
  let slots = '';
  for (let i = 0; i < 5; i++) slots += '<i class="rs-mini-slot' + (i < 3 ? ' is-on' : '') + '"></i>';
  return '<div class="rs-mini" data-t="' + esc(id) + '" aria-hidden="true">' +
    '<span class="rs-mini-mesh m1"></span><span class="rs-mini-mesh m2"></span>' +
    '<span class="rs-mini-panel left"><i></i><i></i><i></i></span>' +
    '<span class="rs-mini-slots">' + slots + '</span>' +
    '<span class="rs-mini-panel right"><i></i><i></i><i></i></span>' +
    '<span class="rs-mini-hud"><b></b><em></em><b></b></span>' +
  '</div>';
}

export function openEditRoomModal(ctx, st) {
  if (!st) return null;
  const rs = (st.style && typeof st.style === 'object') ? st.style : {};
  const draft = {
    outer: 'style',
    inner: 'bp',
    theme: rs.theme || 'classic-silver',
    perScene: Object.assign({}, rs.perScene || {})
  };
  for (const t of INNER_TABS) { if (!draft.perScene[t.key]) draft.perScene[t.key] = 'follow'; }
  const selFor = (scene) => { const v = draft.perScene[scene]; return (v && v !== 'follow') ? v : draft.theme; };

  const m = ctx.openModal({
    title: '编辑房间',
    width: 1080,
    className: 'edit-room-modal',
    body: '<div class="er-body" id="er-body"></div>',
    footer: '<button class="btn er-tpl" type="button" data-rs="tpl">' + icon('star', 14) + '<span>存为模板</span></button>' +
      '<span class="er-foot-spacer"></span>' +
      '<button class="btn" type="button" data-rs="cancel">取消</button>' +
      '<button class="btn btn-primary" type="button" data-rs="save">保存</button>'
  });
  const body = m.$('#er-body');
  if (!body) return m;

  function stylePanel() {
    const scene = draft.inner;
    const cur = selFor(scene);
    const innerTabs = INNER_TABS.map(t => '<button type="button" class="er-subtab' + (t.key === scene ? ' is-on' : '') + '" data-rs-inner="' + t.key + '">' + esc(t.name) + '</button>').join('');
    const cards = STAGE_THEMES.map(t => {
      const on = t.id === cur;
      return '<button type="button" class="er-card' + (on ? ' is-on' : '') + '" data-rs-card="' + esc(t.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="er-thumb">' + miniPreview(t.id) + (on ? '<span class="er-check">' + icon('check', 14) + '</span>' : '') + '</span>' +
        '<span class="er-card-name">' + esc(t.name) + '</span></button>';
    }).join('');
    return '<div class="er-subtabs" role="tablist" aria-label="场景画面">' + innerTabs + '</div>' +
      '<div class="er-grid" role="group" aria-label="画面样式">' + cards + '</div>';
  }
  function infoPanel(kind) {
    const blue = (st.teams && st.teams.blue) || {}, red = (st.teams && st.teams.red) || {};
    const game = (st.games && st.games[st.currentGameIndex || 0]) || {};
    const bp = game.bp || {};
    let title = '', rows = '', btn = '';
    if (kind === 'basic') {
      title = '房间基本信息';
      rows = [['房间名称', st.name || '未命名房间'], ['房间码', st.code], ['赛事名称', st.eventName || '—'], ['赛段', st.stage || '—'], ['赛制', 'BO' + (st.bo || '—')], ['当前场景', SCENE_LABEL[(st.scene && st.scene.current) || ''] || ((st.scene && st.scene.current) || '—')]];
      btn = '<button type="button" class="btn" data-rs-go="settings">前往设置页编辑</button>';
    } else if (kind === 'teams') {
      title = '战队信息';
      const team = (name, t, cls) => '<div class="er-team ' + cls + '"><h4>' + esc(name) + '</h4>' + ((t.players || []).map(p => '<span>' + esc(p.name || p.id) + '</span>').join('') || '<em>暂无选手</em>') + '</div>';
      rows = '';
      const teamsHtml = '<div class="er-teams">' + team(blue.name || '蓝方', blue, 'blue') + team(red.name || '红方', red, 'red') + '</div>';
      body.dataset.teams = '1';
      btn = '<button type="button" class="btn" data-rs-go="settings">前往设置页编辑战队</button>';
      return '<div class="er-info"><h4 class="er-info-title">' + title + '</h4>' + teamsHtml + '<div class="er-info-foot">' + btn + '</div></div>';
    } else if (kind === 'bpd') {
      title = 'BP 画面';
      const rule = bp.rule || {};
      rows = [['禁用位', (rule.banCount || 0) + ' 个 / 队'], ['全局 BP', rule.globalBp ? '开启' : '关闭'], ['每步时长', (rule.bpSeconds || 0) + ' 秒'], ['BP 版本', (bp.ruleTitle || '标准征召')], ['当前阶段', bp.phase || '—']];
      btn = '<button type="button" class="btn" data-rs-go="bp">前往 BP 详细页</button>';
    } else if (kind === 'live') {
      title = '直播端';
      rows = [['OBS 接入', '浏览器源 1920×1080'], ['场景画面', '跟随导播台当前场景'], ['计分板叠加', '对局画面链接自带']];
      btn = '<button type="button" class="btn btn-primary" data-rs-obs="1">打开全部 OBS 链接</button>';
    }
    const rowHtml = (rows || []).map(r => '<div class="er-kv"><span>' + esc(r[0]) + '</span><b>' + esc(String(r[1])) + '</b></div>').join('');
    return '<div class="er-info"><h4 class="er-info-title">' + esc(title) + '</h4><div class="er-kvs">' + rowHtml + '</div><div class="er-info-foot">' + btn + '</div></div>';
  }

  function paint() {
    const outerTabs = OUTER_TABS.map(t => '<button type="button" class="er-tab' + (t.key === draft.outer ? ' is-on' : '') + '" role="tab" aria-selected="' + (t.key === draft.outer ? 'true' : 'false') + '" data-rs-outer="' + t.key + '">' + esc(t.name) + '</button>').join('');
    let main = '';
    if (draft.outer === 'style') main = stylePanel();
    else main = infoPanel(draft.outer);
    body.innerHTML = '<div class="er-tabs" role="tablist" aria-label="编辑房间">' + outerTabs + '</div>' +
      '<div class="er-panel">' + main + '</div>' +
      '<div class="er-hint">当前预览：' + esc(themeLabel(selFor(draft.inner))) + ' · ' + esc(SCENE_LABEL[draft.inner] || '') + '（在导播台预览与 OBS 场景画面中实时生效）</div>';
    bind();
  }
  function bind() {
    body.querySelectorAll('[data-rs-outer]').forEach(b => b.addEventListener('click', () => { draft.outer = b.dataset.rsOuter; paint(); }));
    body.querySelectorAll('[data-rs-inner]').forEach(b => b.addEventListener('click', () => { draft.inner = b.dataset.rsInner; paint(); }));
    body.querySelectorAll('[data-rs-card]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.rsCard;
      draft.perScene[draft.inner] = id;
      if (draft.inner === 'bp') draft.theme = id;
      paint();
    }));
    body.querySelectorAll('[data-rs-go]').forEach(b => b.addEventListener('click', () => { m.close(); ctx.go(b.dataset.rsGo); }));
    body.querySelectorAll('[data-rs-obs]').forEach(b => b.addEventListener('click', () => { m.close(); ctx.openObsLinks(); }));
  }
  paint();

  const tplBtn = m.$('[data-rs="tpl"]');
  const cancelBtn = m.$('[data-rs="cancel"]');
  const saveBtn = m.$('[data-rs="save"]');
  if (cancelBtn) cancelBtn.addEventListener('click', () => m.close());
  if (tplBtn) tplBtn.addEventListener('click', () => {
    try {
      const key = 'arena.roomStyleTemplates';
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      list.unshift({ theme: draft.theme, perScene: Object.assign({}, draft.perScene), room: st.code, savedAt: Date.now() });
      localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));
      ctx.toast('已存为本地模板（' + themeLabel(draft.theme) + '）', 'success', 2200);
    } catch (e) { ctx.toast('存为模板失败', 'error', 1800); }
  });
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const payload = { theme: draft.theme, perScene: Object.assign({}, draft.perScene) };
      const ok = await ctx.act(() => ctx.api.PATCH(ctx.roomApi('/style'), payload), { ok: '画面样式已保存', prefix: '保存失败' });
      if (ok) m.close();
    } finally { saveBtn.disabled = false; }
  });
  return m;
}
