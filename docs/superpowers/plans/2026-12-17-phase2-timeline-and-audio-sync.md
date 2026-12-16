[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

# Score2Video 第二阶段实施计划：非线性缩放时间轴、波形对轨、`[V]/[W]` 工具与贝塞尔速度曲线

- **目标**：在第一阶段实时横向滚谱预览的基础上，落地非线性缩放多泳道时间轴、拍点与小节线磁力吸附、外部音频多分辨率波形渲染与 `1ms` 偏移及负时间裁剪线、`[V]` 指针与 `[W]` 小节线时间锚点对轨工具、三次贝塞尔连续变速曲线编辑与局部助跑试听，以及 `.s2v` 工程文件保存打开功能。
- **技术架构**：保持纯 TypeScript 领域内核（`src/core`）与桌面壳及视图层的清晰边界——时间轴缩放与磁力吸附数学、多分辨率波形金字塔和 `.s2v` 序列化校均在无界面环境下由 `Vitest` 严格测试，渲染进程以高清 `Canvas` 分层渲染时间轴与波形并通过单步快照事务接入 `CommandHistory` 撤回栈。
- **技术栈**：`Electron`、`React`、`TypeScript`、`Web Audio API`、`Canvas 2D`、`Zustand`、`Vitest`。
- **关联设计文档**：`docs/superpowers/specs/2026-12-15-score2video-design.md`

---

## 全局约束与交互原则

1. **前置条件严格渐进呈现**：未加载曲谱时收起时间轴并禁用工程保存；缺失初始速度时禁止播放、对轨与中途节点插入；未导入或未启用外部音频时完全隐藏偏移、负时间开关、裁剪线与波形泳道；未开启“保留 0 秒前音频”时隐藏起始裁剪线并将负时间波形置灰截断；选中最后关键帧或阶跃段时不显示贝塞尔手柄与局部试听；`[W]` 右键菜单仅在已锁定小节显示解除锁定按钮。
2. **连续拖拽单步撤回事务**：在时间轴上连续拖拽关键帧、贝塞尔拉杆、音频块、裁剪线或小节线期间实时刷新画面，仅在松手提交且状态产生实质变化时压入一条撤回快照，避免污染历史栈。
3. **工具显式分离防误触**：常规 `[V]` 指针模式与 `[W]` 小节线对轨模式通过显式开关与快捷键严格隔离，`[W]` 模式下高对比琥珀色高亮时间轴边框提示状态。
4. **数值边界与音频隔离**：速度严格限制在 `[10, 500]`；贝塞尔控制点横坐标限制在 `[0, 1]`；时间调节与输入统一支持 `1ms` 精度；未开启保留 0 秒前音频时，负时间区间外置音频严格不发声且绝不混入预备拍。

---

## 文件职责划分

| 路径 | 核心职责 |
| :--- | :--- |
| `src/core/tempo/tempoMap.ts` | 增删改中途速度关键帧、音频偏移 setter 及下游锁定时间锚点自动涟漪解锁 |
| `src/core/timeline/magneticSnap.ts` | 时间轴横向以鼠标中心缩放、拍/小节网格构建与 `10px` 半径磁力吸附引擎 |
| `src/core/audio/waveformPeaks.ts` | 精细与全局两级波形峰值金字塔生成及视口逐列极值采样 |
| `src/core/project/s2vProjectFile.ts` | `.s2v` 工程 JSON 序列化、字段校验与反序列化恢复 |
| `src/shared/ipcTypes.ts`、`src/main/ipcHandlers.ts`、`src/preload/index.ts` | 外部音频对话框与按路径读取、`.s2v` 保存打开对话框以及拖拽本地文件路径解析 |
| `src/renderer/src/audio/externalAudioPlayer.ts` | 基于 Web Audio 的多格式解码与受预备拍/裁剪窗口约束的同步播放调度器 |
| `src/renderer/src/store/projectStore.ts` | 整合外部音频快照、交互式单步撤回事务、`[V]/[W]` 对轨、局部试听与 `.s2v` 存取 |
| `src/renderer/src/components/TimelineToolbar.tsx` | 走带控制、工具切换、`1ms` 时间码、磁吸开关与横轴缩放控制条 |
| `src/renderer/src/components/KeyframePopoverBar.tsx` | 选中速度节点属性条、内置三次贝塞尔交互 SVG 画板、预设重置与助跑试听 |
| `src/renderer/src/components/TimelinePanel.tsx` | 可调高度的三泳道高清 `Canvas` 时间轴（刻度尺、速度曲线、波形与裁剪手柄） |
| `src/renderer/src/components/InspectorPanel.tsx`、`App.tsx`、`styles/app.css` | 工程存取、渐进式外部音频设置面板、全局快捷键及统一深色工作室样式 |

---

## 任务拆分与验收标准

### 任务 1：核心时间轴、波形金字塔、速度映射增强与工程序列化（测试驱动）
- **交付物**：扩展 `tempoMap.ts`，新建 `magneticSnap.ts`、`waveformPeaks.ts`、`s2vProjectFile.ts` 及对应 `tests/core/*.test.ts`。
- **验收命令**：`pnpm test` 全部核心领域单元测试通过。

### 任务 2：桌面端文件桥接与外部音频同步播放器
- **交付物**：更新 `ipcTypes.ts`、`ipcHandlers.ts`、`preload/index.ts`，新建 `externalAudioPlayer.ts`，扩展 `projectStore.ts` 与 `HorizontalScoreViewport.tsx`。
- **验收命令**：`pnpm run typecheck` 无报错；负时间区域在未勾选保留 0 秒前音频时严格静音且在 `0.000s` 准点切入。

### 任务 3：非线性时间轴、贝塞尔编辑条与渐进式侧栏界面整合
- **交付物**：新建 `TimelineToolbar.tsx`、`KeyframePopoverBar.tsx`、`TimelinePanel.tsx`，删除旧临时底栏 `TransportPreviewBar.tsx`，更新 `InspectorPanel.tsx`、`App.tsx` 与 `app.css`。
- **验收命令**：`pnpm test`、`pnpm run typecheck` 与 `pnpm run build` 全部通过；通过 Electron 实机截图验收未导音频、默认负偏移波形与贝塞尔编辑、以及开启保留 0 秒前音频进入 `[W]` 模式三大场景，确认各前置条件UI显示精准无错位。

---
---

<a id="english"></a>

# Score2Video Phase 2 Implementation Plan: Zoomable Nonlinear Timeline, Audio Waveform Trim, `[V]/[W]` Alignment & Bézier Tempo Curves

- **Goal**: Build upon Phase 1's real-time scrolling score preview to deliver a horizontally zoomable multi-lane timeline, beat/barline magnetic snapping, multi-resolution external audio waveform display with `1ms` offset and pre-0s trim controls, separated `[V]` pointer and `[W]` barline time-anchor alignment tools, interactive Cubic Bézier continuous tempo curve shaping with lead-in auditioning, and `.s2v` JSON project persistence.
- **Architecture**: Keep pure TypeScript domain logic inside `src/core` strictly decoupled from Electron IPC and React rendering—timeline zoom/snap math, two-level waveform peak pyramids, tempo keyframe/anchor updates, and `.s2v` schema validation are all unit-tested headlessly in `Vitest`, while the renderer composes layered `Canvas` timeline lanes wired to single-step Undo/Redo drag transactions in `Zustand` + `CommandHistory`.
- **Tech Stack**: `Electron`, `React`, `TypeScript`, `Web Audio API`, `Canvas 2D`, `Zustand`, `Vitest`.
- **Spec**: `docs/superpowers/specs/2026-12-15-score2video-design.md`

---

## Global Constraints & Interaction Principles

1. **Progressive Disclosure via Strict Preconditions**: Collapse the timeline and disable project saving until a score is loaded; disable playback, barline warping, and mid-song keyframes when initial BPM is blank; completely hide external audio toggles, offsets, trim controls, and the waveform lane until external audio is loaded and enabled; hide the Start Trim Line control whenever "Keep Pre-0s Audio" is off while graying out negative-time audio; hide Bézier controls and auditioning on terminal or step keyframes; show "Unlock Time Anchor" exclusively on anchored barlines.
2. **Single-Step Drag Undo Transactions**: Continuous pointer drags on keyframes, Bézier handles, audio clips, trim handles, and barlines update state smoothly during motion and commit exactly one snapshot to `CommandHistory` upon pointer release when modified.
3. **Explicit Tool Separation**: `[V]` Pointer/Scrub mode and `[W]` Barline Alignment mode are isolated via explicit buttons and hotkeys, accented with an amber timeline outline when `[W]` mode is active.
4. **Numeric Bounds & Audio Isolation**: BPM is clamped to `[10, 500]`; Bézier handle X-coordinates are clamped to `[0, 1]`; offsets and trim bounds preserve `1ms` precision; pre-0s external audio never bleeds into Count-in when "Keep Pre-0s Audio" is disabled.

---

## File Structure Map

| Path | Responsibility |
| :--- | :--- |
| `src/core/tempo/tempoMap.ts` | Mid-song keyframe upsert/delete, `1ms` audio offset setter, and downstream anchor ripple unlocking |
| `src/core/timeline/magneticSnap.ts` | Cursor-anchored horizontal zoom, visible barline/beat/ruler grid generation, and `10px` magnetic snapping |
| `src/core/audio/waveformPeaks.ts` | Dual-resolution audio peak pyramid generation and per-column min/max viewport sampling |
| `src/core/project/s2vProjectFile.ts` | `.s2v` JSON project serialization, schema validation, and safe restoration |
| `src/shared/ipcTypes.ts`, `src/main/ipcHandlers.ts`, `src/preload/index.ts` | External audio open/read IPC, `.s2v` save/open dialogs, and dropped file path extraction |
| `src/renderer/src/audio/externalAudioPlayer.ts` | Web Audio decoding and sample-accurate scheduling respecting Count-in and trim bounds |
| `src/renderer/src/store/projectStore.ts` | Extended `Zustand` state managing external audio, interactive drag transactions, `[V]/[W]` warping, auditioning, and `.s2v` I/O |
| `src/renderer/src/components/TimelineToolbar.tsx` | Transport playback, `[V]/[W]` tool switch, `1ms` timecode, snap toggle, and zoom controls |
| `src/renderer/src/components/KeyframePopoverBar.tsx` | Selected keyframe inspector, interactive SVG Cubic Bézier pad, preset reset, and lead-in audition |
| `src/renderer/src/components/TimelinePanel.tsx` | Resizable multi-lane `Canvas` timeline (ruler, tempo curve, conditional waveform & trim handles) |
| `src/renderer/src/components/InspectorPanel.tsx`, `App.tsx`, `styles/app.css` | Project persistence buttons, conditional audio panel, global shortcuts, and unified dark studio CSS |

---

## Tasks & Verification

### Task 1: Core Timeline, Waveform Pyramid, Tempo Map Enhancements & `.s2v` Serialization (TDD)
- **Deliverables**: Extend `tempoMap.ts`; create `magneticSnap.ts`, `waveformPeaks.ts`, `s2vProjectFile.ts`, and `tests/core/*.test.ts`.
- **Verification**: `pnpm test` passes all core unit suites.

### Task 2: Electron File IPC Extensions & Synchronized External Audio Scheduler
- **Deliverables**: Update `ipcTypes.ts`, `ipcHandlers.ts`, `preload/index.ts`; create `externalAudioPlayer.ts`; upgrade `projectStore.ts` and `HorizontalScoreViewport.tsx`.
- **Verification**: `pnpm run typecheck` reports zero errors; trimmed pre-0s audio stays silent during Count-in and enters cleanly at `0.000s`.

### Task 3: Nonlinear Timeline, Bézier Curve Editor & Progressive Workspace Integration
- **Deliverables**: Create `TimelineToolbar.tsx`, `KeyframePopoverBar.tsx`, and `TimelinePanel.tsx`; remove legacy `TransportPreviewBar.tsx`; update `InspectorPanel.tsx`, `App.tsx`, and `app.css`.
- **Verification**: `pnpm test`, `pnpm run typecheck`, and `pnpm run build` all succeed, corroborated by live Electron screenshot inspection across score-only, negative-offset waveform + Bézier curve, and pre-0s-enabled `[W]` alignment states.
