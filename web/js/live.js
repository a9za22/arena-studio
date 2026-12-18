// WebSocket primary + SSE fallback live connection (read-only subscriptions)
export function createLive({ code, role, token, store, onFatal, onOpen }) {
  const clientId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('c' + Math.random().toString(36).slice(2));
  let ws = null, es = null, stopped = false;
  let retry = 0, reconnectTimer = null, pingTimer = null, watchdogTimer = null, lastMsg = 0;
  let everOpened = false, forceSse = false;
  const wsBase = () => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  const qs = () => {
    const q = new URLSearchParams();
    q.set('room', code); q.set('role', role || 'viewer'); q.set('clientId', clientId);
    if (token) q.set('token', token);
    if (store.revision) q.set('lastRevision', String(store.revision));
    return q.toString();
  };
  function send(obj) { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch (e) {} }
  function requestSync() { send({ type: 'sync', id: Date.now(), lastRevision: store.revision }); if (es && store.status === 'sse') refreshHttp(); }
  async function refreshHttp() {
    try {
      const res = await fetch('/api/rooms/' + encodeURIComponent(code) + '/state', { headers: { 'Accept': 'application/json' } });
      if (!res.ok) return;
      const st = await res.json();
      store.setState(st, Date.now(), 'http');
    } catch (e) {}
  }
  function setStatus(s) { store.setStatus(s); }
  function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    lastMsg = Date.now();
    switch (msg.type) {
      case 'sync':
        store.setState(msg.state, msg.serverTime, 'ws');
        break;
      case 'state.patch': {
        const r = store.applyPatch(msg);
        if (r === 'gap' || r === 'need-sync') requestSync();
        break;
      }
      case 'timer': store.setTimer(msg); break;
      case 'music.status': store.setBgm(msg.bgm, msg.revision); break;
      case 'music.voice': store.setVoice(msg); break;
      case 'presence': store.setPresence(msg.connections || { director: 0, viewer: 0, overlay: 0, total: 0 }); break;
      case 'pong': if (typeof msg.serverTime === 'number') store.setServerTime(msg.serverTime); break;
      case 'error':
        store.emit('server-error', msg);
        break;
      default: if (msg.state && msg.revision) store.setState(msg.state, msg.serverTime, 'ws');
    }
  }
  function startHeartbeat() {
    stopHeartbeat();
    lastMsg = Date.now();
    pingTimer = setInterval(() => { send({ type: 'ping', t: Date.now() }); }, 20000);
    watchdogTimer = setInterval(() => {
      if (ws && ws.readyState === 1 && Date.now() - lastMsg > 45000) {
        try { ws.close(); } catch (e) {}
      }
    }, 5000);
  }
  function stopHeartbeat() { if (pingTimer) clearInterval(pingTimer); if (watchdogTimer) clearInterval(watchdogTimer); pingTimer = null; watchdogTimer = null; }
  function scheduleReconnect() {
    if (stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const delay = Math.min(10000, 500 * Math.pow(2, Math.min(retry, 5))) + Math.floor(Math.random() * 250);
    retry = Math.min(retry + 1, 6);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connectWs(); }, delay);
  }
  function startSse() {
    if (stopped || es) return;
    try {
      es = new EventSource('/api/rooms/' + encodeURIComponent(code) + '/events' + (token ? ('?token=' + encodeURIComponent(token)) : ''));
      es.addEventListener('open', () => { if (store.status !== 'ws') setStatus('sse'); });
      const onData = (fn) => (ev) => { try { fn(JSON.parse(ev.data)); } catch (e) {} };
      es.addEventListener('sync', onData((d) => { if (d && d.state) store.setState(d.state, d.serverTime, 'sse'); else refreshHttp(); }));
      es.addEventListener('patch', onData((d) => {
        if (!d) return;
        const r = store.applyPatch({ type: 'state.patch', revision: d.revision, serverTime: d.serverTime, patch: d.patch, event: d.event || d.eventType });
        if (r === 'gap' || r === 'need-sync') refreshHttp();
      }));
      es.addEventListener('timer', onData((d) => store.setTimer(d)));
      es.addEventListener('music.status', onData((d) => store.setBgm(d.bgm, d.revision)));
      es.addEventListener('presence', onData((d) => store.setPresence(d.connections || {})));
      es.onerror = () => { if (!stopped && store.status !== 'ws') setStatus('reconnecting'); };
    } catch (e) { scheduleReconnect(); }
  }
  function stopSse() { if (es) { try { es.close(); } catch (e) {} es = null; } }
  function connectWs() {
    if (stopped) return;
    if (forceSse) { startSse(); return; }
    stopSse();
    try { if (ws) { ws.onclose = null; ws.onerror = null; ws.onmessage = null; ws.close(); } } catch (e) {}
    try {
      ws = new WebSocket(wsBase() + '?' + qs());
    } catch (e) { scheduleReconnect(); return; }
    ws.onopen = () => {
      if (ws !== ws._self) {}
      retry = 0; everOpened = true;
      stopSse();
      setStatus('ws');
      startHeartbeat();
      send({ type: 'ping', t: Date.now() });
      if (store.revision) send({ type: 'sync', id: 1, lastRevision: store.revision });
      if (onOpen) { try { onOpen(); } catch (e) {} }
    };
    ws.onmessage = (ev) => { try { handleMessage(JSON.parse(ev.data)); } catch (e) { console.error('[live] bad message', e); } };
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      stopHeartbeat();
      if (stopped) return;
      if (ev && ev.code === 4001) { /* room not found / join timeout */ }
      setStatus('reconnecting');
      if (retry >= 1 && !es) startSse();
      if (retry >= 2 && onFatal && retry === 2) { try { onFatal(); } catch (e) {} }
      scheduleReconnect();
    };
  }
  function connect() { stopped = false; setStatus('connecting'); connectWs(); }
  function stop() { stopped = true; stopHeartbeat(); stopSse(); if (reconnectTimer) clearTimeout(reconnectTimer); try { if (ws) { ws.onclose = null; ws.onerror = null; ws.close(); } } catch (e) {} ws = null; }
  function reconnectNow() { retry = 0; if (reconnectTimer) clearTimeout(reconnectTimer); if (forceSse) { stopSse(); startSse(); } else { connectWs(); } }
  return { connect, stop, requestSync: requestSync, reconnectNow, refreshHttp, isWsOpen: () => !!(ws && ws.readyState === 1), get es() { return es; }, useSse() { forceSse = true; stopSse(); startSse(); } };
}

// --- SSE parser helper for cases where EventSource is unavailable (not used by default) ---
