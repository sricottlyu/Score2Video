[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

# Score2Video 第一阶段实施计划：核心领域内核与实时滚谱预览

- **目标**：搭建 `Score2Video` 的 Windows 桌面工程骨架，完成基于测试驱动开发的曲谱解析与反复展开、统一速度映射表与时间锚点求解、音频裁剪边界计算、三段式滚谱游标状态机，以及支持全屏与透明横条双模式切换的 60fps 实时预览界面。
- **技术架构**：采用 `Electron` + `React` + `TypeScript` 桌面单仓库结构，将纯数学与乐谱领域逻辑隔离在 `src/core`（由 `Vitest` 在无界面环境下验证），桌面壳与渲染界面的样式、轨道开关及 `AlphaTabApi` 水平视图解耦在 `src/main`、`src/preload` 与 `src/renderer`。
- **技术栈**：`Electron`、`electron-vite`、`Vite`、`React`、`TypeScript`、`@coderline/alphatab`、`@coderline/alphatab-vite`、`Zustand`、`Immer`、`Vitest`。
- **关联设计文档**：`docs/superpowers/specs/2026-12-15-score2video-design.md`

---

## 全局约束

1. **运行目标**：Windows 10 / 11 (x64) 桌面端，纯离线解析与渲染。
2. **格式覆盖**：`Guitar Pro`（`.gp3`、`.gp4`、`.gp5`、`.gpx`、`.gp`）与 `MusicXML`（`.musicxml`、`.xml`、`.mxl`）。
3. **数值边界**：`BPM` 严格限制在 `[10, 500]`；游标驻留比例限制在 `[0.10, 0.50]`（默认 `0.25`）；贝塞尔控制点横坐标限制在 `[0, 1]`；单处反复展开上限为 `16` 次；撤回历史最大深度为 `100`。
4. **开源署名合规**：完整保留 `alphaTab` 在长曲谱开头的原生署名标识，严禁裁剪、遮挡或隐藏。
5. **版本控制与源码规范**：忽略 `GEMINI.md`、`Sample/` 及自动复制的资源目录；所有代码附带简体中文注释。

---

## 重点测试覆盖的边界失效场景

1. **损坏或嵌套过深的反复记号导致展开死循环**：`scoreUnroller` 必须受 `16` 次反复上限保护，防止内存溢出或界面卡死。
2. **弱起不完全小节与自定义拍号下的时间转换精度**：`TempoMapEngine` 的拍点时间双向换算往返误差须严格低于 `0.01ms`。
3. **锚点区间内拖爆相邻小节线或调整贝塞尔拉杆**：`applyBarlineAnchorDrag` 须执行双向防越界钳位使推导 `BPM` 永不超出 `[10, 500]`，且锚定段调整贝塞尔曲线时下游锚点时刻保持不变。
4. **保留 0 秒前音频且起始裁剪晚于 0 秒或预备拍的边界情况**：`computeRenderTimeBounds` 须正确取 $\min(t_{\text{clipStart}}, t_{\text{preStart}})$ 与 $\max(t_{\text{scoreEnd}}, t_{\text{clipEnd}})$。
5. **极短曲谱（总宽小于等于视口宽）与标准长谱三段交接**：`computePlayheadViewport` 在 `launch`、`cruise`、`landing` 切换瞬间位置与速度必须连续无跳变，短谱自动降级为静止谱面移动游标。

---

## 文件职责划分

| 路径 | 核心职责 |
| :--- | :--- |
| `package.json`、`electron.vite.config.ts`、`vitest.config.ts`、`tsconfig*.json` | 工程依赖、`pnpm` 生命周期白名单、`alphaTab` 资源插件与测试环境配置 |
| `src/shared/ipcTypes.ts` | 主进程与渲染进程共享的文件读取契约与曲谱二进制载荷类型 |
| `src/main/index.ts`、`src/main/ipcHandlers.ts`、`src/preload/index.ts` | Windows 桌面窗口生命周期与曲谱文件选择/读取安全桥接 |
| `src/core/tempo/cubicBezier.ts` | 严格单调三次贝塞尔缓动求值器与 3 种预设控制点 |
| `src/core/tempo/tempoMap.ts` | 统一速度映射表、`8` 点高斯积分查找表、拍号 `1:1` 映射与时间锚点求解 |
| `src/core/tempo/renderBounds.ts` | 预备拍、负时间音频开关、首尾裁剪线与渲染总起止时间计算 |
| `src/core/history/commandHistory.ts` | 不可变快照撤回/重做命令栈 |
| `src/core/score/scoreUnroller.ts` | 反复记号、跳房子与跳转指令线性展开器及原谱小节号保留 |
| `src/core/score/scoreLoader.ts` | 基于 `ScoreLoader` 的多格式解析与初始速度/拍号/轨道元数据提取 |
| `src/core/spatial/spatialMap.ts` | 基于 `BoundsLookup` 的音符级拍点像素映射与小节高亮框查询 |
| `src/core/spatial/playheadChoreography.ts` | 三段式游标与谱面摄像机状态机 |
| `src/renderer/src/store/projectStore.ts` | 工程状态容器，整合轨道开关、视觉主题、速度映射表与撤回栈 |
| `src/renderer/src/components/HorizontalScoreViewport.tsx` | 集成 `AlphaTabApi` 与 `60fps` 叠加画布的横向滚谱与双模式预览舞台 |
| `src/renderer/src/components/InspectorPanel.tsx`、`TransportPreviewBar.tsx` | 曲谱导入、轨道/谱表控制、速度与双模式外观设置及播放控制条 |
| `tests/core/*.test.ts` | 覆盖核心数学、展开、边界与状态机的 `Vitest` 单元测试套件 |

---

## 任务拆分与验收标准

### 任务 1：工程骨架搭建与依赖环境验证
- **交付物**：初始化 `package.json`（含 `"pnpm": { "onlyBuiltDependencies": ["electron", "esbuild"] }`）、`tsconfig*.json`、`electron.vite.config.ts`、`vitest.config.ts`、更新 `.gitignore`、建立双语 `README.md` 与桌面最小启动壳。
- **验收命令**：`pnpm install` 成功获取 `Electron` 二进制；`pnpm run typecheck` 与 `pnpm run build` 均以退出码 `0` 完成。

### 任务 2：速度映射表、三次贝塞尔积分、裁剪边界与撤回栈（测试驱动）
- **交付物**：`cubicBezier.ts`、`tempoMap.ts`、`renderBounds.ts`、`commandHistory.ts` 及对应单元测试 `tests/core/tempoMap.test.ts`、`tests/core/renderBounds.test.ts`、`tests/core/commandHistory.test.ts`。
- **核心接口**：
  - `evaluateCubicBezierEasing(u: number, cp: BezierControlPoints): number`
  - `TempoMapEngine` 类（含 `bpmAtBeat`、`beatToTimeSec`、`timeSecToBeat`、`applyTimeSignatureOverride`、`applyBarlineAnchorDrag`、`updateBezierInSpan`、`computeCountInWindow`、`computeAuditionWindow`）
  - `computeRenderTimeBounds(...)`
  - `CommandHistory<T>` 类
- **验收命令**：`pnpm test` 全部通过。

### 任务 3：曲谱解析、反复线性展开器与三段式滚谱状态机（测试驱动）
- **交付物**：`scoreUnroller.ts`、`scoreLoader.ts`、`spatialMap.ts`、`playheadChoreography.ts` 及对应单元测试 `tests/core/scoreUnroller.test.ts`、`tests/core/playheadChoreography.test.ts`。
- **核心接口**：
  - `unrollScore(score: alphaTab.model.Score, settings: alphaTab.Settings): UnrolledScoreResult`
  - `loadAndPrepareScore(bytes: Uint8Array): LoadedScoreBundle`
  - `buildSpatialMap(boundsLookup: alphaTab.rendering.BoundsLookup, measures: MeasureTimingInfo[]): SpatialMap`
  - `computePlayheadViewport(...)`
- **验收命令**：`pnpm test` 验证真实 `AlphaTex` 含反复、一二房子、弱起小节及渐变速度的曲谱展开节拍数与 `MidiFileGenerator` 一致，且三段式滚谱无坐标跳变。

### 任务 4：第一阶段桌面界面与 60fps 实时双模式预览整合
- **交付物**：完整 `IPC` 文件加载桥接、`projectStore.ts`、`HorizontalScoreViewport.tsx`（含内置演示曲谱一键加载、拖拽导入、`Canvas` 高亮与游标/左侧常驻轨道角标叠加层、棋盘格真透明横条预览与可调衬底卡片）、`InspectorPanel.tsx`、`TransportPreviewBar.tsx`（支持 `Ctrl+Z` / `Ctrl+Y`）。
- **验收命令**：`pnpm test`、`pnpm run typecheck`、`pnpm run build` 全量通过。

---
---

<a id="english"></a>

# Score2Video Phase 1 Implementation Plan: Core Domain Engine & Real-Time Scrolling Preview

- **Goal**: Scaffold the `Score2Video` Windows desktop repository and implement TDD-verified score parsing and linear repeat unrolling, the unified `TempoMapEngine` and Time Anchor solver, pre-0s audio trim render bounds, the 3-stage scrolling playhead state machine, and the 60fps dual-mode (Full-Screen / Transparent Overlay Strip) desktop preview workspace.
- **Architecture**: Single `Electron` + `React` + `TypeScript` codebase isolating pure domain mathematics and AST transformations inside `src/core` (unit-tested headlessly with `Vitest`) from desktop shell IPC (`src/main`, `src/preload`) and UI/canvas preview layers (`src/renderer`).
- **Tech Stack**: `Electron`, `electron-vite`, `Vite`, `React`, `TypeScript`, `@coderline/alphatab`, `@coderline/alphatab-vite`, `Zustand`, `Immer`, `Vitest`.
- **Spec**: `docs/superpowers/specs/2026-12-15-score2video-design.md`

---

## Global Constraints

1. **Target Platform**: Windows 10 / 11 (x64) desktop, 100% offline parsing and rendering.
2. **Supported Score Formats**: `Guitar Pro` (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and `MusicXML` (`.musicxml`, `.xml`, `.mxl`).
3. **Domain Bounds**: `BPM` clamped to `[10, 500]`; playhead anchor ratio clamped to `[0.10, 0.50]` (default `0.25`); Bézier handle X-coordinates clamped to `[0, 1]`; repeat unrolling capped at `16` passes per repeat section; Undo/Redo history depth capped at `100`.
4. **Attribution Compliance**: Never crop, hide, or obscure the native `♪ alphaTab.net` credit rendered by `alphaTab`.
5. **Repository Hygiene**: Ignore `GEMINI.md`, `Sample/`, and generated `alphaTab` public asset directories; write clean modular code with Simplified Chinese comments.

---

## Review Focus

1. **Malformed or runaway repeat structures**: `scoreUnroller` must enforce the `16`-pass cap per repeat section so corrupted scores never hang or OOM.
2. **Pickup (anacrusis) bars and mid-song time signature overrides**: Bidirectional `beatToTimeSec` / `timeSecToBeat` round-trip error must stay below `0.01ms`.
3. **Barline anchor dragging & Bézier edits inside anchored spans**: `applyBarlineAnchorDrag` must clamp targets against adjacent barlines to keep derived BPMs within `[10, 500]`, and Bézier edits in an anchored span must hold the downstream anchor timestamp invariant.
4. **Pre-0s audio trimming edge cases**: `computeRenderTimeBounds` must accurately enforce $\min(t_{\text{clipStart}}, t_{\text{preStart}})$ when `keepPreZeroAudio` is enabled and $\max(t_{\text{scoreEnd}}, t_{\text{clipEnd}})$ when external audio is active.
5. **Short-score fallback and 3-stage velocity continuity**: `computePlayheadViewport` must produce continuous position and velocity across `launch -> cruise -> landing` transitions and keep short scores (`totalScoreWidth <= viewportWidth`) stationary.

---

## File Structure Map

| Path | Responsibility |
| :--- | :--- |
| `package.json`, `electron.vite.config.ts`, `vitest.config.ts`, `tsconfig*.json` | Dependencies, `pnpm` build allowlist, `alphaTab` Vite plugin setup, and TypeScript/Vitest config |
| `src/shared/ipcTypes.ts` | Shared IPC channel contracts and binary score payload types |
| `src/main/index.ts`, `src/main/ipcHandlers.ts`, `src/preload/index.ts` | Electron window lifecycle and safe file open/read IPC bridge |
| `src/core/tempo/cubicBezier.ts` | Monotonic 1D cubic Bézier evaluator and 3 built-in easing presets |
| `src/core/tempo/tempoMap.ts` | Unified `TempoMapEngine`, 8-point Gauss-Legendre integrator, `1:1` time signature overrides, and `[W]` anchor solver |
| `src/core/tempo/renderBounds.ts` | Pre-roll count-in, `keepPreZeroAudio` toggle, start/end trim lines, and render bound calculation |
| `src/core/history/commandHistory.ts` | Immutable snapshot Undo/Redo stack |
| `src/core/score/scoreUnroller.ts` | Linear repeat/volta/jump expander preserving original written measure numbers |
| `src/core/score/scoreLoader.ts` | Multi-format `ScoreLoader` wrapper extracting track metadata, initial BPM, signatures, and tempo automations |
| `src/core/spatial/spatialMap.ts` | Notehead-accurate pixel lookup from `BoundsLookup` and measure highlight rectangle query |
| `src/core/spatial/playheadChoreography.ts` | Three-stage playhead & score scroll state machine |
| `src/renderer/src/store/projectStore.ts` | Reactive `Zustand` store wiring tracks, styling, `TempoMapEngine`, and Undo/Redo |
| `src/renderer/src/components/HorizontalScoreViewport.tsx` | `AlphaTabApi` horizontal host with 60fps overlay canvas and dual-mode stage |
| `src/renderer/src/components/InspectorPanel.tsx`, `TransportPreviewBar.tsx` | Score import, track/staff filters, tempo/style controls, and transport scrub bar |
| `tests/core/*.test.ts` | `Vitest` unit suites covering tempo solver, render bounds, history, unroller, and choreography |

---

## Tasks

### Task 1: Project Scaffolding & Toolchain Verification
- **Deliverables**: Initialize `package.json` (with `"pnpm": { "onlyBuiltDependencies": ["electron", "esbuild"] }`), `tsconfig*.json`, `electron.vite.config.ts`, `vitest.config.ts`, update `.gitignore`, write bilingual `README.md`, and scaffold minimal Electron main/preload/renderer shell.
- **Verification**: `pnpm install` fetches Electron binary cleanly; `pnpm run typecheck` and `pnpm run build` exit with code `0`.

### Task 2: TDD TempoMapEngine, Monotonic Cubic Bézier, Render Bounds & Command History
- **Deliverables**: `cubicBezier.ts`, `tempoMap.ts`, `renderBounds.ts`, `commandHistory.ts`, plus `tests/core/tempoMap.test.ts`, `tests/core/renderBounds.test.ts`, `tests/core/commandHistory.test.ts`.
- **Key Interfaces**:
  - `evaluateCubicBezierEasing(u: number, cp: BezierControlPoints): number`
  - `TempoMapEngine` (`bpmAtBeat`, `beatToTimeSec`, `timeSecToBeat`, `applyTimeSignatureOverride`, `applyBarlineAnchorDrag`, `updateBezierInSpan`, `computeCountInWindow`, `computeAuditionWindow`)
  - `computeRenderTimeBounds(...)` and `CommandHistory<T>`
- **Verification**: `pnpm test` passes all assertions.

### Task 3: TDD ScoreLoader, ScoreUnroller & Three-Stage Playhead Choreography
- **Deliverables**: `scoreUnroller.ts`, `scoreLoader.ts`, `spatialMap.ts`, `playheadChoreography.ts`, plus `tests/core/scoreUnroller.test.ts` and `tests/core/playheadChoreography.test.ts`.
- **Key Interfaces**:
  - `unrollScore(score: alphaTab.model.Score, settings: alphaTab.Settings): UnrolledScoreResult`
  - `loadAndPrepareScore(bytes: Uint8Array): LoadedScoreBundle`
  - `buildSpatialMap(boundsLookup: alphaTab.rendering.BoundsLookup, measures: MeasureTimingInfo[]): SpatialMap`
  - `computePlayheadViewport(...)`
- **Verification**: `pnpm test` verifies unrolled beat sequence against `alphaTab`'s `MidiFileGenerator` on `AlphaTex` scores with repeats, alternate endings, pickup bars, and tempo automations, plus continuous 3-stage camera transitions.

### Task 4: Phase 1 Desktop UI & 60fps Dual-Mode Preview Integration
- **Deliverables**: IPC file dialogs, `projectStore.ts`, `HorizontalScoreViewport.tsx` (with built-in sample rock riff loader, drag-and-drop import, 60fps overlay canvas for measure highlight / playhead / pinned track badges, checkerboard transparent strip preview & backdrop opacity slider), `InspectorPanel.tsx`, and `TransportPreviewBar.tsx` (`Ctrl+Z` / `Ctrl+Y`).
- **Verification**: `pnpm test`, `pnpm run typecheck`, and `pnpm run build` all pass with zero errors.
