// arena-studio · original music synthesizer (pure Node, no dependencies)
// Generates 8 loop-aligned instrumental tracks as WAV, then ffmpeg -> MP3.
// Usage: node gen-music.mjs [trackId]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SR = 44100, TAU = Math.PI * 2;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..');
const WAVDIR = path.join(HERE, '_wav');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- dsp helpers ----------
function makeRng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function blep(t, dt) { if (t < dt) { t /= dt; return t + t - t * t - 1; } if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; } return 0; }

function addNote(buf, t0, dur, midi, gain, o = {}) {
  const wave = o.wave || 'saw', a = o.a ?? 0.01, d = o.d ?? 0.15, s = o.s ?? 0.7, r = o.r ?? 0.12;
  const det = o.detune || 0, fc = o.fc || 4000, Q = o.Q || 0.7, vib = o.vib || 0;
  const n0 = Math.floor(t0 * SR), n1 = Math.min(buf.length, Math.floor((t0 + dur + r) * SR));
  if (n0 >= buf.length || n1 <= n0) return;
  const f = mtof(midi);
  const w0 = TAU * Math.min(fc, SR * 0.45) / SR, al = Math.sin(w0) / (2 * Q);
  const b0 = (1 - Math.cos(w0)) / 2, b1 = 1 - Math.cos(w0), b2 = b0, a0 = 1 + al, a1 = -2 * Math.cos(w0), a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, ph = o.phase ?? 0.13, ph2 = 0.37;
  for (let i = n0; i < n1; i++) {
    const tt = (i - n0) / SR;
    let env;
    if (tt < a) env = tt / a;
    else if (tt < a + d) env = 1 - (1 - s) * ((tt - a) / d);
    else if (tt < dur) env = s;
    else env = s * Math.max(0, 1 - (tt - dur) / r);
    if (tt >= dur + r) break;
    const fm = vib ? f * (1 + 0.008 * Math.sin(TAU * 5.2 * tt)) : f;
    const dt = fm / SR;
    let v = 0;
    const adv = (p, dtt) => {
      p += dtt; if (p >= 1) p -= 1;
      if (wave === 'sine') return Math.sin(TAU * p);
      if (wave === 'tri') return 1 - 4 * Math.abs(p - 0.5);
      if (wave === 'sq') return (p < 0.5 ? 1 : -1) + blep(p, dtt) - blep((p + 0.5) % 1, dtt);
      return 2 * p - 1 - blep(p, dtt);
    };
    v += adv(ph, dt);
    if (det) v = (v + adv(ph2, dt * Math.pow(2, det / 1200 / 12))) * 0.5;
    ph = (ph + dt) % 1; if (det) ph2 = (ph2 + dt * Math.pow(2, det / 1200 / 12)) % 1;
    const y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    buf[i] += y * env * gain;
  }
}
function addPad(buf, t0, dur, notes, gain, o = {}) {
  for (const m of notes) {
    addNote(buf, t0, dur, m, gain / notes.length * 1.6, { wave: 'saw', a: o.a ?? 0.25, d: 0.4, s: 0.85, r: o.r ?? 0.4, detune: o.detune ?? 9, fc: o.fc ?? 1500, Q: 0.6 });
  }
}
function addBass(buf, t0, dur, midi, gain, o = {}) {
  addNote(buf, t0, dur, midi, gain, { wave: 'saw', a: 0.004, d: 0.08, s: 0.72, r: 0.03, fc: o.fc ?? 420, Q: 1.0 });
  addNote(buf, t0, dur, midi, gain * 0.5, { wave: 'sine', a: 0.004, d: 0.05, s: 0.8, r: 0.03, fc: 300 });
}

// ---------- drums ----------
function kick(buf, t0, g = 1, rng = Math.random) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(SR * 0.34);
  let ph = 0;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR; const f = 44 + 115 * Math.exp(-x * 30);
    ph += TAU * f / SR;
    let v = Math.sin(ph) * Math.exp(-x * 8.5);
    v += (rng() * 2 - 1) * 0.35 * Math.exp(-x * 220);
    buf[n0 + i] += v * g;
  }
}
function snare(buf, t0, g = 0.6, rng = Math.random) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(SR * 0.22); let lp = 0;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR; const nz = rng() * 2 - 1;
    const hp = nz - lp; lp += 0.25 * (nz - lp);
    let v = hp * Math.exp(-x * 22) * 0.8 + Math.sin(TAU * 185 * x) * Math.exp(-x * 30) * 0.5;
    buf[n0 + i] += v * g;
  }
}
function clap(buf, t0, g = 0.5, rng = Math.random) {
  for (const off of [0, 0.011, 0.023]) {
    const n0 = Math.floor((t0 + off) * SR), n = Math.floor(SR * 0.13); let lp = 0;
    for (let i = 0; i < n && n0 + i < buf.length; i++) {
      const x = i / SR; const nz = rng() * 2 - 1; const hp = nz - lp; lp += 0.18 * (nz - lp);
      const dec = off === 0.023 ? 16 : 55;
      buf[n0 + i] += hp * Math.exp(-x * dec) * g * (off === 0.023 ? 0.9 : 0.55);
    }
  }
}
function hat(buf, t0, g = 0.22, open = false, rng = Math.random) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(SR * (open ? 0.16 : 0.045)); let lp = 0; const dec = open ? 22 : 90;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR; const nz = rng() * 2 - 1; const hp = nz - lp; lp += 0.35 * (nz - lp);
    buf[n0 + i] += hp * Math.exp(-x * dec) * g;
  }
}
function tom(buf, t0, f = 90, g = 0.7, rng = Math.random) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(SR * 0.45); let ph = 0;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR; const ff = f * (0.62 + 0.38 * Math.exp(-x * 14)); ph += TAU * ff / SR;
    buf[n0 + i] += (Math.sin(ph) * Math.exp(-x * 7) + (rng() * 2 - 1) * 0.15 * Math.exp(-x * 80)) * g;
  }
}
function crash(buf, t0, g = 0.35, rng = Math.random, len = 1.8) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(SR * len); let lp = 0;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR; const nz = rng() * 2 - 1; const hp = nz - lp; lp += 0.32 * (nz - lp);
    buf[n0 + i] += hp * Math.exp(-x * 2.6) * g;
  }
}
function riser(buf, t0, dur, g = 0.35, rng = Math.random) {
  const n0 = Math.floor(t0 * SR), n = Math.floor(dur * SR); let lp = 0, ph = 0;
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = i / SR, p = i / n;
    const nz = rng() * 2 - 1; const a = 0.02 + 0.5 * p * p; lp += a * (nz - lp); const hp = nz - lp;
    ph += TAU * (180 + 1100 * p * p) / SR;
    const tone = (2 * ((ph / TAU) % 1) - 1) * 0.25;
    buf[n0 + i] += (hp * 0.8 + tone) * p * p * g;
  }
}

// ---------- track primitives ----------
function makeTrack(bpm, bars) {
  const beat = 60 / bpm, step = beat / 4, bar = beat * 4, len = Math.round(bars * bar * SR);
  const stem = () => new Float32Array(len);
  return { bpm, bars, beat, step, bar, len, s: { drums: stem(), bass: stem(), pad: stem(), lead: stem(), arp: stem(), fx: stem() }, t: (barIdx, st = 0) => (barIdx * 16 + st) * step };
}
function simpleDelay(buf, timeSec, fb = 0.36, wet = 0.3) {
  const d = Math.max(1, Math.floor(timeSec * SR)), n = buf.length; const out = new Float32Array(n);
  const ring = new Float32Array(d); let idx = 0;
  for (let i = 0; i < n; i++) {
    const y = ring[idx];
    const x = buf[i] + y * fb;
    const prev = ring[(idx - 1 + d) % d];
    ring[idx] = x * 0.85 + 0.15 * prev;
    idx = (idx + 1) % d;
    out[i] = buf[i] + y * wet;
  }
  // wrap the remaining delay tail onto the start of the loop
  for (let k = 0; k < Math.min(d, n); k++) {
    const i = k, y = ring[(idx + k) % d];
    out[i] += y * fb * wet;
  }
  return out;
}
function mixdown(tr, stemOrder, outPath) {
  const n = tr.len, L = new Float32Array(n), R = new Float32Array(n);
  for (const [name, gain, pan] of stemOrder) {
    const buf = tr.s[name]; if (!buf) continue;
    const gl = Math.cos((pan + 1) * Math.PI / 4) * gain * Math.SQRT2, gr = Math.sin((pan + 1) * Math.PI / 4) * gain * Math.SQRT2;
    for (let i = 0; i < n; i++) { const v = buf[i]; L[i] += v * gl; R[i] += v * gr; }
  }
  const f = Math.floor(0.008 * SR); let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < f) g = i / f; else if (i > n - f) g = (n - i) / f;
    L[i] = Math.tanh(L[i] * g * 1.1); R[i] = Math.tanh(R[i] * g * 1.1);
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const norm = 0.89 / (peak || 1);
  const data = Buffer.alloc(44 + n * 4);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 4, 4); data.write('WAVE', 8); data.write('fmt ', 12);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22); data.writeUInt32LE(SR, 24);
  data.writeUInt32LE(SR * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(L[i] * norm * 32767))), 44 + i * 4);
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(R[i] * norm * 32767))), 46 + i * 4);
  }
  fs.writeFileSync(outPath, data);
}

// ---------- track definitions ----------
const TRACKS = [];

// 1. BP 紧张 · "Draft Clock"
TRACKS.push({
  id: 'bp-tension', title: 'BP 紧张 · Draft Clock', fileName: '01-bp-tension.mp3',
  desc: '禁用/选用阶段的紧张脉冲：暗色贝斯固定音型、16 分音符合成器拨弦与倒计时式踩镲，112 BPM，D 小调。',
  build() {
    const rng = makeRng(11); const tr = makeTrack(112, 20); const { t, step, bar } = tr;
    const prog = [[50, 53, 57], [46, 50, 53], [43, 46, 50], [45, 49, 52]]; // Dm Bb Gm A
    const roots = [38, 34, 31, 33];
    for (let b = 0; b < 20; b++) {
      const ci = Math.floor(b / 2) % 4;
      const pat = [0, 2, 3, 4, 6, 7, 10, 12, 14, 15];
      pat.forEach((st, k) => { const m = roots[ci] + (st === 7 || st === 15 ? 7 : 0) + (k === 3 || k === 8 ? 12 : 0); addBass(tr.s.bass, t(b, st), step * 1.6, m, 0.30, { fc: 340 + 200 * Math.sin(b * 0.4) }); });
      for (let st = 0; st < 16; st++) {
        if (st % 2 === 1 && rng() < 0.4) continue;
        const tones = [62, 65, 69, 65, 62, 65, 70, 65]; const m = tones[st % 8] + (b % 4 === 3 && st > 11 ? 2 : 0);
        addNote(tr.s.arp, t(b, st), step * 0.55, m, 0.075 + (st % 4 === 0 ? 0.02 : 0), { wave: 'saw', a: 0.003, d: 0.06, s: 0.25, r: 0.05, fc: 1400 + 700 * Math.sin(b * 0.3 + st * 0.2), Q: 1.6 });
      }
      [0, 3, 8, 11].forEach((st, k) => kick(tr.s.drums, t(b, st), k % 2 ? 0.62 : 0.8, rng));
      [4, 12].forEach((st) => clap(tr.s.drums, t(b, st), 0.34, rng));
      for (let st = 0; st < 16; st += 2) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.14 : 0.07, false, rng);
      if (b % 4 === 3) { tom(tr.s.drums, t(b, 13), 95, 0.5, rng); tom(tr.s.drums, t(b, 15), 80, 0.55, rng); }
      if (b % 8 === 0) { riser(tr.s.fx, t(b, 0), bar * 0.9, 0.12, rng); }
      if (b % 2 === 0) addPad(tr.s.pad, t(b, 0), bar * 1.9, prog[ci].map((m) => m + 12), 0.22, { fc: 900, a: 0.6, r: 0.5 });
    }
    const bell = [[2, 74, 6], [2, 77, 2], [2, 76, 8], [4, 72, 6], [4, 74, 2], [4, 69, 8], [6, 70, 6], [6, 74, 2], [6, 72, 8], [8, 74, 4], [8, 77, 4], [8, 79, 8], [10, 76, 6], [10, 74, 2], [10, 72, 8], [12, 74, 6], [12, 77, 2], [12, 76, 8], [14, 79, 4], [14, 77, 4], [14, 74, 8], [16, 74, 4], [16, 69, 4], [16, 72, 8], [18, 76, 6], [18, 74, 2], [18, 69, 8]];
    bell.forEach(([b, m, st]) => addNote(tr.s.lead, t(b, st), step * 1.4, m, 0.12, { wave: 'sine', a: 0.005, d: 0.25, s: 0.15, r: 0.4, fc: 5000 }));
    return { tr, order: [['drums', 0.75, 0], ['bass', 0.85, 0], ['pad', 0.7, 0], ['arp', 0.75, -0.25], ['lead', 0.8, 0.3], ['fx', 0.6, 0]], delays: [['arp', tr.step * 3, 0.34, 0.32], ['lead', tr.step * 3, 0.42, 0.4]] };
  },
});

// 2. 选人确认 · "Lock In"
TRACKS.push({
  id: 'pick-confirm', title: '选人确认 · Lock In', fileName: '02-pick-confirm.mp3',
  desc: '英雄锁定时的明亮上扬提示循环：C 大调琶音拨弦、四拍底鼓与轻快拍手，122 BPM。',
  build() {
    const rng = makeRng(22); const tr = makeTrack(122, 12); const { t, step, bar } = tr;
    const prog = [[60, 64, 67, 71], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]];
    const roots = [36, 31, 33, 29];
    for (let b = 0; b < 12; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      addPad(tr.s.pad, t(b, 0), bar * 1.85, ch, 0.30, { fc: 2200, a: 0.03, r: 0.3, detune: 7 });
      for (let st = 0; st < 16; st++) {
        if (rng() < 0.18) continue;
        const m = ch[st % 4] + 12 + (st % 8 === 7 ? 12 : 0);
        if (st % 2 === 0 || st % 4 === 3) addNote(tr.s.arp, t(b, st), step * 0.5, m, 0.10, { wave: 'tri', a: 0.002, d: 0.07, s: 0.2, r: 0.12, fc: 4200 });
      }
      const bp = [[0, 0], [3, 0], [4, 0], [6, 12], [8, 0], [10, 7], [11, 0], [14, 12]];
      bp.forEach(([st, iv]) => addBass(tr.s.bass, t(b, st), step * 1.7, roots[ci] + iv, 0.30, { fc: 500 }));
      [0, 4, 8, 12].forEach((st) => kick(tr.s.drums, t(b, st), 0.8, rng));
      [4, 12].forEach((st) => clap(tr.s.drums, t(b, st), 0.4, rng));
      for (let st = 0; st < 16; st++) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.16 : (st % 2 === 0 ? 0.1 : 0.045), st % 8 === 6, rng);
      if (b % 4 === 0) crash(tr.s.fx, t(b, 0), 0.18, rng, 1.4);
      if (b % 4 === 3) riser(tr.s.fx, t(b, 8), bar * 0.5, 0.13, rng);
    }
    const lead = [[0, 76, 0, 4], [0, 79, 4, 2], [0, 76, 6, 2], [0, 74, 8, 4], [0, 79, 12, 4], [1, 81, 0, 6], [1, 79, 6, 2], [1, 76, 8, 4], [1, 74, 12, 4], [2, 76, 0, 4], [2, 72, 4, 2], [2, 76, 6, 2], [2, 79, 8, 4], [2, 81, 12, 4], [3, 79, 0, 6], [3, 76, 8, 8], [4, 79, 0, 2], [4, 76, 2, 2], [4, 72, 4, 4], [4, 76, 8, 4], [4, 79, 12, 4], [5, 74, 0, 8], [5, 72, 8, 4], [5, 74, 12, 4], [6, 76, 0, 4], [6, 79, 4, 4], [6, 84, 8, 8], [7, 83, 0, 4], [7, 79, 4, 4], [7, 76, 8, 8], [8, 72, 0, 2], [8, 76, 2, 2], [8, 79, 4, 4], [8, 84, 8, 4], [8, 79, 12, 4], [9, 81, 0, 8], [9, 76, 8, 8], [10, 76, 0, 8], [10, 74, 8, 8], [11, 72, 0, 8], [11, 76, 8, 8]];
    lead.forEach(([b, m, st, len]) => addNote(tr.s.lead, t(b, st), step * len * 0.9, m, 0.09, { wave: 'sq', a: 0.005, d: 0.12, s: 0.5, r: 0.15, fc: 2600, vib: 1 }));
    return { tr, order: [['drums', 0.72, 0], ['bass', 0.8, 0], ['pad', 0.75, -0.2], ['arp', 0.85, 0.25], ['lead', 0.72, -0.1], ['fx', 0.55, 0]], delays: [['arp', tr.step * 3, 0.3, 0.3], ['lead', tr.step * 3, 0.3, 0.28]] };
  },
});

// 3. 赛前开场 · "Walkout"
TRACKS.push({
  id: 'prematch-intro', title: '赛前开场 · Walkout', fileName: '03-prematch-intro.mp3',
  desc: '选手入场/赛前开场：战鼓、上升噪音与铜管感主旋律，128 BPM，D 小调，约 45 秒史诗循环。',
  build() {
    const rng = makeRng(33); const tr = makeTrack(128, 24); const { t, step, bar } = tr;
    const prog = [[50, 57, 62, 65], [46, 53, 58, 62], [48, 55, 60, 64], [45, 52, 57, 60]]; // Dm Bb C A
    const roots = [38, 34, 36, 33];
    for (let b = 0; b < 24; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      const section = Math.floor(b / 8);
      if (section > 0 || b % 8 >= 2) {
        [0, 6, 8, 11].forEach((st) => kick(tr.s.drums, t(b, st), 0.95, rng));
        [4, 12].forEach((st) => snare(tr.s.drums, t(b, st), 0.5, rng));
        for (let st = 0; st < 16; st += 2) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.16 : 0.09, false, rng);
        if (b % 4 === 0) crash(tr.s.drums, t(b, 0), 0.26, rng, 2.0);
        if (b % 4 === 3) { for (let k = 0; k < 4; k++) snare(tr.s.drums, t(b, 12 + k * 0.75), 0.22 + 0.06 * k, rng); }
      } else {
        [0, 4, 8, 12].forEach((st, k) => tom(tr.s.drums, t(b, st), k % 2 ? 82 : 68, 0.7, rng));
        if (b === 1) riser(tr.s.fx, t(1, 0), bar, 0.3, rng);
      }
      if (b % 2 === 0) addPad(tr.s.pad, t(b, 0), bar * 1.9, ch, 0.5, { fc: 1800, a: 0.03, r: 0.35, detune: 11 });
      if (b % 8 >= 1) addBass(tr.s.bass, t(b, 0), step * 2.5, roots[ci], 0.32, { fc: 380 });
      if (section > 0) {
        const bp = [0, 2, 3, 4, 6, 8, 10, 11, 12, 14]; bp.forEach((st) => addBass(tr.s.bass, t(b, st), step * 1.4, roots[ci] + (st % 8 === 6 ? 12 : 0), 0.22, { fc: 430 }));
      }
    }
    const mel = [
      [8, 74, 0, 12], [8, 77, 12, 4], [9, 76, 0, 8], [9, 74, 8, 4], [9, 72, 12, 4],
      [10, 74, 0, 8], [10, 77, 8, 4], [10, 81, 12, 4], [11, 79, 0, 12], [11, 77, 12, 4],
      [12, 76, 0, 8], [12, 79, 8, 4], [12, 76, 12, 4], [13, 72, 0, 8], [13, 76, 8, 4], [13, 79, 12, 4],
      [14, 81, 0, 12], [14, 79, 12, 4], [15, 76, 0, 8], [15, 74, 8, 8],
      [16, 74, 0, 8], [16, 77, 8, 4], [16, 81, 12, 4], [17, 84, 0, 8], [17, 81, 8, 4], [17, 77, 12, 4],
      [18, 74, 0, 8], [18, 77, 8, 4], [18, 81, 12, 4], [19, 79, 0, 8], [19, 74, 8, 8],
      [20, 76, 0, 8], [20, 79, 8, 4], [20, 84, 12, 4], [21, 83, 0, 8], [21, 79, 8, 8],
      [22, 81, 0, 8], [22, 76, 8, 4], [22, 79, 12, 4], [23, 77, 0, 8], [23, 74, 8, 8]];
    mel.forEach(([b, m, st, len]) => {
      addNote(tr.s.lead, t(b, st), step * len * 0.92, m, 0.16, { wave: 'saw', a: 0.02, d: 0.15, s: 0.75, r: 0.2, fc: 2400, Q: 1.2, detune: 7, vib: 1 });
      addNote(tr.s.lead, t(b, st), step * len * 0.92, m - 12, 0.14, { wave: 'sq', a: 0.02, d: 0.15, s: 0.7, r: 0.2, fc: 1300, Q: 1.0 });
    });
    [7, 15, 23].forEach((b) => { for (let st = 8; st < 16; st++) tom(tr.s.drums, t(b, st), st < 12 ? 96 : 76, 0.35 + (st - 8) * 0.045, rng); riser(tr.s.fx, t(b, 0), bar, 0.16, rng); });
    return { tr, order: [['drums', 0.8, 0], ['bass', 0.85, 0], ['pad', 0.8, 0], ['lead', 0.9, 0.1], ['fx', 0.7, 0]], delays: [['lead', tr.step * 3, 0.28, 0.25]] };
  },
});

// 4. 局内循环 · "Lane Pressure"
TRACKS.push({
  id: 'ingame-loop', title: '局内循环 · Lane Pressure', fileName: '04-ingame-loop.mp3',
  desc: '局内对局背景循环：128 BPM，稳定四拍与十六分音符贝斯，不抢解说，60 秒无缝循环。',
  build() {
    const rng = makeRng(44); const tr = makeTrack(128, 32); const { t, step, bar } = tr;
    const prog = [[50, 53, 57], [46, 50, 53], [41, 45, 48], [48, 52, 55]];
    const roots = [38, 34, 29, 36];
    for (let b = 0; b < 32; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      for (let st = 0; st < 16; st++) {
        const acc = st % 4 === 0 ? 0.26 : (st % 2 === 0 ? 0.17 : 0.11);
        const iv = (st === 6 || st === 14) ? 12 : 0;
        addBass(tr.s.bass, t(b, st), step * 0.8, roots[ci] + iv, acc, { fc: 320 + 60 * Math.sin(b * 0.25) });
      }
      kick(tr.s.drums, t(b, 0), 0.8, rng); kick(tr.s.drums, t(b, 4), 0.72, rng); kick(tr.s.drums, t(b, 8), 0.8, rng); kick(tr.s.drums, t(b, 12), 0.72, rng);
      [4, 12].forEach((st) => clap(tr.s.drums, t(b, st), 0.26, rng));
      for (let st = 0; st < 16; st++) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.15 : (st % 2 === 0 ? 0.09 : 0.05), st % 8 === 6, rng);
      if (b % 2 === 0) addPad(tr.s.pad, t(b, 0), bar * 1.9, ch.map((m) => m + 12), 0.30, { fc: 1000, a: 0.25, r: 0.4, detune: 8 });
      if (b % 4 >= 2) {
        const tones = [ch[1] + 12, ch[2] + 12, ch[0] + 24]; [2, 5, 10, 13].forEach((st, k) => addNote(tr.s.arp, t(b, st), step * 0.6, tones[k % 3], 0.075, { wave: 'tri', a: 0.004, d: 0.1, s: 0.2, r: 0.2, fc: 3600 }));
      }
      if (b % 8 === 0) { riser(tr.s.fx, t(b, 0), bar * 1.5, 0.10, rng); crash(tr.s.fx, t(b, 0), 0.14, rng, 1.6); }
      if (b % 8 === 7) { tom(tr.s.drums, t(b, 12), 90, 0.4, rng); tom(tr.s.drums, t(b, 14), 76, 0.45, rng); }
    }
    return { tr, order: [['drums', 0.72, 0], ['bass', 0.8, 0], ['pad', 0.72, 0], ['arp', 0.7, 0.3], ['fx', 0.55, 0]], delays: [['arp', tr.step * 3, 0.3, 0.3]] };
  },
});

// 5. 胜利 · "Victory Shouts"
TRACKS.push({
  id: 'victory', title: '胜利 · Victory Shouts', fileName: '05-victory.mp3',
  desc: '小局/大场获胜画面：D 大调号角主旋律、铜管和弦与军鼓滚奏，132 BPM，约 29 秒。',
  build() {
    const rng = makeRng(55); const tr = makeTrack(132, 16); const { t, step, bar } = tr;
    const prog = [[50, 54, 57, 62], [43, 47, 50, 55], [47, 50, 54, 59], [45, 49, 52, 57]]; // D G Bm A
    const roots = [38, 31, 35, 33];
    for (let b = 0; b < 16; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      addPad(tr.s.pad, t(b, 0), bar * 1.9, ch, 0.42, { fc: 2600, a: 0.02, r: 0.3, detune: 7 });
      const bp = [0, 2, 4, 6, 8, 9, 10, 12, 14, 15];
      bp.forEach((st) => addBass(tr.s.bass, t(b, st), step * 1.2, roots[ci] + (st >= 8 && b % 2 ? 12 : 0), 0.28, { fc: 480 }));
      [0, 4, 8, 12].forEach((st) => kick(tr.s.drums, t(b, st), 0.85, rng));
      [4, 12].forEach((st) => snare(tr.s.drums, t(b, st), 0.48, rng));
      for (let st = 0; st < 16; st++) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.17 : 0.09, false, rng);
      if (b % 4 === 0) crash(tr.s.drums, t(b, 0), 0.3, rng, 1.8);
      if (b % 4 === 3) { for (let k = 0; k < 6; k++) snare(tr.s.drums, t(b, 8 + k * 1.33), 0.2 + k * 0.05, rng); riser(tr.s.fx, t(b, 8), bar * 0.5, 0.2, rng); }
    }
    const mel = [
      [0, 74, 0, 4], [0, 78, 4, 4], [0, 81, 8, 4], [0, 78, 12, 4], [1, 79, 0, 4], [1, 78, 4, 4], [1, 74, 8, 8],
      [2, 74, 0, 4], [2, 79, 4, 4], [2, 83, 8, 4], [2, 79, 12, 4], [3, 81, 0, 4], [3, 79, 4, 4], [3, 78, 8, 8],
      [4, 78, 0, 4], [4, 81, 4, 4], [4, 86, 8, 8], [5, 85, 0, 4], [5, 81, 4, 4], [5, 78, 8, 8],
      [6, 82, 0, 4], [6, 78, 4, 4], [6, 81, 8, 4], [6, 86, 12, 4], [7, 85, 0, 8], [7, 81, 8, 8],
      [8, 86, 0, 4], [8, 81, 4, 4], [8, 78, 8, 4], [8, 74, 12, 4], [9, 78, 0, 4], [9, 83, 4, 4], [9, 86, 8, 8],
      [10, 83, 0, 4], [10, 79, 4, 4], [10, 74, 8, 4], [10, 78, 12, 4], [11, 81, 0, 8], [11, 78, 8, 8],
      [12, 86, 0, 4], [12, 85, 4, 4], [12, 81, 8, 4], [12, 85, 12, 4], [13, 84, 0, 4], [13, 81, 4, 4], [13, 78, 8, 8],
      [14, 76, 0, 4], [14, 81, 4, 4], [14, 85, 8, 4], [14, 88, 12, 4], [15, 85, 0, 8], [15, 81, 8, 8]];
    mel.forEach(([b, m, st, len]) => {
      addNote(tr.s.lead, t(b, st), step * len * 0.9, m, 0.17, { wave: 'saw', a: 0.012, d: 0.14, s: 0.72, r: 0.16, fc: 3000, Q: 1.1, detune: 8, vib: 1 });
      addNote(tr.s.lead, t(b, st), step * len * 0.9, m - 12, 0.12, { wave: 'sq', a: 0.012, d: 0.14, s: 0.65, r: 0.16, fc: 1400 });
    });
    for (let b = 0; b < 16; b++) for (let st = 0; st < 16; st += 4) { const m = prog[Math.floor(b / 2) % 4][(st / 4 + b) % 4] + 24; addNote(tr.s.arp, t(b, st), step * 1.2, m, 0.05, { wave: 'sine', a: 0.002, d: 0.3, s: 0.05, r: 0.4, fc: 6000 }); }
    return { tr, order: [['drums', 0.78, 0], ['bass', 0.8, 0], ['pad', 0.75, 0], ['lead', 0.9, 0], ['arp', 0.6, 0.3], ['fx', 0.65, 0]], delays: [['lead', tr.step * 2, 0.22, 0.18]] };
  },
});

// 6. MVP / 颁奖 · "Crown Moment"
TRACKS.push({
  id: 'mvp-award', title: 'MVP / 颁奖 · Crown Moment', fileName: '06-mvp-award.mp3',
  desc: 'MVP 与颁奖时刻：温暖弦乐铺底、钟琴琶音与庄严定音鼓，96 BPM，D 大调，45 秒。',
  build() {
    const rng = makeRng(66); const tr = makeTrack(96, 18); const { t, step, bar } = tr;
    const prog = [[50, 54, 57, 62], [47, 50, 54, 59], [43, 47, 50, 55], [45, 49, 52, 57]]; // D Bm G A
    const roots = [38, 35, 31, 33];
    for (let b = 0; b < 18; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      addPad(tr.s.pad, t(b, 0), bar * 1.95, ch.map((m) => m + 12), 0.45, { fc: 2000, a: 0.5, r: 0.8, detune: 10 });
      addPad(tr.s.pad, t(b, 0), bar * 1.95, [ch[0] - 12, ch[2] - 12], 0.3, { fc: 900, a: 0.6, r: 0.8, detune: 6 });
      addBass(tr.s.bass, t(b, 0), bar * 0.9, roots[ci], 0.3, { fc: 300 });
      for (let st = 0; st < 16; st += 2) {
        const m = ch[st % 4] + 24 + (st % 8 === 6 ? 12 : 0);
        addNote(tr.s.arp, t(b, st), step * 1.5, m, 0.085, { wave: 'sine', a: 0.002, d: 0.35, s: 0.08, r: 0.6, fc: 7000 });
      }
      if (b >= 2) {
        [0, 8].forEach((st) => kick(tr.s.drums, t(b, st), 0.55, rng));
        [4, 12].forEach((st) => { tom(tr.s.drums, t(b, st), 78, 0.3, rng); });
        for (let st = 0; st < 16; st += 4) hat(tr.s.drums, t(b, st), 0.07, false, rng);
      }
      if (b % 4 === 0) crash(tr.s.fx, t(b, 0), 0.12, rng, 2.2);
    }
    const mel = [[0, 66, 0, 16], [1, 69, 0, 12], [1, 66, 12, 4], [2, 67, 0, 16], [3, 71, 0, 12], [3, 69, 12, 4], [4, 71, 0, 16], [5, 74, 0, 12], [5, 71, 12, 4], [6, 69, 0, 16], [7, 66, 0, 12], [7, 64, 12, 4],
      [8, 66, 0, 8], [8, 69, 8, 8], [9, 74, 0, 16], [10, 71, 0, 8], [10, 74, 8, 8], [11, 76, 0, 12], [11, 74, 12, 4], [12, 74, 0, 16], [13, 71, 0, 12], [13, 69, 12, 4], [14, 69, 0, 16], [15, 67, 0, 16],
      [16, 66, 0, 32], [17, 69, 16, 16]];
    mel.forEach(([b, m, st, len]) => {
      addNote(tr.s.lead, t(b, st), step * len * 0.96, m, 0.13, { wave: 'saw', a: 0.25, d: 0.3, s: 0.85, r: 0.5, fc: 2200, detune: 8 });
      addNote(tr.s.lead, t(b, st), step * len * 0.96, m + 12, 0.05, { wave: 'sine', a: 0.3, d: 0.3, s: 0.8, r: 0.5, fc: 6000 });
    });
    return { tr, order: [['drums', 0.62, 0], ['bass', 0.74, 0], ['pad', 0.9, 0], ['lead', 0.85, 0], ['arp', 0.7, 0.3], ['fx', 0.6, 0]], delays: [['arp', tr.step * 3, 0.36, 0.35], ['lead', tr.step * 4, 0.25, 0.2]] };
  },
});

// 7. 赛间 · "Between Games"
TRACKS.push({
  id: 'intermission', title: '赛间 · Between Games', fileName: '07-intermission.mp3',
  desc: '赛间休息/解说垫乐：电钢琴七和弦、柔和 Sub Bass 与稀疏钟琴，92 BPM，60 秒放松循环。',
  build() {
    const rng = makeRng(77); const tr = makeTrack(92, 23); const { t, step, bar } = tr;
    const prog = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59], [53, 57, 60, 64], [55, 59, 62, 65]];
    const roots = [41, 40, 38, 36, 41, 43];
    for (let b = 0; b < 23; b++) {
      const ci = Math.floor(b / 2) % 6; const ch = prog[ci];
      addPad(tr.s.pad, t(b, 0), bar * 1.9, ch, 0.34, { fc: 1300, a: 0.6, r: 0.8, detune: 12 });
      [[0, ch], [6, ch], [10, ch.slice(1).concat([ch[0] + 12])]].forEach(([st, notes]) => notes.forEach((m, j) => {
        const tt = t(b, st); if (tt + 0.01 > tr.len / SR) return;
        addNote(tr.s.arp, tt + j * step * 0.35, step * 5, m + 12, 0.10, { wave: 'sine', a: 0.01, d: 0.6, s: 0.25, r: 0.5, fc: 4500 });
        addNote(tr.s.arp, tt + j * step * 0.35, step * 3, m + 12, 0.04, { wave: 'tri', a: 0.01, d: 0.4, s: 0.15, r: 0.4, fc: 2400 });
      }));
      [[0, 0], [6, 0], [10, 7], [14, 0]].forEach(([st, iv]) => addBass(tr.s.bass, t(b, st), step * 4, roots[ci] + iv, 0.26, { fc: 260 }));
      if (b >= 2) {
        [0, 8].forEach((st) => kick(tr.s.drums, t(b, st), 0.55, rng));
        [4, 12].forEach((st) => clap(tr.s.drums, t(b, st), 0.16, rng));
        for (let st = 0; st < 16; st += 2) hat(tr.s.drums, t(b, st), 0.06, st % 8 === 6, rng);
      }
    }
    const bell = [[1, 77, 6, 2], [1, 76, 12, 2], [2, 74, 4, 2], [2, 71, 12, 2], [3, 72, 2, 2], [3, 76, 8, 2], [4, 77, 0, 2], [4, 81, 8, 2], [5, 79, 4, 2], [5, 74, 12, 2], [6, 76, 4, 2], [6, 72, 12, 2], [7, 74, 2, 2], [7, 79, 8, 2], [8, 81, 0, 2], [8, 84, 8, 2], [9, 83, 4, 2], [9, 79, 12, 2], [10, 81, 4, 2], [10, 76, 12, 2], [11, 79, 2, 2], [11, 74, 8, 2], [12, 77, 0, 2], [12, 72, 8, 2], [13, 76, 4, 2], [13, 79, 12, 2], [14, 74, 4, 2], [14, 77, 12, 2], [15, 72, 0, 2], [15, 76, 8, 2], [16, 77, 4, 2], [16, 81, 12, 2], [17, 79, 4, 2], [17, 74, 12, 2], [18, 76, 0, 2], [18, 72, 8, 2], [19, 79, 4, 2], [19, 83, 12, 2], [20, 81, 4, 2], [20, 76, 12, 2], [21, 79, 0, 2], [21, 74, 8, 2], [22, 76, 4, 2], [22, 72, 12, 2]];
    bell.forEach(([b, m, st]) => addNote(tr.s.lead, t(b, st), step * 2, m, 0.09, { wave: 'sine', a: 0.003, d: 0.3, s: 0.12, r: 0.6, fc: 6000 }));
    return { tr, order: [['drums', 0.62, 0], ['bass', 0.8, 0], ['pad', 0.78, 0], ['arp', 0.95, -0.15], ['lead', 0.75, 0.3]], delays: [['arp', tr.step * 3, 0.34, 0.3], ['lead', tr.step * 3, 0.4, 0.4]] };
  },
});

// 8. 巅峰对决 · "Final Stand"
TRACKS.push({
  id: 'peak-duel', title: '巅峰对决 · Final Stand', fileName: '08-peak-duel.mp3',
  desc: '巅峰对决/决胜局：150 BPM 高速锯齿贝斯、四拍重鼓与撕裂感主音，D 小调，约 54 秒。',
  build() {
    const rng = makeRng(88); const tr = makeTrack(150, 34); const { t, step, bar } = tr;
    const prog = [[50, 53, 57], [46, 50, 53], [43, 46, 50], [45, 49, 52]]; // Dm Bb Gm A
    const roots = [38, 34, 31, 33];
    for (let b = 0; b < 34; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci]; const rt = roots[ci];
      for (let st = 0; st < 16; st++) {
        const iv = st % 4 === 2 ? 12 : (st % 8 === 7 ? 7 : 0);
        addBass(tr.s.bass, t(b, st), step * 0.72, rt + iv, st % 4 === 0 ? 0.30 : 0.2, { fc: 460 + 140 * Math.sin(b * 0.7 + st * 0.3) });
      }
      [0, 4, 8, 12].forEach((st) => kick(tr.s.drums, t(b, st), 0.92, rng));
      [4, 12].forEach((st) => snare(tr.s.drums, t(b, st), 0.52, rng));
      for (let st = 0; st < 16; st++) hat(tr.s.drums, t(b, st), st % 4 === 2 ? 0.17 : 0.08, st % 8 === 6, rng);
      if (b % 2 === 0) addPad(tr.s.pad, t(b, 0), bar * 1.9, ch, 0.42, { fc: 2000, a: 0.03, r: 0.3, detune: 14 });
      if (b % 2 === 1) { [2, 6, 10, 14].forEach((st) => ch.forEach((m) => addNote(tr.s.arp, t(b, st), step * 0.7, m + 12, 0.06, { wave: 'saw', a: 0.004, d: 0.08, s: 0.3, r: 0.08, fc: 2600, Q: 1.4 }))); }
      if (b % 8 === 0) { crash(tr.s.drums, t(b, 0), 0.3, rng, 1.6); riser(tr.s.fx, t(b, 0), bar * 1.5, 0.16, rng); }
      if (b % 8 === 7) { for (let k = 0; k < 8; k++) snare(tr.s.drums, t(b, 8 + k), 0.16 + k * 0.05, rng); }
    }
    for (let b = 8; b < 34; b++) {
      const ci = Math.floor(b / 2) % 4; const ch = prog[ci];
      const seq = [ch[2] + 12, ch[2] + 12, ch[0] + 24, ch[2] + 12, ch[1] + 12, ch[0] + 24, ch[2] + 12, ch[0] + 12];
      if (b % 2 === 0 || b % 4 === 1) {
        seq.forEach((m, k) => {
          const st = k * 2; if ((b + k) % 5 === 0) return;
          addNote(tr.s.lead, t(b, st), step * 1.6, m, 0.11, { wave: 'saw', a: 0.005, d: 0.1, s: 0.65, r: 0.1, fc: 2800 + 600 * Math.sin(k), Q: 1.4, detune: 9, vib: k % 4 === 0 ? 1 : 0 });
        });
      }
      if (b % 4 === 0) addNote(tr.s.lead, t(b, 0), step * 14, ch[2] + 24, 0.12, { wave: 'sq', a: 0.02, d: 0.3, s: 0.8, r: 0.3, fc: 3200, vib: 1, Q: 1.2 });
    }
    return { tr, order: [['drums', 0.82, 0], ['bass', 0.88, 0], ['pad', 0.7, 0], ['arp', 0.75, 0.25], ['lead', 0.82, -0.1], ['fx', 0.65, 0]], delays: [['lead', tr.step * 3, 0.3, 0.25]] };
  },
});

// ---------- render ----------
const only = process.argv[2];
fs.mkdirSync(WAVDIR, { recursive: true });
const manifest = [];
for (const def of TRACKS) {
  if (only && def.id !== only) continue;
  const built = def.build();
  for (const [stemName, timeSec, fb, wet] of (built.delays || [])) {
    built.tr.s[stemName] = simpleDelay(built.tr.s[stemName], timeSec, fb, wet);
  }
  const wav = path.join(WAVDIR, def.fileName.replace(/\.mp3$/, '.wav'));
  mixdown(built.tr, built.order, wav);
  const mp3 = path.join(OUT, def.fileName);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-id3v2_version', '3', '-metadata', 'title=' + def.title, '-metadata', 'artist=arena-studio', '-metadata', 'album=Arena Studio Original Score', '-metadata', 'comment=Original synthesized track, CC0-1.0', mp3], { stdio: 'inherit' });
  const dur = built.tr.len / SR;
  const kb = Math.round(fs.statSync(mp3).size / 1024);
  manifest.push({ id: def.id, title: def.title, fileName: def.fileName, bpm: built.tr.bpm, bars: built.tr.bars, seconds: +dur.toFixed(2), bytes: fs.statSync(mp3).size, desc: def.desc });
  console.log(def.fileName + '  ' + dur.toFixed(1) + 's  ' + kb + 'KB  ' + built.tr.bpm + 'bpm  ' + built.tr.bars + ' bars');
}
fs.writeFileSync(path.join(OUT, '_manifest.json'), JSON.stringify(manifest, null, 2));
