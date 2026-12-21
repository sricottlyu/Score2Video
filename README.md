[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

# Score2Video

面向摇滚乐队与乐手的横向滚动动态乐谱视频生成与音轨对齐桌面工具（优先支持 Windows 10 / 11 64 位系统）。

## 核心规划特性

- **摇滚与通用曲谱支持**：支持导入 `Guitar Pro`（`.gp3`、`.gp4`、`.gp5`、`.gpx`、`.gp`）及 `MusicXML`（`.musicxml`、`.xml`、`.mxl`），自动按实际演奏顺序展开反复记号与跳房子并保留原谱小节号。
- **三段式无顿挫滚谱**：起步游标右移、巡航阶段游标锁死在可调位置（默认 `25%`，支持 `10% ~ 50%`）而谱面平滑左移、收尾谱面靠右停住并由游标走完末尾。
- **速度曲线与毫秒级实录对轨**：支持非均匀拍点与渐快/渐慢三次贝塞尔曲线编辑、局部助跑试听、`[V]` 指针预览与 `[W]` 小节线对轨工具分离、音频波形显示以及负时间音频开关与首尾裁剪线。
- **双模式高清离线输出**：支持全屏视频（`.mp4` / `.mkv` / `.mov`）及原生带透明通道的叠加横条视频（`.mov` / `.webm`），默认 `60fps` 离线逐帧渲染。

## 导入与速度编辑

1. 在空白谱面中央点击 **导入曲谱文件**。也可以用下方的内置示例练习。
2. 按 `V` 进入指针模式。选中关键帧的左侧或右侧三角形，上下拖动或输入速度。**点操作**只改选中的一侧，**段操作**同时改变相邻匀速段的两端。点击曲线可选中该段起点的右侧。匀速段默认使用段操作，变速段默认使用点操作。
3. 例如，要从 120 渐快到 160，随后立刻回到 120，在原本 120 的段落中间加一帧，用点操作把左侧改成 160。要让后段保持 160，再选右侧，用段操作改成 160。
4. 按 `W` 进入对轨模式。单击小节线插入或选中关键帧，左右拖动对齐波形，右键可输入精确到毫秒的秒数。左右两侧分别按曲线选择默认操作，下一帧的时刻保持不变。若希望后段保持原速并随之平移，请在右侧选**不变**。第一小节线固定在零秒，要移动录音请拖动音频块。
5. 拖动时按 `Esc` 取消。用 `Ctrl+Z` 撤销，`Ctrl+Y` 重做。暂停时调速、改曲线或对轨，游标留在曲谱的同一拍，秒数随之更新。上下拖动调速时，关键帧的横向位置保持不动。手动选项在同一目标上保留。指针模式换帧或换侧、对轨模式换小节线后恢复自动选择。
6. 曲线小图和时间轴都按经过的时间显示速度。选择线性从 120 渐快到 160 时，经过一半时间恰好是 140 BPM。缓入、缓出和自定义曲线也按时间计算。
7. 要把变速段改成匀速，选中想保留的那一侧，点击 **匀速**。例如从 120 渐快到 160 的一段，选终点左侧就全段保持 160，选起点右侧就全段保持 120。按一次 `Ctrl+Z` 可以恢复原速度和曲线。
8. 左右浏览时间轴后，点击底部滚动条旁的 **回到游标** 可以找回播放位置，缩放保持不变。游标离开视野时按钮会亮起。在谱面上点击定位也会自动将离屏游标带回视野。

可以打开第 1、2 版 `.s2v` 工程。已有的变速段会标注“旧版按拍”，保持原来的时刻。重新选择曲线会把这一段改为按秒计算，可能影响后续对轨位置。保存时使用第 3 版格式。若还要用旧软件打开原工程，请另存一份。

## 代码结构

- `src/core/tempo` 负责拍点、秒数和小节的换算。界面读取时间图，拖动时从按下那一刻的基线生成编辑草稿。
- `src/renderer/src/store` 将工程读写、编辑历史、速度操作、音频操作和播放时钟分开。历史记录引用音频资源，工程文件仅保存路径和编辑参数。
- `src/renderer/src/components` 将谱面排版、时间轴绘制和手势处理分开。播放时按音频设备时钟刷新画面，无伴奏时使用系统单调时钟。

## 开发与验证指令

```powershell
# 安装依赖（含 Electron 二进制）
pnpm install

# 启动本地桌面开发环境
pnpm run dev

# 运行核心计算和编辑状态测试
pnpm test

# 启动桌面窗口，验证导入入口、示例谱面、滑块拖动和撤销重做后退出
pnpm run test:dev

# 类型检查与生产构建
pnpm run typecheck
pnpm run build
```

## 项目许可

本项目的原创内容采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。该协议对 Anthropic 及条款列出的相关主体设有授权限制。第三方依赖与随附素材沿用各自的许可。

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
- **Tempo Curves & Millisecond Live-Audio Sync**: Supports piecewise tempo keyframes, monotonic Cubic Bézier tempo ramps with lead-in audition, separated `[V]` pointer and `[W]` barline alignment tools, waveform visualization, and pre-0s audio toggle with start/end trim lines.
- **Dual-Mode Offline Video Export**: Deterministic `60fps` rendering for Full-Screen videos (`.mp4` / `.mkv` / `.mov`) and true alpha-channel Transparent Overlay Strips (`.mov` / `.webm`).

## Importing a Score and Editing Tempo

1. Click **Import Score File** in the center of the empty score area. The built-in example below it is available for practice.
2. Press `V` for the pointer. Select a keyframe’s left or right triangle, then drag vertically or type a tempo. **Point** changes the selected side. **Span** changes both ends of the adjacent constant-tempo segment. Clicking a curve selects the right side of its starting keyframe. Constant segments default to Span and ramps default to Point.
3. To accelerate from 120 to 160 and immediately return to 120, add a keyframe halfway through a passage at 120. Use Point to change its left side to 160. To continue at 160 instead, select its right side and use Span to set it to 160.
4. Press `W` for alignment. Click a barline to insert or select a keyframe, drag horizontally to match the waveform, or right-click to enter seconds with millisecond precision. Each side defaults to the operation for its own curve, keeping the next keyframe’s time fixed. Choose **Keep** on the right to shift the following music without changing its tempo. The first barline stays at zero. Drag the audio clip to move the recording.
5. Press `Esc` to cancel a drag. Undo with `Ctrl+Z` and redo with `Ctrl+Y`. While paused, tempo edits, curve changes and barline alignment keep the playhead on the same beat and update the elapsed time. A tempo drag keeps the keyframe at the same horizontal position. Manual choices stay with the current target. Switching keyframes or sides in Pointer mode or switching barlines in Alignment mode restores automatic selection.
6. The curve editor and timeline both use elapsed time. A linear ramp from 120 to 160 reaches 140 BPM halfway through its duration. Ease-in, ease-out and custom curves use the same time scale.
7. To flatten a ramp, select the side whose tempo you want to keep and click **Constant**. For a ramp from 120 to 160, select the left side of the end keyframe for a steady 160 or the right side of the start keyframe for a steady 120. Press `Ctrl+Z` once to restore the original tempo and curve.
8. After panning, click **Return to Playhead** beside the timeline scrollbar to find the playhead at the current zoom. The button lights up when the playhead is off screen. Clicking the score to seek also brings an off-screen playhead back into view.

The editor opens version 1 and 2 `.s2v` projects. Existing ramps keep their original timing and carry a legacy beat-based label. Choosing a curve converts that segment to elapsed time, which may shift later alignment points. New saves use version 3. Save a separate copy if you still need the original in an older editor.

## Code Structure

- `src/core/tempo` converts between beats, seconds, and measures. Views read a tempo map. Each drag preview starts from the map at pointer down.
- `src/renderer/src/store` separates project I/O, history, tempo edits, audio edits, and playback. History references audio assets. Project files store paths and edit settings.
- `src/renderer/src/components` separates score layout, timeline drawing, and gestures. Preview frames follow the audio clock or a monotonic system clock when there is no backing track.

## Development Commands

```powershell
# Install dependencies (including Electron binary)
pnpm install

# Launch local desktop dev environment
pnpm run dev

# Test core calculations and editor state
pnpm test

# Launch the desktop window, verify import, demo rendering, slider dragging, undo and redo, then exit
pnpm run test:dev

# Type-check and build production bundles
pnpm run typecheck
pnpm run build
```

## Project license

Original work in this project is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). It excludes Anthropic and the related parties specified in the license. Third-party dependencies and bundled assets retain their respective licenses.

## Open-Source Attributions

- Score parsing and notation engraving powered by [alphaTab](https://alphatab.net/) (`MPL-2.0`), preserving its native attribution notice untouched.
