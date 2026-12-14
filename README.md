[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

# Score2Video

面向摇滚乐队与乐手的横向滚动动态乐谱视频生成与音轨对齐桌面工具（优先支持 Windows 10 / 11 64 位系统）。

## 核心规划特性

- **摇滚与通用曲谱支持**：支持导入 `Guitar Pro`（`.gp3`、`.gp4`、`.gp5`、`.gpx`、`.gp`）及 `MusicXML`（`.musicxml`、`.xml`、`.mxl`），自动按实际演奏顺序展开反复记号与跳房子并保留原谱小节号。
- **三段式无顿挫滚谱**：起步游标右移、巡航阶段游标锁死在可调位置（默认 `25%`，支持 `10% ~ 50%`）而谱面平滑左移、收尾谱面靠右停住并由游标走完末尾。
- **速度曲线与毫秒级实录对轨**：支持非均匀拍点与渐快/渐慢三次贝塞尔曲线编辑、局部助跑试听、`[V]` 指针预览与 `[W]` 小节线时间锚点对轨工具分离、音频波形显示以及负时间音频开关与首尾裁剪线。
- **双模式高清离线输出**：支持全屏视频（`.mp4` / `.mkv` / `.mov`）及原生带透明通道的叠加横条视频（`.mov` / `.webm`），默认 `60fps` 离线逐帧渲染。

## 开发与验证指令

```powershell
# 安装依赖（含 Electron 二进制）
pnpm install

# 启动本地桌面开发环境
pnpm run dev

# 运行核心领域单元测试
pnpm test

# 类型检查与生产构建
pnpm run typecheck
pnpm run build
```

## 开源致谢

- 乐谱解析与排版核心基于 [alphaTab](https://alphatab.net/)（`MPL-2.0` 开源许可），完整保留其原生渲染署名规范。

---
---

<a id="english"></a>

# Score2Video

A desktop application for rock bands and musicians to generate smooth horizontal-scrolling dynamic score videos with precision tempo curve editing and live-audio synchronization (targeting Windows 10 / 11 x64).

## Planned Core Capabilities

- **Rock & Universal Score Support**: Imports `Guitar Pro` (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and `MusicXML` (`.musicxml`, `.xml`, `.mxl`), automatically unrolling repeats and alternate endings while preserving original bar numbers.
- **Three-Stage Smooth Scrolling**: Stationary launch while the playhead moves to a configurable anchor ratio (default `25%`, adjustable `10%–50%`), locked-playhead cruising as the score scrolls smoothly left, and right-edge landing without jarring page flips.
- **Tempo Curves & Millisecond Live-Audio Sync**: Supports piecewise tempo keyframes, monotonic Cubic Bézier tempo ramps with lead-in audition, separated `[V]` pointer and `[W]` barline time-anchor tools, waveform visualization, and pre-0s audio toggle with start/end trim lines.
- **Dual-Mode Offline Video Export**: Deterministic `60fps` rendering for Full-Screen videos (`.mp4` / `.mkv` / `.mov`) and true alpha-channel Transparent Overlay Strips (`.mov` / `.webm`).

## Development Commands

```powershell
# Install dependencies (including Electron binary)
pnpm install

# Launch local desktop dev environment
pnpm run dev

# Run core domain unit tests
pnpm test

# Type-check and build production bundles
pnpm run typecheck
pnpm run build
```

## Open-Source Attributions

- Score parsing and notation engraving powered by [alphaTab](https://alphatab.net/) (`MPL-2.0`), preserving its native attribution notice untouched.
