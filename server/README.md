# Arena Studio 服务端（零外部依赖 · Node ESM）

Arena Studio 服务端：房间/队伍/BO 系列赛、BP 状态机（含全局 BP）、巅峰对决盲选、阵容/场景/计分板/赛后/MVP/音乐控制、最新实时推送（WebSocket + SSE）、静态资源托管与 JSON 持久化。运行时**不依赖任何第三方 npm 包**（仅 `node:http` / `node:crypto` / `node:fs` / `node:path`）。

## 启动

```powershell
# 在仓库根目录执行（Windows 也可运行 scripts/start.ps1 或双击 scripts/start.bat）
node server/server.mjs          # 或 npm start
```

- 默认监听 `http://127.0.0.1:3000`，启动日志：`[arena-studio] Arena Studio server listening on http://HOST:PORT (...)`。
- 环境变量：`HOST`（默认 `127.0.0.1`）、`PORT`（默认 `3000`）、`DATA_DIR`（默认 `<repo>/data`）、`AUTH_ENABLED=1` 开启写操作的 `X-Director-Token` 校验（房间创建响应会返回 `directorToken`）。
- Node 版本：≥ 22.13（与 `package.json` 的 `engines.node` 一致；内置 `fetch`/`WebSocket` 仅用于 smoke/测试脚本）；推荐 Node 24。

## 目录

| 文件 | 职责 |
|---|---|
| `server.mjs` | 入口：HTTP 路由/通用中间件（错误格式、CORS、revision 乐观锁、幂等、限流、body 限制）、WS/SSE 升级入口、200ms ticker（到期处理、计时存档、漂移校正）、静态托管、优雅退出 |
| `handlers.mjs` | 房间/队伍/BP 之外的业务：房间 CRUD、队伍与选手、场景/样式/倒计时/推送、音乐、计分板、赛果/系列赛、赛后三页、MVP、OCR 501 适配 |
| `bp.mjs` | BP 状态机：buildSteps、开始/预选/锁定/空 Ban/撤回/重做/重置、交换英雄与双方确认、全局 BP 聚合与重算 |
| `peak.mjs` | 巅峰对决：5 路盲选录入、逐路 reveal、reveal-next、阵容来源切换、揭晓倒计时 |
| `state.mjs` | RoomState 工厂与派生：GameState/BpState/PeakState/LineupState/ScoreboardState/PostgameState/MvpState、全局 BP 可用性、赛后完整性校验、规则文案 |
| `catalog.mjs` | 读取 `assets/heroes`、`assets/templates`、`assets/music` 真实数据（英雄/技能/3 套样式主题/8 首曲目） |
| `realtime.mjs` | 自实现 RFC6455 WebSocket 文本帧（客户端 mask、ping/pong/close、64KB 帧上限、心跳/空闲/加入超时、背压断连）与 SSE（sync/replay/心跳）；角色 viewer/director/overlay 与事件过滤 |
| `store.mjs` | 存档读写：校验文件、250ms 合并写入、原子替换、失败退避重试 |
| `restore.mjs` | 房间恢复：检查核心结构及重复房间号、暂停时钟、清理过期特效、重算派生状态，不执行文件读写 |
| `capture.mjs` | 采集监看扩展占位层（未配置采集扩展时返回 501 `CAPTURE_UNAVAILABLE`）与本地截图档案管理 |
| `util.mjs` | 错误类型/错误码/校验/克隆/深合并等工具 |
| `smoke.mjs` | 端到端验收脚本（仅内置 `fetch`/`WebSocket`，自带临时端口 3100 与临时 DATA_DIR，结束后清理子进程与临时目录） |

## 实时协议

- **WebSocket**：`GET /ws?room=CODE&role=director|viewer|overlay[&token=...][&clientId=...][&events=a,b]`（升级前校验房间与角色；未知房间以 close code `4004` 结束）。
  - 连接后首帧 `sync`：`{type:"sync",room,revision,serverTime,state}`（`state` 已剔除 `directorToken`，附运行时 `connections`）。
  - 状态变化：`state.patch`（RFC 7386 merge patch，`revision` 严格 +1，带 `event.type`；写响应返回后对所有人统一广播）。
  - 计时：状态提交时按需推送精简 `timer`，有运行中时钟时约每 30 秒校正一次，显示由客户端本地推算（不增 revision、不带 revision）；BGM 播放/暂停/选曲发 `music.status`（瞬时，不增 revision）；英雄语音发 `music.voice`。
  - 心跳：服务端每 15s 发 `ping`；客户端 `{"type":"ping",t}` 回 `pong`；空闲 60s 关闭 4002，连接后 10s 未 join 关闭 4001；单帧上限 64KB。
  - 客户端消息：`join`、`sync`（强制重发完整 sync，用于 revision 缺口重同步）、`ping`、`subscribe {events}`（`"*"` 或事件类型白名单）。
- **SSE 降级**：`GET /api/rooms/:code/events?role=viewer&lastEventId=N`（或 `Last-Event-ID` 头）；先发 `event: sync`，随后 `patch` / `timer` / `music.status` / `music.voice` / `presence`，断线后携带 `lastEventId` 可从内存 patchLog（最近 50 条）补发，不连续时回退完整 `sync`。
- **presence**：连接变化广播 `{type:"presence",room,connections}`（含 ws+sse 计数，不增 revision）。

## 持久化

- **保存**：`DATA_DIR/state.json` 沿用 `{version:1, savedAt, rooms:[...]}`，约 250ms 合并一次操作，先写同目录的 `state.json.tmp` 再替换主档。当前局或房间有时钟运行且约 5 秒没有保存时，额外调度一次保存，不增加 `revision`。该间隔不包含调度、写盘和故障重试耗时，并非断电零损失保证。一个数据目录只应由一个服务实例使用。
- **重启**：BP、巅峰、房间倒计时及计分板在最近成功保存的 `savedAt` 暂停。旧档缺少该值则用 `room.updatedAt`，再缺失才用启动时间。计分板的 `baseSec` 保留小数，`durationSec` 取整；临时击杀提示和特效按实际启动时间清理。撤销栈不落盘；SSE 从重启时的版本或更早版本重连会收到完整 `sync`。
- **读档失败**：解析失败、不支持的存档版本、缺失关键房间结构、重复房间号或仅剩临时档时，服务会在监听前停止（退出码 1），不拿空库覆盖。先备份整个数据目录，检查磁盘是否可用，并在副本上核对存档；需要临时开赛时可改用独立的新 `DATA_DIR`。若主档和临时文件并存，以主档为准，首次保存前另存临时文件为 `state.json.recovery-<随机标识>`，不自动合并。
- **写入失败**：保留待保存状态，首个错误写入服务端日志；从 500ms 开始倍增重试，最长间隔 30 秒，重试时取最新状态。检查空间、文件占用和权限；若启动时没找到主档、首次写入前主档又出现，不覆盖它，请备份后核对并重启。正常退出会尝试最终保存，失败则报错并以退出码 1 结束。强制结束进程不保证执行最终保存。
- 房间列表 `GET /api/rooms` 返回 `RoomSummary[]` 形式的 `{items,total}`。

## 静态托管

- `GET /` → `web/index.html`（不存在时返回占位页，不报错）。
- `GET /overlay`、`GET /overlay/*` → `web/overlay.html`（不存在时返回透明占位页）。
- `/assets/*` → 仓库 `assets/` 目录（禁止 `..` 与 NUL 路径穿越，规范化后必须位于目标目录内）；带 ETag/304、Range、长期缓存头。
- 其余 GET/HEAD 路径 → `web/` 目录内文件（目录回退 `index.html`）；未知文件 404 JSON `NOT_FOUND`；非 GET/HEAD 返回 405 + `Allow`。

## 通用约定

- 错误统一格式：`{error:{code,message,details?,requestId}}`，HTTP 状态遵循统一约定（400 校验/非法 JSON、401/403 鉴权、404、405、409 状态冲突/乐观锁/幂等冲突、413 body 超限 1MB、429 限流、501 OCR 未配置）。
- 写操作响应：`{ok:true, revision, gameIndex, result, ...}`；房间创建返回 201 顶层 RoomState（含 `directorToken`，仅开启鉴权时），删除房间 204。
- revision：每次被接受的写操作严格 +1（即使内容无变化）；silent 内部提交不增。
- 乐观锁：body `expectedRevision` 或请求头 `If-Match: "rev-N"`/`rev-N`，不匹配 → 409 `REVISION_MISMATCH`（`details:{expectedRevision,currentRevision}`）。
- 幂等：body `clientActionId` 或请求头 `Idempotency-Key`（1-64 字符），同键同请求重放返回原响应并带 `Idempotent-Replayed: true`，同键不同请求 → 409 `IDEMPOTENCY_CONFLICT`（TTL 10 分钟）。
- 限流：每房间令牌桶（突发 240，60/s 补充），超出 429 `RATE_LIMITED` + `Retry-After: 1`。
- CORS：本地开发全开（`Access-Control-Allow-Origin: *`、允许方法和 `Content-Type, X-Director-Token, Idempotency-Key, If-Match` 等）；`OPTIONS` 直接 204。
- 稳定性：客户端（含 WS/SSE/半截请求体）突然断开、刷新或 RST 不会让进程退出；端口占用、存档恢复失败、退出时最终保存失败以退出码 1 结束。

## 自测

```powershell
node server/smoke.mjs     # 或 npm run smoke
node tests/run-all.mjs persistence realtime  # 存档、重启、计时与重连，使用临时数据目录
```

脚本在临时端口 3100 启动独立子进程（临时 `DATA_DIR=data/_smoke_<pid>_<ts>`），覆盖 13 个部分：health/catalog/静态、房间 CRUD+校验+乐观锁+幂等、队伍/规则、BO3 banCount=5 完整两轮 20 步 BP（顺序/非法操作/预选/空 Ban/撤回重做/交换/确认）、阵容/场景/结果、第二局全局 BP、第三局巅峰对决、计分板/effect/击杀到期、赛后三页/OCR 501/MVP/整场/加赛、音乐、WebSocket（sync/patch/timer/重同步/join/subscribe/4004）、客户端强制 RST 不断服、SSE、SIGTERM 重启恢复。输出 `ALL SMOKE CHECKS PASSED (N checks)`。

## 已知偏差 / 风险

- 房间创建时忽略未知字段（不报 `VALIDATION_ERROR`）；房间内 PATCH 等严格校验未知字段。
- `GET /api/catalog/styles` 的 `default` 返回真实主题 id `classic-silver`（来自 `assets/templates`）。
- `PATCH /scoreboard` 对派生的 `durationSec` 宽容忽略（不报错），实际值由 clock 派生并随响应/状态下发。
- 英雄语音 `POST /music/voice` 为瞬时事件：不增 revision，写操作 wrapper 仍带当前 revision（非 +1）。
- SQLite 未使用（纯 JSON 文件持久化），适合单机导播场景；房间数量大时全量写盘有开销。
- OCR 端点未配置时固定返回 501 `OCR_UNAVAILABLE`（统一错误约定），未实现真实截图识别。
- 开源版未内置本地窗口采集器，采集监看相关操作接口固定返回 501 `CAPTURE_UNAVAILABLE`，页面会自动降级并提示未配置采集扩展。
- 重构建议：`handlers.mjs` 体量较大（约 1400 行），按区域（teams/bp 之外/scoreboard/postgame/match）可进一步拆分，但当前函数导出一致、无循环依赖。
