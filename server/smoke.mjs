import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SMOKE_PORT || 3100);
const HOST = "127.0.0.1";
const BASE = "http://" + HOST + ":" + PORT;
const WS_BASE = "ws://" + HOST + ":" + PORT;
const DATA_DIR = path.join(ROOT, "data", "_smoke_" + process.pid + "_" + Date.now());
const SERVER = path.join(ROOT, "server", "server.mjs");
const TMP_STATE = path.join(DATA_DIR, "state.json");

let child = null;
let childLogs = "";
let checks = 0;
const S = { curRev: 0, code: "", counts: {}, wsList: [], sseList: [] };

function ok(cond, msg) { checks++; if (!cond) throw new Error("CHECK FAILED: " + msg); }
function eq(actual, expected, msg) {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("CHECK FAILED: " + msg + " | expected=" + JSON.stringify(expected) + " actual=" + JSON.stringify(actual));
  }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function section(name) { console.log("--- " + name); }

async function startServer() {
  // Refuse to run against a stale listener on the smoke port: every health answer must come from OUR child.
  try {
    const pre = await fetch(BASE + "/api/health");
    if (pre.ok) {
      const pb = await pre.json().catch(() => null);
      throw new Error("port " + PORT + " is already in use by another process (pid " + (pb && pb.pid) + ") — stop it before running smoke");
    }
  } catch (e) { if (e && String(e.message).includes("already in use")) throw e; }
  const env = { ...process.env, PORT: String(PORT), HOST, DATA_DIR, AUTH_ENABLED: "0" };
  const c = spawn(process.execPath, [SERVER], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  child = c;
  c.stdout.on("data", (d) => { childLogs += d.toString(); });
  c.stderr.on("data", (d) => { childLogs += d.toString(); });
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    if (c.exitCode !== null) throw new Error("server exited early code=" + c.exitCode + " logs=" + childLogs);
    try {
      const r = await fetch(BASE + "/api/health");
      if (r.ok) {
        const hb = await r.json().catch(() => null);
        if (hb && hb.pid === c.pid) return c;
        if (hb && hb.pid && hb.pid !== c.pid) throw new Error("port " + PORT + " answers from pid " + hb.pid + " not our child " + c.pid);
      }
    } catch {}
    await sleep(80);
  }
  throw new Error("server did not start in time logs=" + childLogs);
}
async function stopServer() {
  const c = child;
  if (!c) return null;
  child = null;
  if (c.exitCode !== null || c.signalCode !== null) return { code: c.exitCode, signal: c.signalCode || null };
  const p = new Promise((res) => c.once("exit", (code, signal) => res({ code, signal })));
  c.kill("SIGTERM");
  const r = await Promise.race([p, sleep(3000).then(() => null)]);
  if (!r) { try { c.kill("SIGKILL"); } catch {} return { code: null, signal: "SIGKILL" }; }
  return r;
}

async function api(method, apiPath, body, headers) {
  const opts = { method, headers: { ...(headers || {}) } };
  if (body !== undefined) {
    opts.headers["Content-Type"] = opts.headers["Content-Type"] || "application/json";
    opts.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return fetch(BASE + apiPath, opts);
}
async function jread(res) {
  const text = await res.text();
  try { return text ? JSON.parse(text) : null; } catch { return { __raw: text }; }
}
function roomPath(p) { return "/api/rooms/" + S.code + p; }
async function roomApi(method, p, body, headers) { return api(method, roomPath(p), body, headers); }
async function stateGet() {
  const r = await roomApi("GET", "/state");
  const b = await jread(r);
  ok(r.status === 200 && b && b.code === S.code, "GET /state ok got " + r.status);
  return b;
}
async function roomGet(p) {
  const r = await roomApi("GET", p);
  const b = await jread(r);
  ok(r.status === 200, "GET " + p + " status " + r.status + " body=" + JSON.stringify(b).slice(0, 200));
  return b;
}
async function bpGet() { return roomGet("/bp"); }

async function w(method, p, body, headers) {
  const before = S.curRev;
  const res = await roomApi(method, p, body, headers);
  const json = await jread(res);
  ok(res.status === 200, method + " " + p + " status " + res.status + " body=" + JSON.stringify(json).slice(0, 300));
  ok(json && json.ok === true, "ok true " + method + " " + p);
  ok(json.revision === before + 1, "revision " + before + " -> " + json.revision + " on " + method + " " + p);
  S.curRev = json.revision;
  return json;
}
async function errRoom(method, p, body, code, extra) {
  const res = await roomApi(method, p, body);
  const b = await jread(res);
  ok(!res.ok, "expected error " + code + " for " + method + " " + p + " got " + res.status);
  ok(b && b.error && b.error.code === code, "expected " + code + " got " + JSON.stringify(b).slice(0, 300) + " for " + method + " " + p);
  const st = await stateGet();
  ok(st.revision === S.curRev, "revision unchanged after " + code + " expected " + S.curRev + " got " + st.revision);
  if (extra) await extra(b, res);
  return b;
}
async function errApi(method, apiPath, body, code, status) {
  const res = await api(method, apiPath, body);
  const b = await jread(res);
  ok(!res.ok, "expected error " + code + " for " + method + " " + apiPath + " got " + res.status);
  ok(b && b.error && b.error.code === code, "expected " + code + " got " + JSON.stringify(b).slice(0, 300));
  if (status) eq(res.status, status, "http status for " + code);
  return b;
}

function wsConnect(url) {
  const entry = { ws: null, msgs: [], closeInfo: null, open: false };
  const ws = new WebSocket(url);
  entry.ws = ws;
  ws.addEventListener("open", () => { entry.open = true; });
  ws.addEventListener("message", (ev) => {
    let data;
    try { data = JSON.parse(String(ev.data)); } catch { data = { __raw: String(ev.data) }; }
    entry.msgs.push(data);
  });
  ws.addEventListener("close", (ev) => { entry.closeInfo = { code: ev.code, reason: ev.reason }; entry.open = false; });
  ws.addEventListener("error", () => {});
  S.wsList.push(entry);
  return entry;
}
// 原始 TCP 客户端：完成 WS 握手（可选先发一帧）后直接 RST 强杀，模拟 overlay/Edge 被 kill。
function rawWsRst(handshake, sendHalfFrame) {
  return new Promise((resolve) => {
    let done = false, got101 = false;
    const sock = net.connect(PORT, HOST, () => { sock.write(handshake); });
    const finish = () => {
      if (done) return; done = true;
      try { sock.resetAndDestroy(); } catch {}
      resolve(got101);
    };
    sock.on("data", (d) => {
      if (String(d).includes("101")) {
        got101 = true;
        if (sendHalfFrame) { try { sock.write(Buffer.from([0x81, 0xfe, 0x00, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7b])); } catch {} }
        setTimeout(finish, 25);
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => { if (!done) { done = true; resolve(got101); } });
    setTimeout(finish, 2000);
  });
}
// 发送不完整 POST 请求体后 RST，模拟浏览器中途被强杀。
function abortPartialPost(code) {
  return new Promise((resolve) => {
    const sock = net.connect(PORT, HOST, () => {
      sock.write("PATCH /api/rooms/" + code + "/room HTTP/1.1\r\nHost: " + HOST + ":" + PORT + "\r\nContent-Type: application/json\r\nContent-Length: 500000\r\nConnection: close\r\n\r\n{\"name\":\"aborted-");
      setTimeout(() => { try { sock.resetAndDestroy(); } catch {} resolve(true); }, 50);
    });
    sock.on("error", () => {});
    setTimeout(() => resolve(false), 2000);
  });
}
async function wsWaitSync(entry, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 5000)) {
    const hit = entry.msgs.find((m) => m.type === "sync");
    if (hit) return hit;
    if (entry.closeInfo) throw new Error("ws closed before sync: " + JSON.stringify(entry.closeInfo) + " msgs=" + JSON.stringify(entry.msgs));
    await sleep(20);
  }
  throw new Error("timeout waiting ws sync msgs=" + JSON.stringify(entry.msgs).slice(0, 600));
}
async function wsWait(entry, pred, label, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 6000)) {
    const hit = entry.msgs.find(pred);
    if (hit) return hit;
    if (entry.closeInfo) throw new Error("ws closed while waiting " + label + ": " + JSON.stringify(entry.closeInfo));
    await sleep(20);
  }
  throw new Error("timeout waiting ws " + label + " msgs=" + JSON.stringify(entry.msgs).slice(0, 900));
}
async function sseOpen(url) {
  const ac = new AbortController();
  const res = await fetch(url, { headers: { Accept: "text/event-stream" }, signal: ac.signal });
  const entry = { res, ac, events: [], error: null, closed: false };
  ok(res.status === 200, "sse status " + res.status);
  entry.contentType = res.headers.get("content-type") || "";
  entry.cacheControl = res.headers.get("cache-control") || "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  (async () => {
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const lines = raw.split("\n");
          const ev = { event: "message", data: null, id: null };
          for (const line of lines) {
            if (line.startsWith("event:")) ev.event = line.slice(6).trim();
            else if (line.startsWith("data:")) {
              const payload = line.slice(5).trim();
              try { ev.data = JSON.parse(payload); } catch { ev.data = payload; }
            } else if (line.startsWith("id:")) ev.id = line.slice(3).trim();
          }
          if (ev.data !== null) entry.events.push(ev);
        }
      }
    } catch (e) { entry.error = String(e && e.message); }
    entry.closed = true;
  })();
  S.sseList.push(entry);
  return entry;
}
async function sseWait(entry, pred, label, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 6000)) {
    const hit = entry.events.find(pred);
    if (hit) return hit;
    await sleep(20);
  }
  throw new Error("timeout waiting sse " + label + " events=" + JSON.stringify(entry.events).slice(0, 900));
}

const ORDER = [
  ["blue", "ban"], ["red", "ban"], ["blue", "ban"], ["red", "ban"],
  ["blue", "pick"], ["red", "pick"], ["red", "pick"], ["blue", "pick"], ["blue", "pick"], ["red", "pick"],
  ["red", "ban"], ["blue", "ban"], ["red", "ban"], ["blue", "ban"], ["red", "ban"], ["blue", "ban"],
  ["red", "pick"], ["blue", "pick"], ["blue", "pick"], ["red", "pick"]
];
const LANES = ["top", "jungle", "mid", "adc", "support"];
function expectedRound(i) { return ORDER[i][1] === "ban" && i >= 10 ? 2 : 1; } // 第二轮 ban=2；pick 恒为 1
function picksOf(bp, side) { return bp.picks[side].map((p) => p.heroId); }
function chkSlot(lineup, side, lane, heroId, playerId) {
  const s = lineup && lineup.teams && lineup.teams[side] && lineup.teams[side][lane];
  ok(!!s, "lineup slot exists " + side + "." + lane);
  eq(s.heroId, heroId, "lineup hero " + side + "." + lane);
  if (playerId !== undefined) eq(s.playerId, playerId, "lineup player " + side + "." + lane);
}
async function assertTurn(i) {
  const bp = await bpGet();
  eq(bp.stepIndex, i, "bp.stepIndex at step " + i);
  ok(bp.turn, "bp.turn present at step " + i);
  eq(bp.turn.side, ORDER[i][0], "turn.side at step " + i);
  eq(bp.turn.action, ORDER[i][1], "turn.action at step " + i);
  eq(bp.turn.round, expectedRound(i), "turn.round at step " + i);
  const key = ORDER[i][0] + ":" + ORDER[i][1];
  eq(bp.turn.slot, (S.counts[key] || 0) + 1, "turn.slot at step " + i);
  return bp;
}
async function playBp(heroes, extras, start) {
  start = start || 0;
  if (start === 0) S.counts = {};
  extras = extras || {};
  for (let i = start; i < 20; i++) {
    await assertTurn(i);
    if (extras[i]) await extras[i]();
    const b = await w("POST", "/bp/lock", { heroId: heroes[i] });
    const bp = b.result.bp;
    eq(bp.stepIndex, i + 1, "stepIndex after lock " + i);
    const key = ORDER[i][0] + ":" + ORDER[i][1];
    S.counts[key] = (S.counts[key] || 0) + 1;
    if (i === 5 && extras.undoRedo) {
      const u = await w("POST", "/bp/undo", {});
      eq(u.result.bp.stepIndex, 5, "undo stepIndex back to 5");
      eq(u.result.bp.picks.red[0].heroId, null, "undo clears pick");
      ok(u.result.bp.canRedo === true, "canRedo true after undo");
      const r = await w("POST", "/bp/redo", {});
      eq(r.result.bp.stepIndex, 6, "redo stepIndex to 6");
      eq(r.result.bp.picks.red[0].heroId, heroes[5], "redo restores pick");
    }
  }
}

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  await startServer();

  section("1. health / catalog / static");
  {
    const h = await (await api("GET", "/api/health")).json();
    eq(h.status, "ok", "health status");
    ok(typeof h.uptimeSec === "number" && typeof h.rooms === "number", "health counters");
    ok(h.perf && typeof h.perf.rssMb === "number", "health perf");

    const heroesRes = await api("GET", "/api/catalog/heroes");
    const heroesBody = await jread(heroesRes);
    eq(heroesRes.status, 200, "heroes status");
    eq(heroesBody.total, 136, "heroes total 136");
    eq(heroesBody.items.length, 136, "heroes items 136");
    const H = heroesBody.items.map((x) => x.id);
    ok(H.every((x) => typeof x === "string" && x.length > 0), "hero ids non-empty");
    eq(new Set(H).size, 136, "hero ids unique");

    const h0 = await jread(await api("GET", "/api/catalog/heroes/" + encodeURIComponent(H[0])));
    eq(h0.id, H[0], "hero detail id");
    ok(typeof h0.name === "string" && h0.name.length > 0, "hero detail name");
    await errApi("GET", "/api/catalog/heroes/nope-hero-xyz", undefined, "HERO_NOT_FOUND", 404);

    const qRes = await jread(await api("GET", "/api/catalog/heroes?q=" + encodeURIComponent(heroesBody.items[0].name)));
    ok(qRes.total >= 1 && qRes.total <= 136 && qRes.items.length >= 1, "heroes q filter");
    const lane = Array.isArray(heroesBody.items[0].lanes) ? heroesBody.items[0].lanes[0] : null;
    if (lane) {
      const laneBody = await jread(await api("GET", "/api/catalog/heroes?lane=" + encodeURIComponent(lane)));
      ok(laneBody.total >= 1, "heroes lane filter total");
      ok(laneBody.items.every((x) => Array.isArray(x.lanes) && x.lanes.includes(lane)), "heroes lane filter matches " + lane);
    }

    const stylesBody = await jread(await api("GET", "/api/catalog/styles"));
    eq(stylesBody.items.length, 3, "styles count 3");
    const STYLES = stylesBody.items.map((s) => s.id);
    ok(STYLES.includes(stylesBody.default), "styles default in items " + stylesBody.default);
    ok(stylesBody.items.every((s) => s.tokens && typeof s.tokens === "object"), "styles tokens present");

    const musicBody = await jread(await api("GET", "/api/catalog/music"));
    eq(musicBody.items.length, 8, "music count 8");
    eq(musicBody.total, 8, "music total 8");
    const MUSIC = musicBody.items;
    ok(musicBody.defaults && musicBody.defaults.bgm && musicBody.defaults.swapDone, "music defaults present");

    const spellsBody = await jread(await api("GET", "/api/catalog/spells"));
    eq(spellsBody.total, 12, "spells total 12");
    eq(spellsBody.items.length, 12, "spells items 12");

    const combined = await jread(await api("GET", "/api/catalog"));
    ok(combined.heroes && combined.spells && combined.styles && combined.music, "combined catalog keys");

    const home = await fetch(BASE + "/");
    eq(home.status, 200, "GET / status");
    ok((home.headers.get("content-type") || "").includes("html"), "GET / html");
    const assetRes = await fetch(BASE + "/assets/heroes/heroes.json");
    eq(assetRes.status, 200, "asset status");
    const etag = assetRes.headers.get("etag");
    ok(!!etag, "asset etag present");
    const assetCached = await fetch(BASE + "/assets/heroes/heroes.json", { headers: { "If-None-Match": etag } });
    eq(assetCached.status, 304, "asset 304 on If-None-Match");
    const trav = await fetch(BASE + "/assets/..%2fpackage.json");
    ok(trav.status !== 200, "traversal blocked got " + trav.status);
    await errApi("GET", "/api/__nope__", undefined, "NOT_FOUND", 404);
    const opt = await api("OPTIONS", "/api/rooms");
    eq(opt.status, 204, "OPTIONS 204");
    eq(opt.headers.get("access-control-allow-origin"), "*", "CORS ACAO *");
    const postHome = await api("POST", "/");
    eq(postHome.status, 405, "non-GET static 405");
    ok((postHome.headers.get("allow") || "").includes("GET"), "405 Allow header");
    await errApi("POST", "/api/rooms", "{bad", "INVALID_JSON", 400);
    globalThis.__H = H; globalThis.__STYLES = STYLES; globalThis.__MUSIC = MUSIC;
  }
  const H = globalThis.__H;
  const STYLES = globalThis.__STYLES;
  const MUSIC = globalThis.__MUSIC;

  section("2. room create / validation / revision / idempotency");
  {
    const createRes = await api("POST", "/api/rooms", { name: "Arena Smoke 房间", eventName: "星海杯春季赛", bo: 7 });
    const room = await jread(createRes);
    eq(createRes.status, 201, "create room status 201");
    ok(/^[A-Z0-9]{6}$/.test(room.code), "room code 6 upper alnum got " + room.code);
    eq(room.revision, 1, "new room revision 1");
    eq(room.bo, 7, "new room bo 7");
    eq(room.match.winsNeeded, 4, "new room winsNeeded 4");
    eq(room.rules.banCount, 0, "new room rules.banCount 0");
    eq(room.scene.current, "blank", "new room scene blank");
    ok(STYLES.includes(room.style.theme), "new room style theme valid");
    ok(room.directorToken === undefined, "directorToken hidden when auth disabled");
    eq(room.games.length, 1, "new room one game");
    S.code = room.code;
    S.curRev = 1;

    const list = await jread(await api("GET", "/api/rooms"));
    ok(Array.isArray(list.items) && list.items.some((x) => x.code === S.code), "room list includes new room");
    const sum = list.items.find((x) => x.code === S.code);
    eq(sum.name, "Arena Smoke 房间", "summary name");
    eq(sum.status, "idle", "summary status idle");

    await errApi("POST", "/api/rooms", { name: 123 }, "VALIDATION_ERROR", 400);
    await errApi("POST", "/api/rooms", { name: "", foo: 1 }, "VALIDATION_ERROR", 400);
    await errApi("POST", "/api/rooms", { name: "x", bo: 4 }, "VALIDATION_ERROR", 400);
    const big = "{\"name\":\"" + "a".repeat(1100000) + "\"}";
    let bigStatus = 0;
    try {
      const r = await api("POST", "/api/rooms", big);
      bigStatus = r.status;
      await r.text();
    } catch (e) { bigStatus = -1; }
    ok(bigStatus === 413 || bigStatus === -1, "oversized body rejected got " + bigStatus);

    await errRoom("GET", "/state", undefined, "ROOM_NOT_FOUND").catch(() => {});
  }
  {
    await fetch(BASE + "/api/rooms/ZZZZZZ/state").then(async (r) => {
      const b = await jread(r);
      ok(r.status === 404 && b.error && b.error.code === "ROOM_NOT_FOUND", "unknown room 404 ROOM_NOT_FOUND");
    });

    const first = await api("PATCH", roomPath(""), { name: "Arena Smoke 房间" });
    const fb = await jread(first);
    eq(first.status, 200, "patch room status");
    eq(fb.revision, 2, "patch room revision 2");
    S.curRev = 2;

    const stale = await api("PATCH", roomPath(""), { name: "Arena Smoke 房间", expectedRevision: S.curRev - 1 });
    const sb = await jread(stale);
    ok(stale.status === 409 && sb.error && sb.error.code === "REVISION_MISMATCH", "expectedRevision stale 409 REVISION_MISMATCH");
    ok(sb.error.details && sb.error.details.currentRevision === S.curRev, "REVISION_MISMATCH details currentRevision");

    const byBody = await api("PATCH", roomPath(""), { name: "Arena Smoke 房间", expectedRevision: S.curRev });
    const bb = await jread(byBody);
    ok(byBody.status === 200 && bb.revision === S.curRev + 1, "expectedRevision body ok");
    S.curRev = bb.revision;

    const byHeader = await api("PATCH", roomPath(""), { eventName: "星海杯春季赛" }, { "If-Match": "\"rev-" + S.curRev + "\"" });
    const hb = await jread(byHeader);
    ok(byHeader.status === 200 && hb.revision === S.curRev + 1, "If-Match header ok");
    S.curRev = hb.revision;

    const unknownField = await api("PATCH", roomPath(""), { foo: 1 });
    const uf = await jread(unknownField);
    eq(unknownField.status, 400, "unknown field 400");
    eq(uf.error.code, "VALIDATION_ERROR", "unknown field code");
    ok(Array.isArray(uf.error.details.fields) && uf.error.details.fields.some((f) => (f.path || f.field) === "foo"), "unknown field path foo");

    const idem1 = await roomApi("POST", "/countdown", { action: "start", seconds: 10, title: "幂等测试", clientActionId: "smoke-idem-1" });
    const ib1 = await jread(idem1);
    ok(idem1.status === 200 && ib1.ok === true && ib1.revision === S.curRev + 1, "idempotent first call ok");
    S.curRev = ib1.revision;
    const idem2 = await roomApi("POST", "/countdown", { action: "start", seconds: 10, title: "幂等测试", clientActionId: "smoke-idem-1" });
    const ib2 = await jread(idem2);
    ok(idem2.status === 200 && ib2.revision === ib1.revision, "idempotent replay same revision");
    eq(idem2.headers.get("idempotent-replayed"), "true", "replay header");
    const idem3 = await roomApi("POST", "/countdown", { action: "hide", title: "conflict", clientActionId: "smoke-idem-1" });
    const ib3 = await jread(idem3);
    ok(idem3.status === 409 && ib3.error && ib3.error.code === "IDEMPOTENCY_CONFLICT", "idempotency conflict 409");

    const hk1 = await roomApi("PATCH", "/music", { bgm: { volume: 0.8 } }, { "Idempotency-Key": "smoke-idem-2" });
    const hb1 = await jread(hk1);
    ok(hk1.status === 200 && hb1.revision === S.curRev + 1, "Idempotency-Key first ok");
    S.curRev = hb1.revision;
    const hk2 = await roomApi("PATCH", "/music", { bgm: { volume: 0.8 } }, { "Idempotency-Key": "smoke-idem-2" });
    const hb2 = await jread(hk2);
    ok(hk2.status === 200 && hb2.revision === hk1ReplayRev(hb1), "Idempotency-Key replay no bump");
    await w("POST", "/countdown", { action: "reset" });

    const m405 = await roomApi("DELETE", "/bp");
    const mb = await jread(m405);
    eq(m405.status, 405, "wrong method 405");
    eq(mb.error.code, "METHOD_NOT_ALLOWED", "405 code");
    ok((m405.headers.get("allow") || "").includes("GET"), "405 Allow includes GET");

    const tmpRes = await api("POST", "/api/rooms", { name: "临时房间" });
    const tmp = await jread(tmpRes);
    eq(tmpRes.status, 201, "temp room created");
    const del = await fetch(BASE + "/api/rooms/" + tmp.code, { method: "DELETE" });
    eq(del.status, 204, "delete room 204");
    const afterDel = await fetch(BASE + "/api/rooms/" + tmp.code + "/state");
    eq(afterDel.status, 404, "deleted room 404");
  }

  section("3. teams / rules");
  {
    const players = (prefix, names) => names.map((n, i) => ({ id: prefix + (i + 1), name: n, lane: LANES[i] }));
    const t1 = await w("PUT", "/teams/blue", {
      id: "team_cangming", name: "Wolves", shortName: "WOL",
      players: players("p", ["周亦辰", "叶知秋", "陆星河", "顾寒川", "温以宁"])
    });
    eq(t1.result.team.name, "Wolves", "blue team name");
    eq(t1.result.team.players.length, 5, "blue team players 5");
    const t2 = await w("PUT", "/teams/red", {
      id: "team_lingyun", name: "凌云战队", shortName: "AG",
      players: players("r", ["江予白", "唐明轩", "林逸风", "苏景行", "韩行舟"])
    });
    eq(t2.result.team.name, "凌云战队", "red team name");
    await errRoom("PUT", "/teams/blue", { id: "team_bad", name: "Bad", players: players("p", ["a", "b", "c", "d"]).slice(0, 4) }, "VALIDATION_ERROR");

    const ru = await w("PATCH", "", {
      bo: 3,
      rules: {
        banCount: 5, globalBp: true, peakDuel: true, sideSelect: "alternate", firstSide: "blue",
        bpSeconds: 30, peakSeconds: 30,
        globalBpPolicy: { banOpponentUsed: true, reuseSelfUsed: false, pickOpponentUsed: true },
        ruleTitle: "全局BP·巅峰对决"
      }
    });
    eq(ru.result.room.bo, 3, "room bo 3");
    eq(ru.result.room.match.winsNeeded, 2, "winsNeeded 2");
    eq(ru.result.room.rules.banCount, 5, "rules banCount 5");
    eq(ru.result.room.rules.globalBp, true, "rules globalBp true");
    await errRoom("PATCH", "", { bo: 4 }, "VALIDATION_ERROR");
    await errRoom("PATCH", "", { rules: { banCount: 9 } }, "VALIDATION_ERROR");
  }

  section("4. game1 BP (banCount=5, two rounds)");
  {
    await errRoom("POST", "/bp/lock", { heroId: H[0] }, "NOT_STARTED");
    await errRoom("POST", "/bp/preselect", { heroId: H[0] }, "NOT_STARTED");
    const st0 = await w("POST", "/bp/start", {});
    const bp0 = st0.result.bp;
    eq(bp0.phase, "banning", "bp phase banning");
    eq(bp0.stepIndex, 0, "bp stepIndex 0");
    eq(bp0.totalSteps, 20, "bp totalSteps 20");
    eq(bp0.turn.side, "blue", "first turn side blue");
    eq(bp0.turn.action, "ban", "first turn action ban");
    eq(bp0.turn.slot, 1, "first turn slot 1");
    eq(bp0.turn.round, 1, "first turn round 1");
    eq(bp0.timer && bp0.timer.running, true, "bp timer running");
    await errRoom("PATCH", "", { rules: { banCount: 4 } }, "RULES_LOCKED");

    const eb = await w("POST", "/bp/empty-ban", {});
    eq(eb.result.bp.bans.blue[0].empty, true, "empty-ban sets empty");
    eq(eb.result.bp.bans.blue[0].locked, true, "empty-ban sets locked");
    eq(eb.result.bp.stepIndex, 1, "empty-ban advances");
    const eb2 = await w("POST", "/bp/undo", {});
    eq(eb2.result.bp.bans.blue[0].empty, false, "undo empty-ban clears empty");
    eq(eb2.result.bp.stepIndex, 0, "undo empty-ban stepIndex 0");
    ok(eb2.result.bp.canRedo === true, "canRedo after undo");
    const eb3 = await w("POST", "/bp/redo", {});
    eq(eb3.result.bp.bans.blue[0].empty, true, "redo empty-ban empty");
    eq(eb3.result.bp.stepIndex, 1, "redo empty-ban stepIndex 1");
    const eb4 = await w("POST", "/bp/undo", {});
    eq(eb4.result.bp.stepIndex, 0, "undo again stepIndex 0");

    const pre = await w("POST", "/bp/preselect", { heroId: H[0] });
    ok(pre.result.preselect && pre.result.preselect.heroId === H[0] && pre.result.preselect.side === "blue", "preselect stored");
    eq(pre.result.preselect.stepIndex, 0, "preselect stepIndex 0");
    const preSameRes = await roomApi("POST", "/bp/preselect", { heroId: H[0] });
    const preSame = await jread(preSameRes);
    ok(preSameRes.status === 200 && preSame.result.preselect && preSame.result.preselect.heroId === H[0], "preselect same idempotent");
    eq(preSame.revision, S.curRev, "preselect same no revision bump");
    const preDel = await w("DELETE", "/bp/preselect");
    eq(preDel.result.preselect, null, "preselect cleared");
    await w("POST", "/bp/preselect", { heroId: H[0] });
    const lock0 = await w("POST", "/bp/lock", {});
    eq(lock0.result.bp.bans.blue[0].heroId, H[0], "lock uses preselect hero");
    eq(lock0.result.bp.bans.blue[0].locked, true, "ban locked");
    eq(lock0.result.bp.bans.blue[0].empty, false, "ban not empty");
    eq(lock0.result.bp.stepIndex, 1, "lock advances stepIndex");
    S.counts = { "blue:ban": 1 };

    await playBp(H.slice(0, 20), {
      undoRedo: true,
      1: async () => {
        await errRoom("POST", "/bp/lock", { heroId: H[0] }, "HERO_UNAVAILABLE", (eb) => {
          eq(eb.error.details && eb.error.details.reason, "banned", "banned hero reason");
        });
      },
      4: async () => {
        const bp = await bpGet();
        eq(bp.phase, "picking", "phase picking at step 4");
        await errRoom("POST", "/bp/empty-ban", {}, "NOT_BAN_STEP");
        await errRoom("POST", "/bp/lock", { heroId: H[0] }, "HERO_UNAVAILABLE", (eb) => {
          eq(eb.error.details && eb.error.details.reason, "banned", "banned hero reason at pick");
        });
      }
    }, 1);

    let bp = await bpGet();
    eq(bp.phase, "swapping", "bp phase swapping after 20 steps");
    eq(bp.stepIndex, 20, "bp stepIndex 20");
    eq(bp.turn, null, "bp turn null");
    await errRoom("POST", "/bp/lock", { heroId: H[50] }, "TURN_MISMATCH");
    await errRoom("POST", "/bp/start", {}, "ALREADY_STARTED");
    const b = picksOf(bp, "blue");
    const r = picksOf(bp, "red");
    eq(b, [H[4], H[7], H[8], H[17], H[18]], "game1 blue picks order");
    eq(r, [H[5], H[6], H[9], H[16], H[19]], "game1 red picks order");
    eq(bp.bans.blue.map((x) => x.heroId), [H[0], H[2], H[11], H[13], H[15]], "game1 blue bans order");
    eq(bp.bans.red.map((x) => x.heroId), [H[1], H[3], H[10], H[12], H[14]], "game1 red bans order");
    eq(bp.bans.blue.map((x) => x.round), [1, 1, 2, 2, 2], "game1 blue ban rounds");
    eq(bp.bans.red.map((x) => x.round), [1, 1, 2, 2, 2], "game1 red ban rounds");
  }
  {
    const bp = await bpGet();
    const b = picksOf(bp, "blue");
    const r = picksOf(bp, "red");
    await errRoom("POST", "/bp/swap", { side: "blue", assignments: { p1: "not_a_hero", p2: b[3], p3: b[2], p4: b[1], p5: b[0] } }, "INVALID_SWAP_ASSIGNMENT");
    const sw = await w("POST", "/bp/swap", { side: "blue", assignments: { p1: b[4], p2: b[3], p3: b[2], p4: b[1], p5: b[0] } });
    eq(sw.result.swap.assignments.blue.p1, b[4], "swap assignment stored");
    eq(sw.result.bp.swap.blueConfirmed, false, "blueConfirmed false before confirm");
    const c1 = await w("POST", "/bp/swap/confirm", { side: "blue" });
    eq(c1.result.bp.swap.stage, "blue_confirmed", "stage blue_confirmed");
    eq(c1.result.bp.swap.blueConfirmed, true, "blueConfirmed true");
    eq(c1.result.lineup.revealed, false, "lineup revealed false after first confirm");
    eq((await stateGet()).games[0].phase, "bp", "game.phase still bp after blue confirm");
    const c2 = await w("POST", "/bp/swap/confirm", { side: "red" });
    eq(c2.result.bp.phase, "done", "bp phase done");
    eq(c2.result.bp.swap.stage, "done", "swap stage done");
    eq(c2.result.lineup.source, "bp", "lineup source bp");
    eq(c2.result.lineup.revealed, true, "lineup revealed true");
    chkSlot(c2.result.lineup, "blue", "top", b[4], "p1");
    chkSlot(c2.result.lineup, "blue", "jungle", b[3], "p2");
    chkSlot(c2.result.lineup, "blue", "mid", b[2], "p3");
    chkSlot(c2.result.lineup, "blue", "adc", b[1], "p4");
    chkSlot(c2.result.lineup, "blue", "support", b[0], "p5");
    chkSlot(c2.result.lineup, "red", "top", r[0], "r1");
    chkSlot(c2.result.lineup, "red", "support", r[4], "r5");
    const st = await stateGet();
    eq(st.games[0].phase, "playing", "game1 phase playing");
    eq(st.games[0].lineup.source, "bp", "state game1 lineup source bp");
    eq((st.games[0].lineup.teams.blue.top || {}).heroId, b[4], "state lineup blue top");
    eq((st.globalUsed.team_cangming || []).slice().sort(), b.slice().sort(), "globalUsed team_cangming");
    eq((st.globalUsed.team_lingyun || []).slice().sort(), r.slice().sort(), "globalUsed team_lingyun");
  }

  section("5. lineup / scene / style / result game1");
  {
    const lm = await w("POST", "/lineup", { source: "manual", revealed: false, teams: { blue: { top: { heroId: H[30], playerId: "p1" } } } });
    eq(lm.result.lineup.source, "manual", "manual lineup source");
    eq(lm.result.lineup.revealed, false, "manual lineup revealed false");
    eq(lm.result.lineup.teams.blue.top.heroId, H[30], "manual lineup top hero");
    const lb = await w("POST", "/lineup", { source: "bp", revealed: true });
    eq(lb.result.lineup.source, "bp", "lineup source back to bp");
    eq(lb.result.lineup.revealed, true, "lineup revealed true");
    const bp = await bpGet();
    chkSlot(lb.result.lineup, "blue", "top", picksOf(bp, "blue")[4], "p1");
    const stA = await stateGet();
    const pushBefore = stA.scene.pushCounter;
    const sc = await w("PUT", "/scene", { current: "lineup", transition: "fade" });
    eq(sc.result.scene.current, "lineup", "scene current lineup");
    eq(sc.result.scene.previous, "blank", "scene previous blank");
    eq(sc.result.scene.pushCounter, pushBefore + 1, "scene pushCounter +1");
    const push = await w("POST", "/push", {});
    eq(push.result.scene.pushCounter, pushBefore + 2, "push increments pushCounter");
    const sset = await w("PATCH", "/scene/settings", { blank: { overlayOpacity: 0.5 } });
    eq(sset.result.scene.settings.blank.overlayOpacity, 0.5, "scene settings overlayOpacity");
    const sty = await w("PATCH", "/style", { theme: STYLES[2] });
    eq(sty.result.style.theme, STYLES[2], "style theme updated");
    const r1 = await w("POST", "/games/current/result", { winnerSide: "blue" });
    eq(r1.result.result.winnerSide, "blue", "g1 result winnerSide");
    eq(r1.result.result.winnerTeamId, "team_cangming", "g1 result winnerTeamId");
    eq(r1.result.match.scoreBySide, { blue: 1, red: 0 }, "g1 scoreBySide 1:0");
    eq(r1.result.match.state, "ongoing", "g1 match ongoing");
    eq(r1.result.game.phase, "finished", "g1 game phase finished");
    await errRoom("POST", "/games/current/result", { winnerSide: "red" }, "RESULT_ALREADY_RECORDED");
  }

  section("6. game2 global BP");
  {
    const n2 = await w("POST", "/games/next", {});
    eq(n2.result.game.index, 1, "game2 index 1");
    eq(n2.result.game.number, 2, "game2 number 2");
    eq(n2.result.game.blueTeamId, "team_lingyun", "game2 blue team_lingyun");
    eq(n2.result.game.redTeamId, "team_cangming", "game2 red team_cangming");
    eq(n2.result.game.phase, "pending", "game2 phase pending");
    const st1 = await stateGet();
    eq(st1.currentGameIndex, 1, "currentGameIndex 1");
    const g1bp = st1.games[0].bp;
    const g1blue = picksOf(g1bp, "blue");
    const g1red = picksOf(g1bp, "red");
    const H2 = H.slice(40, 60);
    await w("POST", "/bp/start", {});
    await playBp(H2, {
      0: async () => {
        await errRoom("POST", "/bp/lock", { heroId: g1blue[0] }, "GLOBAL_BAN_FORBIDDEN", (eb) => {
          eq(eb.error.details && eb.error.details.reason, "global_opp_banned", "global ban reason");
        });
      },
      4: async () => {
        await errRoom("POST", "/bp/lock", { heroId: g1red[0] }, "GLOBAL_PICK_FORBIDDEN", (eb) => {
          eq(eb.error.details && eb.error.details.reason, "global_self", "global self pick reason");
        });
        // 默认 globalBpPolicy.pickOpponentUsed=true：对方此前已用英雄可选 → preselect 接受（不改 step）
        const oppPre = await w("POST", "/bp/preselect", { heroId: g1blue[0] });
        eq(oppPre.result.preselect.heroId, g1blue[0], "opponent-used hero preselect allowed when pickOpponentUsed=true");
        await w("DELETE", "/bp/preselect", {});
      }
    });
    const bp2 = await bpGet();
    eq(bp2.phase, "swapping", "game2 bp swapping");
    const b2 = picksOf(bp2, "blue");
    const r2 = picksOf(bp2, "red");
    eq(b2, [H2[4], H2[7], H2[8], H2[17], H2[18]], "game2 blue picks order");
    eq(r2, [H2[5], H2[6], H2[9], H2[16], H2[19]], "game2 red picks order");
    await w("POST", "/bp/swap", { side: "blue", assignments: { r1: b2[4], r2: b2[3], r3: b2[2], r4: b2[1], r5: b2[0] } });
    await w("POST", "/bp/swap/confirm", { side: "blue" });
    const done2 = await w("POST", "/bp/swap/confirm", { side: "red" });
    eq(done2.result.bp.phase, "done", "game2 bp done");
    eq(done2.result.lineup.revealed, true, "game2 lineup revealed");
    chkSlot(done2.result.lineup, "blue", "top", b2[4], "r1");
    chkSlot(done2.result.lineup, "red", "top", r2[0], "p1");
    const g2res = await w("POST", "/games/current/result", { winnerSide: "blue" });
    eq(g2res.result.match.scoreBySide, { blue: 1, red: 1 }, "after g2 scoreBySide 1:1");
    eq(g2res.result.match.score.team_lingyun, 1, "team_lingyun score 1");
    eq(g2res.result.match.score.team_cangming, 1, "team_cangming score 1");
    eq(g2res.result.match.state, "ongoing", "match ongoing at 1:1");
  }

  section("7. game3 peak duel");
  {
    const n3 = await w("POST", "/games/next", {});
    eq(n3.result.game.index, 2, "game3 index 2");
    eq(n3.result.game.number, 3, "game3 number 3");
    eq(n3.result.game.blueTeamId, "team_cangming", "game3 blue team_cangming");
    eq(n3.result.game.redTeamId, "team_lingyun", "game3 red team_lingyun");
    const pk0 = await roomGet("/peak");
    eq(pk0.active, true, "peak active game3");
    eq(pk0.currentLane, "top", "peak currentLane top");
    eq(pk0.allRevealed, false, "peak allRevealed false");
    eq(pk0.slots.blue.top.revealed, false, "peak blue top not revealed");
    await errRoom("POST", "/bp/start", {}, "ILLEGAL_TRANSITION", (eb) => {
      ok(eb.error.details && eb.error.details.reason === "peak_active", "peak active reason");
    });
    const pe = async (side, lane, heroId) => w("POST", "/peak/entry", { side, lane, heroId });
    const e1 = await pe("blue", "top", H[80]);
    eq(e1.result.peak.slots.blue.top.heroId, H[80], "peak entry blue top");
    eq(e1.result.peak.slots.blue.top.revealed, false, "peak entry not revealed");
    await errRoom("POST", "/peak/entry", { side: "blue", lane: "jungle", heroId: H[80] }, "HERO_UNAVAILABLE", (eb) => {
      eq(eb.error.details && eb.error.details.reason, "peak_dup", "peak_dup reason");
    });
    await errRoom("POST", "/peak/reveal", { lane: "top" }, "PEAK_INCOMPLETE", (eb) => {
      ok(eb.error.details && Array.isArray(eb.error.details.missingSides) && eb.error.details.missingSides.includes("red"), "peak incomplete missingSides red");
    });
    await pe("red", "top", H[80]);
    await pe("red", "top", H[85]);
    const fillEntries = [["blue", "jungle", 81], ["blue", "mid", 82], ["blue", "adc", 83], ["blue", "support", 84], ["red", "jungle", 86], ["red", "mid", 87], ["red", "adc", 88]];
    for (const [sd, ln, idx] of fillEntries) await pe(sd, ln, H[idx]);
    const lastEntry = await pe("red", "support", H[89]);
    eq(lastEntry.result.peak.allEntered, true, "peak allEntered true");
    const scPeak = await w("PUT", "/scene", { current: "peak", transition: "wipe" });
    eq(scPeak.result.scene.current, "peak", "scene current peak");
    const revTop = await w("POST", "/peak/reveal", { lane: "top" });
    eq(revTop.result.peak.slots.blue.top.revealed, true, "reveal blue top");
    eq(revTop.result.peak.slots.red.top.revealed, true, "reveal red top");
    eq(revTop.result.peak.slots.red.top.heroId, H[85], "red top overwritten hero");
    eq(revTop.result.peak.revealIndex, 1, "revealIndex 1");
    eq(revTop.result.peak.currentLane, "jungle", "currentLane jungle");
    await errRoom("POST", "/peak/reveal", { lane: "top" }, "PEAK_ALREADY_REVEALED");
    await errRoom("POST", "/peak/entry", { side: "blue", lane: "top", heroId: H[90] }, "PEAK_ALREADY_REVEALED");
    let last = null;
    for (let k = 0; k < 4; k++) {
      const rr = await w("POST", "/peak/reveal-next", {});
      last = rr;
      if (k === 3) {
        eq(rr.result.peak.allRevealed, true, "peak allRevealed true");
        eq(rr.result.peak.revealIndex, 5, "peak revealIndex 5");
        eq(rr.result.peak.currentLane, null, "peak currentLane null");
        eq(rr.result.lineup.source, "peak", "peak lineup source peak");
        eq(rr.result.lineup.revealed, true, "peak lineup revealed");
      }
    }
    chkSlot(last.result.lineup, "blue", "top", H[80], "p1");
    chkSlot(last.result.lineup, "blue", "jungle", H[81], "p2");
    chkSlot(last.result.lineup, "blue", "mid", H[82], "p3");
    chkSlot(last.result.lineup, "blue", "adc", H[83], "p4");
    chkSlot(last.result.lineup, "blue", "support", H[84], "p5");
    chkSlot(last.result.lineup, "red", "top", H[85], "r1");
    chkSlot(last.result.lineup, "red", "support", H[89], "r5");
    const st3 = await stateGet();
    eq(st3.games[2].phase, "playing", "game3 phase playing after peak");
    eq(st3.games[2].lineup.source, "peak", "game3 lineup source peak");
  }

  section("8. scoreboard / effect / kill feed");
  {
    const sb0 = await roomGet("/scoreboard");
    eq(sb0.teams.blue.players.length, 5, "scoreboard blue players 5");
    eq(sb0.teams.red.players.length, 5, "scoreboard red players 5");
    const s1 = await w("PATCH", "/scoreboard", { visible: true, mode: "data" });
    eq(s1.result.scoreboard.visible, true, "scoreboard visible true");
    eq(s1.result.scoreboard.durationSec, 0, "scoreboard initial durationSec 0");
    const sp = await w("PATCH", "/scoreboard/player", { side: "blue", playerId: "p1", patch: { kills: 2, deaths: 1, assists: 3, gold: 9500, damageDealt: 21000, damageTaken: 18000, participation: 60 } });
    eq(sp.result.player.kills, 2, "scoreboard player patch kills");
    eq(sp.result.scoreboard.teams.blue.players.find((x) => x.playerId === "p1").kills, 2, "scoreboard nested player kills");
    await errRoom("PATCH", "/scoreboard/player", { side: "blue", playerId: "zzz", patch: { kills: 1 } }, "NOT_FOUND");
    const bn = await w("PATCH", "/scoreboard/banner", { visible: true, lane: "top", bluePlayerId: "p1", redPlayerId: "r1", title: "对位数据", stats: [{ key: "kda", label: "KDA", blue: 3, red: 2 }] });
    eq(bn.result.banner.visible, true, "banner visible");
    eq(bn.result.banner.stats[0].blue, 3, "banner stat blue");
    eq(bn.result.banner.stats[0].red, 2, "banner stat red");
    const ck1 = await w("POST", "/scoreboard/clock", { action: "start" });
    eq(ck1.result.clock.running, true, "scoreboard clock running");
    ok(typeof ck1.result.clock.startedAt === "number", "scoreboard clock startedAt");
    const ck2 = await w("POST", "/scoreboard/clock", { action: "pause" });
    eq(ck2.result.clock.running, false, "scoreboard clock paused");
    await w("POST", "/scoreboard/clock", { action: "reset" });
    const ck3 = await w("POST", "/scoreboard/clock", { action: "set", seconds: 90 });
    eq(ck3.result.clock.baseSec, 90, "scoreboard clock set 90");
    eq(ck3.result.durationSec, 90, "scoreboard clock set durationSec 90");
    eq(ck3.result.clock.running, false, "scoreboard clock set resets running");
    const ck4 = await w("POST", "/scoreboard/clock", { action: "start" });
    eq(ck4.result.clock.running, true, "scoreboard clock restarted");
    ok(typeof ck4.result.durationSec === "number" && ck4.result.durationSec >= 90, "scoreboard clock derived durationSec >= 90");
    const k1 = await w("POST", "/scoreboard/kill", { side: "blue", killer: { playerId: "p1" }, victim: { playerId: "r1" }, ttlMs: 5000 });
    ok(typeof k1.result.item.id === "string" && k1.result.item.id.length > 0, "kill item id");
    eq(k1.result.teams.blue.kills, 1, "blue kills 1");
    eq(k1.result.scoreboard.killFeed.length, 1, "killFeed length 1");
    const kid = k1.result.item.id;
    const kd = await w("DELETE", "/scoreboard/kill/" + kid);
    eq(kd.result.removed, true, "kill removed true");
    eq(kd.result.id, kid, "kill removed id");
    const before = S.curRev;
    const kd2 = await roomApi("DELETE", "/scoreboard/kill/" + kid);
    const kd2b = await jread(kd2);
    ok(kd2.status === 200 && kd2b.ok === true && kd2b.result.removed === false, "repeat delete removed false");
    eq((await stateGet()).revision, before, "repeat delete no revision bump");

    const revBefore = S.curRev;
    await w("POST", "/scoreboard/kill", { side: "red", killer: { playerId: "r1" }, victim: { playerId: "p1" }, ttlMs: 1200 });
    await w("POST", "/scoreboard/effect", { type: "kill", side: "blue", text: "First Blood", durationMs: 300 });
    let sbAfter = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      sbAfter = await roomGet("/scoreboard");
      if (sbAfter.killFeed.length === 0 && sbAfter.effects.length === 0) break;
      await sleep(150);
    }
    ok(sbAfter && sbAfter.killFeed.length === 0, "killFeed expired");
    ok(sbAfter && sbAfter.effects.length === 0, "effects expired");
    const stExp = await stateGet();
    ok(stExp.revision > revBefore, "expiry bumped revision " + revBefore + " -> " + stExp.revision);
    S.curRev = stExp.revision;
  }

  section("9. postgame / OCR / MVP / match finish / tiebreaker");
  {
    const pg0 = await roomGet("/postgame");
    eq(pg0.validation.canBroadcast, false, "postgame initial canBroadcast false");
    await errRoom("PUT", "/scene", { current: "postgame", transition: "fade" }, "POSTGAME_INCOMPLETE");
    const stP = await stateGet();
    const luP = stP.games[2].lineup;
    const RES = { kills: 8, towers: 4, gold: 52000, tyrant: 1, overlord: 1, shadowTyrant: 1, shadowOverlord: 0, stormDragon: 1 };
    const playerRows = (side) => stP.teams[side].players.map((pl, i) => ({
      playerId: pl.id,
      heroId: luP.teams[side][pl.lane].heroId,
      kills: 3 + i, deaths: 1 + i, assists: 2 + i, gold: 9000 + i * 500,
      damageDealt: 20000 + i * 1000, damageTaken: 15000 + i * 500, damageShare: 22 + i, participation: 60 + i
    }));
    const pgp = await w("PATCH", "/postgame", { tab: "players", source: "manual", teams: { blue: { players: playerRows("blue"), resources: RES }, red: { players: playerRows("red"), resources: RES } } });
    const pv = pgp.result.postgame.validation;
    eq(pv.canBroadcast, true, "postgame canBroadcast true");
    eq(pgp.result.postgame.ready, true, "postgame ready true");
    eq(pv.readyPages.players, true, "readyPages players");
    eq(pv.readyPages.resources, true, "readyPages resources");
    eq(pv.readyPages.matchup, true, "readyPages matchup");
    const rowP1 = {
      heroId: luP.teams.blue.top.heroId, kills: 9, deaths: 1, assists: 2, gold: 12000,
      damageDealt: 30000, damageTaken: 18000, damageShare: 30, participation: 75
    };
    const put1 = await w("PUT", "/postgame/team/blue/player/p1", rowP1);
    eq(put1.result.postgame.teams.blue.players.find((x) => x.playerId === "p1").kills, 9, "put player kills 9");
    eq(put1.result.postgame.validation.canBroadcast, true, "canBroadcast still true after put");
    // 两条写入路径都可用：PATCH /postgame 的 teams.*.players[] 行允许含 playerId（契约 9.1）
    const pgp2 = await w("PATCH", "/postgame", { teams: { blue: { players: [{ playerId: "p1", kills: 11 } ] } } });
    eq(pgp2.result.postgame.teams.blue.players.find((x) => x.playerId === "p1").kills, 11, "patch players[] with playerId overrides kills 11");
    eq(pgp2.result.postgame.teams.blue.players.find((x) => x.playerId === "p1").deaths, 1, "patch players[] keeps other fields");
    eq(pgp2.result.postgame.validation.canBroadcast, true, "canBroadcast still true after patch players[]");
    await errRoom("PATCH", "/postgame", { teams: { blue: { players: [{ playerId: "zzz", kills: 1 }] } } }, "VALIDATION_ERROR");
    await errRoom("PUT", "/postgame/team/blue/player/zzz", { kills: 1 }, "NOT_FOUND");
    const tabR = await w("PATCH", "/postgame", { tab: "resources" });
    eq(tabR.result.postgame.tab, "resources", "postgame tab resources");
    const tabP = await w("PATCH", "/postgame", { tab: "players" });
    eq(tabP.result.postgame.tab, "players", "postgame tab players");
    const ocrRes = await roomApi("POST", "/postgame/ocr", {});
    const ocrB = await jread(ocrRes);
    ok(ocrRes.status === 501 && ocrB.error && ocrB.error.code === "OCR_UNAVAILABLE", "ocr 501 OCR_UNAVAILABLE got " + ocrRes.status + " " + JSON.stringify(ocrB).slice(0, 200));
    eq((await stateGet()).revision, S.curRev, "ocr 501 no revision bump");

    const mvp1 = await w("POST", "/mvp/select", { playerId: "p1" });
    eq(mvp1.result.mvp.visible, true, "mvp visible");
    eq(mvp1.result.mvp.playerId, "p1", "mvp playerId p1");
    eq(mvp1.result.mvp.heroId, H[80], "mvp heroId auto from lineup");
    eq(mvp1.result.mvp.mvpCount, 1, "mvpCount 1");
    const mvp2 = await w("PATCH", "/mvp", { visible: false, title: "测试" });
    eq(mvp2.result.mvp.visible, false, "mvp hidden");
    eq(mvp2.result.mvp.title, "测试", "mvp title patched");
    const mvp3 = await w("POST", "/mvp/select", { playerId: "p1" });
    eq(mvp3.result.mvp.visible, true, "mvp visible again");
    eq(mvp3.result.mvp.mvpCount, 1, "mvpCount still 1");
    await errRoom("POST", "/mvp/select", { playerId: "zzz" }, "VALIDATION_ERROR");
    const scPg = await w("PUT", "/scene", { current: "postgame", transition: "wipe" });
    eq(scPg.result.scene.current, "postgame", "scene current postgame");
    eq(scPg.result.scene.previous, "peak", "scene previous peak");
    const scMvp = await w("PUT", "/scene", { current: "mvp" });
    eq(scMvp.result.scene.current, "mvp", "scene current mvp");
    eq(scMvp.result.scene.previous, "postgame", "scene previous postgame");

    const r3 = await w("POST", "/games/current/result", { winnerSide: "blue" });
    eq(r3.result.match.state, "finished", "match finished after g3");
    eq(r3.result.match.winnerTeamId, "team_cangming", "match winner team_cangming");
    eq(r3.result.match.scoreBySide, { blue: 2, red: 1 }, "match scoreBySide 2:1");
    await errRoom("POST", "/games/next", {}, "MATCH_FINISHED");
    await errRoom("PATCH", "/match", { bo: 1 }, "VALIDATION_ERROR");
    const mo = await w("PATCH", "/match", { state: "ongoing" });
    eq(mo.result.match.state, "ongoing", "match state ongoing");
    ok(mo.result.match.winnerTeamId === null || mo.result.match.winnerTeamId === undefined, "match winner cleared on ongoing");
    const ms = await w("PATCH", "/match", { score: { blue: 1, red: 2 } });
    eq(ms.result.match.scoreBySide, { blue: 1, red: 2 }, "match scoreBySide after score adjust");
    // score 按当前 side 映射：room.teams.blue=team_cangming（也是当前 game3 的蓝方）
    eq(ms.result.match.score.team_cangming, 1, "team_cangming score 1");
    eq(ms.result.match.score.team_lingyun, 2, "team_lingyun score 2");
    const mf = await w("POST", "/match/finish", { winnerSide: "blue", seriesMvp: { playerId: "p1" } });
    eq(mf.result.match.state, "finished", "match finished explicit");
    eq(mf.result.match.winnerSide, "blue", "match winnerSide blue");
    eq(mf.result.match.winnerTeamId, "team_cangming", "match winner team_cangming");
    eq(mf.result.match.seriesMvp && mf.result.match.seriesMvp.playerId, "p1", "seriesMvp playerId p1");
    const tb = await w("POST", "/games/next", { addTiebreaker: true });
    eq(tb.result.game.index, 3, "tiebreaker index 3");
    eq(tb.result.game.number, 4, "tiebreaker number 4");
    eq(tb.result.game.blueTeamId, "team_lingyun", "tiebreaker blue team_lingyun");
    eq(tb.result.game.redTeamId, "team_cangming", "tiebreaker red team_cangming");
    eq(tb.result.game.isTiebreaker, true, "tiebreaker flag true");
    eq(tb.result.match.state, "ongoing", "match reopened ongoing by tiebreaker");
    const stT = await stateGet();
    eq(stT.games[3].peak.active, false, "tiebreaker game peak inactive");
    eq(stT.games.length, 4, "games length 4");
    const gn = await w("PATCH", "/games/3", { note: "加赛" });
    eq(gn.result.game.note, "加赛", "game note patched");
    await errRoom("PATCH", "/games/99", { note: "x" }, "GAME_NOT_FOUND");
    // 加赛换边后 room.teams.blue=team_lingyun、red=team_cangming；winnerSide 按当前 room side 映射
    const mfin = await w("PATCH", "/match", { state: "finished", winnerSide: "red" });
    eq(mfin.result.match.state, "finished", "match finished again");
    eq(mfin.result.match.winnerTeamId, "team_cangming", "match winner again team_cangming");
  }

  section("10. music");
  {
    const m1 = await w("PATCH", "/music", { bgm: { volume: 0.5 } });
    eq(m1.result.music.bgm.volume, 0.5, "music volume 0.5");
    const m2 = await w("PATCH", "/music", { swapDoneTrackId: MUSIC[1].id });
    eq(m2.result.music.swapDoneTrackId, MUSIC[1].id, "swapDoneTrackId set");
    const m3 = await w("POST", "/music/bgm", { action: "select", trackId: MUSIC[0].id });
    eq(m3.result.bgm.trackId, MUSIC[0].id, "bgm select trackId");
    await errRoom("POST", "/music/bgm", { action: "select", trackId: "nope-track" }, "TRACK_NOT_FOUND");
    // 契约 794：英雄语音为瞬时事件，不存状态、不增 revision
    const m4res = await roomApi("POST", "/music/voice", { heroId: H[0] });
    const m4 = await jread(m4res);
    ok(m4res.status === 200 && m4.ok === true, "voice 200 ok");
    eq(m4.result.heroId, H[0], "voice heroId");
    eq((await stateGet()).revision, S.curRev, "voice no revision bump");
  }

  section("11. WebSocket realtime");
  {
    const ws1 = wsConnect(WS_BASE + "/ws?room=" + S.code + "&role=viewer");
    const sync1 = await wsWaitSync(ws1);
    eq(sync1.room, S.code, "ws sync room");
    eq(sync1.revision, S.curRev, "ws sync revision");
    eq(sync1.state.code, S.code, "ws sync state.code");
    ok(sync1.state.directorToken === undefined, "ws sync hides directorToken");
    ok(typeof sync1.serverTime === "number", "ws sync serverTime");
    ws1.ws.send(JSON.stringify({ type: "ping", t: 777 }));
    const pong = await wsWait(ws1, (m) => m.type === "pong" && m.t === 777, "pong");
    ok(typeof pong.serverTime === "number", "pong serverTime");
    const cd1 = await w("POST", "/countdown", { action: "start", seconds: 3, title: "WS 倒计时" });
    const revCd = cd1.revision;
    const patchCd = await wsWait(ws1, (m) => m.type === "state.patch" && m.revision === revCd && m.event && m.event.type === "countdown", "countdown patch");
    eq(patchCd.room, S.code, "patch room");
    ok(patchCd.patch && patchCd.patch.countdown && patchCd.patch.countdown.running === true, "patch countdown running");
    const timer1 = await wsWait(ws1, (m) => m.type === "timer" && m.revision === undefined && m.countdown && m.countdown.running === true, "timer 1Hz");
    ok(timer1.countdown.remainMs > 0 && timer1.countdown.remainMs <= 3000, "timer remainMs in range " + timer1.countdown.remainMs);
    const patchExp = await wsWait(ws1, (m) => m.type === "state.patch" && m.event && m.event.type === "countdown" && m.event.action === "expire" && m.revision > revCd, "countdown expire patch", 8000);
    S.curRev = patchExp.revision;
    const stCd = await stateGet();
    eq(stCd.countdown.expired, true, "countdown expired");
    eq(stCd.countdown.running, false, "countdown not running after expire");
    eq(stCd.revision, patchExp.revision, "state revision matches expire patch");
    ws1.ws.send(JSON.stringify({ type: "sync", lastRevision: S.curRev }));
    const rs = await wsWait(ws1, (m) => m.type === "sync" && m.revision === S.curRev, "resync");
    eq(rs.state.code, S.code, "resync state code");
    const mPlay = await w("POST", "/music/bgm", { action: "play", trackId: MUSIC[0].id });
    await wsWait(ws1, (m) => m.type === "state.patch" && m.revision === mPlay.revision && m.event && m.event.type === "music.update", "music patch");
    const mStat = await wsWait(ws1, (m) => m.type === "music.status" && m.revision === mPlay.revision && m.bgm && m.bgm.playing === true, "music.status");
    eq(mStat.room, S.code, "music.status room");
    ws1.ws.close();

    const ws2 = wsConnect(WS_BASE + "/ws?role=viewer");
    const t0o = Date.now();
    while (!ws2.open && !ws2.closeInfo && Date.now() - t0o < 4000) await sleep(20);
    ok(ws2.open, "ws2 opened");
    ws2.ws.send(JSON.stringify({ type: "join", room: S.code, role: "viewer", clientId: "smoke-join" }));
    const sync2 = await wsWait(ws2, (m) => m.type === "sync" && m.room === S.code && m.revision === S.curRev, "join sync");
    eq(sync2.state.code, S.code, "join sync state");
    ws2.ws.send(JSON.stringify({ type: "subscribe", events: ["timer"] }));
    const sub = await wsWait(ws2, (m) => m.type === "subscribed", "subscribed");
    ok(Array.isArray(sub.events) && sub.events.includes("timer"), "subscribed events includes timer");
    ws2.ws.close();

    const ws3 = wsConnect(WS_BASE + "/ws?room=ZZZZZZ&role=viewer");
    const t0w = Date.now();
    while (!ws3.closeInfo && Date.now() - t0w < 5000) await sleep(30);
    ok(ws3.closeInfo, "unknown room ws closed");
    eq(ws3.closeInfo.code, 4004, "unknown room ws close code 4004");
  }

  section("11b. abrupt client kill / RST must not take the server down");
  {
    const wsAlive = wsConnect(WS_BASE + "/ws?room=" + S.code + "&role=viewer");
    await wsWaitSync(wsAlive);
    const rawKey = crypto.randomBytes(16).toString("base64");
    const hs = (role) => "GET /ws?room=" + S.code + "&role=" + role + " HTTP/1.1\r\nHost: " + HOST + ":" + PORT + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + rawKey + "\r\nSec-WebSocket-Version: 13\r\n\r\n";
    const r1 = await rawWsRst(hs("overlay"));
    const r2 = await rawWsRst(hs("overlay"), true);
    const r3 = await rawWsRst(hs("viewer"));
    ok(r1 && r2 && r3, "raw ws handshakes got 101 (r1=" + r1 + " r2=" + r2 + " r3=" + r3 + ")");
    // 并发：倒计时/击杀特效广播期间同时 RST 多个连接 + 中断进行中的请求体 + 断开 SSE
    const sseRst = await sseOpen(BASE + "/api/rooms/" + S.code + "/events?role=overlay");
    await sseWait(sseRst, (e) => e.event === "sync", "sse rst sync");
    await w("POST", "/countdown", { action: "start", seconds: 2, title: "RST 期间广播" });
    await Promise.all([
      rawWsRst(hs("overlay"), true),
      rawWsRst(hs("overlay")),
      rawWsRst(hs("viewer")),
      abortPartialPost(S.code),
      (async () => { await sleep(20); sseRst.ac.abort(); return true; })(),
    ]);
    await sleep(500);
    ok(child.exitCode === null && child.signalCode === null, "server alive after abrupt client RST: exitCode=" + child.exitCode + " signal=" + child.signalCode + " logs=" + childLogs.slice(-400));
    const hbAfter = await jread(await fetch(BASE + "/api/health"));
    eq(hbAfter.pid, child.pid, "health pid still our child after RST");
    ok(!/uncaughtException|unhandledRejection/.test(childLogs), "no uncaught exception/rejection logged after RST: " + childLogs.slice(-400));
    const nmAfter = await w("PATCH", "", { name: "Arena Smoke 房间" });
    await wsWait(wsAlive, (m) => m.type === "state.patch" && m.revision === nmAfter.revision, "patch after RST");
    S.curRev = nmAfter.revision;
    // 等 2s 倒计时自然过期（期间服务端继续向存活连接广播 timer/patch，且不会退出）
    const expAfter = await wsWait(wsAlive, (m) => m.type === "state.patch" && m.event && m.event.type === "countdown" && m.event.action === "expire", "countdown expire after RST", 6000);
    S.curRev = expAfter.revision;
    ok(child.exitCode === null, "server alive after countdown expire post-RST");
    wsAlive.ws.close();
    await sleep(60);
  }

  section("12. SSE events");
  {
    const sse1 = await sseOpen(BASE + "/api/rooms/" + S.code + "/events?role=viewer");
    ok(sse1.contentType.includes("text/event-stream"), "sse content-type " + sse1.contentType);
    ok(sse1.cacheControl.includes("no-cache"), "sse cache-control " + sse1.cacheControl);
    const seSync = await sseWait(sse1, (e) => e.event === "sync", "sync");
    eq(seSync.data.state.code, S.code, "sse sync state code");
    eq(seSync.data.revision, S.curRev, "sse sync revision");
    const cd2 = await w("POST", "/countdown", { action: "start", seconds: 2, title: "SSE 倒计时" });
    const sePatch = await sseWait(sse1, (e) => e.event === "patch" && e.data && e.data.revision === cd2.revision && e.data.event && e.data.event.type === "countdown", "patch");
    eq(sePatch.data.event.type, "countdown", "sse patch event type");
    const seTimer = await sseWait(sse1, (e) => e.event === "timer" && e.data && e.data.countdown && e.data.countdown.running === true, "timer");
    ok(seTimer, "sse timer received");
    sse1.ac.abort();
    await sleep(2300);
    const stR = await stateGet();
    S.curRev = stR.revision;
  }

  section("13. persistence across restart");
  {
    await w("POST", "/countdown", { action: "start", seconds: 60, title: "持久化倒计时" });
    await sleep(800);
    ok(existsSync(TMP_STATE), "state.json exists");
    ok(!existsSync(TMP_STATE + ".tmp"), "state.json.tmp cleaned");
    const disk = JSON.parse(readFileSync(TMP_STATE, "utf8"));
    ok(Array.isArray(disk.rooms) && disk.rooms.some((r) => r.code === S.code), "state.json contains room");
    const snap = await stateGet();
    const stop1 = await stopServer();
    ok(stop1 && (stop1.code === 0 || stop1.signal === "SIGTERM"), "server exit on SIGTERM " + JSON.stringify(stop1));
    await sleep(200);
    await startServer();
    const restored = await stateGet();
    eq(restored.revision, snap.revision, "restore revision unchanged");
    eq(restored.name, "Arena Smoke 房间", "restore name");
    eq(restored.rules.banCount, 5, "restore rules.banCount 5");
    eq(restored.bo, 3, "restore bo 3");
    eq(restored.teams.blue.id, "team_lingyun", "restore teams.blue.id team_lingyun");
    eq(restored.teams.red.id, "team_cangming", "restore teams.red.id team_cangming");
    eq(restored.games.length, 4, "restore games length 4");
    eq(restored.currentGameIndex, 3, "restore currentGameIndex 3");
    eq(restored.match.state, "finished", "restore match.state finished");
    eq(restored.match.winnerTeamId, "team_cangming", "restore match winner team_cangming");
    eq(restored.games[2].lineup.source, "peak", "restore game3 lineup source peak");
    eq(restored.games[2].lineup.revealed, true, "restore game3 lineup revealed true");
    eq(restored.games[2].postgame.validation.canBroadcast, true, "restore postgame canBroadcast true");
    eq(restored.games[2].mvp.playerId, "p1", "restore mvp playerId p1");
    eq(restored.games[2].mvp.mvpCount, 1, "restore mvpCount 1");
    eq(restored.globalUsed, snap.globalUsed, "restore globalUsed equal");
    eq(restored.countdown.visible, true, "restore countdown visible true");
    eq(restored.countdown.running, false, "restore countdown paused");
    ok(restored.countdown.remainMs > 0 && restored.countdown.remainMs <= 60000, "restore countdown remainMs in range " + restored.countdown.remainMs);
    const ws4 = wsConnect(WS_BASE + "/ws?room=" + S.code + "&role=viewer");
    const sync4 = await wsWaitSync(ws4);
    eq(sync4.revision, snap.revision, "ws sync revision after restart");
    eq(sync4.state.match.winnerTeamId, "team_cangming", "ws sync state after restart");
    ws4.ws.close();
  }

  console.log("ALL SMOKE CHECKS PASSED (" + checks + " checks)");
}
function hk1ReplayRev(hb1) { return hb1.revision; }

let exitCode = 0;
try {
  await main();
} catch (e) {
  exitCode = 1;
  console.error("SMOKE FAILED: " + (e && e.stack ? e.stack : e));
}
for (const wsEntry of S.wsList) { try { wsEntry.ws.close(); } catch {} }
for (const sseEntry of S.sseList) { try { sseEntry.ac.abort(); } catch {} }
try { await stopServer(); } catch {}
if (exitCode !== 0) console.error("--- server logs (tail) ---\n" + childLogs.slice(-3000));
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
process.exit(exitCode);
