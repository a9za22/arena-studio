// Hero catalog (API first, static assets fallback), lanes, search, labels
import { GET } from './api.js';

export const LANES = [
  { key: 'top', name: '对抗路', en: 'CLASH', short: '对抗' },
  { key: 'jungle', name: '打野', en: 'JUNGLE', short: '打野' },
  { key: 'mid', name: '中路', en: 'MID', short: '中路' },
  { key: 'adc', name: '发育路', en: 'ADC', short: '发育' },
  { key: 'support', name: '游走', en: 'ROAM', short: '游走' }
];
export const LANE_KEYS = LANES.map(l => l.key);
export const LANE_NAME = Object.fromEntries(LANES.map(l => [l.key, l.name]));
export const LANE_EN = Object.fromEntries(LANES.map(l => [l.key, l.en]));
const CN2LANE = { '对抗路': 'top', '打野': 'jungle', '中路': 'mid', '发育路': 'adc', '游走': 'support', top: 'top', jungle: 'jungle', mid: 'mid', adc: 'adc', support: 'support' };
export function normLane(x) { return CN2LANE[String(x || '').trim()] || null; }

const state = { list: [], map: new Map(), loaded: false, error: null, source: 'api' };

function absUrl(u) {
  if (!u) return '';
  const s = String(u);
  if (/^(https?:|data:|blob:|\/)/.test(s)) return s;
  return '/assets/heroes/' + s.replace(/^\/+/, '');
}
function normalizeHero(h) {
  const id = String(h.id);
  const lanes = (Array.isArray(h.lanes) ? h.lanes : []).map(normLane).filter(Boolean);
  const im = h.images || {};
  const avatar = absUrl(im.avatar || h.avatar || '');
  return Object.assign({}, h, {
    id,
    name: h.name || id,
    pinyin: String(h.pinyin || h.slug || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
    initials: String(h.initials || h.initialsPinyin || '').toLowerCase(),
    aliases: Array.isArray(h.aliases) ? h.aliases : [],
    lanes,
    images: { avatar, portrait: absUrl(im.portrait) || avatar, ban: absUrl(im.ban) || avatar, background: absUrl(im.background) || '' },
    raw: h
  });
}
export function getHeroes() { return state.list; }
export function getHero(id) { return id === null || id === undefined ? null : (state.map.get(String(id)) || null); }
export function heroName(id) { const h = getHero(id); return h ? h.name : (id ? String(id) : '—'); }
export function catalogLoaded() { return state.loaded; }
export function catalogError() { return state.error; }

export async function loadCatalog(force = false) {
  if (state.loaded && !force) return state.list;
  try {
    const res = await GET('/api/catalog/heroes');
    const items = Array.isArray(res) ? res : (res.items || (res.data && res.data.items) || []);
    if (items.length) {
      state.list = items.map(normalizeHero);
      state.map = new Map(state.list.map(h => [h.id, h]));
      state.loaded = true; state.error = null; state.source = 'api';
      return state.list;
    }
  } catch (e) { /* fall through to static assets */ }
  try {
    const r = await fetch('/assets/heroes/heroes.json');
    if (r.ok) {
      const arr = await r.json();
      const items = Array.isArray(arr) ? arr : (arr.heroes || arr.items || []);
      state.list = items.map(h => normalizeHero(Object.assign({}, h, {
        id: h.slug || h.pinyin || String(h.id),
        lanes: h.lanes || h.roles || [],
        images: { avatar: absUrl(h.avatar) }
      })));
      state.map = new Map(state.list.map(h => [h.id, h]));
      state.loaded = true; state.source = 'assets';
      return state.list;
    }
  } catch (e) {}
  state.error = '英雄数据加载失败';
  state.list = []; state.map = new Map();
  return state.list;
}

export function searchHeroes(q) {
  const query = String(q || '').trim().toLowerCase();
  if (!query) return state.list.map(hero => ({ hero, score: 0 }));
  const out = [];
  for (const hero of state.list) {
    let score = 0;
    const name = hero.name.toLowerCase();
    if (name === query) score = 100;
    else if (name.startsWith(query)) score = 90;
    else if (name.includes(query)) score = 70;
    else if (hero.pinyin && hero.pinyin === query) score = 85;
    else if (hero.pinyin && hero.pinyin.startsWith(query)) score = 75;
    else if (hero.initials && hero.initials.startsWith(query)) score = 65;
    else if (hero.aliases.some(a => String(a).toLowerCase().includes(query))) score = 50;
    else if (hero.pinyin && hero.pinyin.includes(query)) score = 35;
    else if (hero.title && hero.title.toLowerCase().includes(query)) score = 20;
    if (score > 0) out.push({ hero, score });
  }
  out.sort((a, b) => b.score - a.score || a.hero.name.localeCompare(b.hero.name, 'zh'));
  return out;
}

// Team / player helpers
export function teamOf(state, side) { return state && state.teams ? state.teams[side] : null; }
export function playerById(team, id) {
  if (!team) return null;
  if (id) {
    const p = (team.players || []).find(p => p.id === id) || (team.subs || []).find(p => p.id === id);
    if (p) return p;
  }
  return null;
}
export function playerAtLane(team, lane) {
  if (!team) return null;
  return (team.players || []).find(p => p.lane === lane) || (team.players || [])[LANE_KEYS.indexOf(lane)] || null;
}
export function currentGame(state) {
  if (!state || !state.games || typeof state.games !== 'object' || !state.games.length) return null;
  const i = Math.min(Math.max(0, Number(state.currentGameIndex) || 0), state.games.length - 1);
  return state.games[i] || null;
}
export function sideOfHeroPick(heroId) { return getHero(heroId); }
export function heroImg(hero, cls = '') {
  if (!hero) return '<span class="hero-ph ' + cls + '">?</span>';
  const ch = esc8(hero.name.slice(0, 1));
  return '<span class="hero-img ' + cls + '"><img loading="lazy" decoding="async" src="' + esc8(hero.images.avatar) + '" alt="' + esc8(hero.name) + '" onerror="this.style.display=\'none\';this.parentNode.classList.add(\'broken\')"><i>' + ch + '</i></span>';
}
export function esc8(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export function teamAbbr(team) {
  if (!team) return '—';
  return team.shortName || (team.name || '?').slice(0, 3);
}
export function playerHero(state, side, playerId) {
  const game = currentGame(state);
  if (!game) return null;
  const lineup = game.lineup && game.lineup.teams && game.lineup.teams[side];
  if (!lineup) return null;
  for (const lane of LANE_KEYS) {
    if (lineup[lane] && lineup[lane].playerId === playerId && lineup[lane].heroId) return getHero(lineup[lane].heroId);
  }
  return null;
}
