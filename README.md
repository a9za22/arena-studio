# Arena Studio

本地运行的 5v5 MOBA 赛事导播与 OBS 直播工作台，面向校园、社团、班级和社区电竞赛事的单机直播场景。

- 版本：`1.11.1`
- 运行时：Node.js ≥ 22.13，零第三方运行时依赖，无需构建
- 许可证：代码、原创图标与文档采用 [Apache License 2.0](LICENSE)；内置音乐采用 CC0 1.0
- 形态：单进程 Node.js 服务（HTTP + 自实现 WebSocket / SSE）与纯静态 Web 控制台

> 本项目是独立、非官方的社区开源项目，与任何游戏厂商、职业联赛主办方或第三方商业导播软件没有关联，也未获其赞助或背书。详见[素材与版权](#素材与版权)。

## 功能概览

- **房间与赛事**：房间创建与恢复、双方队伍与选手名单、BO 系列赛、禁选数量与倒计时规则、多个对局、当前局切换、导演令牌与鉴权开关。
- **BP 操作台**：预选、锁定、空 Ban、撤回 / 重做、交换英雄与双方确认、全局 BP 可用角色池与重算，以及逐路盲选、逐路揭晓的「巅峰对决」。
- **阵容与场景**：手动或交换后的 5v5 阵容、首发对阵、赛间信息、系列赛比分、赛事信息海报等自绘场景，可在控制台预览并一键切换直播画面，支持 3 套主视觉主题与 11 套舞台配色。
- **计分与赛后**：对局计时、比分、数据横幅、击杀提示与特效；选手 / 资源 / 对位三页赛后数据、MVP 海报、整场 / 加赛结果。
- **音乐与语音**：内置 8 首原创 CC0 BGM，支持播放 / 暂停 / 继续 / 停止 / 上一首 / 下一首与播放位置同步；语音事件为瞬时推送。
- **实时同步**：WebSocket 为主、SSE 自动降级；`viewer` / `director` / `overlay` 分角色；乐观锁（`revision` / `If-Match`）、幂等键、每房间令牌桶限流。
- **OBS 叠加**：1920×1080 透明底浏览器源，可直接复制「跟随当前场景」或各分场景链接。
- **开放接口（OpenAPI）**：`/open/v1` 下的房间 / 赛事目录 / 实时事件订阅，以及 API Key、Webhook 与投递记录管理页面。
- **本地持久化**：JSON 存档合并写入、原子替换、重启后恢复房间与计时状态；不依赖数据库。

## 快速开始

### 环境要求

- Node.js **≥ 22.13**（开发与验收环境为 Node 24、Windows 11）
- 现代浏览器（Chrome / Edge）；运行界面端到端测试时需要本机安装 Microsoft Edge / Chromium（可通过 `EDGE_PATH` 指定路径）
- 不需要运行 `npm install`：项目没有任何运行时或构建依赖

### 启动服务

```powershell
# 在仓库根目录执行（Windows 也可运行 .\scripts\start.ps1 或 .\scripts\start.bat）
npm start
# 等价于：node server/server.mjs
```

默认地址：<http://127.0.0.1:3000>。终端会显示控制台地址、数据目录与 Node 版本。

```powershell
# 自定义监听地址与端口（PowerShell）
$env:HOST = '0.0.0.0'; $env:PORT = '3000'; npm start
# 局域网开放写操作时建议开启鉴权；创建房间的响应会返回 directorToken
$env:AUTH_ENABLED = '1'; npm start
```

```bash
# Linux / macOS 等价写法
HOST=0.0.0.0 PORT=3000 AUTH_ENABLED=1 npm start
```

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址；只在本机使用时保持默认，局域网访问可设为 `0.0.0.0` |
| `PORT` | `3000` | HTTP / WebSocket / SSE 共用端口 |
| `DATA_DIR` | `<仓库根>/data` | 存档目录，主档为 `state.json`；一个目录同时只应由一个服务实例使用 |
| `AUTH_ENABLED` | 关闭 | `1` / `true` / `yes` / `on` 时校验导演令牌（`X-Director-Token`），影响写操作、导演端实时连接与鉴权类接口 |
| `OPENAPI_ADMIN_TOKEN` | 空 | 开放接口管理页的管理员令牌（开启鉴权后用于 API Key / Webhook 管理） |
| `EDGE_PATH` | 自动探测 | 运行无头浏览器测试或重新渲染模板预览图时，手动指定 Edge / Chromium 路径 |

首次启动时 `data/` 会自动创建；该目录已被 `.gitignore` 忽略，不会把真实赛事数据带入版本控制。

## 使用方式

1. 打开控制台首页，创建房间并设置队名、选手、赛制与规则。
2. 在「房间设置」「BP 操作台」「阵容」「对局计分」「赛后 / MVP」「音乐」等页面完成导播操作；控制台顶部可切换直播场景并预览。
3. 打开右上角「OBS 链接」，复制「场景画面（推荐 · OBS 主场景）」到 OBS → 添加「浏览器」源（分辨率 1920×1080，默认透明背景）：
   - 跟随当前场景：`http://127.0.0.1:3000/overlay/scene?room=<房间码>`
   - 也可分别使用 `/overlay/bp`、`/overlay/lineup`、`/overlay/scoreboard`、`/overlay/postgame`、`/overlay/mvp`、`/overlay/starting`、`/overlay/beside`、`/overlay/match`、`/overlay/event` 等独立画面。
4. 其他手机 / 电脑可作为观众或 Overlay 客户端通过同一局域网地址访问（需 `HOST=0.0.0.0`，详见 [服务端说明](server/README.md) 的实时协议）。

## 目录结构

```text
arena-studio/
├─ server/                 Node.js 服务端（零依赖 ESM）
│  ├─ server.mjs           入口：HTTP 路由、静态托管、WS/SSE、定时 ticker、优雅退出
│  ├─ handlers.mjs         业务处理：房间、队伍、计分、赛后、MVP、音乐、场景等
│  ├─ bp.mjs / peak.mjs    BP 状态机与巅峰对决
│  ├─ state.mjs / store.mjs / restore.mjs  状态工厂、JSON 持久化与恢复
│  ├─ realtime.mjs         自实现 WebSocket 与 SSE 推送
│  ├─ openapi.mjs          /open/v1 开放接口、API Key、Webhook
│  ├─ capture.mjs          采集监看扩展占位层与截图档案管理（未配置时返回 501）
│  └─ README.md            服务端架构、实时协议与接口约定
├─ web/                    纯静态前端（原生 ES Modules，无打包）
│  ├─ index.html           控制台入口
│  ├─ overlay.html         OBS Overlay 入口
│  ├─ css/                 控制台、BP 舞台、场景、工作台与直播叠加样式
│  └─ js/                  页面模块、原创 SVG 图标、自绘渲染器与实时连接
├─ assets/
│  ├─ heroes/              角色 / 技能示例目录 JSON、原创占位 SVG 头像与图标
│  ├─ templates/           3 套视觉主题（classic-silver、peak-purple、warm-gold）与生成工具
│  ├─ music/               8 首原创 CC0 曲目及 LICENSES.md
│  └─ stage-bg/            原创矢量舞台背景素材
├─ scripts/                Windows 启动与测试脚本（PowerShell 7 / bat）
├─ tests/                  smoke、接口、实时、持久化、UI 与 UX 回归测试源码
├─ LICENSE                 Apache License 2.0 全文
├─ NOTICE                  版权、素材来源与免责声明
└─ package.json            版本、许可证、脚本与 Node 版本要求
```

`data/`、`tests/out/`、`tests/results/`、`tests/screenshots/` 属于运行时或测试生成物，已忽略。

## 测试

```powershell
# 1) 服务端 smoke：启动临时端口与临时数据目录，覆盖 13 个部分
npm run smoke

# 2) 全量功能 / 界面回归（按需加上想跑的 suite 名）
npm test
node tests/run-all.mjs smoke api-core realtime persistence

# 3) 性能基线（可选）
node tests/run-all.mjs --with-bench
```

- 测试套件位于 `tests/run-all.mjs`：`smoke`、`api-core`、`api-flow1`、`api-flow2`、`persistence`、`realtime`、`openapi`、`assets`、`robustness`、`ui-e2e`、`workbench`、`room-pages`、`openapi-ui`、`ux-fixes`，加 `--with-bench` 后运行 `bench`。
- 多数功能测试只依赖 Node 内置 `fetch` 与 `WebSocket`；界面测试通过本机 Edge / Chromium 无头模式（CDP）运行，截图与结果分别写入 `tests/screenshots/` 和 `tests/results/`。
- `scripts/test.ps1 -WithBench` 可一次运行 smoke 与全量回归。
- 素材验收只认仓库中实际存在的原创 SVG 头像与图标，不依赖任何第三方商业美术资源。

## 已知限制

- **本地窗口采集器未内置**：开源版仅保留采集监看界面、截图档案管理与扩展占位接口；直接调用窗口枚举/开始采集等接口固定返回 `501 CAPTURE_UNAVAILABLE`，页面会自动降级并禁用采集按钮。其余导播、计分、场景与 OBS 功能不受影响。
- OCR 端点未接入识别引擎，固定返回 `501 OCR_UNAVAILABLE`。
- 纯 JSON 文件持久化，适合单机导播；大量房间并发写入时全量写盘有开销，断电不保证零丢失（约 250ms 合并写入，时钟运行时有额外保存）。
- 房间创建接口容忍未知字段，而房间内 PATCH 严格校验；详情与更多偏差见 [server/README.md](server/README.md)。
- 界面与视觉以桌面 1920×1080 导播为第一目标，移动端仅提供基础适配。

## 素材与版权

- **代码、UI 图标与原创文档**：Copyright 2026 Arena Studio contributors，按 [Apache License 2.0](LICENSE) 发布。`web/js/icons.js` 为本项目原创绘制的极简几何 SVG 图标。
- **音乐**：`assets/music/` 下 8 首曲目为项目原创的程序化合成曲，采用 **CC0 1.0 Universal** 公共领域贡献，详见 [assets/music/LICENSES.md](assets/music/LICENSES.md)。
- **角色头像与技能图标**：`assets/heroes/avatars/`（136 个）与 `assets/heroes/icons/`（12 个）为项目自制的极简 SVG 占位图，不含任何游戏官方原画与第三方联动版权角色；`heroes.json` 仅保留名称、拼音、分路等中性索引字段，使用者可按需自行扩展本地目录。
- **模板与插画**：`assets/templates/` 下三套主题、组件、预览与 `assets/stage-bg/` 矢量素材均为项目自绘的原创设计，不代表任何赛事官方视觉。
- **不在仓库中的内容**：不包含任何游戏官方美术原画、第三方联动角色、官方赛事模板、官方曲库音乐，以及任何第三方商业产品的专有素材、协议、代码或二进制产物。
- **虚构示例**：模板、测试与演示数据中的联赛名、战队、选手均为虚构。

完整第三方说明见 [NOTICE](NOTICE)。

## 免责声明

本项目是独立、非官方、非商业开源项目，与任何游戏厂商、职业电竞联赛主办方、直播平台或商业导播产品无任何关联、合作或背书关系。使用者应自行确保其赛事名称、队标、选手信息、角色素材、音乐与直播内容拥有合法授权，并遵守所在地法律法规及直播平台规则。软件按「现状」提供，不附带任何明示或默示担保，具体以 [Apache License 2.0](LICENSE) 为准。

## 参与贡献

欢迎通过 Issue / Pull Request 提交问题与改进。提交前请确认：不加入真实个人数据或令牌、不引入未获授权的版权素材或第三方商业产物，并尽可能运行 `npm run smoke` 与相关回归测试。
