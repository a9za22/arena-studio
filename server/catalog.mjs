// Catalog: reads real data from assets/ (heroes, spells, templates themes, music)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANES } from './util.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
export const WEB_DIR = path.join(ROOT_DIR, 'web');

const LANE_CN_TO_KEY = { '对抗路': 'top', '打野': 'jungle', '中路': 'mid', '发育路': 'adc', '游走': 'support' };

// Syllable table for pinyin initial extraction (no tones, plus v-as-umlaut variants used by data)
const SYLLABLES = new Set(('a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu long lou lu lua luan lue lun luo lv lve ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nue nuo nv nve o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun yv za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo').split(/\s+/));
const MAX_SYLLABLE = 6;

export function pinyinInitials(pinyin) {
  const s = String(pinyin || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return '';
  let out = '';
  let i = 0;
  while (i < s.length) {
    let matched = '';
    for (let len = Math.min(MAX_SYLLABLE, s.length - i); len >= 1; len--) {
      const piece = s.slice(i, i + len);
      if (SYLLABLES.has(piece)) { matched = piece; break; }
    }
    if (matched) { out += matched[0]; i += matched.length; }
    else { if (out.length === 0) out += s[i]; i += 1; }
  }
  return out;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// ---------------- Heroes ----------------
const heroesRaw = readJson(path.join(ASSETS_DIR, 'heroes', 'heroes.json'));
export const heroes = heroesRaw.map((h) => {
  const id = String(h.slug || h.pinyin || h.id);
  const lanes = [];
  for (const cn of h.lanes || h.roles || []) {
    const key = LANE_CN_TO_KEY[cn];
    if (key && !lanes.includes(key)) lanes.push(key);
  }
  if (!lanes.length) lanes.push('top');
  const pinyin = String(h.pinyin || '').toLowerCase();
  const avatar = '/assets/heroes/' + String(h.avatar || '').replace(/^\/+/, '');
  return {
    id,
    name: String(h.name || id),
    pinyin,
    initials: pinyinInitials(pinyin),
    title: h.title || undefined,
    lanes,
    images: { avatar, portrait: avatar, ban: avatar },
    voiceUrl: null,
    custom: false,
    classes: Array.isArray(h.classes) ? h.classes : [],
    aliases: Array.isArray(h.aliases) ? h.aliases : [],
    placeholder: !!h.placeholder,
  };
});
export const heroById = new Map(heroes.map((h) => [h.id, h]));

export function findHero(id) { return heroById.get(String(id)) || null; }

export function searchHeroes({ q, lane } = {}) {
  let items = heroes;
  if (lane) {
    const laneKey = LANE_CN_TO_KEY[lane] || lane;
    items = items.filter((h) => h.lanes.includes(laneKey));
  }
  const query = (q || '').trim().toLowerCase();
  if (!query) return items.map((h) => ({ ...h, matchType: null }));
  const out = [];
  for (const h of items) {
    let matchType = null;
    if (h.name.includes(q.trim()) || h.id.includes(query)) matchType = 'zh';
    else if (h.pinyin.startsWith(query) || h.pinyin.includes(query)) matchType = 'full';
    else if (h.initials.startsWith(query)) matchType = 'initials';
    else if ((h.title || '').toLowerCase().includes(query)) matchType = 'zh';
    else if (h.aliases.some((a) => String(a).toLowerCase().includes(query))) matchType = 'full';
    if (matchType) out.push({ ...h, matchType });
  }
  out.sort((a, b) => {
    const rank = { zh: 0, full: 1, initials: 2 };
    return (rank[a.matchType] ?? 9) - (rank[b.matchType] ?? 9);
  });
  return out;
}

// ---------------- Spells ----------------
const spellsRaw = readJson(path.join(ASSETS_DIR, 'heroes', 'spells.json'));
export const spells = spellsRaw.map((s) => ({
  id: String(s.key || s.id),
  key: String(s.key || s.id),
  name: String(s.name || ''),
  pinyin: String(s.pinyin || ''),
  aliases: Array.isArray(s.aliases) ? s.aliases : [],
  rank: s.rank || '',
  desc: s.desc || '',
  icon: '/assets/heroes/' + String(s.icon || '').replace(/^\/+/, ''),
}));

// ---------------- Styles (assets/templates 3 themes) ----------------
const THEME_ORDER = ['classic-silver', 'peak-purple', 'warm-gold'];
function loadStyles() {
  const tplDir = path.join(ASSETS_DIR, 'templates');
  const manifestPath = path.join(tplDir, '_themes_manifest.json');
  let ids = THEME_ORDER.slice();
  try {
    const m = readJson(manifestPath);
    if (Array.isArray(m)) {
      const fromManifest = m.map((x) => x.id).filter(Boolean);
      ids = [...new Set([...fromManifest, ...THEME_ORDER])];
    }
  } catch { /* use default order */ }
  const items = [];
  for (const id of ids) {
    const file = path.join(tplDir, id, 'theme.json');
    if (!fs.existsSync(file)) continue;
    const t = readJson(file);
    const tk = t.tokens || {};
    items.push({
      id: t.id || id,
      name: t.name || id,
      family: 'arena-2026',
      dark: t.dark !== false,
      tokens: {
        blue: tk['--blue'] || '#2f8dff',
        red: tk['--red'] || '#ff4d62',
        gold: tk['--accent'] || '#f7c948',
        accent: tk['--primary'] || '#1e8fff',
        bg: tk['--bg-0'] || '#040a18',
        ink: tk['--text'] || '#f2f7ff',
        fontDisplay: (t.fonts && t.fonts.display) || tk['--font-display'] || '',
        fontDigits: tk['--font-num'] || '',
      },
      cssVars: tk,
      baseUrl: '/assets/templates/' + id + '/',
      previewUrl: '/assets/templates/' + id + '/preview/bp.png',
    });
  }
  return items;
}
export const styles = loadStyles();
export const styleIds = styles.map((s) => s.id);
export const allowedThemeIds = new Set([...styleIds, ...['theme-spring', 'theme-summer', 'theme-finals-dark', 'theme-obsidian', 'theme-azure', 'theme-amber', 'theme-challenger', 'theme-jade', 'theme-crimson', 'theme-cobalt']]);
export const DEFAULT_THEME = styleIds[0] || 'classic-silver';

// ---------------- Music ----------------
const MUSIC_CATEGORY = {
  'bp-tension': 'bgm',
  'pick-confirm': 'swap',
  'prematch-intro': 'scene',
  'ingame-loop': 'scene',
  'victory': 'scene',
  'mvp-award': 'scene',
  'intermission': 'scene',
  'peak-duel': 'scene',
};
function loadMusic() {
  const dir = path.join(ASSETS_DIR, 'music');
  const items = [];
  const manifestFile = path.join(dir, '_manifest.json');
  if (fs.existsSync(manifestFile)) {
    const arr = readJson(manifestFile);
    for (const t of arr) {
      if (!t || !t.id) continue;
      items.push({
        id: String(t.id),
        name: String(t.title || t.id),
        category: MUSIC_CATEGORY[t.id] || 'scene',
        url: '/assets/music/' + String(t.fileName || '').replace(/^\/+/, ''),
        durationSec: typeof t.seconds === 'number' ? t.seconds : undefined,
        artist: 'Arena Studio 原创合成（CC0）',
        bpm: t.bpm,
        desc: t.desc || '',
      });
    }
  }
  return items;
}
export const tracks = loadMusic();
export const trackById = new Map(tracks.map((t) => [t.id, t]));
export function findTrack(id) { return trackById.get(String(id)) || null; }
export const MUSIC_DEFAULTS = {
  bgm: trackById.has('bp-tension') ? 'bp-tension' : (tracks[0]?.id ?? null),
  swapDone: trackById.has('pick-confirm') ? 'pick-confirm' : null,
};

// Default per-scene music mapping (trackId by scene)
export function defaultSceneMusic() {
  const pick = (id) => (trackById.has(id) ? id : (tracks[0]?.id ?? null));
  return {
    blank: { trackId: pick('intermission'), volume: 0.4, loop: true },
    beside: { trackId: pick('intermission'), volume: 0.5, loop: true },
    starting: { trackId: pick('prematch-intro'), volume: 0.5, loop: true },
    bp: { trackId: pick('bp-tension'), volume: 0.45, loop: true },
    peak: { trackId: pick('peak-duel'), volume: 0.55, loop: true },
    lineup: { trackId: pick('prematch-intro'), volume: 0.45, loop: true },
    scoreboard: { trackId: pick('ingame-loop'), volume: 0.35, loop: true },
    postgame: { trackId: pick('victory'), volume: 0.5, loop: true },
    mvp: { trackId: pick('mvp-award'), volume: 0.55, loop: true },
    match: { trackId: pick('victory'), volume: 0.5, loop: true },
  };
}

export { LANES };
