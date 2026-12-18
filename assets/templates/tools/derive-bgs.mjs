import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = ROOT + '/stage-bg/bp-bg.svg';
const OUT = ROOT + '/templates/shared';
const svg = fs.readFileSync(SRC, 'utf8');

// Neutral / structural tones stay silver (classic & peak) or turn warm ivory (world).
const PEAK = {
  '#ffffff':'#ffffff','#9fb0c4':'#9fb0c4','#c7d0dd':'#c7d0dd','#8aa3c4':'#8aa3c4','#26313f':'#26313f','#2a3444':'#2a3444',
  '#e9f0f9':'#e9f0f9','#9eafc4':'#9eafc4','#7d8da3':'#7d8da3','#93a9c7':'#93a9c7','#fbfdff':'#fbfdff','#eef3fa':'#f4f1fb',
  '#dfe7f2':'#e3daf5','#f7faff':'#fbf9ff','#e6edf7':'#ece4f7',
  // blue family -> gold family
  '#6fb6ff':'#f4cf72','#0a2464':'#4a3200','#3b8cff':'#e8b94a','#eaf4ff':'#fff8ea','#154dbf':'#a06a00','#a8d9ff':'#ffe3a3',
  '#dff3ff':'#fff5de','#bfe2ff':'#ffeebf','#9cc8ff':'#ffe0a0','#d8ecff':'#fff2d4','#d9ecff':'#fff2d4','#1e5fff':'#d9a01c',
  '#1f63ff':'#d9a01c','#1e66e8':'#c9961a','#0f3792':'#7a5200','#4f9dff':'#f0c45a',
  // red family -> purple family
  '#c81634':'#6234d6','#ff4d66':'#a07dff','#ff8fa0':'#c9b3ff','#ffb3bf':'#dccfff','#ffe0e6':'#f0eaff','#ff7d90':'#bca2ff',
  '#7a0b20':'#2e0f66','#a80f2a':'#4c1fa8','#e62848':'#7a4dff','#ffd9de':'#ede5ff','#ffeef0':'#f8f5ff','#fff3f5':'#fdfcff',
  '#ff2e52':'#8f66ff','#ff2448':'#8a5cff','#ff5d75':'#ad8fff'
};
const WORLD = {
  '#ffffff':'#fffdf8','#9fb0c4':'#b39f80','#c7d0dd':'#d8c8b0','#8aa3c4':'#a89070','#26313f':'#3a2c18','#2a3444':'#3f301b',
  '#e9f0f9':'#f9f2e6','#9eafc4':'#b29e7f','#7d8da3':'#8c7858','#93a9c7':'#b09a78','#fbfdff':'#fffaf0','#eef3fa':'#f7f0e4',
  '#dfe7f2':'#efe3d0','#f7faff':'#fff9ee','#e6edf7':'#f4e8d6',
  // blue family -> warm gold family
  '#6fb6ff':'#e8c274','#0a2464':'#5a3c00','#3b8cff':'#e0b550','#eaf4ff':'#fff7e8','#154dbf':'#a06a00','#a8d9ff':'#ffe4a6',
  '#dff3ff':'#fff4dc','#bfe2ff':'#ffeec2','#9cc8ff':'#ffe0a0','#d8ecff':'#fff2d4','#d9ecff':'#fff2d4','#1e5fff':'#c9971c',
  '#1f63ff':'#c9971c','#1e66e8':'#bd8c16','#0f3792':'#7a5200','#4f9dff':'#eec158',
  // red family -> warm crimson family
  '#c81634':'#b91f30','#ff4d66':'#d94a55','#ff8fa0':'#e58a92','#ffb3bf':'#efb6bb','#ffe0e6':'#f9e3e4','#ff7d90':'#df717c',
  '#7a0b20':'#6b1019','#a80f2a':'#981522','#e62848':'#c92f3d','#ffd9de':'#f8dcde','#ffeef0':'#fcf0f0','#fff3f5':'#fff7f6',
  '#ff2e52':'#d43a45','#ff2448':'#d43a45','#ff5d75':'#dc5a63'
};
function derive(map, name) {
  const unknown = new Set();
  const out = svg.replace(/#[0-9a-fA-F]{6}/g, m => {
    const k = m.toLowerCase();
    if (!(k in map)) { unknown.add(k); return m; }
    return map[k];
  });
  if (unknown.size) throw new Error(name + ' unmapped colors: ' + [...unknown].join(', '));
  fs.writeFileSync(OUT + '/bg-' + name + '.svg', out);
  console.log('wrote bg-' + name + '.svg', out.length, 'bytes');
}
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(SRC, OUT + '/bg-classic.svg');
console.log('copied bg-classic.svg');
derive(PEAK, 'peak');
derive(WORLD, 'world');
