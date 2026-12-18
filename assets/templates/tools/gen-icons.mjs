import fs from 'node:fs';
import path from 'node:path';
const T = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const H = path.resolve(T, '..', 'heroes');
fs.mkdirSync(path.join(T,'components'),{recursive:true});
fs.mkdirSync(path.join(H,'icons'),{recursive:true});
const w = (p,s)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s);};

// ---------- spell icons: original 96x96 SVG badges ----------
const spellStyle = {
  chuji: ['#2fbf71','#0c5a35','⚡'], zhongjie:['#e0483f','#6d1410','✦'], kuangbao:['#ef4444','#7a1010','怒'],
  jipao:['#38bdf8','#0b4a6f','»'], zhiliaoshu:['#34d399','#0a5c44','＋'], ganrao:['#a78bfa','#3b1d78','✕'],
  yunxuan:['#f59e0b','#7a4b05','✹'], jinghua:['#22d3ee','#0b4a5c','◇'], shanxian:['#facc15','#6b5300','⇢'],
  ruohua:['#94a3b8','#2b3444','↓'], chuansong:['#c084fc','#4a1d78','◎'], wuxingqianshan:['#2dd4bf','#0b4a47','雾']
};
const spells = JSON.parse(fs.readFileSync(path.join(H,'spells.json'),'utf8'));
for (const s of spells) {
  const [c1,c2,glyph] = spellStyle[s.key] || ['#64748b','#1e293b','技'];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">`
    + `<defs><radialGradient id="g" cx="35%" cy="25%" r="90%"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient>`
    + `<linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset=".4" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
    + `<rect x="3" y="3" width="90" height="90" rx="20" fill="url(#g)" stroke="#fff" stroke-opacity=".75" stroke-width="3"/>`
    + `<rect x="3" y="3" width="90" height="90" rx="20" fill="url(#b)" opacity=".35"/>`
    + `<circle cx="48" cy="48" r="30" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="2"/>`
    + `<text x="48" y="62" text-anchor="middle" font-family="'Microsoft YaHei','Arial Black',sans-serif" font-weight="900" font-size="38" fill="#fff">${glyph}</text>`
    + `<rect x="3" y="3" width="90" height="90" rx="20" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="1"/></svg>`;
  w(path.join(H, s.icon), svg);
}
console.log('spell icons', spells.length);

// ---------- team logo placeholders (original SVG crests) ----------
function crest(file, c1, c2, letter, name) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 260" width="240" height="260">`
    + `<defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`
    + `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
    + `<path d="M120 8 L226 44 V132 C226 190 178 228 120 250 C62 228 14 190 14 132 V44 Z" fill="url(#a)" stroke="#fff" stroke-opacity=".85" stroke-width="5"/>`
    + `<path d="M120 24 L210 54 V130 C210 178 172 210 120 230 C68 210 30 178 30 130 V54 Z" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>`
    + `<path d="M120 8 L226 44 V132 C226 190 178 228 120 250 Z" fill="url(#s)" opacity=".25"/>`
    + `<path d="M120 46 L152 74 L120 102 L88 74 Z" fill="#fff" fill-opacity=".22"/>`
    + `<text x="120" y="150" text-anchor="middle" font-family="'Arial Black','Microsoft YaHei',sans-serif" font-weight="900" font-size="78" fill="#fff">${letter}</text>`
    + `<text x="120" y="192" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-weight="700" font-size="22" fill="#fff" fill-opacity=".92" letter-spacing="4">${name}</text>`
    + `<rect x="78" y="212" width="84" height="4" rx="2" fill="#fff" fill-opacity=".6"/></svg>`;
  w(path.join(T,'components',file), svg);
}
crest('logo-placeholder-a.svg', '#1f8fff', '#0a2a66', 'CM', '沧溟');
crest('logo-placeholder-b.svg', '#ff5a6e', '#6b0f1f', 'LY', '凌云');
crest('logo-placeholder-x.svg', '#f5c451', '#8a4a00', 'XH', '星火');
crest('logo-placeholder-c.svg', '#8b5cf6', '#2a0f5c', 'CQ', '苍穹');
crest('logo-placeholder-neutral.svg', '#64748b', '#1e293b', 'TBD', '待定');

// generic hero avatar placeholder (used if a hero avatar is missing)
w(path.join(T,'components','hero-placeholder.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#27406b"/><stop offset="1" stop-color="#0a1428"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="100" cy="78" r="36" fill="#dbe8ff" fill-opacity=".35"/><path d="M34 200c0-44 30-72 66-72s66 28 66 72z" fill="#dbe8ff" fill-opacity=".28"/><text x="100" y="188" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-weight="700" font-size="18" fill="#dbe8ff" fill-opacity=".7">英雄待定</text></svg>`);

// decorative: corner frame (uses currentColor)
w(path.join(T,'components','frame-corner.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120" fill="none" stroke="currentColor" stroke-width="3"><path d="M2 118V2h116" stroke-opacity=".9"/><path d="M14 106V14h92" stroke-opacity=".45"/><path d="M2 34h16M34 2v16" stroke-opacity=".8"/><rect x="20" y="20" width="10" height="10" fill="currentColor" stroke="none" transform="rotate(45 25 25)"/><path d="M48 2h22M2 48v22" stroke-opacity=".5" stroke-width="5"/></svg>`);

// divider ornament
w(path.join(T,'components','divider.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 24" width="600" height="24" fill="none"><path d="M0 12h250l14-8 14 8-14 8-14-8H0" fill="currentColor" fill-opacity=".55"/><rect x="296" y="7" width="10" height="10" transform="rotate(45 301 12)" fill="currentColor"/><path d="M600 12H350l-14-8-14 8 14 8 14-8h250" fill="currentColor" fill-opacity=".55"/><path d="M310 12h0" stroke="currentColor"/></svg>`);

// hex grid pattern tile
w(path.join(T,'components','hex-grid.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 96" width="84" height="96"><g fill="none" stroke="#ffffff" stroke-opacity=".09" stroke-width="1.5"><path d="M42 2l40 23v46L42 94 2 71V25Z"/><path d="M42 2v0M0 48h84"/></g></svg>`);

// diagonal accent stripes
w(path.join(T,'components','stripes.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120"><g fill="#ffffff" fill-opacity=".28"><path d="M0 90L90 0h14L0 104z"/><path d="M20 120L120 20v14L34 120z"/><path d="M70 120L120 70v10L80 120z"/></g></svg>`);

// VS badge emblem
w(path.join(T,'components','vs-badge.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".5" stop-color="#f7c948"/><stop offset="1" stop-color="#a86b00"/></linearGradient></defs><path d="M150 10l118 60v90c0 66-52 108-118 130C84 268 32 226 32 160V70Z" fill="#070d1c" fill-opacity=".82" stroke="url(#a)" stroke-width="6"/><path d="M150 28l100 52v80c0 56-44 92-100 112-56-20-100-56-100-112V80Z" fill="none" stroke="url(#a)" stroke-opacity=".45" stroke-width="2"/><text x="150" y="186" text-anchor="middle" font-family="'Arial Black','Impact',sans-serif" font-style="italic" font-weight="900" font-size="112" fill="url(#a)" letter-spacing="-4">VS</text><path d="M78 210h144" stroke="url(#a)" stroke-width="3"/><text x="150" y="238" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-weight="700" font-size="20" fill="#ffe9a6" letter-spacing="8">对决</text></svg>`);

// MVP crown badge
w(path.join(T,'components','mvp-badge.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 180" width="260" height="180"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset=".5" stop-color="#f7c948"/><stop offset="1" stop-color="#b77a08"/></linearGradient></defs><path d="M22 62l44 34 44-62 32 50 32-50 44 62 44-34-22 84H44Z" fill="url(#a)" stroke="#fff" stroke-opacity=".5" stroke-width="2"/><circle cx="22" cy="58" r="10" fill="#fff0b8"/><circle cx="130" cy="30" r="12" fill="#fff0b8"/><circle cx="238" cy="58" r="10" fill="#fff0b8"/><rect x="44" y="150" width="172" height="14" rx="7" fill="url(#a)"/><text x="130" y="138" text-anchor="middle" font-family="'Arial Black',sans-serif" font-weight="900" font-size="40" fill="#2a1700" letter-spacing="2">MVP</text></svg>`);

// peak duel emblem
w(path.join(T,'components','peak-emblem.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".55" stop-color="#f7c948"/><stop offset="1" stop-color="#c0392b"/></linearGradient></defs><circle cx="120" cy="120" r="108" fill="none" stroke="url(#a)" stroke-width="4"/><circle cx="120" cy="120" r="96" fill="url(#a)" fill-opacity=".08"/><path d="M120 18l16 62 58-26-40 50 50 38-64 6 16 62-36-52-36 52 16-62-64-6 50-38-40-50 58 26z" fill="url(#a)" fill-opacity=".9"/><circle cx="120" cy="120" r="34" fill="#12081f" stroke="url(#a)" stroke-width="4"/><path d="M108 108l24 24M132 108l-24 24" stroke="#fff3c4" stroke-width="5" stroke-linecap="round"/></svg>`);

// trophy
w(path.join(T,'components','trophy.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 180" width="160" height="180"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".5" stop-color="#f7c948"/><stop offset="1" stop-color="#b77a08"/></linearGradient></defs><path d="M44 18h72v44c0 26-14 42-36 48-22-6-36-22-36-48Z" fill="url(#a)"/><path d="M44 28H22c0 26 8 40 28 42M116 28h22c0 26-8 40-28 42" fill="none" stroke="url(#a)" stroke-width="6"/><rect x="72" y="108" width="16" height="26" fill="url(#a)"/><rect x="50" y="134" width="60" height="12" rx="3" fill="url(#a)"/><rect x="40" y="146" width="80" height="16" rx="4" fill="url(#a)"/><path d="M60 18h40" stroke="#fff" stroke-opacity=".5" stroke-width="3"/></svg>`);

// scanline / vignette overlay (used as optional layer)
w(path.join(T,'components','vignette.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080" preserveAspectRatio="none"><defs><radialGradient id="v" cx="50%" cy="46%" r="72%"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient></defs><rect width="1920" height="1080" fill="url(#v)"/></svg>`);

console.log('components written');
