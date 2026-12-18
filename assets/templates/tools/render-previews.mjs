import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const T = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const scenes = ['bp','lineup','versus','scoreboard','postmatch','mvp','peakevent','eventinfo'];
const themes = ['classic-silver','peak-purple','warm-gold'];
const jobs = [];
for (const th of themes) for (const s of scenes) jobs.push({ html: `${T}/${th}/scenes/${s}.html`, png: `${T}/${th}/preview/${s}.png`, w: 1920, h: 1080 });
jobs.push({ html: `${T}/preview/overview.html`, png: `${T}/preview/theme-overview.png`, w: 1920, h: 1860 });
const only = process.argv[2];
const list = only ? jobs.filter(j => j.html.includes(only)) : jobs;
function shot(j, i) {
  return new Promise((resolve) => {
    const prof = path.join(os.tmpdir(), 'arena-edge-' + process.pid + '-' + i);
    const url = 'file:///' + j.html.replace(/\\/g, '/');
    const args = ['--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=1','--allow-file-access-from-files','--user-data-dir=' + prof, '--window-size=' + j.w + ',' + j.h, '--screenshot=' + j.png, '--virtual-time-budget=3000', url];
    execFile(EDGE, args, { timeout: 60000 }, (err) => { resolve({ png: j.png, ok: !err, err: err ? String(err.message).slice(0,200) : '' }); });
  });
}
let idx = 0, results = [];
async function worker() { while (idx < list.length) { const my = idx++; const res = await shot(list[my], my); results.push(res); } }
await Promise.all(Array.from({ length: 3 }, () => worker()));
for (const r of results) if (!r.ok) console.log('FAIL', r.png, r.err);
console.log('rendered', results.filter(r => r.ok).length, '/', list.length);