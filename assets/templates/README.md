# arena-studio 视觉模板（assets/templates）

3 套原创主题 × 8 个 1920×1080 转播场景模板，纯静态 HTML + CSS 变量 + 可复用 SVG 组件；可直接被前端 iframe/WebView 或后端 OBS 浏览器源加载。三套主题统一为原创浅色玻璃视觉：classic-silver 银白红蓝、peak-purple 银白紫金、warm-gold 暖象牙金。

## 目录结构

```
assets/
├─ templates/
│  ├─ preview/                  主题总览（overview.html → theme-overview.png, 1920×1860）
│  ├─ shared/base.css           全部场景的浅色玻璃样式（使用 tokens 变量）
│  ├─ shared/bg-*.svg           三套主题的水晶翼背景（各 1920×1080，派生自 assets/stage-bg/bp-bg.svg）
│  ├─ shared/grid-*.svg         三套主题的浅色六边形网格
│  ├─ components/*.svg          15 个原创 SVG 组件（占位队标/英雄占位/边框/网格/徽章/奖杯…）
│  ├─ tools/
│  │  ├─ gen-icons.mjs          重新生成 components/*.svg 与 spells 图标
│  │  ├─ build-templates.mjs    从主题定义生成 3 套主题的全部 HTML + tokens.css + theme.json + gallery.html
│  │  ├─ derive-bgs.mjs         从 bp-bg.svg 派生 shared/bg-classic|peak|world.svg
│  │  └─ render-previews.mjs    无头 Edge 截图（24 张场景 + 1 张总览；支持参数过滤）
│  ├─ classic-silver/              经典银白红蓝（浅色）
│  ├─ peak-purple/              巅峰紫金（浅色）
│  └─ warm-gold/              暖金盛典（浅色）
│     ├─ tokens.css             CSS 变量（主题唯一真源）
│     ├─ theme.json             主题元信息（id/name/en/description/tokens）
│     ├─ gallery.html           该主题 8 场景缩略索引
│     ├─ scenes/                bp / lineup / versus / scoreboard / postmatch / mvp / peakevent / eventinfo (.html)
│     └─ preview/               每个场景的 1920×1080 PNG 截图
├─ heroes/                      heroes.json / spells.json / avatars/ / icons/
└─ music/                       8 首原创 mp3 + LICENSES.md
```

## 场景清单（每套主题 8 个，路径 `scenes/<name>.html`）

| 文件 | 场景 | 关键组件与布局 |
|------|------|----------------|
| `bp.html` | BP 板 · 禁用与选用 | 左右队伍面板（各 4 ban + 5 选）、每格英雄头像/名/分路/选手/召唤师技能图标、中央倒计时环 + 轮次标签 + 小局比分、底部 18 步 BP 顺序条 |
| `lineup.html` | 首发阵容 | 2×5 纵向英雄卡（大立绘 + 分路角标 + 选手名 + 技能/职业）+ 左侧队伍标识牌 |
| `versus.html` | 对阵 / 赛前 | 左右占位队标 + 队名 + 战绩 + 5 人分路名单，中央 VS 徽章、BO 赛制、时间地点，斜线分割双色背景 |
| `scoreboard.html` | 计分板 + 数据横幅（局内叠加） | 顶部居中条（蓝方/击杀/时间/红方），下挂 5 项数据横幅，底部经济走势折线、3 个史诗野怪倒计时牌、10 英雄头像条；加 `.stage--transparent` 可去底作为 OBS 透明源 |
| `postmatch.html` | 赛后数据 | 总比分 + 4 个速览数字 + 双方 5 人数据表（输出伤害/承受伤害/总经济/参团率 + 进度条） |
| `mvp.html` | MVP / 小局最佳 | 皇冠 MVP 徽章、选手大字、英雄标签、K/D/A 与参团率、3 条占比条、右侧英雄立绘卡 |
| `peakevent.html` | 巅峰对决 | 超大金色标题、副标题（决胜局·盲选模式·无禁用）、大比分、双方 5 人列表、中央星芒徽章 |
| `eventinfo.html` | 赛事信息 | 左侧海报式主标题 + 赛制标签 + 时间/地点/奖金/平台；右侧今日对阵 + 赛程节点 |

## 画布、安全区与尺寸规范

- 画布：**1920 × 1080**（16:9，1 CSS px = 1 px）。根容器 `.stage`。
- **Title-safe 安全区**：`x 96–1824`，`y 54–1026`；横向内边距 60px（两侧至少 96px 留边），顶部 44px。所有关键文字都位于安全区内，装饰与底纹允许出血到边。
- 顶部标题区：kicker 11–13px 字距 .2em，主标题 44–56px。
- BP 面板：单个宽约 680px，行高 84px，ban 槽 90×90。
- 计分板顶条：居中，高 104px + 数据横幅 36px；底部叠加件距底 24–36px。
- MVP：立绘区 640×740（上方 24px 边距），姓名条 640px 宽贴底。
- 字体回退：`Bahnschrift` / `DIN Alternate` / `Microsoft YaHei`（无需外链字体，离线可直接渲染）；数字用等宽数字风格字体栈 `--font-num`。

## 主题 Token（`tokens.css` 中的 CSS 变量）

| 变量 | 含义 | classic-silver | peak-purple | warm-gold |
|------|------|-------------|-------------|-------------|
| `--bg-0` | 最底层背景 | `#eef3fa` | `#f4f1fb` | `#f7f1e6` |
| `--bg-1` | 次级背景 | `#f8fbff` | `#fbf9ff` | `#fffaf0` |
| `--bg-2` | 渐层背景 | `#d9e6f8` | `#e3daf5` | `#f0e3cf` |
| `--panel` | 半透明面板 | `rgba(250,253,255,.88)` | `rgba(252,250,255,.88)` | `rgba(255,252,246,.90)` |
| `--panel-solid` | 实色面板 | `#ffffff` | `#ffffff` | `#fffdf8` |
| `--text` / `--text-dim` / `--text-mute` | 正文三档 | `#081a35` / `#3c5c8c` / `#6b82a6` | `#1c0f3a` / `#57407e` / `#8471a8` | `#2b1e0d` / `#6b5330` / `#9a8460` |
| `--primary` / `--primary-2` | 主题主色 | `#2b6bff` / `#5b9aff` | `#7c4dff` / `#a879ff` | `#c9971c` / `#e8b94a` |
| `--accent` / `--accent-2` / `--accent-deep` | 金色强调三档 | `#f0a81c` / `#ffd97a` / `#a86a00` | `#f0b020` / `#ffe09a` / `#a86a00` | `#d9a01c` / `#ffe2a0` / `#9a6a00` |
| `--blue` / `--red` | 蓝方/红方阵营色 | `#2b6bff` / `#ff2e50` | `#6d3fe0` / `#b07408` | `#b57c0e` / `#cf2f3a` |
| `--glow` / `--accent-glow` | 光晕 | `rgba(80,150,255,.20)` / `rgba(240,168,28,.35)` | `rgba(124,77,255,.18)` / `rgba(240,176,32,.35)` | `rgba(217,160,28,.20)` / `rgba(217,160,28,.34)` |
| `--grid-opacity` | 蜂窝网格透明度 | `.16` | `.16` | `.16` |

其他变量：`--panel-2`、`--line`、`--line-strong`、`--ring-track`、`--grid-img`、`--stage-bg`、`--bottom-shade`、`--vs-name-1`、`--pk-title-1`、`--font-display`、`--font-body`、`--font-num`，完整值见各主题 `tokens.css`。

## 组件（`components/`）

- 占位队标：`logo-placeholder-a.svg`（CM 沧溟）、`logo-placeholder-b.svg`（LY 凌云）、`logo-placeholder-x.svg`（XH 星火）、`logo-placeholder-c.svg`（CQ 苍穹）、`logo-placeholder-neutral.svg`（可改字占位）——**均为虚构示例，不是任何真实战队标志**。
- 图形件：`hero-placeholder.svg`、`frame-corner.svg`、`divider.svg`、`hex-grid.svg`、`stripes.svg`、`vs-badge.svg`、`mvp-badge.svg`、`peak-emblem.svg`、`trophy.svg`、`vignette.svg`。
- 技能图标：`../heroes/icons/spell-*.svg`（12 个，96×96，原创）。

## 相对路径约定（场景 HTML 位于 `<theme>/scenes/`）

```
css   : ../../shared/base.css + ../tokens.css
hero  : ../../../heroes/avatars/<slug>.svg   （原创占位头像，非官方立绘）
spell : ../../../heroes/icons/spell-<key>.svg
svg   : ../../components/<name>.svg
```

## 前端 / 后端引用方式

- **静态托管 / iframe**：直接打开 `<theme>/scenes/<scene>.html`，页面固定 1920×1080，无外链资源、无 JS 依赖。
- **模板变量替换**：场景是手写示例数据（沧溟/凌云等），接入实时数据时建议：
  1. 以 `scenes/*.html` 为结构样例，把文本/图片/数字替换为占位符（`{{teamA.name}}`、`{{hero[0].avatar}}`…）；
  2. 或在浏览器端注入 `window.__ARENA_STATE__` 后用一小段脚本填充 `[data-bind]` 节点——目前模板未内置脚本，保持纯静态最稳；
  3. 直播叠加：给 `.stage` 加 `stage--transparent`（仅计分板内置支持，其它场景可按需加背景透明覆盖 CSS）后作为 OBS 浏览器源，截图前把 `base.css` 中 `.stage` 固定尺寸保留。
- **切换主题**：只替换 `<link>` 的 `tokens.css` 路径，并在 `<body>`/`.stage` 上保留同一套 class；三套主题均为原创浅色玻璃质感（`warm-gold` id 保留兼容，视觉为「暖金盛典」暖象牙白 + 朱红鎏金）。

## 如何替换 / 定制

1. **换队名/选手/英雄/比分**：编辑对应 `scenes/<scene>.html` 中的文本与 `img src`；头像路径规则见上。
2. **换主题色**：改 `<theme>/tokens.css` 的变量（与 `theme.json` 同步，供工具参考）；颜色都用 CSS 变量驱动，无需改 `base.css`。
3. **派生新主题**：复制 `classic-silver/` 为 `my-theme/`，改 `tokens.css` 与 `theme.json`，或用 `tools/build-templates.mjs` 里的主题表新增一条并重新 build。
4. **重新生成全部模板**：`node tools/build-templates.mjs`
5. **重新截图**：`node tools/render-previews.mjs [filter]`（filter 可为 `mvp`、`scoreboard`、`overview` 或主题 id；需要本机 Microsoft Edge，可用环境变量 `EDGE_PATH` 指定可执行文件路径）。
6. **原创 SVG**：`node tools/gen-icons.mjs` 重新生成 components 与 spells 图标。
