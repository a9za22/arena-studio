import fs from 'node:fs';
import path from 'node:path';

const T = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HROOT = path.resolve(T, '..', 'heroes');
const heroes = JSON.parse(fs.readFileSync(HROOT + '/heroes.json', 'utf8'));
const byName = new Map(heroes.map(h => [h.name, h]));
function H(name) { const h = byName.get(name); if (!h) throw new Error('unknown hero ' + name); return h; }
const avatar = n => '../../../heroes/' + H(n).avatar;
const spellIcon = k => '../../../heroes/icons/spell-' + k + '.svg';
const comp = f => '../../components/' + f;

const SAFE = { canvas: '1920x1080', titleSafe: { x: [96, 1824], y: [54, 1026] }, padding: '60px 侧边 / 44px 上下' };

const FONT_DISPLAY = "'Bahnschrift','DIN Alternate','Arial Narrow','Microsoft YaHei',sans-serif";
const FONT_BODY = "'Microsoft YaHei','PingFang SC','Noto Sans SC','Segoe UI',sans-serif";
const FONT_NUM = "'Bahnschrift','DIN Alternate','Arial Black','Microsoft YaHei',sans-serif";

const THEMES = [
  { id: 'classic-silver', name: '经典银白红蓝', en: 'CLASSIC SILVER · RED & BLUE', dark: false,
    desc: '银白磨砂玻璃舞台 + 左红右蓝水晶翼 + 深藏青文字与冠军金强调，与 BP 导播皮肤一致',
    fonts: { display: FONT_DISPLAY, body: FONT_BODY },
    tokens: {
      '--bg-0': '#eef3fa', '--bg-1': '#f8fbff', '--bg-2': '#d9e6f8',
      '--panel': 'rgba(250,253,255,.88)', '--panel-solid': '#ffffff', '--panel-2': 'rgba(222,237,255,.86)',
      '--line': 'rgba(45,95,180,.22)', '--line-strong': 'rgba(45,105,210,.48)',
      '--text': '#081a35', '--text-dim': '#3c5c8c', '--text-mute': '#6b82a6',
      '--primary': '#2b6bff', '--primary-2': '#5b9aff', '--accent': '#f0a81c', '--accent-2': '#ffd97a', '--accent-deep': '#a86a00', '--accent-ink': '#2a1b00', '--accent-text': '#9a6400',
      '--blue': '#2b6bff', '--red': '#ff2e50', '--blue-ink': '#164bb5', '--red-ink': '#b4122f', '--live': '#ff2e50',
      '--glow': 'rgba(80,150,255,.20)', '--accent-glow': 'rgba(240,168,28,.35)', '--ring-track': 'rgba(25,55,105,.14)',
      '--shadow': 'rgba(28,70,140,.18)', '--shadow-strong': 'rgba(28,70,140,.26)',
      '--grid-img': 'url("../shared/grid-classic.svg")', '--grid-opacity': '.16',
      '--bg-img': 'url("../shared/bg-classic.svg")',
      '--stage-bg': 'radial-gradient(ellipse at 12% 45%,rgba(255,46,80,.13) 0%,transparent 52%),radial-gradient(ellipse at 88% 45%,rgba(43,107,255,.15) 0%,transparent 52%),linear-gradient(160deg,#fbfdff 0%,#eef3fa 55%,#dfe9f7 100%)',
      '--bottom-shade': 'rgba(20,55,110,.08)',
      '--vs-name-1': '#081a35', '--pk-title-1': '#a86a00',
      '--font-display': FONT_DISPLAY,
      '--font-body': FONT_BODY,
      '--font-num': FONT_NUM
    } },
  { id: 'peak-purple', name: '巅峰紫金', en: 'PEAK PURPLE · VIOLET & GOLD', dark: false,
    desc: '银白磨砂玻璃舞台 + 紫色与流光金水晶翼（紫 / 金替换红 / 蓝），用于总决赛、巅峰对决与 MVP 高光时刻',
    fonts: { display: FONT_DISPLAY, body: FONT_BODY },
    tokens: {
      '--bg-0': '#f4f1fb', '--bg-1': '#fbf9ff', '--bg-2': '#e3daf5',
      '--panel': 'rgba(252,250,255,.88)', '--panel-solid': '#ffffff', '--panel-2': 'rgba(235,226,255,.86)',
      '--line': 'rgba(110,75,180,.22)', '--line-strong': 'rgba(120,80,200,.48)',
      '--text': '#1c0f3a', '--text-dim': '#57407e', '--text-mute': '#8471a8',
      '--primary': '#7c4dff', '--primary-2': '#a879ff', '--accent': '#f0b020', '--accent-2': '#ffe09a', '--accent-deep': '#a86a00', '--accent-ink': '#2a1b00', '--accent-text': '#94600a',
      '--blue': '#6d3fe0', '--red': '#b07408', '--blue-ink': '#5830d6', '--red-ink': '#8a5600', '--live': '#b21f8f',
      '--glow': 'rgba(124,77,255,.18)', '--accent-glow': 'rgba(240,176,32,.35)', '--ring-track': 'rgba(60,40,110,.14)',
      '--shadow': 'rgba(70,45,150,.18)', '--shadow-strong': 'rgba(70,45,150,.26)',
      '--grid-img': 'url("../shared/grid-peak.svg")', '--grid-opacity': '.16',
      '--bg-img': 'url("../shared/bg-peak.svg")',
      '--stage-bg': 'radial-gradient(ellipse at 12% 45%,rgba(124,77,255,.14) 0%,transparent 52%),radial-gradient(ellipse at 88% 45%,rgba(240,176,32,.16) 0%,transparent 52%),linear-gradient(160deg,#fdfbff 0%,#f4f1fb 55%,#e7def8 100%)',
      '--bottom-shade': 'rgba(60,40,110,.08)',
      '--vs-name-1': '#1c0f3a', '--pk-title-1': '#94600a',
      '--font-display': FONT_DISPLAY,
      '--font-body': FONT_BODY,
      '--font-num': FONT_NUM
    } },
  { id: 'warm-gold', name: '暖金盛典', en: 'WARM GOLD · IVORY & CRIMSON', dark: false,
    desc: '暖象牙白舞台 + 朱红与鎏金水晶翼，暖色高光的暖金导播界面；全部场景统一浅色银白玻璃风',
    fonts: { display: FONT_DISPLAY, body: FONT_BODY },
    tokens: {
      '--bg-0': '#f7f1e6', '--bg-1': '#fffaf0', '--bg-2': '#f0e3cf',
      '--panel': 'rgba(255,252,246,.90)', '--panel-solid': '#fffdf8', '--panel-2': 'rgba(250,238,218,.88)',
      '--line': 'rgba(140,105,50,.22)', '--line-strong': 'rgba(160,115,40,.46)',
      '--text': '#2b1e0d', '--text-dim': '#6b5330', '--text-mute': '#9a8460',
      '--primary': '#c9971c', '--primary-2': '#e8b94a', '--accent': '#d9a01c', '--accent-2': '#ffe2a0', '--accent-deep': '#9a6a00', '--accent-ink': '#2a1b00', '--accent-text': '#8a5c00',
      '--blue': '#b57c0e', '--red': '#cf2f3a', '--blue-ink': '#8a5600', '--red-ink': '#a81f2c', '--live': '#d4382f',
      '--glow': 'rgba(217,160,28,.20)', '--accent-glow': 'rgba(217,160,28,.34)', '--ring-track': 'rgba(60,40,15,.14)',
      '--shadow': 'rgba(110,75,25,.18)', '--shadow-strong': 'rgba(110,75,25,.26)',
      '--grid-img': 'url("../shared/grid-world.svg")', '--grid-opacity': '.16',
      '--bg-img': 'url("../shared/bg-world.svg")',
      '--stage-bg': 'radial-gradient(ellipse at 12% 45%,rgba(207,47,58,.12) 0%,transparent 52%),radial-gradient(ellipse at 88% 45%,rgba(201,151,28,.16) 0%,transparent 52%),linear-gradient(160deg,#fffaf0 0%,#f7f1e6 55%,#f0e3cf 100%)',
      '--bottom-shade': 'rgba(70,45,15,.08)',
      '--vs-name-1': '#2b1e0d', '--pk-title-1': '#8a5c00',
      '--font-display': FONT_DISPLAY,
      '--font-body': FONT_BODY,
      '--font-num': FONT_NUM
    } }
];

const SCENES = [
  ['bp', 'BP 板'], ['lineup', '首发阵容'], ['versus', '对阵 / 赛前'], ['scoreboard', '计分板 + 数据横幅'],
  ['postmatch', '赛后数据'], ['mvp', 'MVP'], ['peakevent', '巅峰对决'], ['eventinfo', '赛事信息']
];

const BLUE = { name: '沧溟', en: 'CM', full: 'CANGMING ESPORTS', logo: 'logo-placeholder-a.svg', series: 2, record: '常规赛 12胜 3负', side: '蓝色方', short: 'BLUE', picks: [
  { lane: '对抗路', player: '阿岚', hero: '吕布', spell: { key: 'shanxian', name: '闪现' } },
  { lane: '打野', player: '青岚', hero: '李白', spell: { key: 'chuji', name: '惩击' } },
  { lane: '中路', player: '云舒', hero: '貂蝉', spell: { key: 'jinghua', name: '净化' } },
  { lane: '发育路', player: '小满', hero: '孙尚香', spell: { key: 'shanxian', name: '闪现' } },
  { lane: '游走', player: '白露', hero: '蔡文姬', spell: { key: 'zhiliaoshu', name: '治疗术' } },
], bans: ['澜', '镜', '瑶', '上官婉儿'] };
const RED = { name: '凌云', en: 'LY', full: 'LINGYUN ESPORTS', logo: 'logo-placeholder-b.svg', series: 1, record: '常规赛 10胜 5负', side: '红色方', short: 'RED', picks: [
  { lane: '对抗路', player: '牧野', hero: '关羽', spell: { key: 'jipao', name: '疾跑' } },
  { lane: '打野', player: '长风', hero: '韩信', spell: { key: 'chuji', name: '惩击' } },
  { lane: '中路', player: '星回', hero: '王昭君', spell: { key: 'shanxian', name: '闪现' } },
  { lane: '发育路', player: '半夏', hero: '公孙离', spell: { key: 'jinghua', name: '净化' } },
  { lane: '游走', player: '沉舟', hero: '张飞', spell: { key: 'ruohua', name: '弱化' } },
], bans: ['大乔', '鲁班七号', '铠', '海月'] };
const PM_BLUE = [
  { hero: '吕布', player: '阿岚', lane: '对抗路', dmg: '128.4K', dmgW: 86, taken: '142.6K', takenW: 92, gold: '16.8K', kp: '72%' },
  { hero: '李白', player: '青岚', lane: '打野', dmg: '92.1K', dmgW: 62, taken: '78.4K', takenW: 51, gold: '15.2K', kp: '83%' },
  { hero: '貂蝉', player: '云舒', lane: '中路', dmg: '112.7K', dmgW: 76, taken: '88.1K', takenW: 57, gold: '15.9K', kp: '75%' },
  { hero: '孙尚香', player: '小满', lane: '发育路', dmg: '118.3K', dmgW: 80, taken: '64.2K', takenW: 42, gold: '16.4K', kp: '68%' },
  { hero: '蔡文姬', player: '白露', lane: '游走', dmg: '24.6K', dmgW: 17, taken: '52.3K', takenW: 34, gold: '9.8K', kp: '86%' },
];
const PM_RED = [
  { hero: '关羽', player: '牧野', lane: '对抗路', dmg: '88.5K', dmgW: 59, taken: '118.4K', takenW: 77, gold: '13.1K', kp: '64%' },
  { hero: '韩信', player: '长风', lane: '打野', dmg: '92.1K', dmgW: 61, taken: '84.6K', takenW: 55, gold: '14.2K', kp: '70%' },
  { hero: '王昭君', player: '星回', lane: '中路', dmg: '104.8K', dmgW: 70, taken: '72.3K', takenW: 47, gold: '14.6K', kp: '66%' },
  { hero: '公孙离', player: '半夏', lane: '发育路', dmg: '126.9K', dmgW: 85, taken: '61.8K', takenW: 40, gold: '15.1K', kp: '72%' },
  { hero: '张飞', player: '沉舟', lane: '游走', dmg: '28.4K', dmgW: 19, taken: '136.2K', takenW: 88, gold: '9.4K', kp: '78%' },
];

const NOTE = '<div class="demo-note">示例模板 · 队伍 / 选手 / 数据均为虚构 · arena-studio</div>';

// ---------- scene bodies ----------
function bpTeam(side, team, activeIdx) {
  const cls = side === 'left' ? 'bp-team--left' : 'bp-team--right';
  const bans = team.bans.map(n => `<div class="ban-slot" title="禁用 ${n}"><img src="${avatar(n)}" alt="${n}"></div>`).join('');
  const picks = team.picks.map((p, i) => `<li class="pick-row${i === activeIdx ? ' is-active' : ''}"><div class="pick-avatar"><img src="${avatar(p.hero)}" alt="${p.hero}"></div><div class="pick-meta"><div class="pick-hero">${p.hero}</div><div class="pick-player">${p.lane} · ${team.name}.${p.player}</div></div><img class="pick-spell" src="${spellIcon(p.spell.key)}" alt="${p.spell.name}" title="${p.spell.name}"></li>`).join('');
  return `<aside class="bp-team ${cls}"><div class="bp-team-head"><img class="team-logo" src="${comp(team.logo)}" alt="${team.name}"><div><div class="team-name">${team.name}</div><div class="team-sub">${team.en} · ${team.side}</div></div><div class="series-score">${team.series}</div></div><div class="bp-ban-row"><span class="chip" style="height:24px;padding:0 8px;font-size:11px;letter-spacing:.1em">BAN</span>${bans}</div><ul class="bp-pick-list">${picks}</ul></aside>`;
}
function sceneBp() {
  const seq = [['B', 1], ['R', 1], ['B', 1], ['R', 1], ['B', 0], ['R', 0], ['R', 0], ['B', 0], ['B', 0], ['R', 0], ['R', 1], ['B', 1], ['R', 1], ['B', 1], ['R', 0], ['B', 0], ['B', 0], ['R', 0]];
  const steps = seq.map(([s, ban], i) => `<div class="bp-step ${s === 'B' ? 'is-blue' : 'is-red'}${ban ? ' is-ban' : ''}${i === seq.length - 1 ? ' is-now' : ''}">${i + 1}</div>`).join('');
  return `<section class="stage scene-bp"><div class="bp-wrap">
  <header class="scene-head"><div class="head-left"><span class="kicker">2025 ARENA SUMMER · PLAYOFFS · 胜者组决赛</span><span class="head-title">BP 板 · 禁用与选用</span></div><div class="head-center"><span class="chip">GLOBAL BP</span><span class="chip">BO7 · 第 5 局</span></div><div class="head-right"><span class="live-pill">LIVE</span></div></header>
  <div class="bp-main">${bpTeam('left', BLUE, -1)}
  <div class="bp-center"><div class="bp-round"><span class="dot"></span>第二轮选用 · 红方</div><div class="bp-timer-ring" style="--progress:68"><div class="bp-timer-inner"><span class="bp-time">00:32</span><span class="bp-time-label">OPERATION</span></div></div><div class="bp-scoreline"><span class="score-blue">2</span><span class="vs">VS</span><span class="score-red">1</span></div><div class="bp-rule">全局 BP · 七局四胜 · 蓝方 5 选 / 红方 4 选</div></div>
  ${bpTeam('right', RED, 4)}</div>
  <footer class="bp-foot"><span class="bp-foot-label">BP 顺序</span><div class="bp-steps">${steps}</div></footer>
  </div>${NOTE}</section>`;
}

function sceneLineup() {
  const row = (side, team) => {
    const cards = team.picks.map((p, i) => { const h = H(p.hero); return `<article class="lu-card"><div class="lu-portrait"><img src="${avatar(p.hero)}" alt="${p.hero}"><div class="lu-lane">${p.lane}</div><div class="lu-num">0${i + 1}</div></div><div class="lu-info"><div class="lu-hero">${p.hero}</div><div class="lu-player">${team.name}.${p.player}</div><div class="lu-tags"><img src="${spellIcon(p.spell.key)}" alt="${p.spell.name}"><span>${p.spell.name}</span><i>·</i><span>${h.classes[0]}</span></div></div></article>`; }).join('');
    return `<div class="lu-row lu-row--${side}"><div class="lu-team"><img class="team-logo" src="${comp(team.logo)}" alt="${team.name}"><div class="lu-team-name">${team.name}</div><div class="lu-team-sub">${team.short} SIDE · ${team.series}</div></div><div class="lu-cards">${cards}</div></div>`;
  };
  return `<section class="stage scene-lineup"><div class="lu-wrap">
  <header class="scene-head"><div class="head-left"><span class="kicker">STARTING LINEUP · GAME 5</span><span class="head-title">首发阵容</span></div><div class="head-center"><span class="chip">BO7 · 第 5 局</span><span class="chip">沧溟 2 : 1 凌云</span></div><div class="head-right"><span class="live-pill">LIVE</span></div></header>
  <div class="lu-rows">${row('blue', BLUE)}${row('red', RED)}</div>
  </div>${NOTE}</section>`;
}

function sceneVersus() {
  const side = (cls, team) => `<div class="vs-side vs-side--${cls}"><img class="vs-logo" src="${comp(team.logo)}" alt="${team.name}"><div class="vs-team-name">${team.name}</div><div class="vs-team-en">${team.full}</div><div class="vs-record"><span>${team.record}</span><span>${team.side}</span></div><ul class="vs-roster">${team.picks.map(p => `<li><span class="lane">${p.lane}</span><b>${team.name}.${p.player}</b></li>`).join('')}</ul></div>`;
  return `<section class="stage scene-versus"><div class="vs-bg vs-bg--left"></div><div class="vs-bg vs-bg--right"></div><div class="vs-split"></div><div class="vs-wrap">
  <header class="scene-head scene-head--center"><span class="kicker">2025 ARENA SUMMER · PLAYOFFS · 胜者组决赛 · 赛前对阵</span></header>
  <div class="vs-main">${side('blue', BLUE)}<div class="vs-center"><img class="vs-badge" src="${comp('vs-badge.svg')}" alt="VS"><div class="vs-format">BO7</div><div class="vs-date">07.12 SAT · 19:00</div><div class="vs-venue">上海 · 沧溟电竞中心</div></div>${side('red', RED)}</div>
  <footer class="vs-foot"><img src="${comp('trophy.svg')}" alt=""><span>胜者组决赛</span><span class="dot"></span><span>胜者晋级总决赛</span><span class="vs-note">示例模板 · 队伍与选手均为虚构 · 非官方赛事</span></footer>
  </div></section>`;
}

function sceneScoreboard() {
  const minis = (side, team) => `<div class="sb-hero-side sb-hero-side--${side}">${team.picks.map(p => `<img src="${avatar(p.hero)}" alt="${p.hero}" title="${p.hero}">`).join('')}</div>`;
  return `<section class="stage scene-scoreboard"><div class="sb-backdrop"><div class="sb-backdrop-label">游戏画面区 · OBS 叠加时替换为采集源（.stage--transparent 可去底）</div></div>
  <div class="stage-ui">
  <div class="sb-top">
  <div class="sb-event"><span class="kicker">星海电竞联赛 · 季后赛</span><span class="sb-game">第 5 局 · BO7</span></div>
  <div class="sb-live"><span class="live-pill">LIVE</span></div>
  <div class="sb-bar"><div class="sb-team sb-team--blue"><img src="${comp(BLUE.logo)}" alt="沧溟"><div class="sb-team-txt"><b>沧溟</b><span>CM · SERIES 2</span></div></div><div class="sb-kills sb-kills--blue">12</div><div class="sb-mid"><div class="sb-time">14:32</div><div class="sb-diff">经济领先 +3.2K</div></div><div class="sb-kills sb-kills--red">9</div><div class="sb-team sb-team--red"><div class="sb-team-txt"><b>凌云</b><span>LY · SERIES 1</span></div><img src="${comp(RED.logo)}" alt="凌云"></div></div>
  <div class="sb-subbar"><div class="sb-obj"><span>防御塔</span><b class="b">6</b><i>vs</i><b class="r">3</b></div><div class="sb-obj"><span>暗影主宰</span><b class="b">2</b><i>vs</i><b class="r">1</b></div><div class="sb-obj"><span>暗影暴君</span><b class="b">1</b><i>vs</i><b class="r">2</b></div><div class="sb-obj"><span>总经济</span><b class="b">62.4K</b><i>vs</i><b class="r">59.2K</b></div><div class="sb-obj"><span>风暴龙王</span><b>未刷新</b></div></div>
  </div>
  <div class="sb-bottom">
  <div class="sb-banner"><div class="sb-banner-head"><span class="kicker">经济走势 · GOLD DIFF</span><b>沧溟 +3.2K</b></div><svg class="sb-spark" viewBox="0 0 560 64" preserveAspectRatio="none"><line class="sp-zero" x1="0" y1="32" x2="560" y2="32"/><polygon class="sp-area" points="0,32 60,30 120,34 180,28 240,24 300,26 360,18 420,14 480,12 560,8 560,32"/><polyline class="sp-red" points="0,32 60,36 120,34 180,40 240,38 300,44 360,42 420,48 480,50 560,54"/><polyline class="sp-blue" points="0,32 60,30 120,34 180,28 240,24 300,26 360,18 420,14 480,12 560,8"/></svg></div>
  <div class="sb-timers"><div class="sb-timer"><span>暗影主宰</span><b>01:45</b></div><div class="sb-timer is-soon"><span>暗影暴君</span><b>00:38</b></div><div class="sb-timer"><span>风暴龙王</span><b>--:--</b></div></div>
  <div class="sb-heroes">${minis('blue', BLUE)}<span class="sb-vsmark">VS</span>${minis('red', RED)}</div>
  </div></div></section>`;
}

function scenePost() {
  const table = (cls, name, en, rows) => `<div class="pm-team pm-team--${cls}"><div class="pm-team-title"><b>${name}</b><span>${en}</span><em>五人数据</em></div><div class="pm-thead"><span>英雄 / 选手</span><span>输出伤害</span><span>承受伤害</span><span>总经济</span><span>参团率</span></div>${rows.map(r => `<div class="pm-row"><div class="pm-hero"><img src="${avatar(r.hero)}" alt="${r.hero}"><div><b>${r.hero}</b><span>${r.lane} · ${name}.${r.player}</span></div></div><div class="pm-stat"><b>${r.dmg}</b><div class="pm-bar"><i style="width:${r.dmgW}%"></i></div></div><div class="pm-stat"><b>${r.taken}</b><div class="pm-bar"><i style="width:${r.takenW}%"></i></div></div><div class="pm-stat is-num"><b>${r.gold}</b></div><div class="pm-stat is-pct"><b>${r.kp}</b></div></div>`).join('')}</div>`;
  return `<section class="stage scene-post"><div class="pm-wrap">
  <header class="scene-head"><div class="head-left"><span class="kicker">POST-MATCH DATA · GAME 6</span><span class="head-title">赛后数据</span></div><div class="head-center"><div class="pm-final"><img src="${comp(BLUE.logo)}" alt="沧溟"><b>沧溟</b><span class="pm-score pm-score--blue">4</span><i>:</i><span class="pm-score pm-score--red">2</span><b>凌云</b><img src="${comp(RED.logo)}" alt="凌云"></div></div><div class="head-right">用时 18:42 · 第 6 局<span class="chip chip--live">FINAL</span></div></header>
  <div class="pm-summary"><div class="pm-sum"><span class="pm-sum-label">总击杀</span><div class="pm-sum-val"><b class="b">18</b><em>:</em><b class="r">15</b></div></div><div class="pm-sum"><span class="pm-sum-label">总经济</span><div class="pm-sum-val"><b class="b">64.1K</b><em>:</em><b class="r">58.4K</b></div></div><div class="pm-sum"><span class="pm-sum-label">推塔</span><div class="pm-sum-val"><b class="b">9</b><em>:</em><b class="r">4</b></div></div><div class="pm-sum"><span class="pm-sum-label">主宰 / 暴君</span><div class="pm-sum-val"><b class="b">5</b><em>:</em><b class="r">3</b></div></div></div>
  <div class="pm-tables">${table('blue', '沧溟', 'CM', PM_BLUE)}${table('red', '凌云', 'LY', PM_RED)}</div>
  <div class="pm-foot"><span>数据示例：输出伤害 / 承受伤害 / 总经济 / 参团率</span><span>arena-studio · POST-MATCH TEMPLATE</span></div>
  </div></section>`;
}

function sceneMvp() {
  const h = H('李白');
  return `<section class="stage scene-mvp"><div class="mvp-rays"></div>
  <div class="mvp-portrait"><div class="mvp-ring"></div><img class="mvp-img" src="${avatar('李白')}" alt="李白"><div class="mvp-name-strip"><span>李白</span><i>${h.title} · ${h.lanes.join(' / ')}</i></div></div>
  <div class="mvp-left"><header class="mvp-head"><span class="kicker">2025 ARENA SUMMER · PLAYOFFS · GAME 6 · 沧溟 vs 凌云</span></header>
  <div class="mvp-badge"><img src="${comp('mvp-badge.svg')}" alt="MVP"><div class="mvp-badge-txt"><span>本局最佳选手</span><b>GAME MVP</b></div></div>
  <div class="mvp-player">沧溟.<em>青岚</em></div>
  <div class="mvp-meta"><span class="chip chip--gold">打野</span><span>${h.name}</span><span class="sep"></span><span>${h.classes.join(' / ')}</span><span class="sep"></span><span>沧溟 CM</span></div>
  <div class="mvp-kda"><div><b>4</b><span>击杀</span></div><i>/</i><div><b>0</b><span>死亡</span></div><i>/</i><div><b>6</b><span>助攻</span></div><div class="mvp-kda-extra"><b>83%</b><span>参团率</span></div></div>
  <div class="mvp-bars"><div class="mvp-bar"><div class="mvp-bar-label"><span>输出占比</span><b>24.8%</b></div><div class="bar"><i style="width:50%"></i></div></div><div class="mvp-bar"><div class="mvp-bar-label"><span>参团率</span><b>83%</b></div><div class="bar"><i style="width:83%"></i></div></div><div class="mvp-bar"><div class="mvp-bar-label"><span>经济占比</span><b>22.1%</b></div><div class="bar"><i style="width:44%"></i></div></div></div>
  </div>
  <div class="mvp-foot"><span>沧溟 4 : 2 凌云</span><span class="dot"></span><span>第 6 局 · 18:42</span><span class="dot"></span><span>示例模板 · 数据均为虚构</span></div>
  </section>`;
}

function scenePeak() {
  const side = (cls, team) => `<div class="pk-side pk-side--${cls}">${team.picks.map(p => `<div class="pk-hero"><img src="${avatar(p.hero)}" alt="${p.hero}"><div class="pk-hero-meta"><b>${p.hero}</b><span>${p.lane} · ${team.name}.${p.player}</span></div><span class="pk-hero-lane">${team.en}</span></div>`).join('')}</div>`;
  return `<section class="stage scene-peak"><div class="stage-grid"></div><div class="peak-rays"></div><div class="pk-wrap">
  <header class="pk-head"><span class="kicker">2025 ARENA SUMMER · GRAND FINAL · GAME 7</span><div class="pk-title">巅峰对决</div><div class="pk-sub">PEAK DUEL · 决胜局 · 盲选模式 · 无禁用</div></header>
  <div class="pk-score"><div class="pk-team pk-team--blue"><img src="${comp(BLUE.logo)}" alt="沧溟"><div><b>沧溟</b><span>CM · 蓝色方</span></div></div><div class="pk-nums"><span class="pk-num--blue">3</span><i>:</i><span class="pk-num--red">3</span></div><div class="pk-team pk-team--red"><div><b>凌云</b><span>LY · 红色方</span></div><img src="${comp(RED.logo)}" alt="凌云"></div></div>
  <div class="pk-main">${side('blue', BLUE)}<div class="pk-center"><img src="${comp('peak-emblem.svg')}" alt="巅峰对决"><div class="pk-vs">VS</div></div>${side('red', RED)}</div>
  <footer class="pk-foot"><span>一局定胜负</span><span class="dot"></span><span>双方同时盲选，英雄可重复</span><span class="dot"></span><span>示例模板 · 非官方赛事</span></footer>
  </div></section>`;
}

function sceneEvent() {
  return `<section class="stage scene-event"><div class="ev-wrap">
  <header class="scene-head"><div class="head-left"><span class="kicker">TOURNAMENT INFO</span><span class="head-title">赛事信息</span></div><div class="head-right"><span class="chip chip--gold">示例赛事</span><span>星海杯联赛</span></div></header>
  <div class="ev-main">
  <div class="ev-poster"><div class="ev-season">星海电竞联赛</div><div class="ev-big">夏季赛 <em class="grad-gold">季后赛</em></div><div class="ev-stage">胜者组决赛 · BO7</div><div class="ev-line"></div><div class="ev-meta-grid"><div><span>比赛时间</span><b>07.12 周六 19:00</b></div><div><span>比赛地点</span><b>星海 · 沧溟电竞中心</b></div><div><span>赛事奖金</span><b>¥ 500,000</b></div><div><span>直播平台</span><b>社区直播 / 二路解说</b></div></div><div class="ev-chips"><span>全局 BP</span><span>巅峰对决</span><span>七局四胜</span><span>原创示例</span></div></div>
  <div class="ev-side">
  <div class="ev-card ev-card--match"><div class="ev-card-title"><span>今日对阵</span><b>MATCH DAY</b></div><div class="ev-match"><span class="ev-time">19:00</span><div class="ev-teams"><img src="${comp(BLUE.logo)}" alt="沧溟"><b>沧溟</b><i>VS</i><b>凌云</b><img src="${comp(RED.logo)}" alt="凌云"></div><span class="chip chip--live">BO7</span></div><div class="ev-match"><span class="ev-time">21:00</span><div class="ev-teams"><img src="${comp('logo-placeholder-x.svg')}" alt="星火"><b>星火</b><i>VS</i><b>苍穹</b><img src="${comp('logo-placeholder-c.svg')}" alt="苍穹"></div><span class="chip">表演赛</span></div></div>
  <div class="ev-card ev-card--sched"><div class="ev-card-title"><span>赛程节点</span><b>ROADMAP</b></div><ul class="ev-sched"><li><span>06.01</span><b>常规赛开幕</b><i>已结束</i></li><li><span>06.28</span><b>季后赛开赛</b><i>已结束</i></li><li class="on"><span>07.12</span><b>胜者组决赛</b><i>进行中</i></li><li><span>07.20</span><b>总决赛</b><i>待开始</i></li></ul></div>
  </div></div>
  <footer class="ev-foot"><span>主办 · 示例模板</span><span class="dot"></span><span>赞助商合作位 · PLACEHOLDER</span><span>本页面为原创示例，队伍名 / 赞助商均为虚构，非官方赛事物料</span></footer>
  </div></section>`;
}

const BODIES = { bp: sceneBp, lineup: sceneLineup, versus: sceneVersus, scoreboard: sceneScoreboard, postmatch: scenePost, mvp: sceneMvp, peakevent: scenePeak, eventinfo: sceneEvent };

const page = (theme, key, title, body) => `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=1920, initial-scale=1"><title>${theme.name} · ${title} · arena-studio</title><link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../../shared/base.css"></head><body class="scene-page">${body}</body></html>\n`;

const tokensCss = (theme) => `/* arena-studio frosted-glass theme: ${theme.name} (${theme.id}) · generated by tools/build-templates.mjs */\n:root{${Object.entries(theme.tokens).map(([k, v]) => `${k}:${v};`).join('')}}\n`;

for (const theme of THEMES) {
  const dir = path.join(T, theme.id);
  fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'preview'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tokens.css'), tokensCss(theme));
  fs.writeFileSync(path.join(dir, 'theme.json'), JSON.stringify({ id: theme.id, name: theme.name, en: theme.en, description: theme.desc, dark: theme.dark, fonts: theme.fonts, tokens: theme.tokens, safeArea: SAFE, scenes: SCENES.map(([k, n]) => ({ key: k, name: n, file: `scenes/${k}.html`, preview: `preview/${k}.png` })) }, null, 2));
  for (const [key, title] of SCENES) {
    fs.writeFileSync(path.join(dir, 'scenes', key + '.html'), page(theme, key, title, BODIES[key]()));
  }
  fs.writeFileSync(path.join(dir, 'gallery.html'), galleryPage(theme));
}

function galleryPage(theme) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${theme.name} · 全部场景 · arena-studio</title><link rel="stylesheet" href="../shared/base.css"><style>.gallery-head .kicker{color:#a86a00}</style></head><body class="gallery-page"><div class="gallery-head"><div><div class="kicker">ARENA-STUDIO · ${theme.en}</div><h1>${theme.name} · 8 个 1920×1080 场景</h1><p>${theme.desc}</p></div><div class="gh-right">主题文件：tokens.css / theme.json<br>场景源码：scenes/*.html</div></div><div class="gallery-grid">${SCENES.map(([key, title]) => `<div class="gallery-item"><div class="gi-frame"><iframe src="scenes/${key}.html" scrolling="no" tabindex="-1"></iframe></div><div class="gi-cap"><b>${title}</b><span>${key}.html · 1920×1080</span></div></div>`).join('')}</div><script>function fit(){document.querySelectorAll('.gallery-item').forEach(function(it){var f=it.querySelector('iframe'),fr=it.querySelector('.gi-frame');if(f&&fr){f.style.transform='scale('+(fr.clientWidth/1920)+')';}});}addEventListener('resize',fit);fit();</script></body></html>`;
}

// ---------- overview page (rendered to preview/theme-overview.png) ----------
function overviewPage() {
  const blocks = THEMES.map(theme => {
    const swatchKeys = ['--bg-0', '--bg-1', '--bg-2', '--primary', '--primary-2', '--blue', '--red', '--accent', '--accent-2', '--accent-deep'];
    const sw = swatchKeys.map(k => `<div class="ov-sw"><i style="background:${theme.tokens[k]}"></i><span>${k.replace('--', '')}<br><b>${theme.tokens[k]}</b></span></div>`).join('');
    const thumbs = ['versus', 'bp', 'mvp', 'peakevent'].map(key => `<figure><img src="../${theme.id}/preview/${key}.png" alt="${key}"><figcaption>${SCENES.find(s => s[0] === key)[1]}</figcaption></figure>`).join('');
    return `<section class="ov-theme"><div class="ov-theme-head"><div><span class="ov-id">${theme.id}</span><h2>${theme.name}</h2><p>${theme.en} · ${theme.desc}</p></div><div class="ov-tag">${theme.dark ? 'DARK THEME' : 'LIGHT THEME · SILVER GLASS'}<br><span>${SCENES.length} 场景 · tokens.css</span></div></div><div class="ov-palette">${sw}</div><div class="ov-thumbs">${thumbs}</div><div class="ov-scenes">${SCENES.map(([k, n]) => `<span>${n} <b>${k}.html</b></span>`).join('')}</div></section>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>arena-studio 主题总览</title><link rel="stylesheet" href="../shared/base.css"><style>
  body.gallery-page{width:1920px;background:radial-gradient(ellipse at 20% 0%,#ffffff 0%,transparent 45%),linear-gradient(160deg,#f8fbff 0%,#eef3fa 55%,#e3edf9 100%)}
  .ov-head{padding:48px 64px 26px;display:flex;align-items:flex-end;justify-content:space-between;border-bottom:1px solid rgba(45,95,180,.2)}
  .ov-head .kicker{color:#a86a00;font-size:16px}
  .ov-head h1{margin:10px 0 6px;font-size:56px;font-weight:900;letter-spacing:.06em;color:#081a35;line-height:1.1}
  .ov-head p{margin:0;color:#4a6488;font-size:18px;letter-spacing:.04em}
  .ov-head .ovh-right{text-align:right;color:#5b769c;font-size:15px;line-height:1.8;white-space:nowrap}
  .ov-body{padding:24px 64px 30px;display:flex;flex-direction:column;gap:22px}
  .ov-theme{border:1px solid rgba(45,95,180,.2);border-radius:20px;padding:22px 24px 18px;background:rgba(255,255,255,.82);box-shadow:0 18px 44px -30px rgba(28,70,140,.3)}
  .ov-theme-head{display:flex;justify-content:space-between;align-items:flex-start;gap:20px}
  .ov-theme-head h2{margin:2px 0 4px;font-size:34px;font-weight:900;letter-spacing:.06em;color:#081a35;display:inline-block}
  .ov-id{display:inline-block;margin-right:12px;font-family:var(--font-num,'Bahnschrift',sans-serif);font-size:13px;letter-spacing:.14em;color:#9a6400;border:1px solid rgba(168,106,0,.45);background:rgba(240,168,28,.1);padding:3px 9px;border-radius:6px;vertical-align:6px}
  .ov-theme-head p{margin:0;color:#4a6488;font-size:15px}
  .ov-tag{text-align:right;font-family:var(--font-num,'Bahnschrift',sans-serif);font-size:13px;letter-spacing:.16em;color:#9a6400;line-height:1.8;white-space:nowrap}
  .ov-tag span{color:#6b82a6;letter-spacing:.06em}
  .ov-palette{display:flex;gap:8px;margin:14px 0 14px;flex-wrap:wrap}
  .ov-sw{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.7);border:1px solid rgba(45,95,180,.16);border-radius:9px;padding:5px 10px 5px 6px}
  .ov-sw i{width:26px;height:26px;border-radius:6px;border:1px solid rgba(8,26,53,.16);box-shadow:inset 0 0 0 1px rgba(255,255,255,.6);display:block}
  .ov-sw span{font-size:10px;line-height:1.25;color:#5b769c;letter-spacing:.04em}
  .ov-sw b{font-family:var(--font-num,'Bahnschrift',monospace);font-size:11px;color:#0b1c36;font-weight:700}
  .ov-thumbs{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
  .ov-thumbs figure{margin:0;border-radius:12px;overflow:hidden;background:#e9f1fb;border:1px solid rgba(45,95,180,.2);box-shadow:0 14px 30px -22px rgba(28,70,140,.3)}
  .ov-thumbs img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}
  .ov-thumbs figcaption{padding:7px 12px;font-size:13px;font-weight:700;color:#0b1c36;background:rgba(255,255,255,.86);display:flex;justify-content:space-between}
  .ov-scenes{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
  .ov-scenes span{font-size:12px;color:#3c5c8c;background:rgba(255,255,255,.7);border:1px solid rgba(45,95,180,.18);padding:4px 10px;border-radius:999px}
  .ov-scenes b{font-family:var(--font-num,'Bahnschrift',monospace);font-weight:600;color:#6b82a6;margin-left:4px}
  .ov-foot{display:flex;justify-content:space-between;align-items:center;padding:0 64px 26px;color:#6b82a6;font-size:13px;letter-spacing:.05em}
  .ov-foot b{color:#9a6400;font-weight:700}
  </style></head><body class="gallery-page"><div class="ov-head"><div><div class="kicker">ARENA-STUDIO · VISUAL TEMPLATE SYSTEM</div><h1>ARENA 赛事导播视觉主题总览</h1><p>3 套原创主题 · 银白水晶翼浅色磨砂玻璃设计语言 · 每套 8 个 1920×1080 转播场景模板 · 统一 Design Tokens</p></div><div class="ovh-right">画布 1920×1080 · Title Safe x 96–1824 / y 54–1026<br>英雄头像为项目生成的原创占位图，队伍 / 选手 / 数据均为虚构示例<br>原创模板 · 非官方赛事物料 · 学校赛事可直接使用</div></div><div class="ov-body">${blocks}</div><div class="ov-foot"><span>输出：assets/templates/{主题}/scenes/*.html &amp; preview/*.png</span><span>用法见 <b>assets/templates/README.md</b></span></div></body></html>`;
}
fs.mkdirSync(path.join(T, 'preview'), { recursive: true });
fs.writeFileSync(path.join(T, 'preview', 'overview.html'), overviewPage());
fs.writeFileSync(path.join(T, '_themes_manifest.json'), JSON.stringify(THEMES.map(t => ({ id: t.id, name: t.name, en: t.en, dark: t.dark, tokens: t.tokens })), null, 2));
console.log('built themes:', THEMES.map(t => t.id).join(', '));
console.log('scene html files:', THEMES.length * SCENES.length);