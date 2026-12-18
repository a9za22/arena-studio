// Arena Studio — shared utilities
export function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }
export function debounce(fn, ms = 80) {
  let t = null;
  return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); };
}
export function uuid() {
  try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
  return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
export function pad2(n) { return String(Math.max(0, Math.floor(n))).padStart(2, '0'); }
export function fmtClock(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
}
export function fmtMs(ms) {
  const s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
}
export function fmtGold(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1) + 'K';
  return String(v);
}
export function fmtNum(n) {
  if (n === null || n === undefined || n === '') return '—';
  const v = Number(n);
  if (!isFinite(v)) return '—';
  return v.toLocaleString('en-US');
}
export function fmtPct(n) {
  if (n === null || n === undefined || n === '') return '—';
  const v = Number(n);
  if (!isFinite(v)) return '—';
  return (Math.round(v * 10) / 10) + '%';
}
export function fmtDate(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  } catch (e) { return '—'; }
}
export function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
export function numOrNull(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === '') return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}
export function numOr0(v) { const n = numOrNull(v); return n === null ? 0 : n; }

// ---------- toast ----------
export function toast(message, kind = 'info', ms = 3200) {
  let box = document.getElementById('toast-root');
  if (!box) { box = document.createElement('div'); box.id = 'toast-root'; box.className = 'toast-root'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = 'toast toast-' + kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = message;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 260); }, ms);
}

// ---------- modal ----------
const activeModals = new Set();
export function openModal({ title = '', body = '', footer = '', width = 520, onClose = null, className = '' }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = '<div class="modal ' + esc(className) + '" role="dialog" aria-modal="true" style="max-width:' + Number(width) + 'px">' +
    '<div class="modal-head"><h3>' + esc(title) + '</h3><button class="modal-x" aria-label="关闭" title="关闭">×</button></div>' +
    '<div class="modal-body">' + body + '</div>' +
    (footer ? '<div class="modal-foot">' + footer + '</div>' : '') + '</div>';
  document.body.appendChild(wrap);
  const close = (reason) => { if (!wrap.isConnected) return; wrap.remove(); activeModals.delete(api); document.removeEventListener('keydown', onKey); if (onClose) onClose(reason); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close('esc'); } };
  document.addEventListener('keydown', onKey);
  wrap.querySelector('.modal-x').addEventListener('click', () => close('x'));
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close('backdrop'); });
  const api = { el: wrap, close, $: (s) => wrap.querySelector(s), $$: (s) => Array.from(wrap.querySelectorAll(s)) };
  activeModals.add(api);
  return api;
}
export function closeAllModals(reason = 'route') {
  for (const m of Array.from(activeModals)) { try { m.close(reason); } catch (e) {} }
  activeModals.clear();
}
export function confirmDialog({ title = '确认操作', message = '', okText = '确认', cancelText = '取消', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({
      title,
      width: 440,
      body: '<div class="confirm-msg">' + esc(message) + '</div>',
      footer: '<button class="btn" data-act="cancel">' + esc(cancelText) + '</button><button class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" data-act="ok">' + esc(okText) + '</button>',
      onClose: () => { if (!done) resolve(false); }
    });
    m.$('[data-act="cancel"]').addEventListener('click', () => { done = true; m.close(); resolve(false); });
    m.$('[data-act="ok"]').addEventListener('click', () => { done = true; m.close(); resolve(true); });
    setTimeout(() => { const b = m.$('[data-act="ok"]'); if (b) b.focus(); }, 30);
  });
}
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}
export function safeJson(v, fallback = null) { try { return JSON.parse(v); } catch (e) { return fallback; } }
export function catLabel(c) { return ({ bgm: '背景音乐', scene: '场景配乐', swap: '交换完成', voice: '英雄语音' }[c] || c); }
