// Arena Studio UI E2E（房间工作台）：真实无头 Edge（CDP）验证
// 1) 非导播台房间页统一工作台外壳：通栏 54px 顶栏 + 左侧悬浮导航轨 + 浅灰蓝内容区；卡片/深色音乐卡/导航底栏不重叠
// 2) 导航点击切页正常，不破坏既有页面功能
// 3) 自绘场景五类画面（阵容/赛间/巅峰/赛后/MVP）真实数据渲染与截图
// 4) 控制台固定预览 iframe 切换场景时同样渲染对应场景画面
import fs from 'node:fs';
import path from 'node:path';
import {
  TestRun, startServer, makeApi, createConfiguredRoom, eq, deepEq, assert, sleep, waitFor,
  SCREENSHOTS_DIR, RESULTS_DIR, ensureDir,
} from './lib/harness.mjs';
import { CdpBrowser, EDGE } from './lib/cdp.mjs';

const run = new TestRun('Arena Studio UI E2E · 房间工作台外壳与场景画面（headless Edge CDP）');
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
  const failed = (d.failedRequests || []).filter(function (x) { const u = typeof x === 'string' ? x : (x && (x.url || x.request && x.request.url)) || ''; return !/favicon\.ico/.test(u); });
  const unexpected = { exceptions: d.exceptions || [], consoleErrors: d.consoleErrors || [], failedRequests: failed, httpErrors: d.httpErrors || [], logErrors: d.logErrors || [] };
  const n = unexpected.exceptions.length + unexpected.consoleErrors.length + unexpected.failedRequests.length + unexpected.httpErrors.length + unexpected.logErrors.length;
  if (n > 0) throw new Error(label + ' 捕获页面错误 ' + n + ' 条: ' + JSON.stringify(unexpected).slice(0, 1700));
  return d;
}

async function openRoomPage(b, base, code, pg) {
  await b.navigate(base + '/#/room/' + code + '/' + pg, {
    waitExpr: '!!document.querySelector("#page") && document.querySelector("#page").innerText.length > 30 && !!document.querySelector("#sidebar .nav-item[data-page=\\"' + pg + '\\"]")',
    settleMs: 600, timeoutMs: 20000, label: '房间页 ' + pg,
  });
  await sleep(260);
}

const AUDIT_JS = '(function(){var q=function(s){return document.querySelector(s);};var qa=function(s){return Array.prototype.slice.call(document.querySelectorAll(s));};var r=function(e){if(!e)return null;var b=e.getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),top:Math.round(b.top),bottom:Math.round(b.bottom),left:Math.round(b.left),right:Math.round(b.right)};};var app=q("#app");var sb=q("#sidebar");var tb=q("#topbar");var pg=q("#page");var foot=q("#sidebar .rail-foot");var items=qa("#sidebar .rail-nav .nav-item");var active=q("#sidebar .rail-nav .nav-item.active");var b1=q("#sidebar .rail-btn[data-nav=home]");var b2=q("#sidebar .rail-btn[data-help]");var codeEl=q("#sidebar .rail-code");var tools=q("#topbar .tb-tools-row");return JSON.stringify({view:app.dataset.view||null,shell:app.dataset.shell||null,appBg:getComputedStyle(app).backgroundColor,sidebar:r(sb),topbar:r(tb),page:r(pg),foot:r(foot),btn1:r(b1),btn2:r(b2),code:r(codeEl),toolsDisplay:tools?getComputedStyle(tools).display:"absent",navCount:items.length,activePage:active?active.dataset.page:null,navLabels:items.map(function(i){return (i.querySelector(".rail-label")||i).innerText.trim();}),navItems:items.map(function(i){var x=r(i);return {key:i.dataset.page,x:x.x,y:x.y,w:x.w,h:x.h,top:x.top,bottom:x.bottom};}),overflow:document.documentElement.scrollWidth-window.innerWidth,docH:document.documentElement.scrollHeight,pageText:(pg.innerText||"").slice(0,90).replace(/\s+/g," "),vh:window.innerHeight,vw:window.innerWidth});})()';

function assertAudit(info, pg, label) {
  eq(info.view, 'room', label + ' data-view');
  eq(info.shell, 'room', label + ' data-shell');
  eq(info.topbar.y, 0, label + ' 顶栏贴顶'); eq(info.topbar.h, 54, label + ' 顶栏高度'); eq(info.topbar.w, 1920, label + ' 顶栏通栏');
  assert(info.sidebar.x >= 8 && info.sidebar.x <= 16 && info.sidebar.w >= 76 && info.sidebar.w <= 92, label + ' 悬浮导航轨: ' + JSON.stringify(info.sidebar));
  assert(info.sidebar.top >= info.topbar.bottom && info.sidebar.bottom <= info.vh, label + ' 导航轨在视口内: ' + JSON.stringify(info.sidebar));
  assert(info.page.left >= info.sidebar.right - 1, label + ' 页面在导航轨右侧: page.left=' + info.page.left + ' sidebar.right=' + info.sidebar.right);
  assert(info.page.top >= info.topbar.bottom - 1, label + ' 页面在顶栏下方: page.top=' + info.page.top);
  assert(info.page.right <= info.vw + 2, label + ' 页面不超右边界: ' + info.page.right);
  assert(info.overflow <= 2, label + ' 横向溢出 ' + info.overflow + 'px');
  eq(info.appBg, 'rgb(237, 242, 246)', label + ' 浅灰蓝工作台底色');
  eq(info.toolsDisplay, 'none', label + ' 旧双行工具栏隐藏');
  eq(info.navCount, 10, label + ' 导航项 10 个');
  eq(info.activePage, pg, label + ' 激活导航项');
  deepEq(info.navLabels, ['控制台', 'BP', '阵容', '计分', '赛后', '巅峰', '音乐', '记录', '采集监看', '设置'], label + ' 导航项名称');
  assert(info.foot && info.foot.h > 40, label + ' 导航底栏存在: ' + JSON.stringify(info.foot));
  assert(info.navItems.every(function (it) { return it.h >= 40 && it.top >= info.sidebar.top && it.bottom <= info.foot.top + 1; }), label + ' 导航项高度合理且不压到底栏: ' + JSON.stringify(info.navItems));
  assert(info.btn1 && info.btn1.bottom <= info.btn2.top + 1 && info.btn2.bottom <= info.code.top + 1 && info.code.bottom <= info.sidebar.bottom, label + ' 房间/帮助/房间码不重叠且不越界: ' + JSON.stringify({ b1: info.btn1, b2: info.btn2, code: info.code, sb: info.sidebar }));
  assert(info.btn1.h <= 28 && info.btn2.h <= 28, label + ' 底栏按钮紧凑行高');
}

async function openOverlay(b, base, code, waitSel) {
  await b.navigate(base + '/overlay/scene?room=' + code + '&modern=1', { waitExpr: '!!document.querySelector("' + waitSel + '")', settleMs: 700, timeoutMs: 20000, label: 'overlay ' + waitSel });
  await sleep(650);
}

async function main() {
  ensureDir(SCREENSHOTS_DIR); ensureDir(RESULTS_DIR);
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found: ' + EDGE);
  srv = await startServer({ tag: 'room-pages' });
  api = makeApi(srv.base);
  const room = await createConfiguredRoom(api, { name: '工作台与场景验收房', bo: 3, teams: true, rules: { banCount: 5, bpSeconds: 45, peakDuel: false } });
  const code = room.code; meta.room = code;
  const health = (await api.get('/api/health')).json; meta.version = health.version;
  const cat = (await api.ok('GET', '/api/catalog/heroes')).json;
  const items = cat.items || cat;
  const hs = items.filter(function (h) { return h && h.id && h.name; }).map(function (h) { return h.id; }).slice(0, 10);
  assert(hs.length === 10, '需要 10 个英雄用于场景验收');
  let st = await api.state(code);
  const lanes = ['top', 'jungle', 'mid', 'adc', 'support'];
  const bp = st.teams.blue.players.map(function (p) { return p.id; }), rp = st.teams.red.players.map(function (p) { return p.id; });
  const manual = { blue: {}, red: {} };
  lanes.forEach(function (lane, i) { manual.blue[lane] = { heroId: hs[i], playerId: bp[i] }; manual.red[lane] = { heroId: hs[5 + i], playerId: rp[i] }; });
  let r = await api.post('/api/rooms/' + code + '/lineup', { teams: manual, revealed: true });
  eq(r.status, 200, '写入手动阵容');

  browser = new CdpBrowser(); await browser.launch();
  const b = browser;

  run.group('一、房间工作台统一外壳与既有页面');
  await run.test('设置页：data-view=room，通栏 54px 顶栏 + 悬浮 88px 导航轨 + 页面不重叠、无横向溢出、导航项 10 个且底栏不重叠', async () => {
    const mark = b.mark('settings');
    await openRoomPage(b, srv.base, code, 'settings');
    const info = JSON.parse(await b.evaluate(AUDIT_JS));
    meta.settings = info;
    assertAudit(info, 'settings', '设置页');
    assert(info.pageText.includes('房间设置'), '设置页正文: ' + info.pageText);
    await shot(b, 'room-pages-settings.png');
    cleanEvents(b, mark, '设置页工作台外壳');
  });

  await run.test('音乐页：深色 NOW PLAYING 卡片保持深色渐变与白字对比，导航底栏按钮单行不溢出', async () => {
    const mark = b.mark('music');
    await openRoomPage(b, srv.base, code, 'music');
    const info = JSON.parse(await b.evaluate(AUDIT_JS));
    assertAudit(info, 'music', '音乐页');
    const m = JSON.parse(await b.evaluate('(function(){var n=document.querySelector("#page .music-now");var cs=getComputedStyle(n);var t=n.querySelector(".mn-title");return JSON.stringify({bgImg:cs.backgroundImage,color:cs.color,titleColor:getComputedStyle(t).color,title:t.innerText,playBg:getComputedStyle(n.querySelector(".btn-primary")).backgroundColor,hasList:document.querySelectorAll("#page .track-item").length});})()'));
    meta.music = m;
    assert(m.bgImg.indexOf('linear-gradient') >= 0, '音乐 NOW PLAYING 应为深色渐变: ' + m.bgImg);
    assert(m.titleColor !== 'rgb(255, 255, 255)' || m.bgImg.indexOf('linear-gradient') >= 0, '音乐标题文字对比');
    assert(m.color === 'rgb(230, 248, 251)', '音乐卡片浅色文字: ' + m.color);
    assert(m.hasList >= 8, '曲目列表应可见: ' + m.hasList);
    await shot(b, 'room-pages-music.png');
    cleanEvents(b, mark, '音乐页工作台外壳');
  });

  await run.test('对局计分/赛后/巅峰/记录/采集五页使用同一工作台外壳，且左侧导航点击切页正常', async () => {
    const mark = b.mark('pages');
    const pages = ['score', 'postgame', 'peak', 'records', 'capture'];
    const out = {};
    for (const pg of pages) {
      await openRoomPage(b, srv.base, code, pg);
      const info = JSON.parse(await b.evaluate(AUDIT_JS));
      assertAudit(info, pg, pg + ' 页');
      out[pg] = { page: info.page, navItems: info.navCount, overflow: info.overflow, text: info.pageText };
      if (pg === 'capture') await shot(b, 'room-pages-capture.png');
    }
    meta.pages = out;
    cleanEvents(b, mark, '统一外壳五页');
    // 点击左侧导航切回设置页
    const markNav = b.mark('nav');
    await b.click('#sidebar .nav-item[data-page="settings"]', { waitMs: 220 });
    await waitFor(async () => { const v = JSON.parse(await b.evaluate('JSON.stringify({h:location.hash,act:(document.querySelector("#sidebar .nav-item.active")||{}).dataset&&document.querySelector("#sidebar .nav-item.active").dataset.page,t:(document.querySelector("#page")||{}).innerText||""})')); return v.h.endsWith('/settings') && v.act === 'settings' && v.t.includes('房间设置'); }, 6000, 100, '导航点击切到设置');
    cleanEvents(b, markNav, '导航点击切到设置页');
  });

  run.group('二、自绘场景画面（/overlay/scene?modern=1）');
  await run.test('阵容画面：10 名英雄立绘、5 路分路标、双方选手名与队名齐全，10 张头像全部加载成功', async () => {
    const mark = b.mark('scene-lineup');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' }); eq(r.status, 200, '切到阵容场景');
    await openOverlay(b, srv.base, code, '.scn-lu');
    const info = JSON.parse(await b.evaluate('(function(){var root=document.querySelector(".scn-root");var imgs=Array.prototype.slice.call(document.querySelectorAll(".scn-root img"));var r=root.getBoundingClientRect();var txt=document.body.innerText;return JSON.stringify({cls:root.className,cards:document.querySelectorAll(".scn-lu-col.filled").length,imgs:imgs.length,loaded:imgs.filter(function(i){return i.complete&&i.naturalWidth>0;}).length,hasLanes:["对抗路","打野","中路","发育路","游走"].every(function(x){return txt.indexOf(x)>=0;}),hasBlue:txt.indexOf("沧溟战队")>=0,hasRed:txt.indexOf("凌云战队")>=0,hasPlayer:txt.indexOf("沈知远")>=0,overflow:document.documentElement.scrollWidth-window.innerWidth,w:Math.round(r.width),h:Math.round(r.height)});})()'));
    meta.lineup = info;
    assert(info.cls.indexOf('scn-lu') >= 0, '阵容根节点: ' + info.cls);
    eq(info.cards, 10, '阵容立绘卡片 10 个');
    eq(info.imgs, 10, '英雄头像 10 张'); eq(info.loaded, 10, '英雄头像全部加载');
    assert(info.hasLanes && info.hasBlue && info.hasRed && info.hasPlayer, '阵容文本内容: ' + JSON.stringify(info));
    assert(info.overflow <= 2 && info.w >= 1900 && info.h >= 1060, '阵容画面铺满 1920×1080: ' + JSON.stringify({ w: info.w, h: info.h, overflow: info.overflow }));
    await shot(b, 'scene-lineup.png');
    cleanEvents(b, mark, '阵容画面');
  });

  await run.test('赛间画面：倒计时 02:05 + 双方选手条 + 比分卡；队名/标签全部单行不换行，比分卡无溢出', async () => {
    const mark = b.mark('scene-beside');
    r = await api.post('/api/rooms/' + code + '/countdown', { action: 'start', seconds: 125, title: '距离比赛开始还有' }); eq(r.status, 200, '开启倒计时');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'beside' }); eq(r.status, 200, '切到赛间场景');
    await openOverlay(b, srv.base, code, '.scn-bs');
    const info = JSON.parse(await b.evaluate('(function(){var q=function(s){return document.querySelector(s);};var qa=function(s){return Array.prototype.slice.call(document.querySelectorAll(s));};var sc=q(".scn-bs-score");var b=qa(".scn-bs-team b").map(function(e){var r=e.getBoundingClientRect();return {t:e.innerText,h:Math.round(r.height),sw:e.scrollWidth,cw:e.clientWidth};});var tags=qa(".scn-bs-tags span").map(function(e){var r=e.getBoundingClientRect();return {t:e.innerText,h:Math.round(r.height),sw:e.scrollWidth,cw:e.clientWidth};});var cards=qa(".scn-bs-pcard");return JSON.stringify({title:(q(".scn-bs-title")||{}).innerText||"",clock:(q(".scn-bs-clock")||{}).innerText.replace(/\s+/g," ").trim(),teams:b,tags:tags,players:cards.length,scoreW:Math.round(sc.getBoundingClientRect().width),scoreH:Math.round(sc.getBoundingClientRect().height),scoreSW:sc.scrollWidth,scoreCW:sc.clientWidth,overflow:document.documentElement.scrollWidth-window.innerWidth});})()'));
    meta.beside = info;
    assert(info.title.length > 0, '赛间标题存在');
    assert(/\d{2}/.test(info.clock) && info.clock.indexOf('✦') >= 0, '倒计时时钟: ' + info.clock);
    deepEq(info.teams.map(function (x) { return x.t; }), ['沧溟战队', '凌云战队'], '双方队名');
    info.teams.forEach(function (x) { assert(x.h <= 36 && x.sw <= x.cw + 1, '队名应单行不换行不截断: ' + JSON.stringify(x)); });
    deepEq(info.tags.map(function (x) { return x.t; }), ['BO3', '全局 BP', '总决赛'], '比分标签');
    info.tags.forEach(function (x) { assert(x.h <= 26 && x.sw <= x.cw + 1, '标签应单行: ' + JSON.stringify(x)); });
    eq(info.players, 10, '双方选手条 10 个');
    assert(info.scoreSW <= info.scoreCW + 1 && info.scoreH < 130 && info.scoreW >= 740 && info.scoreW <= 800, '比分卡尺寸与内容: ' + JSON.stringify({ w: info.scoreW, h: info.scoreH, sw: info.scoreSW, cw: info.scoreCW }));
    assert(info.overflow <= 2, '赛间画面横向溢出: ' + info.overflow);
    await shot(b, 'scene-beside.png');
    await api.post('/api/rooms/' + code + '/countdown', { action: 'hide' });
    cleanEvents(b, mark, '赛间画面');
  });

  await run.test('巅峰对决与赛后数据：五路全揭晓 10 个英雄格；赛后 10 张金卡显示英雄/击杀/KDA/分路/选手', async () => {
    const mark = b.mark('scene-peak-post');
    r = await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true }); eq(r.status, 200, '启用巅峰对决');
    for (const side of ['blue', 'red']) { for (let i = 0; i < 5; i++) { r = await api.post('/api/rooms/' + code + '/peak/entry', { side: side, lane: lanes[i], heroId: side === 'blue' ? hs[i] : hs[5 + i] }); eq(r.status, 200, '录入巅峰英雄 ' + side + ' ' + lanes[i]); } }
    for (let k = 0; k < 5; k++) { r = await api.post('/api/rooms/' + code + '/peak/reveal', {}); eq(r.status, 200, '揭晓第 ' + (k + 1) + ' 路'); }
    st = await api.state(code); eq(st.games[0].peak.allRevealed, true, '五路阵容全部揭晓');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'peak' }); eq(r.status, 200, '切到巅峰对决场景');
    await openOverlay(b, srv.base, code, '.scn-pk.active');
    const pk = JSON.parse(await b.evaluate('(function(){var imgs=Array.prototype.slice.call(document.querySelectorAll(".scn-pk img"));return JSON.stringify({on:document.querySelectorAll(".scn-pk-cell.on").length,done:document.querySelectorAll(".scn-pk-col.done").length,imgs:imgs.length,loaded:imgs.filter(function(i){return i.complete&&i.naturalWidth>0;}).length,txt:document.body.innerText,overflow:document.documentElement.scrollWidth-window.innerWidth});})()'));
    meta.peak = { on: pk.on, done: pk.done, imgs: pk.imgs, loaded: pk.loaded, overflow: pk.overflow };
    eq(pk.on, 10, '巅峰对决 10 个英雄格全部揭晓'); eq(pk.done, 5, '五路列完成态');
    eq(pk.imgs, 10, '巅峰英雄头像 10 张'); eq(pk.loaded, 10, '巅峰头像全部加载');
    assert(pk.txt.indexOf('巅峰对决') >= 0 && pk.txt.indexOf('五路阵容全部揭晓') >= 0 && pk.txt.indexOf('小乔') >= 0 && pk.txt.indexOf('嬴政') >= 0, '巅峰对决文本');
    assert(pk.txt.indexOf('VS') >= 0, '巅峰对决有 VS 条');
    await shot(b, 'scene-peak.png');
    cleanEvents(b, mark, '巅峰对决画面');
    // 赛后数据
    const mark2 = b.mark('scene-postgame');
    const teams = { blue: { players: [] }, red: { players: [] } };
    const kb = [5, 7, 4, 3, 1], db = [1, 1, 0, 2, 3], ab = [7, 6, 9, 8, 10], kr = [2, 3, 4, 1, 0], dr = [2, 1, 2, 3, 4], ar = [4, 5, 6, 5, 3];
    ['blue', 'red'].forEach(function (side) { (side === 'blue' ? bp : rp).forEach(function (pid, i) { teams[side].players.push({ playerId: pid, kills: side === 'blue' ? kb[i] : kr[i], deaths: side === 'blue' ? db[i] : dr[i], assists: side === 'blue' ? ab[i] : ar[i], gold: 5800 + i * 450 + (side === 'blue' ? 1200 : 0), damageDealt: 14000 + i * 900, damageTaken: 11000 + i * 700, damageShare: 18 + i, participation: 52 + i * 4 }); }); });
    r = await api.patch('/api/rooms/' + code + '/postgame', { teams: teams }); eq(r.status, 200, '写入赛后选手数据');
    r = await api.patch('/api/rooms/' + code + '/postgame', { teams: { blue: { resources: { kills: 20, towers: 6, gold: 45000, tyrant: 1, overlord: 1, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 } }, red: { resources: { kills: 10, towers: 3, gold: 38000, tyrant: 0, overlord: 1, shadowTyrant: 0, shadowOverlord: 0, stormDragon: 0 } } } }); eq(r.status, 200, '写入赛后资源数据');
    st = await api.state(code); eq(st.games[0].postgame.ready, true, '赛后数据完整可播出');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'postgame' }); eq(r.status, 200, '切到赛后数据场景');
    await openOverlay(b, srv.base, code, '.scn-pg');
    const pgInfo = JSON.parse(await b.evaluate('(function(){var imgs=Array.prototype.slice.call(document.querySelectorAll(".scn-pg img"));var txt=document.body.innerText;return JSON.stringify({cards:document.querySelectorAll(".scn-pg-card").length,imgs:imgs.length,loaded:imgs.filter(function(i){return i.complete&&i.naturalWidth>0;}).length,hasBlue:txt.indexOf("蓝方")>=0,hasRed:txt.indexOf("红方")>=0,hasTeam:txt.indexOf("沧溟战队")>=0&&txt.indexOf("凌云战队")>=0,hasKda:txt.indexOf("5 / 1 / 7")>=0,hasHero:txt.indexOf("廉颇")>=0&&txt.indexOf("小乔")>=0,hasPlayer:txt.indexOf("沈知远")>=0&&txt.indexOf("周亦辰")>=0,hasFooter:txt.indexOf("赛后数据")>=0,overflow:document.documentElement.scrollWidth-window.innerWidth});})()'));
    meta.postgame = pgInfo;
    eq(pgInfo.cards, 10, '赛后选手金卡 10 张');
    eq(pgInfo.loaded, 10, '赛后英雄头像全部加载');
    assert(pgInfo.hasBlue && pgInfo.hasRed && pgInfo.hasTeam && pgInfo.hasKda && pgInfo.hasHero && pgInfo.hasPlayer && pgInfo.hasFooter, '赛后画面文本: ' + JSON.stringify(pgInfo));
    assert(pgInfo.overflow <= 2, '赛后画面横向溢出: ' + pgInfo.overflow);
    await shot(b, 'scene-postgame.png');
    cleanEvents(b, mark2, '赛后数据画面');
  });

  await run.test('MVP 画面：紫白渐变大字 MVP + 选手名/队伍/分路/英雄 + KDA/伤害占比/参团率；控制台场景瓦片切阵容时 iframe 渲染自绘阵容', async () => {
    const mark = b.mark('scene-mvp');
    r = await api.post('/api/rooms/' + code + '/mvp/select', { playerId: bp[1], heroId: hs[1], title: '全场最佳', stats: { kills: 7, deaths: 1, assists: 6, gold: 9200, damageDealt: 25000, damageTaken: 15000, damageShare: 32, participation: 75 } }); eq(r.status, 200, '选择 MVP');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'mvp' }); eq(r.status, 200, '切到 MVP 场景');
    await openOverlay(b, srv.base, code, '.scn-mvp');
    const mvp = JSON.parse(await b.evaluate('(function(){var q=function(s){return document.querySelector(s);};var txt=document.body.innerText;var img=q(".scn-mvp-hero img");var big=q(".scn-mvp-big");return JSON.stringify({big:big?big.textContent.replace(/[^A-Za-z]/g,""):"",hasTitle:txt.indexOf("全场最佳")>=0,hasName:txt.indexOf("周亦辰")>=0,hasTeam:txt.indexOf("沧溟战队")>=0,hasLane:txt.indexOf("打野")>=0,hasHero:txt.indexOf("小乔")>=0,hasKda:txt.indexOf("7 / 1 / 6")>=0,hasShare:txt.indexOf("32%")>=0,hasPart:txt.indexOf("75%")>=0,imgOk:!!(img&&img.complete&&img.naturalWidth>0),bg:getComputedStyle(q(".scn-mvp-bg")).backgroundImage,overflow:document.documentElement.scrollWidth-window.innerWidth});})()'));
    meta.mvp = mvp;
    eq(mvp.big, 'MVP', 'MVP 大字');
    assert(mvp.hasTitle && mvp.hasName && mvp.hasTeam && mvp.hasLane && mvp.hasHero && mvp.hasKda && mvp.hasShare && mvp.hasPart, 'MVP 文本内容: ' + JSON.stringify(mvp));
    assert(mvp.imgOk, 'MVP 英雄头像加载');
    assert(mvp.overflow <= 2, 'MVP 画面横向溢出: ' + mvp.overflow);
    await shot(b, 'scene-mvp.png');
    cleanEvents(b, mark, 'MVP 画面');
    // 控制台: 当前场景 mvp -> 固定预览 iframe 渲染自绘 MVP；点击阵容瓦片 -> iframe 渲染自绘阵容
    const mark2 = b.mark('control-scene');
    await b.navigate(srv.base + '/#/room/' + code + '/control', { waitExpr: 'document.querySelector(".director") && document.querySelector(".director").dataset.scene==="mvp" && !!document.querySelector(".stg-ops")', settleMs: 500, timeoutMs: 20000, label: '控制台 MVP 场景' });
    await b.waitFor('(function(){var f=document.querySelector("#c-preview iframe");return !!(f&&f.contentDocument&&f.contentDocument.querySelector(".scn-mvp"));})()', 12000, '控制台 iframe 渲染自绘 MVP');
    await b.click('.tile[data-scene-btn="lineup"]', { waitMs: 220 });
    await b.waitFor('document.querySelector(".director").dataset.scene==="lineup" && (function(){var f=document.querySelector("#c-preview iframe");return !!(f&&f.contentDocument&&f.contentDocument.querySelector(".scn-lu"));})()', 10000, '切到阵容场景 iframe 渲染自绘阵容');
    const ctl = JSON.parse(await b.evaluate('(function(){var f=document.querySelector("#c-preview iframe");var d=f.contentDocument;var props=document.querySelector(".props");return JSON.stringify({scene:document.querySelector(".director").dataset.scene,cards:d.querySelectorAll(".scn-lu-col.filled").length,loaded:Array.prototype.slice.call(d.querySelectorAll(".scn-lu img")).filter(function(i){return i.complete&&i.naturalWidth>0;}).length,opsDisplay:getComputedStyle(document.querySelector(".stg-ops")).display,propsDisplay:props?getComputedStyle(props).display:"absent"});})()'));
    meta.controlScene = ctl;
    eq(ctl.scene, 'lineup', '控制台场景切到阵容');
    eq(ctl.cards, 10, '控制台预览自绘阵容 10 个立绘');
    eq(ctl.loaded, 10, '控制台预览英雄头像加载');
    eq(ctl.opsDisplay, 'none', '非 BP 场景隐藏 BP 操作台');
    assert(ctl.propsDisplay !== 'none', '非 BP 场景显示场景属性面板');
    await sleep(900);
    await shot(b, 'room-pages-control-lineup.png');
    cleanEvents(b, mark2, '控制台场景预览');
  });
}

try { await main(); } catch (e) { fatal = String(e && e.stack || e); console.error('FATAL:', fatal); }
finally {
  try { if (browser) await browser.close(); } catch {}
  try { if (srv) await srv.cleanup(); } catch {}
}
const out = run.save('room-pages.json', { fatal, meta, shots });
console.log('\n=== 截图 ===');
for (const s of shots) console.log(' ', s.name, s.width + '×' + s.height, s.bytes + 'B');
process.exit(fatal || out.failed > 0 ? 1 : 0);
