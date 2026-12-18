// Arena Studio UI E2E（PRO 开放接口 v1 管理页）：真实无头 Edge（CDP）验证
// 1) 侧栏入口/空态/接入指引/无横向溢出
// 2) 创建 API Key：只显示一次、列表遮罩、真实 Bearer 调用、最近使用时间刷新
// 3) Webhook：表单校验、预设事件 chip、secret 脱敏、测试推送、X-Arena-Signature HMAC 验签、投递记录
// 4) 编辑 Webhook：留空 secret 保持不变、停用/启用
// 5) 响应式窄屏、离开路由停轮询、重进恢复轮询与数据
// 6) 删除确认：取消不删、确认删除、旧 Key 立即 401、历史投递保留
// 7) AUTH_ENABLED=1 + OPENAPI_ADMIN_TOKEN：鉴权门、错误令牌、正确令牌、刷新保持会话
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  TestRun, startServer, makeApi, eq, assert, sleep, waitFor,
  SCREENSHOTS_DIR, RESULTS_DIR, ensureDir,
} from './lib/harness.mjs';
import { CdpBrowser, EDGE } from './lib/cdp.mjs';

const run = new TestRun('Arena Studio UI E2E · PRO 开放接口管理页（headless Edge CDP）');
const shots = [];
const meta = {};
let srv = null, authSrv = null, api = null, browser = null, fatal = null;
let receiver = null;
const received = [];
const AUTH_TOKEN = 'ui-admin-token-9427';

async function shot(b, name, expectW = 1920, expectH = 1080) {
  ensureDir(SCREENSHOTS_DIR);
  const file = path.join(SCREENSHOTS_DIR, name);
  await sleep(180);
  const m = await b.shot(file);
  shots.push({ name, path: 'tests/screenshots/' + name, width: m.width, height: m.height, bytes: m.bytes, step: b.step });
  eq(m.width, expectW, name + ' 宽'); eq(m.height, expectH, name + ' 高');
  return m;
}

function cleanEvents(b, mark, label, allowHttp = null) {
  const d = b.since(mark);
  const httpErrors = allowHttp ? d.httpErrors.filter((e) => !allowHttp(e)) : d.httpErrors;
  // 浏览器会把预期内的 401 响应同时记成一条 "Failed to load resource" 控制台错误；
  // 仅当该 401 已被 allowHttp 明确放行且 URL 一致时才同时忽略这条伴随日志，其余日志仍然严格失败。
  const logErrors = !allowHttp ? d.logErrors : d.logErrors.filter((e) => !(e && e.url && /status of 401|401 \(Unauthorized\)/i.test(String(e.text || '')) && allowHttp({ status: 401, url: e.url, logError: true })));
  const unexpected = { exceptions: d.exceptions, consoleErrors: d.consoleErrors, failedRequests: d.failedRequests, httpErrors, logErrors };
  const n = unexpected.exceptions.length + unexpected.consoleErrors.length + unexpected.failedRequests.length + unexpected.httpErrors.length + unexpected.logErrors.length;
  if (n > 0) throw new Error(label + ' 捕获页面错误 ' + n + ' 条: ' + JSON.stringify(unexpected).slice(0, 1800));
  return d;
}

async function jget(b, expr) { return JSON.parse(await b.evaluate('JSON.stringify(' + expr + ')') || 'null'); }
function txt(b, sel) { return b.evaluate('(function(){var el=document.querySelector(' + JSON.stringify(sel) + '); return el ? el.innerText : "";})()'); }

async function startReceiver() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        received.push({ method: req.method, url: req.url, headers: req.headers, raw, at: Date.now() });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, port, url: 'http://127.0.0.1:' + port + '/hook', close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

async function main() {
  ensureDir(SCREENSHOTS_DIR); ensureDir(RESULTS_DIR);
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found: ' + EDGE);
  srv = await startServer({ tag: 'openapi-ui' });
  api = makeApi(srv.base);
  receiver = await startReceiver();
  const hookUrl = receiver.url;
  const hookSecret = 'ui-' + 'secret-123456';
  meta.hookUrl = hookUrl;

  browser = new CdpBrowser();
  await browser.launch();
  const b = browser;

  // ---------------------------------------------------------------- 一
  run.group('一、入口与空态');
  await run.test('侧栏入口直达 #/openapi：标题/PRO 徽标、4 项统计全 0、空态、接入指引、侧栏高亮、无横向溢出', async () => {
    const mark = b.mark('openapi-empty');
    await b.navigate(srv.base + '/#/openapi', { waitExpr: '!!document.querySelector(".oa-page .oa-stats") && !!document.querySelector("#oa-keys-card") && !!document.querySelector("#oa-hooks-card") && !!document.querySelector("#oa-deliveries-card")', settleMs: 450, timeoutMs: 20000, label: '开放接口管理页加载' });
    const info = await jget(b, '(function(){var stats=Array.from(document.querySelectorAll(".oa-stats .oa-stat")).map(function(x){return {b:(x.querySelector("b")||{}).innerText||"", s:(x.querySelector("small")||{}).innerText||""};}); var page=document.querySelector(".oa-page").getBoundingClientRect(); var head=document.querySelector(".oa-head h1"); var guide=document.querySelector(".oa-guide"); return {hash:location.hash,title:document.title,h1:head.innerText,tag:(head.querySelector(".tag-accent")||{}).innerText||"",stats:stats,keysEmpty:(document.querySelector("#oa-keys-card .empty")||{}).innerText||"",hooksEmpty:(document.querySelector("#oa-hooks-card .empty")||{}).innerText||"",delsEmpty:(document.querySelector("#oa-deliveries-card tbody .empty")||{}).innerText||"",steps:document.querySelectorAll(".oa-guide .oa-step").length,evCount:document.querySelectorAll(".oa-events-all .oa-ev").length,guidesText:guide?guide.innerText:"",activeNav:Array.from(document.querySelectorAll(".nav-item.active")).map(function(x){return x.getAttribute("data-nav")||x.getAttribute("aria-label")||"";}),openapiNav:Array.from(document.querySelectorAll("[data-nav=openapi]")).map(function(x){return {text:x.innerText,active:x.classList.contains("active")};}),pageW:page.width,pageH:page.height,sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,gridCols:document.querySelector(".oa-grid").getBoundingClientRect().width};})()');
    meta.empty = { title: info.title, stats: info.stats, steps: info.steps, evCount: info.evCount, overflow: info.sw - info.cw };
    eq(info.hash, '#/openapi', 'hash');
    assert(info.h1.includes('开放接口'), 'H1: ' + info.h1);
    assert(info.tag.includes('PRO') && info.tag.includes('OpenAPI v1'), 'PRO 徽标: ' + info.tag);
    assert(info.title.includes('开放接口'), 'document.title: ' + info.title);
    eq(info.stats.length, 4, '统计卡数量');
    eq(info.stats.map((x) => x.b).slice(0, 3).join(','), '0,0,0', '初始计数全 0');
    assert(Number(info.stats[3].b) > 50, '开放端点数: ' + info.stats[3].b);
    assert(info.stats[3].s.includes('开放端点'), '第 4 卡标签: ' + info.stats[3].s);
    assert(info.keysEmpty.includes('还没有 API Key') && info.keysEmpty.includes('只显示一次'), 'Key 空态: ' + info.keysEmpty);
    assert(info.hooksEmpty.includes('还没有 Webhook'), 'Webhook 空态: ' + info.hooksEmpty);
    assert(info.delsEmpty.includes('暂无投递记录'), '投递空态: ' + info.delsEmpty);
    eq(info.steps, 4, '接入指引步数');
    assert(info.guidesText.includes('Authorization: Bearer') && info.guidesText.includes('X-Arena-Signature') && info.guidesText.includes('/open/v1/ws'), '接入指引要点缺失');
    assert(info.evCount >= 10, '可订阅事件标签数: ' + info.evCount);
    eq(info.activeNav.join(','), 'openapi', '侧栏仅开放接口高亮');
    assert(info.openapiNav.length >= 1 && info.openapiNav[0].text.includes('开放接口') && info.openapiNav[0].text.includes('PRO'), '侧栏入口: ' + JSON.stringify(info.openapiNav));
    assert(info.pageW > 1200 && info.pageH > 600, '页面尺寸异常: ' + info.pageW + 'x' + info.pageH);
    assert(info.sw <= info.cw + 1, '1920 横向溢出 ' + (info.sw - info.cw) + 'px');
    await shot(b, 'openapi-empty.png');
    cleanEvents(b, mark, '开放接口空态');
  });

  // ---------------------------------------------------------------- 二
  run.group('二、API Key');
  let rawKey = '', keyId = '';
  await run.test('创建 Key：确认弹窗 → 一次性揭示完整密钥（含提示）→ 关闭后列表仅显脱敏前缀；真实 Bearer 调用成功并刷新最近使用时间', async () => {
    const mark = b.mark('key-create');
    await b.click('#oa-new-key', { waitMs: 160 });
    await b.waitFor('!!document.querySelector("#oa-key-name")', 4000, '创建 Key 弹窗');
    await b.fill('#oa-key-name', '大屏数据同步');
    await b.click('.modal [data-act="create"]');
    await b.waitFor('!!document.querySelector("#oa-key-value") && document.querySelector(".modal-head h3").innerText.indexOf("创建成功")>=0', 6000, 'Key 揭示弹窗');
    rawKey = String(await txt(b, '#oa-key-value')).trim();
    const reveal = await jget(b, '(function(){var m=document.querySelector(".modal"); return {title:m.querySelector(".modal-head h3").innerText,warn:m.querySelector(".oa-warn").innerText,label:m.querySelector("label").innerText,msg:m.querySelector(".tiny.muted").innerText,btnCopy:!!m.querySelector("[data-act=copy]"),btnDone:!!m.querySelector("[data-act=done]")};})()');
    assert(/^arena_live_[A-Za-z0-9_-]{16,}$/.test(rawKey), '完整密钥格式: ' + rawKey.slice(0, 20) + '…');
    assert(reveal.warn.includes('只显示这一次') && reveal.warn.includes('SHA-256'), '一次性警告: ' + reveal.warn);
    assert(reveal.label.includes('大屏数据同步'), '揭示标签含名称: ' + reveal.label);
    assert(reveal.btnCopy && reveal.btnDone, '揭示弹窗应有复制与关闭按钮');
    assert(reveal.msg.includes(rawKey.slice(0, 13)) && !reveal.msg.includes(rawKey), '使用方式只显示前缀: ' + reveal.msg);
    await shot(b, 'openapi-key-reveal.png');
    await b.click('.modal [data-act="done"]');
    await b.waitFor('!document.querySelector("#oa-key-value") && !!document.querySelector("#oa-keys-card .oa-row")', 6000, '关闭揭示弹窗并刷新 Key 列表');
    const row = await txt(b, '#oa-keys-card .oa-row');
    assert(row.includes('大屏数据同步'), 'Key 列表行缺名称: ' + row);
    assert(!row.includes(rawKey), 'Key 列表不应显示完整密钥');
    assert(row.includes('…') && row.includes('尚未使用'), 'Key 列表应显示遮罩前缀与尚未使用: ' + row);
    // 完整密钥不再出现在 DOM 任何位置
    const leakage = await b.evaluate('document.body.innerText.indexOf(' + JSON.stringify(rawKey) + ')>=0');
    eq(leakage, false, '关闭弹窗后页面任何文本不应包含完整密钥');
    // 服务端 API 校验
    const kl = await api.get('/api/openapi/keys');
    eq(kl.status, 200, 'GET keys');
    eq(kl.json.total, 1, 'Key 总数');
    const k = kl.json.items[0];
    keyId = k.id;
    meta.keyId = keyId; meta.keyPrefix = k.prefix;
    eq(k.name, '大屏数据同步', 'Key 名称');
    assert(!JSON.stringify(kl.json).includes(rawKey), '管理接口不应回传完整密钥');
    assert(typeof k.hash === 'undefined' && typeof k.key === 'undefined', '管理接口不应暴露 hash/明文');
    const openr = await api.get('/open/v1/rooms', { headers: { Authorization: 'Bearer ' + rawKey } });
    eq(openr.status, 200, '用新 Key 调用 /open/v1/rooms: ' + openr.text.slice(0, 160));
    const kl2 = await api.get('/api/openapi/keys');
    assert(kl2.json.items[0].lastUsedAt > 0, '真实调用后应记录 lastUsedAt');
    // 再次打开创建弹窗再取消：不应产生第二个 Key
    await b.click('#oa-new-key', { waitMs: 120 });
    await b.waitFor('!!document.querySelector("#oa-key-name")', 3000, '再次打开创建弹窗');
    await b.click('.modal [data-act="cancel"]');
    await b.waitFor('!document.querySelector("#oa-key-name")', 3000, '取消创建关闭弹窗');
    eq((await api.get('/api/openapi/keys')).json.total, 1, '取消创建不新增 Key');
    // 点刷新，最近使用时间应从「尚未使用」更新
    await b.click('#oa-refresh');
    await b.waitFor('!document.querySelector("#oa-keys-card .oa-row").innerText.includes("尚未使用")', 6000, '刷新后显示最近使用时间');
    const row2 = await txt(b, '#oa-keys-card .oa-row');
    assert(row2.includes('大屏数据同步') && !row2.includes(rawKey) && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(row2), '刷新后 Key 行异常: ' + row2);
    cleanEvents(b, mark, '创建 API Key');
  });

  // ---------------------------------------------------------------- 三
  run.group('三、Webhook 创建与测试推送');
  let hookId = '';
  await run.test('表单校验（空事件报错）→ 预设 chip 把 * 替换为 bp.* 并追加 scene.change → secret 脱敏显示 → 服务端落库', async () => {
    const mark = b.mark('hook-create');
    await b.click('#oa-new-hook', { waitMs: 160 });
    await b.waitFor('!!document.querySelector("#oa-wh-url")', 4000, '添加 Webhook 弹窗');
    const init = await jget(b, '(function(){return {title:document.querySelector(".modal-head h3").innerText,events:document.querySelector("#oa-wh-events").value,enabled:document.querySelector("#oa-wh-enabled").checked,secretType:document.querySelector("#oa-wh-secret").type,presets:Array.from(document.querySelectorAll("#oa-wh-picks [data-oa-preset]")).map(function(x){return x.getAttribute("data-oa-preset");})};})()');
    eq(init.title, '添加 Webhook', '弹窗标题');
    eq(init.events, '*', '默认订阅 *');
    eq(init.enabled, true, '默认启用');
    eq(init.secretType, 'password', 'secret 输入框应为 password');
    assert(init.presets.includes('bp.*') && init.presets.includes('scene.change') && init.presets.includes('*'), '事件预设 chip: ' + init.presets.join(','));
    await b.fill('#oa-wh-url', hookUrl);
    await b.fill('#oa-wh-desc', '大屏联动');
    await b.fill('#oa-wh-secret', hookSecret);
    // 空事件校验
    await b.fill('#oa-wh-events', '');
    await b.click('.modal [data-act="save"]', { waitMs: 220 });
    const vmsg = await txt(b, '#oa-wh-msg');
    assert(vmsg.includes('请至少填写一个订阅事件'), '空事件校验提示: ' + vmsg);
    eq((await api.get('/api/openapi/webhooks')).json.total, 0, '校验失败不落库');
    // 预设 chip：* 被 bp.* 替换，再追加 scene.change
    await b.click('#oa-wh-picks [data-oa-preset="bp.*"]', { waitMs: 100 });
    await b.waitFor('document.querySelector("#oa-wh-events").value === "bp.*"', 3000, '预设替换 * 为 bp.*');
    await b.click('#oa-wh-picks [data-oa-preset="scene.change"]', { waitMs: 100 });
    await b.waitFor('document.querySelector("#oa-wh-events").value === "bp.*, scene.change"', 3000, '追加 scene.change');
    await b.click('#oa-wh-picks [data-oa-preset="bp.*"]', { waitMs: 100 });
    eq(await b.evaluate('document.querySelector("#oa-wh-events").value'), 'bp.*, scene.change', '重复点击预设不重复追加');
    await b.click('.modal [data-act="save"]');
    await b.waitFor('!document.querySelector("#oa-wh-url") && !!document.querySelector("#oa-hooks-card .oa-hook-row")', 6000, '保存后关闭并刷新列表');
    const row = await jget(b, '(function(){var r=document.querySelector("#oa-hooks-card .oa-hook-row"); return {text:r.innerText,evs:Array.from(r.querySelectorAll(".oa-ev")).map(function(x){return x.innerText;}),tag:(r.querySelector(".tag")||{}).innerText||"",secretCode:(r.querySelector(".oa-row-meta code")||{}).innerText||"",url:(r.querySelector(".oa-url")||{}).getAttribute("title")||""};})()');
    assert(row.url === hookUrl && row.text.includes('大屏联动'), 'Webhook 列表行: ' + row.text);
    eq(row.tag, '启用中', '启用状态标签');
    eq(row.evs.join(','), 'bp.*,scene.change', '列表事件标签');
    eq(row.secretCode, 'ui-secret••••', '列表只显示 secret 前 9 位+掩码');
    assert(!row.text.includes(hookSecret), '列表不得显示完整 secret');
    eq(await b.evaluate('document.body.innerText.indexOf(' + JSON.stringify(hookSecret) + ')>=0'), false, '页面不得泄漏完整 secret');
    const wl = await api.get('/api/openapi/webhooks');
    eq(wl.status, 200, 'GET webhooks');
    eq(wl.json.total, 1, 'Webhook 总数');
    const w = wl.json.items[0];
    hookId = w.id; meta.hookId = hookId;
    eq(w.url, hookUrl, 'Webhook URL 落库');
    eq(w.description, '大屏联动', 'Webhook 描述落库');
    eq(w.events.join(','), 'bp.*,scene.change', 'Webhook 事件落库');
    eq(w.enabled, true, 'Webhook enabled 落库');
    eq(w.secret, hookSecret, 'Webhook secret 落库');
    assert(/^whk_/.test(hookId), 'Webhook id 格式: ' + hookId);
    await shot(b, 'openapi-webhook-created.png');
    cleanEvents(b, mark, '创建 Webhook');
  });

  await run.test('点击「测试」：真实 POST 到本机接收器，X-Arena-* 头齐全、HMAC-SHA256 验签通过，投递记录显示成功/1 次/HTTP 200', async () => {
    const mark = b.mark('hook-test');
    const before = received.length;
    await b.click('[data-oa-test="' + hookId + '"]');
    await waitFor(async () => received.length > before, 8000, 80, '接收器收到测试推送');
    await b.waitFor('!!document.querySelector("#oa-deliveries-card tbody tr .tag-green")', 8000, '投递记录出现成功行');
    const r = received[received.length - 1];
    const h = r.headers;
    meta.received = { method: r.method, url: r.url, event: h['x-arena-event'], eventType: h['x-arena-event-type'], ua: h['user-agent'], ct: h['content-type'], delivery: h['x-arena-delivery'], sigPrefix: (h['x-arena-signature'] || '').slice(0, 20) };
    eq(r.method, 'POST', '投递方法');
    eq(r.url, '/hook', '投递路径');
    assert(String(h['content-type'] || '').includes('application/json'), 'Content-Type: ' + h['content-type']);
    eq(h['user-agent'], 'Arena-Studio-OpenAPI/v1', 'User-Agent');
    eq(h['x-arena-event'], 'webhook.test', 'X-Arena-Event');
    eq(h['x-arena-event-type'], 'webhook.test', 'X-Arena-Event-Type');
    assert(/^evt_/.test(h['x-arena-delivery'] || ''), 'X-Arena-Delivery: ' + h['x-arena-delivery']);
    const expected = 'sha256=' + crypto.createHmac('sha256', hookSecret).update(r.raw).digest('hex');
    eq(h['x-arena-signature'], expected, 'X-Arena-Signature HMAC-SHA256(raw body, secret)');
    const payload = JSON.parse(r.raw);
    eq(payload.event, 'webhook.test', 'payload.event');
    eq(payload.eventType, 'webhook.test', 'payload.eventType');
    eq(payload.id, h['x-arena-delivery'], 'payload.id 与 X-Arena-Delivery 一致');
    assert(payload.data && payload.data.message && payload.data.message.includes('Webhook 测试事件'), 'payload.data.message: ' + JSON.stringify(payload.data));
    eq(payload.data.webhookId, hookId, 'payload.data.webhookId');
    const row = await jget(b, '(function(){var tr=document.querySelector("#oa-deliveries-card tbody tr"); return {text:tr.innerText,tag:(tr.querySelector(".tag")||{}).innerText||"",tagClass:(tr.querySelector(".tag")||{}).className||""};})()');
    assert(row.text.includes(hookUrl) && row.text.includes('webhook.test') && row.text.includes('成功') && row.text.includes('1 次') && row.text.includes('HTTP 200'), '投递行内容: ' + row.text);
    eq(row.tag, '成功', '投递状态标签');
    assert(row.tagClass.includes('tag-green'), '成功标签样式: ' + row.tagClass);
    // 服务端投递记录一致
    const dls = await api.get('/api/openapi/deliveries?limit=10');
    eq(dls.status, 200, 'GET deliveries');
    eq(dls.json.total, 1, '投递记录总数');
    const d = dls.json.items[0];
    eq(d.status, 'success', '投递状态落库');
    eq(d.statusCode, 200, '投递状态码');
    eq(d.attempts, 1, '投递尝试次数');
    eq(d.webhookId, hookId, '投递 webhookId');
    await shot(b, 'openapi-delivery-success.png');
    cleanEvents(b, mark, 'Webhook 测试推送');
  });

  // ---------------------------------------------------------------- 四
  run.group('四、编辑 Webhook 与响应式');
  await run.test('编辑回显 → 改描述/取消勾选启用、留空 secret 保存 → 已停用且 secret 不变 → 重新启用', async () => {
    const mark = b.mark('hook-edit');
    await b.click('[data-oa-edit="' + hookId + '"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector("#oa-wh-url")', 4000, '编辑 Webhook 弹窗');
    const pre = await jget(b, '(function(){return {title:document.querySelector(".modal-head h3").innerText,url:document.querySelector("#oa-wh-url").value,desc:document.querySelector("#oa-wh-desc").value,events:document.querySelector("#oa-wh-events").value,secret:document.querySelector("#oa-wh-secret").value,enabled:document.querySelector("#oa-wh-enabled").checked};})()');
    eq(pre.title, '编辑 Webhook', '编辑弹窗标题');
    eq(pre.url, hookUrl, '回显 URL');
    eq(pre.desc, '大屏联动', '回显描述');
    eq(pre.events, 'bp.*, scene.change', '回显事件');
    eq(pre.secret, '', '编辑时 secret 输入框不回显明文');
    eq(pre.enabled, true, '回显启用状态');
    // 停用 + 改描述，secret 留空
    await b.fill('#oa-wh-desc', '大屏联动（已更新）');
    await b.fill('#oa-wh-enabled', false);
    eq(await b.evaluate('document.querySelector("#oa-wh-enabled").checked'), false, '取消勾选后 checked=false');
    await b.click('.modal [data-act="save"]');
    await b.waitFor('!document.querySelector("#oa-wh-url") && !!document.querySelector("#oa-hooks-card .oa-hook-row") && document.querySelector("#oa-hooks-card .oa-hook-row").innerText.includes("已停用")', 6000, '停用保存并刷新');
    const row1 = await txt(b, '#oa-hooks-card .oa-hook-row');
    assert(row1.includes('大屏联动（已更新）') && row1.includes('已停用'), '停用后列表行: ' + row1);
    assert(row1.includes('ui-secret••••') && !row1.includes(hookSecret), '编辑后 secret 仍脱敏');
    let w = (await api.get('/api/openapi/webhooks')).json.items[0];
    eq(w.enabled, false, 'API enabled=false 落库');
    eq(w.description, '大屏联动（已更新）', 'API 描述更新');
    eq(w.secret, hookSecret, '留空 secret 保持不变');
    eq(w.events.join(','), 'bp.*,scene.change', '事件不变');
    await shot(b, 'openapi-webhook-disabled.png');
    // 重新启用
    await b.click('[data-oa-edit="' + hookId + '"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector("#oa-wh-url")', 4000, '再次打开编辑');
    const pre2 = await jget(b, '(function(){return {desc:document.querySelector("#oa-wh-desc").value,enabled:document.querySelector("#oa-wh-enabled").checked,secret:document.querySelector("#oa-wh-secret").value};})()');
    eq(pre2.enabled, false, '回显已停用');
    eq(pre2.desc, '大屏联动（已更新）', '回显更新后的描述');
    eq(pre2.secret, '', 'secret 仍为空');
    await b.fill('#oa-wh-enabled', true);
    await b.click('.modal [data-act="save"]');
    await b.waitFor('!document.querySelector("#oa-wh-url") && document.querySelector("#oa-hooks-card .oa-hook-row").innerText.includes("启用中")', 6000, '重新启用');
    w = (await api.get('/api/openapi/webhooks')).json.items[0];
    eq(w.enabled, true, '重新启用落库');
    eq(w.secret, hookSecret, '启用再次保存后 secret 仍不变');
    // 若 secret 被清空，HMAC 会改变；再测一次仍用原 secret 验签成功（同时验证停用/启用没有破坏投递）
    const before2 = received.length;
    await b.click('[data-oa-test="' + hookId + '"]');
    await waitFor(async () => received.length > before2, 8000, 80, '重新启用后再次测试推送');
    const r2 = received[received.length - 1];
    const exp2 = 'sha256=' + crypto.createHmac('sha256', hookSecret).update(r2.raw).digest('hex');
    eq(r2.headers['x-arena-signature'], exp2, '重新启用后仍用原 secret 签名');
    await b.waitFor('document.querySelectorAll("#oa-deliveries-card tbody tr .tag-green").length >= 2', 8000, '投递记录累计两条成功');
    await shot(b, 'openapi-webhook-edited.png');
    cleanEvents(b, mark, '编辑 Webhook');
  });

  await run.test('较窄桌面视口 1024×768：触发管理页响应式断点，不产生页面级横向溢出，投递表在自身容器内滚动，关键按钮可见可点', async () => {
    const mark = b.mark('openapi-narrow');
    // Arena Studio 控制台外壳固定左侧栏（--sidebar-w:216px），桌面端为设计基线；这里验证受支持的较窄桌面视口。
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    try {
      await sleep(420);
      const info = await jget(b, '(function(){var wrap=document.querySelector(".oa-table-wrap"); var de=document.documentElement; var page=document.querySelector(".oa-page"); var pr=page.getBoundingClientRect(); var btns=Array.from(document.querySelectorAll("#oa-new-key,#oa-new-hook,[data-oa-edit],[data-oa-test],[data-oa-delkey],[data-oa-delhook]")).map(function(x){var r=x.getBoundingClientRect(); return {w:r.width,left:r.left,right:r.right,visible:r.width>0&&r.height>0};}); var cards=Array.from(document.querySelectorAll(".oa-page > .card, .oa-grid .card")).map(function(x){var r=x.getBoundingClientRect(); return {w:r.width,left:r.left,right:r.right};}); return {iw:window.innerWidth,ih:window.innerHeight,sw:de.scrollWidth,cw:de.clientWidth,pageLeft:pr.left,pageRight:pr.right,pageW:pr.width,tableClient:wrap.clientWidth,tableScroll:wrap.scrollWidth,btns:btns,cards:cards,statsCols:getComputedStyle(document.querySelector(".oa-stats")).gridTemplateColumns,gridCols:getComputedStyle(document.querySelector(".oa-grid")).gridTemplateColumns};})()');
      meta.narrow = { iw: info.iw, ih: info.ih, overflow: info.sw - info.cw, pageW: info.pageW, tableClient: info.tableClient, tableScroll: info.tableScroll, statsCols: info.statsCols, gridCols: info.gridCols };
      eq(info.iw, 1024, 'viewport 宽'); eq(info.ih, 768, 'viewport 高');
      assert(info.sw <= info.cw + 1, '1024 宽页面横向溢出 ' + (info.sw - info.cw) + 'px');
      assert(info.pageW >= 740 && info.pageLeft >= 215 && info.pageRight <= 1025, '管理页宽度/位置异常: ' + JSON.stringify({ left: info.pageLeft, right: info.pageRight, w: info.pageW }));
      // 断点生效：<=1080 统计卡两列；<=1280 主栅格单列
      assert(info.statsCols.trim().split(/\s+/).length === 2, '统计卡在 1024 宽应为两列: ' + info.statsCols);
      assert(info.gridCols.trim().split(/\s+/).length === 1, '主栅格在 1024 宽应为单列: ' + info.gridCols);
      assert(info.cards.length >= 4 && info.cards.every((c) => c.w > 600 && c.left >= info.pageLeft - 1 && c.right <= info.pageRight + 1), '较窄视口卡片越界: ' + JSON.stringify(info.cards));
      assert(info.tableScroll > info.tableClient + 50, '投递表应在自身容器内横向滚动: ' + info.tableScroll + '/' + info.tableClient);
      assert(info.btns.length >= 6 && info.btns.every((x) => x.visible && x.left >= 0 && x.right <= 1024), '较窄视口按钮越界/不可见: ' + JSON.stringify(info.btns));
      await shot(b, 'openapi-narrow.png', 1024, 768);
      cleanEvents(b, mark, '开放接口较窄桌面布局');
    } finally {
      // 无论断言是否失败都恢复桌面视口，避免影响后续用例
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
      await sleep(320);
    }
  });

  // ---------------------------------------------------------------- 五
  run.group('五、轮询生命周期');
  await run.test('切回工作台侧栏：.oa-page 卸载、不再请求开放接口 overview（4.6s 内请求数不增）；再点侧栏「开放接口」恢复数据并重新开始 4s 轮询', async () => {
    const mark = b.mark('openapi-teardown');
    const countOv = () => b.requestLog.filter((r) => r.url && r.url.includes('/api/openapi/overview')).length;
    await b.click('[data-nav="home"]', { waitMs: 200 });
    await b.waitFor('!document.querySelector(".oa-page") && !!document.querySelector("[data-nav=openapi]") && location.hash !== "#/openapi"', 6000, '切回工作台首页');
    await sleep(450);
    const c0 = countOv();
    await sleep(4600);
    const c1 = countOv();
    eq(c1, c0, '离开页面后 overview 轮询应停止（4.6s 内新增请求数）');
    assert((await b.evaluate('document.querySelector(".nav-item[data-nav=openapi]").classList.contains("active")')) === false, '离开后开放接口侧栏不应高亮');
    // 回开放接口
    await b.click('[data-nav="openapi"]', { waitMs: 250 });
    await b.waitFor('location.hash === "#/openapi" && !!document.querySelector(".oa-page #oa-hooks-card .oa-hook-row") && !!document.querySelector(".oa-page #oa-keys-card .oa-row")', 8000, '重新进入开放接口并恢复数据');
    assert((await b.evaluate('document.querySelector(".nav-item[data-nav=openapi]").classList.contains("active")')) === true, '重新进入后侧栏高亮');
    const c2 = countOv();
    await waitFor(async () => countOv() > c2, 6500, 150, '重新进入后 4s 轮询恢复');
    cleanEvents(b, mark, '轮询生命周期');
  });

  // ---------------------------------------------------------------- 六
  run.group('六、删除确认');
  await run.test('删除 API Key：先点取消仍存在；再确认删除，旧 Key 访问 /open/v1 立即 401', async () => {
    const mark = b.mark('key-delete');
    await b.click('[data-oa-delkey="' + keyId + '"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector(".modal [data-act=ok]")', 4000, '删除 Key 确认弹窗');
    const msg = await txt(b, '.modal');
    assert(msg.includes('删除 API Key') && msg.includes('大屏数据同步') && msg.includes('立即收到 401'), '确认弹窗文案: ' + msg);
    await b.click('.modal [data-act="cancel"]');
    await b.waitFor('!document.querySelector(".modal")', 3000, '取消删除关闭弹窗');
    eq((await api.get('/api/openapi/keys')).json.total, 1, '取消后 Key 仍在');
    await b.click('[data-oa-delkey="' + keyId + '"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector(".modal [data-act=ok]")', 4000, '再次打开删除 Key 确认');
    await b.click('.modal [data-act="ok"]');
    await b.waitFor('!document.querySelector(".modal") && !!document.querySelector("#oa-keys-card .empty")', 6000, '确认后 Key 列表空态');
    const empty = await txt(b, '#oa-keys-card .empty');
    assert(empty.includes('还没有 API Key'), 'Key 空态: ' + empty);
    eq((await api.get('/api/openapi/keys')).json.total, 0, '删除后 Key 总数为 0');
    const old = await api.get('/open/v1/rooms', { headers: { Authorization: 'Bearer ' + rawKey } });
    eq(old.status, 401, '删除后旧 Key 应立即 401');
    eq(old.json && old.json.error && old.json.error.code, 'UNAUTHORIZED', '旧 Key 错误码');
    cleanEvents(b, mark, '删除 API Key');
  });

  await run.test('删除 Webhook：确认弹窗含 URL → 列表空态、API 0 条，历史投递记录仍保留展示', async () => {
    const mark = b.mark('hook-delete');
    const delivered = (await api.get('/api/openapi/deliveries?limit=10')).json.total;
    assert(delivered >= 2, '删除前投递记录应已有至少 2 条: ' + delivered);
    await b.click('[data-oa-delhook="' + hookId + '"]', { waitMs: 160 });
    await b.waitFor('!!document.querySelector(".modal [data-act=ok]")', 4000, '删除 Webhook 确认弹窗');
    const msg = await txt(b, '.modal');
    assert(msg.includes('删除 Webhook') && msg.includes(hookUrl) && msg.includes('历史投递记录仍保留'), '确认弹窗文案: ' + msg);
    await b.click('.modal [data-act="ok"]');
    await b.waitFor('!document.querySelector(".modal") && !!document.querySelector("#oa-hooks-card .empty")', 6000, '确认后 Webhook 列表空态');
    const empty = await txt(b, '#oa-hooks-card .empty');
    assert(empty.includes('还没有 Webhook'), 'Webhook 空态: ' + empty);
    eq((await api.get('/api/openapi/webhooks')).json.total, 0, '删除后 Webhook 总数为 0');
    const dls = await api.get('/api/openapi/deliveries?limit=10');
    eq(dls.json.total, delivered, '删除 Webhook 不清空历史投递记录');
    const rows = await b.evaluate('document.querySelectorAll("#oa-deliveries-card tbody tr").length');
    assert(rows >= 2, 'UI 应保留历史投递行: ' + rows);
    const tableText = await txt(b, '#oa-deliveries-card tbody');
    assert(tableText.includes(hookUrl) && tableText.includes('成功'), '历史投递表内容: ' + tableText.slice(0, 220));
    await shot(b, 'openapi-stores-empty.png');
    cleanEvents(b, mark, '删除 Webhook');
  });

  // ---------------------------------------------------------------- 七
  run.group('七、开启鉴权（AUTH_ENABLED=1）');
  let authStarted = false;
  const ensureAuthSrv = async () => { if (!authStarted) { authStarted = true; authSrv = await startServer({ tag: 'openapi-ui-auth', env: { AUTH_ENABLED: '1', OPENAPI_ADMIN_TOKEN: AUTH_TOKEN } }); } return authSrv; };
  await run.test('未带令牌打开管理页：显示「需要管理权限」鉴权门，不渲染 Key/Webhook 列表（仅有预期的 401，无脚本异常）', async () => {
    const a = await ensureAuthSrv();
    const mark = b.mark('auth-gate');
    await b.navigate(a.base + '/#/openapi', { waitExpr: '!!document.querySelector(".oa-auth") && document.querySelector(".oa-auth").innerText.indexOf("需要管理权限")>=0', settleMs: 500, timeoutMs: 20000, label: '鉴权门渲染' });
    const info = await jget(b, '(function(){return {h3:document.querySelector(".oa-auth h3").innerText,text:document.querySelector(".oa-auth").innerText,btn:!!document.querySelector("#oa-token-btn2"),keysCard:!!document.querySelector("#oa-keys-card"),cleanBtn:!!document.querySelector("#oa-token-clear"),stored:sessionStorage.getItem("arena:openapi-admin-token")};})()');
    assert(info.h3 === '需要管理权限', '鉴权门标题: ' + info.h3);
    assert(info.text.includes('AUTH_ENABLED=1') && info.text.includes('OPENAPI_ADMIN_TOKEN'), '鉴权门说明: ' + info.text);
    assert(info.btn && !info.keysCard, '鉴权门应提供令牌按钮且不渲染数据卡片');
    eq(info.cleanBtn, false, '未存令牌时不显示清除按钮');
    eq(info.stored, null, '初始 sessionStorage 无令牌');
    await shot(b, 'openapi-auth-gate.png');
    const d = cleanEvents(b, mark, '鉴权门', (e) => e.status === 401 && e.url.includes('/api/openapi/'));
    assert(d.httpErrors.length >= 1 && d.httpErrors.every((e) => e.status === 401 && e.url.includes('/api/openapi/')), '仅应有 401: ' + JSON.stringify(d.httpErrors));
    meta.authGate = { http401: d.httpErrors.length };
  });

  await run.test('管理员令牌弹窗：填错令牌显示「验证失败：…」且不落 sessionStorage；填对后门禁消失、数据加载并显示鉴权提示条', async () => {
    const a = await ensureAuthSrv();
    await b.click('#oa-token-btn2', { waitMs: 160 });
    await b.waitFor('!!document.querySelector("#oa-token-input")', 4000, '管理员令牌弹窗');
    const m1 = b.mark('auth-wrong');
    await b.fill('#oa-token-input', 'wrong-admin-token-000');
    await b.click('.modal [data-act="save"]');
    await b.waitFor('!!document.querySelector("#oa-token-msg") && document.querySelector("#oa-token-msg").innerText.indexOf("验证失败")>=0', 6000, '错误令牌验证失败提示');
    const wrong = await jget(b, '(function(){var msg=document.querySelector("#oa-token-msg"); return {text:msg.innerText,cls:msg.className,modalOpen:!!document.querySelector("#oa-token-input"),stored:sessionStorage.getItem("arena:openapi-admin-token"),authGate:!!document.querySelector(".oa-auth")};})()');
    assert(wrong.text.startsWith('验证失败：'), '错误提示: ' + wrong.text);
    assert(wrong.cls.includes('notice') && wrong.cls.includes('error'), '错误提示样式: ' + wrong.cls);
    assert(wrong.modalOpen, '验证失败后弹窗应保持打开以便重试');
    eq(wrong.stored, null, '错误令牌不得写入 sessionStorage');
    assert(wrong.authGate, '错误令牌时仍显示鉴权门');
    await shot(b, 'openapi-auth-wrong.png');
    const d1 = cleanEvents(b, m1, '错误管理员令牌', (e) => e.status === 401 && e.url.includes('/api/openapi/overview'));
    assert(d1.httpErrors.length === 1 && d1.httpErrors[0].status === 401, '错误令牌仅产生 1 次 401: ' + JSON.stringify(d1.httpErrors));
    // 正确令牌
    const m2 = b.mark('auth-right');
    await b.fill('#oa-token-input', AUTH_TOKEN);
    await b.click('.modal [data-act="save"]');
    await b.waitFor('!document.querySelector("#oa-token-input") && !!document.querySelector("#oa-keys-card") && !!document.querySelector(".oa-banner")', 8000, '正确令牌后加载管理数据');
    const right = await jget(b, '(function(){return {stored:sessionStorage.getItem("arena:openapi-admin-token"),local:localStorage.getItem("arena:openapi-admin-token"),banner:document.querySelector(".oa-banner").innerText,keysCard:!!document.querySelector("#oa-keys-card"),hooksCard:!!document.querySelector("#oa-hooks-card"),stats:Array.from(document.querySelectorAll(".oa-stats .oa-stat b")).map(function(x){return x.innerText;}),gate:!!document.querySelector(".oa-auth"),toast:Array.from(document.querySelectorAll(".toast")).map(function(x){return x.innerText;}).join("|")};})()');
    eq(right.stored, AUTH_TOKEN, '正确令牌保存到 sessionStorage');
    eq(right.local, null, '管理员令牌不写 localStorage');
    assert(right.banner.includes('已开启访问鉴权') && right.banner.includes('管理员令牌或导演令牌'), '鉴权提示条: ' + right.banner);
    assert(right.keysCard && right.hooksCard && !right.gate, '鉴权通过后应展示数据卡片');
    eq(right.stats.slice(0, 3).join(','), '0,0,0', '新数据目录的计数全 0');
    assert(right.toast.includes('管理员令牌已生效'), '生效 toast: ' + right.toast);
    await shot(b, 'openapi-auth-loaded.png');
    cleanEvents(b, m2, '正确管理员令牌');
    // 刷新页面：sessionStorage 保持，应直接加载管理页
    const m3 = b.mark('auth-reload');
    await b.navigate(a.base + '/#/openapi', { waitExpr: '!!document.querySelector("#oa-keys-card") && !!document.querySelector(".oa-banner") && !document.querySelector(".oa-auth")', settleMs: 500, timeoutMs: 20000, label: '刷新后会话令牌保持' });
    const reloaded = await jget(b, '(function(){return {stored:sessionStorage.getItem("arena:openapi-admin-token"),tokened:!!document.querySelector("#oa-keys-card"),modal:!!document.querySelector("#oa-token-input"),stats:Array.from(document.querySelectorAll(".oa-stats .oa-stat b")).map(function(x){return x.innerText;})};})()');
    eq(reloaded.stored, AUTH_TOKEN, '刷新后 sessionStorage 保持');
    assert(reloaded.tokened && !reloaded.modal, '刷新后应直接显示管理页而非要求重新输入');
    eq(reloaded.stats.slice(0, 3).join(','), '0,0,0', '刷新后数据计数仍为 0');
    cleanEvents(b, m3, '刷新后保持会话令牌');
  });
}

try { await main(); } catch (e) { fatal = String(e && e.stack || e); console.error('FATAL:', fatal); }
finally {
  try { if (browser) await browser.close(); } catch {}
  try { if (receiver) await receiver.close(); } catch {}
  try { if (srv) await srv.cleanup(); } catch {}
  try { if (authSrv) await authSrv.cleanup(); } catch {}
}
const out = run.save('openapi-ui.json', { fatal, meta, shots });
console.log('\n=== 截图 ===');
for (const s of shots) console.log(' ', s.name, s.width + '×' + s.height, s.bytes + 'B');
process.exit(fatal || out.failed > 0 ? 1 : 0);
