// RFC 7386 JSON Merge Patch + tiny shared state store
export function mergePatch(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  let base = target;
  if (base === null || typeof base !== 'object' || Array.isArray(base)) base = {};
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (v === null) { delete base[k]; }
    else base[k] = mergePatch(base[k], v);
  }
  return base;
}
export function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function createStore() {
  const store = {
    state: null,
    revision: 0,
    serverOffset: 0,       // serverTime - local Date.now()
    bgm: null,
    connections: null,
    timers: {},
    status: 'idle',        // idle|connecting|ws|sse|reconnecting|offline
    lastEvent: null,
    listeners: new Set(),
    emit(type, detail) {
      for (const fn of Array.from(store.listeners)) {
        try { fn(type, detail, store); } catch (e) { console.error('[store listener]', e); }
      }
    },
    subscribe(fn) { store.listeners.add(fn); return () => store.listeners.delete(fn); },
    now() { return Date.now() + store.serverOffset; },
    setServerTime(serverTime) { if (serverTime && isFinite(serverTime)) { const off = serverTime - Date.now(); if (Math.abs(off - store.serverOffset) > 150) store.serverOffset = off; else store.serverOffset = off; } },
    setState(state, serverTime, source) {
      if (!state) return;
      if (serverTime) store.setServerTime(serverTime);
      store.state = state;
      const r = Number(state.revision) || 0;
      if (r >= store.revision) store.revision = r;
      if (state.music && state.music.bgm) store.bgm = state.music.bgm;
      if (state.connections) store.connections = state.connections;
      store.emit('sync', { source: source || 'sync' });
    },
    applyPatch(msg) {
      const rev = Number(msg.revision) || 0;
      const prev = store.revision;
      if (rev && rev < prev) return 'ignore';
      if (rev && rev === prev && !msg.full) return 'ignore';
      if (msg.serverTime) store.setServerTime(msg.serverTime);
      if (!store.state) return 'need-sync';
      if (msg.full) store.state = msg.patch || store.state;
      else store.state = mergePatch(store.state, msg.patch || {});
      if (rev) { store.revision = Math.max(prev, rev); if (store.state) store.state.revision = Math.max(Number(store.state.revision) || 0, rev); }
      store.lastEvent = msg.event || null;
      store.emit('patch', { event: msg.event || null, result: msg.result || null, revision: rev, patch: msg.patch });
      if (rev && prev && rev > prev + 1) return 'gap';
      return 'ok';
    },
    setStatus(status, detail) {
      if (store.status === status) return;
      store.status = status;
      store.emit('status', detail || {});
    },
    setTimer(msg) { store.timers = msg; store.emit('timer', msg); },
    setBgm(bgm, revision) {
      store.bgm = bgm;
      if (store.state && store.state.music) store.state.music.bgm = bgm;
      if (revision && revision > store.revision) { store.revision = revision; if (store.state) store.state.revision = revision; }
      store.emit('music', { bgm });
    },
    setVoice(msg) { store.emit('voice', msg); },
    setPresence(connections) { store.connections = connections; if (store.state) store.state.connections = connections; store.emit('presence', {}); }
  };
  return store;
}
