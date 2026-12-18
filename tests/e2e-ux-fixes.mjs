// Arena Studio · 界面评审整改回归（v1.10.0 起；BP 板固定为 .stgbp 渲染）
// 覆盖：首页/记录状态与比分、BP 预览（v1.9 .stgbp 板）与放大、英雄区 roving tabindex/方向键/aria-selected、
//       BP 超时状态（控制台+overlay）、控制坞未接入占位禁用、OSD 移出画面、推送按钮状态、巅峰面板不重叠与计数单位、
//       首页 390px 无横向溢出、采集默认不预选窗口、残留入口检查、OpenAPI 横向滚动、设置页可访问名、标题层级/skip-link、图片 alt。
import fs from 'node:fs';
import path from 'node:path';
import { TestRun, startServer, makeApi, createConfiguredRoom, eq, deepEq, assert, sleep, waitFor, SCREENSHOTS_DIR, RESULTS_DIR, ensureDir } from './lib/harness.mjs';
import { CdpBrowser, EDGE } from './lib/cdp.mjs';

const run = new TestRun('Arena Studio UX 整改回归 · UX 整改回归（headless Edge CDP）');
const shots = [];
const meta = {};
let srv = null, api = null, browser = null, b = null, fatal = null;

async function shot(b, name, opts) {
  ensureDir(SCREENSHOTS_DIR);
  const file = path.join(SCREENSHOTS_DIR, name);
  await sleep(180);
  const m = await b.shot(file);
  shots.push({ name, path: 'tests/screenshots/' + name, width: m.width, height: m.height, bytes: m.bytes, step: b.step });
  if (!opts || opts.full !== true) { eq(m.width, 1920, name + ' 宽'); eq(m.height, 1080, name + ' 高'); }
  return m;
}

function cleanEvents(b, mark, label) {
  const d = b.since(mark);
  const unexpected = { exceptions: d.exceptions, consoleErrors: d.consoleErrors, failedRequests: d.failedRequests, httpErrors: d.httpErrors, logErrors: d.logErrors };
  const n = unexpected.exceptions.length + unexpected.consoleErrors.length + unexpected.failedRequests.length + unexpected.httpErrors.length + unexpected.logErrors.length;
  if (n > 0) throw new Error(label + ' 捕获页面错误 ' + n + ' 条: ' + JSON.stringify(unexpected).slice(0, 1900));
  return d;
}

async function ev(b, expr) {
  return JSON.parse((await b.evaluate('JSON.stringify(' + expr + ')')) || 'null');
}

async function key(b, k, code, vk) {
  const base = { key: k, code: code || k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await b.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
  await b.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  await sleep(120);
}

// 可访问名与标题层级检查通用脚本（作为表达式文本拼接）
const A11Y_NAME_FN = 'function accName(el){var al=el.getAttribute("aria-label");if(al&&al.trim())return al.trim();var lb=el.getAttribute("aria-labelledby");if(lb){var t=lb.split(/\\s+/).map(function(i){var e=document.getElementById(i);return e?e.textContent.trim():"";}).filter(Boolean).join(" ");if(t)return t;}if(el.id){var l=document.querySelector("label[for=\\""+el.id+"\\"]");if(l&&l.textContent.trim())return l.textContent.trim();}var wrap=el.closest("label");if(wrap&&wrap.textContent.trim())return wrap.textContent.trim();var ti=el.getAttribute("title");if(ti&&ti.trim())return ti.trim();return "";}';

const HEADING_JS = '(function(){var hs=[].slice.call(document.querySelectorAll("#page h1,#page h2,#page h3,#page h4,#page h5,#page h6"));var levels=hs.map(function(h){return Number(h.tagName.slice(1));});var jumps=[];for(var i=0;i<levels.length;i++){if(i===0&&levels[i]!==1)jumps.push("first="+levels[i]);if(i>0&&levels[i]-levels[i-1]>1)jumps.push(levels[i-1]+"->"+levels[i]);}return {levels:levels,h1:levels.filter(function(n){return n===1;}).length,jumps:jumps};})()';

async function main() {
  ensureDir(SCREENSHOTS_DIR); ensureDir(RESULTS_DIR);
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found: ' + EDGE);
  srv = await startServer({ tag: 'ux-fixes' });
  api = makeApi(srv.base);
  const health = (await api.get('/api/health')).json;
  meta.version = health.version;

  // ---- 预置房间 A：BP 画面直播中，比分 2:1 ----
  const roomA = await createConfiguredRoom(api, { name: '整改验收·直播房', teams: true, rules: { banCount: 5, bpSeconds: 45 } });
  const A = roomA.code;
  const cat = (await api.get('/api/catalog/heroes')).json;
  eq(cat.total, 136, '英雄总数');
  meta.roomA = A;

  browser = new CdpBrowser();
  await browser.launch();
  b = browser;

  run.group('一、F-01 首页 / 记录页比分与状态读取新字段');
  await run.test('API 预置：比分 PATCH 2:1、场景切 bp → status=live；页面首页卡片读到 2:1 / BP 中，新房间显示筹备中 0:0', async () => {
    const mark = b.mark('setup');
    let r = await api.patch('/api/rooms/' + A + '/match', { score: { blue: 2, red: 1 } });
    eq(r.status, 200, 'PATCH match score');
    r = await api.put('/api/rooms/' + A + '/scene', { current: 'bp' });
    eq(r.status, 200, 'PUT scene bp');
    const B = (await createConfiguredRoom(api, { name: '整改验收·筹备房', teams: true })).code;
    meta.roomB = B;
    const list = (await api.get('/api/rooms')).json;
    const ra = (list.items || []).find(x => x.code === A);
    assert(ra, '房间列表包含 A');
    eq(ra.score.blue, 2, 'API score.blue'); eq(ra.score.red, 1, 'API score.red');
    eq(ra.status, 'live', 'API status=live'); eq(ra.scene, 'bp', 'API scene=bp');
    await b.navigate(srv.base + '/#/', { waitExpr: '!!document.querySelector(\'#rooms-grid .room-card[data-code="' + A + '"]\') && !!document.querySelector(\'#rooms-grid .room-card[data-code="' + B + '"]\')', settleMs: 600, timeoutMs: 20000, label: '首页加载' });
    const cards = await ev(b, '(function(){var out={};[].slice.call(document.querySelectorAll("#rooms-grid .room-card")).forEach(function(c){var code=c.getAttribute("data-code");out[code]={name:(c.querySelector(".room-name")||{}).innerText||"",tag:(c.querySelector(".tag")||{}).innerText||"",rp:(c.querySelector(".rp-score")||{}).innerText||"",mini:(c.querySelector(".room-score-mini")||{}).innerText||""};});return out;})()');
    meta.homeCards = cards;
    assert(cards[A] && cards[B], '卡片 A/B 均渲染: ' + JSON.stringify(cards));
    const rpA = (cards[A].rp.match(/(\d+)\s*:\s*(\d+)/) || []).slice(1, 3).join(':');
    const rpB = (cards[B].rp.match(/(\d+)\s*:\s*(\d+)/) || []).slice(1, 3).join(':');
    const miniA = (cards[A].mini.match(/(\d+)\s*:\s*(\d+)/) || []).slice(1, 3).join(':');
    assert(rpA === '2:1', '首页海报比分应为 2:1（旧字段会显示 0:0），实际: ' + cards[A].rp);
    assert(miniA === '2:1', '首页迷你比分应为 2:1，实际: ' + cards[A].mini);
    eq(cards[A].tag, 'BP 中', '首页标签 BP 中');
    assert(rpB === '0:0', '筹备房比分应为 0:0，实际: ' + cards[B].rp);
    eq(cards[B].tag, '筹备中', '筹备房标签筹备中');
    const h1 = await ev(b, '(function(){var h=document.querySelector("#page h1");return h?h.innerText:"";})()');
    assert(h1.includes('房间管理'), '首页 h1 房间管理: ' + h1);
    await shot(b, 'ux-home.png');
    cleanEvents(b, mark, '首页 F-01');
  });

  await run.test('记录页「最近房间」行读到 2 : 1 · BP 中（不再回落到旧 match 字段 0:0 筹备中）', async () => {
    const mark = b.mark('records');
    await b.navigate(srv.base + '/#/room/' + A + '/records', { waitExpr: '!!document.querySelector(".roster-row .code-chip")', settleMs: 700, timeoutMs: 20000, label: '记录页加载' });
    const rows = await ev(b, '(function(){var out={};[].slice.call(document.querySelectorAll(".roster-row")).forEach(function(r){var chip=r.querySelector(".code-chip"); if(chip) out[chip.textContent.trim()]={full:r.innerText.replace(/\\s+/g," "),muted:(r.querySelector(".tiny.muted")||{}).innerText||""};});return out;})()');
    meta.recordRows = rows;
    assert(rows[A], '记录页包含房间 A 行: ' + Object.keys(rows).join(','));
    const am = rows[A].muted.replace(/\s+/g, ' ');
    assert(/BO\d+\s*·\s*2\s*:\s*1\s*·\s*BP 中/.test(am), '记录页 A 行应为 BO<n> · 2 : 1 · BP 中，实际: ' + am);
    const Bcode = meta.roomB;
    if (rows[Bcode]) assert(/0\s*:\s*0\s*·\s*筹备中/.test(rows[Bcode].muted.replace(/\s+/g, ' ')), '记录页筹备房: ' + rows[Bcode].muted);
    const heads = await ev(b, HEADING_JS);
    eq(heads.h1, 1, '记录页只有一个 h1'); deepEq(heads.jumps, [], '记录页无标题跳级');
    await shot(b, 'ux-records.png');
    cleanEvents(b, mark, '记录页 F-01');
  });

  run.group('二、F-02/F-03/F-06 等 BP 操作台：v1.9  .stgbp 板预览、放大与 Esc、roving 方向键、图片替代文本');
  await run.test('BP 预览 iframe 指向 /overlay/bp?room=CODE（无 modern/debug）；透明叠条已隐藏、信息条实底可见', async () => {
    const mark = b.mark('bp-page');
    await b.navigate(srv.base + '/#/room/' + A + '/bp', { waitExpr: '!!document.querySelector("#bp-preview-card") && document.querySelectorAll("#bp-hero-grid .hero-tile").length===136', settleMs: 900, timeoutMs: 22000, label: 'BP 操作台加载' });
    const info = await ev(b, '(function(){var f=document.querySelector(".bp-preview-wrap iframe");var bar=document.querySelector(".bp-preview-bar");var meta=document.querySelector(".bp-preview-meta");var cs=bar?getComputedStyle(bar):null;var ms=meta?getComputedStyle(meta):null;var r=meta?meta.getBoundingClientRect():null;return {src:f?f.getAttribute("src"):"",title:f?f.getAttribute("title"):"",barDisplay:cs?cs.display:"none",metaDisplay:ms?ms.display:"",metaBg:ms?ms.backgroundColor:"",metaH:r?r.height:0,metaText:meta?meta.innerText.replace(/\\s+/g," "):""};})()');
    meta.bpPreview = info;
    assert(info.src === '/overlay/bp?room=' + A, 'BP 预览应为正式板 /overlay/bp?room=' + A + '，实际: ' + info.src);
    eq(info.barDisplay, 'none', '.bp-preview-bar 应隐藏（不再叠字/透底）');
    assert(['block', 'flex', 'inline-flex'].includes(info.metaDisplay), '.bp-preview-meta 信息条显示（实底非透明叠条）: ' + JSON.stringify(info));
    assert(!/rgba\(0, 0, 0, 0\)|transparent/.test(info.metaBg), '信息条应为实底: ' + info.metaBg);
    assert(info.metaH >= 14, '信息条高度: ' + info.metaH);
    assert(info.metaText.includes('直播端预览') && info.metaText.includes('1920×1080') && info.metaText.includes('/overlay/bp?room=' + A), '信息条文案: ' + info.metaText);
    const ov = await b.waitFor('(function(){try{var d=document.querySelector(".bp-preview-wrap iframe").contentDocument; if(!d) return false; var z=d.querySelector(".stgbp"); if(!z) return false; return d.querySelectorAll(".stg-team").length===2 && d.querySelectorAll(".stg-slot").length===10 && d.querySelectorAll(".stg-ban").length===10 && !d.querySelector(".bp-main");}catch(e){return false;}})()', 12000, 'v1.9  BP 板在预览内就绪');
    assert(ov, 'v1.9  .stgbp BP 板预览就绪');
    const zfonts = await ev(b, '(function(){try{var d=document.querySelector(".bp-preview-wrap iframe").contentDocument; function fs(s){var e=d.querySelector(s);return e?parseFloat(getComputedStyle(e).fontSize):null;}return {team:fs(".stg-team-brand h1"),lane:fs(".stg-slot-lane"),used:fs(".stg-used-label span")};}catch(e){return {err:String(e)};}})()');
    meta.stgbpFonts = zfonts;
    assert(!zfonts.err, 'stgbp 字体读取: ' + JSON.stringify(zfonts));
    if (zfonts.team != null) assert(zfonts.team >= 40, 'stgbp 队名字号应 ≥40px: ' + zfonts.team);
    if (zfonts.lane != null) assert(zfonts.lane >= 12, 'stgbp 选人槽分路标签字号应 ≥12px: ' + zfonts.lane);
    if (zfonts.used != null) assert(zfonts.used >= 24, 'stgbp 已使用英雄标题字号应 ≥24px: ' + zfonts.used);
    await shot(b, 'ux-bp.png');
    cleanEvents(b, mark, 'BP 操作台预览');
  });

  await run.test('放大预览 → fixed 全屏卡片、aria-pressed=true、文案还原预览；Esc 关闭并焦点回到放大按钮', async () => {
    const mark = b.mark('zoom');
    await b.click('#bp-preview-zoom', { waitMs: 250 });
    await b.waitFor('document.querySelector("#bp-preview-card").classList.contains("is-zoomed") && document.querySelector("#bp-preview-zoom").getAttribute("aria-pressed")==="true"', 4000, '放大态');
    const z = await ev(b, '(function(){var c=document.querySelector("#bp-preview-card");var btn=document.querySelector("#bp-preview-zoom");var r=c.getBoundingClientRect();return {cls:c.className,btn:btn.textContent.trim(),pressed:btn.getAttribute("aria-pressed"),pos:getComputedStyle(c).position,rect:{l:r.left,t:r.top,w:r.width,h:r.height},vw:innerWidth,vh:innerHeight};})()');
    meta.zoomState = z;
    assert(z.btn === '还原预览' && z.pressed === 'true', '放大后按钮: ' + JSON.stringify(z));
    eq(z.pos, 'fixed', '放大态 position fixed');
    assert(z.rect.l <= 20 && z.rect.t <= 20 && z.rect.w >= z.vw - 48 && z.rect.h >= z.vh - 48, '放大卡片应几乎占满视口: ' + JSON.stringify(z.rect));
    await shot(b, 'ux-bp-zoomed.png');
    await key(b, 'Escape', 'Escape', 27);
    await b.waitFor('!document.querySelector("#bp-preview-card").classList.contains("is-zoomed") && document.querySelector("#bp-preview-zoom").getAttribute("aria-pressed")==="false"', 4000, 'Esc 退出放大');
    const after = await ev(b, '(function(){var btn=document.querySelector("#bp-preview-zoom");return {btn:btn.textContent.trim(),pressed:btn.getAttribute("aria-pressed"),focusId:document.activeElement?document.activeElement.id:"",cls:document.querySelector("#bp-preview-card").className};})()');
    meta.zoomAfterEsc = after;
    eq(after.btn, '放大预览', 'Esc 后按钮文案恢复'); eq(after.pressed, 'false', 'Esc 后 aria-pressed=false'); eq(after.focusId, 'bp-preview-zoom', 'Esc 后焦点回到放大按钮');
    cleanEvents(b, mark, '放大预览');
  });

  await run.test('F-06 英雄区 listbox/option：136 个瓦片只有 1 个 tabindex=0，方向键移动 roving focus 并同步 aria-activedescendant；点击切换 aria-selected', async () => {
    const mark = b.mark('roving');
    const r0 = await ev(b, '(function(){var g=document.querySelector("#bp-hero-grid");var tiles=[].slice.call(g.querySelectorAll(".hero-tile"));return {role:g.getAttribute("role"),label:g.getAttribute("aria-label"),active:g.getAttribute("aria-activedescendant"),n:tiles.length,roles:tiles.every(function(t){return t.getAttribute("role")==="option";}),ariaSel:tiles.every(function(t){return t.getAttribute("aria-selected")==="true"||t.getAttribute("aria-selected")==="false";}),tab0:tiles.filter(function(t){return t.tabIndex===0;}).length,tab0id:(tiles.filter(function(t){return t.tabIndex===0;})[0]||{}).id||"",tabneg:tiles.filter(function(t){return t.getAttribute("tabindex")==="-1";}).length,ariaLabel:tiles.every(function(t){return !!(t.getAttribute("aria-label")||"").trim();}),imgs:tiles.every(function(t){return t.querySelector("img")&&t.querySelector("img").hasAttribute("alt");})};})()');
    meta.roving0 = r0;
    eq(r0.role, 'listbox', '英雄区 role'); eq(r0.label, '英雄列表', '英雄区 aria-label');
    eq(r0.n, 136, '英雄瓦片数'); eq(r0.roles, true, '每瓦片 role=option'); eq(r0.ariaSel, true, '每瓦片 aria-selected'); eq(r0.tab0, 1, '仅 1 个 tab stop'); eq(r0.tabneg, 135, '其余 135 个 tabindex=-1');
    eq(r0.active, r0.tab0id, 'aria-activedescendant 指向 tab stop'); eq(r0.ariaLabel, true, '瓦片均有 aria-label'); eq(r0.imgs, true, '瓦片 img 均有 alt 属性');
    // 聚焦当前 tab stop 并按 ArrowRight
    await b.evaluate('(function(){var t=document.querySelector("#bp-hero-grid .hero-tile[tabindex=\\"0\\"]"); t.focus(); return t.id;})()');
    const f0 = await ev(b, '(function(){return {id:document.activeElement.id,sel:document.activeElement.getAttribute("aria-selected")};})()');
    eq(f0.id, r0.tab0id, '初始焦点在 tab stop');
    await key(b, 'ArrowRight', 'ArrowRight', 39);
    const r1 = await ev(b, '(function(){var g=document.querySelector("#bp-hero-grid");var ae=document.activeElement;var tiles=[].slice.call(g.querySelectorAll(".hero-tile"));return {id:ae.id,isTile:ae.classList.contains("hero-tile"),gridActive:g.getAttribute("aria-activedescendant"),tab0:tiles.filter(function(t){return t.tabIndex===0;}).length,aeTab:ae.tabIndex,moved:ae.id!==r0id};})()'.replace('r0id', JSON.stringify(r0.tab0id)));
    meta.rovingAfterArrowRight = r1;
    assert(r1.isTile && r1.moved, 'ArrowRight 应把焦点移到下一可用瓦片: ' + JSON.stringify(r1));
    eq(r1.gridActive, r1.id, 'aria-activedescendant 跟随'); eq(r1.tab0, 1, 'roving 后仍只有一个 tab stop'); eq(r1.aeTab, 0, '新瓦片 tabIndex=0');
    // 点击当前聚焦瓦片（idle 下仅本地选中）
    await b.click('#' + r1.id, { waitMs: 250 });
    await sleep(250);
    const r2 = await ev(b, '(function(){var g=document.querySelector("#bp-hero-grid");var t=document.getElementById(' + JSON.stringify(r1.id) + ');return {sel:t?t.getAttribute("aria-selected"):null,others:g.querySelectorAll(".hero-tile[aria-selected=\\"true\\"]").length,ariaDisabled:t?t.getAttribute("aria-disabled"):null};})()');
    // 注意：若该英雄因规则被禁用/不可选，点击后可能不改变 aria-selected；此处只在瓦片可选时断言
    meta.rovingAfterClick = r2;
    if (r0 && r1.aeTab === 0 && r1 && r1.id) {
      const wasDisabled = await ev(b, '(function(){var t=document.getElementById(' + JSON.stringify(r1.id) + ');return t.getAttribute("aria-disabled")==="true";})()');
      if (!wasDisabled) assert(r2.sel === 'true' && r2.others === 1, '点击瓦片后应选中且仅一个 aria-selected=true: ' + JSON.stringify(r2));
    }
    await shot(b, 'ux-bp-roving.png');
    cleanEvents(b, mark, '英雄区 roving');
  });

  run.group('三、F-09/F-04 超时状态：BP 操作台、BP 操作台与 v1.9 .stgbp 预览');
  await run.test('API set 0 秒 → timer.expired；BP 操作台药丸 is-expired「已超时 · 请导播处理」、红色对比度≥4.5；v1.9 .stgbp 预览无内置计时节点', async () => {
    const mark = b.mark('timer-expired');
    let r = await api.post('/api/rooms/' + A + '/bp/start', {});
    assert(r.status === 200, 'bp/start -> ' + r.status + ' ' + r.text.slice(0, 200));
    let ph = '';
    for (let i = 0; i < 40; i++) { const s = (await api.get('/api/rooms/' + A + '/bp')).json; ph = s.phase || (s.bp && s.bp.phase) || ''; if (ph === 'banning' || ph === 'picking') break; await sleep(100); }
    assert(ph === 'banning' || ph === 'picking', 'BP 应进入 banning/picking，实际 phase=' + ph);
    await sleep(300);
    r = await api.post('/api/rooms/' + A + '/bp/clock', { action: 'set', seconds: 0 });
    assert(r.status === 200, 'set clock 0 -> ' + r.status + ' ' + r.text.slice(0, 200));
    const bp = (await api.get('/api/rooms/' + A + '/bp')).json;
    assert(bp.timer && bp.timer.expired === true, 'timer.expired 应为 true: ' + JSON.stringify(bp.timer));
    await b.waitFor('!!document.querySelector(".bp-desk .bp-timer-state.is-expired")', 6000, 'BP 操作台超时药丸');
    const info = await ev(b, '(function(){function rgb(s){var m=s.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);if(!m)return null;return [Number(m[1]),Number(m[2]),Number(m[3]),m[4]===undefined?1:Number(m[4])];}function lum(c){var a=c.slice(0,3).map(function(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);});return 0.2126*a[0]+0.7152*a[1]+0.0722*a[2];}function ratio(f,b){var l1=lum(f),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);}var el=document.querySelector(".bp-desk .bp-timer-state.is-expired");var cs=getComputedStyle(el);var fg=rgb(cs.color),bg=rgb(cs.backgroundColor);var timer=document.querySelector(".bp-desk .bp-timer-sm");return {cls:el.className,text:el.innerText.replace(/\\s+/g," "),fg:cs.color,bg:cs.backgroundColor,font:parseFloat(cs.fontSize),ratio:fg&&bg&&bg[3]>0?ratio(fg,bg):null,timer:timer?timer.innerText.trim():""};})()');
    meta.bpExpiredPill = info;
    assert(info.cls.includes('is-expired') && info.text.includes('已超时'), 'BP 操作台药丸: ' + JSON.stringify(info));
    assert(info.font >= 13, '药丸字号 ≥13px: ' + info.font);
    if (info.ratio != null) assert(info.ratio >= 4.5, '超时药丸对比度应 ≥4.5: ' + info.ratio.toFixed(2) + ' ' + JSON.stringify(info));
    assert(/^00:00$/.test(info.timer), '超时倒计时显示 00:00: ' + info.timer);
    await shot(b, 'ux-bp-expired.png');
    // overlay 预览（同一 BP 操作台页内的 iframe）：v1.9 .stgbp 板没有内置倒计时节点
    const ov = await ev(b, '(function(){try{var d=document.querySelector(".bp-preview-wrap iframe").contentDocument; return {hasStgBp:!!d.querySelector(".stgbp"), hasBoard:!!d.querySelector(".bp-main"), hasTimer:!!d.querySelector(".bp-timer-state"), hasClock:!!d.querySelector(".bp-clock")};}catch(e){return {err:String(e)};}})()');
    meta.overlayExpiredPill = ov;
    assert(!ov.err, 'iframe 读取异常: ' + ov.err);
    assert(ov.hasStgBp === true && ov.hasBoard === false, 'BP 预览应为 v1.9  .stgbp 板: ' + JSON.stringify(ov));
    assert(ov.hasTimer === false && ov.hasClock === false, 'v1.9 .stgbp 板不含内置倒计时节点: ' + JSON.stringify(ov));
    meta.overlayTimerNote = 'BP 板为 v1.9  .stgbp 自绘，无内置倒计时节点；超时状态由 BP 操作台与BP 操作台显示';
    cleanEvents(b, mark, 'BP 超时状态');
  });

  run.group('四、控制台 F-07/F-08/F-09/F-10/F-11/F-18/F-19：OSD 画面外、占位禁用、推送状态、BP 操作台超时、toast 纵排');
  await run.test('控制台（场景 bp）：OSD 在 #c-preview 之外且在其上方；#c-preview 只含画面；BP 操作台 .bo-turn-timer.is-expired 显示已超时', async () => {
    const mark = b.mark('control-bp');
    await b.navigate(srv.base + '/#/room/' + A + '/control', { waitExpr: '!!document.querySelector(".director[data-scene=bp]") && !!document.querySelector(".stg-dock-grid")', settleMs: 900, timeoutMs: 22000, label: '控制台加载（bp）' });
    const info = await ev(b, '(function(){var ops=!!document.querySelector(".stg-ops");var pv=document.querySelector("#c-preview");var sb=document.querySelector(".screen-statusbar");var pr=pv.getBoundingClientRect(),sr=sb?sb.getBoundingClientRect():null;return {ops:ops,inScreen:!!pv.querySelector(".screen-statusbar"),sbExists:!!sb,role:sb?sb.getAttribute("role"):"",live:sb?sb.getAttribute("aria-live"):"",sbText:sb?sb.innerText.replace(/\\s+/g," ").slice(0,160):"",pvChildren:[].slice.call(pv.children).map(function(c){return c.className;}),above:sr?sr.bottom<=pr.top+1:false,inner:(pv.querySelector(".screen-inner")||{}).className||"",timer:(function(){var t=document.querySelector(".bo-turn-timer");return t?{cls:t.className,text:t.innerText.replace(/\\s+/g," ")}:null;})(),toastDir:(function(){var tr=document.querySelector("#toast-root");return tr?getComputedStyle(tr).flexDirection:null;})()};})()');
    meta.controlOsd = info;
    assert(info.ops, '.stg-ops 操作面板应存在');
    eq(info.inScreen, false, 'OSD 不应在 #c-preview 内');
    assert(info.sbExists && info.above, '状态条应存在且位于预览画面上方: ' + JSON.stringify(info));
    eq(info.role, 'status', '状态条 role=status'); eq(info.live, 'polite', '状态条 aria-live=polite');
    deepEq(info.pvChildren.sort(), ['screen-flash', 'screen-inner'], '#c-preview 仅包含画面层');
    assert(info.timer, '.bo-turn-timer 存在');
    if (info.timer) assert(info.timer.cls.includes('is-expired') && /已超时/.test(info.timer.text), 'BP 操作台计时应显示已超时: ' + JSON.stringify(info.timer));
    eq(info.toastDir, 'column', '#toast-root 纵向堆叠');
    await shot(b, 'ux-control-bp.png');
    cleanEvents(b, mark, '控制台 OSD/计时');
  });

  await run.test('F-10 dock 占位控件：float/replay 卡片 .is-upcoming + 开关 role=switch aria-checked=false aria-disabled=true is-disabled tabindex=-1；齿轮 disabled；8 个 .stg-obj-btn 全禁用；可用卡片开关仍在 Tab 序', async () => {
    const mark = b.mark('dock');
    const d = await ev(b, '(function(){var cards=[].slice.call(document.querySelectorAll(".stg-dock-card"));var out={cards:cards.map(function(c){var sw=c.querySelector(".stg-dock-switch");var gear=c.querySelector(".stg-dock-gear");return {key:c.getAttribute("data-dock-card"),cls:c.className,swCls:sw?sw.className:"",swRole:sw?sw.getAttribute("role"):"",swChecked:sw?sw.getAttribute("aria-checked"):"",swDisabled:sw?sw.getAttribute("aria-disabled"):"",swTab:sw?sw.tabIndex:null,swLabel:sw?sw.getAttribute("aria-label"):"",gearDisabled:gear?gear.disabled:null,gearAria:gear?gear.getAttribute("aria-disabled"):"",gearTab:gear?gear.tabIndex:null};}),obj:[].slice.call(document.querySelectorAll(".stg-obj-btn")).map(function(x){x.focus();return {disabled:x.disabled,aria:x.getAttribute("aria-disabled"),tab:x.tabIndex,focused:document.activeElement===x,title:x.getAttribute("title"),cls:x.className};})};return out;})()');
    meta.dock = d;
    eq(d.cards.length, 4, 'dock 卡片数');
    const up = d.cards.filter(c => c.cls.includes('is-upcoming')).map(c => c.key).sort();
    deepEq(up, ['float', 'replay'], '未接入卡片');
    for (const c of d.cards) {
      const off = c.key === 'float' || c.key === 'replay';
      assert(c.swRole === 'switch', c.key + ' 开关 role=switch');
      assert(c.swLabel && c.swLabel.length > 0, c.key + ' 开关 aria-label');
      if (off) {
        assert(c.swChecked === 'false' && c.swDisabled === 'true' && c.swTab === -1 && c.swCls.split(/\s+/).includes('is-disabled'), c.key + ' 开关应 aria-disabled、is-disabled 且不可 Tab: ' + JSON.stringify(c));
        assert(c.gearDisabled === true && c.gearAria === 'true', c.key + ' 齿轮应 disabled: ' + JSON.stringify(c));
      } else {
        assert(c.swTab === 0 && c.swDisabled !== 'true', c.key + ' 可用开关应保持可达: ' + JSON.stringify(c));
      }
    }
    eq(d.obj.length, 8, '.stg-obj-btn 数量');
    for (const o of d.obj) assert(o.disabled === true && o.aria === 'true' && o.focused === false, '野区资源占位按钮应原生禁用且不可聚焦: ' + JSON.stringify(o));
    // 真实 Tab 键：聚焦最后一个可用卡片开关后按 Tab，焦点不应落到 disabled 占位开关上
    const focusable = await ev(b, '(function(){var list=[].slice.call(document.querySelectorAll(".director button:not([disabled]), .director [tabindex=\\"0\\"], .director a[href]")).filter(function(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.closest("[hidden]");});var bad=list.filter(function(e){return e.getAttribute("aria-disabled")==="true"||e.disabled===true;});return {n:list.length,bad:bad.length,ids:bad.slice(0,5).map(function(e){return (e.id||e.className||"").toString().slice(0,80);})};})()');
    meta.controlFocusable = { n: focusable.n, bad: focusable.bad };
    eq(focusable.bad, 0, '可聚焦/可达控件中不应包含 aria-disabled/disabled 元素: ' + JSON.stringify(focusable.ids));
    await shot(b, 'ux-control-dock.png');
    cleanEvents(b, mark, 'dock 占位');
  });

  await run.test('F-19 推送按钮：#c-push 初始 is-ready「推送到直播端」；点击后 is-synced「已推送」+ ::after 已同步；API scene.pushCounter +1；无 is-pending/is-offline', async () => {
    const mark = b.mark('push');
    await b.waitFor('(function(){var p=document.querySelector("#c-push");return !!p && (p.classList.contains("is-ready")||p.classList.contains("is-synced"));})()', 4000, '推送按钮就绪');
    const st0 = (await api.get('/api/rooms/' + A + '/state')).json;
    const c0 = Number((st0.scene && st0.scene.pushCounter) || 0);
    const before = await ev(b, '(function(){var p=document.querySelector("#c-push");var cs=getComputedStyle(p);return {cls:p.className,text:p.innerText.replace(/\\s+/g," "),title:p.getAttribute("title")||""};})()');
    meta.pushBefore = before;
    assert(before.cls.includes('is-ready') && !before.cls.includes('is-pending') && !before.cls.includes('is-offline'), '初始推送按钮应为 is-ready: ' + JSON.stringify(before));
    assert(/推送到直播端/.test(before.text), '初始按钮文案: ' + before.text);
    await b.click('#c-push', { waitMs: 500 });
    await b.waitFor('document.querySelector("#c-push").classList.contains("is-synced") && /已推送/.test(document.querySelector("#c-push").innerText)', 7000, '推送后同步态');
    const after = await ev(b, '(function(){var p=document.querySelector("#c-push");var cs=getComputedStyle(p);var af=getComputedStyle(p,"::after");return {cls:p.className,text:p.innerText.replace(/\\s+/g," "),bg:cs.backgroundColor,afterContent:af.content,afterDisplay:af.display,afterText:af.content};})()');
    meta.pushAfter = after;
    assert(after.cls.includes('is-synced') && !after.cls.includes('is-pending') && !after.cls.includes('is-offline'), '推送后应为 is-synced: ' + JSON.stringify(after));
    assert(/已推送/.test(after.text), '推送后按钮文案: ' + after.text);
    assert(after.afterContent && after.afterContent !== 'none' && after.afterContent !== 'normal' && /已同步/.test(after.afterContent), '::after 应显示已同步: ' + JSON.stringify(after));
    const st1 = (await api.get('/api/rooms/' + A + '/state')).json;
    const c1 = Number((st1.scene && st1.scene.pushCounter) || 0);
    eq(c1, c0 + 1, 'scene.pushCounter +1');
    await sleep(300);
    await shot(b, 'ux-control-pushed.png');
    cleanEvents(b, mark, '推送按钮');
  });

  await run.test('F-07/F-08 巅峰面板（控制台 scene=peak）：计数「已录入 n / 10 位 · 已揭晓 m / 5 路」；.pk-row 分路图标标签与英雄名、徽标互不重叠；已揭晓 .pk-state.is-on 已揭晓', async () => {
    const mark = b.mark('peak');
    // 在 API 新建房间并开启巅峰对决
    const P = (await createConfiguredRoom(api, { name: '整改验收·巅峰房', teams: true })).code;
    meta.roomPeak = P;
    let r = await api.post('/api/rooms/' + P + '/bp/set-peak', { active: true });
    assert(r.status === 200, 'set-peak -> ' + r.status + ' ' + r.text.slice(0, 200));
    const items = cat.items.map(h => h.id);
    const heroesFor = { top: [items[0], items[1]], jungle: [items[2], items[3]] };
    for (const lane of ['top', 'jungle']) {
      r = await api.post('/api/rooms/' + P + '/peak/entry', { side: 'blue', lane, heroId: heroesFor[lane][0] });
      assert(r.status === 200, 'entry blue ' + lane + ' -> ' + r.status + ' ' + r.text.slice(0, 180));
      r = await api.post('/api/rooms/' + P + '/peak/entry', { side: 'red', lane, heroId: heroesFor[lane][1] });
      assert(r.status === 200, 'entry red ' + lane + ' -> ' + r.status + ' ' + r.text.slice(0, 180));
      r = await api.post('/api/rooms/' + P + '/peak/reveal', { lane });
      assert(r.status === 200, 'reveal ' + lane + ' -> ' + r.status + ' ' + r.text.slice(0, 180));
    }
    r = await api.put('/api/rooms/' + P + '/scene', { current: 'peak' });
    assert(r.status === 200, 'scene peak -> ' + r.status + ' ' + r.text.slice(0, 180));
    await b.navigate(srv.base + '/#/room/' + P + '/control', { waitExpr: '!!document.querySelector(".director[data-scene=peak]") && document.querySelectorAll(".pk-row").length===5', settleMs: 1100, timeoutMs: 22000, label: '巅峰面板加载' });
    const info = await ev(b, '(function(){var head=document.querySelector(".pk-active-head");var rows=[].slice.call(document.querySelectorAll(".pk-row"));function R(el){var r=el.getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height};}function inter(a,b){return Math.max(0,Math.min(a.r,b.r)-Math.max(a.l,b.l))*Math.max(0,Math.min(a.b,b.b)-Math.max(a.t,b.t));}return {headB:head?(head.querySelector("b")||{}).innerText:"",headSpan:head?(head.querySelector("span")||{}).innerText:"",rows:rows.map(function(r){var sides=[].slice.call(r.querySelectorAll(".pk-side"));var state=r.querySelector(".pk-state");var out={cls:r.className,revealed:r.classList.contains("is-revealed"),stateCls:state?state.className:"",stateText:state?state.innerText.trim():"",pending:!!r.querySelector(".pk-pending"),overlaps:[],layout:[]};sides.forEach(function(s){var span=s.querySelector("span"),bb=s.querySelector("b");if(!span||!bb)return;var a=R(span),c=R(bb);var ov=inter(a,c);out.layout.push({span:a,b:c,sameRow:Math.abs(a.t-c.t)<14});if(ov>0.5)out.overlaps.push({spanTxt:span.innerText.trim(),hero:bb.innerText.trim(),ov:Math.round(ov)});if(state){var st=R(state);if(inter(c,st)>0.5||inter(a,st)>0.5)out.overlaps.push({withState:state.innerText.trim(),ov:Math.round(inter(c,st)+inter(a,st))});}});return out;})};})()');
    meta.peakPanel = info;
    assert(/巅峰对决/.test(info.headB), '面板标题: ' + info.headB);
    assert(/已录入\s*4\s*\/\s*10\s*位/.test(info.headSpan), '计数应为 已录入 4 / 10 位: ' + info.headSpan);
    assert(/已揭晓\s*2\s*\/\s*5\s*路/.test(info.headSpan), '计数应为 已揭晓 2 / 5 路: ' + info.headSpan);
    eq(info.rows.length, 5, '5 行分路');
    const rev = info.rows.filter(r => r.revealed);
    eq(rev.length, 2, '已揭晓 2 行');
    for (const rw of rev) {
      assert(rw.stateCls.includes('is-on') && rw.stateText === '已揭晓', '已揭晓行徽标: ' + JSON.stringify(rw));
      assert(rw.overlaps.length === 0, '已揭晓行存在文字/图标/徽标重叠: ' + JSON.stringify(rw.overlaps));
      assert(rw.layout.length === 2 && rw.layout.every(l => l.span.w > 0 && l.b.w > 0), '分路标签与英雄名均有尺寸: ' + JSON.stringify(rw.layout));
    }
    const unrev = info.rows.filter(r => !r.revealed);
    eq(unrev.length, 3, '待揭晓 3 行');
    for (const rw of unrev) {
      assert(rw.stateText === '待揭晓', '未揭晓徽标: ' + rw.stateText);
      assert(rw.overlaps.length === 0, '待揭晓行重叠: ' + JSON.stringify(rw.overlaps));
    }
    await shot(b, 'ux-peak.png');
    cleanEvents(b, mark, '巅峰面板');
  });

  run.group('五、F-12/F-15/F-20/F-22/F-23/F-24 其他页面：采集默认不预选、390 响应式、OpenAPI、设置页可访问名、标题层级、skip-link、图片 alt');
  await run.test('F-12 采集页：缺少采集助手时明确提示并禁用开始按钮，窗口下拉为空值、不请求窗口枚举或启动接口', async () => {
    const mark = b.mark('capture');
    await b.navigate(srv.base + '/#/room/' + A + '/capture', { waitExpr: '!!document.querySelector("#cap-window") && !!document.querySelector("#cap-start") && !!document.querySelector("#cap-helper-missing:not([hidden])")', settleMs: 800, timeoutMs: 22000, label: '采集页加载' });
    await sleep(700);
    const info = await ev(b, '(function(){var s=document.querySelector("#cap-window");var opts=[].slice.call(s.options).map(function(o){return {v:o.value,t:o.textContent.trim()};});var st=document.querySelector("#cap-start");var rs=document.querySelector("#cap-refresh-win");return {value:s.value,selectedIndex:s.selectedIndex,first:opts[0]||null,count:opts.length,hasHelperMissing:!!document.querySelector("#cap-helper-missing:not([hidden])"),missingText:(document.querySelector("#cap-helper-missing")||{}).innerText||"",hint:(document.querySelector("#cap-hint")||{}).innerText||"",startDisabled:!!st.disabled,refreshDisabled:!!rs.disabled,state:(document.querySelector("#cap-pill-text")||{}).innerText||""};})()');
    meta.capture = info;
    eq(info.value, '', '采集窗口下拉默认值应为空（不预选第一个窗口）');
    eq(info.selectedIndex, 0, '默认选中占位项 index 0');
    assert(info.first && /未配置采集扩展|无可捕获窗口/.test(info.first.t), '缺助手时首项应为无可捕获窗口的占位提示: ' + JSON.stringify(info.first));
    eq(info.hasHelperMissing, true, '应显示 helper-missing 提示');
    assert(/501 CAPTURE_UNAVAILABLE/.test(info.missingText), '提示应指明采集扩展未配置: ' + info.missingText);
    assert(/未内置本地窗口采集器/.test(info.hint), '画面提示应说明采集器未内置: ' + info.hint);
    eq(info.startDisabled, true, '缺助手时开始按钮应禁用');
    // 渲染阶段就应先读状态再决定，不能请求必然 500 的窗口枚举接口
    eq(b.requestLog.filter(x => /\/api\/capture\/(windows|start)$/.test(x.url)).length, 0, '缺助手时不应请求窗口枚举或启动接口');
    await b.click('#cap-start', { waitMs: 300 });
    await sleep(300);
    eq(b.requestLog.filter(x => /\/api\/capture\/(windows|start)$/.test(x.url)).length, 0, '点击已禁用的开始按钮不应发起启动请求');
    const st = (await api.get('/api/capture/state')).json;
    eq(st.running, false, '采集未启动');
    eq(st.available, false, '开源版未配置采集扩展');
    const probe = await api.get('/api/capture/windows');
    eq(probe.status, 501, '直接调用窗口枚举接口返回 501 CAPTURE_UNAVAILABLE');
    assert(probe.json && probe.json.error && probe.json.error.code === 'CAPTURE_UNAVAILABLE', '直接调用窗口枚举接口应返回 CAPTURE_UNAVAILABLE: ' + JSON.stringify(probe.json).slice(0, 300));
    await shot(b, 'ux-capture.png');
    cleanEvents(b, mark, '采集页缺助手降级');
  });

  await run.test('F-22/F-23 设置页：所有可见输入/选择控件均有可访问名（aria-label / aria-labelledby / label[for] / 包裹 label / title）；页面唯一 h1、无标题跳级、skip-link 可聚焦可见、main#page tabindex=-1', async () => {
    const mark = b.mark('settings');
    await b.navigate(srv.base + '/#/room/' + A + '/settings', { waitExpr: '!!document.querySelector("#page h1") && !!document.querySelector("#page input, #page select")', settleMs: 900, timeoutMs: 20000, label: '设置页加载' });
    const a11y = await ev(b, '(function(){' + A11Y_NAME_FN + 'var els=[].slice.call(document.querySelectorAll("#page input:not([type=hidden]), #page select, #page textarea"));var missing=[];var disabled=0;els.forEach(function(el){if(el.disabled)disabled++;var n=accName(el);if(!n)missing.push((el.tagName.toLowerCase())+"#"+(el.id||"")+"[name="+(el.getAttribute("name")||"")+"]");});var skip=document.querySelector(".skip-link");var main=document.querySelector("main#page");skip&&skip.focus();var sr=skip?skip.getBoundingClientRect():null;return {total:els.length,disabled:disabled,missing:missing,skip:skip?{text:skip.innerText.trim(),href:skip.getAttribute("href"),top:sr.top,h:sr.height,focused:document.activeElement===skip}:null,main:main?{tag:main.tagName,tabindex:main.getAttribute("tabindex")}:null};})()');
    meta.settingsA11y = a11y;
    assert(a11y.total >= 6, '设置页控件数量: ' + a11y.total);
    deepEq(a11y.missing, [], '设置页存在无可访问名的控件: ' + JSON.stringify(a11y.missing));
    assert(a11y.skip && a11y.skip.focused && a11y.skip.top >= 0 && a11y.skip.h >= 10, 'skip-link 聚焦后应可见: ' + JSON.stringify(a11y.skip));
    eq(a11y.skip.href, '#page', 'skip-link href'); assert(/跳到主内容/.test(a11y.skip.text), 'skip-link 文案: ' + a11y.skip.text);
    assert(a11y.main && a11y.main.tag === 'MAIN' && a11y.main.tabindex === '-1', 'main#page tabindex=-1: ' + JSON.stringify(a11y.main));
    const heads = await ev(b, HEADING_JS);
    meta.settingsHeadings = heads;
    eq(heads.h1, 1, '设置页唯一 h1: ' + JSON.stringify(heads.levels)); deepEq(heads.jumps, [], '设置页标题不应跳级: ' + JSON.stringify(heads.levels));
    await shot(b, 'ux-settings.png');
    cleanEvents(b, mark, '设置页可访问性');
  });

  await run.test('F-24 图片 alt：首页/记录页/控制台/BP 操作台/设置页 #page 内所有 img 均有 alt 属性且可点击瓦片有名称；F-23 每个页面标题层级正常', async () => {
    const pages = [
      ['home', srv.base + '/#/', '!!document.querySelector("#rooms-grid .room-card")'],
      ['records', srv.base + '/#/room/' + A + '/records', '!!document.querySelector(".roster-row")'],
      ['control', srv.base + '/#/room/' + A + '/control', '!!document.querySelector(".director .stg-deck")'],
      ['bp', srv.base + '/#/room/' + A + '/bp', 'document.querySelectorAll("#bp-hero-grid .hero-tile").length===136'],
      ['settings', srv.base + '/#/room/' + A + '/settings', '!!document.querySelector("#page h1")']
    ];
    const report = {};
    for (const [name, url, wait] of pages) {
      await b.navigate(url, { waitExpr: wait, settleMs: 600, timeoutMs: 22000, label: '页面 ' + name });
      await sleep(300);
      const r = await ev(b, '(function(){var imgs=[].slice.call(document.querySelectorAll("#page img"));var noAlt=imgs.filter(function(i){return !i.hasAttribute("alt");});var headings=(function(){var hs=[].slice.call(document.querySelectorAll("#page h1,#page h2,#page h3,#page h4,#page h5,#page h6"));return hs.map(function(h){return Number(h.tagName.slice(1));});})();var jumps=[];for(var i=0;i<headings.length;i++){if(i===0&&headings[i]!==1)jumps.push("first="+headings[i]);if(i>0&&headings[i]-headings[i-1]>1)jumps.push(headings[i-1]+"->"+headings[i]);}var btns=[].slice.call(document.querySelectorAll("#page button")).filter(function(x){return !!x.querySelector("img");});var unlabeled=btns.filter(function(x){return !((x.getAttribute("aria-label")||"").trim()||(x.innerText||"").trim()||(x.getAttribute("title")||"").trim());});return {imgs:imgs.length,noAlt:noAlt.slice(0,5).map(function(i){return i.getAttribute("src").slice(0,60);}),headings:headings,jumps:jumps,h1:headings.filter(function(n){return n===1;}).length,imgBtns:btns.length,unlabeled:unlabeled.length};})()');
      report[name] = r;
      deepEq(r.noAlt, [], name + ' 有 img 缺 alt 属性: ' + JSON.stringify(r.noAlt));
      assert(r.h1 === 1, name + ' 应恰有 1 个 h1: ' + JSON.stringify(r.headings));
      deepEq(r.jumps, [], name + ' 标题跳级: ' + JSON.stringify(r.headings));
      eq(r.unlabeled, 0, name + ' 带图按钮缺少可访问名');
    }
    meta.a11yPages = report;
  });

  await run.test('F-20 OpenAPI 页：.oa-code 代码块可横向滚动，页面本身不被撑破；唯一 h1', async () => {
    const mark = b.mark('openapi');
    await b.navigate(srv.base + '/#/openapi', { waitExpr: '!!document.querySelector(".oa-code") && !!document.querySelector("#page h1")', settleMs: 900, timeoutMs: 22000, label: 'OpenAPI 页加载' });
    const info = await ev(b, '(function(){var codes=[].slice.call(document.querySelectorAll(".oa-code"));return {n:codes.length,overflow:codes.map(function(c){return getComputedStyle(c).overflowX;}),scrollable:codes.filter(function(c){return c.scrollWidth>=c.clientWidth;}).length,docOverflow:document.documentElement.scrollWidth-innerWidth,h1:document.querySelectorAll("#page h1").length};})()');
    meta.openapi = info;
    assert(info.n >= 1, 'OpenAPI 代码块存在');
    assert(info.overflow.every(x => x === 'auto' || x === 'scroll'), '.oa-code overflow-x: ' + JSON.stringify(info.overflow));
    assert(info.docOverflow <= 2, 'OpenAPI 页面横向溢出: ' + info.docOverflow + 'px');
    eq(info.h1, 1, 'OpenAPI 唯一 h1');
    await shot(b, 'ux-openapi.png');
    cleanEvents(b, mark, 'OpenAPI');
  });

  await run.test('F-15 390×844 移动视口：首页无横向溢出（scrollWidth ≤ innerWidth+1），房间网格单列，h1 可见', async () => {
    const mark = b.mark('home-390');
    await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    try {
      await b.navigate(srv.base + '/#/', { waitExpr: '!!document.querySelector("#rooms-grid .room-card")', settleMs: 900, timeoutMs: 20000, label: '390 首页加载' });
      const info = await ev(b, '(function(){var grid=document.querySelector("#rooms-grid");var gs=grid?getComputedStyle(grid):null;var cards=[].slice.call(document.querySelectorAll("#rooms-grid .room-card"));var cr=cards.map(function(c){var r=c.getBoundingClientRect();return {l:Math.round(r.left),r:Math.round(r.right),w:Math.round(r.width)};});return {innerW:innerWidth,docScroll:document.documentElement.scrollWidth,bodyScroll:document.body.scrollWidth,cols:gs?gs.gridTemplateColumns.split(" ").filter(Boolean).length:null,gap:gs?gs.columnGap:null,cards:cr,h1:(document.querySelector("#page h1")||{}).innerText||""};})()');
      meta.home390 = info;
      assert(info.docScroll <= info.innerW + 1, '390 视口首页横向溢出 ' + (info.docScroll - info.innerW) + 'px: ' + JSON.stringify(info));
      assert(info.bodyScroll <= info.innerW + 1, 'body 横向溢出: ' + (info.bodyScroll - info.innerW) + 'px');
      eq(info.cols, 1, '390 视口房间网格应为单列: ' + JSON.stringify(info.cols));
      for (const c of info.cards) assert(c.l >= -1 && c.r <= info.innerW + 1, '房间卡片超出视口: ' + JSON.stringify(c));
      await shot(b, 'ux-home-390.png', { full: true });
    } finally {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    }
    cleanEvents(b, mark, '390 首页');
  });
}

try {
  await main();
} catch (e) {
  fatal = String(e && e.stack || e);
  console.error('[ux-fixes] FATAL', fatal);
} finally {
  try { if (browser) await browser.close(); } catch (e) {}
  try { if (srv) await srv.cleanup(); } catch (e) {}
}
const out = run.save('ux-fixes.json', { fatal, meta, shots });
console.log('[ux-fixes] ' + out.passed + '/' + out.total + ' PASS' + (out.failed ? ' · ' + out.failed + ' FAIL' : '') + (fatal ? ' · FATAL' : ''));
process.exit(fatal || out.failed > 0 ? 1 : 0);
