// Arena Studio assets acceptance test
import fs from 'node:fs';
import path from 'node:path';
import { startServer, makeApi, ROOT, TestRun, assert, eq, deepEq, sleep } from './lib/harness.mjs';

const ASSETS = path.join(ROOT, 'assets');
const WEB = path.join(ROOT, 'web');
const SCENES = ['bp', 'eventinfo', 'lineup', 'mvp', 'peakevent', 'postmatch', 'scoreboard', 'versus'];
const THEMES = ['classic-silver', 'peak-purple', 'warm-gold'];
const srv = await startServer({ tag: 'assets' });
const api = makeApi(srv.base);
const run = new TestRun('素材验收 (assets)');

async function fetchStatus(url) {
  const r = await fetch(srv.base + url);
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type') || '', bytes: buf.length, buf, cache: r.headers.get('cache-control') || '', etag: r.headers.get('etag') };
}

try {
  run.group('主题模板 / tokens');

  await run.test('3 主题目录存在且每个含 8 个场景页面、tokens.css、theme.json、gallery 与预览图', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ASSETS, 'templates', '_themes_manifest.json'), 'utf8'));
    assert(Array.isArray(manifest) && manifest.length === 3, 'themes manifest 3 entries');
    for (const t of THEMES) {
      const dir = path.join(ASSETS, 'templates', t);
      assert(fs.existsSync(dir), 'theme dir ' + t);
      for (const f of ['tokens.css', 'theme.json', 'gallery.html']) {
        const p = path.join(dir, f);
        assert(fs.existsSync(p) && fs.statSync(p).size > 40, t + '/' + f + ' exists non-empty');
      }
      for (const s of SCENES) {
        const p = path.join(dir, 'scenes', s + '.html');
        assert(fs.existsSync(p) && fs.statSync(p).size > 100, t + '/scenes/' + s + '.html exists non-empty');
      }
      // theme.json 字段
      const tj = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8'));
      eq(tj.id, t, 'theme.json id ' + t);
      assert(tj.tokens && typeof tj.tokens['--bg-0'] === 'string' && typeof tj.tokens['--text'] === 'string', 'theme tokens');
      // tokens.css 包含关键 CSS 变量
      const css = fs.readFileSync(path.join(dir, 'tokens.css'), 'utf8');
      assert(/--blue\s*:/.test(css) && /--red\s*:/.test(css), 'tokens.css defines --blue/--red');
    }
  });

  await run.test('主题通过 HTTP 可打开（tokens.css/8 场景页/gallery/预览图），带缓存头与 ETag 304', async () => {
    for (const t of THEMES) {
      const tok = await fetchStatus('/assets/templates/' + t + '/tokens.css');
      eq(tok.status, 200, 'tokens ' + t); assert(/css/.test(tok.type), 'tokens content-type'); assert(tok.bytes > 100, 'tokens bytes');
      assert(tok.cache.includes('max-age'), 'tokens cache-control: ' + tok.cache);
      for (const s of SCENES) {
        const r = await fetchStatus('/assets/templates/' + t + '/scenes/' + s + '.html');
        eq(r.status, 200, t + ' scene ' + s); assert(/html/.test(r.type), 'html type');
        const html = r.buf.toString('utf8');
        assert(/<html/i.test(html) && /<body/i.test(html), 'scene html structure ' + t + '/' + s);
      }
      const g = await fetchStatus('/assets/templates/' + t + '/gallery.html');
      eq(g.status, 200, 'gallery ' + t);
      const prev = await fetchStatus('/assets/templates/' + t + '/preview/bp.png');
      eq(prev.status, 200, 'preview ' + t); assert(prev.bytes > 5000, 'preview bytes');
      // ETag 304
      if (tok.etag) {
        const r304 = await fetch(srv.base + '/assets/templates/' + t + '/tokens.css', { headers: { 'If-None-Match': tok.etag } });
        eq(r304.status, 304, 'ETag 304 ' + t);
      }
    }
  });

  await run.test('三套主题 tokens 实际不同（非同一份拷贝）+ overlay.css 引用主题变量 + overlay 加载 tokens.css', async () => {
    const css = {};
    for (const t of THEMES) css[t] = fs.readFileSync(path.join(ASSETS, 'templates', t, 'tokens.css'), 'utf8');
    assert(css['classic-silver'] !== css['peak-purple'] && css['peak-purple'] !== css['warm-gold'], 'themes differ');
    const names = THEMES.map((t) => JSON.parse(fs.readFileSync(path.join(ASSETS, 'templates', t, 'theme.json'), 'utf8')).name);
    assert(new Set(names).size === 3, 'theme names distinct: ' + names.join(','));
    const ovCss = fs.readFileSync(path.join(WEB, 'css', 'overlay.css'), 'utf8');
    assert(/var\(--blue\)/.test(ovCss) || /var\(--accent/.test(ovCss), 'overlay.css uses theme CSS variables');
    const ovHtml = fs.readFileSync(path.join(WEB, 'overlay.html'), 'utf8');
    assert(/\/assets\/templates\/classic-silver\/tokens\.css/.test(ovHtml), 'overlay.html links theme tokens.css');
    const ovJs = fs.readFileSync(path.join(WEB, 'js', 'overlay.js'), 'utf8');
    assert(/\/assets\/templates\//.test(ovJs) && /tokens\.css/.test(ovJs), 'overlay.js switches tokens.css by theme');
    assert(/TEMPLATE_STYLES\s*=\s*\[\s*'classic-silver'\s*,\s*'peak-purple'\s*,\s*'warm-gold'/.test(ovJs), 'overlay.js knows 3 template styles');
    // 前端主题设置页列出 3 主题（通过 /api/catalog/styles 获取）
    const st = await api.get('/api/catalog/styles');
    eq(st.json.items.length, 3);
    deepEq(st.json.items.map((s) => s.id).sort(), THEMES.slice().sort());
  });

  run.group('英雄 / 召唤师技能');

  await run.test('heroes.json 136 英雄与头像文件一一对应、唯一 slug、头像均为可打开的原创占位 SVG', async () => {
    const heroes = JSON.parse(fs.readFileSync(path.join(ASSETS, 'heroes', 'heroes.json'), 'utf8'));
    eq(heroes.length, 136, 'heroes.json count');
    const slugs = new Set();
    const avatarFiles = new Set();
    for (const h of heroes) {
      assert(typeof h.slug === 'string' && h.slug.length > 0, 'slug ' + JSON.stringify(h).slice(0, 80));
      assert(!slugs.has(h.slug), 'duplicate slug ' + h.slug); slugs.add(h.slug);
      assert(typeof h.name === 'string' && h.name.length > 0, 'name ' + h.slug);
      assert(typeof h.pinyin === 'string' && h.pinyin.length > 0, 'pinyin ' + h.slug);
      assert(Array.isArray(h.lanes) && h.lanes.length > 0, 'lanes ' + h.slug);
      assert(typeof h.avatar === 'string' && h.avatar.startsWith('avatars/'), 'avatar path ' + h.slug + ' ' + h.avatar);
      const ap = path.join(ASSETS, 'heroes', h.avatar);
      assert(fs.existsSync(ap) && fs.statSync(ap).size > 500, 'avatar file exists ' + h.avatar);
      avatarFiles.add(h.avatar);
    }
    eq(avatarFiles.size, 136, 'unique avatar files');
    const dirAvatars = fs.readdirSync(path.join(ASSETS, 'heroes', 'avatars')).filter((f) => /\.(svg|jpg|jpeg|png|webp)$/i.test(f));
    eq(dirAvatars.length, 136, 'avatars dir files');
    for (const f of dirAvatars) assert(avatarFiles.has('avatars/' + f), 'avatar orphan ' + f);
    // API 目录与文件一致
    const cat = await api.get('/api/catalog/heroes');
    eq(cat.json.items.length, 136, 'API heroes 136');
    eq(cat.json.total, 136);
    deepEq(cat.json.items.map((h) => h.id).sort(), heroes.map((h) => h.slug).sort(), 'API ids == heroes.json slugs');
    // 全部头像 HTTP 200 且为图片
    let checked = 0;
    for (const item of cat.json.items) {
      const r = await fetch(srv.base + item.images.avatar);
      eq(r.status, 200, 'avatar http ' + item.id);
      assert(/image\//.test(r.headers.get('content-type') || ''), 'avatar mime ' + item.id + ': ' + r.headers.get('content-type'));
      const b = Buffer.from(await r.arrayBuffer());
      assert(b.length > 500, 'avatar bytes ' + item.id);
      const svgText = b.toString('utf8').slice(0, 200);
      const isSvg = /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svgText);
      assert(isSvg || (b[0] === 0xFF && b[1] === 0xD8) || (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0x52 && b[1] === 0x49) || (b[0] === 0x47 && b[1] === 0x49), 'avatar image magic ' + item.id);
      checked++;
    }
    eq(checked, 136);
  });

  await run.test('英雄搜索：中文/全拼/首字母/别名；API 返回真实头像路径并被前端 heroes.js 使用', async () => {
    const zh = await api.get('/api/catalog/heroes?q=' + encodeURIComponent('关羽'));
    assert(zh.json.items.some((h) => h.name === '关羽'), '中文搜索');
    const py = await api.get('/api/catalog/heroes?q=guanyu');
    assert(py.json.items.some((h) => h.name === '关羽'), '全拼搜索');
    const ini = await api.get('/api/catalog/heroes?q=gy');
    assert(ini.json.items.some((h) => h.name === '关羽'), '首字母搜索');
    const lane = await api.get('/api/catalog/heroes?lane=jungle');
    assert(lane.json.items.length >= 10 && lane.json.items.every((h) => h.lanes.includes('jungle')), 'lane filter');
    const heroesJs = fs.readFileSync(path.join(WEB, 'js', 'heroes.js'), 'utf8');
    assert(/\/api\/catalog\/heroes/.test(heroesJs), 'frontend loads /api/catalog/heroes');
    assert(/images\.avatar/.test(heroesJs), 'frontend uses hero.images.avatar');
    assert(/\/assets\/heroes\//.test(heroesJs), 'frontend resolves /assets/heroes');
    const ovRender = fs.readFileSync(path.join(WEB, 'js', 'ov-render.js'), 'utf8');
    assert(/images/.test(ovRender) && /assets\/heroes|heroImg|portrait/.test(ovRender), 'overlay renderer uses hero images');
    // 首页/BP 页/阵容等引用真实英雄网格逻辑
    const bpJs = fs.readFileSync(path.join(WEB, 'js', 'pages', 'bp.js'), 'utf8');
    assert(/getHeroes\(\)/.test(bpJs) && /heroImg\(/.test(bpJs), 'BP page renders hero catalog (not placeholders)');
  });

  await run.test('spells.json 12 技能与图标文件匹配、API /catalog/spells 一致', async () => {
    const spells = JSON.parse(fs.readFileSync(path.join(ASSETS, 'heroes', 'spells.json'), 'utf8'));
    eq(spells.length, 12, 'spells.json count');
    const apiSp = await api.get('/api/catalog/spells');
    const items = apiSp.json.items || apiSp.json;
    eq(items.length, 12, 'API spells 12');
    for (const s of spells) {
      assert(s.name && s.pinyin, 'spell fields');
      const iconRel = s.icon || (s.key + '.png');
      const p = path.join(ASSETS, 'heroes', iconRel);
      assert(fs.existsSync(p), 'spell icon exists ' + iconRel);
    }
    for (const s of items) {
      const r = await fetch(srv.base + s.icon);
      eq(r.status, 200, 'spell icon http ' + s.id);
      assert(/image\//.test(r.headers.get('content-type') || ''), 'spell icon mime ' + s.id);
    }
  });

  run.group('音乐');

  await run.test('music 8 首 MP3 可读取、与 _manifest 字节/时长一致、LICENSES.md 存在且含授权说明', async () => {
    const dir = path.join(ASSETS, 'music');
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, '_manifest.json'), 'utf8'));
    eq(manifest.length, 8, 'manifest 8');
    const lic = fs.readFileSync(path.join(dir, 'LICENSES.md'), 'utf8');
    assert(lic.length > 300, 'LICENSES.md non-empty');
    assert(/CC0|Creative Commons|公共领域/i.test(lic), 'LICENSES mentions CC0/license');
    const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.mp3'));
    eq(files.length, 8, 'mp3 files 8');
    for (const t of manifest) {
      const p = path.join(dir, t.fileName);
      assert(fs.existsSync(p), 'track file ' + t.fileName);
      const st = fs.statSync(p);
      assert(st.size > 100000, 'track bytes');
      if (typeof t.bytes === 'number') eq(st.size, t.bytes, 'manifest bytes ' + t.id);
      const buf = fs.readFileSync(p);
      // MP3 头：ID3 或帧同步 0xFF 0xEx
      const isId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33;
      const isFrame = buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0;
      assert(isId3 || isFrame, 'mp3 magic ' + t.fileName);
    }
    // API 目录与 manifest 一致且 URL 可访问
    const cat = await api.get('/api/catalog/music');
    eq(cat.json.items.length, 8, 'API music 8');
    for (const t of manifest) {
      const apiT = cat.json.items.find((x) => x.id === t.id);
      assert(apiT, 'API track ' + t.id);
      eq(apiT.url, '/assets/music/' + t.fileName);
      const r = await fetch(srv.base + apiT.url);
      eq(r.status, 200, 'track http ' + t.fileName);
      const buf = Buffer.from(await r.arrayBuffer());
      eq(buf.length, fs.statSync(path.join(dir, t.fileName)).size, 'http bytes == disk bytes ' + t.fileName);
      assert(/audio|mpeg/.test(r.headers.get('content-type') || ''), 'audio mime ' + t.fileName);
    }
    // 前端音乐页加载 API 曲目（非仅硬编码占位）
    const musicJs = fs.readFileSync(path.join(WEB, 'js', 'pages', 'music.js'), 'utf8');
    assert(/\/api\/catalog\/music/.test(musicJs), 'music page fetches /api/catalog/music');
    assert(/\/assets\/music\//.test(musicJs), 'music page references /assets/music');
  });

  run.group('前端真实使用 assets');

  await run.test('前端源码引用目录数据（英雄/主题/音乐/模板预览）且非占位 only', async () => {
    const files = {
      heroes: path.join(WEB, 'js', 'heroes.js'),
      overlay: path.join(WEB, 'js', 'overlay.js'),
      ovRender: path.join(WEB, 'js', 'ov-render.js'),
      console: path.join(WEB, 'js', 'console.js'),
      musicPage: path.join(WEB, 'js', 'pages', 'music.js'),
      settings: path.join(WEB, 'js', 'pages', 'settings.js'),
      overlayHtml: path.join(WEB, 'overlay.html'),
    };
    const src = {};
    for (const [k, f] of Object.entries(files)) src[k] = fs.readFileSync(f, 'utf8');
    // 英雄数据：API catalogue + 本地 /assets/heroes/heroes.json 兜底
    assert(/\/api\/catalog\/heroes/.test(src.heroes) && /assets\/heroes\/heroes\.json/.test(src.heroes), 'heroes.js uses API + assets json');
    // 主题：overlay 按主题切换 /assets/templates/<theme>/tokens.css；settings 硬编码主题下拉（包含 3 个真实模板主题）
    assert(/assets\/templates\//.test(src.overlay), 'overlay uses templates path');
    for (const t of THEMES) assert(src.settings.includes("'" + t + "'"), 'settings lists real theme ' + t);
    assert(/loadCatalog/.test(src.overlay), 'overlay loads hero catalog from API/assets');
    // 音乐：catalog API + assets/music
    assert(/\/api\/catalog\/music/.test(src.musicPage) && /assets\/music\//.test(src.musicPage), 'music page uses API + assets');
    // overlay 渲染使用英雄图片
    assert(/images/.test(src.ovRender) && /heroImg|portrait|avatar/.test(src.ovRender), 'overlay uses hero images');
    // 控制台/Overlay 模板预览在 settings 或其他页使用 previewUrl/baseUrl（主题卡片）
    const anyTemplateUse = Object.values(src).some((s) => /assets\/templates\/|previewUrl/.test(s));
    assert(anyTemplateUse, 'frontend references templates/previewUrl');
    // 运行时：/assets/heroes/heroes.json 可访问
    const hr = await fetchStatus('/assets/heroes/heroes.json');
    eq(hr.status, 200, 'assets heroes.json http'); assert(hr.bytes > 30000, 'heroes.json size');
    // 运行时：overlay 需要的模板 tokens.css 都在服务端可访问
    for (const t of THEMES) eq((await fetchStatus('/assets/templates/' + t + '/tokens.css')).status, 200);
    // 静态兜底：服务端未返回占位页（真实 index/overlay 被加载）
    const idx = await fetchStatus('/');
    assert(idx.buf.toString('utf8').includes('/js/console.js') && !idx.buf.toString('utf8').includes('HOME_PLACEHOLDER'), 'real console index served');
    const ov = await fetchStatus('/overlay/scene?room=ABC123');
    assert(ov.buf.toString('utf8').includes('/js/overlay.js'), 'real overlay html served');
  });

} catch (e) {
  console.error('FATAL in assets test:', e);
  run.tests.push({ name: 'FATAL', group: 'setup', status: 'failed', error: { message: String(e && e.stack || e).slice(0, 1500) }, ms: 0 });
} finally {
  const out = run.save('assets.json', { serverLogTail: srv.logs.slice(-800) });
  await srv.cleanup();
  process.exit(out.failed > 0 ? 1 : 0);
}
