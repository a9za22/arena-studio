// Arena Studio UI E2E — real headless Edge (CDP) against a real server on a temp port + temp DATA_DIR.
// Covers: 10 console pages, 12 overlay routes (+ variants), real UI interactions, screenshots, zero-error checks.
import fs from 'node:fs';
import path from 'node:path';
import {
  startServer, makeApi, createConfiguredRoom, TestRun, eq, assert, sleep, waitFor,
  SCREENSHOTS_DIR, RESULTS_DIR, ensureDir,
} from './lib/harness.mjs';
import { playBp, confirmBothSwaps, deriveLineupHeroes, fillPostgame } from './lib/flow.mjs';
import { CdpBrowser, EDGE } from './lib/cdp.mjs';

const LANES5 = ['top', 'jungle', 'mid', 'adc', 'support'];
const shots = [];
const allWarnings = [];
const run = new TestRun('Arena Studio UI E2E (headless Edge CDP)');
let srv = null, api = null, browser = null, fatal = null;
const A = {}, B = {}, C = {}, P = {}, N = {};
let HEROES = [], MUSIC = [];

function shotPath(name) { return path.join(SCREENSHOTS_DIR, name); }
async function shot(b, name) {
  const meta = await b.shot(shotPath(name));
  shots.push({ name, path: 'tests/screenshots/' + name, width: meta.width, height: meta.height, bytes: meta.bytes, step: b.step });
  eq(meta.width, 1920, name + ' width');
  eq(meta.height, 1080, name + ' height');
  return meta;
}

function cleanEvents(b, mark, label) {
  const d = b.since(mark);
  allWarnings.push(...d.consoleWarnings.map((w) => ({ step: w.step, text: w.text })));
  const n = b.errorCount(d);
  if (n > 0) throw new Error(label + ' 捕获页面错误 ' + n + ' 条: ' + JSON.stringify(d).slice(0, 1500));
  return d;
}

const CONSOLE_AUDIT_JS = (sels) => '(function(){' +
  'var pageEl=document.querySelector("#page");' +
  'var text=(pageEl&&pageEl.innerText||"").trim();' +
  'var overflow=document.documentElement.scrollWidth-window.innerWidth;' +
  'var imgs=Array.from(document.querySelectorAll("#page img"));' +
  'var badImgs=imgs.filter(function(i){return i.complete&&i.naturalWidth===0;}).map(function(i){return i.getAttribute("src");});' +
  'var sidebar=document.querySelector("#sidebar"),main=document.querySelector(".main"),topbar=document.querySelector("#topbar"),pageR=pageEl?pageEl.getBoundingClientRect():null;' +
  'var sr=sidebar?sidebar.getBoundingClientRect():null,mr=main?main.getBoundingClientRect():null,tr=topbar?topbar.getBoundingClientRect():null;' +
  'var sels=' + JSON.stringify(sels) + ';' +
  'var missing=sels.filter(function(s){try{return !document.querySelector(s);}catch(e){return true;}});' +
  'var errEl=Array.from(document.querySelectorAll(".error, .error-state, .empty-state.error")).filter(function(e){return e.offsetParent!==null;}).map(function(e){return (e.innerText||"").slice(0,80);});' +
  'var bodyText=document.body.innerText||"";' +
  'var errText=/页面渲染出错|渲染出错|加载房间列表失败|无法加载房间|加载失败|Failed to fetch|NetworkError/.test(bodyText);' +
  'return {textLen:text.length,textHead:text.slice(0,120),h1:((pageEl&&pageEl.querySelector("h1"))||{}).innerText||"",missing:missing,badImgs:badImgs,overflow:overflow,errText:errText,errEl:errEl,imgCount:imgs.length,' +
  'sidebarRight:sr?Math.round(sr.right):null,mainLeft:mr?Math.round(mr.left):null,mainRight:mr?Math.round(mr.right):null,topbarBottom:tr?Math.round(tr.bottom):null,pageTop:pageR?Math.round(pageR.top):null,pageLeft:pageR?Math.round(pageR.left):null,pageRight:pageR?Math.round(pageR.right):null,innerW:window.innerWidth,innerH:window.innerHeight};' +
  '})()';

async function auditConsole(b, label, sels) {
  const r = await b.evaluate(CONSOLE_AUDIT_JS(sels));
  if (r.missing.length) throw new Error(label + ' 缺少选择器: ' + JSON.stringify(r.missing));
  if (r.badImgs.length) throw new Error(label + ' 破图: ' + JSON.stringify(r.badImgs));
  if (r.errText) throw new Error(label + ' 页面出现错误文案: ' + JSON.stringify(r.textHead));
  if (r.errEl && r.errEl.length) throw new Error(label + ' 出现错误占位元素: ' + JSON.stringify(r.errEl));
  if (r.overflow > 2) throw new Error(label + ' 横向溢出 ' + r.overflow + 'px');
  if (r.textLen < 40) throw new Error(label + ' 页面文本过少 (' + r.textLen + ') h1=' + r.h1);
  if (r.sidebarRight !== null && r.mainLeft !== null && r.sidebarRight > r.mainLeft + 1) throw new Error(label + ' 侧栏与主区重叠 sidebarRight=' + r.sidebarRight + ' mainLeft=' + r.mainLeft);
  if (r.topbarBottom !== null && r.pageTop !== null && r.topbarBottom > r.pageTop + 1) throw new Error(label + ' 顶栏与内容重叠 topbarBottom=' + r.topbarBottom + ' pageTop=' + r.pageTop);
  if (r.mainRight !== null && r.mainRight > r.innerW + 2) throw new Error(label + ' 主区超出视口 mainRight=' + r.mainRight + ' innerW=' + r.innerW);
  if (r.pageRight !== null && r.pageRight > r.innerW + 2) throw new Error(label + ' 页面区域超出视口 pageRight=' + r.pageRight + ' innerW=' + r.innerW);
  if (r.pageLeft !== null && r.sidebarRight !== null && r.pageLeft < r.sidebarRight - 1) throw new Error(label + ' 页面区域侵入侧栏 pageLeft=' + r.pageLeft + ' sidebarRight=' + r.sidebarRight);
  return r;
}

const OVERLAY_READY_EXPR = 'document.querySelector("#offline") && document.querySelector("#offline").classList.contains("hidden") && document.querySelector("#content") && document.querySelector("#content").children.length > 0';
const OVERLAY_AUDIT_JS = '(function(){' +
  'var stage=document.querySelector("#stage"),offline=document.querySelector("#offline"),content=document.querySelector("#content");' +
  'var text=(content&&content.innerText||"").trim();' +
  'var imgs=Array.from(document.querySelectorAll("img")).map(function(i){return {src:i.getAttribute("src"),ok:i.complete&&i.naturalWidth>0,w:i.naturalWidth,h:i.naturalHeight};});' +
  'var badImgs=imgs.filter(function(i){return !i.ok;});' +
  'var off=offline?getComputedStyle(offline):null;' +
  'var bodyText=document.body.innerText||"";' +
  'return {kind:stage?stage.getAttribute("data-kind"):null,theme:stage?stage.getAttribute("data-theme"):null,' +
  'offlineHidden:offline?offline.classList.contains("hidden"):null,offlineDisplay:off?off.display:null,title:(document.querySelector("#offline-title")||{}).textContent||"",' +
  'childCount:content?content.children.length:0,textLen:text.length,textHead:text.slice(0,200),textAll:text.slice(0,4000),imgCount:imgs.length,badImgs:badImgs,' +
  'hasBlRoot:!!document.querySelector("#content .bl-root"),hasBlImg:!!document.querySelector("#content .bl-img"),' +
  'overflowX:document.documentElement.scrollWidth-window.innerWidth,overflowY:document.documentElement.scrollHeight-window.innerHeight,' +
  'innerW:window.innerWidth,innerH:window.innerHeight,' +
  'bodyClass:document.body.className,htmlClass:document.documentElement.className,bodyBg:getComputedStyle(document.body).backgroundColor,stageClass:stage?stage.className:"",' +
  'errText:/页面渲染出错|渲染出错|加载失败|Failed to fetch/.test(bodyText)};})()';

async function openConsole(b, code, page, waitSel) {
  await b.navigate(srv.base + '/#/room/' + code + '/' + page, { waitExpr: '!!document.querySelector(' + JSON.stringify(waitSel) + ')', settleMs: 400, timeoutMs: 15000 });
  await sleep(400);
  // hash 路由不会重置滚动位置：回到页顶，保证顶栏/标题在截图内（同时避免上一页滚动残留影响排版审计）
  await b.evaluate('(function(){ window.scrollTo(0, 0); return true; })()');
  await sleep(150);
}

async function waitState(code, pred, label, timeout) {
  return waitFor(async () => { const s = await api.state(code); return pred(s) ? s : false; }, timeout || 6000, 70, label);
}

async function main() {
  ensureDir(SCREENSHOTS_DIR);
  ensureDir(RESULTS_DIR);
  for (const f of fs.readdirSync(SCREENSHOTS_DIR)) if (/\.png$/i.test(f)) fs.rmSync(path.join(SCREENSHOTS_DIR, f));
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found: ' + EDGE);

  srv = await startServer({ tag: 'ui-e2e' });
  api = makeApi(srv.base);

  const heroesRes = await api.get('/api/catalog/heroes');
  eq(heroesRes.status, 200, 'catalog heroes');
  HEROES = heroesRes.json.items;
  eq(HEROES.length >= 120, true, 'hero pool size ' + HEROES.length);
  const musicRes = await api.get('/api/catalog/music');
  eq(musicRes.status, 200, 'catalog music');
  MUSIC = musicRes.json.items;
  assert(MUSIC.length >= 1, 'music items');
  const pool = (offset, n) => Array.from({ length: n }, (_, i) => HEROES[offset + i].id);

  browser = new CdpBrowser();
  await browser.launch();
  const b = browser;

  // ================= 1. console home =================
  run.group('控制台 10 页');
  await run.test('首页（空）：空态与新建入口渲染、0 错误、截图', async () => {
    const mark = b.mark('console-home-empty');
    await b.navigate(srv.base + '/', { waitExpr: '!!document.querySelector("#rooms-grid")', settleMs: 500, timeoutMs: 15000 });
    await b.evaluate('(function(){ window.scrollTo(0, 0); return true; })()');
    await sleep(500);
    const audit = await auditConsole(b, '控制台首页（空）', ['#rooms-grid', '#home-new-empty']);
    await shot(b, 'console-home-empty.png');
    cleanEvents(b, mark, '控制台首页（空）');
    return audit;
  });

  await run.test('首页新建房间弹窗：真实点击创建（BO3/每方1禁/全局BP/25s）并跳转设置页', async () => {
    const mark = b.mark('ui-new-room');
    await b.click('#home-new-empty', { waitMs: 400 });
    await b.waitFor('!!document.querySelector("#nr-name") && !!document.querySelector("#nr-submit")', 5000, 'new room modal');
    await b.fill('#nr-name', 'UI 验收房');
    await b.fill('#nr-event', 'ARENA UI 测试赛');
    await b.fill('#nr-stage', '小组赛');
    await b.fill('#nr-bo', '3');
    await b.fill('#nr-ban', '1');
    await b.fill('#nr-bpsec', '25');
    await b.fill('#nr-global', true);
    await sleep(200);
    await shot(b, 'home-new-modal.png');
    await b.click('#nr-submit');
    await b.waitFor('location.hash.indexOf("#/room/") === 0 && !!document.querySelector("#set-save")', 8000, 'after create redirect');
    const hash = await b.evaluate('location.hash');
    const m = /^#\/room\/([A-Z0-9]+)\/settings/.exec(hash);
    assert(m, 'hash should be room settings: ' + hash);
    const code = m[1];
    N.code = code;
    const st = await api.state(code);
    eq(st.name, 'UI 验收房', 'name');
    eq(st.eventName, 'ARENA UI 测试赛', 'eventName');
    eq(st.stage, '小组赛', 'stage');
    eq(st.bo, 3, 'bo');
    eq(st.rules.banCount, 1, 'banCount');
    eq(st.rules.globalBp, true, 'globalBp');
    eq(st.rules.bpSeconds, 25, 'bpSeconds');
    cleanEvents(b, mark, '新建房间弹窗');
  });

  await run.test('设置页（新建房）：改名/切换主题/改队伍名真实保存并反映到 API', async () => {
    const mark = b.mark('ui-settings-new');
    const code = N.code;
    await sleep(400);
    await auditConsole(b, '设置页(新)', ['#set-save', '#s-name', '#s-theme', '[data-bind="teams.blue.name"]', '[data-save-team="blue"]']);
    await b.fill('#s-name', 'UI 验收房·改');
    await b.click('#set-save');
    await waitState(code, (s) => s.name === 'UI 验收房·改', 'room rename');
    await b.fill('#s-theme', 'warm-gold');
    await b.click('#set-save-style');
    await waitState(code, (s) => s.style && s.style.theme === 'warm-gold', 'theme change');
    await b.fill('[data-bind="teams.blue.name"]', 'UI 蓝队');
    await b.click('[data-save-team="blue"]');
    await waitState(code, (s) => s.teams && s.teams.blue && s.teams.blue.name === 'UI 蓝队', 'team rename');
    await sleep(500);
    await shot(b, 'console-settings-ui-room.png');
    cleanEvents(b, mark, '设置页交互');
  });

  // A: BO5 ban2 globalBp (2 bans per side = 4 bans + 6 picks = 10-step cap? actual 4 bans + 10 picks = 14 steps), BP in progress at stepIndex 8 (next B3 pick), scene bp
  {
    const { code } = await createConfiguredRoom(api, { name: 'UI-A BO5 全局BP', bo: 5, rules: { banCount: 2, globalBp: true, peakDuel: false, sideSelect: 'alternate', firstSide: 'blue', bpSeconds: 30 } });
    A.code = code;
    let r = await api.post('/api/rooms/' + code + '/bp/start', {}); eq(r.status, 200, 'A bp start');
    const seq8 = pool(100, 8);
    let st = await api.state(code);
    for (let i = 0; i < 8; i++) {
      r = await api.post('/api/rooms/' + code + '/bp/lock', { heroId: seq8[i] });
      eq(r.status, 200, 'A lock step ' + i + ' body=' + r.text.slice(0, 160));
      st = await api.state(code);
    }
    const bp = st.games[st.currentGameIndex].bp;
    eq(bp.stepIndex, 8, 'A stepIndex');
    // banCount=2 means 2 bans per side (B,R,B,R = 4 bans) + 6 picks = 8 steps; next is B3 pick
    eq(bp.turn && bp.turn.side, 'blue', 'A turn side');
    eq(bp.turn && bp.turn.action, 'pick', 'A turn action');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'bp' }); eq(r.status, 200, 'A scene bp body=' + r.text.slice(0, 160));
  }
  // B: BO5 ban2 globalBp peakDuel; full BP + swap confirm; scoreboard data/banner/clock; postgame; MVP; result blue; seriesMvp; scene lineup
  {
    const { code } = await createConfiguredRoom(api, { name: 'UI-B BO5 巅峰+全局BP', bo: 5, rules: { banCount: 2, globalBp: true, peakDuel: true, sideSelect: 'alternate', firstSide: 'blue', bpSeconds: 30 } });
    B.code = code;
    let r = await api.post('/api/rooms/' + code + '/bp/start', {}); eq(r.status, 200, 'B bp start');
    await playBp(api, code, pool(10, 14));
    let st = await api.state(code);
    await confirmBothSwaps(api, code);
    st = await api.state(code);
    const g = st.games[st.currentGameIndex];
    eq(g.lineup.revealed, true, 'B revealed');
    const luBlue = deriveLineupHeroes(g, 'blue'), luRed = deriveLineupHeroes(g, 'red');
    B.luBlue = luBlue; B.luRed = luRed;
    const w = st.teams.blue, a = st.teams.red;
    const blueStats = [[4,1,3,8200,21000,10500,28,62],[2,0,6,7400,12000,9800,16,70],[3,1,4,6900,19000,8200,26,64],[1,2,5,9300,16500,9000,22,58],[0,1,7,6600,7000,11200,9,68]];
    const redStats = [[1,2,1,7100,13000,15000,17,45],[2,2,2,6800,11000,14000,14,48],[0,1,3,6100,9000,10500,12,42],[1,3,2,8800,14500,12500,21,50],[1,2,4,6700,6000,13000,8,44]];
    const mk = (team, heroes, stats) => team.players.map((p, i) => ({ playerId: p.id, lane: LANES5[i], heroId: heroes[i], kills: stats[i][0], deaths: stats[i][1], assists: stats[i][2], gold: stats[i][3], damageDealt: stats[i][4], damageTaken: stats[i][5], damageShare: stats[i][6], participation: stats[i][7] }));
    r = await api.patch('/api/rooms/' + code + '/scoreboard', { visible: true, mode: 'data', teams: { blue: { kills: 10, gold: 38400, towers: 4, dragons: { tyrant: 1, overlord: 0, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 }, players: mk(w, luBlue, blueStats) }, red: { kills: 5, gold: 35500, towers: 2, dragons: { tyrant: 0, overlord: 1, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 0 }, players: mk(a, luRed, redStats) } } });
    eq(r.status, 200, 'B scoreboard patch body=' + r.text.slice(0, 200));
    r = await api.patch('/api/rooms/' + code + '/scoreboard/banner', { visible: true, lane: 'mid', title: '打野对位数据', stats: [{ key: 'gold', label: '总经济', blue: 6900, red: 6100, format: 'k' }] });
    eq(r.status, 200, 'B banner body=' + r.text.slice(0, 200));
    r = await api.post('/api/rooms/' + code + '/scoreboard/clock', { action: 'set', seconds: 754 }); eq(r.status, 200, 'B clock set');
    await fillPostgame(api, code, st);
    r = await api.post('/api/rooms/' + code + '/mvp/select', { playerId: 'team_cangming-p2', heroId: luBlue[1], title: '全场最佳', stats: { kills: 2, deaths: 0, assists: 6, gold: 7400, damageDealt: 12000, damageTaken: 9800, damageShare: 16, participation: 70 } });
    eq(r.status, 200, 'B mvp select body=' + r.text.slice(0, 200));
    r = await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' }); eq(r.status, 200, 'B result body=' + r.text.slice(0, 200));
    r = await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'team_cangming-p2', heroId: luBlue[1], title: 'FMVP', stats: { kills: 3, deaths: 0, assists: 2 } } });
    eq(r.status, 200, 'B seriesMvp body=' + r.text.slice(0, 200));
    r = await api.patch('/api/rooms/' + code + '/scene/settings', { beside: { title: '中场休息', subtitle: '沧溟战队 vs 凌云战队', message: '下一局即将开始', countdownSec: 120 }, starting: { eventText: 'ARENA 2026 总决赛', matchText: 'BO5 · 19:00', vsPlayerId: { blue: 'team_cangming-p1', red: 'team_lingyun-p4' } }, blank: { overlayOpacity: 0.85, bgImage: '/assets/templates/classic-silver/preview/lineup.png' } });
    eq(r.status, 200, 'B scene settings body=' + r.text.slice(0, 300));
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'lineup' }); eq(r.status, 200, 'B scene lineup body=' + r.text.slice(0, 200));
  }
  // C: BO1 ban0, complete BP, blue wins => match finished; warm-gold; scene match
  {
    const { code } = await createConfiguredRoom(api, { name: 'UI-C BO1 决赛结束', bo: 1, rules: { banCount: 0, globalBp: false, peakDuel: false, sideSelect: 'alternate', firstSide: 'blue', bpSeconds: 30 } });
    C.code = code;
    let r = await api.post('/api/rooms/' + code + '/bp/start', {}); eq(r.status, 200, 'C bp start');
    await playBp(api, code, pool(30, 10));
    await confirmBothSwaps(api, code);
    let st = await api.state(code);
    const luC = deriveLineupHeroes(st.games[st.currentGameIndex], 'blue');
    r = await api.post('/api/rooms/' + code + '/games/current/result', { winnerSide: 'blue' }); eq(r.status, 200, 'C result');
    r = await api.patch('/api/rooms/' + code + '/match', { seriesMvp: { playerId: 'team_cangming-p2', heroId: luC[1], title: 'FMVP', stats: { kills: 4, deaths: 1, assists: 5 } } });
    eq(r.status, 200, 'C seriesMvp body=' + r.text.slice(0, 200));
    r = await api.patch('/api/rooms/' + code + '/style', { theme: 'warm-gold' }); eq(r.status, 200, 'C theme');
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'match' }); eq(r.status, 200, 'C scene match body=' + r.text.slice(0, 200));
    st = await api.state(code);
    eq(st.match.state, 'finished', 'C match finished');
  }
  // P: BO3 ban0 peak duplicate; set-peak active, 5 lanes entered, 3 revealed, peak-purple, scene peak
  {
    const { code } = await createConfiguredRoom(api, { name: 'UI-P BO3 巅峰对决', bo: 3, rules: { banCount: 0, globalBp: false, peakDuel: false, sideSelect: 'alternate', firstSide: 'blue', bpSeconds: 30 }, extra: { eventName: 'ARENA 2026 巅峰对决', stage: '总决赛' } });
    P.code = code;
    let r = await api.patch('/api/rooms/' + code + '/style', { theme: 'peak-purple' }); eq(r.status, 200, 'P theme');
    r = await api.post('/api/rooms/' + code + '/bp/set-peak', { active: true }); eq(r.status, 200, 'P set-peak body=' + r.text.slice(0, 200));
    const pb = pool(50, 5), pr = pool(55, 5);
    const body = { blue: {}, red: {} };
    LANES5.forEach((lane, i) => { body.blue[lane] = { heroId: pb[i] }; body.red[lane] = { heroId: pr[i] }; });
    r = await api.put('/api/rooms/' + code + '/peak/lineup', body); eq(r.status, 200, 'P peak lineup body=' + r.text.slice(0, 200));
    for (let i = 0; i < 3; i++) { r = await api.post('/api/rooms/' + code + '/peak/reveal', {}); eq(r.status, 200, 'P reveal ' + i + ' body=' + r.text.slice(0, 200)); }
    r = await api.put('/api/rooms/' + code + '/scene', { current: 'peak' }); eq(r.status, 200, 'P scene peak body=' + r.text.slice(0, 200));
  }

  await run.test('首页（有房间）：房间卡片/新建入口渲染、0 错误、截图', async () => {
    const mark = b.mark('console-home');
    await b.navigate(srv.base + '/', { waitExpr: '!!document.querySelector("#rooms-grid")', settleMs: 500, timeoutMs: 15000 });
    await sleep(500);
    const audit = await auditConsole(b, '控制台首页', ['#rooms-grid', '[data-open="' + B.code + '"]', '#home-new']);
    await shot(b, 'console-home.png');
    cleanEvents(b, mark, '控制台首页');
    return audit;
  });

  await run.test('首页（有房间）点击 #home-new 应打开新建房间弹窗', async () => {
    const mark = b.mark('home-new-existing');
    await b.click('#home-new', { waitMs: 600 });
    await shot(b, 'home-new-existing-before.png');
    await b.waitFor('!!document.querySelector("#nr-name") && !!document.querySelector("#nr-submit")', 3000, '#home-new opens modal');
    const opened = await b.evaluate('!!document.querySelector("#nr-name")');
    eq(opened, true, 'modal opened from #home-new');
    cleanEvents(b, mark, '首页新建（有房间）');
  });

  await run.test('设置页（fixture B）：完整渲染/排版审计 + 截图', async () => {
    const mark = b.mark('console-settings');
    await openConsole(b, B.code, 'settings', '#set-save');
    const audit = await auditConsole(b, '房间设置页', ['#set-save', '#s-name', '#s-theme', '#set-save-style', '[data-bind="teams.blue.name"]', '[data-save-team="blue"]', '[data-save-team="red"]']);
    eq(await b.evaluate('document.querySelector("#s-name").value'), 'UI-B BO5 巅峰+全局BP', 'settings #s-name value');
    await sleep(350);
    await shot(b, 'console-settings.png');
    cleanEvents(b, mark, '设置页');
    return audit;
  });

  await run.test('导播台：场景切换/倒计时/推送真实交互，预览 iframe 随动', async () => {
    const mark = b.mark('console-control');
    const code = B.code;
    await openConsole(b, code, 'control', '#c-preview iframe');
    await sleep(500);
    // 控制台采用工作台布局后默认停在 lineup 场景；倒计时控件只在 beside 属性面板出现。
    await b.click('[data-scene-btn="beside"]', { waitMs: 300 });
    await waitState(code, (s) => s.scene && s.scene.current === 'beside', 'scene beside');
    await sleep(250);
    await auditConsole(b, '导播台', ['[data-scene-btn="lineup"]', '#c-preview iframe', '#c-ctd-sec', '#c-ctd-title', '#c-ctd-start', '#c-ctd-pause', '#c-ctd-hide', '#c-push']);
    await shot(b, 'console-control.png');
    await b.fill('#c-ctd-sec', '120');
    await b.fill('#c-ctd-title', '中场休息');
    await b.click('#c-ctd-start', { waitMs: 250 });
    await waitState(code, (s) => s.countdown && s.countdown.running === true && s.countdown.title === '中场休息' && s.countdown.visible === true, 'countdown running');
    await b.click('#c-ctd-pause', { waitMs: 250 });
    await waitState(code, (s) => s.countdown && s.countdown.running === false, 'countdown paused');
    await b.click('#c-ctd-hide', { waitMs: 250 });
    await waitState(code, (s) => s.countdown && s.countdown.visible === false, 'countdown hidden');
    await b.click('[data-scene-btn="mvp"]', { waitMs: 300 });
    await waitState(code, (s) => s.scene.current === 'mvp', 'scene mvp');
    await b.waitFor("(function(){var f=document.querySelector('#c-preview iframe'); if(!f||!f.contentDocument) return false; var t=f.contentDocument.body?f.contentDocument.body.innerText:''; return t.indexOf('周亦辰')>=0;})()", 8000, 'control preview mvp');
    await sleep(400);
    await shot(b, 'console-control-scene-mvp.png');
    await b.click('[data-scene-btn="lineup"]', { waitMs: 300 });
    await waitState(code, (s) => s.scene.current === 'lineup', 'scene lineup');
    const mid = await api.state(code);
    const push0 = mid.scene.pushCounter || 0;
    await b.click('#c-push', { waitMs: 300 });
    await waitState(code, (s) => (s.scene.pushCounter || 0) === push0 + 1, 'push counter');
    await sleep(250);
    cleanEvents(b, mark, '导播台');
  });

  await run.test('BP 操作台：点选英雄→预选→锁定→撤回→重做→镜像，预览 iframe 联动', async () => {
    const mark = b.mark('console-bp');
    const code = A.code;
    await openConsole(b, code, 'bp', '#bp-hero-grid');
    await sleep(500);
    const hero = HEROES[108];
    await auditConsole(b, 'BP 操作台', ['#bp-hero-grid', '[data-bp-lock]', '#bp-preview iframe', '[data-hero="' + hero.id + '"]']);
    await shot(b, 'console-bp.png');
    let s0 = await api.state(code);
    eq(s0.games[s0.currentGameIndex].bp.stepIndex, 8, 'bp stepIndex before ui');
    await b.click('#bp-hero-grid .hero-tile[data-hero="' + hero.id + '"]', { waitMs: 350 });
    await waitState(code, (s) => { const bp = s.games[s.currentGameIndex].bp; return bp.preselect && bp.preselect.heroId === hero.id && bp.stepIndex === 8; }, 'bp preselect');
    await b.waitFor("(function(){var f=document.querySelector('#bp-preview iframe'); if(!f||!f.contentDocument) return false; var t=f.contentDocument.body?f.contentDocument.body.innerText:''; return t.indexOf(" + JSON.stringify(hero.name) + ")>=0;})()", 8000, 'bp preview shows hero');
    await sleep(300);
    await shot(b, 'console-bp-preselected.png');
    await b.click('[data-bp-lock]:not([disabled])', { waitMs: 350 });
    await waitState(code, (s) => { const bp = s.games[s.currentGameIndex].bp; return bp.stepIndex === 9 && bp.phase === 'picking'; }, 'bp lock -> step 9');
    await sleep(400);
    await shot(b, 'console-bp-locked.png');
    await b.click('[data-bp-undo]:not([disabled])', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].bp.stepIndex === 8, 'bp undo -> 8');
    await b.click('[data-bp-redo]:not([disabled])', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].bp.stepIndex === 9, 'bp redo -> 9');
    const revBefore = (await api.state(code)).revision;
    await b.click('[data-bp-mirror]', { waitMs: 200 });
    await b.click('[data-bp-mirror]', { waitMs: 250 });
    await sleep(300);
    await shot(b, 'console-bp-after-undo-redo.png');
    cleanEvents(b, mark, 'BP 操作台');
  });

  await run.test('阵容页：5 路对位渲染、收起/揭晓真实交互', async () => {
    const mark = b.mark('console-lineup');
    const code = B.code;
    await openConsole(b, code, 'lineup', '[data-reveal="0"]');
    await sleep(450);
    await auditConsole(b, '阵容页', ['[data-reveal="0"]', '[data-reveal="1"]']);
    const text = await b.evaluate('document.querySelector("#page").innerText');
    assert(text.indexOf('沧溟战队') >= 0 && text.indexOf('沈知远') >= 0 && text.indexOf('周亦辰') >= 0, 'lineup page text has team/players');
    await shot(b, 'console-lineup.png');
    await waitState(code, (s) => s.games[s.currentGameIndex].lineup.revealed === true, 'lineup initially revealed');
    await b.click('[data-reveal="0"]', { waitMs: 300 });
    await waitState(code, (s) => s.games[s.currentGameIndex].lineup.revealed === false, 'lineup hidden');
    await sleep(350);
    await shot(b, 'console-lineup-hidden.png');
    await b.click('[data-reveal="1"]', { waitMs: 300 });
    await waitState(code, (s) => s.games[s.currentGameIndex].lineup.revealed === true, 'lineup revealed');
    await sleep(250);
    cleanEvents(b, mark, '阵容页');
  });

  await run.test('计分页：显隐/数据保存/镂空模式/时钟启停真实交互', async () => {
    const mark = b.mark('console-score');
    const code = B.code;
    await openConsole(b, code, 'score', '#sc-save-teams');
    await sleep(500);
    await auditConsole(b, '计分页', ['[data-sb-visible]', '[data-sb-mode="hollow"]', '[data-sb-clock="start"]', '#sc-save-teams', '[data-sb="blue.kills"]']);
    await shot(b, 'console-score.png');
    let st = await api.state(code);
    const vis0 = st.games[st.currentGameIndex].scoreboard.visible;
    await b.click('[data-sb-visible]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.visible === !vis0, 'scoreboard visible toggle');
    await b.click('[data-sb-visible]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.visible === vis0, 'scoreboard visible restore');
    await b.fill('[data-sb="blue.kills"]', '13');
    await b.click('#sc-save-teams', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.teams.blue.kills === 13, 'scoreboard blue.kills=13');
    await b.click('[data-sb-mode="hollow"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.mode === 'hollow', 'scoreboard mode hollow');
    await sleep(400);
    await shot(b, 'console-score-hollow.png');
    await b.click('[data-sb-mode="data"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.mode === 'data', 'scoreboard mode data');
    await b.click('[data-sb-clock="start"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].scoreboard.clock && s.games[s.currentGameIndex].scoreboard.clock.running === true, 'clock running');
    await sleep(1150);
    await b.click('[data-sb-clock="pause"]', { waitMs: 350 });
    await waitState(code, (s) => { const sb = s.games[s.currentGameIndex].scoreboard; return sb.clock && sb.clock.running === false && sb.paused === true; }, 'clock paused');
    await api.ok('POST', '/api/rooms/' + code + '/scoreboard/clock', { action: 'set', seconds: 754 });
    await sleep(250);
    cleanEvents(b, mark, '计分页');
  });

  await run.test('赛后页：页签切换/资源保存/选手逐行保存/MVP 选择真实交互', async () => {
    const mark = b.mark('console-postgame');
    const code = B.code;
    await openConsole(b, code, 'postgame', '[data-pg-tab="resources"]');
    await sleep(500);
    await auditConsole(b, '赛后页', ['[data-pg-tab="players"]', '[data-pg-tab="resources"]', '[data-pg-tab="matchup"]', '#mvp-player', '#mvp-select-btn', '#pg-broadcast']);
    await shot(b, 'console-postgame.png');
    await b.click('[data-pg-tab="resources"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].postgame.tab === 'resources', 'postgame tab resources');
    await b.waitFor('!!document.querySelector(\'[data-pg="blue|r|gold"]\')', 5000, 'resources inputs visible');
    await sleep(300);
    await shot(b, 'console-postgame-resources.png');
    await b.fill('[data-pg="blue|r|gold"]', '40000');
    await b.click('[data-pg-save="blue|resources"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].postgame.teams.blue.resources.gold === 40000, 'postgame resources blue.gold=40000');
    await b.click('[data-pg-tab="players"]', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].postgame.tab === 'players', 'postgame tab players');
    await b.waitFor('!!document.querySelector(\'[data-pg="blue|p|0|kills"]\')', 5000, 'players inputs visible');
    await sleep(300);
    await b.fill('[data-pg="blue|p|0|kills"]', '7');
    await b.click('[data-pg-save="blue|players"]', { waitMs: 450 });
    await waitState(code, (s) => { const p = s.games[s.currentGameIndex].postgame.teams.blue.players[0]; return p && p.kills === 7; }, 'postgame player row save kills=7');
    // MVP: choose 苏景行 then back to 周亦辰
    await b.fill('#mvp-player', 'red:3');
    await b.click('#mvp-select-btn', { waitMs: 400 });
    await waitState(code, (s) => s.games[s.currentGameIndex].mvp && s.games[s.currentGameIndex].mvp.playerId === 'team_lingyun-p4' && s.games[s.currentGameIndex].mvp.visible === true, 'mvp select 苏景行');
    await b.fill('#mvp-player', 'blue:1');
    await b.click('#mvp-select-btn', { waitMs: 400 });
    await waitState(code, (s) => { const m = s.games[s.currentGameIndex].mvp; return m && m.playerId === 'team_cangming-p2' && m.visible === true; }, 'mvp select 周亦辰');
    await sleep(400);
    await shot(b, 'console-postgame-after.png');
    cleanEvents(b, mark, '赛后页');
  });

  await run.test('巅峰对决页：渲染/截图、逐路 reveal 至全部揭晓', async () => {
    const mark = b.mark('console-peak');
    const code = P.code;
    await openConsole(b, code, 'peak', '#pk-reveal-next');
    await sleep(500);
    await auditConsole(b, '巅峰对决页', ['#pk-reveal-next', '[data-reveal-lane="top"]']);
    let st = await api.state(code);
    const pk0 = st.games[st.currentGameIndex].peak;
    eq(pk0.active, true, 'P peak active');
    eq(pk0.revealIndex, 3, 'P revealIndex before ui');
    await shot(b, 'console-peak.png');
    await b.click('#pk-reveal-next', { waitMs: 350 });
    await waitState(code, (s) => s.games[s.currentGameIndex].peak.revealIndex === 4, 'peak reveal 4');
    await b.click('#pk-reveal-next', { waitMs: 350 });
    await waitState(code, (s) => { const pk = s.games[s.currentGameIndex].peak; return pk.revealIndex === 5 && pk.allRevealed === true; }, 'peak reveal 5 allRevealed');
    await sleep(450);
    await shot(b, 'console-peak-complete.png');
    cleanEvents(b, mark, '巅峰对决页');
  });

  await run.test('音乐页：选曲播放/音量/暂停真实交互', async () => {
    const mark = b.mark('console-music');
    const code = B.code;
    await openConsole(b, code, 'music', '[data-track]');
    await sleep(500);
    await auditConsole(b, '音乐页', ['[data-track]', '#mu-vol', '#mu-now-title', '#mu-scene-save']);
    await shot(b, 'console-music.png');
    const track = MUSIC[0];
    await b.click('[data-track="' + track.id + '"]', { waitMs: 400 });
    await waitState(code, (s) => s.music && s.music.bgm && s.music.bgm.trackId === track.id && s.music.bgm.playing === true, 'bgm select & playing');
    await b.fill('#mu-vol', '60');
    await waitState(code, (s) => s.music && s.music.bgm && Math.abs((s.music.bgm.volume) - 0.6) < 0.011, 'bgm volume 0.6', 4000);
    await sleep(350);
    await b.click('[data-mu="pause"]', { waitMs: 400 });
    await waitState(code, (s) => s.music && s.music.bgm && s.music.bgm.playing === false, 'bgm paused');
    await sleep(300);
    await shot(b, 'console-music-playing.png');
    cleanEvents(b, mark, '音乐页');
  });

  await run.test('赛程记录页：渲染/OBS 行/刷新', async () => {
    const mark = b.mark('console-records');
    const code = B.code;
    await openConsole(b, code, 'records', '#rec-refresh');
    await sleep(550);
    await auditConsole(b, '赛程记录页', ['#rec-refresh', '.obs-row', '#rec-open-obs']);
    const rows = await b.evaluate('document.querySelectorAll(".obs-row").length');
    assert(rows >= 10, 'obs rows >= 10 got ' + rows);
    await shot(b, 'console-records.png');
    await b.click('#rec-refresh', { waitMs: 450 });
    await sleep(300);
    cleanEvents(b, mark, '赛程记录页');
  });

  // ================= 2. overlays =================
  run.group('Overlay 路由');
  const routes = [
    { name: 'ov-scene', url: '/overlay/scene?room=' + B.code, kind: 'scene', theme: 'classic-silver', text: ['沧溟战队', '沈知远'], min: 30 },
    { name: 'ov-blank', url: '/overlay/blank?room=' + B.code, kind: 'blank', theme: 'classic-silver', must: 'hasBlImg', min: 0, expectImgs: 1 },
    { name: 'ov-beside', url: '/overlay/beside?room=' + B.code, kind: 'beside', theme: 'classic-silver', text: ['中场休息', '下一局即将开始'], min: 10 },
    { name: 'ov-starting', url: '/overlay/starting?room=' + B.code, kind: 'starting', theme: 'classic-silver', text: ['星海杯春季赛', '总决赛', '首发阵容', '沈知远'], min: 80 },
    { name: 'ov-bp', url: '/overlay/bp?room=' + A.code + '&debug=1&transparent=0', kind: 'bp', theme: 'classic-silver', text: [], min: 30 },
    { name: 'ov-bp-formless', url: '/overlay/bp?room=' + A.code + '&transparent=1&scale=0.5', kind: 'bp', theme: 'classic-silver', text: [], min: 30 },
    { name: 'ov-peak', url: '/overlay/peak?room=' + P.code, kind: 'peak', theme: 'peak-purple', text: [], min: 30 },
    { name: 'ov-lineup', url: '/overlay/lineup?room=' + B.code, kind: 'lineup', theme: 'classic-silver', text: ['沧溟战队', '凌云战队', '沈知远'], min: 40 },
    { name: 'ov-scoreboard', url: '/overlay/scoreboard?room=' + B.code, kind: 'scoreboard', theme: 'classic-silver', text: ['沧溟战队', '凌云战队'], min: 40, pre: 'scoreboard-kill' },
    { name: 'ov-postgame-players', url: '/overlay/postgame?room=' + B.code + '&page=players', kind: 'postgame', theme: 'classic-silver', text: ['赛后数据', '周亦辰', '沈知远'], min: 80 },
    { name: 'ov-postgame-resources', url: '/overlay/postgame?room=' + B.code + '&page=resources', kind: 'postgame', theme: 'classic-silver', text: ['资源数据', '总经济'], min: 60 },
    { name: 'ov-postgame-matchup', url: '/overlay/postgame?room=' + B.code + '&page=matchup', kind: 'postgame', theme: 'classic-silver', text: ['对位数据', '总经济'], min: 60 },
    { name: 'ov-mvp', url: '/overlay/mvp?room=' + B.code, kind: 'mvp', theme: 'classic-silver', text: ['周亦辰'], min: 20 },
    { name: 'ov-mvp-series', url: '/overlay/mvp?room=' + B.code + '&series=1', kind: 'mvp', theme: 'classic-silver', text: ['周亦辰'], min: 20 },
    { name: 'ov-match-final', url: '/overlay/match?room=' + C.code + '&mode=final', kind: 'match', theme: 'warm-gold', text: ['最终比分', '系列赛已结束', '沧溟战队', '周亦辰'], min: 40 },
    { name: 'ov-match-series', url: '/overlay/match?room=' + B.code, kind: 'match', theme: 'classic-silver', text: ['系列赛进行中', '沧溟战队'], min: 40 },
    { name: 'ov-event', url: '/overlay/event?room=' + B.code, kind: 'event', theme: 'classic-silver', text: ['星海杯春季赛', '沧溟战队', '凌云战队'], min: 40 },
  ];

  for (const r of routes) {
    await run.test('Overlay ' + r.name + ' 真实渲染/审计/截图（1920x1080）', async () => {
      if (r.pre === 'scoreboard-kill') {
        const kr = await api.post('/api/rooms/' + B.code + '/scoreboard/kill', { side: 'blue', killer: { playerId: 'team_cangming-p2', heroId: B.luBlue[1] }, victim: { playerId: 'team_lingyun-p4', heroId: B.luRed[3] }, ttlMs: 30000 });
        eq(kr.status, 200, 'kill feed add body=' + kr.text.slice(0, 160));
        const er = await api.post('/api/rooms/' + B.code + '/scoreboard/effect', { type: 'dragon', side: 'blue', text: '暴君已击杀', durationMs: 30000 });
        eq(er.status, 200, 'effect add body=' + er.text.slice(0, 160));
      }
      const mark = b.mark(r.name);
      await b.navigate(srv.base + r.url, { waitExpr: OVERLAY_READY_EXPR, settleMs: 500, timeoutMs: 15000 });
      await sleep(900);
      const a = await b.evaluate(OVERLAY_AUDIT_JS);
      assert(a.offlineHidden === true, r.name + ' offline 未隐藏: ' + JSON.stringify(a).slice(0, 500));
      assert(a.childCount > 0, r.name + ' #content 为空');
      await shot(b, r.name + '.png');
      cleanEvents(b, mark, r.name);
      if (r.kind) eq(a.kind, r.kind, r.name + ' data-kind');
      if (r.theme) eq(a.theme, r.theme, r.name + ' data-theme');
      if ((r.min || 0) > 0) assert(a.textLen >= r.min, r.name + ' 文本过少 len=' + a.textLen + ' head=' + a.textHead);
      for (const t of (r.text || [])) assert(a.textAll.indexOf(t) >= 0, r.name + ' 缺少文案 "' + t + '"; head=' + a.textHead);
      if (r.must === 'hasBlImg') assert(a.hasBlImg && a.imgCount >= 1, r.name + ' 缺少 .bl-img 或图片');
      if (r.expectImgs) assert(a.imgCount >= r.expectImgs, r.name + ' 图片数 ' + a.imgCount + ' < ' + r.expectImgs);
      if (a.badImgs.length) throw new Error(r.name + ' 破图: ' + JSON.stringify(a.badImgs).slice(0, 400));
      if (a.errText) throw new Error(r.name + ' 出现错误文案: ' + a.textHead);
      const notes = [];
      if (a.overflowX > 2) notes.push('overflowX=' + a.overflowX);
      if (a.overflowY > 2) notes.push('overflowY=' + a.overflowY);
      assert(notes.length === 0, r.name + ' 布局溢出: ' + notes.join(','));
      return { kind: a.kind, theme: a.theme, textLen: a.textLen };
    });
  }

  await run.test('Overlay ?style=warm-gold 查询参数强制覆盖主题生效', async () => {
    const mark = b.mark('ov-style-override');
    await b.navigate(srv.base + '/overlay/lineup?room=' + B.code + '&style=warm-gold', { waitExpr: OVERLAY_READY_EXPR, settleMs: 500, timeoutMs: 15000 });
    await sleep(700);
    const a = await b.evaluate(OVERLAY_AUDIT_JS);
    eq(a.theme, 'warm-gold', '?style override theme');
    eq(a.kind, 'lineup', '?style override kind');
    assert(a.offlineHidden === true, 'offline hidden');
    await shot(b, 'ov-style-override.png');
    cleanEvents(b, mark, 'ov-style-override');
    return { theme: a.theme };
  });

  await run.test('Overlay 实时更新：API 切场景到 mvp，/overlay/scene 经 WS 即时显示周亦辰并切回', async () => {
    const mark = b.mark('ov-realtime');
    await b.navigate(srv.base + '/overlay/scene?room=' + B.code, { waitExpr: OVERLAY_READY_EXPR, settleMs: 600, timeoutMs: 15000 });
    await sleep(700);
    const t0 = await b.evaluate('document.querySelector("#content").innerText');
    assert(t0.indexOf('沧溟战队') >= 0, 'initial lineup overlay text: ' + t0.slice(0, 120));
    await api.ok('PUT', '/api/rooms/' + B.code + '/scene', { current: 'mvp' });
    await b.waitFor("document.querySelector('#content') && document.querySelector('#content').innerText.indexOf('周亦辰') >= 0", 6000, 'overlay live update mvp');
    await sleep(450);
    await shot(b, 'ov-scene-realtime-mvp.png');
    await api.ok('PUT', '/api/rooms/' + B.code + '/scene', { current: 'lineup' });
    await b.waitFor("document.querySelector('#content') && document.querySelector('#content').innerText.indexOf('沧溟战队') >= 0", 6000, 'overlay live restore lineup');
    await sleep(300);
    cleanEvents(b, mark, 'Overlay 实时更新');
  });

  await run.test('Overlay 缺少房间码降级：/overlay/scene 显示「缺少房间码」', async () => {
    const mark = b.mark('ov-missing-room');
    await b.navigate(srv.base + '/overlay/scene', { waitExpr: '!!document.querySelector("#offline-title")', settleMs: 500, timeoutMs: 15000 });
    // 等待降级文案出现（若实现正确应立即出现；此处最多等 3s）
    try { await b.waitFor('(document.querySelector("#offline-title")||{}).textContent.indexOf("缺少房间码") >= 0', 3000, 'offline title 缺少房间码'); } catch (e) { /* 由下方断言给出实际标题 */ }
    await sleep(200);
    const info = await b.evaluate('(function(){var o=document.querySelector("#offline"); var t=document.querySelector("#offline-title"); return {title:t?t.textContent:"",hidden:o?o.classList.contains("hidden"):null,text:(document.body.innerText||"").slice(0,200)};})()');
    await shot(b, 'ov-missing-room.png');
    eq(info.hidden, false, 'offline visible');
    assert(info.title.indexOf('缺少房间码') >= 0, 'offline title: ' + info.title);
    const d = b.since(mark);
    const errors = b.errorCount(d);
    cleanEvents(b, mark, 'Overlay 无房间');
    eq(errors, 0, 'overlay missing room errors');
  });

  // ================= 3. extra checks =================
  run.group('附加核对');
  await run.test('导播台「事件信息」场景：PUT /scene event 被拒时前端兜底提示且不崩溃', async () => {
    const mark = b.mark('console-event-btn');
    await openConsole(b, B.code, 'control', '#c-preview iframe');
    await sleep(450);
    const hasBtn = await b.evaluate('!!document.querySelector("[data-scene-btn=\\"event\\"]")');
    if (!hasBtn) return; // not rendered: nothing to verify
    await b.click('[data-scene-btn="event"]', { waitMs: 500 });
    await sleep(300);
    const st = await api.state(B.code);
    eq(st.scene.current, 'lineup', 'scene unchanged after event click');
    // 兜底提示可以是 toast/提示条，不应产生未捕获异常/控制台错误（cleanEvents 断言）
    await shot(b, 'console-control-event-btn.png');
    cleanEvents(b, mark, '事件信息按钮');
  });

  await run.test('Starting 场景设置字段（eventText/matchText/vsPlayerId）是否被 Overlay 消费', async () => {
    const mark = b.mark('starting-settings-consume');
    await b.navigate(srv.base + '/overlay/starting?room=' + B.code, { waitExpr: OVERLAY_READY_EXPR, settleMs: 500, timeoutMs: 15000 });
    await sleep(600);
    const a = await b.evaluate(OVERLAY_AUDIT_JS);
    assert(a.textAll.indexOf('星海杯春季赛') >= 0, 'default eventText rendered');
    const usedCustomEvent = a.textAll.indexOf('ARENA 2026 总决赛') >= 0;
    const usedMatchText = a.textAll.indexOf('BO5 · 19:00') >= 0;
    cleanEvents(b, mark, 'Starting 设置消费');
    return { usedCustomEvent, usedMatchText };
  });

  fatal = null;
}

try {
  await main();
} catch (e) {
  fatal = String((e && e.stack) || e);
  console.error('[FATAL] ' + fatal);
} finally {
  try { if (browser) await browser.close(); } catch {}
  try { if (srv && srv.cleanup) await srv.cleanup(); } catch {}
}

ensureDir(RESULTS_DIR);
fs.writeFileSync(path.join(RESULTS_DIR, 'ui-shots.json'), JSON.stringify({ generatedAt: new Date().toISOString(), edge: EDGE, shots, warnings: allWarnings, fatal }, null, 2));
const out = run.save('ui-e2e.json', { fatal, shots, warnings: allWarnings });
process.exit(fatal || out.failed > 0 ? 1 : 0);
