# 音乐素材授权清单（assets/music/LICENSES.md）

全部 8 首曲目均为**本项目原创**，由 `tools/gen-music.mjs` 程序化合成（纯 Node.js DSP，无采样、无第三方素材、无第三方库）。
许可：**CC0 1.0 Universal（公共领域贡献）** —— 可自由用于学校赛事、转播、二次创作与再分发，无需署名（署名 `arena-studio` 为可选项）。

| 文件 | 场景 | 时长 | BPM / 小节 | 大小 | 许可 | 原创 | 来源 / 作者 / 生成方式 |
|------|------|------|-----------|------|------|------|------------------------|
| `01-bp-tension.mp3` | BP 紧张 · Draft Clock | 42.86 s | 112 BPM / 20 | 1,030,258 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs bp-tension` |
| `02-pick-confirm.mp3` | 选人确认 · Lock In | 23.61 s | 122 BPM / 12 | 568,203 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs pick-confirm` |
| `03-prematch-intro.mp3` | 赛前开场 · Walkout | 45.00 s | 128 BPM / 24 | 1,081,666 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs prematch-intro` |
| `04-ingame-loop.mp3` | 局内循环 · Lane Pressure | 60.00 s | 128 BPM / 32 | 1,441,535 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs ingame-loop` |
| `05-victory.mp3` | 胜利 · Victory Shouts | 29.09 s | 132 BPM / 16 | 699,861 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs victory` |
| `06-mvp-award.mp3` | MVP / 颁奖 · Crown Moment | 45.00 s | 96 BPM / 18 | 1,081,671 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs mvp-award` |
| `07-intermission.mp3` | 赛间 · Between Games | 60.00 s | 92 BPM / 23 | 1,441,529 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs intermission` |
| `08-peak-duel.mp3` | 巅峰对决 · Final Stand | 54.40 s | 150 BPM / 34 | 1,307,368 B | CC0-1.0 | 是 | arena-studio · `node tools/gen-music.mjs peak-duel` |

## 曲目说明

1. **01-bp-tension** — 禁用/选用阶段的紧张脉冲：暗色贝斯固定音型、16 分音符合成器拨弦与倒计时式踩镲，112 BPM，D 小调。
2. **02-pick-confirm** — 英雄锁定时的明亮上扬提示循环：C 大调琶音拨弦、四拍底鼓与轻快拍手，122 BPM。
3. **03-prematch-intro** — 选手入场/赛前开场：战鼓、上升噪音与铜管感主旋律，128 BPM，D 小调，约 45 秒史诗循环。
4. **04-ingame-loop** — 局内对局背景循环：128 BPM，稳定四拍与十六分音符贝斯，不抢解说，60 秒无缝循环。
5. **05-victory** — 小局/大场获胜画面：D 大调号角主旋律、铜管和弦与军鼓滚奏，132 BPM，约 29 秒。
6. **06-mvp-award** — MVP 与颁奖时刻：温暖弦乐铺底、钟琴琶音与庄严定音鼓，96 BPM，D 大调，45 秒。
7. **07-intermission** — 赛间休息/解说垫乐：电钢琴七和弦、柔和 Sub Bass 与稀疏钟琴，92 BPM，60 秒放松循环。
8. **08-peak-duel** — 巅峰对决/决胜局：150 BPM 高速锯齿贝斯、四拍重鼓与撕裂感主音，D 小调，约 54 秒。

## 格式与响度

- 格式：MP3（libmp3lame，192 kbps，44.1 kHz 立体声），ID3v2 标签：`artist=arena-studio`、`album=Arena Studio Original Score`、`comment=Original synthesized track, CC0-1.0`。
- 响度：整体平均约 -13 ～ -15 dB（ffmpeg volumedetect），峰值约 -0.5 ～ -1.4 dB，无削波；各曲 RMS 全程平稳、无静音断点。
- 循环建议：`04-ingame-loop`、`07-intermission` 为严格整小节循环；`01`/`02`/`03`/`06`/`08` 首尾同和声，可用 `<audio loop>` 或播放器交叉淡化 50–200ms；`05-victory` 适合单次播放（片尾自然收束）。
- 若需 WAV 无损版或重新生成：运行 `node tools/gen-music.mjs`（全部）或 `node tools/gen-music.mjs <trackId>`（需本机 ffmpeg；可用环境变量 `FFMPEG` 指定可执行文件路径，否则使用 `PATH` 中的 `ffmpeg`；WAV 中间产物写入 `tools/_wav/`，可随时删除）。

## 完整性与清理

- `_manifest.json` 记录每首曲目的 id / 文件名 / BPM / 小节 / 秒数 / 字节数 / 描述，与上表一致。
- 生成脚本：`tools/gen-music.mjs`（约 30KB，纯 ESM，无 npm 依赖）。
- 本项目**不使用任何赛事官方版权音乐、转播音效或第三方采样**；如后续替换为 CC0/CC-BY 曲目，请在本文件追加条目：来源 URL、作者、许可、是否原创、生成/获取脚本。
