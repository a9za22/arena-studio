// ARENA STUDIO — PRO 开放接口管理页（全局）：API Key、Webhook、投递记录与接入指引
import { GET, POST, PATCH, DEL } from '../api.js';
import { esc, toast, openModal, confirmDialog, copyText } from '../util.js';
import { icon } from '../icons.js';

const ADMIN_KEY = 'arena:openapi-admin-token';
const S = { active: false, root: null, ctx: null, loading: false, loaded: false, error: null, data: null, sig: '', poll: null, modalOpen: 0, pollBusy: false };

function storedAdmin() { try { return sessionStorage.getItem(ADMIN_KEY) || ''; } catch (e) { return ''; } }
function opts() { const t = storedAdmin(); return t ? { adminToken: t } : {}; }

function fmtTs(ms) { if (!ms) return '—'; const d = new Date(ms); if (isNaN(d.getTime())) return '—'; const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
function shortId(id) { return String(id || '').slice(0, 14); }
function statusTag(st) { const m = { success: ['tag-green', '成功'], failed: ['tag-red', '失败'], retrying: ['tag-warn', '重试中'], pending: ['tag-accent', '投递中'] }; const x = m[st] || ['tag-gray', st || '未知']; return '<span class="tag ' + x[0] + '">' + esc(x[1]) + '</span>'; }
function authHint(e) { return e && e.status === 401; }

async function load(silent = false) {
  if (!S.active || S.pollBusy) return;
  S.pollBusy = true;
  if (!silent) { S.loading = true; paint(); }
  try {
    const o = opts();
    const [ov, keys, hooks, dels] = await Promise.all([
      GET('/api/openapi/overview', o), GET('/api/openapi/keys', o), GET('/api/openapi/webhooks', o), GET('/api/openapi/deliveries?limit=100', o)
    ]);
    if (!S.active) return;
    const next = { overview: ov, keys: keys.items || [], hooks: hooks.items || [], deliveries: dels.items || [] };
    const sig = JSON.stringify(next);
    S.data = next; S.error = null; S.loaded = true; S.loading = false;
    if (!silent || sig !== S.sig) { S.sig = sig; paint(); }
  } catch (e) {
    if (!S.active) return;
    S.loading = false;
    if (!silent || !S.loaded) { S.error = e; if (S.data && authHint(e)) S.data = null; paint(); }
  } finally { S.pollBusy = false; }
}

function ensurePoll() {
  if (S.poll) return;
  S.poll = setInterval(() => { if (S.active && !S.modalOpen && !document.hidden && !S.loading) load(true); }, 4000);
}

export function deactivate() {
  S.active = false;
  if (S.poll) { clearInterval(S.poll); S.poll = null; }
}

export function render(root, ctx) {
  S.root = root; S.ctx = ctx; S.active = true;
  ensurePoll();
  paint();
  load(false);
}

function copyBtn(label, value) { return '<button type="button" class="btn btn-xs btn-soft" data-oa-copy="' + esc(value) + '" aria-label="复制' + esc(label) + '">' + icon('copy', 12) + '复制</button>'; }

function paint() {
  const root = S.root; if (!root || !S.active) return;
  const ov = S.data && S.data.overview;
  const keys = (S.data && S.data.keys) || [];
  const hooks = (S.data && S.data.hooks) || [];
  const dels = (S.data && S.data.deliveries) || [];
  const origin = location.origin;
  const base = origin + '/open/v1';
  const totalEndpoints = ov && Array.isArray(ov.endpoints) ? ov.endpoints.length : 0;
  const err = S.error;
  const authFailed = err && err.status === 401;
  const curl = 'curl -H "Authorization: Bearer $ARENA_KEY" ' + base + '/rooms';
  const verify = "const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');\n// 与请求头 X-Arena-Signature 做 timingSafeEqual 比较";

  let head = '<div class="page-head oa-head"><div><h1>开放接口 <span class="tag tag-accent">PRO · OpenAPI v1</span></h1>' +
    '<p>给外部系统与自动化脚本用的 REST / SSE / WebSocket 接口与 Webhook 签名推送。API Key 拥有全部房间的管理与直播控制权限（不含本机采集设备控制）。</p></div>' +
'<div class="row wrap" style="gap:8px"><span class="tag tag-gray">服务端 v' + esc((ov && ov.version) || '1.9.0') + ' · ' + esc(totalEndpoints) + ' 个端点</span>' +
    '<button type="button" class="btn btn-sm" id="oa-token-btn" aria-label="设置管理员令牌">' + icon('shield', 13) + '管理员令牌</button>' +
    '<button type="button" class="btn btn-sm" id="oa-refresh" aria-label="刷新开放接口数据">' + icon('refresh', 13) + (S.loading ? '刷新中…' : '刷新') + '</button></div></div>';

  if (authFailed) {
    root.innerHTML = '<div class="oa-page">' + head + '<div class="card card-pad oa-auth"><div class="oa-auth-ico">' + icon('shield', 30) + '</div>' +
      '<h3>需要管理权限</h3><p class="muted">服务端已开启访问鉴权（AUTH_ENABLED=1）。' + (storedAdmin() ? '当前填写的管理员令牌未通过校验，请重新输入。' : '请输入服务端环境变量 <code>OPENAPI_ADMIN_TOKEN</code> 对应的管理员令牌；或先在任意房间通过 <code>?token=导演令牌</code> 打开控制台，让本机保存导演令牌后重试。') + '</p>' +
      '<div class="btn-row" style="justify-content:center"><button type="button" class="btn btn-primary" id="oa-token-btn2">' + icon('shield', 13) + '输入管理员令牌</button>' + (storedAdmin() ? '<button type="button" class="btn" id="oa-token-clear">清除已填令牌</button>' : '') + '</div>' +
      '<div class="tiny muted" style="margin-top:10px">' + esc(err && err.message ? err.message : 'HTTP 401') + '</div></div>' + '</div>';
    bind(root); return;
  }

  const errorBox = (err && !authFailed) ? '<div class="notice error" role="alert">加载失败：' + esc(err.message || String(err)) + '</div>' : '';
  const authBanner = ov && ov.adminAuthRequired ? '<div class="oa-banner">' + icon('shield', 14) + '<span>服务端已开启访问鉴权（AUTH_ENABLED=1）' + (ov.hasAdminToken ? '，本页管理操作使用管理员令牌或导演令牌。' : '；未配置 OPENAPI_ADMIN_TOKEN，本页沿用本机保存的导演令牌。') + '</span></div>' : '';

  if (!S.loaded && S.loading) {
    root.innerHTML = '<div class="oa-page">' + head + errorBox + '<div class="card card-pad"><div class="loading"><span class="spinner"></span>正在加载开放接口数据…</div></div>' + '</div>';
    bind(root); return;
  }
  if (!S.data) { root.innerHTML = '<div class="oa-page">' + head + errorBox + '<div class="card card-pad"><div class="empty">暂无数据，点击右上角「刷新」重试</div></div>' + '</div>'; bind(root); return; }

  const stats = '<div class="oa-stats">' +
    '<div class="oa-stat"><span class="oa-stat-ico">' + icon('shield', 18) + '</span><div><b>' + esc(keys.length) + '</b><small>API Key</small></div></div>' +
    '<div class="oa-stat"><span class="oa-stat-ico">' + icon('link', 18) + '</span><div><b>' + esc(hooks.length) + '</b><small>Webhook</small></div></div>' +
    '<div class="oa-stat"><span class="oa-stat-ico">' + icon('send', 18) + '</span><div><b>' + esc((ov.counts && ov.counts.deliveries) || dels.length) + '</b><small>投递记录（保留最近 100 条）</small></div></div>' +
    '<div class="oa-stat"><span class="oa-stat-ico">' + icon('records', 18) + '</span><div><b>' + esc(totalEndpoints) + '</b><small>开放端点</small></div></div></div>';

  // API Keys
  const keyRows = keys.length ? keys.map((k) => {
    return '<div class="oa-row"><div class="oa-row-main"><div class="oa-row-title"><b>' + esc(k.name || '未命名密钥') + '</b><code class="oa-mono">' + esc(k.prefix || '') + '…</code></div>' +
      '<div class="oa-row-meta"><span>创建 ' + esc(fmtTs(k.createdAt)) + '</span><span>最近使用 ' + esc(k.lastUsedAt ? fmtTs(k.lastUsedAt) : '尚未使用') + '</span></div></div>' +
      '<div class="oa-row-acts"><button type="button" class="btn btn-xs btn-danger-ghost" data-oa-delkey="' + esc(k.id) + '" data-oa-name="' + esc(k.name || '') + '" aria-label="删除密钥 ' + esc(k.name || '') + '">' + icon('trash', 12) + '删除</button></div></div>';
  }).join('') : '<div class="empty">还没有 API Key。创建后完整密钥只显示一次。</div>';

  // Webhooks
  const hookRows = hooks.length ? hooks.map((w) => {
    const evs = Array.isArray(w.events) ? w.events : [];
    return '<div class="oa-row oa-hook-row"><div class="oa-row-main"><div class="oa-row-title"><b class="oa-url" title="' + esc(w.url) + '">' + esc(w.url) + '</b>' +
      '<span class="tag ' + (w.enabled === false ? 'tag-gray' : 'tag-green') + '">' + (w.enabled === false ? '已停用' : '启用中') + '</span></div>' +
      (w.description ? '<div class="oa-desc">' + esc(w.description) + '</div>' : '') +
      '<div class="oa-events">' + evs.map((e) => '<span class="oa-ev">' + esc(e) + '</span>').join('') + '</div>' +
      '<div class="oa-row-meta"><span>签名密钥 <code class="oa-mono">' + esc(String(w.secret || '').slice(0, 9)) + '••••</code></span><span>更新 ' + esc(fmtTs(w.updatedAt || w.createdAt)) + '</span></div></div>' +
      '<div class="oa-row-acts"><button type="button" class="btn btn-xs btn-soft" data-oa-test="' + esc(w.id) + '" aria-label="测试推送 ' + esc(w.url) + '">' + icon('send', 12) + '测试</button>' +
      '<button type="button" class="btn btn-xs" data-oa-edit="' + esc(w.id) + '" aria-label="编辑 Webhook ' + esc(w.url) + '">' + icon('settings', 12) + '编辑</button>' +
      '<button type="button" class="btn btn-xs btn-danger-ghost" data-oa-delhook="' + esc(w.id) + '" data-oa-url="' + esc(w.url) + '" aria-label="删除 Webhook ' + esc(w.url) + '">' + icon('trash', 12) + '删除</button></div></div>';
  }).join('') : '<div class="empty">还没有 Webhook。添加一个 HTTPS/HTTP 回调地址，房间状态提交时自动签名推送。</div>';

  // Deliveries
  const delRows = dels.length ? dels.map((d) => {
    const detail = d.status === 'success' ? ('HTTP ' + esc(d.statusCode || 200) + (d.durationMs ? ' · ' + esc(d.durationMs) + 'ms' : '')) : esc(d.error || (d.statusCode ? 'HTTP ' + d.statusCode : '—'));
    return '<tr><td class="oa-nowrap">' + esc(fmtTs(d.createdAt)) + '</td><td><div class="oa-mono">' + esc(shortId(d.webhookId)) + '</div><div class="tiny muted oa-url" title="' + esc(d.url) + '">' + esc(d.url) + '</div></td>' +
      '<td><div>' + esc(d.eventType || d.event || '—') + '</div><div class="tiny muted">' + esc(d.event || '') + '</div></td>' +
      '<td>' + esc(d.room || '—') + '</td><td>' + statusTag(d.status) + '</td><td class="oa-nowrap">' + esc(d.attempts || 0) + ' 次</td><td class="oa-detail">' + detail + '</td></tr>';
  }).join('') : '<tr><td colspan="7"><div class="empty">暂无投递记录。命中订阅事件或点击 Webhook 的「测试」后会出现在这里。</div></td></tr>';

  const events = (ov && Array.isArray(ov.events) ? ov.events : []).filter((e) => e !== '*');

  root.innerHTML = '<div class="oa-page">' + head + authBanner + errorBox + stats +
    '<div class="oa-grid">' +
      '<div class="stack">' +
        '<div class="card" id="oa-keys-card"><div class="card-head"><h3>' + icon('shield', 15) + 'API Key<span class="tag tag-gray">' + esc(keys.length) + ' 个</span></h3><button type="button" class="btn btn-sm btn-primary" id="oa-new-key">' + icon('plus', 13) + '创建 Key</button></div><div class="card-pad stack oa-list">' + keyRows + '</div></div>' +
        '<div class="card" id="oa-hooks-card"><div class="card-head"><h3>' + icon('link', 15) + 'Webhook<span class="tag tag-gray">' + esc(hooks.length) + ' 个</span></h3><button type="button" class="btn btn-sm btn-primary" id="oa-new-hook">' + icon('plus', 13) + '添加 Webhook</button></div><div class="card-pad stack oa-list">' + hookRows + '</div></div>' +
      '</div>' +
      '<div class="stack">' +
        '<div class="card oa-guide"><div class="card-head"><h3>' + icon('bp', 15) + '接入指引</h3><span class="tag tag-accent">3 步接入</span></div><div class="card-pad stack">' +
          '<div class="oa-step"><b><i>1</i>创建 API Key</b><p>完整密钥形如 <code>arena_live_…</code> 只在创建时返回一次，服务端仅保存 SHA-256 摘要；丢失只能删除后重建。</p></div>' +
          '<div class="oa-step"><b><i>2</i>调用 REST 接口</b><p>请求头 <code>Authorization: Bearer &lt;API Key&gt;</code>（也支持 <code>X-API-Key</code>）。索引与在线文档：<code>' + esc(base) + '</code>（公开）；健康检查：<code>' + esc(base) + '/health</code>。</p>' +
          '<div class="oa-code"><code>' + esc(curl) + '</code>' + copyBtn('cURL 示例', curl) + '</div></div>' +
          '<div class="oa-step"><b><i>3</i>订阅实时事件</b><p>SSE：<code>GET ' + esc(base) + '/rooms/{code}/events?key=&lt;API Key&gt;</code>（支持 <code>events=bp.*,scoreboard.*</code> 过滤、<code>lastEventId</code> 续传）；WebSocket：<code>' + esc(origin.replace(/^http/, 'ws')) + '/open/v1/ws?key=&lt;API Key&gt;&amp;room={code}</code>（只读）。</p>' +
          '<div class="oa-code"><code>' + esc('const es = new EventSource("' + base + '/rooms/ABC123/events?key=" + KEY + "&events=bp.*,scene.change");') + '</code></div></div>' +
          '<div class="oa-step"><b><i>+</i>Webhook 验签</b><p>' + esc((ov && ov.webhook && ov.webhook.signature) || 'X-Arena-Signature = "sha256=" + HMAC-SHA256(rawRequestBody, webhook.secret)') + ' 非 2xx 或超时 8 秒自动重试，最多 3 次（约 1.2s、4s）。</p>' +
          '<div class="oa-code"><code>' + esc(verify) + '</code></div></div>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><h3>' + icon('star', 15) + '可订阅事件</h3><span class="tag tag-gray">' + esc(events.length) + ' 类</span></div><div class="card-pad"><div class="oa-events oa-events-all">' + (events.length ? events.map((e) => '<span class="oa-ev">' + esc(e) + '</span>').join('') : '<span class="tiny muted">加载中…</span>') + '</div><div class="tiny muted" style="margin-top:10px">支持 <code>*</code> 全部、精确事件名（如 <code>scoreboard.kill</code>）与前缀通配（如 <code>bp.*</code>）；Webhook 仅在房间状态提交（<code>state.patch</code>）时触发，瞬态消息只走 SSE / WebSocket。</div></div></div>' +
      '</div>' +
    '</div>' +
    '<div class="card" id="oa-deliveries-card"><div class="card-head"><h3>' + icon('send', 15) + '投递记录<span class="tag tag-gray">最近 ' + esc(dels.length) + ' 条 · 每 4 秒自动刷新</span></h3><button type="button" class="btn btn-xs btn-soft" id="oa-refresh-dels">' + icon('refresh', 12) + '刷新记录</button></div><div class="oa-table-wrap"><table class="oa-table"><thead><tr><th>时间</th><th>Webhook</th><th>事件类型</th><th>房间</th><th>状态</th><th>尝试</th><th>详情</th></tr></thead><tbody>' + delRows + '</tbody></table></div></div>' + '</div>';
  bind(root);
}

function bind(root) {
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => Array.from(root.querySelectorAll(s));
  const on = (sel, ev, fn) => { const el = typeof sel === 'string' ? $(sel) : sel; if (el) el.addEventListener(ev, fn); };
  on('#oa-refresh', 'click', () => load(false));
  on('#oa-refresh-dels', 'click', () => load(false));
  on('#oa-token-btn', 'click', openTokenModal);
  on('#oa-token-btn2', 'click', openTokenModal);
  on('#oa-token-clear', 'click', () => { try { sessionStorage.removeItem(ADMIN_KEY); } catch (e) {} S.loaded = false; S.sig = ''; load(false); });
  on('#oa-new-key', 'click', openCreateKey);
  on('#oa-new-hook', 'click', () => openHookModal(null));
  $$('[data-oa-copy]').forEach((b) => b.addEventListener('click', async () => { const ok = await copyText(b.getAttribute('data-oa-copy') || ''); toast(ok ? '已复制' : '复制失败，请手动选择文本', ok ? 'success' : 'error', 1600); }));
  $$('[data-oa-delkey]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.getAttribute('data-oa-delkey'); const name = b.getAttribute('data-oa-name') || '';
    const ok = await confirmDialog({ title: '删除 API Key', message: '确定删除「' + (name || '未命名密钥') + '」吗？使用该密钥的外部系统会立即收到 401，且无法恢复。', okText: '删除', danger: true });
    if (!ok) return;
    await act(() => DEL('/api/openapi/keys/' + encodeURIComponent(id), opts()), '密钥已删除');
  }));
  $$('[data-oa-edit]').forEach((b) => b.addEventListener('click', () => { const w = (S.data.hooks || []).find((x) => x.id === b.getAttribute('data-oa-edit')); if (w) openHookModal(w); }));
  $$('[data-oa-test]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.getAttribute('data-oa-test'); b.disabled = true;
    try { const r = await POST('/api/openapi/webhooks/' + encodeURIComponent(id) + '/test', {}, opts()); const d = r && r.delivery ? r.delivery : r; if (d && d.status === 'success') toast('测试推送成功（HTTP ' + (d.statusCode || 200) + '）', 'success'); else toast('测试推送失败：' + ((d && d.error) || '接收端未返回 2xx'), 'error', 4200); } catch (e) { toast('测试推送失败：' + (e.message || e), 'error', 4200); }
    b.disabled = false; await load(true); if (S.active) { S.sig = ''; load(false); }
  }));
  $$('[data-oa-delhook]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.getAttribute('data-oa-delhook'); const url = b.getAttribute('data-oa-url') || '';
    const ok = await confirmDialog({ title: '删除 Webhook', message: '确定删除 ' + url + ' 吗？删除后不再向其推送事件，历史投递记录仍保留。', okText: '删除', danger: true });
    if (!ok) return;
    await act(() => DEL('/api/openapi/webhooks/' + encodeURIComponent(id), opts()), 'Webhook 已删除');
  }));
}

async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg, 'success', 1800); S.sig = ''; await load(false); return true; }
  catch (e) { toast((e && e.message) || String(e), 'error', 4200); if (e && e.status === 401) { S.error = e; S.data = null; paint(); } return false; }
}

function modalOpen(cfg) {
  S.modalOpen++;
  const m = openModal(Object.assign({}, cfg, { onClose: (r) => { S.modalOpen = Math.max(0, S.modalOpen - 1); if (cfg.onClose) cfg.onClose(r); } }));
  const close = (reason) => { try { m.close(reason); } catch (e) {} };
  return { m, close };
}

function openTokenModal() {
  const body = '<div class="stack"><p class="muted" style="margin:0">填写服务端启动时环境变量 <code>OPENAPI_ADMIN_TOKEN</code> 的值，仅保存在当前浏览器会话（sessionStorage），关闭标签页即失效。</p>' +
    '<div class="field"><label for="oa-token-input">管理员令牌</label><input id="oa-token-input" class="input" type="password" autocomplete="off" placeholder="OPENAPI_ADMIN_TOKEN" value="' + esc(storedAdmin()) + '"></div>' +
    '<div class="notice" id="oa-token-msg" style="display:none"></div></div>';
  const { m, close } = modalOpen({ title: '管理员令牌', width: 460, body, footer: '<button type="button" class="btn" data-act="cancel">取消</button><button type="button" class="btn btn-primary" data-act="save">保存并验证</button>' });
  const input = m.$('#oa-token-input'); const msg = m.$('#oa-token-msg');
  setTimeout(() => { if (input) input.focus(); }, 30);
  m.$('[data-act="cancel"]').addEventListener('click', () => close());
  m.$('[data-act="save"]').addEventListener('click', async () => {
    const v = (input.value || '').trim();
    if (!v) { msg.style.display = ''; msg.className = 'notice error'; msg.textContent = '请输入管理员令牌'; return; }
    msg.style.display = ''; msg.className = 'notice'; msg.textContent = '正在验证…';
    try { await GET('/api/openapi/overview', { adminToken: v }); try { sessionStorage.setItem(ADMIN_KEY, v); } catch (e) {} close(); S.loaded = false; S.sig = ''; toast('管理员令牌已生效', 'success', 1800); load(false); }
    catch (e) { msg.className = 'notice error'; msg.textContent = '验证失败：' + (e && e.message ? e.message : String(e)); }
  });
}

function openCreateKey() {
  const body = '<div class="stack"><p class="muted" style="margin:0">密钥创建后拥有全部房间的管理与直播控制权限，请只在可信系统使用。</p>' +
    '<div class="field"><label for="oa-key-name">名称（可选，便于识别用途）</label><input id="oa-key-name" class="input" maxlength="80" placeholder="例如：OBS 自动化 / 赛事数据大屏" autocomplete="off"></div>' +
    '<div class="notice" id="oa-key-msg" style="display:none"></div></div>';
  const { m, close } = modalOpen({ title: '创建 API Key', width: 480, body, footer: '<button type="button" class="btn" data-act="cancel">取消</button><button type="button" class="btn btn-primary" data-act="create">' + icon('plus', 13) + '创建</button>' });
  const input = m.$('#oa-key-name'); const msg = m.$('#oa-key-msg'); const btn = m.$('[data-act="create"]');
  setTimeout(() => { if (input) input.focus(); }, 30);
  m.$('[data-act="cancel"]').addEventListener('click', () => close());
  const submit = async () => {
    const name = (input.value || '').trim(); btn.disabled = true; msg.style.display = 'none';
    try { const r = await POST('/api/openapi/keys', name ? { name } : {}, opts()); close(); toast('API Key 已创建', 'success', 1800); showKeyReveal(r.key, r.record); S.sig = ''; load(false); }
    catch (e) { btn.disabled = false; msg.style.display = ''; msg.className = 'notice error'; msg.textContent = '创建失败：' + (e && e.message ? e.message : String(e)); if (e && e.status === 401) { close(); S.error = e; S.data = null; paint(); } }
  };
  btn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
}

function showKeyReveal(key, record) {
  const body = '<div class="stack"><div class="oa-warn">' + icon('shield', 15) + '<span>完整密钥<b>只显示这一次</b>，关闭弹窗后无法再次查看；服务端只保存了 SHA-256 摘要。请立即复制并妥善保存。</span></div>' +
    '<div class="field"><label for="oa-key-value">API Key' + (record && record.name ? ' · ' + esc(record.name) : '') + '</label><div class="oa-key-box"><code id="oa-key-value">' + esc(key) + '</code></div></div>' +
    '<div class="tiny muted">使用方式：<code>Authorization: Bearer ' + esc(String(key).slice(0, 13)) + '…</code></div>' +
    '<div class="notice" id="oa-key-copy-msg" style="display:none"></div></div>';
  const { m, close } = modalOpen({ title: 'API Key 创建成功', width: 620, body, footer: '<button type="button" class="btn btn-primary" data-act="copy">' + icon('copy', 13) + '复制密钥</button><button type="button" class="btn" data-act="done">我已保存，关闭</button>' });
  const msg = m.$('#oa-key-copy-msg');
  const doCopy = async () => { const ok = await copyText(key); msg.style.display = ''; msg.className = 'notice ' + (ok ? '' : 'error'); msg.textContent = ok ? '已复制到剪贴板。' : '自动复制失败，请手动选中上方密钥文本复制。'; toast(ok ? '密钥已复制' : '复制失败，请手动复制', ok ? 'success' : 'error', 1800); };
  m.$('[data-act="copy"]').addEventListener('click', doCopy);
  m.$('[data-act="done"]').addEventListener('click', () => close());
}

function openHookModal(wh) {
  const editing = !!wh;
  const evStr = editing ? (wh.events || []).join(', ') : '*';
  const presets = ((S.data && S.data.overview && S.data.overview.events) || ['*', 'bp.*', 'peak.*', 'scoreboard.*', 'scene.change', 'style.update', 'room.update', 'music.update', 'lineup.update', 'team.update', 'game.*', 'match.*', 'result.*', 'postgame.update', 'mvp.update', 'countdown']);
  const body = '<div class="stack">' +
    '<div class="field"><label for="oa-wh-url">回调地址 URL</label><input id="oa-wh-url" class="input" placeholder="http://127.0.0.1:9999/arena-hook" value="' + esc(editing ? wh.url : '') + '" autocomplete="off"><span class="hint">支持 http/https，最长 2000 字符；不跟随重定向。</span></div>' +
    '<div class="field"><label for="oa-wh-desc">描述（可选）</label><input id="oa-wh-desc" class="input" maxlength="200" placeholder="例如：大屏数据同步" value="' + esc(editing ? (wh.description || '') : '') + '" autocomplete="off"></div>' +
    '<div class="field"><label for="oa-wh-secret">签名密钥 secret（' + (editing ? '留空保持不变' : '留空自动生成 whsec_ 密钥') + '）</label><input id="oa-wh-secret" class="input" type="password" maxlength="128" placeholder="' + (editing ? '不修改请留空' : '留空自动生成') + '" autocomplete="new-password"><span class="hint">8–128 个字符，不能含换行；用于 X-Arena-Signature 的 HMAC-SHA256。</span></div>' +
    '<div class="field"><label for="oa-wh-events">订阅事件（逗号分隔）</label><input id="oa-wh-events" class="input" placeholder="* 或 bp.*,scoreboard.*" value="' + esc(evStr) + '" autocomplete="off"><span class="hint">* = 全部；前缀通配如 bp.*；也支持精确事件名。最多 32 项。</span>' +
      '<div class="oa-ev-picks" id="oa-wh-picks">' + presets.map((p) => '<button type="button" class="oa-ev oa-ev-btn" data-oa-preset="' + esc(p) + '" aria-label="添加订阅 ' + esc(p) + '">+ ' + esc(p) + '</button>').join('') + '</div></div>' +
    '<label class="oa-check"><input type="checkbox" id="oa-wh-enabled"' + (!editing || wh.enabled !== false ? ' checked' : '') + '><span>启用该 Webhook（取消勾选后保留配置但不再投递）</span></label>' +
    '<div class="notice" id="oa-wh-msg" style="display:none"></div></div>';
  const { m, close } = modalOpen({ title: editing ? '编辑 Webhook' : '添加 Webhook', width: 580, body, footer: '<button type="button" class="btn" data-act="cancel">取消</button><button type="button" class="btn btn-primary" data-act="save">' + (editing ? '保存修改' : '添加') + '</button>' });
  const $ = (s) => m.$(s); const msg = $('#oa-wh-msg'); const btn = $('[data-act="save"]');
  $('#oa-wh-picks').querySelectorAll('[data-oa-preset]').forEach((b) => b.addEventListener('click', () => {
    const p = b.getAttribute('data-oa-preset'); const box = $('#oa-wh-events'); const cur = box.value.split(',').map((x) => x.trim()).filter(Boolean);
    if (p !== '*' && cur.includes('*')) { const i = cur.indexOf('*'); cur.splice(i, 1); }
    if (p === '*') { box.value = '*'; return; }
    if (!cur.includes(p)) cur.push(p); box.value = cur.join(', '); box.focus();
  }));
  setTimeout(() => { const u = $('#oa-wh-url'); if (u) u.focus(); }, 30);
  $('[data-act="cancel"]').addEventListener('click', () => close());
  btn.addEventListener('click', async () => {
    const url = ($('#oa-wh-url').value || '').trim(); const description = ($('#oa-wh-desc').value || '').trim(); const secret = ($('#oa-wh-secret').value || ''); const evs = ($('#oa-wh-events').value || '').split(',').map((x) => x.trim()).filter(Boolean); const enabled = !!$('#oa-wh-enabled').checked;
    if (evs.length === 0) { msg.style.display = ''; msg.className = 'notice error'; msg.textContent = '请至少填写一个订阅事件（全部订阅填 *）'; return; }
    const payload = { url, events: evs, description, enabled };
    if (secret.trim() !== '') payload.secret = secret;
    btn.disabled = true; msg.style.display = 'none';
    try {
      if (editing) await PATCH('/api/openapi/webhooks/' + encodeURIComponent(wh.id), payload, opts()); else await POST('/api/openapi/webhooks', payload, opts());
      close(); toast(editing ? 'Webhook 已保存' : 'Webhook 已添加', 'success', 1800); S.sig = ''; load(false);
    } catch (e) { btn.disabled = false; msg.style.display = ''; msg.className = 'notice error'; msg.textContent = (editing ? '保存失败：' : '添加失败：') + (e && e.message ? e.message : String(e)); if (e && e.status === 401) { close(); S.error = e; S.data = null; paint(); } }
  });
}
