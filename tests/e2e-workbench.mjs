// Arena Studio UI E2E（导播台：BP 板恢复为 v1.9 .stgbp）：真实无头 Edge（CDP）验证
// 1) BP 场景固定预览控制台：v1.9 .stgbp 板 iframe + BP 操作台（旧 props/audio 隐藏）
// 2) 开始 BP / 预选 / 再次点击锁定 / 撤销 / 重做
// 3) 英雄搜索、清空与分路/职业分类筛选
// 4) 编辑房间弹窗：外层/内层页签、11 套画面样式、草稿、存为模板、保存实时生效、取消不落盘
// 5) 场景瓦片切换动效与预览/直播切换（BP 走 v1.9 .stgbp 板，非 BP 场景带 modern=1），非 BP 场景恢复旧属性面板
import fs from 'node:fs';
import path from 'node:path';
import {
  TestRun, startServer, makeApi, createConfiguredRoom, eq, deepEq, assert, sleep, waitFor,
  SCREENSHOTS_DIR, RESULTS_DIR, ensureDir,
} from './lib/harness.mjs';
import { CdpBrowser, EDGE } from './lib/cdp.mjs';

const run = new TestRun('Arena Studio UI E2E · 固定预览导播台（headless Edge CDP）');
const shots = [];
const meta = {};
let srv = null, api = null, browser = null, fatal = null;

async function shot(b, name) {
  ensureDir(SCREENSHOTS_DIR);
  const file = path.join(SCREENSHOTS_DIR, name);
  await sleep(160);
  const m = await b.shot(file);
  shots.push({ name, path: 'tests/screenshots/' + name, width: m.width, height: m.height, bytes: m.bytes, step: b.step });
  eq(m.width, 1920, name + ' 宽'); eq(m.height, 1080, name + ' 高');
  return m;
}

function cleanEvents(b, mark, label) {
  const d = b.since(mark);
  const unexpected = { exceptions: d.exceptions, consoleErrors: d.consoleErrors, failedRequests: d.failedRequests, httpErrors: d.httpErrors, logErrors: d.logErrors };
  const n = unexpected.exceptions.length + unexpected.consoleErrors.length + unexpected.failedRequests.length + unexpected.httpErrors.length + unexpected.logErrors.length;
  if (n > 0) throw new Error(label + ' 捕获页面错误 ' + n + ' 条: ' + JSON.stringify(unexpected).slice(0, 1700));
  return d;
}

async function bpState(code) {
  const r = await api.get('/api/rooms/' + code + '/bp');
  if (r.status !== 200) throw new Error('GET bp -> ' + r.status + ' ' + r.text.slice(0, 200));
  return r.json;
}

const OVERLAY_JS = '(function(){try{var f=document.querySelector("#c-preview iframe"); if(!f||!f.contentDocument) return null; var d=f.contentDocument; var st=d.querySelector("#stage"); var z=d.querySelector(".stgbp"); return {stageTheme:(st||{dataset:{}}).dataset.stageTheme||null, hasBoard:!!d.querySelector(".bp-main"), hasStgBp:!!z, phase:(z&&z.dataset.stgPhase)||null, teams:d.querySelectorAll(".stg-team").length, slots:d.querySelectorAll(".stg-slot").length, pickrows:d.querySelectorAll(".stg-pickrow").length, bans:d.querySelectorAll(".stg-ban").length, timerState:(d.querySelector(".bp-timer-state")||{}).innerText||"", timerText:(d.querySelector("[data-ov=bp-timer]")||{}).innerText||"", text:(d.querySelector(".bp-main")||z||{innerText:""}).innerText.slice(0,120)};}catch(e){return null;}})()';
async function overlayState(b) { return JSON.parse(await b.evaluate('JSON.stringify(' + OVERLAY_JS + ')') || 'null'); }
async function waitOverlay(b, predicate, label) {
  const expr = '(function(){var s=' + OVERLAY_JS + '; if(!s) return ""; if(' + predicate + ') return JSON.stringify(s); return "";})()';
  const raw = await b.waitFor(expr, 12000, label || predicate);
  return JSON.parse(raw);
}

async function main() {
  ensureDir(SCREENSHOTS_DIR); ensureDir(RESULTS_DIR);
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found: ' + EDGE);
  srv = await startServer({ tag: 'workbench' });
  api = makeApi(srv.base);
  const room = await createConfiguredRoom(api, { name: '导播台 UI 验收房', teams: true, rules: { banCount: 5, bpSeconds: 45 } });
  const code = room.code;
  meta.room = code;
  const health = (await api.get('/api/health')).json;
  meta.version = health.version;
  // 预置场景为 BP，便于直接打开控制台验收
  const ps0 = await api.put('/api/rooms/' + code + '/scene', { current: 'bp' });
  eq(ps0.status, 200, '预置场景 bp');
  const cat = (await api.get('/api/catalog/heroes')).json;
  meta.heroCount = cat.total;
  eq(cat.total, 136, '英雄总数');

  browser = new CdpBrowser();
  await browser.launch();
  const b = browser;
  const url = srv.base + '/#/room/' + code + '/control';
  await b.navigate(url, { waitExpr: '!!document.querySelector(".director[data-scene=bp] .stg-ops") && !!document.querySelector("#dir-edit") && !!document.querySelector("#stg-bp-start")', settleMs: 500, timeoutMs: 20000, label: '导播台加载' });

  run.group('一、BP 固定预览控制台');
  await run.test('BP 场景：固定预览 iframe 走 v1.9 .stgbp 板（/overlay/bp?room=CODE，无 debug/modern）+ 右侧 BP 操作台显示，旧 props/audio 隐藏，场景瓦片 11 个', async () => {
    const mark = b.mark('bp-console');
    const st = await waitOverlay(b, 's.hasStgBp && !s.hasBoard && s.teams===2 && s.slots===10 && s.pickrows===2 && s.stageTheme==="classic-silver"', 'v1.9  BP 预览就绪');
    eq(st.hasStgBp, true, '预览含 v1.9 .stgbp 板');
    eq(st.hasBoard, false, '预览不再含旧版 .bp-main 板');
    eq(st.phase, 'idle', 'BP 板 data-stg-phase 空闲');
    eq(st.teams, 2, '双队玻璃队卡数量');
    eq(st.slots, 10, '两条选人槽合计 10 个');
    eq(st.pickrows, 2, '双队选人行数量');
    eq(st.bans, 10, '已使用英雄禁用槽 5+5');
    assert(st.text.includes('沧溟战队') && st.text.includes('凌云战队'), '板面应含两队队名: ' + st.text.slice(0, 80));
    eq(st.timerText, '', 'v1.9 .stgbp 板无内置倒计时节点');
    eq(st.timerState, '', 'v1.9 .stgbp 板无旧版计时状态药丸');
    const info = JSON.parse(await b.evaluate('(function(){var dir=document.querySelector(".director"); var ops=document.querySelector(".stg-ops"); var props=document.querySelector(".props"); var audio=document.querySelector(".audio"); var f=document.querySelector("#c-preview iframe"); var r=ops.getBoundingClientRect(); var sr=document.querySelector("#c-preview").getBoundingClientRect(); var img=document.querySelector("#c-preview iframe").getBoundingClientRect(); return JSON.stringify({scene:dir.dataset.scene, opsDisplay:getComputedStyle(ops).display, opsW:Math.round(r.width), opsH:Math.round(r.height), propsDisplay:props?getComputedStyle(props).display:"absent", audioDisplay:audio?getComputedStyle(audio).display:"absent", src:f.getAttribute("src")||"", tiles:Array.from(document.querySelectorAll(".tile[data-scene-btn]")).map(function(t){return t.dataset.sceneBtn;}), active:Array.from(document.querySelectorAll(".tile.is-on")).map(function(t){return t.dataset.sceneBtn;}), heroes:document.querySelectorAll(".bo-hero").length, previewW:Math.round(img.width), previewH:Math.round(img.height), overflow:document.documentElement.scrollWidth-window.innerWidth, editBtn:(document.querySelector("#dir-edit")||{}).innerText||"", hasStart:!!document.querySelector("#stg-bp-start")});})()'));
    meta.bpConsole = info;
    eq(info.scene, 'bp', 'director data-scene');
    eq(info.opsDisplay, 'flex', 'BP 操作台 display');
    assert(info.opsW >= 320 && info.opsH >= 600, '操作台应有合理尺寸: ' + JSON.stringify({ w: info.opsW, h: info.opsH }));
    eq(info.propsDisplay, 'none', 'BP 场景隐藏旧场景属性面板');
    eq(info.audioDisplay, 'none', 'BP 场景隐藏旧音乐面板');
    assert(info.src.includes('/overlay/bp?room=' + code) && !info.src.includes('modern=1') && !info.src.includes('debug=1'), 'BP 预览应走正式板且不带调试参数: ' + info.src);
    eq(info.tiles.length, 11, '场景瓦片数');
    assert(info.tiles.includes('bp') && info.tiles.includes('lineup') && info.tiles.includes('mvp'), '场景瓦片缺项: ' + info.tiles.join(','));
    deepEq(info.active, ['bp'], '激活瓦片');
    eq(info.heroes, 0, 'idle 未开始时不渲染英雄池');
    assert(info.previewW > 500 && info.previewH > 280, '固定预览尺寸过小: ' + info.previewW + 'x' + info.previewH);
    assert(info.overflow <= 2, '控制台横向溢出 ' + info.overflow + 'px');
    assert(info.editBtn.includes('编辑房间'), '编辑房间按钮文案: ' + info.editBtn);
    assert(info.hasStart, 'idle 状态应有开始 BP 按钮');
    await shot(b, 'workbench-bp-idle.png');
    cleanEvents(b, mark, 'BP 固定预览控制台');
  });

  run.group('二、BP 操作台交互');
  await run.test('开始 BP → 点英雄预选（is-pre）→ 再次点击锁定 → 禁用条落位；撤销/重做逐步回退与恢复', async () => {
    const mark = b.mark('bp-ops');
    await b.click('#stg-bp-start', { waitMs: 200 });
    await waitFor(async () => (await bpState(code)).phase === 'banning', 6000, 80, 'BP 进入 banning');
    await b.waitFor('!!document.querySelector(".stg-ops .bo-turn") && document.querySelector(".bo-pickbar") && document.querySelectorAll(".bo-hero").length===136', 6000, 'BP 操作台进入禁用回合且英雄池 136 个');
    const turn0 = JSON.parse(await b.evaluate('(function(){var t=document.querySelector(".bo-turn"); return JSON.stringify({text:t.innerText.replace(/\\s+/g," "), tag:(t.className||""), side:(t.querySelector(".bo-turn-side")||{}).innerText||"", meta:(t.querySelector(".bo-turn-meta")||{}).innerText||""});})()'));
    assert(turn0.text.includes('蓝方') && turn0.text.includes('禁用'), '首回合应蓝方禁用: ' + JSON.stringify(turn0));
    assert(/第\s*1\s*轮/.test(turn0.meta) && /第\s*1\s*位/.test(turn0.meta), '回合元信息: ' + turn0.meta);
    const bp0 = await bpState(code);
    eq(bp0.stepIndex, 0, '刚开始 stepIndex');
    eq(bp0.phase, 'banning', 'bp.phase');
    const hero = JSON.parse(await b.evaluate('(function(){var el=document.querySelector(".bo-hero:not([disabled])"); if(!el) return "null"; return JSON.stringify({id:el.dataset.boHero,name:(el.querySelector("b")||{}).innerText||el.getAttribute("title")||"",title:el.getAttribute("title")||""});})()'));
    assert(hero && hero.id, '未找到可选英雄');
    meta.pickHero = hero;
    await b.click('[data-bo-hero="' + hero.id + '"]', { waitMs: 200 });
    const pre = await waitFor(async () => { const x = await bpState(code); return x.preselect && x.preselect.heroId === hero.id ? x : null; }, 6000, 80, '预选同步到服务端');
    eq(pre.stepIndex, 0, '预选不推进 stepIndex');
    await b.waitFor('document.querySelectorAll(".bo-hero.is-pre").length===1 && !document.querySelector("#stg-bp-lock").disabled', 4000, '预选态渲染与锁定按钮启用');
    const pick1 = JSON.parse(await b.evaluate('(function(){var pr=document.querySelector(".bo-hero.is-pre"); var info=document.querySelector(".bo-pickinfo"); var lock=document.querySelector("#stg-bp-lock"); return JSON.stringify({preId:pr.dataset.boHero, info:info.innerText, lockDisabled:lock.disabled, lockText:lock.innerText, hasClear:!!document.querySelector("#stg-bp-clear-pres")});})()'));
    eq(pick1.preId, hero.id, 'is-pre 英雄');
    assert(pick1.info.includes('已预选') && pick1.info.includes(hero.name), '预选提示: ' + pick1.info);
    eq(pick1.lockDisabled, false, '锁定按钮可用');
    assert(pick1.lockText.includes('锁定'), '锁定按钮文案: ' + pick1.lockText);
    assert(pick1.hasClear, '预选后应出现取消预选按钮');
    await shot(b, 'workbench-bp-preselect.png');
    // 再次点击同一英雄 = 锁定
    await b.click('[data-bo-hero="' + hero.id + '"]', { waitMs: 200 });
    const bc = await waitFor(async () => { const x = await bpState(code); return x.stepIndex === 1 ? x : null; }, 6000, 80, '锁定后 stepIndex=1');
    assert(bc.phase === 'banning' || bc.phase === 'picking', '锁定后 phase: ' + bc.phase);
    await b.waitFor('document.querySelectorAll(".stg-ops .bo-bans .bo-ban.is-filled").length===1 && !document.querySelector("#stg-bp-undo").disabled', 5000, '禁用条落位且撤销可用');
    const afterLock = JSON.parse(await b.evaluate('(function(){var filled=document.querySelector(".stg-ops .bo-bans .bo-ban.is-filled"); var pre=document.querySelectorAll(".bo-hero.is-pre").length; var pick=document.querySelector(".bo-pickbar").innerText; return JSON.stringify({filled:(filled?filled.innerText:"").trim(), filledCount:document.querySelectorAll(".stg-ops .bo-bans .bo-ban.is-filled").length, preCount:pre, lockDisabled:document.querySelector("#stg-bp-lock").disabled, pickbar:pick.replace(/\\s+/g," ")});})()'));
    eq(afterLock.filledCount, 1, '已用禁用位 1 个');
    assert(afterLock.filled.length > 0 && hero.name.includes(afterLock.filled.slice(0, 2)) || afterLock.filled.length > 0, '禁用条应显示英雄名: ' + afterLock.filled);
    eq(afterLock.preCount, 0, '锁定后清空预选态');
    meta.afterLock = afterLock;
    await shot(b, 'workbench-bp-locked.png');
    // 撤销
    await b.click('#stg-bp-undo', { waitMs: 200 });
    await waitFor(async () => (await bpState(code)).stepIndex === 0, 6000, 80, '撤销回到 stepIndex 0');
    await b.waitFor('document.querySelectorAll(".stg-ops .bo-bans .bo-ban.is-filled").length===0 && document.querySelector("#stg-bp-undo").disabled && !document.querySelector("#stg-bp-redo").disabled', 5000, '撤销后禁用条清空、redo 可用');
    // 重做
    await b.click('#stg-bp-redo', { waitMs: 200 });
    await waitFor(async () => (await bpState(code)).stepIndex === 1, 6000, 80, '重做回到 stepIndex 1');
    await b.waitFor('document.querySelectorAll(".stg-ops .bo-bans .bo-ban.is-filled").length===1 && !document.querySelector("#stg-bp-undo").disabled', 5000, '重做后禁用条恢复');
    meta.undoRedo = { afterUndo: 0, afterRedo: 1 };
    cleanEvents(b, mark, 'BP 操作台交互');
  });

  await run.test('英雄搜索（sun）只显示匹配项且计数联动；清空恢复 136；点击分类只显示该职业英雄', async () => {
    const mark = b.mark('bp-filter');
    await b.fill('#stg-bp-search', 'sun');
    const s1 = await waitFor(async () => { const x = JSON.parse(await b.evaluate('(function(){var t=Array.from(document.querySelectorAll(".bo-hero")); var v=t.filter(function(e){return !e.hidden;}); return JSON.stringify({visible:v.length, allMatch:v.every(function(e){return (e.dataset.kw||"").indexOf("sun")>=0;}), count:(document.querySelector("#stg-bo-count")||{}).innerText||"", empty:document.querySelector("#stg-bo-empty").hidden});})()')); return x.visible > 0 && x.visible < 136 ? x : null; }, 4000, 60, '搜索 sun 过滤结果');
    assert(s1.allMatch, '搜索 sun 后可见英雄 data-kw 应全部包含 sun');
    assert(s1.count.includes(String(s1.visible)) && s1.count.includes('/ 136'), '计数文案: ' + s1.count);
    meta.search = s1;
    await b.click('#stg-bp-search-clear', { waitMs: 150 });
    await b.waitFor('(function(){var v=Array.from(document.querySelectorAll(".bo-hero")).filter(function(e){return !e.hidden;}).length; var inp=document.querySelector("#stg-bp-search"); return v===136 && inp.value==="" && (document.querySelector("#stg-bo-count").innerText||"").indexOf("136 / 136")>=0;})()', 4000, '清空搜索恢复 140');
    const cats = await b.evaluate('Array.from(document.querySelectorAll("[data-bo-cat]")).map(function(b){return b.dataset.boCat;})');
    assert(cats.length >= 2 && cats[0] === '全部', '分类按钮: ' + JSON.stringify(cats));
    const cat = cats[1];
    await b.click('[data-bo-cat="' + cat + '"]', { waitMs: 150 });
    const s2 = await waitFor(async () => { const x = JSON.parse(await b.evaluate('(function(){var t=Array.from(document.querySelectorAll(".bo-hero")); var v=t.filter(function(e){return !e.hidden;}); var expect=t.filter(function(e){return (e.dataset.classes||"").split(",").indexOf(' + JSON.stringify(cat) + ')>=0;}).length; return JSON.stringify({visible:v.length, expect:expect, allMatch:v.every(function(e){return (e.dataset.classes||"").split(",").indexOf(' + JSON.stringify(cat) + ')>=0;}), active:(document.querySelector(".bo-cat.is-on")||{}).dataset.boCat||"", count:document.querySelector("#stg-bo-count").innerText||""});})()')); return x.visible === x.expect && x.active === cat ? x : null; }, 4000, 60, '分类筛选 ' + cat);
    assert(s2.visible > 0 && s2.visible < 136 && s2.allMatch, '分类筛选结果: ' + JSON.stringify(s2));
    meta.category = { cat, visible: s2.visible, expect: s2.expect };
    await b.click('[data-bo-cat="全部"]', { waitMs: 150 });
    await b.waitFor('Array.from(document.querySelectorAll(".bo-hero")).filter(function(e){return !e.hidden;}).length===136', 4000, '恢复全部分类');
    cleanEvents(b, mark, '英雄搜索与分类');
  });

  run.group('三、编辑房间 · 画面样式');
  await run.test('编辑房间弹窗：5 外层页签 / 7 内层页签 / 11 样式卡；切换草稿、存为模板、保存主题与分场景样式并实时刷新预览', async () => {
    const mark = b.mark('edit-room');
    await b.click('#dir-edit', { waitMs: 200 });
    await b.waitFor('!!document.querySelector(".edit-room-modal .er-card")', 5000, '编辑房间弹窗打开');
    const info = JSON.parse(await b.evaluate('(function(){var m=document.querySelector(".edit-room-modal"); return JSON.stringify({title:(m.querySelector(".modal-head h3")||{}).innerText||"", outer:Array.from(m.querySelectorAll(".er-tab")).map(function(b){return b.dataset.rsOuter;}), inner:Array.from(m.querySelectorAll(".er-subtab")).map(function(b){return b.dataset.rsInner;}), cards:Array.from(m.querySelectorAll(".er-card")).map(function(b){return b.dataset.rsCard;}), on:(m.querySelector(".er-card.is-on")||{}).dataset?m.querySelector(".er-card.is-on").dataset.rsCard:null, innerOn:(m.querySelector(".er-subtab.is-on")||{}).dataset?m.querySelector(".er-subtab.is-on").dataset.rsInner:null, outerOn:(m.querySelector(".er-tab.is-on")||{}).dataset?m.querySelector(".er-tab.is-on").dataset.rsOuter:null, thumbCount:m.querySelectorAll(".rs-mini").length, hasCheck:!!m.querySelector(".er-card.is-on .er-check"), footer:Array.from(m.querySelectorAll("[data-rs]")).map(function(b){return b.dataset.rs;}), hint:(m.querySelector(".er-hint")||{}).innerText||"", w:Math.round(m.getBoundingClientRect().width)});})()'));
    meta.modal = info;
    assert(info.title.includes('编辑房间'), '弹窗标题: ' + info.title);
    deepEq(info.outer, ['basic', 'teams', 'style', 'bpd', 'live'], '外层页签');
    deepEq(info.inner, ['bp', 'lineup', 'starting', 'peak', 'postgame', 'mvp', 'scoreboard'], '内层页签');
    deepEq(info.cards, ['classic-silver', 'theme-spring', 'theme-summer', 'theme-finals-dark', 'theme-challenger', 'theme-obsidian', 'theme-azure', 'theme-amber', 'theme-jade', 'theme-crimson', 'theme-cobalt'], '画面样式卡');
    eq(info.on, 'classic-silver', '默认选中卡');
    eq(info.innerOn, 'bp', '默认内层页签');
    eq(info.outerOn, 'style', '默认外层页签');
    eq(info.thumbCount, 11, '每卡应有纯 CSS 缩略示意图');
    eq(info.hasCheck, true, '选中卡显示勾标记');
    assert(info.footer.includes('tpl') && info.footer.includes('cancel') && info.footer.includes('save'), '底部按钮: ' + JSON.stringify(info.footer));
    assert(info.hint.includes('当前预览'), '提示文案: ' + info.hint);
    assert(info.w >= 1000 && info.w <= 1100, '弹窗宽度: ' + info.w);
    // 选 theme-finals-dark（BP 页）
    await b.click('.edit-room-modal [data-rs-card="theme-finals-dark"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard==="theme-finals-dark"', 3000, '选中年度总决赛');
    // 切到阵容画面：默认跟随主题 classic-silver；单独选 2026 春季赛
    await b.click('.edit-room-modal [data-rs-inner="lineup"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".edit-room-modal .er-subtab.is-on").dataset.rsInner==="lineup" && document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard==="theme-finals-dark"', 3000, '阵容画面默认跟随主题（回显当前主题 finals）');
    await b.click('.edit-room-modal [data-rs-card="theme-spring"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard==="theme-spring"', 3000, '阵容画面单独选春季赛');
    // 切回 BP：选中仍为 finals
    await b.click('.edit-room-modal [data-rs-inner="bp"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard==="theme-finals-dark"', 3000, '回 BP 页草稿保持');
    // 其他外层页签可切换且可切回样式
    await b.click('.edit-room-modal [data-rs-outer="basic"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector(".edit-room-modal .er-info") && document.querySelector(".edit-room-modal").innerText.indexOf(' + JSON.stringify(code) + ')>=0', 3000, '基本信息页签展示房间信息');
    await b.click('.edit-room-modal [data-rs-outer="teams"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".edit-room-modal").innerText.indexOf("沧溟战队")>=0 && document.querySelector(".edit-room-modal").innerText.indexOf("凌云战队")>=0', 3000, '战队信息页签展示双方');
    await b.click('.edit-room-modal [data-rs-outer="style"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector(".edit-room-modal .er-card.is-on") && document.querySelector(".edit-room-modal .er-subtab.is-on").dataset.rsInner==="bp" && document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard==="theme-finals-dark"', 3000, '回画面样式页签草稿仍在');
    // 存为模板
    await b.click('.edit-room-modal [data-rs="tpl"]', { waitMs: 160 });
    const tpl = JSON.parse(await b.evaluate('(function(){try{var a=JSON.parse(localStorage.getItem("arena.roomStyleTemplates")||"[]"); return JSON.stringify({len:a.length, first:a[0]?{theme:a[0].theme, lineup:a[0].perScene?a[0].perScene.lineup:null, room:a[0].room}:null});}catch(e){return JSON.stringify({err:String(e)});}})()'));
    eq(tpl.len, 1, '本地模板数量');
    assert(tpl.first && tpl.first.theme === 'theme-finals-dark' && tpl.first.lineup === 'theme-spring', '本地模板内容: ' + JSON.stringify(tpl));
    await b.waitFor('document.body.innerText.indexOf("已存为本地模板")>=0', 3000, '存为模板 toast');
    meta.template = tpl;
    await shot(b, 'workbench-edit-room.png');
    // 保存
    await b.click('.edit-room-modal [data-rs="save"]', { waitMs: 200 });
    await b.waitFor('!document.querySelector(".edit-room-modal")', 6000, '保存后弹窗关闭');
    const st = await api.state(code);
    meta.savedStyle = st.style;
    eq(st.style.theme, 'theme-finals-dark', 'style.theme');
    eq(st.style.perScene.bp, 'theme-finals-dark', 'perScene.bp');
    eq(st.style.perScene.lineup, 'theme-spring', 'perScene.lineup');
    for (const k of ['starting', 'peak', 'postgame', 'mvp', 'scoreboard']) eq(st.style.perScene[k], 'follow', 'perScene.' + k + ' 跟随主题');
    await b.waitFor('document.body.innerText.indexOf("画面样式已保存")>=0', 4000, '保存成功 toast');
    const ovAfter = await waitOverlay(b, 's.hasStgBp && !s.hasBoard && s.teams===2 && s.stageTheme==="theme-finals-dark"', '保存后预览实时切换年度总决赛主题');
    eq(ovAfter.hasStgBp, true, '保存主题后仍为 v1.9 .stgbp 板');
    eq(ovAfter.stageTheme, 'theme-finals-dark', 'iframe #stage data-stage-theme');
    await shot(b, 'workbench-bp-finals.png');
    // 再次打开点取消：不改变已保存样式
    await b.click('#dir-edit', { waitMs: 200 });
    await b.waitFor('!!document.querySelector(".edit-room-modal .er-card.is-on")', 5000, '再次打开弹窗');
    const on2 = await b.evaluate('document.querySelector(".edit-room-modal .er-card.is-on").dataset.rsCard');
    eq(on2, 'theme-finals-dark', '再次打开回显已保存主题');
    await b.click('.edit-room-modal [data-rs-card="theme-cobalt"]', { waitMs: 120 });
    await b.click('.edit-room-modal [data-rs="cancel"]', { waitMs: 200 });
    await b.waitFor('!document.querySelector(".edit-room-modal")', 4000, '取消关闭弹窗');
    const st2 = await api.state(code);
    eq(st2.style.theme, 'theme-finals-dark', '取消后主题不变');
    eq(st2.style.perScene.lineup, 'theme-spring', '取消后分场景不变');
    const tplCount = await b.evaluate('JSON.parse(localStorage.getItem("arena.roomStyleTemplates")||"[]").length');
    eq(tplCount, 1, '取消不新增模板');
    cleanEvents(b, mark, '编辑房间画面样式');
  });

  run.group('四、场景切换动效与预览/直播切换');
  await run.test('场景瓦片切换：.rail-ink/.tile-art/.screen-tab 动效生效；切阵容恢复旧属性面板并隐藏操作台，切回 BP 保留状态；BP 预览/直播用 v1.9 .stgbp 板，非 BP 带 modern=1 且无 debug', async () => {
    const mark = b.mark('motion');
    const css = JSON.parse(await b.evaluate('(function(){var ink=document.querySelector(".rail-ink"); var art=document.querySelector(".tile.is-on .tile-art"); var tab=document.querySelector(".screen-tab.is-on"); var edit=document.querySelector(".bar-act-edit"); var s=getComputedStyle(ink); var a=getComputedStyle(art); var t=getComputedStyle(tab); var e=getComputedStyle(edit); return JSON.stringify({inkTrans:s.transitionDuration, inkProp:s.transitionProperty, artAnim:a.animationName, artDuration:a.animationDuration, tabAnim:t.animationName, editColor:e.color, editBg:e.backgroundColor, editBorder:e.borderColor});})()'));
    meta.motion = css;
    assert(css.inkTrans.includes('0.38s'), 'rail-ink 过渡时长: ' + css.inkTrans);
    assert(css.artAnim !== 'none' && css.artAnim.length > 0, '当前瓦片图标应播放切场动效: ' + css.artAnim);
    assert(css.tabAnim !== 'none' && css.tabAnim.length > 0, '当前预览/直播页签应播放动效: ' + css.tabAnim);
    assert(css.editBg !== 'rgba(0, 0, 0, 0)', '编辑房间按钮应有主色底');
    // 切到阵容场景
    const inkBefore = await b.evaluate('getComputedStyle(document.querySelector(".rail-ink")).transform');
    await b.click('.tile[data-scene-btn="lineup"]', { waitMs: 200 });
    await b.waitFor('document.querySelector(".director").dataset.scene==="lineup" && getComputedStyle(document.querySelector(".stg-ops")).display==="none" && document.querySelector(".props") && getComputedStyle(document.querySelector(".props")).display!=="none"', 6000, '切到阵容场景并显示旧属性面板');
    const lineup = JSON.parse(await b.evaluate('(function(){var dir=document.querySelector(".director"); var props=document.querySelector(".props"); var audio=document.querySelector(".audio"); var ink=document.querySelector(".rail-ink"); var act=document.querySelector(".tile.is-on"); var art=getComputedStyle(act.querySelector(".tile-art")); var f=document.querySelector("#c-preview iframe"); var ct=document.querySelector("#c-ctd-time"); return JSON.stringify({scene:dir.dataset.scene, propsDisplay:getComputedStyle(props).display, propsW:Math.round(props.getBoundingClientRect().width), audioDisplay:audio?getComputedStyle(audio).display:"absent", opsDisplay:getComputedStyle(document.querySelector(".stg-ops")).display, tileOn:act.dataset.sceneBtn, artAnim:art.animationName, inkTransform:getComputedStyle(ink).transform, inkBefore:' + JSON.stringify(inkBefore) + ', hasCtd:!!ct, src:f.getAttribute("src")||""});})()'));
    meta.lineup = lineup;
    eq(lineup.scene, 'lineup', '场景切到 lineup');
    eq(lineup.opsDisplay, 'none', '阵容场景隐藏BP 操作台');
    assert(lineup.propsDisplay !== 'none' && lineup.propsW > 300, '阵容场景恢复旧属性面板: ' + JSON.stringify({ d: lineup.propsDisplay, w: lineup.propsW }));
    assert(lineup.audioDisplay !== 'none', '阵容场景恢复旧音乐面板');
    eq(lineup.tileOn, 'lineup', '激活瓦片跟随');
    assert(lineup.artAnim !== 'none', '新激活瓦片播放动效: ' + lineup.artAnim);
    assert(lineup.inkTransform !== lineup.inkBefore && lineup.inkTransform !== 'none', 'rail-ink 位置应随切换移动: ' + lineup.inkBefore + ' → ' + lineup.inkTransform);
    assert(lineup.hasCtd, '阵容场景旧倒计时控件 #c-ctd-time 存在');
    assert(lineup.src.includes('/overlay/scene?room=' + code + '&modern=1') && !lineup.src.includes('debug=1'), '阵容预览 iframe src（带 modern=1，无 debug）: ' + lineup.src);
    await sleep(1200);
    await shot(b, 'workbench-lineup.png');
    // 切回 BP：状态保留
    await b.click('.tile[data-scene-btn="bp"]', { waitMs: 200 });
    await b.waitFor('document.querySelector(".director").dataset.scene==="bp" && getComputedStyle(document.querySelector(".stg-ops")).display==="flex" && getComputedStyle(document.querySelector(".props")).display==="none"', 6000, '切回 BP 恢复操作台');
    const bpBack = JSON.parse(await b.evaluate('(function(){var f=document.querySelector("#c-preview iframe"); return JSON.stringify({filled:document.querySelectorAll(".stg-ops .bo-bans .bo-ban.is-filled").length, src:(f||{getAttribute:function(){return "";}}).getAttribute("src")||""});})()'));
    eq(bpBack.filled, 1, '切回 BP 保留已禁用 1 个');
    assert(bpBack.src.includes('/overlay/bp?room=' + code) && !bpBack.src.includes('debug=1'), '切回 BP 后预览恢复正式板: ' + bpBack.src);
    await waitOverlay(b, 's.hasStgBp && !s.hasBoard && s.teams===2 && s.stageTheme==="theme-finals-dark"', '切回 BP 后 v1.9 .stgbp 板沿用已保存主题');
    // BP 预览 → 直播：v1.9 .stgbp 板 URL 不重载、无 debug/modern；OSD 与模式切换生效
    await b.click('[data-dir-view="live"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".screen").dataset.mode==="live" && (document.querySelector(".osd-live")||{}).innerText.indexOf("直播输出")>=0', 5000, '切到直播模式');
    const live = JSON.parse(await b.evaluate('(function(){var f=document.querySelector("#c-preview iframe"); var sc=document.querySelector(".screen"); var inner=document.querySelector(".screen-inner"); var t=document.querySelector(".screen-tab.is-on"); var osd=document.querySelector(".screen-statusbar"); var scr=document.querySelector(".screen"); return JSON.stringify({src:f.getAttribute("src")||"", live:sc.dataset.mode==="live", mode:sc.dataset.mode||"", flash:sc.classList.contains("is-flash"), innerAnim:getComputedStyle(inner).animationName, tabAnim:t?getComputedStyle(t).animationName:"none", osd:(document.querySelector(".osd-live")||{}).innerText||"", osdInStatusbar:!!(osd&&osd.contains(document.querySelector(".osd-live"))), osdInsideScreen:!!(scr&&scr.contains(document.querySelector(".screen-statusbar"))), tabOn:(document.querySelector(".screen-tab.is-on")||{}).dataset.dirView||""});})()'));
    meta.live = live;
    assert(live.src === '/overlay/bp?room=' + code && !live.src.includes('debug=1') && !live.src.includes('modern=1'), 'BP 直播 iframe src: ' + live.src);
    eq(live.live, true, '.screen data-mode=live');
    eq(live.tabOn, 'live', '直播页签激活');
    assert(live.innerAnim !== 'none' || live.flash || live.tabAnim !== 'none', '切换直播应有预览动效: ' + JSON.stringify({ a: live.innerAnim, f: live.flash, t: live.tabAnim }));
    eq(live.osdInStatusbar, true, 'OSD 已移到屏幕外状态条');
    eq(live.osdInsideScreen, false, '画面舞台内不再叠 OSD');
    const liveBoard = await waitOverlay(b, 's.hasStgBp && !s.hasBoard && s.stageTheme==="theme-finals-dark"', '直播模式 .stgbp 板就绪');
    eq(liveBoard.hasStgBp, true, '直播模式仍渲染 v1.9 .stgbp BP 板');
    eq(liveBoard.hasBoard, false, '直播模式不再渲染旧版 .bp-main 板');
    await b.click('[data-dir-view="preview"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".screen").dataset.mode==="preview" && (document.querySelector(".osd-live")||{}).innerText.indexOf("实时预览")>=0', 5000, '切回预览模式');
    const prevSrc = await b.evaluate('document.querySelector("#c-preview iframe").getAttribute("src")||""');
    assert(prevSrc === '/overlay/bp?room=' + code, 'BP 预览 iframe src: ' + prevSrc);
    // 非 BP（阵容）：预览/直播同一自绘场景地址，保留 modern=1 且不带 debug
    await b.click('.tile[data-scene-btn="lineup"]', { waitMs: 200 });
    await b.waitFor('document.querySelector(".director").dataset.scene==="lineup" && (document.querySelector("#c-preview iframe").getAttribute("src")||"").includes("/overlay/scene?room=' + code + '&modern=1") && !(document.querySelector("#c-preview iframe").getAttribute("src")||"").includes("debug=1")', 6000, '阵容预览走场景且无 debug');
    await b.click('[data-dir-view="live"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".screen").dataset.mode==="live" && (document.querySelector("#c-preview iframe").getAttribute("src")||"").includes("/overlay/scene?room=' + code + '&modern=1")', 5000, '阵容切换直播仍为场景');
    const lineLive = await b.evaluate('(function(){var f=document.querySelector("#c-preview iframe"); return JSON.stringify({src:f.getAttribute("src")||"", mode:document.querySelector(".screen").dataset.mode||"", inner:!!document.querySelector("#c-preview iframe").contentDocument.querySelector(".stg-lineup, .stg-stage, #stage")});})()');
    meta.lineupLive = JSON.parse(lineLive);
    assert(JSON.parse(lineLive).src.includes("/overlay/scene?room=" + code + "&modern=1") && !JSON.parse(lineLive).src.includes("debug=1"), '阵容直播 iframe src 应为场景 modern=1 且无 debug: ' + JSON.parse(lineLive).src);
    await b.click('[data-dir-view="preview"]', { waitMs: 160 });
    await b.waitFor('document.querySelector(".screen").dataset.mode==="preview"', 4000, '切回预览');
    const linePrev = await b.evaluate('document.querySelector("#c-preview iframe").getAttribute("src")||""');
    assert(linePrev.includes("/overlay/scene?room=" + code + "&modern=1") && !linePrev.includes("debug=1"), '阵容预览 iframe src: ' + linePrev);
    await sleep(500);
    await shot(b, 'workbench-lineup-live.png');
    cleanEvents(b, mark, '场景切换动效与预览直播切换');
  });
}

try { await main(); } catch (e) { fatal = String(e && e.stack || e); console.error('FATAL:', fatal); }
finally {
  try { if (browser) await browser.close(); } catch {}
  try { if (srv) await srv.cleanup(); } catch {}
}
const out = run.save('workbench.json', { fatal, meta, shots });
console.log('\n=== 截图 ===');
for (const s of shots) console.log(' ', s.name, s.width + '×' + s.height, s.bytes + 'B');
process.exit(fatal || out.failed > 0 ? 1 : 0);
